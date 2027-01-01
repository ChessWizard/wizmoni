import { randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';

type Row = Record<string, unknown>;
type Field = { name: string; kind: string; type: string; isList: boolean; isRequired: boolean; isUnique: boolean; isId: boolean; isUpdatedAt?: boolean; hasDefaultValue: boolean; default?: unknown; relationName?: string | null; relationFromFields?: readonly string[]; relationToFields?: readonly string[]; relationOnDelete?: string };
class FieldName {
  constructor(readonly name: string) {}
}

function withFields(filter: unknown, row: Row): unknown {
  if (filter === null || typeof filter !== 'object' || !Object.values(filter).some((item) => item instanceof FieldName)) return filter;
  return Object.fromEntries(Object.entries(filter).map(([key, item]) => [key, item instanceof FieldName ? row[item.name] : item]));
}

type Model = { name: string; fields: readonly Field[]; primaryKey: { fields: readonly string[] } | null; uniqueFields: readonly (readonly string[])[] };

const MODELS = new Map((Prisma.dmmf.datamodel.models as unknown as Model[]).map((model) => [model.name, model]));
const lower = (name: string) => name.charAt(0).toLowerCase() + name.slice(1);
const NULLS = new Set<unknown>([Prisma.JsonNull, Prisma.DbNull, Prisma.AnyNull]);

function plain(value: unknown): unknown {
  if (value === undefined || NULLS.has(value)) return null;
  if (value instanceof Uint8Array) return new Uint8Array(value);
  return value && typeof value === 'object' && !(value instanceof Date) ? JSON.parse(JSON.stringify(value)) : value;
}

function rank(value: unknown): number | string | bigint {
  if (value instanceof Date) return value.getTime();
  return typeof value === 'boolean' ? Number(value) : (value as number | string | bigint);
}

function same(left: unknown, right: unknown): boolean {
  if (left === null || right === null || left === undefined || right === undefined) return (left ?? null) === (right ?? null);
  if (typeof left === 'object' && !(left instanceof Date)) return JSON.stringify(left) === JSON.stringify(right);
  return rank(left) === rank(right);
}

function compare(left: unknown, right: unknown): number {
  const [a, b] = [rank(left), rank(right)];
  return a < b ? -1 : a > b ? 1 : 0;
}

interface Asked extends Pick<Promise<unknown>, 'then' | 'catch' | 'finally'> {
  inside: (journal: (() => void)[] | null) => unknown;
}

type Statement = { wanted: RegExp; run: (rows: (model: string) => Row[], values: readonly unknown[]) => unknown };

const settingsOf = (rows: (model: string) => Row[], id: unknown) => rows('Project').find((row) => row.id === id);

/** What the few statements written in SQL do, so that code around them can run without a server. */
const STATEMENTS: readonly Statement[] = [
  {
    wanted: /SELECT DISTINCT ON \(r\."resourceId", r\."check", r\."subject"\)[\s\S]*LEFT JOIN "Resource"/,
    run: (rows, [projectId, since, ...ids]) => {
      const newest = new Map<string, Row>();
      for (const row of [...rows('SecurityScanResult')].sort((a, b) => compare(b.at, a.at) || Number(b.$order) - Number(a.$order))) {
        const resource = rows('Resource').find((item) => item.id === row.resourceId);
        const inside = row.projectId === projectId && (compare(row.at, since) >= 0 || String(row.check).startsWith('import.')) && (row.resourceId === null || resource?.enabled === true) && (!ids.length || ids.includes(row.resourceId));
        const key = JSON.stringify([row.resourceId, row.check, row.subject]);
        if (inside && !newest.has(key)) newest.set(key, { ...row, resourceName: resource?.name ?? row.resourceName });
      }
      return [...newest.values()];
    },
  },
  {
    wanted: /SELECT DISTINCT ON \(r\."resourceId", r\."check", r\."subject"\)[\s\S]*starts_with/,
    run: (rows, [projectId, start]) => {
      const newest = new Map<string, Row>();
      for (const row of [...rows('SecurityScanResult')].sort((a, b) => compare(b.at, a.at) || Number(b.$order) - Number(a.$order))) {
        const key = JSON.stringify([row.resourceId, row.check, row.subject]);
        if (row.projectId === projectId && String(row.check).startsWith(String(start)) && !newest.has(key)) newest.set(key, row);
      }
      return [...newest.values()];
    },
  },
  { wanted: /^\s*SELECT "securitySettings" FROM "Project" WHERE id = \? FOR UPDATE/, run: (rows, [id]) => (settingsOf(rows, id) ? [{ securitySettings: settingsOf(rows, id)?.securitySettings }] : []) },
  {
    wanted: /UPDATE "Project" SET "securitySettings" = jsonb_set\(.*'\{accepted\}'/s,
    run: (rows, [accepted, id]) => {
      const row = settingsOf(rows, id);
      if (row) row.securitySettings = { ...((row.securitySettings as Row | null) ?? {}), accepted: JSON.parse(String(accepted)) };
      return row ? 1 : 0;
    },
  },
  {
    wanted: /UPDATE "Project" SET "securitySettings" = coalesce\("securitySettings", '\{\}'::jsonb\) \|\| \?::jsonb WHERE id = \?/,
    run: (rows, [patch, id]) => {
      const row = settingsOf(rows, id);
      if (row) row.securitySettings = { ...((row.securitySettings as Row | null) ?? {}), ...(JSON.parse(String(patch)) as Row) };
      return row ? 1 : 0;
    },
  },
];

/** A small stand-in for Prisma that keeps rows in memory. It is built from the schema, so defaults, unique keys, relations and cascades follow it. */
export class MemoryPrisma {
  private readonly tables = new Map<string, Row[]>([...MODELS.keys()].map((name) => [name, []]));
  private readonly counters = new Map<string, bigint>();
  private sequence = 0;
  readonly calls: string[] = [];

  rows(model: string): Row[] {
    return this.tables.get(model) ?? [];
  }

  private model(name: string): Model {
    const model = MODELS.get(name);
    if (!model) throw new Error(`no model ${name}`);
    return model;
  }

  private related(model: Model, field: Field, row: Row): Row[] {
    const other = this.model(field.type);
    if (field.relationFromFields?.length) return this.rows(field.type).filter((item) => field.relationFromFields?.every((name, index) => row[name] !== null && same(item[field.relationToFields?.[index] ?? ''], row[name])));
    const back = other.fields.find((item) => item.relationName === field.relationName && item.relationFromFields?.length && item.type === model.name);
    return this.rows(field.type).filter((item) => back?.relationFromFields?.every((name, index) => same(item[name], row[back.relationToFields?.[index] ?? ''])));
  }

  private scalar(value: unknown, filter: unknown): boolean {
    if (filter === undefined) return true;
    if (filter === null || typeof filter !== 'object' || filter instanceof Date || NULLS.has(filter)) return same(value, NULLS.has(filter) ? null : filter);
    const { mode, path, ...tests } = filter as Row;
    const fold = (item: unknown) => (mode === 'insensitive' && typeof item === 'string' ? item.toLowerCase() : item);
    const at = Array.isArray(path) ? path.reduce<unknown>((part, name) => (part && typeof part === 'object' ? (part as Row)[name as string] : undefined), value) : value;
    if (path && at === undefined) return false;
    const given = fold(at);
    return Object.entries(tests).every(([name, raw]) => {
      if (raw === undefined) return true;
      const wanted = fold(raw);
      if (name === 'equals') return same(given, wanted);
      if (name === 'not') return raw === null ? given !== null : typeof raw === 'object' && !(raw instanceof Date) ? !this.scalar(at, raw) : given !== null && !same(given, wanted);
      if (name === 'in') return (raw as unknown[]).some((item) => same(given, fold(item)));
      if (name === 'notIn') return given !== null && !(raw as unknown[]).some((item) => same(given, fold(item)));
      if (name === 'has') return Array.isArray(given) && given.some((item) => same(item, wanted));
      if (name === 'hasSome') return Array.isArray(given) && (raw as unknown[]).some((item) => given.some((own) => same(own, item)));
      if (name === 'isEmpty') return Array.isArray(given) && (given.length === 0) === raw;
      if (given === null || given === undefined) return false;
      if (name === 'gt') return compare(given, wanted) > 0;
      if (name === 'gte') return compare(given, wanted) >= 0;
      if (name === 'lt') return compare(given, wanted) < 0;
      if (name === 'lte') return compare(given, wanted) <= 0;
      if (name === 'contains') return String(given).includes(String(wanted).replace(/\\([\\%_])/g, '$1'));
      if (name === 'string_contains') return String(given).includes(String(wanted));
      if (name === 'startsWith') return String(given).startsWith(String(wanted));
      if (name === 'endsWith') return String(given).endsWith(String(wanted));
      throw new Error(`memory database: unknown filter ${name}`);
    });
  }

  private matches(model: Model, row: Row, where: Row | undefined): boolean {
    return Object.entries(where ?? {}).every(([name, filter]) => {
      if (filter === undefined) return true;
      const list = (Array.isArray(filter) ? filter : [filter]) as Row[];
      if (name === 'AND') return list.every((item) => this.matches(model, row, item));
      if (name === 'OR') return list.some((item) => this.matches(model, row, item));
      if (name === 'NOT') return !list.some((item) => this.matches(model, row, item));
      const field = model.fields.find((item) => item.name === name);
      if (!field) {
        if (name.includes('_')) return this.matches(model, row, filter as Row);
        throw new Error(`memory database: ${model.name} has no field ${name}`);
      }
      if (field.kind !== 'object') return this.scalar(row[name], withFields(filter, row));
      const other = this.model(field.type);
      const rows = this.related(model, field, row);
      const { some, none, every, is, isNot, ...direct } = (filter ?? {}) as Record<string, Row>;
      if (filter === null || is === null) return rows.length === 0;
      if (isNot === null) return rows.length > 0;
      if (some) return rows.some((item) => this.matches(other, item, some));
      if (none) return !rows.some((item) => this.matches(other, item, none));
      if (every) return rows.every((item) => this.matches(other, item, every));
      return rows.length > 0 && this.matches(other, rows[0], is ?? direct);
    });
  }

  private sorted(rows: Row[], orderBy: unknown): Row[] {
    const orders = (Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : []).flatMap((item) => Object.entries(item as Row));
    return [...rows].sort((left, right) => {
      for (const [name, how] of orders) {
        const { sort, nulls } = typeof how === 'string' ? { sort: how, nulls: undefined } : (how as { sort: string; nulls?: string });
        const [a, b] = [left[name] ?? null, right[name] ?? null];
        if (a === null && b === null) continue;
        if (a === null || b === null) return (nulls ?? (sort === 'asc' ? 'last' : 'first')) === 'last' ? (a === null ? 1 : -1) : a === null ? -1 : 1;
        const order = compare(a, b);
        if (order) return sort === 'desc' ? -order : order;
      }
      return Number(left.$order) - Number(right.$order);
    });
  }

  private shape(model: Model, row: Row, args: { select?: Row; include?: Row } | undefined): Row {
    const out: Row = {};
    const take = (field: Field, how: unknown) => {
      if (field.kind !== 'object') out[field.name] = plain(row[field.name]);
      else {
        const nested = how === true ? {} : (how as Row);
        const found = this.query(this.model(field.type), nested, this.related(model, field, row));
        out[field.name] = field.isList ? found : (found[0] ?? null);
      }
    };
    for (const field of model.fields) {
      const how = args?.select ? args.select[field.name] : field.kind === 'object' ? args?.include?.[field.name] : true;
      if (how) take(field, how);
    }
    const count = (args?.select?._count ?? args?.include?._count) as { select: Row } | undefined;
    if (count) out._count = Object.fromEntries(Object.entries(count.select).map(([name, how]) => [name, this.related(model, model.fields.find((field) => field.name === name) as Field, row).filter((item) => how === true || this.matches(this.model((model.fields.find((field) => field.name === name) as Field).type), item, (how as { where?: Row }).where)).length]));
    return out;
  }

  private query(model: Model, args: Row, from = this.rows(model.name)): Row[] {
    let rows = this.sorted(from.filter((row) => this.matches(model, row, args.where as Row)), args.orderBy);
    if (args.cursor) {
      const start = rows.findIndex((row) => this.matches(model, row, args.cursor as Row));
      rows = start < 0 ? [] : rows.slice(start);
    }
    if (args.distinct) {
      const names = [args.distinct].flat() as string[];
      const seen = new Set<string>();
      rows = rows.filter((row) => {
        const key = JSON.stringify(names.map((name) => row[name]));
        return !seen.has(key) && Boolean(seen.add(key));
      });
    }
    if (args.skip) rows = rows.slice(Number(args.skip));
    if (args.take !== undefined) rows = rows.slice(0, Number(args.take));
    return rows.map((row) => this.shape(model, row, args));
  }

  private initial(model: Model, field: Field): unknown {
    if (field.isUpdatedAt) return new Date();
    if (!field.hasDefaultValue) {
      if (field.isList) return [];
      if (field.isRequired) throw new Error(`memory database: ${model.name}.${field.name} is required`);
      return null;
    }
    const how = field.default as { name?: string } | undefined;
    if (field.type === 'Json' && typeof field.default === 'string') return JSON.parse(field.default);
    if (!how || typeof how !== 'object' || Array.isArray(how) || !how.name) return plain(field.default);
    if (how.name === 'now') return new Date();
    if (how.name === 'autoincrement') {
      const next = (this.counters.get(model.name) ?? BigInt(0)) + BigInt(1);
      this.counters.set(model.name, next);
      return field.type === 'BigInt' ? next : Number(next);
    }
    return `c${(this.sequence += 1).toString(36).padStart(8, '0')}${randomBytes(8).toString('hex')}`;
  }

  private refuseTwins(model: Model, row: Row): void {
    const keys = [...model.fields.filter((field) => field.isUnique || field.isId).map((field) => [field.name]), ...model.uniqueFields, ...(model.primaryKey ? [model.primaryKey.fields] : [])];
    for (const names of keys) {
      if (names.some((name) => row[name] === null || row[name] === undefined)) continue;
      if (this.rows(model.name).some((other) => other !== row && names.every((name) => same(other[name], row[name])))) throw new Prisma.PrismaClientKnownRequestError(`Unique constraint failed on ${names.join(', ')}`, { code: 'P2002', clientVersion: 'memory', meta: { target: [...names] } });
    }
  }

  private missing(what: string): Error {
    return new Prisma.PrismaClientKnownRequestError(`No ${what} found`, { code: 'P2025', clientVersion: 'memory' });
  }

  private insert(model: Model, data: Row): Row {
    const row: Row = {};
    const later: [Field, Row][] = [];
    for (const field of model.fields) {
      const given = data[field.name];
      if (field.kind !== 'object') {
        if (!(field.name in row)) row[field.name] = given === undefined ? undefined : plain(given);
      } else if (given) {
        const nested = given as { create?: Row | Row[]; connect?: Row };
        if (!field.relationFromFields?.length) later.push([field, nested]);
        else {
          const other = this.model(field.type);
          const target = nested.connect ? this.rows(other.name).find((item) => this.matches(other, item, nested.connect)) : this.insert(other, nested.create as Row);
          if (!target) throw this.missing(other.name);
          field.relationFromFields.forEach((name, index) => (row[name] = target[field.relationToFields?.[index] ?? '']));
        }
      }
    }
    for (const field of model.fields) if (field.kind !== 'object' && row[field.name] === undefined) row[field.name] = this.initial(model, field);
    row.$order = this.sequence += 1;
    this.refuseTwins(model, row);
    this.rows(model.name).push(row);
    this.undo?.push(() => this.drop(model, row));
    for (const [field, nested] of later) {
      const other = this.model(field.type);
      const back = other.fields.find((item) => item.relationName === field.relationName && item.relationFromFields?.length) as Field;
      const keys = Object.fromEntries((back.relationFromFields ?? []).map((name, index) => [name, row[back.relationToFields?.[index] ?? '']]));
      for (const item of [nested.create ?? []].flat() as Row[]) this.insert(other, { ...item, ...keys });
    }
    return row;
  }

  private change(model: Model, row: Row, data: Row): void {
    const before = { ...row };
    for (const [name, value] of Object.entries(data)) {
      const field = model.fields.find((item) => item.name === name);
      if (value === undefined || !field) continue;
      if (field.kind === 'object') throw new Error(`memory database: nested update of ${model.name}.${name} is not supported`);
      const how = value as { increment?: number; decrement?: number; set?: unknown; push?: unknown } | null;
      const math = how && typeof how === 'object' && !(how instanceof Date) && !NULLS.has(how) && field.type !== 'Json' && !Array.isArray(how) && !(how instanceof Uint8Array);
      if (math && how.increment !== undefined) row[name] = Number(row[name]) + how.increment;
      else if (math && how.decrement !== undefined) row[name] = Number(row[name]) - how.decrement;
      else if (math && 'set' in how) row[name] = plain(how.set);
      else if (math && 'push' in how) row[name] = [...(row[name] as unknown[]), ...[how.push].flat()];
      else row[name] = plain(value);
    }
    for (const field of model.fields) if (field.isUpdatedAt && data[field.name] === undefined) row[field.name] = new Date();
    try {
      this.refuseTwins(model, row);
    } catch (error) {
      Object.assign(row, before);
      throw error;
    }
    this.undo?.push(() => Object.assign(row, before));
  }

  private drop(model: Model, row: Row): void {
    const table = this.rows(model.name);
    const at = table.indexOf(row);
    if (at >= 0) table.splice(at, 1);
  }

  private remove(model: Model, row: Row): void {
    const table = this.rows(model.name);
    const at = table.indexOf(row);
    if (at < 0) return;
    for (const field of model.fields.filter((item) => item.kind === 'object' && !item.relationFromFields?.length)) {
      const other = this.model(field.type);
      const back = other.fields.find((item) => item.relationName === field.relationName && item.relationFromFields?.length && item.type === model.name);
      if (!back) continue;
      for (const item of this.related(model, field, row)) {
        if (back.relationOnDelete === 'Cascade') this.remove(other, item);
        else {
          const before = { ...item };
          back.relationFromFields?.forEach((name) => (item[name] = null));
          this.undo?.push(() => Object.assign(item, before));
        }
      }
    }
    const place = table.indexOf(row);
    table.splice(place, 1);
    this.undo?.push(() => table.splice(place, 0, row));
  }

  private run(model: Model, action: string, args: Row): unknown {
    const found = () => this.rows(model.name).filter((row) => this.matches(model, row, args.where as Row));
    const only = () => {
      const row = found()[0];
      if (!row) throw this.missing(model.name);
      return row;
    };
    if (action === 'findMany') return this.query(model, args);
    if (['findFirst', 'findUnique', 'findFirstOrThrow', 'findUniqueOrThrow'].includes(action)) {
      const row = this.query(model, { ...args, take: 1 })[0] ?? null;
      if (!row && action.endsWith('OrThrow')) throw this.missing(model.name);
      return row;
    }
    if (action === 'count') return this.query(model, { where: args.where, take: args.take, orderBy: args.orderBy }).length;
    if (action === 'create') return this.shape(model, this.insert(model, args.data as Row), args);
    if (action === 'createMany') {
      const items = [args.data].flat() as Row[];
      let count = 0;
      for (const item of items) {
        try {
          this.insert(model, item);
          count += 1;
        } catch (error) {
          if (!args.skipDuplicates) throw error;
        }
      }
      return { count };
    }
    if (action === 'update') {
      const row = only();
      this.change(model, row, args.data as Row);
      return this.shape(model, row, args);
    }
    if (action === 'updateMany') {
      const rows = found();
      rows.forEach((row) => this.change(model, row, args.data as Row));
      return { count: rows.length };
    }
    if (action === 'upsert') {
      const row = found()[0];
      if (row) this.change(model, row, args.update as Row);
      return this.shape(model, row ?? this.insert(model, args.create as Row), args);
    }
    if (action === 'delete') {
      const row = only();
      const shape = this.shape(model, row, args);
      this.remove(model, row);
      return shape;
    }
    if (action === 'deleteMany') {
      const rows = found();
      rows.forEach((row) => this.remove(model, row));
      return { count: rows.length };
    }
    if (action === 'aggregate' || action === 'groupBy') return this.summary(model, args, action === 'groupBy');
    throw new Error(`memory database: ${action} is not supported`);
  }

  private summary(model: Model, args: Row, grouped: boolean): unknown {
    const rows = this.rows(model.name).filter((row) => this.matches(model, row, args.where as Row));
    const by = grouped ? ([args.by].flat() as string[]) : [];
    const groups = new Map<string, Row[]>(grouped ? [] : [['', rows]]);
    if (grouped) for (const row of rows) groups.set(JSON.stringify(by.map((name) => row[name])), [...(groups.get(JSON.stringify(by.map((name) => row[name]))) ?? []), row]);
    const out = [...groups.values()].map((group) => {
      const result: Row = Object.fromEntries(by.map((name) => [name, group[0][name]]));
      const count = args._count as Row | true | undefined;
      if (count) result._count = count === true ? group.length : Object.fromEntries(Object.keys(count).map((name) => [name, name === '_all' ? group.length : group.filter((row) => row[name] !== null).length]));
      for (const how of ['_max', '_min', '_sum'] as const) {
        if (!args[how]) continue;
        result[how] = Object.fromEntries(Object.keys(args[how] as Row).map((name) => {
          const values = group.map((row) => row[name]).filter((value) => value !== null);
          if (!values.length) return [name, null];
          return [name, how === '_sum' ? values.reduce<number>((sum, value) => sum + Number(value), 0) : values.reduce((best, value) => ((how === '_max' ? compare(value, best) > 0 : compare(value, best) < 0) ? value : best))];
        }));
      }
      return result;
    });
    if (!grouped) return out[0];
    const ordered = this.sorted(out.map((row, index) => ({ ...row, $order: index })), args.orderBy).map(({ $order: _, ...row }) => row);
    return args.take === undefined ? ordered : ordered.slice(0, Number(args.take));
  }

  private undo: (() => void)[] | null = null;

  private runInside(journal: (() => void)[] | null, model: Model, action: string, args: Row): unknown {
    this.undo = journal;
    try {
      return this.run(model, action, args);
    } finally {
      this.undo = null;
    }
  }

  private asked(run: (journal: (() => void)[] | null) => unknown, journal: (() => void)[] | null): Asked {
    let started: Promise<unknown> | null = null;
    const start = () => (started ??= new Promise((resolve) => resolve(run(journal))));
    return { inside: run, then: (done, failed) => start().then(done, failed), catch: (failed) => start().catch(failed), finally: (after) => start().finally(after) };
  }

  private async transaction(work: ((client: unknown) => unknown) | Asked[]): Promise<unknown> {
    const journal: (() => void)[] = [];
    try {
      if (typeof work === 'function') return await work(this.client(journal));
      return work.map((item) => item.inside(journal));
    } catch (error) {
      for (const step of journal.reverse()) step();
      throw error;
    } finally {
      for (const release of this.releases.get(journal) ?? []) release();
      this.releases.delete(journal);
    }
  }

  private readonly locks = new Map<string, Promise<void>>();
  private readonly releases = new Map<object, (() => void)[]>();

  private async lock(key: string, journal: (() => void)[]): Promise<number> {
    const before = this.locks.get(key) ?? Promise.resolve();
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    this.locks.set(key, before.then(() => held));
    this.releases.set(journal, [...(this.releases.get(journal) ?? []), release]);
    await before;
    return 0;
  }

  private statement(asked: Prisma.Sql, journal: (() => void)[] | null): unknown {
    if (journal && /pg_advisory_xact_lock/.test(asked.sql)) return this.lock(JSON.stringify(asked.values), journal);
    return STATEMENTS.find((item) => item.wanted.test(asked.sql))?.run((model) => this.rows(model), asked.values) ?? [];
  }

  client(journal: (() => void)[] | null = null): never {
    const cache = new Map<string, unknown>();
    const proxy: unknown = new Proxy(
      {},
      {
        get: (_target, name) => {
          if (typeof name !== 'string' || name === 'then') return undefined;
          if (name === '$transaction') return (work: ((client: unknown) => unknown) | Asked[]) => this.transaction(work);
          if (name === '$queryRaw' || name === '$executeRaw') return async (first: TemplateStringsArray | Prisma.Sql, ...rest: unknown[]) => this.statement('raw' in first ? Prisma.sql(first, ...(rest as string[])) : first, journal);
          if (name.startsWith('$')) return async () => [];
          if (!cache.has(name)) {
            const model = [...MODELS.values()].find((item) => lower(item.name) === name);
            if (!model) return undefined;
            cache.set(name, new Proxy({ fields: Object.fromEntries(model.fields.map((field) => [field.name, new FieldName(field.name)])) }, { get: (own, action) => action === 'fields' ? own.fields : (args: Row = {}) => {
              const run = (inside: (() => void)[] | null) => {
                this.calls.push(`${name}.${String(action)}`);
                return this.runInside(inside, model, String(action), args);
              };
              return this.asked(run, journal);
            } }));
          }
          return cache.get(name);
        },
      },
    );
    return proxy as never;
  }
}

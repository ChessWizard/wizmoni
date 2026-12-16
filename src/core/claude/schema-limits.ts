export const STRUCTURED_LIMITS = { unions: 16, optional: 24 } as const;

export const STRING_FORMATS = ['date-time', 'time', 'date', 'duration', 'email', 'hostname', 'uri', 'ipv4', 'ipv6', 'uuid'] as const;

const UNSUPPORTED_KEYWORDS = [
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'minLength',
  'maxLength',
  'maxItems',
  'uniqueItems',
  'contains',
  'minContains',
  'maxContains',
  'minProperties',
  'maxProperties',
  'patternProperties',
  'propertyNames',
  'unevaluatedProperties',
  'unevaluatedItems',
  'dependentSchemas',
  'dependentRequired',
  'prefixItems',
  'if',
  'then',
  'else',
  'not',
  'oneOf',
] as const;

const SCHEMA_MAPS = ['properties', '$defs', 'definitions', 'patternProperties', 'dependentSchemas'] as const;
const SCHEMA_LISTS = ['anyOf', 'allOf', 'oneOf', 'prefixItems'] as const;
const SCHEMA_SINGLES = ['items', 'additionalProperties', 'not', 'contains', 'if', 'then', 'else', 'propertyNames', 'unevaluatedItems', 'unevaluatedProperties'] as const;
const LITERAL_KEYS = new Set(['type', 'enum', 'const', 'description', 'title']);

type Node = Record<string, unknown>;
type Literal = string | number | boolean | null;

export interface SchemaIssue {
  path: string;
  problem: string;
}

export interface SchemaReport {
  unions: number;
  optional: number;
  unionPaths: string[];
  optionalPaths: string[];
  issues: SchemaIssue[];
}

function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isLiteral(value: unknown): value is Literal {
  return value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
}

function matchesType(value: Literal, type: unknown): boolean {
  if (type === undefined) return true;
  if (Array.isArray(type)) return type.some((entry) => matchesType(value, entry));
  if (type === 'null') return value === null;
  if (type === 'string') return typeof value === 'string';
  if (type === 'boolean') return typeof value === 'boolean';
  if (type === 'number') return typeof value === 'number';
  if (type === 'integer') return typeof value === 'number' && Number.isInteger(value);
  return false;
}

function literalsOf(member: unknown): Literal[] | null {
  if (!isNode(member)) return null;
  if (Object.keys(member).some((key) => !LITERAL_KEYS.has(key))) return null;
  let values: Literal[];
  if (Array.isArray(member.enum)) {
    if (!member.enum.length || !member.enum.every(isLiteral)) return null;
    values = member.enum as Literal[];
  } else if ('const' in member) {
    if (!isLiteral(member.const)) return null;
    values = [member.const];
  } else if (member.type === 'null') {
    values = [null];
  } else {
    return null;
  }
  return values.every((value) => matchesType(value, member.type)) ? values : null;
}

function foldChildren(node: Node): Node {
  const out: Node = { ...node };
  for (const key of SCHEMA_MAPS) {
    const map = node[key];
    if (isNode(map)) out[key] = Object.fromEntries(Object.entries(map).map(([name, child]) => [name, foldNullableEnums(child)]));
  }
  for (const key of SCHEMA_LISTS) {
    const list = node[key];
    if (Array.isArray(list)) out[key] = list.map((child) => foldNullableEnums(child));
  }
  for (const key of SCHEMA_SINGLES) {
    const child = node[key];
    if (Array.isArray(child)) out[key] = child.map((entry) => foldNullableEnums(entry));
    else if (isNode(child)) out[key] = foldNullableEnums(child);
  }
  return out;
}

function unique(values: Literal[]): Literal[] {
  const seen: Literal[] = [];
  for (const value of values) if (!seen.some((known) => known === value)) seen.push(value);
  return seen;
}

export function foldNullableEnums(schema: unknown): unknown {
  if (!isNode(schema)) return schema;
  const node = foldChildren(schema);
  const anyOf = node.anyOf;
  if (Array.isArray(anyOf) && anyOf.length > 1 && node.type === undefined && node.enum === undefined && node.const === undefined) {
    const parts = anyOf.map(literalsOf);
    if (parts.every((part): part is Literal[] => part !== null)) {
      const rest: Node = { ...node };
      delete rest.anyOf;
      const described = anyOf.find((member) => isNode(member) && typeof member.description === 'string') as Node | undefined;
      return {
        ...rest,
        ...(rest.description === undefined && described ? { description: described.description } : {}),
        enum: unique(parts.flat()),
      };
    }
  }
  if (Array.isArray(node.type) && Array.isArray(node.enum) && node.enum.length && node.enum.every(isLiteral) && node.enum.every((value) => matchesType(value as Literal, node.type))) {
    const rest: Node = { ...node };
    delete rest.type;
    return rest;
  }
  return node;
}

function pointer(root: Node, ref: string): unknown {
  if (ref === '#') return root;
  if (!ref.startsWith('#/')) return undefined;
  let current: unknown = root;
  for (const raw of ref.slice(2).split('/')) {
    const part = decodeURIComponent(raw).replace(/~1/g, '/').replace(/~0/g, '~');
    if (!isNode(current)) return undefined;
    current = current[part];
  }
  return current;
}

const UNSUPPORTED_PATTERN = /\\[1-9]|\\k<|\(\?<?[=!]|\\[bB]/;

export function schemaReport(schema: unknown): SchemaReport {
  const report: SchemaReport = { unions: 0, optional: 0, unionPaths: [], optionalPaths: [], issues: [] };
  const root: Node = isNode(schema) ? schema : {};
  const issue = (path: string, problem: string) => report.issues.push({ path, problem });

  const walk = (value: unknown, path: string, trail: readonly string[]): void => {
    if (value === true || value === false) return;
    if (!isNode(value)) {
      issue(path, 'is not a schema');
      return;
    }
    if (typeof value.$ref === 'string') {
      const ref = value.$ref;
      if (!ref.startsWith('#')) {
        issue(path, `refers outside the schema (${ref})`);
        return;
      }
      if (trail.includes(ref)) {
        issue(path, `is recursive (${ref})`);
        return;
      }
      const target = pointer(root, ref);
      if (!isNode(target)) {
        issue(path, `refers to a missing definition (${ref})`);
        return;
      }
      walk(target, path, [...trail, ref]);
      return;
    }
    if (Array.isArray(value.anyOf) || Array.isArray(value.oneOf) || Array.isArray(value.type)) {
      report.unions += 1;
      report.unionPaths.push(path);
    }
    for (const keyword of UNSUPPORTED_KEYWORDS) if (keyword in value) issue(path, `uses ${keyword}, which structured outputs do not support`);
    if ('enum' in value && !(Array.isArray(value.enum) && value.enum.length > 0 && value.enum.every(isLiteral))) issue(path, 'has an enum that is empty or lists non-primitive values');
    if ('const' in value && !isLiteral(value.const)) issue(path, 'has a non-primitive const');
    if (value.minItems !== undefined && value.minItems !== 0 && value.minItems !== 1) issue(path, `sets minItems to ${String(value.minItems)}; only 0 and 1 are supported`);
    if (typeof value.format === 'string' && !(STRING_FORMATS as readonly string[]).includes(value.format)) issue(path, `uses the unsupported format ${value.format}`);
    if (typeof value.pattern === 'string' && UNSUPPORTED_PATTERN.test(value.pattern)) issue(path, 'uses a pattern with backreferences, lookaround or word boundaries');
    if (Array.isArray(value.allOf) && value.allOf.some((entry) => isNode(entry) && '$ref' in entry)) issue(path, 'combines allOf with $ref');
    const types = Array.isArray(value.type) ? value.type : [value.type];
    if (types.includes('object') || isNode(value.properties)) {
      if (value.additionalProperties !== false) issue(path, 'is an object without additionalProperties set to false');
      const properties = isNode(value.properties) ? value.properties : {};
      const required = Array.isArray(value.required) ? value.required.filter((name): name is string => typeof name === 'string') : [];
      for (const name of required) if (!(name in properties)) issue(`${path}.${name}`, 'is required but not defined');
      for (const [name, child] of Object.entries(properties)) {
        if (!required.includes(name)) {
          report.optional += 1;
          report.optionalPaths.push(`${path}.${name}`);
        }
        walk(child, `${path}.${name}`, trail);
      }
    }
    if (Array.isArray(value.items)) issue(path, 'uses tuple items');
    else if (value.items !== undefined) walk(value.items, `${path}[]`, trail);
    for (const key of ['anyOf', 'oneOf', 'allOf'] as const) {
      const list = value[key];
      if (Array.isArray(list)) list.forEach((member, index) => walk(member, `${path}<${key}:${index}>`, trail));
    }
  };

  walk(root, '$', []);
  return report;
}

export function limitProblems(report: SchemaReport): string[] {
  const problems = report.issues.map((entry) => `${entry.path} ${entry.problem}`);
  if (report.unions > STRUCTURED_LIMITS.unions) problems.push(`${report.unions} parameters have union types (nullable fields, type arrays or anyOf); the limit is ${STRUCTURED_LIMITS.unions}`);
  if (report.optional > STRUCTURED_LIMITS.optional) problems.push(`${report.optional} parameters are optional; the limit is ${STRUCTURED_LIMITS.optional}`);
  return problems;
}

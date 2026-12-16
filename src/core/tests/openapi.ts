import type { HttpStep, SchemaIssue } from './model';

export const OPENAPI_PATHS = ['/openapi.json', '/swagger.json', '/v3/api-docs', '/api-docs', '/openapi.yaml', '/docs/openapi.json'];
export const HTTP_VERBS = ['get', 'head', 'post', 'put', 'patch', 'delete', 'options'] as const;
const MAX_ISSUES = 50;
const MAX_DEPTH = 40;

type Json = Record<string, unknown>;

export interface OpenApiParam {
  name: string;
  in: string;
  required: boolean;
  example: string | null;
}

export interface OpenApiOperation {
  method: string;
  path: string;
  operationId: string;
  summary: string;
  params: OpenApiParam[];
  statuses: string[];
}

function object(value: unknown): Json | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null;
}

export function openApiVersion(doc: unknown): '2' | '3' | null {
  const root = object(doc);
  if (!root || !object(root.paths)) return null;
  if (typeof root.openapi === 'string' && root.openapi.startsWith('3')) return '3';
  if (root.swagger === '2.0') return '2';
  return null;
}

export function resolveRef(doc: unknown, ref: string): unknown {
  if (!ref.startsWith('#/')) return undefined;
  let current: unknown = doc;
  for (const raw of ref.slice(2).split('/')) {
    const key = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    const container = object(current);
    if (!container || !(key in container)) return undefined;
    current = container[key];
  }
  return current;
}

function deref(doc: unknown, value: unknown, depth = 0): Json | null {
  const node = object(value);
  if (!node) return null;
  if (typeof node.$ref === 'string' && depth < MAX_DEPTH) return deref(doc, resolveRef(doc, node.$ref), depth + 1);
  return node;
}

function exampleOf(param: Json): string | null {
  const schema = object(param.schema) ?? param;
  for (const value of [param.example, schema.example, schema.default, Array.isArray(schema.enum) ? schema.enum[0] : undefined]) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
  }
  return null;
}

export function operationsOf(doc: unknown): OpenApiOperation[] {
  const root = object(doc);
  const paths = object(root?.paths);
  if (!root || !paths) return [];
  const out: OpenApiOperation[] = [];
  for (const [path, rawItem] of Object.entries(paths)) {
    const item = deref(doc, rawItem);
    if (!item) continue;
    const shared = Array.isArray(item.parameters) ? item.parameters : [];
    for (const verb of HTTP_VERBS) {
      const operation = object(item[verb]);
      if (!operation) continue;
      const params = [...shared, ...(Array.isArray(operation.parameters) ? operation.parameters : [])]
        .map((param) => deref(doc, param))
        .filter((param): param is Json => Boolean(param && typeof param.name === 'string'))
        .map((param) => ({ name: String(param.name), in: String(param.in ?? ''), required: param.required === true || param.in === 'path', example: exampleOf(param) }));
      const responses = object(operation.responses) ?? {};
      out.push({
        method: verb,
        path,
        operationId: typeof operation.operationId === 'string' ? operation.operationId.slice(0, 80) : '',
        summary: typeof operation.summary === 'string' ? operation.summary.slice(0, 200) : '',
        params,
        statuses: Object.keys(responses),
      });
    }
  }
  return out;
}

export function basePathOf(doc: unknown): string {
  const root = object(doc);
  if (!root) return '';
  if (openApiVersion(doc) === '2') return typeof root.basePath === 'string' && root.basePath !== '/' ? root.basePath.replace(/\/$/, '') : '';
  const servers = Array.isArray(root.servers) ? root.servers : [];
  const first = object(servers[0]);
  const url = typeof first?.url === 'string' ? first.url : '';
  if (!url) return '';
  try {
    const parsed = new URL(url, 'http://placeholder.invalid');
    return parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/$/, '');
  } catch {
    return '';
  }
}

function pickStatus(statuses: string[], status: number): string | null {
  if (statuses.includes(String(status))) return String(status);
  const family = `${Math.floor(status / 100)}XX`;
  const range = statuses.find((code) => code.toUpperCase() === family);
  if (range) return range;
  return statuses.includes('default') ? 'default' : null;
}

export function responseSchema(doc: unknown, method: string, path: string, status: number): { declared: boolean; schema: unknown } {
  const paths = object(object(doc)?.paths);
  const item = deref(doc, paths?.[path]);
  const operation = object(item?.[method.toLowerCase()]);
  const responses = object(operation?.responses);
  if (!responses) return { declared: false, schema: null };
  const code = pickStatus(Object.keys(responses), status);
  if (!code) return { declared: false, schema: null };
  const response = deref(doc, responses[code]);
  if (!response) return { declared: true, schema: null };
  if (openApiVersion(doc) === '2') return { declared: true, schema: response.schema ?? null };
  const content = object(response.content);
  if (!content) return { declared: true, schema: null };
  const media = Object.keys(content).find((type) => /json/i.test(type)) ?? null;
  return { declared: true, schema: media ? (object(content[media])?.schema ?? null) : null };
}

function typeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}

function fits(type: string, actual: string): boolean {
  return type === actual || (type === 'number' && actual === 'integer');
}

export function validateSchema(schema: unknown, value: unknown, doc: unknown, options: { structural?: boolean } = {}): SchemaIssue[] {
  const issues: SchemaIssue[] = [];
  const push = (path: string, message: string) => {
    if (issues.length < MAX_ISSUES) issues.push({ path, message });
  };
  const visit = (raw: unknown, current: unknown, path: string, depth: number): void => {
    if (issues.length >= MAX_ISSUES || depth > MAX_DEPTH) return;
    const node = deref(doc, raw);
    if (!node) return;
    if (Array.isArray(node.allOf)) for (const part of node.allOf) visit(part, current, path, depth + 1);
    for (const key of ['anyOf', 'oneOf'] as const) {
      const branches = node[key];
      if (!Array.isArray(branches) || !branches.length) continue;
      const fitsOne = branches.some((branch) => validateSchema(branch, current, doc, options).length === 0);
      if (!fitsOne) push(path, `matches none of the ${key} alternatives`);
    }
    const declared = Array.isArray(node.type) ? (node.type as unknown[]).map(String) : typeof node.type === 'string' ? [node.type] : [];
    const nullable = node.nullable === true || declared.includes('null');
    if (current === null) {
      if (!nullable && declared.length) push(path, `is null but should be ${declared.join(' or ')}`);
      return;
    }
    const actual = typeOf(current);
    const types = declared.filter((type) => type !== 'null');
    if (!types.length && object(node.properties)) types.push('object');
    if (types.length && !types.some((type) => fits(type, actual))) {
      if (!(options.structural && actual === 'integer' && types.includes('number'))) push(path, `is ${actual} but should be ${types.join(' or ')}`);
      return;
    }
    if (!options.structural && Array.isArray(node.enum) && !node.enum.some((item) => JSON.stringify(item) === JSON.stringify(current))) push(path, 'is not one of the allowed values');
    if (!options.structural && 'const' in node && JSON.stringify(node.const) !== JSON.stringify(current)) push(path, 'differs from the constant');
    if (actual === 'object') {
      const record = current as Json;
      const properties = object(node.properties) ?? {};
      if (Array.isArray(node.required)) for (const key of node.required) if (typeof key === 'string' && !(key in record)) push(`${path}.${key}`, 'is required but missing');
      for (const [key, child] of Object.entries(record)) {
        if (key in properties) visit(properties[key], child, `${path}.${key}`, depth + 1);
        else if (!options.structural && node.additionalProperties === false) push(`${path}.${key}`, 'is not allowed');
        else if (object(node.additionalProperties)) visit(node.additionalProperties, child, `${path}.${key}`, depth + 1);
      }
    } else if (actual === 'array') {
      const items = current as unknown[];
      if (node.items) items.slice(0, 50).forEach((item, index) => visit(node.items, item, `${path}[${index}]`, depth + 1));
      if (!options.structural && typeof node.minItems === 'number' && items.length < node.minItems) push(path, `has ${items.length} items, fewer than ${node.minItems}`);
    } else if (!options.structural && actual === 'string') {
      const text = current as string;
      if (typeof node.minLength === 'number' && text.length < node.minLength) push(path, `is shorter than ${node.minLength}`);
      if (typeof node.maxLength === 'number' && text.length > node.maxLength) push(path, `is longer than ${node.maxLength}`);
      if (typeof node.pattern === 'string') {
        try {
          if (!new RegExp(node.pattern).test(text)) push(path, 'does not match the pattern');
        } catch {
          return;
        }
      }
    } else if (!options.structural && (actual === 'number' || actual === 'integer')) {
      const number = current as number;
      if (typeof node.minimum === 'number' && (node.exclusiveMinimum === true ? number <= node.minimum : number < node.minimum)) push(path, `is below ${node.minimum}`);
      if (typeof node.maximum === 'number' && (node.exclusiveMaximum === true ? number >= node.maximum : number > node.maximum)) push(path, `is above ${node.maximum}`);
      if (typeof node.exclusiveMinimum === 'number' && number <= node.exclusiveMinimum) push(path, `is not above ${node.exclusiveMinimum}`);
      if (typeof node.exclusiveMaximum === 'number' && number >= node.exclusiveMaximum) push(path, `is not below ${node.exclusiveMaximum}`);
    }
  };
  visit(schema, value, '$', 0);
  return issues;
}

function successStatus(statuses: string[]): string {
  return statuses.find((code) => /^2\d\d$/.test(code)) ?? (statuses.some((code) => code.toUpperCase() === '2XX') ? '2xx' : '200-299');
}

export function contractSteps(doc: unknown, specUrl: string, limit = 20): HttpStep[] {
  const base = basePathOf(doc);
  const steps: HttpStep[] = [];
  for (const operation of operationsOf(doc)) {
    if (steps.length >= limit) break;
    if (operation.method !== 'get') continue;
    let path = operation.path;
    let usable = true;
    const query: string[] = [];
    for (const param of operation.params) {
      if (param.in === 'path') {
        if (param.example === null) usable = false;
        else path = path.replace(`{${param.name}}`, encodeURIComponent(param.example));
      } else if (param.in === 'query' && param.required) {
        if (param.example === null) usable = false;
        else query.push(`${encodeURIComponent(param.name)}=${encodeURIComponent(param.example)}`);
      } else if (param.required && param.in === 'header') usable = false;
    }
    if (!usable || /[{}]/.test(path)) continue;
    steps.push({
      kind: 'http',
      name: (operation.operationId || `GET ${operation.path}`).slice(0, 80),
      method: 'GET',
      url: `{{base}}${base}${path}${query.length ? `?${query.join('&')}` : ''}`,
      headers: [],
      body: '',
      auth: 'resource',
      assertions: [{ target: 'status', path: '', op: 'equals', value: successStatus(operation.statuses) }],
      compare: null,
      contract: { spec: specUrl, method: 'get', path: operation.path },
    });
  }
  return steps;
}

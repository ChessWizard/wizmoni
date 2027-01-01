import { z } from 'zod';
import { contract, problem } from './contract';
import type { Route, RouteName } from './routes';
import { ROUTES, ROUTE_NAMES, route } from './routes';

type Json = Record<string, unknown>;

const REF = '#/components/schemas/';

function plain(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(plain);
  if (!value || typeof value !== 'object') return value;
  const out: Json = {};
  for (const [key, item] of Object.entries(value)) {
    if (key === '$schema' || key === '$id') continue;
    if ((key === 'minimum' && item === Number.MIN_SAFE_INTEGER) || (key === 'maximum' && item === Number.MAX_SAFE_INTEGER)) continue;
    if (key === 'pattern' && 'format' in value) continue;
    if (key === 'propertyNames' && item && typeof item === 'object' && !('pattern' in item)) continue;
    out[key] = plain(item);
  }
  return out;
}

function nameOf(schema: z.ZodType): string | null {
  return contract.get(schema)?.id ?? null;
}

function shapeOf(schema: z.ZodType): Json {
  const name = nameOf(schema);
  if (name) return { $ref: `${REF}${name}` };
  return plain(z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' })) as Json;
}

function parameters(def: Route): Json[] {
  const list = (place: 'path' | 'query', schema: z.ZodObject | undefined): Json[] => {
    if (!schema) return [];
    const { properties = {}, required = [] } = shapeOf(schema) as { properties?: Record<string, Json>; required?: string[] };
    return Object.entries(properties).map(([name, { description, ...rest }]) => ({ name, in: place, required: place === 'path' || required.includes(name), ...(description ? { description } : {}), schema: rest }));
  };
  const again = { name: 'Idempotency-Key', in: 'header', required: false, description: 'Your own id for this request, up to 200 characters. Sent again with the same key within a day, it is answered with the first result and carried out once.', schema: { type: 'string', maxLength: 200 } };
  return [...list('path', def.params), ...list('query', def.query), ...(def.once ? [again] : [])];
}

function successOf(name: RouteName, def: Route): Json {
  const json = { 'application/json': { schema: shapeOf(def.response) } };
  const events = def.stream ? { 'text/event-stream': { schema: { type: 'string' }, 'x-event': shapeOf(def.stream) } } : {};
  if (name === 'chat.file') return { description: 'The file.', content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } };
  return { description: def.streams === 'always' ? 'Server-sent events; each `data` line is one JSON object.' : 'Done.', content: def.streams === 'always' ? events : { ...json, ...events } };
}

function bodyOf(def: Route): Json {
  if (!def.body) return {};
  const schema = shapeOf(def.body);
  const multipart = { 'multipart/form-data': { schema: { type: 'object', properties: { message: schema, files: { type: 'array', items: { type: 'string', format: 'binary' } } }, required: ['message'] }, encoding: { message: { contentType: 'application/json' } } } };
  return { requestBody: { required: true, content: { 'application/json': { schema }, ...(def.files ? multipart : {}) } } };
}

const SECURITY: Record<Route['auth'], Json[]> = {
  secret: [{ secretKey: [] }],
  publishable: [{ publishableKey: [] }],
  session: [{ chatSession: [] }],
};

export function openApi(version: string): Json {
  const paths: Record<string, Json> = {};
  for (const name of ROUTE_NAMES) {
    const def = route(name);
    const refusal = { description: 'Refused.', content: { 'application/json': { schema: { $ref: `${REF}${nameOf(problem)}` } } } };
    paths[def.path] = {
      ...paths[def.path],
      [def.method.toLowerCase()]: {
        operationId: name,
        tags: [def.tag],
        summary: def.summary,
        security: SECURITY[def.auth],
        ...(def.scope ? { 'x-scope': def.scope, description: `Needs the \`${def.scope}\` permission.` } : {}),
        ...(def.params || def.query || def.once ? { parameters: parameters(def) } : {}),
        ...bodyOf(def),
        responses: { '200': successOf(name, def), default: refusal },
      },
    };
  }
  const { schemas } = z.toJSONSchema(contract, { uri: (id) => `${REF}${id}`, io: 'input', unrepresentable: 'any' });
  return {
    openapi: '3.1.0',
    info: {
      title: 'wizmoni API',
      version,
      description: 'Bots, conversations, tickets and meetings of a wizmoni installation, for the SDKs and for your own code.',
      license: { name: 'Apache-2.0', url: 'https://www.apache.org/licenses/LICENSE-2.0' },
    },
    servers: [{ url: 'http://localhost:3201', description: 'A server on this machine' }],
    tags: [...new Set(Object.values(ROUTES).map((def) => def.tag))].map((name) => ({ name })),
    paths,
    components: {
      securitySchemes: {
        secretKey: { type: 'http', scheme: 'bearer', description: 'A secret key (wzsk_…). Only from a server, never from a page.' },
        publishableKey: { type: 'apiKey', in: 'header', name: 'X-Wizmoni-Key', description: 'A publishable key (wzpk_…). Works only from the sites it lists.' },
        chatSession: { type: 'http', scheme: 'bearer', description: 'The token of a chat session (wzcs_…).' },
      },
      schemas: plain(schemas),
    },
  };
}

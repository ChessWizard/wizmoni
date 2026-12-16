import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { readFailure } from '@/core/claude/failures';
import { STRUCTURED_LIMITS, foldNullableEnums, limitProblems, schemaReport } from '@/core/claude/schema-limits';
import { OutputSchemaError, apiOutputSchema, assertOutputSchema, checkedOutputSchema, cliOutputSchema } from '@/services/claude/output-schema';

const ROOT = join(__dirname, '..');

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sources(path));
    else if (/\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

interface Declared {
  file: string;
  module: string;
  jsonName: string;
  schemaName: string;
}

function declaredSchemas(): Declared[] {
  const found: Declared[] = [];
  for (const file of sources(join(ROOT, 'src'))) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(/export const (\w+) = JSON\.stringify\(z\.toJSONSchema\((\w+)\)\);/g)) {
      const path = relative(join(ROOT, 'src'), file).replace(/\\/g, '/').replace(/\.tsx?$/, '');
      found.push({ file: relative(ROOT, file), module: `@/${path}`, jsonName: match[1], schemaName: match[2] });
    }
  }
  return found;
}

function sentSchemaNames(): { file: string; name: string }[] {
  const out: { file: string; name: string }[] = [];
  for (const file of sources(join(ROOT, 'src/services'))) {
    const text = readFileSync(file, 'utf8');
    for (const call of text.matchAll(/(?:structuredCall|structuredApi)\(\{([\s\S]{0,900}?)\}\)/g)) {
      const name = call[1].match(/\bschema:\s*(\w+)\s*(?:,|\n|$)/)?.[1];
      if (name) out.push({ file: relative(ROOT, file), name });
    }
  }
  return out;
}

type Node = Record<string, unknown>;

describe('structured output schemas', () => {
  const declared = declaredSchemas();

  it('finds every schema the code turns into a JSON schema', () => {
    const names = declared.map((item) => item.schemaName);
    expect(names).toEqual(expect.arrayContaining(['analysisSchema', 'assessmentSchema', 'dashboardPlanSchema', 'pullImpactSchema', 'postmortemSchema']));
  });

  it('sends only schemas this test walks', () => {
    const names = new Set(declared.map((item) => item.schemaName));
    const sent = sentSchemaNames();
    expect(sent.length).toBeGreaterThanOrEqual(5);
    for (const item of sent) expect(names, `${item.file} sends ${item.name}`).toContain(item.name);
  });

  it('keeps every API schema within the structured output limits', async () => {
    for (const item of declared) {
      const exported = (await import(item.module)) as Record<string, unknown>;
      const schema = exported[item.schemaName] as z.ZodType;
      expect(schema, `${item.module}.${item.schemaName}`).toBeDefined();
      const checked = checkedOutputSchema(schema);
      const report = schemaReport(checked.schema);
      expect(checked.problems, `${item.schemaName}: ${checked.problems.join('; ')}`).toEqual([]);
      expect(report.unions, `${item.schemaName} unions at ${report.unionPaths.join(', ')}`).toBeLessThanOrEqual(STRUCTURED_LIMITS.unions);
      expect(report.optional, `${item.schemaName} optional`).toBeLessThanOrEqual(STRUCTURED_LIMITS.optional);
      expect(report.issues, `${item.schemaName} issues`).toEqual([]);
      expect(() => assertOutputSchema(schema)).not.toThrow();
    }
  });

  it('keeps every Claude Code schema within the same union and optional limits', async () => {
    for (const item of declared) {
      const exported = (await import(item.module)) as Record<string, unknown>;
      const json = exported[item.jsonName];
      expect(typeof json, `${item.module}.${item.jsonName}`).toBe('string');
      const sent = JSON.parse(cliOutputSchema(json as string)) as unknown;
      const report = schemaReport(sent);
      expect(report.unions, `${item.jsonName} unions at ${report.unionPaths.join(', ')}`).toBeLessThanOrEqual(STRUCTURED_LIMITS.unions);
      expect(report.optional, `${item.jsonName} optional`).toBeLessThanOrEqual(STRUCTURED_LIMITS.optional);
    }
  });

  it('brings the dashboard plan from over the limit to within it', async () => {
    const { dashboardPlanSchema } = await import('@/core/dashboards/plan');
    const before = schemaReport(betaZodOutputFormat(dashboardPlanSchema).schema);
    const after = schemaReport(apiOutputSchema(dashboardPlanSchema));
    expect(after.unions).toBeLessThanOrEqual(STRUCTURED_LIMITS.unions);
    expect(after.unions).toBeLessThanOrEqual(before.unions);
  });
});

describe('folding nullable enums', () => {
  it('turns a nullable enum into one enum that allows null', () => {
    const raw = betaZodOutputFormat(z.object({ level: z.enum(['low', 'high']).nullable(), note: z.string().nullable() })).schema;
    expect(schemaReport(raw).unions).toBe(2);
    const folded = foldNullableEnums(raw) as Node;
    const properties = folded.properties as Record<string, Node>;
    expect(properties.level.anyOf).toBeUndefined();
    expect(properties.level.enum).toEqual(['low', 'high', null]);
    expect(properties.note.type).toEqual(['string', 'null']);
    expect(schemaReport(folded).unions).toBe(1);
  });

  it('folds literal unions inside arrays and definitions and keeps descriptions', () => {
    const schema = {
      type: 'object',
      additionalProperties: false,
      required: ['rows'],
      properties: {
        rows: {
          type: 'array',
          items: { $ref: '#/$defs/row' },
        },
      },
      $defs: {
        row: {
          type: 'object',
          additionalProperties: false,
          required: ['view'],
          properties: { view: { description: 'how to draw it', anyOf: [{ type: 'string', enum: ['table', 'line'] }, { type: 'null' }] } },
        },
      },
    };
    const folded = foldNullableEnums(schema) as Node;
    const view = ((folded.$defs as Record<string, Node>).row.properties as Record<string, Node>).view;
    expect(view).toEqual({ description: 'how to draw it', enum: ['table', 'line', null] });
    expect(schemaReport(folded).unions).toBe(0);
  });

  it('leaves unions of different shapes alone', () => {
    const schema = { type: 'object', additionalProperties: false, required: ['value'], properties: { value: { anyOf: [{ type: 'string' }, { type: 'number' }] } } };
    expect(foldNullableEnums(schema)).toEqual(schema);
  });

  it('counts type arrays as unions and reports what Claude would refuse', () => {
    const report = schemaReport({
      type: 'object',
      properties: { a: { type: ['string', 'null'] }, b: { type: 'array', minItems: 2, items: { type: 'string' } }, c: { type: 'string', format: 'color' } },
      required: ['a', 'b'],
    });
    expect(report.unions).toBe(1);
    expect(report.optional).toBe(1);
    const kinds = report.issues.map((issue) => issue.problem).join(' | ');
    expect(kinds).toMatch(/minItems/);
    expect(kinds).toMatch(/format/);
    expect(kinds).toMatch(/additionalProperties/);
  });

  it('refuses a schema with too many unions before any call is made', () => {
    const shape: Record<string, z.ZodType> = {};
    for (let index = 0; index < STRUCTURED_LIMITS.unions + 1; index++) shape[`field${index}`] = z.string().nullable();
    const schema = z.object(shape);
    expect(limitProblems(schemaReport(apiOutputSchema(schema)))).not.toEqual([]);
    expect(() => assertOutputSchema(schema)).toThrow(OutputSchemaError);
    try {
      assertOutputSchema(schema);
    } catch (error) {
      expect(readFailure((error as Error).message).kind).toBe('format');
    }
  });
});

describe('reading a failed call', () => {
  const body = {
    type: 'error',
    error: { type: 'invalid_request_error', message: 'Schemas contains too many parameters with union types (17 parameters with type arrays or anyOf). Reduce the number of nullable or union-typed parameters (limit: 16 parameters with unions).' },
    request_id: 'req_011CXexampleRequest',
  };

  it('turns the raw API error into a readable message with the request id kept aside', () => {
    const failure = readFailure(`400 ${JSON.stringify(body)}`);
    expect(failure.kind).toBe('format');
    expect(failure.status).toBe(400);
    expect(failure.type).toBe('invalid_request_error');
    expect(failure.requestId).toBe('req_011CXexampleRequest');
    expect(failure.message).toMatch(/^Schemas contains too many parameters/);
    expect(failure.message).not.toContain('{');
    expect(failure.detailed).toBe(true);
    expect(failure.raw).toContain('"request_id"');
  });

  it('reads the shorter form the engine writes now', () => {
    const failure = readFailure(`Claude rejected the request: ${body.error.message} [invalid_request_error] (request req_011CXexampleRequest)`);
    expect(failure.kind).toBe('format');
    expect(failure.type).toBe('invalid_request_error');
    expect(failure.requestId).toBe('req_011CXexampleRequest');
    expect(failure.message).not.toMatch(/req_011|\[invalid_request_error\]/);
  });

  it('names the usual failures', () => {
    expect(readFailure('401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}').kind).toBe('key');
    expect(readFailure('429 {"type":"error","error":{"type":"rate_limit_error","message":"Number of request tokens has exceeded your rate limit"}}').kind).toBe('rate');
    expect(readFailure('529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}').kind).toBe('overloaded');
    expect(readFailure('No Anthropic API key is configured. Add one in Settings.').kind).toBe('noKey');
    expect(readFailure('Interrupted: the server restarted while Claude was answering.').kind).toBe('interrupted');
    const plain = readFailure('Something unexpected happened.');
    expect(plain).toMatchObject({ kind: 'other', message: 'Something unexpected happened.', detailed: false, requestId: null });
    expect(readFailure(null)).toMatchObject({ kind: 'other', message: '', raw: '' });
  });
});

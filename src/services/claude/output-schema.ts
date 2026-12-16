import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { z } from 'zod';
import { foldNullableEnums, limitProblems, schemaReport } from '@/core/claude/schema-limits';

interface CheckedSchema {
  schema: Record<string, unknown>;
  problems: string[];
}

const checked = new WeakMap<z.ZodType, CheckedSchema>();

export function checkedOutputSchema(schema: z.ZodType): CheckedSchema {
  const known = checked.get(schema);
  if (known) return known;
  const folded = foldNullableEnums(betaZodOutputFormat(schema).schema) as Record<string, unknown>;
  const value = { schema: folded, problems: limitProblems(schemaReport(folded)) };
  checked.set(schema, value);
  return value;
}

export function apiOutputSchema(schema: z.ZodType): Record<string, unknown> {
  return checkedOutputSchema(schema).schema;
}

export function cliOutputSchema(jsonSchema: string): string {
  try {
    return JSON.stringify(foldNullableEnums(JSON.parse(jsonSchema)));
  } catch {
    return jsonSchema;
  }
}

export class OutputSchemaError extends Error {
  constructor(problems: string[]) {
    super(`The answer format is too complex for Claude's structured output: ${problems.slice(0, 3).join('; ')}.`);
    this.name = 'OutputSchemaError';
  }
}

export function assertOutputSchema(schema: z.ZodType): Record<string, unknown> {
  const value = checkedOutputSchema(schema);
  if (value.problems.length) throw new OutputSchemaError(value.problems);
  return value.schema;
}

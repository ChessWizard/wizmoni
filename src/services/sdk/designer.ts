import type { z } from 'zod';
import { saidInstead } from '@/core/claude/attempts';
import type { EngineFile } from '@/core/files/claude';
import { targetFor } from '@/services/bots/designer';
import { structuredCall } from '@/services/claude/engines';
import { assistantSettings } from '@/services/settings/settings';

export interface PlanRequest<S extends z.ZodType> {
  userId: string;
  schema: S;
  jsonSchema: string;
  jsonShape: string;
  context: string;
  instruction: string;
  /** What was asked before in the same conversation, the oldest first. */
  earlier: readonly string[];
  prompt: string;
  reference: string;
  files?: readonly EngineFile[];
}

/** Asks Claude for one plan about the SDK. The answer has the shape that was asked for, or there is an error that says why not. */
export async function planned<S extends z.ZodType>({ userId, earlier, prompt, reference, context, ...rest }: PlanRequest<S>): Promise<{ plan: z.infer<S>; model: string } | { error: string }> {
  const [target, settings] = await Promise.all([targetFor(userId), assistantSettings()]);
  if ('error' in target) return target;
  const scope = settings.analysis;
  const blocks = [context, ...(earlier.length ? [`<earlier_requests>\n${earlier.map((text, index) => `${index + 1}. ${text}`).join('\n\n')}\n</earlier_requests>`] : []), `<request>\n${prompt}\n</request>`, ...(reference.trim() ? [`<reference_material>\n${reference}\n</reference_material>`] : [])];
  const outcome = await structuredCall({ ...rest, target: target.target, context: blocks.join('\n\n'), model: scope.model, effort: scope.effort });
  if (!outcome.result) return { error: saidInstead(outcome.text) || 'Claude returned no plan.' };
  return { plan: outcome.result, model: outcome.model ?? scope.model };
}

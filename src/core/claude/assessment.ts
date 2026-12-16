import { z } from 'zod';
import type { PeriodicAnalysis } from './periodic';
import type { OutputLanguage } from './prompts';
import { RISKS } from './prompts';

export const ASSESSMENT_CONFIDENCES = ['high', 'medium', 'low'] as const;
export const ESTIMATE_VERDICTS = ['agrees', 'sooner', 'later', 'unlikely', 'none'] as const;
export const URGENCIES = ['now', 'soon', 'later'] as const;

export const assessmentSchema = z.object({
  summary: z.string().describe('Two to four sentences: the overall reading, the most important risk and when it is expected.'),
  risk: z.enum(RISKS),
  confidence: z.enum(ASSESSMENT_CONFIDENCES),
  items: z.array(
    z.object({
      ref: z.string().describe('The ref of the computed row this item is about, copied exactly; an empty string when it concerns the whole system.'),
      title: z.string(),
      detail: z.string(),
      risk: z.enum(RISKS),
      expectedAt: z.string().nullable().describe('The calendar date (YYYY-MM-DD) the problem is expected, or null when the data cannot support a date.'),
      estimate: z.enum(ESTIMATE_VERDICTS).describe('How this reading compares with the computed estimate for the same row: agrees, sooner, later, unlikely, or none when there is no computed estimate.'),
      confidence: z.enum(ASSESSMENT_CONFIDENCES),
    }),
  ),
  assumptions: z.array(z.string()),
  actions: z.array(z.object({ title: z.string(), detail: z.string(), urgency: z.enum(URGENCIES) })),
  watch: z.array(z.string()),
});
export type Assessment = z.infer<typeof assessmentSchema>;
export type AssessmentItem = Assessment['items'][number];

export const ASSESSMENT_JSON_SCHEMA = JSON.stringify(z.toJSONSchema(assessmentSchema));

export const ASSESSMENT_JSON_SHAPE = `Reply with one JSON object and nothing else, in this shape:
{"summary": string, "risk": "low"|"medium"|"high"|"critical", "confidence": "high"|"medium"|"low", "items": [{"ref": string, "title": string, "detail": string, "risk": "low"|"medium"|"high"|"critical", "expectedAt": string|null, "estimate": "agrees"|"sooner"|"later"|"unlikely"|"none", "confidence": "high"|"medium"|"low"}], "assumptions": string[], "actions": [{"title": string, "detail": string, "urgency": "now"|"soon"|"later"}], "watch": string[]}`;

const COMMON = `Use the history digest, the recent incidents and the recent deploys in the context, not only the computed numbers: say whether a trend is new, growing, recurring or usual, and whether an incident or a deploy explains a change. Give one item per risk worth attention, each with the ref of the computed row it is about (copied exactly, or an empty string for the whole system), a short title, the detail with numbers, its risk, the date you expect it as YYYY-MM-DD (null when the data cannot support a date; never invent one), how your reading compares with the computed estimate (agrees, sooner, later, unlikely, or none when there is no computed estimate) and your confidence. List the assumptions your reading rests on. Give a prioritised list of actions (a short title, the concrete change with numbers, and its urgency) and the metrics to watch until the next review. If nothing needs attention, say so plainly, set the risk to low and keep the lists short.`;

export const ASSESSMENT_INSTRUCTIONS: Record<PeriodicAnalysis, string> = {
  system: `This is the scheduled system review. The context ends with what wizmoni computed from the relations between resources and their measured metrics: flow balance (whether consumers keep up with producers, backlogs, drain and fill times), the paths from each entry point with their bottleneck headroom, and the single points of failure. Judge whether the system can carry its current load and the load its growth implies, where it would fail first, and which dependencies are fragile. ${COMMON}`,
  forecast: `This is the scheduled review of the capacity forecast. The context ends with what wizmoni computed from the collected hourly history: for each resource metric (its ref), the current value, the limit and where it comes from, the target at the configured utilisation, the weekly growth, the seasonality, the fit's confidence and backtest error, and the dates the fitted trend reaches the target and the limit (expected and earliest). Check each estimate against the history, the incidents and the deploys: a deploy or an incident may have bent the trend, a seasonal peak may come sooner, a one-off spike may make a crossing unlikely. ${COMMON}`,
  whatif: `This is the scheduled review of the load scenarios. The context ends with what wizmoni simulated from measured rates for growing traffic across the whole system (each step multiplies today's peak load): what breaks first at each step, which resources must be raised and to what level, and for each entry point its measured daily volume, peak factor and weekly growth with the date its traffic would reach each step if that growth continues. Say which step is realistic in which time frame, what has to change before then and in what order. ${COMMON}`,
};

const LANGUAGE_NAME: Record<OutputLanguage, string> = { en: 'English', tr: 'Turkish' };

export function assessmentLanguageInstruction(language: OutputLanguage): string {
  return `\n\nWrite every sentence of the answer (the summary, each item's title and detail, the assumptions, each action's title and detail, and what to watch) in ${LANGUAGE_NAME[language]}. Keep the JSON keys, the refs, the dates and the fixed values (risk, confidence, estimate, urgency) exactly as specified. Keep the names of resources, streams, consumers, subjects, metrics and settings unchanged.`;
}

export function isAssessment(value: unknown): value is Assessment {
  return assessmentSchema.safeParse(value).success;
}

export function expectedDay(item: Pick<AssessmentItem, 'expectedAt'>): number | null {
  if (!item.expectedAt || !/^\d{4}-\d{2}-\d{2}/.test(item.expectedAt)) return null;
  const at = Date.parse(`${item.expectedAt.slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(at) ? at : null;
}

export function assessmentMarkdown(assessment: Assessment): string {
  const lines = [assessment.summary, ''];
  for (const item of assessment.items) lines.push(`- **${item.title}** (${item.risk}${item.expectedAt ? `, ${item.expectedAt}` : ''}): ${item.detail}`);
  if (assessment.assumptions.length) {
    lines.push('');
    for (const assumption of assessment.assumptions) lines.push(`- ${assumption}`);
  }
  if (assessment.actions.length) {
    lines.push('');
    assessment.actions.forEach((action, index) => lines.push(`${index + 1}. **${action.title}** (${action.urgency}): ${action.detail}`));
  }
  return lines.join('\n').trim();
}

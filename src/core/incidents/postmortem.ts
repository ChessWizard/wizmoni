import { z } from 'zod';

export const postmortemSchema = z.object({
  title: z.string(),
  summary: z.string(),
  impact: z.string(),
  detection: z.string(),
  trigger: z.string(),
  rootCause: z.string(),
  resolution: z.string(),
  timeline: z.array(z.object({ at: z.string(), event: z.string() })),
  contributing: z.array(z.string()),
  wentWell: z.array(z.string()),
  wentWrong: z.array(z.string()),
  actionItems: z.array(
    z.object({
      title: z.string(),
      detail: z.string(),
      kind: z.enum(['prevent', 'detect', 'mitigate', 'process']),
      priority: z.enum(['high', 'medium', 'low']),
    }),
  ),
  lessons: z.array(z.string()),
});
export type PostmortemResult = z.infer<typeof postmortemSchema>;

export const POSTMORTEM_JSON_SCHEMA = JSON.stringify(z.toJSONSchema(postmortemSchema));

export const POSTMORTEM_JSON_SHAPE = `Reply with one JSON object and nothing else, in this shape:
{"title": string, "summary": string, "impact": string, "detection": string, "trigger": string, "rootCause": string, "resolution": string, "timeline": [{"at": string, "event": string}], "contributing": string[], "wentWell": string[], "wentWrong": string[], "actionItems": [{"title": string, "detail": string, "kind": "prevent"|"detect"|"mitigate"|"process", "priority": "high"|"medium"|"low"}], "lessons": string[]}`;

export const POSTMORTEM_INSTRUCTION = `The context ends with an incident that wizmoni recorded: its timeline (findings that opened and resolved, acknowledgements, pages, notes, flows that ran, runbook steps), the findings with their evidence, the deploys and changes made around it, and the metrics of the resources involved. Write a blameless postmortem an engineering team can review. Say what happened and what users or systems felt (impact, with numbers and durations from the data), how it was detected and how long detection took, what triggered it, the root cause and the contributing factors, how it was resolved and how long that took. Build the timeline from the recorded events, with times in UTC. Say what went well and what went wrong without blaming people. End with concrete action items, each with its kind (prevent, detect, mitigate, process) and priority, and the lessons learnt. Where the data does not show something, say so instead of guessing.`;

export interface PostmortemLabels {
  summary: string;
  impact: string;
  detection: string;
  trigger: string;
  rootCause: string;
  resolution: string;
  timeline: string;
  contributing: string;
  wentWell: string;
  wentWrong: string;
  actionItems: string;
  lessons: string;
  kind: Record<'prevent' | 'detect' | 'mitigate' | 'process', string>;
  priority: Record<'high' | 'medium' | 'low', string>;
  none: string;
  fill: string;
  severity: string;
  started: string;
  resolved: string;
  ongoing: string;
  duration: string;
}

export interface PostmortemFacts {
  severity: string;
  startedAt: string;
  resolvedAt: string | null;
  duration: string | null;
}

function text(value: string, none: string): string {
  return value.trim() ? value : `_${none}_`;
}

function factLines(facts: PostmortemFacts, labels: PostmortemLabels): string {
  const lines = [`- **${labels.severity}:** ${facts.severity}`, `- **${labels.started}:** ${facts.startedAt}`, `- **${labels.resolved}:** ${facts.resolvedAt ?? labels.ongoing}`];
  if (facts.duration) lines.push(`- **${labels.duration}:** ${facts.duration}`);
  return lines.join('\n');
}

function list(items: string[], none: string): string {
  return items.length ? items.map((item) => `- ${item}`).join('\n') : `_${none}_`;
}

export function postmortemMarkdown(result: PostmortemResult, labels: PostmortemLabels, facts: PostmortemFacts | null = null): string {
  const sections = [
    `# ${result.title}`,
    ...(facts ? [factLines(facts, labels)] : []),
    `## ${labels.summary}\n\n${text(result.summary, labels.none)}`,
    `## ${labels.impact}\n\n${text(result.impact, labels.none)}`,
    `## ${labels.timeline}\n\n${result.timeline.length ? result.timeline.map((item) => `- **${item.at}** ${item.event}`).join('\n') : `_${labels.none}_`}`,
    `## ${labels.detection}\n\n${text(result.detection, labels.none)}`,
    `## ${labels.trigger}\n\n${text(result.trigger, labels.none)}`,
    `## ${labels.rootCause}\n\n${text(result.rootCause, labels.none)}`,
    `## ${labels.contributing}\n\n${list(result.contributing, labels.none)}`,
    `## ${labels.resolution}\n\n${text(result.resolution, labels.none)}`,
    `## ${labels.wentWell}\n\n${list(result.wentWell, labels.none)}`,
    `## ${labels.wentWrong}\n\n${list(result.wentWrong, labels.none)}`,
    `## ${labels.actionItems}\n\n${
      result.actionItems.length
        ? result.actionItems.map((item) => `- [ ] **${item.title}** (${labels.kind[item.kind]} · ${labels.priority[item.priority]})${item.detail ? `: ${item.detail}` : ''}`).join('\n')
        : `_${labels.none}_`
    }`,
    `## ${labels.lessons}\n\n${list(result.lessons, labels.none)}`,
  ];
  return `${sections.join('\n\n')}\n`;
}

export interface PostmortemTemplateInput {
  title: string;
  startedAt: string;
  resolvedAt: string | null;
  duration: string | null;
  severity: string;
  timeline: { at: string; event: string }[];
}

export function postmortemTemplate(input: PostmortemTemplateInput, labels: PostmortemLabels): string {
  return postmortemMarkdown(
    {
      title: input.title,
      summary: '',
      impact: '',
      detection: '',
      trigger: '',
      rootCause: '',
      resolution: '',
      timeline: input.timeline,
      contributing: [],
      wentWell: [],
      wentWrong: [],
      actionItems: [],
      lessons: [],
    },
    { ...labels, none: labels.fill },
    { severity: input.severity, startedAt: input.startedAt, resolvedAt: input.resolvedAt, duration: input.duration },
  );
}

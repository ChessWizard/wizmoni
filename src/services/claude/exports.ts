import { assessmentSchema, expectedDay } from '@/core/claude/assessment';
import type { Assessment } from '@/core/claude/assessment';
import type { AnalysisResult } from '@/core/claude/prompts';
import { analysisSchema } from '@/core/claude/prompts';
import { analysisReaders } from '@/core/claude/readers';
import { shownText } from '@/core/claude/shown';
import type { DocumentBlock, DocumentFact, DocumentFormat, DocumentTone } from '@/core/documents/model';
import { bullets, heading, lowered, paragraph, tableBlock } from '@/core/documents/model';
import type { ExportSource } from '@/core/files/exports';
import type { FileView } from '@/core/files/model';
import type { Block } from '@/core/markdown/parse';
import { inlineText, parseInline, parseMarkdown } from '@/core/markdown/parse';
import { plainText } from '@/core/markdown/plain';
import { toPlain } from '@/core/meet/format';
import { actionView } from '@/services/assistant/actions';
import { apiAccess, apiAnyFeature, apiFeature } from '@/services/auth/guard';
import { stepView } from '@/services/bots/advisor-steps';
import { meetingDetail } from '@/services/bots/meetings';
import type { MeetingDetail } from '@/services/bots/meetings';
import { prisma } from '@/services/db/client';
import type { Look, Rendered } from '@/services/documents/render';
import { momentIn, renderParts, renderText } from '@/services/documents/render';
import { uploaderFor } from '@/services/files/access';
import { filesOfAdvice, filesOfMessages } from '@/services/files/store';
import { adviceTitle } from '@/shared/i18n/bot-texts';
import { analysisTitle } from '@/shared/i18n/analysis-texts';
import { NUMBER_LOCALE, isLocale } from '@/shared/i18n/config';
import type { MessageKey, Translator } from '@/shared/i18n/translate';
import { createTranslator, translateDynamic } from '@/shared/i18n/translate';
import { analysisDetail } from './detail';
import type { AnalysisDetail } from './detail';

interface Made {
  title: string;
  subtitle?: string;
  facts: DocumentFact[];
  at: number;
  look: Look;
  blocks?: DocumentBlock[];
  text?: string;
}

interface Writer {
  t: Translator;
  look: Look;
  when: (at: number) => string;
}

const RISK_TONE: Record<string, DocumentTone> = { low: 'ok', medium: 'info', high: 'warn', critical: 'crit' };
const URGENCY_TONE = { now: 'crit', soon: 'warn', later: 'info' } as const;
const SEVERITY_TONE: Record<string, DocumentTone> = { CRIT: 'crit', WARN: 'warn', INFO: 'info' };

function writerFor(look: Look): Writer {
  return { t: createTranslator(look.locale), look, when: (at) => momentIn(look, at) };
}

const facts = (list: readonly (DocumentFact | null)[]): DocumentFact[] => list.filter((fact): fact is DocumentFact => fact !== null && fact.value !== '');

const said = (items: readonly string[], checked?: readonly boolean[]): Block => ({ kind: 'list', ordered: false, start: 1, loose: false, items: items.map((item, index) => ({ checked: checked ? (checked[index] ?? false) : null, blocks: parseMarkdown(item) })) });

const oneLine = (text: string) => inlineText(parseInline(text)).replace(/\s+/g, ' ').trim();

function shortened(text: string, most = 100): string {
  const line = plainText(text).split('\n')[0] ?? '';
  return line.length <= most ? line : `${line.slice(0, most).replace(/\s+\S*$/, '')}…`;
}

const names = (files: readonly FileView[], t: Translator): Block[] => (files.length ? [paragraph(`${t('documents.files')}: ${files.map((file) => file.name).join(', ')}`)] : []);

function questionBlocks(question: string, files: readonly FileView[], t: Translator): DocumentBlock[] {
  const title = shortened(question) || files.map((file) => file.name).join(', ') || t('documents.question');
  const whole = question.trim();
  const [first = ''] = whole.split('\n');
  const more = first.replace(/\s+/g, ' ').trim() === title ? whole.slice(first.length).trim() : whole;
  return [heading(2, title), ...(more ? [{ kind: 'quote', tone: null, blocks: more.split(/\n{2,}/).map((part) => paragraph(part.replace(/\n/g, ' '))) } satisfies Block] : []), ...names(files, t)];
}

function resultBlocks(result: AnalysisResult, { t }: Writer): DocumentBlock[] {
  return [
    ...parseMarkdown(result.summary),
    ...(result.causes.length ? [heading(2, t('analysis.causes')), said(result.causes)] : []),
    ...(result.actions.length ? [heading(2, t('analysis.actions'))] : []),
    ...result.actions.map((action, index): DocumentBlock => ({
      kind: 'panel',
      tone: URGENCY_TONE[action.urgency],
      tag: t(`analysis.urgency.${action.urgency}` as MessageKey),
      title: `${index + 1}. ${oneLine(action.title)}`,
      blocks: [...parseMarkdown(action.detail), paragraph([t(`analysis.kind.${action.kind}` as MessageKey), action.automatable ? t('analysis.automatable') : ''].filter(Boolean).join(' · '))],
    })),
    ...(result.watch.length ? [heading(2, t('analysis.watch')), said(result.watch)] : []),
  ];
}

function assessmentBlocks(assessment: Assessment, { t, look }: Writer): DocumentBlock[] {
  const day = (at: number) => new Intl.DateTimeFormat(NUMBER_LOCALE[look.locale], { dateStyle: 'medium', timeZone: 'UTC' }).format(at);
  return [
    ...parseMarkdown(assessment.summary),
    ...(assessment.items.length ? [heading(2, t('assessment.items'))] : []),
    ...assessment.items.map((item): DocumentBlock => {
      const at = expectedDay(item);
      return {
        kind: 'panel',
        tone: RISK_TONE[item.risk],
        tag: t(`analysis.risk.${item.risk}` as MessageKey),
        title: oneLine(item.title),
        blocks: [
          ...(item.ref ? [paragraph(item.ref)] : []),
          ...parseMarkdown(item.detail),
          paragraph([at ? t('assessment.expected', { date: day(at) }) : t('assessment.noDate'), t(`assessment.estimate.${item.estimate}` as MessageKey), t(`assessment.confidence.${item.confidence}` as MessageKey)].join(' · ')),
        ],
      };
    }),
    ...(assessment.assumptions.length ? [heading(2, t('assessment.assumptions')), said(assessment.assumptions)] : []),
    ...(assessment.actions.length ? [heading(2, t('analysis.actions'))] : []),
    ...assessment.actions.map((action, index): DocumentBlock => ({ kind: 'panel', tone: URGENCY_TONE[action.urgency], tag: t(`analysis.urgency.${action.urgency}` as MessageKey), title: `${index + 1}. ${oneLine(action.title)}`, blocks: parseMarkdown(action.detail) })),
    ...(assessment.watch.length ? [heading(2, t('analysis.watch')), said(assessment.watch)] : []),
  ];
}

function analysisBlocks(detail: Pick<AnalysisDetail, 'kind' | 'actions' | 'text' | 'summary'>, writer: Writer): DocumentBlock[] {
  const result = analysisSchema.safeParse(detail.actions);
  if (result.success) return resultBlocks(result.data, writer);
  const assessment = assessmentSchema.safeParse(detail.actions);
  if (assessment.success) return assessmentBlocks(assessment.data, writer);
  return parseMarkdown(shownText(detail));
}

const languageOf = (value: string | null, look: Look): Look => (isLocale(value) ? { ...look, locale: value } : look);

async function answer(id: string, look: Look): Promise<Made | null> {
  const row = await prisma.chatMessage.findUnique({ where: { id }, include: { session: { include: { project: { select: { name: true } } } } } });
  if (!row || row.role !== 'assistant' || !row.content.trim() || !(await apiAccess('assistant', 'view', row.session.projectId))) return null;
  const { t, when } = writerFor(look);
  const at = row.createdAt.getTime();
  const model = (row.meta as { model?: unknown } | null)?.model;
  return {
    title: row.session.title || t('assistant.claude'),
    facts: facts([{ label: t('documents.fact.project'), value: row.session.project.name }, typeof model === 'string' ? { label: t('documents.fact.model'), value: model } : null, { label: t('documents.fact.at'), value: when(at) }]),
    at,
    look,
    text: row.content,
  };
}

async function chat(id: string, look: Look): Promise<Made | null> {
  const row = await prisma.chatSession.findUnique({ where: { id }, include: { project: { select: { name: true } }, messages: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }, actions: { orderBy: { createdAt: 'asc' } } } });
  if (!row || !row.messages.length || !(await apiAccess('assistant', 'view', row.projectId))) return null;
  const { t, when } = writerFor(look);
  const files = await filesOfMessages(row.messages.map((message) => message.id));
  const blocks = row.messages.flatMap((message): DocumentBlock[] => {
    const attached = files.get(message.id) ?? [];
    if (message.role === 'user') return questionBlocks(message.content, attached, t);
    const proposed = row.actions.filter((action) => action.messageId === message.id).map((action) => actionView(action));
    return [
      ...lowered(parseMarkdown(message.content), 2),
      ...names(attached, t),
      ...(proposed.length ? [tableBlock([t('documents.change'), t('documents.fact.status')], proposed.map((action) => [`${translateDynamic(look.locale, `assistant.action.kind.${action.kind}`, undefined, action.kind)}: ${action.preview.target}${action.preview.changes.map((change) => ` · ${change.field}: ${change.from} → ${change.to}`).join('')}`, translateDynamic(look.locale, `assistant.action.status.${action.status}`, undefined, action.status)]))] : []),
    ];
  });
  const first = row.messages[0].createdAt.getTime();
  const last = row.messages[row.messages.length - 1].createdAt.getTime();
  return {
    title: row.title || t('assistant.claude'),
    facts: facts([
      { label: t('documents.fact.project'), value: row.project.name },
      { label: t('documents.fact.questions'), value: String(row.messages.filter((message) => message.role === 'user').length) },
      { label: t('documents.fact.started'), value: when(first) },
      last === first ? null : { label: t('documents.fact.last'), value: when(last) },
    ]),
    at: last,
    look,
    blocks,
  };
}

async function analysis(id: string, look: Look): Promise<Made | null> {
  const row = await prisma.analysis.findUnique({ where: { id }, select: { kind: true, projectId: true, status: true, project: { select: { name: true } } } });
  if (!row || row.status !== 'SUCCEEDED' || !(await apiAnyFeature(analysisReaders(row.kind), row.projectId))) return null;
  const detail = await analysisDetail(id);
  if (!detail) return null;
  const writer = writerFor(languageOf(detail.language, look));
  const { t, when } = writer;
  const risk = (detail.actions as { risk?: unknown } | null)?.risk;
  const at = detail.finishedAt ?? detail.createdAt;
  const blocks: DocumentBlock[] = [...(detail.question ? [...questionBlocks(detail.question, detail.files, t).slice(1), ...analysisBlocks(detail, writer)] : analysisBlocks(detail, writer))];
  if (!detail.rootId)
    for (const item of detail.followUps.filter((entry) => entry.status === 'SUCCEEDED')) {
      const next = await prisma.analysis.findUnique({ where: { id: item.id }, select: { kind: true, actions: true, text: true, summary: true } });
      if (next) blocks.push(...questionBlocks(item.question, [], t), ...lowered(analysisBlocks(next, writer), 1));
    }
  if (!blocks.length) return null;
  return {
    title: detail.question ? shortened(detail.question) : analysisTitle(detail, t),
    facts: facts([
      { label: t('documents.fact.project'), value: row.project.name },
      { label: t('documents.fact.kind'), value: translateDynamic(t.locale, `analyses.kind.${detail.kind}`, undefined, detail.kind) },
      detail.resourceName ? { label: t('documents.fact.resource'), value: detail.resourceName } : null,
      typeof risk === 'string' && risk in RISK_TONE ? { label: t('documents.fact.risk'), value: t(`analysis.risk.${risk}` as MessageKey), tone: RISK_TONE[risk] } : null,
      { label: t('documents.fact.model'), value: [detail.model, detail.effort].filter(Boolean).join(' · ') },
      { label: t('documents.fact.at'), value: when(at) },
      detail.by ? { label: t('documents.fact.by'), value: detail.by } : null,
    ]),
    at,
    look: writer.look,
    blocks,
  };
}

async function ownAdvice(where: { id: string } | { messages: { some: { id: string } } }) {
  const reader = await uploaderFor('bots', null);
  if (!reader) return null;
  return prisma.botAdvice.findFirst({ where: { ...where, createdById: reader.id }, include: { bot: { select: { name: true } }, messages: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }, steps: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } } });
}

async function adviceAnswer(id: string, look: Look): Promise<Made | null> {
  const row = await ownAdvice({ messages: { some: { id } } });
  const message = row?.messages.find((entry) => entry.id === id);
  if (!row || !message || message.role !== 'assistant' || !message.content.trim()) return null;
  const { t, when } = writerFor(look);
  const at = message.createdAt.getTime();
  return { title: row.title || t('assistant.claude'), facts: facts([row.bot ? { label: t('documents.fact.bot'), value: row.bot.name } : null, { label: t('documents.fact.at'), value: when(at) }]), at, look, text: message.content };
}

async function advice(id: string, look: Look): Promise<Made | null> {
  const row = await ownAdvice({ id });
  if (!row || !row.messages.length) return null;
  const { t, when } = writerFor(look);
  const files = await filesOfAdvice(row.messages.map((message) => message.id));
  const blocks = row.messages.flatMap((message): DocumentBlock[] => {
    const attached = files.get(message.id) ?? [];
    if (message.role === 'user') return questionBlocks(message.content, attached, t);
    const steps = row.steps.filter((step) => step.messageId === message.id).map(stepView);
    return [
      ...lowered(parseMarkdown(message.content), 2),
      ...names(attached, t),
      ...(steps.length ? [tableBlock([t('documents.change'), t('documents.fact.status')], steps.map((step) => [`${adviceTitle(step.payload, t)}${step.payload.input.reason ? `: ${oneLine(step.payload.input.reason)}` : ''}`, step.status === 'open' ? t('documents.waiting') : t(step.replaced ? 'bots.advisor.status.replaced' : `bots.advisor.status.${step.status}`)]))] : []),
    ];
  });
  const first = row.messages[0].createdAt.getTime();
  const last = row.messages[row.messages.length - 1].createdAt.getTime();
  return {
    title: row.title || t('assistant.claude'),
    facts: facts([row.bot ? { label: t('documents.fact.bot'), value: row.bot.name } : null, { label: t('documents.fact.questions'), value: String(row.messages.filter((message) => message.role === 'user').length) }, { label: t('documents.fact.started'), value: when(first) }, last === first ? null : { label: t('documents.fact.last'), value: when(last) }]),
    at: last,
    look,
    blocks,
  };
}

function lasted(from: number, to: number, t: Translator): string {
  const minutes = Math.max(1, Math.round((to - from) / 60_000));
  return minutes >= 60 ? t('meet.detail.hours', { hours: Math.floor(minutes / 60), minutes: minutes % 60 }) : t('meet.detail.minutes', { minutes });
}

async function meetingOf(id: string): Promise<{ bot: string; detail: MeetingDetail } | null> {
  if (!(await apiFeature('bots.meetings'))) return null;
  const row = await prisma.botMeeting.findUnique({ where: { id }, select: { botId: true, bot: { select: { name: true } } } });
  const detail = row ? await meetingDetail(row.botId, id) : null;
  return row && detail ? { bot: row.bot.name, detail } : null;
}

function meetingFacts(bot: string, detail: MeetingDetail, { t, when }: Writer): DocumentFact[] {
  const people = [...new Set(detail.utterances.filter((line) => line.kind === 'speech' || line.kind === 'chat').map((line) => line.speaker).filter(Boolean))];
  return facts([
    { label: t('documents.fact.bot'), value: bot },
    detail.project ? { label: t('documents.fact.project'), value: detail.project.name } : null,
    { label: t('documents.fact.started'), value: when(detail.startedAt ?? detail.createdAt) },
    detail.startedAt && detail.endedAt ? { label: t('documents.fact.duration'), value: lasted(detail.startedAt, detail.endedAt, t) } : null,
    people.length ? { label: t('documents.fact.people'), value: people.join(', ') } : null,
  ]);
}

async function meeting(id: string, look: Look): Promise<Made | null> {
  const found = await meetingOf(id);
  const report = found?.detail.report;
  if (!found || !report) return null;
  const { detail } = found;
  const writer = writerFor(look);
  const { t } = writer;
  return {
    title: detail.title,
    subtitle: t('meet.report.title'),
    facts: meetingFacts(found.bot, detail, writer),
    at: detail.reportAt ?? detail.createdAt,
    look,
    blocks: [
      heading(2, t('meet.report.summary')),
      ...lowered(parseMarkdown(report.summary), 2),
      ...(report.topics.length ? [heading(2, t('meet.report.topics'))] : []),
      ...report.topics.flatMap((topic) => [...(topic.title ? [heading(3, topic.title)] : []), ...(topic.notes.length ? [bullets(topic.notes)] : [])]),
      ...(report.decisions.length ? [heading(2, t('meet.report.decisions')), bullets(report.decisions)] : []),
      ...(detail.items.length ? [heading(2, t('meet.items.title')), said(detail.items.map((item) => [item.text, item.owner ? t('meet.items.owner', { name: item.owner }) : '', item.due ? t('meet.items.due', { due: item.due }) : ''].filter(Boolean).join(' · ')), detail.items.map((item) => item.done))] : []),
      ...(report.openQuestions.length ? [heading(2, t('meet.report.openQuestions')), bullets(report.openQuestions)] : []),
    ],
  };
}

async function transcript(id: string, look: Look): Promise<Made | null> {
  const found = await meetingOf(id);
  if (!found) return null;
  const { detail, bot } = found;
  const lines = detail.utterances.filter((line) => line.kind !== 'event' && line.text.trim());
  if (!lines.length) return null;
  const writer = writerFor(look);
  const { t } = writer;
  const clock = new Intl.DateTimeFormat(NUMBER_LOCALE[look.locale], { hour: '2-digit', minute: '2-digit', second: '2-digit', ...(look.timeZone ? { timeZone: look.timeZone } : {}) });
  return {
    title: detail.title,
    subtitle: t('meet.transcript.title'),
    facts: meetingFacts(bot, detail, writer),
    at: detail.endedAt ?? detail.createdAt,
    look,
    blocks: lines.map((line): Block => ({ kind: 'paragraph', children: [{ kind: 'strong', children: [{ kind: 'text', text: line.kind === 'bot' ? bot : line.speaker || t('meet.someone') }] }, { kind: 'text', text: ` · ${clock.format(line.at)}${line.kind === 'chat' ? ` · ${t('meet.transcript.chat')}` : ''}` }, { kind: 'break' }, { kind: 'text', text: (line.kind === 'bot' ? toPlain(line.text) : line.text).replace(/\s*\n\s*/g, ' ') }] })),
  };
}

async function postmortem(id: string, look: Look): Promise<Made | null> {
  const row = await prisma.incident.findUnique({ where: { id }, include: { project: { select: { name: true } } } });
  if (!row?.postmortem?.trim() || !(await apiAccess('incidents', 'view', row.projectId))) return null;
  const { t, when } = writerFor(look);
  const lead = !row.title && row.leadFindingId ? await prisma.finding.findUnique({ where: { id: row.leadFindingId }, select: { ruleKey: true, params: true } }) : null;
  const name = row.title ?? (lead ? translateDynamic(look.locale, `rule.${lead.ruleKey}.title`, lead.params as Record<string, string | number>, lead.ruleKey) : '');
  return {
    title: [`#${row.number}`, name].filter(Boolean).join(' '),
    subtitle: t('incident.postmortem'),
    facts: facts([
      { label: t('documents.fact.project'), value: row.project.name },
      { label: t('documents.fact.severity'), value: t(`severity.${row.severity}` as MessageKey), tone: SEVERITY_TONE[row.severity] },
      { label: t('documents.fact.started'), value: when(row.startedAt.getTime()) },
      row.resolvedAt ? { label: t('documents.fact.resolved'), value: when(row.resolvedAt.getTime()) } : null,
      row.resolvedAt ? { label: t('documents.fact.duration'), value: lasted(row.startedAt.getTime(), row.resolvedAt.getTime(), t) } : null,
    ]),
    at: (row.resolvedAt ?? row.updatedAt).getTime(),
    look,
    text: row.postmortem,
  };
}

const MAKERS: Record<ExportSource, (id: string, look: Look) => Promise<Made | null>> = { answer, chat, analysis, adviceAnswer, advice, meeting, transcript, postmortem };

/** One of Claude's texts as a document, for the people who may read it on screen; null for everyone else. */
export async function exportedText(of: ExportSource, id: string, format: DocumentFormat, look: Look): Promise<(Rendered & { title: string }) | null> {
  const made = await MAKERS[of](id, look);
  if (!made) return null;
  const { title, subtitle, facts: list } = made;
  const place = { ...made.look, at: made.at };
  const file = made.text === undefined ? renderParts({ title, subtitle, facts: list, blocks: made.blocks ?? [] }, format, place) : renderText({ title, subtitle, facts: list, text: made.text }, format, place);
  return { ...file, title };
}

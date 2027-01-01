import type { BotConfig } from '@/core/bots/model';
import { primaryOf } from '@/core/bots/model';
import { saidInstead, toldFailure } from '@/core/claude/attempts';
import { resolveChoice } from '@/core/claude/processes';
import type { MeetLanguage } from '@/core/meet/model';
import { fullTranscript, meetSettingsSchema, participantsOf } from '@/core/meet/model';
import { MEETING_REPORT_JSON_SCHEMA, MEETING_REPORT_JSON_SHAPE, cleanReport, meetingReportSchema, reportContext, reportInstruction } from '@/core/meet/report';
import { structuredCall } from '@/services/claude/engines';
import { projectClaude } from '@/services/settings/project-claude';
import { anthropicKey, assistantSettings } from '@/services/settings/settings';
import { channelSettings } from './channels';
import { claimReport, meetingById, meetingUtterances, saveReport, setReportState } from './meetings';
import { botById } from './repo';

export function meetLanguageOf(config: Pick<BotConfig, 'language' | 'languages' | 'primaryLanguage'>, channelLanguage: MeetLanguage | null): MeetLanguage {
  if (channelLanguage) return channelLanguage;
  if (config.language !== 'auto') return config.language;
  return primaryOf(config) ?? 'tr';
}

export type ReportOutcome = { ok: true } | { error: string; detail?: string };

export async function buildMeetingReport(meetingId: string, options: { claimed?: boolean } = {}, now = Date.now()): Promise<ReportOutcome> {
  const stop = async (error: string): Promise<ReportOutcome> => {
    if (options.claimed) await setReportState(meetingId, error === 'meet.report.empty' ? 'none' : 'failed', error === 'meet.report.empty' ? null : error);
    return { error };
  };
  const meeting = await meetingById(meetingId);
  if (!meeting) return { error: 'meet.error.missing' };
  const bot = await botById(meeting.botId);
  if (!bot) return stop('bots.error.missing');
  const rows = await meetingUtterances(meetingId);
  const entries = rows.map((row) => ({ kind: row.kind, speaker: row.speaker, text: row.text, at: row.at.getTime() }));
  if (!entries.some((entry) => entry.kind === 'speech' || entry.kind === 'chat')) return stop('meet.report.empty');
  const { key } = await anthropicKey();
  if (!key) return stop('bots.error.noKey');
  if (!options.claimed && !(await claimReport(meetingId, 'again', now))) return { error: 'meet.report.busy' };
  try {
    const settings = await assistantSettings();
    const choice = resolveChoice(settings, meeting.projectId ? await projectClaude(meeting.projectId) : null, 'chat', { model: bot.config.model, effort: bot.config.effort });
    const channel = meeting.channel ? channelSettings(meeting.channel, meetSettingsSchema) : null;
    const transcript = fullTranscript(entries, bot.name, meeting.startedAt?.getTime() ?? null);
    const outcome = await structuredCall({
      target: { engine: 'api', apiKey: key, fallbacks: settings.fallbacks },
      schema: meetingReportSchema,
      jsonSchema: MEETING_REPORT_JSON_SCHEMA,
      jsonShape: MEETING_REPORT_JSON_SHAPE,
      context: reportContext({
        title: meeting.title,
        startedAt: meeting.startedAt?.toISOString() ?? null,
        endedAt: meeting.endedAt?.toISOString() ?? null,
        participants: participantsOf(entries),
        transcript: transcript.text,
        truncated: transcript.truncated,
      }),
      instruction: reportInstruction(bot.name, meetLanguageOf(bot.config, channel?.language ?? null)),
      model: choice.model,
      effort: choice.effort,
    });
    if (!outcome.result) throw new Error(saidInstead(outcome.text) || 'The model returned no report.');
    const report = cleanReport(outcome.result);
    await saveReport(meetingId, { ...report, model: outcome.model ?? choice.model }, report.actionItems, new Date(now));
    return { ok: true };
  } catch (error) {
    const detail = toldFailure(error);
    await setReportState(meetingId, 'failed', detail);
    return { error: 'meet.report.failed', detail };
  }
}

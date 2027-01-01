'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { z } from 'zod';
import { toldFailure } from '@/core/claude/attempts';
import { claudeQuestion, claudeText } from '@/core/claude/text';
import type { CodePlan, LookPlan, ProgramPlan, StartPlan } from '@/core/sdk/design';
import {
  CODE_PLAN_SHAPE,
  LOOK_PLAN_SHAPE,
  PROGRAM_PLAN_SHAPE,
  START_PLAN_SHAPE,
  cleanFiles,
  codeContext,
  codeInstruction,
  codePlanSchema,
  jsonSchemaOf,
  lookContext,
  lookInstruction,
  lookPlanSchema,
  programContext,
  programInstruction,
  programPlanSchema,
  startContext,
  startInstruction,
  startPlanSchema,
} from '@/core/sdk/design';
import type { ServerPart } from '@/core/sdk/manifest';
import { readPart } from '@/core/sdk/manifest';
import type { LiveChat } from '@/core/sdk/protocol';
import type { SdkReadiness, SdkSetupView, SdkSubject, SubjectReadiness } from '@/core/sdk/setup';
import { setupInputSchema } from '@/core/sdk/setup';
import { allows, permits } from '@/core/auth/claims';
import type { WebSettings } from '@/core/webchat/model';
import { webSettingsSchema } from '@/core/webchat/model';
import { saveWebChannelAction } from '@/features/bots/actions';
import type { FormResult } from '@/features/settings/actions';
import { apiUrl } from '@/services/api/address';
import { liveApiServers } from '@/services/api/servers';
import { siteOf } from '@/services/api/sites';
import { audit } from '@/services/audit/log';
import { requireAccess, requireFeature } from '@/services/auth/guard';
import { fileIdsSchema, withRequestFiles } from '@/services/files/request';
import { planned } from '@/services/sdk/designer';
import { canBePicture, keepPlanPictures } from '@/services/sdk/pictures';
import { consoleOrigin } from '@/services/sdk/origin';
import { deleteSetup, renameSetup, saveSetup } from '@/services/sdk/setups';
import { botReadiness, sdkBots, sdkReadiness } from '@/services/sdk/subjects';
import { trialPageKey, trialSession } from '@/services/sdk/trial';

const viewerOf = (user: { access: Parameters<typeof permits>[0] }) => ({ withBots: permits(user.access, 'bots', 'view') });

const issueOf = (error: z.ZodError): string => error.issues.map((issue) => issue.message).find((message) => message.startsWith('sdk.')) ?? 'sdk.error.invalid';

export async function saveSetupAction(id: string | null, input: unknown): Promise<{ setup: SdkSetupView } | { error: string }> {
  const user = await requireFeature('sdk.setups');
  const parsed = setupInputSchema.safeParse(input);
  if (!parsed.success) return { error: issueOf(parsed.error) };
  const { data } = parsed;
  const viewer = viewerOf(user);
  if (data.subject?.kind === 'bot' && !viewer.withBots) return { error: 'sdk.error.forbidden' };
  const setup = await saveSetup(id, data, user.id, viewer);
  if (!setup) return { error: 'sdk.error.missing' };
  await audit(id ? 'sdk.setup.updated' : 'sdk.setup.created', { name: setup.name, part: setup.part, version: setup.version ?? 'latest' }, { userId: user.id });
  revalidatePath('/sdk', 'layout');
  return { setup };
}

export async function renameSetupAction(id: string, name: string): Promise<FormResult> {
  const user = await requireFeature('sdk.setups');
  const parsed = setupInputSchema.shape.name.safeParse(name);
  if (!parsed.success) return { error: 'sdk.error.name' };
  if (!(await renameSetup(id, parsed.data, user.id, viewerOf(user)))) return { error: 'sdk.error.missing' };
  await audit('sdk.setup.updated', { name: parsed.data }, { userId: user.id });
  revalidatePath('/sdk', 'layout');
  return { ok: 'form.saved' };
}

export async function deleteSetupAction(id: string): Promise<FormResult> {
  const user = await requireFeature('sdk.setups');
  const name = await deleteSetup(id, viewerOf(user));
  if (name === null) return { error: 'sdk.error.missing' };
  await audit('sdk.setup.deleted', { name }, { userId: user.id });
  revalidatePath('/sdk', 'layout');
  return { ok: 'sdk.setup.deleted' };
}

const personSchema = z.object({ id: z.string().trim().min(1).max(60), name: z.string().trim().min(1).max(80) });

/** What the simulator needs to show the real bot: a key that works only from this console for two hours, and a session when somebody is signed in. */
export async function liveChatAction(botId: string, person: unknown): Promise<{ live: LiveChat; until: number } | { error: string }> {
  const user = await requireFeature(['sdk.live', 'bots.try.live']);
  const who = person === null ? null : personSchema.safeParse(person);
  if (who && !who.success) return { error: 'sdk.error.person' };
  const [site, servers, origin] = [await siteOf(botId), await liveApiServers(), consoleOrigin(await headers())];
  const address = apiUrl();
  if (!site) return { error: 'sdk.error.noWeb' };
  if (!site.bot.enabled) return { error: 'sdk.error.botOff' };
  if (!site.channel.enabled) return { error: 'sdk.error.webOff' };
  if (!servers.count) return { error: 'sdk.error.noServer' };
  if (!address) return { error: 'sdk.error.noAddress' };
  if (!origin) return { error: 'sdk.error.origin' };
  if (!who && site.settings.visitors === 'signed') return { error: 'sdk.error.signIn' };
  const page = await trialPageKey(user, botId, origin);
  const session = who?.data ? await trialSession(user, botId, page, who.data) : null;
  return { live: { apiUrl: address, bot: botId, publishableKey: page.key, ...(session ?? {}) }, until: page.expiresAt };
}

const lookSchema = z.object({
  appearance: z.record(z.string(), z.unknown()).default({}),
  starters: z.array(z.string()).optional(),
  privacyUrl: z.string().optional(),
  greeting: z.string().optional(),
});

/** Keeps a look with the bot, so that every page that shows it follows without new code. */
export async function keepLookAction(botId: string, input: unknown): Promise<FormResult> {
  await requireFeature('bots.channels');
  const parsed = lookSchema.safeParse(input);
  if (!parsed.success) return { error: 'sdk.error.invalid' };
  const site = await siteOf(botId);
  const bot = (await sdkBots()).find((item) => item.id === botId);
  if (!bot) return { error: 'bots.error.missing' };
  const { appearance, ...rest } = parsed.data;
  const settings = webSettingsSchema.safeParse({ ...bot.web, ...rest, appearance: { ...bot.web.appearance, ...appearance } } satisfies Record<keyof WebSettings, unknown>);
  if (!settings.success) return { error: settings.error.issues.map((issue) => issue.message).find((message) => message.startsWith('web.')) ?? 'web.error.invalid' };
  const saved = await saveWebChannelAction(botId, bot.channelId, { enabled: site?.channel.enabled ?? true, settings: settings.data });
  if (saved && 'error' in saved) return { error: saved.error };
  revalidatePath('/sdk', 'layout');
  return { ok: 'sdk.look.kept' };
}

export async function readinessAction(botId: string | null): Promise<{ api: SdkReadiness; subject: SubjectReadiness | null; bot: SdkSubject | null }> {
  const { access } = await requireAccess('sdk', 'view');
  const mayBots = permits({ claims: access.claims }, 'bots', 'view');
  const [api, subject, bots] = await Promise.all([sdkReadiness(), botId && mayBots && allows(access, 'bots.channels') ? botReadiness(botId, { keys: allows(access, 'bots.api') }) : null, botId && mayBots ? sdkBots() : []]);
  return { api, subject, bot: bots.find((item) => item.id === botId) ?? null };
}

const botSchema = z.object({ name: z.string().max(200), about: z.string().max(4_000), language: z.string().max(20), signIn: z.string().max(20) }).nullable().default(null);
const askedSchema = z.object({ prompt: claudeQuestion().default(''), reference: claudeText().default(''), files: fileIdsSchema, earlier: z.array(claudeText()).max(50).default([]), technology: z.string().max(40).default(''), bot: botSchema });

const isEmpty = (input: z.infer<typeof askedSchema>): boolean => !input.prompt && !input.reference.trim() && !input.files.length;

const lookRequestSchema = askedSchema.extend({ part: z.unknown(), settings: z.record(z.string(), z.unknown()).default({}) });

export async function planLookAction(input: unknown): Promise<{ plan: LookPlan; model: string } | { error: string }> {
  const user = await requireFeature('sdk.claude');
  const parsed = lookRequestSchema.safeParse(input);
  if (!parsed.success) return { error: issueOf(parsed.error) };
  const part = readPart(parsed.data.part);
  if (part?.kind !== 'widget') return { error: 'sdk.error.invalid' };
  if (isEmpty(parsed.data)) return { error: 'sdk.claude.empty' };
  const { prompt, reference, earlier, settings, technology, bot } = parsed.data;
  const answer = await withRequestFiles(parsed.data.files, { ownerId: user.id, place: 'sdk', projectId: null }, async (files) => {
    const attached = files.filter(canBePicture);
    const context = lookContext({ part, settings, technology, bot, attached: attached.map((file) => file.name) });
    const made = await planned({ userId: user.id, schema: lookPlanSchema, jsonSchema: jsonSchemaOf(lookPlanSchema), jsonShape: LOOK_PLAN_SHAPE, context, instruction: lookInstruction(), earlier, prompt, reference, files });
    return 'error' in made ? made : { ...made, plan: { ...made.plan, set: await keepPlanPictures(part, made.plan.set, attached, user.id) } };
  }).catch((error: unknown) => ({ error: toldFailure(error) }));
  if ('error' in answer) return answer;
  await audit('sdk.designed', { part: part.id, bot: bot?.name ?? null, model: answer.model, changes: answer.plan.set.length + answer.plan.clear.length }, { userId: user.id });
  return answer;
}

const codeRequestSchema = askedSchema.extend({ part: z.unknown(), code: claudeText(), css: claudeText() });

export async function planCodeAction(input: unknown): Promise<{ plan: CodePlan; model: string } | { error: string }> {
  const user = await requireFeature('sdk.claude');
  const parsed = codeRequestSchema.safeParse(input);
  if (!parsed.success) return { error: issueOf(parsed.error) };
  const part = readPart(parsed.data.part);
  if (part?.kind !== 'headless') return { error: 'sdk.error.invalid' };
  if (isEmpty(parsed.data)) return { error: 'sdk.claude.empty' };
  const { prompt, reference, earlier, code, css, technology, bot } = parsed.data;
  const answer = await withRequestFiles(parsed.data.files, { ownerId: user.id, place: 'sdk', projectId: null }, (files) =>
    planned({ userId: user.id, schema: codePlanSchema, jsonSchema: jsonSchemaOf(codePlanSchema), jsonShape: CODE_PLAN_SHAPE, context: codeContext({ part, code, css, technology, bot }), instruction: codeInstruction(), earlier, prompt, reference, files }),
  ).catch((error: unknown) => ({ error: toldFailure(error) }));
  if ('error' in answer) return answer;
  if (!answer.plan.code.trim()) return { error: 'sdk.claude.noCode' };
  await audit('sdk.designed', { part: part.id, bot: bot?.name ?? null, model: answer.model }, { userId: user.id });
  return answer;
}

const startRequestSchema = askedSchema.pick({ prompt: true }).extend({ parts: z.array(z.object({ id: z.string().max(130), kind: z.string().max(20), name: z.string().max(200), about: z.string().max(1_000) })).min(1).max(100) });

/** Where somebody begins who only says what they want: the part, what they build with, and the bot. */
export async function planStartAction(input: unknown): Promise<{ plan: StartPlan } | { error: string }> {
  const user = await requireFeature('sdk.claude');
  const parsed = startRequestSchema.safeParse(input);
  if (!parsed.success) return { error: issueOf(parsed.error) };
  const { prompt, parts } = parsed.data;
  if (!prompt) return { error: 'sdk.claude.empty' };
  const bots = viewerOf(user).withBots ? await sdkBots() : [];
  const answer = await planned({ userId: user.id, schema: startPlanSchema, jsonSchema: jsonSchemaOf(startPlanSchema), jsonShape: START_PLAN_SHAPE, context: startContext({ parts, bots }), instruction: startInstruction(), earlier: [], prompt, reference: '' }).catch((error: unknown) => ({ error: toldFailure(error) }));
  if ('error' in answer) return answer;
  const { part, technology, bot } = answer.plan;
  return { plan: { part: parts.find((item) => item.id === part.trim())?.id ?? parts[0].id, technology: technology.trim().toLowerCase(), bot: bots.find((item) => item.id === bot.trim())?.id ?? '' } };
}

const programRequestSchema = askedSchema.extend({ parts: z.array(z.unknown()).min(1).max(40), open: z.string().max(60), module: z.string().max(100), current: z.array(z.object({ path: z.string().max(400), content: claudeText() })).max(60).default([]) });

export async function planProgramAction(input: unknown): Promise<{ plan: ProgramPlan; model: string } | { error: string }> {
  const user = await requireFeature('sdk.claude');
  const parsed = programRequestSchema.safeParse(input);
  if (!parsed.success) return { error: issueOf(parsed.error) };
  const parts = parsed.data.parts.map(readPart).filter((part): part is ServerPart => part?.kind === 'server');
  if (!parts.length) return { error: 'sdk.error.invalid' };
  if (isEmpty(parsed.data)) return { error: 'sdk.claude.empty' };
  const { prompt, reference, earlier, current, technology, open, module, bot } = parsed.data;
  const answer = await withRequestFiles(parsed.data.files, { ownerId: user.id, place: 'sdk', projectId: null }, (files) =>
    planned({ userId: user.id, schema: programPlanSchema, jsonSchema: jsonSchemaOf(programPlanSchema), jsonShape: PROGRAM_PLAN_SHAPE, context: programContext({ parts, open, files: current, technology, module, bot }), instruction: programInstruction(), earlier, prompt, reference, files }),
  ).catch((error: unknown) => ({ error: toldFailure(error) }));
  if ('error' in answer) return answer;
  const plan = { ...answer.plan, files: cleanFiles(answer.plan.files) };
  if (!plan.files.length) return { error: 'sdk.claude.noCode' };
  await audit('sdk.designed', { part: open, bot: bot?.name ?? null, model: answer.model, files: plan.files.length }, { userId: user.id });
  return { plan, model: answer.model };
}

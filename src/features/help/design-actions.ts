'use server';

import { z } from 'zod';
import { TEXT_TOO_LONG, claudeQuestion } from '@/core/claude/text';
import type { Design } from '@/core/help-design/model';
import { designSchema } from '@/core/help-design/model';
import { PRESETS } from '@/core/help-design/presets';
import { audit } from '@/services/audit/log';
import { requireFeature } from '@/services/auth/guard';
import { HelpError, helpCenterOf } from '@/services/help/centers';
import { applyHelpPreset, designHelpWithClaude, resetHelpDesign, saveHelpDesign } from '@/services/help/design';
import { revalidatePath } from '@/services/panel/revalidate';
import { fileIdsSchema, withRequestFiles } from '@/services/files/request';

type DesignResult = { ok: true; design: Design } | { error: string };

function refresh(): void {
  revalidatePath('/p', 'layout');
  revalidatePath('/help', 'layout');
}

async function guarded(run: () => Promise<{ design: Design }>): Promise<DesignResult> {
  try {
    const value = await run();
    refresh();
    return { ok: true, design: value.design };
  } catch (error) {
    if (error instanceof HelpError) return { error: error.message };
    throw error;
  }
}

export async function saveHelpDesignAction(centerId: string, input: unknown): Promise<DesignResult> {
  const user = await requireFeature('help.centers.design', { helpCenter: centerId });
  return guarded(async () => {
    const saved = await saveHelpDesign(centerId, input);
    await audit('help.design.saved', { slug: saved.slug, preset: saved.design.preset, mode: saved.design.mode, blocks: saved.design.blocks.length, customCss: saved.design.customCss.length > 0 }, { projectId: saved.projectId, userId: user.id });
    return saved;
  });
}

const presetSchema = z.object({ preset: z.enum(PRESETS.map((preset) => preset.id) as [string, ...string[]]), keepBlocks: z.boolean().default(true) });

export async function applyHelpPresetAction(centerId: string, input: unknown): Promise<DesignResult> {
  const user = await requireFeature('help.centers.design', { helpCenter: centerId });
  const parsed = presetSchema.safeParse(input);
  if (!parsed.success) return { error: 'help.design.error.preset' };
  return guarded(async () => {
    const saved = await applyHelpPreset(centerId, parsed.data.preset, parsed.data.keepBlocks);
    await audit('help.design.preset', { slug: saved.slug, preset: parsed.data.preset, keepBlocks: parsed.data.keepBlocks }, { projectId: saved.projectId, userId: user.id });
    return saved;
  });
}

export async function resetHelpDesignAction(centerId: string): Promise<DesignResult> {
  const user = await requireFeature('help.centers.design', { helpCenter: centerId });
  return guarded(async () => {
    const saved = await resetHelpDesign(centerId);
    await audit('help.design.reset', { slug: saved.slug }, { projectId: saved.projectId, userId: user.id });
    return saved;
  });
}

const claudeSchema = z.object({
  prompt: claudeQuestion().min(1, 'help.design.error.prompt'),
  current: designSchema.nullable().default(null),
  files: fileIdsSchema,
});

export async function designHelpWithClaudeAction(centerId: string, input: unknown): Promise<{ design: Design; summary: string; analysisId: string } | { error: string }> {
  const user = await requireFeature(['help.centers.design', 'help.claude'], { helpCenter: centerId });
  const parsed = claudeSchema.safeParse(input);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? '';
    return { error: message === TEXT_TOO_LONG || message === 'help.design.error.prompt' ? message : 'help.design.error.invalid' };
  }
  const center = await helpCenterOf(centerId);
  if (!center) return { error: 'help.error.missing' };
  const result = await withRequestFiles(parsed.data.files, { ownerId: user.id, place: 'help', projectId: center.projectId }, (files) => designHelpWithClaude({ centerId, userId: user.id, prompt: parsed.data.prompt, current: parsed.data.current, files }));
  if ('error' in result) return { error: result.error };
  await audit('help.design.claude', { centerId, analysisId: result.analysisId }, { projectId: result.projectId, userId: user.id });
  return { design: result.design, summary: result.summary, analysisId: result.analysisId };
}

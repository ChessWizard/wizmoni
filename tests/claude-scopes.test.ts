import { describe, expect, it } from 'vitest';
import { effortFor, modelTraits, parseModelId } from '@/core/claude/models';
import { analysisEngine, assistantSettingsSchema, enginesFor, scopeOf, upgradeAssistant } from '@/core/claude/scopes';

describe('model traits', () => {
  it('reads family and version from an id, date suffix or not', () => {
    expect(parseModelId('claude-opus-4-8')).toEqual({ family: 'opus', version: 408 });
    expect(parseModelId('claude-sonnet-5')).toEqual({ family: 'sonnet', version: 500 });
    expect(parseModelId('claude-opus-4-5-20251101')).toEqual({ family: 'opus', version: 405 });
    expect(parseModelId('opus')).toBeNull();
  });

  it('sends adaptive thinking, effort and fallbacks only to models that take them', () => {
    expect(modelTraits('claude-opus-5-5')).toMatchObject({ adaptiveThinking: true, fallbacks: true });
    expect(modelTraits('claude-haiku-5-5')).toMatchObject({ adaptiveThinking: true, fallbacks: false });
    expect(modelTraits('claude-haiku-4-5')).toMatchObject({ adaptiveThinking: false, efforts: [], fallbacks: false });
    expect(modelTraits('claude-sonnet-4-6').efforts).not.toContain('xhigh');
    expect(modelTraits('claude-3-5-haiku-20241022')).toMatchObject({ adaptiveThinking: false, maxOutput: 8_192 });
    expect(modelTraits('a-model-released-tomorrow')).toMatchObject({ adaptiveThinking: true, fallbacks: false });
  });

  it('steps an effort down to the nearest one the model has', () => {
    expect(effortFor('claude-opus-5-5', 'xhigh')).toBe('xhigh');
    expect(effortFor('claude-opus-4-6', 'xhigh')).toBe('high');
    expect(effortFor('claude-opus-4-5', 'max')).toBe('high');
    expect(effortFor('claude-haiku-4-5', 'medium')).toBeNull();
  });
});

describe('assistant scopes', () => {
  it('fills every scope with defaults', () => {
    const settings = assistantSettingsSchema.parse({});
    expect(settings.chat).toEqual({ engine: 'api', model: 'claude-opus-5-5', effort: 'medium' });
    expect(settings.analysis.effort).toBe('high');
    expect(settings.auto).toMatchObject({ enabled: false, severity: 'CRIT', dailyLimit: 20 });
    expect(settings.review).toMatchObject({ enabled: false, everyHours: 6, notifyRisk: 'high' });
  });

  it('carries settings saved before scopes over', () => {
    const old = { engine: 'claude-code', model: 'claude-sonnet-5-5', chatEffort: 'low', analysisEffort: 'max', apiKey: 'v1.x.y.z', fallbacks: false, autoAnalyse: true };
    const settings = assistantSettingsSchema.parse(old);
    expect(settings.apiKey).toBe('v1.x.y.z');
    expect(settings.fallbacks).toBe(false);
    expect(settings.chat).toEqual({ engine: 'claude-code', model: 'claude-sonnet-5-5', effort: 'low' });
    expect(settings.analysis).toEqual({ engine: 'claude-code', model: 'claude-sonnet-5-5', effort: 'max' });
    expect(settings.auto).toMatchObject({ enabled: true, model: 'claude-sonnet-5-5', effort: 'max' });
    expect(upgradeAssistant({ chat: { engine: 'agent' } })).toEqual({ chat: { engine: 'agent' } });
  });

  it('keeps background scopes on the API', () => {
    expect(enginesFor('chat')).toEqual(['api', 'claude-code', 'agent']);
    expect(enginesFor('review')).toEqual(['api']);
    const settings = assistantSettingsSchema.parse({ analysis: { engine: 'agent' } });
    expect(analysisEngine(settings, 'manual')).toBe('agent');
    expect(analysisEngine(settings, 'auto')).toBe('api');
    expect(scopeOf(settings, 'review')).toBe(settings.review);
  });

  it('rejects a model name that is not one', () => {
    expect(assistantSettingsSchema.safeParse({ chat: { model: 'opus --dangerously-skip-permissions' } }).success).toBe(false);
  });
});

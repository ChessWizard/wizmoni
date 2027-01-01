import { describe, expect, it } from 'vitest';
import { MAX_ATTEMPTS, StructuredFailure, failureReason, nextAttempt, saidInstead } from '@/core/claude/attempts';

describe('analysis retries', () => {
  it('drops to medium, then low effort when the output budget runs out', () => {
    expect(nextAttempt({ effort: 'max', share: 1 }, 'budget', 1)).toEqual({ effort: 'medium', share: 1 });
    expect(nextAttempt({ effort: 'high', share: 1 }, 'budget', 1)).toEqual({ effort: 'medium', share: 1 });
    expect(nextAttempt({ effort: 'medium', share: 1 }, 'budget', 2)).toEqual({ effort: 'low', share: 1 });
  });

  it('sends a shorter diff when the effort cannot go lower or the prompt is too long', () => {
    expect(nextAttempt({ effort: 'low', share: 1 }, 'budget', 1)).toEqual({ effort: 'low', share: 0.5 });
    expect(nextAttempt({ effort: 'high', share: 1 }, 'context', 1)).toEqual({ effort: 'high', share: 0.5 });
    expect(nextAttempt({ effort: 'high', share: 0.25 }, 'context', 1)).toBeNull();
  });

  it('repeats the same try after a passing failure or an answer of the wrong shape', () => {
    expect(nextAttempt({ effort: 'high', share: 1 }, 'transient', 1)).toEqual({ effort: 'high', share: 1 });
    expect(nextAttempt({ effort: 'high', share: 1 }, 'shape', 1)).toEqual({ effort: 'high', share: 1 });
  });

  it('stops after the last try and for errors that a retry cannot fix', () => {
    expect(nextAttempt({ effort: 'high', share: 1 }, 'transient', MAX_ATTEMPTS)).toBeNull();
    expect(nextAttempt({ effort: 'high', share: 1 }, null, 1)).toBeNull();
  });

  it('reads the reason from a structured failure only', () => {
    expect(failureReason(new StructuredFailure('cut off', 'budget'))).toBe('budget');
    expect(failureReason(new Error('The Anthropic API key was rejected.'))).toBeNull();
  });

  it('passes on what Claude said instead of an answer, but never the data of an answer nobody could read', () => {
    expect(saidInstead('  I cannot design a board without any resource.  ')).toBe('I cannot design a board without any resource.');
    expect(saidInstead('x'.repeat(900))).toHaveLength(400);
    for (const data of ['{"name":"Queues","changes":[]}', '[{"a":1}]', '```json\n{"name":"Queues"}\n```', '\n  {"cut":"o', '']) expect(saidInstead(data)).toBe('');
  });
});

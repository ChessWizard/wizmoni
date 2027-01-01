import { z } from 'zod';
import { coded } from '../format/coded';
import { CLAUDE_TEXT_MAX } from './limits';

export const TEXT_TOO_LONG = coded('claude.error.text', { limit: CLAUDE_TEXT_MAX });

export const claudeText = () => z.string().max(CLAUDE_TEXT_MAX, TEXT_TOO_LONG);
export const claudeQuestion = () => z.string().trim().max(CLAUDE_TEXT_MAX, TEXT_TOO_LONG);
export const textProblem = (text: string): string | null => (text.length > CLAUDE_TEXT_MAX ? TEXT_TOO_LONG : null);

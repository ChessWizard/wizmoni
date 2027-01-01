import type { CodedParams } from '../format/coded';
import { coded } from '../format/coded';

export class ClaudeRefused extends Error {
  constructor(
    readonly key: string,
    readonly params: CodedParams = {},
  ) {
    super(coded(key, params));
    this.name = 'ClaudeRefused';
  }
}

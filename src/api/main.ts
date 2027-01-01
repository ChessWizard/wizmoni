import { describeError } from '@/core/format/errors';
import { version } from '../../package.json';
import { start } from './server';

try {
  if (process.argv.includes('--check')) process.stdout.write(`wizmoni API ${version}\n`);
  else start(version);
} catch (error) {
  console.error(`wizmoni API: ${describeError(error)}`);
  process.exit(1);
}

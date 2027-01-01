#!/usr/bin/env node
import { existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { bundle } from './api.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const HELP = `Opens the sample shop Acme in this wizmoni: the project Acme, the bot Lumi with what it knows,
its web chat with a moving logo that visitors can drag, and the keys. The shop itself comes with
the SDK; its address, bot and keys are written to examples/acme/.env there.

  npm run demo:acme -- ../wizmoni-sdk                  in English
  npm run demo:acme -- ../wizmoni-sdk --language tr    in Turkish

  --origin <address>    where the shop opens (http://localhost:4330)
  --anywhere            also when the database is not on this computer

Doing it again keeps the project and the bot, and makes new keys; each language has a Lumi of its
own. Then, in the folder of the SDK:

  npm run acme          the shop; add "-- tr" for Turkish`;

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    language: { type: 'string', default: 'en' },
    origin: { type: 'string', default: 'http://localhost:4330' },
    anywhere: { type: 'boolean', default: false },
    help: { type: 'boolean', default: false },
  },
});

function problem() {
  const [sdk] = positionals;
  if (!sdk) return `Name the folder of wizmoni-sdk.\n\n${HELP}`;
  if (!existsSync(join(sdk, 'examples/acme/words', `${args.language}.json`))) return `${join(sdk, 'examples/acme')} has no shop in the language "${args.language}".`;
  if (!process.env.DATABASE_URL) return 'DATABASE_URL is missing. Set it in .env, as for `npm run dev`.';
  const { hostname } = new URL(process.env.DATABASE_URL);
  if (!args.anywhere && !['localhost', '127.0.0.1', '[::1]'].includes(hostname)) return `The database is on ${hostname}, not on this computer. Add --anywhere if you want to open Acme there.`;
  return null;
}

async function main() {
  if (args.help) return console.log(HELP);
  for (const name of ['.env.local', '.env']) if (existsSync(join(ROOT, name))) process.loadEnvFile(join(ROOT, name));
  const wrong = problem();
  if (wrong) throw new Error(wrong);
  const folder = join(ROOT, 'dist/demo');
  try {
    const file = join(folder, 'acme.mjs');
    await bundle('scripts/acme/open.ts', file);
    const { openAcme } = await import(pathToFileURL(file).href);
    const shop = resolve(positionals[0], 'examples/acme');
    const { project, bot } = await openAcme({ shop, language: args.language, origin: args.origin, apiUrl: process.env.WIZMONI_API_URL || `http://localhost:${process.env.WIZMONI_API_PORT || 3201}` });
    console.log(`${project.name} is open${bot.isNew ? '' : ' (the bot was there already; it has new keys)'}. In the console: /p/${project.slug} and /bots/${bot.id}.\nThe shop has its keys. Start the API with \`npm run api:dev\`, then \`npm run acme${args.language === 'en' ? '' : ` -- ${args.language}`}\` in ${resolve(positionals[0])}.`);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  process.exit(0);
}

main().catch((error) => {
  console.error(`demo:acme: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});

import { transpileModule, JsxEmit, ModuleKind, ScriptTarget, flattenDiagnosticMessageText } from 'typescript';
import { describe, expect, it } from 'vitest';
import type { Integration, MadeFile, PageRequest, PageTechnology, ServerRequest } from '@/core/sdk/integrate';
import { BOTH_KINDS, OWN_DESIGNS, PACKAGE_MANAGERS, PAGE_TECHNOLOGIES, PLACEHOLDERS, SECRET_PLACEHOLDER, SERVER_TECHNOLOGIES, SESSION_SERVERS, installCommand, langOf, pageIntegration, policyOf, promptOf, readmeOf, scriptAddress, serverIntegration, sessionOnly, sessionUrlOf } from '@/core/sdk/integrate';
import { attribute, css, js, props, quoted, wide } from '@/core/sdk/integrate/print';
import type { ToldRequest } from '@/core/sdk/protocol';
import { startValues } from '@/core/sdk/settings';
import { EMPTY_CONTENT, targetSchema } from '@/core/sdk/setup';
import { canBeAddress, connectionOf, integrationOf, isAddress, needsOf, pageOf, toldOf } from '@/features/sdk/lib/integration';
import type { OpenedSdk } from '@/features/sdk/lib/load';
import en from '@/shared/i18n/messages/en.json';
import { createTranslator } from '@/shared/i18n/translate';
import { CONNECTION, chat, manifest, operationOf, own, serverPart } from './helpers/sdk';

type Asked = Omit<PageRequest, 'sessionUrl'> & { secretKey?: string | null };
const base: Omit<Asked, 'part' | 'technology' | 'settings'> = { manifest, typed: true, source: 'cdn', pinned: true, integrity: 'sha256-abc', manager: 'npm', connection: CONNECTION, session: null };

const SIMPLE = { layout: 'sidebar', preset: 'paper', accent: '#0f766e', starters: ['Where is my order?', "What's new?"] };
const RICH = {
  layout: 'inline',
  preset: 'candy',
  title: 'Ask "Acme" & friends',
  teaser: false,
  draggable: true,
  resumeHours: 48,
  theme: { accentText: '#fff', radius: '12px' },
  texts: { write: "What's up?", send: 'Go', retry: 'Again\nnow', person: 'Human' },
  css: "[part~='bubble'] { content: '`${1}`'; }\n.a { color: red; }",
  slots: { header: "<b>It's Acme</b>" },
  renderMessage: "(message) => (message.role === 'user' ? null : document.createTextNode(message.text));",
};
const REF = 'picture:abcdefghijklmnopqrstuvwx.gif';
const PLACED = {
  position: '72% 40%',
  draggable: true,
  dragPart: 'button',
  snap: 'side',
  rememberPlace: 'tab',
  resizable: true,
  avatarUrl: REF,
  avatarBusyUrl: 'https://img.acme.test/thinking.webm',
  avatarShape: 'free',
  launcher: 'pill',
  launcherLabel: 'Ask "Acme"',
  launcherUrl: '/logo.svg',
  launcherMotion: 'float',
  backgroundUrl: REF,
  opening: 'slide',
  hide: ['menu', 'size'],
  openAfterMs: 3000,
  devices: 'desktop',
  pages: ['/help/*', '!/help/admin'],
};
const SETTINGS = { empty: {}, simple: SIMPLE, rich: RICH, placed: PLACED };

const face = own.faces[0];
const DESIGN = { code: face.files.code, react: face.files.react, css: face.files.css, place: face.place };

function problems(path: string, code: string): string[] {
  const { diagnostics = [] } = transpileModule(code, { fileName: path.replace(/\.d\.ts$/, '.ts'), reportDiagnostics: true, compilerOptions: { target: ScriptTarget.ESNext, module: ModuleKind.ESNext, jsx: JsxEmit.Preserve, allowJs: true } });
  return diagnostics.map((row) => `${path}: ${flattenDiagnosticMessageText(row.messageText, ' ')}`);
}

const SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script>/g;

/** Everything of a file that is JavaScript or TypeScript, by names a parser understands. */
function scripts({ path, code }: Pick<MadeFile, 'path' | 'code'>): [string, string][] {
  const lang = langOf(path);
  if (['ts', 'tsx', 'js', 'jsx'].includes(lang)) return [[path, code]];
  if (!['html', 'vue', 'svelte', 'astro'].includes(lang)) return [];
  const front = lang === 'astro' ? [/^---\n([\s\S]*?)\n---/.exec(code)?.[1] ?? ''] : [];
  return [...front, ...[...code.matchAll(SCRIPT)].filter(([, about, inside]) => inside.trim() && !/type="application/.test(about)).map((match) => match[2])].map((text, index) => [`${path}.${index}.ts`, text]);
}

const read = (made: Integration): string[] => [
  ...made.files.flatMap((file) => scripts(file)),
  ...made.steps.flatMap(({ id, code }) => (code && ['ts', 'tsx', 'js', 'jsx'].includes(code.lang) ? [[`${id}.${code.lang}`, code.code] as [string, string]] : code?.lang === 'html' ? scripts({ path: `${id}.html`, code: code.code }) : [])),
].flatMap(([path, code]) => problems(path, code));

function whole(made: Integration, name: string): void {
  const paths = made.files.map((file) => file.path);
  expect(new Set(paths).size, name).toBe(paths.length);
  for (const step of made.steps) for (const path of step.files ?? []) expect(paths, `${name} ${step.id}`).toContain(path);
  expect(new Set(made.steps.map((step) => step.id)).size, name).toBe(made.steps.length);
  for (const { id } of made.steps) for (const key of [`sdk.step.${id}`, `sdk.step.${id}.body`]) expect(en, key).toHaveProperty([key]);
  for (const note of made.notes ?? []) expect(en, note).toHaveProperty([`sdk.note.${note}`]);
  for (const { path, code, about } of made.files) {
    expect(en, about).toHaveProperty([`sdk.file.${about}`]);
    if (about === 'script') continue;
    expect(code.trim(), `${name} ${path}`).not.toBe('');
    expect(code, `${name} ${path}`).not.toContain('[object Object]');
    if (about !== 'snippet' && about !== 'design') expect(/\w: undefined,|\(undefined\b|="undefined"/.test(code), `${name} ${path}`).toBe(false);
    expect(langOf(path), `${name} ${path}`).not.toBe('');
  }
}

describe('the finished chat in every technology', () => {
  for (const technology of PAGE_TECHNOLOGIES) {
    it(`is complete code for ${technology}`, () => {
      for (const [name, settings] of Object.entries(SETTINGS)) {
        for (const typed of BOTH_KINDS.includes(technology) ? [true, false] : [true]) {
          for (const session of technology === 'wordpress' ? (['wordpress', null] as const) : (['next', 'fastapi', null] as const)) {
            const about = `${technology} ${name} ${typed ? 'typed' : 'plain'} ${session}`;
            const made = pageIntegration({ ...base, part: chat, technology, settings, typed, session });
            whole(made, about);
            expect(read(made), about).toEqual([]);
            const all = JSON.stringify(made);
            for (const value of Object.values(CONNECTION)) expect(all, about).toContain(value);
          }
        }
      }
    });
  }

  it('is a script tag that names its version and its hash', () => {
    const tag = (more: Partial<Asked>) => pageIntegration({ ...base, part: chat, technology: 'html', settings: SIMPLE, ...more }).files[0].code;
    expect(tag({})).toContain(`src="https://cdn.jsdelivr.net/npm/@wizmoni/sdk@${manifest.version}/dist/cdn/chat.js"`);
    expect(tag({})).toMatch(/integrity="sha256-abc"\s+crossorigin="anonymous"/);
    expect(tag({ pinned: false, integrity: null })).toContain('@wizmoni/sdk@latest/dist/cdn/chat.js');
    expect(tag({ pinned: false, integrity: null })).not.toContain('integrity=');
    expect(tag({ source: 'file' })).toContain('src="/wizmoni/chat.js"');
    expect(pageIntegration({ ...base, part: chat, technology: 'html', settings: SIMPLE, source: 'file' }).files).toMatchObject([{ path: 'index.html' }, { path: 'wizmoni/chat.js', about: 'script' }]);
  });

  it('takes the edge a browser leaves around a page from one that is all chat', () => {
    const page = (technology: PageTechnology, settings: Asked['settings']) => pageIntegration({ ...base, part: chat, technology, settings }).files[0].code;
    expect(page('html', { ...SIMPLE, layout: 'page' })).toContain('<body style="margin: 0">');
    expect(page('mobile', SIMPLE)).toContain('<body style="margin: 0">');
    expect(page('html', SIMPLE)).toContain('  <body>\n');
  });

  it('says that a strict policy also has to know the script a page holds itself', () => {
    const holds = (technology: PageTechnology, settings: Asked['settings'], more: Partial<Asked> = {}) => pageIntegration({ ...base, part: chat, technology, settings, ...more }).steps.find((step) => step.id === 'policy')?.holdsScript ?? false;
    expect(holds('html', SIMPLE)).toBe(false);
    expect(holds('html', { ...SIMPLE, css: '.a { color: red; }' })).toBe(true);
    expect(holds('html', { ...SIMPLE, css: '.a { color: red; }' }, { source: 'file' })).toBe(true);
    expect(holds('react', { ...SIMPLE, css: '.a { color: red; }' })).toBe(false);
    expect(holds('gtm', { ...SIMPLE, css: '.a { color: red; }' })).toBe(false);
  });

  it('gives a page the address of an uploaded picture, wherever the picture stands', () => {
    const address = 'https://api.acme.test/v1/pictures/abcdefghijklmnopqrstuvwx.gif';
    for (const technology of PAGE_TECHNOLOGIES) {
      const all = JSON.stringify(pageIntegration({ ...base, part: chat, technology, settings: PLACED }));
      expect(all, technology).not.toContain('picture:');
      expect(all.split(address).length - 1, technology).toBeGreaterThanOrEqual(2);
      for (const value of ['72% 40%', 'https://img.acme.test/thinking.webm', '/logo.svg', '/help/*']) expect(all, `${technology} ${value}`).toContain(value);
    }
    expect(PLACED.avatarUrl).toBe(REF);
  });

  it('writes a list as attributes only where nothing in it could end an entry', () => {
    const tag = (settings: object) => pageIntegration({ ...base, part: chat, technology: 'html', settings: { ...settings } }).files[0].code;
    for (const row of ['data-hide="menu|size"', 'data-pages="/help/*|!/help/admin"']) expect(tag({ pages: ['/help/*', '!/help/admin'], hide: ['menu', 'size'] })).toContain(row);
    expect(tag({ hide: [] })).toContain('data-hide=""');
    expect(tag({ pages: ['/a|b'] })).toContain("pages: ['/a|b']");
  });

  it('keeps words of people from becoming code', () => {
    const evil = { title: '"><img src=x onerror=alert(1)><?php evil(); ?>', texts: { send: '</script><script>alert(1)</script><!--', write: 'a', retry: 'b', person: 'c' }, slots: { header: '`${alert(1)}`' } };
    for (const technology of PAGE_TECHNOLOGIES) {
      const made = pageIntegration({ ...base, part: chat, technology, settings: evil, session: technology === 'wordpress' ? 'wordpress' : null });
      expect(read(made), technology).toEqual([]);
      const pages = made.files.filter((file) => ['html', 'php', 'vue', 'svelte', 'astro'].includes(langOf(file.path)));
      for (const { path, code } of pages) expect(/<\/?script>alert|<!--|<\?php evil/.test(code), `${technology} ${path}`).toBe(false);
    }
  });

  it('installs with every package manager', () => {
    expect(PACKAGE_MANAGERS.map((manager) => installCommand({ manifest, manager, pinned: true }))).toEqual(['npm install', 'pnpm add', 'yarn add', 'bun add'].map((command) => `${command} @wizmoni/sdk@${manifest.version}`));
    expect(installCommand({ manifest, manager: 'npm', pinned: false })).toBe('npm install @wizmoni/sdk');
    expect(scriptAddress({ manifest, source: 'file', pinned: true })).toBe('/wizmoni/chat.js');
  });
});

describe('a design of your own in every technology', () => {
  for (const technology of OWN_DESIGNS) {
    it(`is complete code for ${technology}`, () => {
      for (const typed of BOTH_KINDS.includes(technology) ? [true, false] : [true]) {
        for (const design of [DESIGN, { ...DESIGN, react: null }]) {
          const made = pageIntegration({ ...base, part: own, technology, settings: { name: "Wizard's" }, design, typed });
          const about = `${technology} ${typed ? 'typed' : 'plain'} ${design.react ? 'react' : 'code'}`;
          whole(made, about);
          expect(read(made), about).toEqual([]);
          expect(made.files.map((file) => file.code).join('\n'), about).toContain(DESIGN.css.trim().split('\n')[0]);
        }
      }
    });
  }

  it('is a React component of its own where the code was not changed', () => {
    const paths = (technology: PageTechnology, react: string | null) => pageIntegration({ ...base, part: own, technology, settings: {}, design: { ...DESIGN, react } }).files.map((file) => file.path);
    expect(paths('next', DESIGN.react)).toContain('components/chat.tsx');
    expect(paths('next', null)).toContain('components/chat.js');
  });
});

describe('the address that says who is signed in', () => {
  for (const server of SESSION_SERVERS) {
    it(`is complete code for ${server}`, () => {
      const made = sessionOnly({ manifest, server, typed: true, manager: 'npm', pinned: true, connection: CONNECTION, secretKey: 'wzsk_live_secret' });
      whole(made, server);
      expect(read(made), server).toEqual([]);
      expect(made.steps.at(-2)).toMatchObject({ id: 'tell', code: { code: `data-session-url="${sessionUrlOf(server)}"\n` } });
      const holding = made.files.filter((file) => file.code.includes('wzsk_live_secret'));
      expect(holding.every((file) => file.about === 'env'), server).toBe(true);
    });
  }

  it('never puts a secret key into a page', () => {
    for (const technology of PAGE_TECHNOLOGIES) {
      const session = technology === 'wordpress' ? 'wordpress' : 'express';
      const made = pageIntegration({ ...base, part: chat, technology, settings: RICH, session, secretKey: 'wzsk_live_secret' });
      for (const file of made.files.filter((row) => row.about !== 'env')) expect(file.code, `${technology} ${file.path}`).not.toContain('wzsk_live_secret');
      const without = JSON.stringify(pageIntegration({ ...base, part: chat, technology, settings: {}, session }));
      expect(without, technology).toContain(SECRET_PLACEHOLDER);
    }
  });
});

const TOLD: ToldRequest = { method: 'POST', path: '/v1/bots/bot_1/tickets', body: { title: "It's \"broken\"\nagain", fields: [{ label: 'Şehir', value: '$HOME `x`' }], urgent: true, count: 3, none: null }, headers: { 'idempotency-key': 'demo', accept: 'application/json' } };
const asked = (more: Partial<ServerRequest> = {}): ServerRequest => {
  const operation = operationOf('slack', 'tickets.create');
  return { manifest, part: serverPart('slack'), technology: 'node', typed: true, manager: 'npm', pinned: true, connection: CONNECTION, operation, values: startValues(operation.fields), told: TOLD, ...more };
};

describe('one call from a server', () => {
  it('is a program in every language, and keeps the key outside of it', () => {
    for (const technology of SERVER_TECHNOLOGIES) {
      const made = serverIntegration(asked({ technology, secretKey: 'wzsk_live_secret' }));
      whole(made, technology);
      expect(read(made), technology).toEqual([]);
      expect(made.files[0].code, technology).toContain(technology === 'node' ? "wizmoni.bot('bot_1').tickets.create(" : 'WIZMONI_SECRET_KEY');
      if (technology !== 'node') expect(made.files[0].code, technology).toContain('/v1/bots/bot_1/tickets');
      expect(made.files.filter((file) => file.code.includes('wzsk_live_secret')).map((file) => file.about), technology).toEqual(['env']);
    }
  });

  it('is written for each call of the SDK, with the examples as they are filled in', () => {
    for (const part of manifest.products[0].parts) {
      if (part.kind !== 'server') continue;
      for (const operation of part.operations) {
        for (const typed of [true, false]) {
          const made = serverIntegration(asked({ part, operation, typed, values: startValues(operation.fields, 'tr') }));
          whole(made, operation.id);
          expect(read(made), operation.id).toEqual([]);
          expect(made.files[0].path.endsWith(typed ? '.mts' : '.mjs')).toBe(true);
          expect(made.files[0].code, operation.id).toContain(`.${operation.call}(`);
          expect(made.files.some((file) => file.code.includes('BOT_ID')), operation.id).toBe(false);
        }
      }
    }
  });

  it('streams where the call does', () => {
    const operation = operationOf('ask', 'stream');
    const told: ToldRequest = { method: 'POST', path: '/v1/bots/bot_1/ask', body: { question: 'Hi', stream: true }, headers: { accept: 'text/event-stream' } };
    const text = (technology: ServerRequest['technology']) => serverIntegration(asked({ part: serverPart('ask'), operation, values: startValues(operation.fields), technology, told })).files[0].code;
    expect(text('node')).toContain('for await (const words of stream.text()) process.stdout.write(words);');
    expect(text('curl')).toMatch(/^curl -N /);
    for (const technology of SERVER_TECHNOLOGIES) if (technology !== 'node') expect(text(technology), technology).toContain('event-stream');
  });
});

describe('writing code down', () => {
  it('prints values as JavaScript people would write', () => {
    expect(js({ title: 'Acme', open: true, list: [1, 'two'], gone: undefined })).toBe("{ title: 'Acme', open: true, list: [1, 'two'] }");
    expect(js({})).toBe('{}');
    expect(js({ 'data-x': 1, a1: null })).toBe("{ 'data-x': 1, a1: null }");
    expect([quoted("It's"), quoted('a "b" it\'s'), quoted('a\nb\\c'), quoted('</script>')]).toEqual(['"It\'s"', "'a \"b\" it\\'s'", "'a\\nb\\\\c'", "'\\x3C/script>'"]);
    expect(css('a\n`${b}`')).toBe('`a\n\\`\\${b}\\``');
    expect(attribute('"a" & <b>')).toBe('&quot;a&quot; &amp; &lt;b>');
    expect(props({ open: true, title: 'Acme', texts: { send: 'Go' }, quote: 'a "b"', none: undefined })).toEqual(['open', 'title="Acme"', "texts={{ send: 'Go' }}", "quote={'a \"b\"'}"]);
    expect(wide({ a: 1, b: 'x' }, { old: true })).toBe("{\n  a: 1,\n  b: 'x'\n}");
    for (const value of ['\u2028', '\\', "'", '"', '`', '${x}', '</script>', '<!-- <SCRIPT', '<?php', 'ş\r\n']) expect(new Function(`return ${quoted(value)}`)(), JSON.stringify(value)).toBe(value);
  });

  it('says what a strict policy of the page has to allow', () => {
    const policy = (more: object) => policyOf({ part: chat, connection: CONNECTION, source: 'cdn', technology: 'html', settings: {}, ...more });
    expect(policy({})).toBe("script-src  'self' https://cdn.jsdelivr.net;\nconnect-src 'self' https://api.acme.test;\nimg-src     'self' blob: https://api.acme.test;\nmedia-src   'self' https://api.acme.test;");
    expect(policy({ technology: 'react' })).not.toContain('jsdelivr');
    const pictured = policy({ settings: { avatarBusyUrl: 'https://img.acme.test/a.webm', launcherUrl: 'http://cdn.acme.test:8080/b.gif' }, pictures: ['https://bot.acme.test/c.png', '/own.svg', 'picture:abcdefghijklmnopqrstuvwx.gif'] });
    for (const rule of ['img-src     ', 'media-src   ']) expect(pictured).toContain(`${rule}'self'${rule.startsWith('img') ? ' blob:' : ''} https://api.acme.test https://img.acme.test http://cdn.acme.test:8080 https://bot.acme.test;`);
    expect(policy({ settings: { avatarUrl: 'data:image/svg+xml,%3Csvg/%3E' } })).toContain("img-src     'self' blob: https://api.acme.test data:;");
    expect(policy({ source: 'file', settings: { avatarUrl: 'https://img.acme.test/a.png', stylesheet: 'https://acme.test/chat.css' } })).toBe("script-src  'self';\nconnect-src 'self' https://api.acme.test;\nimg-src     'self' blob: https://api.acme.test https://img.acme.test;\nmedia-src   'self' https://api.acme.test https://img.acme.test;\nstyle-src   'self' https://acme.test;");
  });

  it('puts the steps on a page, and everything into one request for a coding agent', () => {
    const told = { title: 'Chat for Acme', intro: 'Two steps.', notes: ['Not on npm yet.'], steps: [{ title: 'Install', body: 'Run this.', code: { code: 'npm i\n', lang: 'bash' } }, { title: 'Files', body: 'Put them in.', files: ['a.md'], code: { code: '```js\nx\n```', lang: 'markdown', name: 'a.md' } }] };
    expect(readmeOf(told)).toBe('# Chat for Acme\n\nTwo steps.\n\n> Not on npm yet.\n\n## 1. Install\n\nRun this.\n\n```bash\nnpm i\n```\n\n## 2. Files\n\nPut them in.\n\n- `a.md`\n\n`a.md`\n\n````markdown\n```js\nx\n```\n````\n');
    const prompt = promptOf({ task: 'Do it.', rules: ['Ask first.'], told, files: [{ path: 'src/chat.ts', code: 'export {};\n', about: 'chat' }, { path: 'wizmoni/chat.js', code: '', about: 'script' }], fileTitle: 'Files' });
    expect(prompt.startsWith('Do it.\n\n- Ask first.\n\n# Chat for Acme')).toBe(true);
    expect(prompt).toContain('### src/chat.ts\n\n```ts\nexport {};\n```');
    expect(prompt).not.toContain('### wizmoni/chat.js');
  });
});

describe('what the studio takes home', () => {
  const target = (more: object = {}) => targetSchema.parse(more);
  const sdk = (origin: 'published' | 'shipped'): OpenedSdk => ({ choice: { key: 'x', version: manifest.version, origin, tags: [] }, manifest, unknown: 0, files: {}, integrity: 'sha256-abc' });
  const page = { kind: 'page' as const, part: chat, settings: SIMPLE, design: null };
  const sessions = { kind: 'call' as const, part: serverPart('sessions'), operation: operationOf('sessions', 'sessions.create'), values: {}, told: TOLD };

  it('comes from npm when the version is there, and with the script of wizmoni otherwise', () => {
    const published = integrationOf(sdk('published'), page, target({ page: 'html' }), CONNECTION, null);
    expect(published.notes).toEqual([]);
    expect(published.files[0].code).toContain('integrity="sha256-abc"');
    const always = integrationOf(sdk('published'), page, target({ page: 'html', pinned: false }), CONNECTION, null);
    expect(always.notes).toEqual(['newest']);
    expect(always.files[0].code).not.toContain('integrity=');
    const unpublished = integrationOf(sdk('shipped'), page, target({ page: 'html', pinned: false }), CONNECTION, null);
    expect(unpublished.notes).toEqual(['unpublished']);
    expect(unpublished.files.map((file) => file.path)).toContain('wizmoni/chat.js');
    expect(integrationOf(sdk('shipped'), page, target({ page: 'next', manager: 'pnpm' }), CONNECTION, null).steps[0].code?.code).toBe(`pnpm add @wizmoni/sdk@${manifest.version}`);
  });

  it('tells every step in the language of the console, with nothing left open', () => {
    for (const locale of ['en', 'tr'] as const) {
      const t = createTranslator(locale);
      for (const technology of PAGE_TECHNOLOGIES) {
        const chosen = target({ page: technology, session: technology === 'wordpress' ? 'wordpress' : 'next' });
        const integration = integrationOf(sdk('shipped'), page, chosen, CONNECTION, null);
        const text = readmeOf(toldOf(t, { integration, title: 'Acme', intro: 'Acme', version: manifest.version, session: chosen.session }));
        expect(/\bsdk\.(?:step|note)\.|\{(?:version|file|url)\}/.exec(text)?.[0], `${locale} ${technology}`).toBeUndefined();
      }
    }
  });

  it('knows what is needed and what fits', () => {
    expect(needsOf(page, target())).toEqual({ page: true, scopes: null });
    expect(needsOf(page, target({ session: 'next' }))).toEqual({ page: true, scopes: ['sessions:write'] });
    expect(needsOf(sessions, target())).toEqual({ page: true, scopes: ['sessions:write'] });
    expect([canBeAddress(sessions), isAddress(sessions, target()), isAddress(sessions, target({ session: 'go' })), isAddress(sessions, target({ session: 'wordpress' }))]).toEqual([true, false, true, false]);
    expect(pageOf({ ...page, part: own }, target({ page: 'wordpress' }))).toBe('html');
    expect(pageOf(page, target({ page: 'wordpress' }))).toBe('wordpress');
    expect(integrationOf(sdk('published'), sessions, target({ session: 'go' }), CONNECTION, null).steps.map((step) => step.id)).toContain('tell');
  });

  it('uses the address, the bot and the key that are there, and names to replace otherwise', () => {
    expect(connectionOf(null, { pageKeyId: null, secretKey: null })).toEqual(PLACEHOLDERS);
    const row = (id: string) => ({ id, name: id, value: `wzpk_${id}`, origins: [] });
    const ready = { api: { apiUrl: 'https://api.acme.test', servers: 1, strangers: 0, versions: [] }, bot: { id: 'bot_1' } as never, subject: { pageKeys: [row('a'), row('b')], serverKeys: [], visits: null } };
    expect(connectionOf(ready, { pageKeyId: 'b', secretKey: null })).toEqual({ apiUrl: 'https://api.acme.test', bot: 'bot_1', publishableKey: 'wzpk_b' });
    expect(connectionOf(ready, { pageKeyId: 'gone', secretKey: null }).publishableKey).toBe('wzpk_a');
    expect(EMPTY_CONTENT.target).toEqual(target());
  });
});

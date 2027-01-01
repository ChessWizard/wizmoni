export const SDK_PACKAGE = '@wizmoni/sdk';
export const SDK_SCRIPT = `https://cdn.jsdelivr.net/npm/${SDK_PACKAGE}@latest/dist/cdn/chat.js`;
export const SDK_HOME = 'https://github.com/ChessWizard/wizmoni-sdk';

export const INSTALL_WAYS = ['script', 'package', 'react'] as const;
export type InstallWay = (typeof INSTALL_WAYS)[number];

export interface InstallFacts {
  apiUrl: string;
  bot: string;
  publishableKey: string;
  signed: boolean;
}

const attribute = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const quoted = (value: string) => `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;

const SESSION_ADDRESS = '/api/wizmoni-session';

export function installSnippet(way: InstallWay, facts: InstallFacts): string {
  if (way === 'script') {
    return [
      '<script',
      '  async',
      `  src="${SDK_SCRIPT}"`,
      `  data-api-url="${attribute(facts.apiUrl)}"`,
      `  data-bot="${attribute(facts.bot)}"`,
      `  data-publishable-key="${attribute(facts.publishableKey)}"`,
      ...(facts.signed ? [`  data-session-url="${SESSION_ADDRESS}"`] : []),
      '></script>',
    ].join('\n');
  }
  const options = [`apiUrl: ${quoted(facts.apiUrl)},`, `bot: ${quoted(facts.bot)},`, `publishableKey: ${quoted(facts.publishableKey)},`, ...(facts.signed ? [`sessionUrl: ${quoted(SESSION_ADDRESS)},`] : [])];
  if (way === 'package') return [`import { createChat } from '${SDK_PACKAGE}/chat';`, '', 'createChat({', ...options.map((line) => `  ${line}`), '});'].join('\n');
  return [
    `import { WizmoniChat } from '${SDK_PACKAGE}/react';`,
    '',
    'export function SupportChat() {',
    '  return (',
    '    <WizmoniChat',
    `      apiUrl="${attribute(facts.apiUrl)}"`,
    `      bot="${attribute(facts.bot)}"`,
    `      publishableKey="${attribute(facts.publishableKey)}"`,
    ...(facts.signed ? [`      sessionUrl="${SESSION_ADDRESS}"`] : []),
    '    />',
    '  );',
    '}',
  ].join('\n');
}

export const INSTALL_COMMAND = `npm install ${SDK_PACKAGE}`;

export function clientSnippet(apiUrl: string): string {
  return [`import { Wizmoni } from '${SDK_PACKAGE}';`, '', 'const wizmoni = new Wizmoni({', `  apiUrl: ${quoted(apiUrl)},`, '  secretKey: process.env.WIZMONI_SECRET_KEY,', '});'].join('\n');
}

export function sessionSnippet(facts: Omit<InstallFacts, 'signed'>): string {
  return [
    clientSnippet(facts.apiUrl),
    '',
    `app.post('${SESSION_ADDRESS}', async (request, response) => {`,
    `  const session = await wizmoni.bot(${quoted(facts.bot)}).sessions.create({`,
    `    publishableKey: ${quoted(facts.publishableKey)},`,
    '    user: { id: request.user.id, name: request.user.name, email: request.user.email },',
    '  });',
    '  response.json(session);',
    '});',
  ].join('\n');
}

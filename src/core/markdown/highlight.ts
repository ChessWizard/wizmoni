export type TokenKind = 'plain' | 'comment' | 'string' | 'number' | 'keyword' | 'name' | 'added' | 'removed' | 'meta';

export interface Token {
  kind: TokenKind;
  text: string;
}

const words = (text: string) => new Set(text.split(' '));

const C_WORDS = words(
  'abstract any as async await bool boolean break byte case catch chan char class const continue default defer delete do double else enum export extends extern false final finally float fn for foreach from func function go goto if impl implements import in instanceof int interface internal is let long loop map match mod mut namespace new nil null number object of out override package private protected pub public range readonly record ref return select self short static string struct super switch this throw throws trait true try type typeof undefined unknown unsafe use using val var virtual void when where while yield',
);
const HASH_WORDS = words(
  'and as assert async await begin break case class continue def del do done echo elif else elsif end ensure except export exit false fi finally for from function global if import in is lambda let local module nil none not null off on or pass raise readonly require rescue return self set source then true try unless until when while with yield True False None ADD ARG CMD COPY ENTRYPOINT ENV EXPOSE FROM HEALTHCHECK LABEL RUN USER VOLUME WORKDIR',
);
const SQL_WORDS = words(
  'add all alter analyze and any as asc begin between by cascade case cast check column commit concurrently constraint create cross current database default delete desc distinct drop else end engine except exists explain false filter final first for foreign format from full function grant group having if ilike in index inner insert interval into is join key last lateral left like limit materialized not null nulls offset on or order outer over partition primary references returning revoke right rollback row rows select set settings table then to transaction true truncate ttl union unique update using vacuum values view when where window with',
);

const C_LIKE = words('js jsx ts tsx javascript typescript json json5 jsonc java kotlin kt cs csharp c h cpp hpp go golang rust rs php swift scala dart css scss less proto graphql groovy solidity');
const HASH_LIKE = words('py python rb ruby sh bash zsh shell console yaml yml toml dockerfile docker makefile make ini conf cfg nginx env properties hcl tf terraform perl pl r elixir ex powershell ps1 caddyfile caddy apache haproxy');
const SQL_LIKE = words('sql postgres postgresql psql clickhouse mysql plsql');
const MARKUP = words('html xml svg vue xhtml');
const DIFF = words('diff patch');

export const HIGHLIGHT_MAX = 60_000;

const QUOTED = String.raw`"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?`;
const NUMBER = String.raw`\b(?:0x[\da-fA-F]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?(?:%|[a-zA-Z]{1,3})?)(?!\w)`;
const WORD = String.raw`[A-Za-z_$][\w$]*`;

const C_TOKENS = new RegExp(`(//[^\\n]*|/\\*[\\s\\S]*?(?:\\*/|$))|(${QUOTED}|\`(?:\\\\.|[^\`\\\\])*\`?)|(${NUMBER})|(${WORD})`, 'g');
const HASH_TOKENS = new RegExp(`((?:^|(?<=\\s))#[^\\n]*)|(${QUOTED})|(${NUMBER})|(${WORD}(?:[.-]\\w+)*)`, 'gm');
const SQL_TOKENS = new RegExp(`(--[^\\n]*|/\\*[\\s\\S]*?(?:\\*/|$))|('(?:''|[^'])*'?)|(${NUMBER})|(${WORD})`, 'g');
const MARKUP_TOKENS = /(<!--[\s\S]*?(?:-->|$))|("[^"]*"?|'[^'\n]*'?)|(&\w+;)|(<\/?[\w:-]+|\/?>)/g;

function scan(code: string, pattern: RegExp, wordKind: (word: string, end: number, start: number) => TokenKind, stringKind: (end: number) => TokenKind = () => 'string'): Token[] {
  const out: Token[] = [];
  const push = (kind: TokenKind, text: string) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.text += text;
    else out.push({ kind, text });
  };
  let at = 0;
  for (const match of code.matchAll(pattern)) {
    const start = match.index;
    push('plain', code.slice(at, start));
    at = start + match[0].length;
    if (match[1] !== undefined) push('comment', match[0]);
    else if (match[2] !== undefined) push(stringKind(at), match[0]);
    else if (match[3] !== undefined) push('number', match[0]);
    else push(wordKind(match[0], at, start), match[0]);
  }
  push('plain', code.slice(at));
  return out;
}

export function highlight(code: string, lang: string): Token[] {
  const language = lang.toLowerCase();
  const followedByColon = (end: number) => /^\s*:/.test(code.slice(end, end + 12));
  if (code.length > HIGHLIGHT_MAX) return [{ kind: 'plain', text: code }];
  if (DIFF.has(language))
    return code.split(/(?<=\n)/).map((line) => ({ kind: /^(?:\+\+\+|---|@@|diff |index )/.test(line) ? 'meta' : line[0] === '+' ? 'added' : line[0] === '-' ? 'removed' : 'plain', text: line }));
  if (language.startsWith('json')) return scan(code, C_TOKENS, (word) => (/^(?:true|false|null)$/.test(word) ? 'keyword' : 'plain'), (end) => (followedByColon(end) ? 'name' : 'string'));
  if (C_LIKE.has(language)) return scan(code, C_TOKENS, (word, end) => (C_WORDS.has(word) ? 'keyword' : code[end] === '(' ? 'name' : 'plain'));
  if (SQL_LIKE.has(language)) return scan(code, SQL_TOKENS, (word, end) => (SQL_WORDS.has(word.toLowerCase()) ? 'keyword' : code[end] === '(' ? 'name' : 'plain'));
  if (MARKUP.has(language)) return scan(code, MARKUP_TOKENS, () => 'keyword');
  if (HASH_LIKE.has(language)) {
    const keyed = /^(?:ya?ml|toml|ini|conf|cfg|env|properties|hcl|tf|terraform)$/.test(language);
    return scan(code, HASH_TOKENS, (word, end, start) => {
      const heading = /(?:^|\n)[ \t]*(?:-[ \t]+)?(?:export[ \t]+)?$/.test(code.slice(Math.max(0, start - 60), start));
      if (keyed && heading && /^\s*[:=]/.test(code.slice(end, end + 4))) return 'name';
      if (HASH_WORDS.has(word)) return 'keyword';
      return !keyed && heading && /^(?:sh|bash|zsh|shell|console)$/.test(language) ? 'name' : 'plain';
    });
  }
  return [{ kind: 'plain', text: code }];
}

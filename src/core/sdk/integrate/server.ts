import type { SdkManifest, SdkOperation } from '../manifest';
import type { ToldRequest } from '../protocol';
import type { Settings } from '../settings';
import { argumentsOf } from '../settings';
import type { Connection, ServerTechnology } from './model';
import { indented, js, lines, quoted } from './print';

export const PHONE_HOME = 'WIZMONI_API_URL';

/** One thing out of many: `tickets` gives `ticket`. */
const one = (name: string): string => (name.endsWith('ies') ? `${name.slice(0, -3)}y` : name.replace(/s$/, ''));

function given(values: readonly unknown[]): string {
  const written = values.map((value) => (value === undefined ? 'undefined' : js(value)));
  const short = written.join(', ');
  if (written.length < 2 || (short.length <= 90 && !short.includes('\n'))) return short;
  const last = written.at(-1) ?? '';
  const before = written.slice(0, -1).join(', ');
  return before.length <= 60 && !before.includes('\n') ? `${before}, ${last}` : `\n  ${written.map((row) => indented(row, 1)).join(',\n  ')},\n`;
}

const PRINT = 'console.log';
const printed = (value: string): string => `${PRINT}(${value});`;

/** The call as the SDK takes it, and what is done with the answer. */
export function sdkCall(operation: SdkOperation, values: Settings, bot: string): string {
  const owner = operation.on === 'bot' ? `wizmoni.bot(${quoted(bot)})` : 'wizmoni';
  const call = `${owner}.${operation.call}(${given(argumentsOf(operation, values))})`;
  switch (operation.gives) {
    case 'nothing':
      return `await ${call};`;
    case 'list':
      return lines(`for await (const ${one(operation.result)} of ${call}) {`, `  ${printed(one(operation.result))}`, '}');
    case 'events':
      return lines(`for await (const ${operation.result} of ${call}) {`, `  ${printed(operation.result)}`, '}');
    case 'answer':
      return lines(`const stream = ${call};`, '', 'for await (const words of stream.text()) process.stdout.write(words);', '', 'const answer = await stream.answer();', printed('answer.sources'));
    default:
      return lines(`const ${operation.result} = await ${call};`, printed(operation.result));
  }
}

export function sdkFile(manifest: SdkManifest, body: string): string {
  const { module, name } = manifest.client;
  const imports = [...body.matchAll(/^import .*;$/gm)].map((match) => match[0]);
  const rest = body.replace(/^import .*;\n?/gm, '').replace(/^\n+/, '');
  const own = imports.filter((row) => row.includes(`'${module}'`)).flatMap((row) => /\{([^}]*)\}/.exec(row)?.[1].split(',').map((item) => item.trim()) ?? []);
  const others = imports.filter((row) => !row.includes(`'${module}'`));
  return lines(...others, `import { ${[name, ...own].join(', ')} } from '${module}';`, '', `const wizmoni = new ${name}();`, '', rest, '');
}

const isStream = (request: ToldRequest): boolean => (request.headers.accept ?? '').includes('event-stream');
const needsKey = (request: ToldRequest): boolean => 'idempotency-key' in request.headers;
/** JSON with short parts on one line. */
function pretty(value: unknown): string {
  if (typeof value !== 'object' || value === null) return JSON.stringify(value) ?? 'null';
  const isList = Array.isArray(value);
  const rows = isList ? value.map(pretty) : Object.entries(value).filter(([, item]) => item !== undefined).map(([name, item]) => `${JSON.stringify(name)}: ${pretty(item)}`);
  const [start, end] = isList ? ['[', ']'] : ['{', '}'];
  if (!rows.length) return `${start}${end}`;
  const short = isList ? `[${rows.join(', ')}]` : `{ ${rows.join(', ')} }`;
  return short.length <= 90 && !short.includes('\n') ? short : `${start}\n${rows.map((row) => `  ${indented(row, 1)}`).join(',\n')}\n${end}`;
}

/** JSON written as the literals of another language. */
function literal(value: unknown, { nothing, yes, no, open, close, pair, text }: { nothing: string; yes: string; no: string; open: [string, string]; close: [string, string]; pair: (name: string, value: string) => string; text: (value: string) => string }, depth = 0): string {
  const rules = { nothing, yes, no, open, close, pair, text };
  if (value === null || value === undefined) return nothing;
  if (value === true) return yes;
  if (value === false) return no;
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return text(value);
  const isList = Array.isArray(value);
  const rows = isList ? value.map((row) => literal(row, rules, depth + 1)) : Object.entries(value as object).map(([name, item]) => pair(text(name), literal(item, rules, depth + 1)));
  const [start, end] = isList ? [open[1], close[1]] : [open[0], close[0]];
  if (!rows.length) return `${start}${end}`;
  const short = `${start}${rows.join(', ')}${end}`;
  if (short.length <= 90 && !short.includes('\n')) return short;
  const space = '    '.repeat(depth + 1);
  return `${start.trim()}\n${rows.map((row) => `${space}${row}`).join(',\n')},\n${'    '.repeat(depth)}${end.trim()}`;
}

const pythonOf = (value: unknown, depth = 0) => literal(value, { nothing: 'None', yes: 'True', no: 'False', open: ['{', '['], close: ['}', ']'], pair: (name, item) => `${name}: ${item}`, text: (item) => JSON.stringify(item) }, depth);
const phpText = (value: string) => `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const phpOf = (value: unknown, depth = 0) => literal(value, { nothing: 'null', yes: 'true', no: 'false', open: ['[', '['], close: [']', ']'], pair: (name, item) => `${name} => ${item}`, text: phpText }, depth);
const rubyText = (value: string) => JSON.stringify(value).replace(/#(?=[{$@])/g, '\\#');
const rubyOf = (value: unknown, depth = 0) => literal(value, { nothing: 'nil', yes: 'true', no: 'false', open: ['{ ', '['], close: [' }', ']'], pair: (name, item) => `${name} => ${item}`, text: rubyText }, depth);

const shell = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;

function curl(request: ToldRequest): string {
  const { method, path, body } = request;
  const rows = [
    `curl ${isStream(request) ? '-N ' : ''}-X ${method} "$WIZMONI_API_URL"${shell(path)}`,
    '-H "Authorization: Bearer $WIZMONI_SECRET_KEY"',
    ...(isStream(request) ? ["-H 'Accept: text/event-stream'"] : []),
    ...(needsKey(request) ? ['-H "Idempotency-Key: $(uuidgen)"'] : []),
    ...(body === undefined || body === null ? [] : ["-H 'Content-Type: application/json'", `-d ${shell(pretty(body))}`]),
  ];
  return `${rows.join(' \\\n  ')}\n`;
}

function python(request: ToldRequest): string {
  const { method, path, body } = request;
  const hasBody = body !== undefined && body !== null;
  const headers = [
    '    "Authorization": f"Bearer {os.environ[\'WIZMONI_SECRET_KEY\']}",',
    isStream(request) && '    "Accept": "text/event-stream",',
    needsKey(request) && '    "Idempotency-Key": str(uuid.uuid4()),',
  ];
  const start = lines(isStream(request) && 'import json', 'import os', needsKey(request) && 'import uuid', '', 'import requests', '', `url = os.environ["WIZMONI_API_URL"] + ${JSON.stringify(path)}`, 'headers = {', ...headers, '}', hasBody && `body = ${pythonOf(body)}`, '');
  const args = `${hasBody ? ', json=body' : ''}`;
  if (isStream(request)) {
    return lines(start, `with requests.request("${method}", url, headers=headers${args}, stream=True, timeout=300) as response:`, '    response.raise_for_status()', '    response.encoding = "utf-8"', '    for line in response.iter_lines(decode_unicode=True):', '        if line.startswith("data:"):', '            print(json.loads(line[5:]))', '');
  }
  return lines(start, `response = requests.request("${method}", url, headers=headers${args}, timeout=180)`, 'response.raise_for_status()', 'print(response.json())', '');
}

function php(request: ToldRequest): string {
  const { method, path, body } = request;
  const hasBody = body !== undefined && body !== null;
  return lines(
    '<?php',
    '',
    `$request = curl_init(getenv('WIZMONI_API_URL') . ${phpText(path)});`,
    '',
    'curl_setopt_array($request, [',
    `    CURLOPT_CUSTOMREQUEST => '${method}',`,
    '    CURLOPT_HTTPHEADER => [',
    "        'Authorization: Bearer ' . getenv('WIZMONI_SECRET_KEY'),",
    isStream(request) && "        'Accept: text/event-stream',",
    needsKey(request) && "        'Idempotency-Key: ' . bin2hex(random_bytes(16)),",
    hasBody && "        'Content-Type: application/json',",
    '    ],',
    hasBody && `    CURLOPT_POSTFIELDS => json_encode(${phpOf(body, 1)}),`,
    isStream(request)
      ? ['    CURLOPT_WRITEFUNCTION => function ($request, $piece) {', '        echo $piece;', '        return strlen($piece);', '    },', ']);', '', 'curl_exec($request);', '']
      : ['    CURLOPT_RETURNTRANSFER => true,', ']);', '', '$answer = json_decode(curl_exec($request), true);', '$status = curl_getinfo($request, CURLINFO_RESPONSE_CODE);', '', 'if ($status >= 300) {', "    throw new RuntimeException($answer['error']['message'] ?? \"wizmoni answered {$status}\");", '}', '', 'print_r($answer);', ''],
  );
}

const goText = (value: string) => (value.includes('`') ? JSON.stringify(value) : `\`${value}\``);

function go(request: ToldRequest): string {
  const { method, path, body } = request;
  const hasBody = body !== undefined && body !== null;
  const imports = ['"fmt"', ...(isStream(request) ? ['"bufio"'] : ['"io"']), ...(needsKey(request) ? ['"crypto/rand"'] : []), '"net/http"', '"os"', ...(hasBody || isStream(request) ? ['"strings"'] : [])].sort((left, right) => left.localeCompare(right));
  return lines(
    'package main',
    '',
    'import (',
    ...imports.map((row) => `\t${row}`),
    ')',
    '',
    'func main() {',
    hasBody && `\tbody := strings.NewReader(${goText(pretty(body))})`,
    `\trequest, err := http.NewRequest("${method}", os.Getenv("WIZMONI_API_URL")+${JSON.stringify(path)}, ${hasBody ? 'body' : 'nil'})`,
    '\tif err != nil {',
    '\t\tpanic(err)',
    '\t}',
    '\trequest.Header.Set("Authorization", "Bearer "+os.Getenv("WIZMONI_SECRET_KEY"))',
    isStream(request) && '\trequest.Header.Set("Accept", "text/event-stream")',
    needsKey(request) && '\trequest.Header.Set("Idempotency-Key", rand.Text())',
    hasBody && '\trequest.Header.Set("Content-Type", "application/json")',
    '',
    '\tresponse, err := http.DefaultClient.Do(request)',
    '\tif err != nil {',
    '\t\tpanic(err)',
    '\t}',
    '\tdefer response.Body.Close()',
    '',
    isStream(request)
      ? ['\trows := bufio.NewScanner(response.Body)', '\trows.Buffer(nil, 4<<20)', '\tfor rows.Scan() {', '\t\tif data, ok := strings.CutPrefix(rows.Text(), "data:"); ok {', '\t\t\tfmt.Println(strings.TrimSpace(data))', '\t\t}', '\t}']
      : ['\tanswer, err := io.ReadAll(response.Body)', '\tif err != nil {', '\t\tpanic(err)', '\t}', '\tfmt.Println(response.Status, string(answer))'],
    '}',
    '',
  );
}

const raw = (value: string) => `"""\n${value}\n"""`;

function csharp(request: ToldRequest): string {
  const { method, path, body } = request;
  const hasBody = body !== undefined && body !== null;
  return lines(
    'using System.Net.Http.Headers;',
    hasBody && 'using System.Text;',
    '',
    'using var client = new HttpClient();',
    `using var request = new HttpRequestMessage(new HttpMethod("${method}"), Environment.GetEnvironmentVariable("WIZMONI_API_URL") + ${JSON.stringify(path)});`,
    'request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", Environment.GetEnvironmentVariable("WIZMONI_SECRET_KEY"));',
    isStream(request) && 'request.Headers.Accept.ParseAdd("text/event-stream");',
    needsKey(request) && 'request.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());',
    hasBody && `request.Content = new StringContent(${raw(pretty(body))}, Encoding.UTF8, "application/json");`,
    '',
    isStream(request)
      ? ['using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead);', 'response.EnsureSuccessStatusCode();', 'using var reader = new StreamReader(await response.Content.ReadAsStreamAsync());', '', 'while (await reader.ReadLineAsync() is { } line)', '{', '    if (line.StartsWith("data:")) Console.WriteLine(line[5..].Trim());', '}']
      : ['using var response = await client.SendAsync(request);', 'var answer = await response.Content.ReadAsStringAsync();', '', 'if (!response.IsSuccessStatusCode) throw new HttpRequestException(answer);', 'Console.WriteLine(answer);'],
    '',
  );
}

function java(request: ToldRequest): string {
  const { method, path, body } = request;
  const hasBody = body !== undefined && body !== null;
  const text = hasBody ? pretty(body).replace(/\\/g, '\\\\') : '';
  return lines(
    'import java.net.URI;',
    'import java.net.http.HttpClient;',
    'import java.net.http.HttpRequest;',
    'import java.net.http.HttpResponse;',
    needsKey(request) && 'import java.util.UUID;',
    '',
    'public class Wizmoni {',
    '    public static void main(String[] args) throws Exception {',
    hasBody && ['        String body = """', ...text.split('\n').map((row) => `            ${row}`), '            """;'],
    `        HttpRequest request = HttpRequest.newBuilder(URI.create(System.getenv("WIZMONI_API_URL") + ${JSON.stringify(path)}))`,
    '            .header("Authorization", "Bearer " + System.getenv("WIZMONI_SECRET_KEY"))',
    isStream(request) && '            .header("Accept", "text/event-stream")',
    needsKey(request) && '            .header("Idempotency-Key", UUID.randomUUID().toString())',
    hasBody && '            .header("Content-Type", "application/json")',
    `            .method("${method}", ${hasBody ? 'HttpRequest.BodyPublishers.ofString(body)' : 'HttpRequest.BodyPublishers.noBody()'})`,
    '            .build();',
    '',
    isStream(request)
      ? ['        HttpClient.newHttpClient()', '            .send(request, HttpResponse.BodyHandlers.ofLines())', '            .body()', '            .filter(line -> line.startsWith("data:"))', '            .forEach(line -> System.out.println(line.substring(5).strip()));']
      : ['        HttpResponse<String> response = HttpClient.newHttpClient().send(request, HttpResponse.BodyHandlers.ofString());', '        System.out.println(response.statusCode() + " " + response.body());'],
    '    }',
    '}',
    '',
  );
}

function ruby(request: ToldRequest): string {
  const { method, path, body } = request;
  const hasBody = body !== undefined && body !== null;
  const kind = `${method[0]}${method.slice(1).toLowerCase()}`;
  return lines(
    'require "json"',
    'require "net/http"',
    needsKey(request) && 'require "securerandom"',
    '',
    `address = URI(ENV.fetch("WIZMONI_API_URL") + ${rubyText(path)})`,
    `request = Net::HTTP::${kind}.new(address)`,
    'request["Authorization"] = "Bearer #{ENV.fetch("WIZMONI_SECRET_KEY")}"',
    isStream(request) && 'request["Accept"] = "text/event-stream"',
    needsKey(request) && 'request["Idempotency-Key"] = SecureRandom.uuid',
    hasBody && ['request["Content-Type"] = "application/json"', `request.body = JSON.generate(${rubyOf(body)})`],
    '',
    isStream(request)
      ? ['Net::HTTP.start(address.host, address.port, use_ssl: address.scheme == "https", read_timeout: 300) do |http|', '  http.request(request) do |response|', '    response.read_body { |piece| print piece }', '  end', 'end']
      : ['response = Net::HTTP.start(address.host, address.port, use_ssl: address.scheme == "https", read_timeout: 180) { |http| http.request(request) }', 'raise response.body unless response.is_a?(Net::HTTPSuccess)', '', 'puts JSON.pretty_generate(JSON.parse(response.body))'],
    '',
  );
}

const HTTP: Record<Exclude<ServerTechnology, 'node'>, (request: ToldRequest) => string> = { curl, python, php, go, csharp, java, ruby };

export const SERVER_FILES: Record<ServerTechnology, string> = { node: 'wizmoni.ts', curl: 'wizmoni.sh', python: 'wizmoni.py', php: 'wizmoni.php', go: 'main.go', csharp: 'Program.cs', java: 'Wizmoni.java', ruby: 'wizmoni.rb' };

/** The very request the SDK would send, written in another language. */
export const httpCall = (technology: Exclude<ServerTechnology, 'node'>, request: ToldRequest): string => HTTP[technology](request);

/** Examples of the SDK speak of `BOT_ID`; here they get the bot that was chosen. */
export const withBot = (code: string, connection: Pick<Connection, 'bot'>): string => code.replaceAll('BOT_ID', connection.bot);

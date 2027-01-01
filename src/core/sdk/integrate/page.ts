import type { HeadlessPart, WidgetPart } from '../manifest';
import type { Settings } from '../settings';
import type { Integration, MadeFile, PackageManager, PageRequest, PageTechnology, Step } from './model';
import { isTyped } from './model';
import { Code, attribute, css, indented, js, lines, props, quoted, wide } from './print';

export const PLACE = 'support-chat';
export const PAGE_ADDRESS = 'https://www.example.com/chat.html';
const SCRIPT_PATH = 'wizmoni/chat.js';

const INSTALL: Record<PackageManager, string> = { npm: 'npm install', pnpm: 'pnpm add', yarn: 'yarn add', bun: 'bun add' };

export function installCommand(request: Pick<PageRequest, 'manager' | 'manifest' | 'pinned'>): string {
  const { manifest, manager, pinned } = request;
  return `${INSTALL[manager]} ${manifest.package}${pinned ? `@${manifest.version}` : ''}`;
}

export function scriptAddress({ manifest, source, pinned }: Pick<PageRequest, 'manifest' | 'source' | 'pinned'>): string {
  return source === 'file' ? `/${SCRIPT_PATH}` : `https://cdn.jsdelivr.net/npm/${manifest.package}@${pinned ? manifest.version : 'latest'}/${manifest.script}`;
}

const text = (value: unknown): value is string => typeof value === 'string' && value !== '';
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const sized = (value: unknown): number => (isObject(value) ? Object.keys(value).length : 0);

const kebab = (name: string) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

interface Said {
  /** What createChat() or the component is given. */
  options: Record<string, unknown>;
  slots: Record<string, string>;
  /** The code of `renderMessage`, when messages are drawn by the page. */
  draw: string | null;
  /** It stands inside the page, where somebody has to put it. */
  isPlaced: boolean;
}

function said(request: PageRequest, settings: Settings = request.settings): Said {
  const { slots, renderMessage, ...rest } = settings;
  const { connection, session, sessionUrl } = request;
  return {
    options: { ...connection, ...rest, ...(session ? { sessionUrl } : {}) },
    slots: isObject(slots) ? Object.fromEntries(Object.entries(slots).filter((row): row is [string, string] => text(row[1]))) : {},
    draw: text(renderMessage) ? renderMessage.trim().replace(/;$/, '') : null,
    isPlaced: rest.layout === 'inline' || rest.layout === 'page',
  };
}

/** The options as attributes, or null when they are better written as code. */
function attributes(part: WidgetPart, { options, draw }: Said, onScript: boolean): string[] | null {
  if (draw || text(options.css) || sized(options[part.texts.option]) > 3) return null;
  if (Object.values(options).some((value) => Array.isArray(value) && value.some((item) => String(item).includes('|')))) return null;
  const named = new Map(part.options.map((option) => [option.name, option.attribute]));
  const rows: string[] = [];
  const add = (name: string, value: string) => rows.push(`${onScript && !name.startsWith('data-') ? `data-${name}` : name}="${attribute(value)}"`);
  for (const [name, value] of Object.entries(options)) {
    if (value === undefined) continue;
    if (name === part.theme.option) for (const [token, set] of Object.entries(value as Record<string, string>)) add(`${part.theme.prefix}${kebab(token)}`, set);
    else if (name === part.texts.option) add(name, JSON.stringify(value));
    else {
      const known = named.get(name);
      if (!known) return null;
      add(known, Array.isArray(value) ? value.join('|') : value === false && name === 'teaser' ? 'off' : String(value));
    }
  }
  return rows;
}

const slotHtml = (slots: Record<string, string>): string[] => Object.entries(slots).map(([slot, html]) => slotted(slot, html));

const withoutSlot = (html: string): string => html.trim().replace(/^(<[^>]*?)\s+slot=(?:"[^"]*"|'[^']*'|[^\s>]+)/i, '$1');

/** Gives the first element of the HTML its slot, so that it lands in the right part of the chat. */
export function slotted(slot: string, html: string): string {
  const own = withoutSlot(html);
  return /^<[a-z]/i.test(own) ? own.replace(/^<([a-z][\w-]*)/i, `<$1 slot="${slot}"`) : `<span slot="${slot}">${own}</span>`;
}

const integrity = ({ source, pinned, integrity: hash }: PageRequest): string[] => (source === 'cdn' && pinned && hash ? [`integrity="${hash}"`, 'crossorigin="anonymous"'] : []);

function scriptTag(request: PageRequest, rows: readonly string[], isAsync = true): string {
  const all = [...(isAsync ? ['async'] : []), `src="${scriptAddress(request)}"`, ...integrity(request), ...rows];
  const short = `<script ${all.join(' ')}></script>`;
  return short.length <= 140 && all.length <= 3 ? short : `<script\n${all.map((row) => `  ${indented(row, 1)}`).join('\n')}\n></script>`;
}

function callOf(part: WidgetPart, what: Said, extra: Record<string, unknown> = {}, old = false): string {
  return `${part.use.create}(${wide({ ...what.options, ...(what.draw ? { renderMessage: new Code(what.draw) } : {}), ...extra }, { old })})`;
}

const addSlots = (name: string, slots: Record<string, string>, old = false): string[] => slotHtml(slots).map((html) => `${name}.insertAdjacentHTML('beforeend', ${js(html, { old })});`);

/** The chat in a page without a bundler. */
export function htmlSnippet(request: PageRequest, part: WidgetPart): string {
  const what = said(request);
  const asAttributes = attributes(part, what, !(what.isPlaced || sized(what.slots)));
  if (asAttributes && !what.isPlaced && !sized(what.slots)) return scriptTag(request, asAttributes);
  if (asAttributes) {
    const inner = slotHtml(what.slots);
    const open = `<${part.use.tag}\n${asAttributes.map((row) => `  ${indented(row, 1)}`).join('\n')}\n>`;
    return lines(scriptTag(request, []), '', inner.length ? `${open}\n${inner.map((row) => `  ${indented(row, 1)}`).join('\n')}\n</${part.use.tag}>` : `${open}</${part.use.tag}>`);
  }
  const call = `Wizmoni.${callOf(part, what, what.isPlaced ? { target: `#${PLACE}` } : {})}`;
  const code = sized(what.slots) ? lines(`const chat = ${call};`, addSlots('chat', what.slots)) : `${call};`;
  return lines(what.isPlaced && [`<div id="${PLACE}"></div>`], scriptTag(request, [], false), '<script>', `  ${indented(code, 1)}`, '</script>');
}

export function pageAround(snippet: string, title: string, isAllChat: boolean): string {
  return lines('<!doctype html>', '<html lang="en">', '  <head>', '    <meta charset="utf-8" />', '    <meta name="viewport" content="width=device-width, initial-scale=1" />', `    <title>${title}</title>`, '  </head>', isAllChat ? '  <body style="margin: 0">' : '  <body>', `    ${indented(snippet, 2)}`, '  </body>', '</html>', '');
}

function moduleFile(request: PageRequest, part: WidgetPart): string {
  const what = said(request);
  const call = callOf(part, what, what.isPlaced ? { target: `#${PLACE}` } : {});
  return lines(`import { ${part.use.create} } from '${part.use.modules.code}';`, '', `export const chat = ${call};`, addSlots('chat', what.slots).length > 0 && ['', ...addSlots('chat', what.slots)], '');
}

const LONG = 120;

function reactFile(request: PageRequest, part: WidgetPart): string {
  const what = said(request);
  const typed = isTyped(request.technology, request.typed);
  const { component, modules } = part.use;
  const above: string[] = [];
  const given: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(what.options)) {
    const code = name === 'css' && typeof value === 'string' ? css(value) : js(value);
    if (code.length <= LONG && !code.includes('\n')) given[name] = value;
    else {
      above.push(`const ${name} = ${code};`);
      given[name] = new Code(name);
    }
  }
  const drawn = what.draw
    ? [
        `const drawMessage${typed ? ': (message: ChatItem) => Element | null' : ''} = ${what.draw};`,
        lines(
          `function Drawn({ element }${typed ? ': { element: Element }' : ''}) {`,
          `  const place = useRef${typed ? '<HTMLDivElement>' : ''}(null);`,
          `  useEffect(() => place.current${typed ? '?' : ''}.replaceChildren(element), [element]);`,
          '  return <div ref={place} />;',
          '}',
        ),
        lines(`function renderMessage(message${typed ? ': ChatItem' : ''}) {`, '  const element = drawMessage(message);', '  return element && <Drawn element={element} />;', '}'),
      ]
    : [];
  if (what.draw) given.renderMessage = new Code('renderMessage');
  const rows = props(given).map((row) => `      ${indented(row, 3)}`);
  const slots = Object.entries(what.slots).map(([slot, html]) => `      <div slot="${slot}" dangerouslySetInnerHTML={{ __html: ${js(withoutSlot(html))} }} />`);
  return lines(
    what.draw && request.technology === 'next' && ["'use client';", ''],
    what.draw && typed && `import type { ChatItem } from '${part.use.modules.code}';`,
    `import { ${component} } from '${modules.react}';`,
    what.draw && "import { useEffect, useRef } from 'react';",
    '',
    ...[...above, ...drawn].flatMap((row) => [row, '']),
    'export function SupportChat() {',
    '  return (',
    `    <${component}`,
    rows,
    slots.length ? ['    >', ...slots, `    </${component}>`] : '    />',
    '  );',
    '}',
    '',
  );
}

function vueFile(request: PageRequest, part: WidgetPart): string {
  const what = said(request);
  const typed = isTyped(request.technology, request.typed);
  const { create, modules } = part.use;
  const call = callOf(part, what, what.isPlaced ? { target: new Code('place.value') } : {});
  const code = [
    `import { ${create} } from '${modules.code}';`,
    `import { onBeforeUnmount, onMounted${what.isPlaced ? ', ref' : ''} } from 'vue';`,
    '',
    ...(what.isPlaced ? [`const place = ref${typed ? '<HTMLElement>' : ''}();`] : []),
    `let leave = () => {};`,
    '',
    'onMounted(() => {',
    `  const chat = ${indented(call, 1)};`,
    ...addSlots('chat', what.slots).map((row) => `  ${indented(row, 1)}`),
    '  leave = () => chat.destroy();',
    '});',
    'onBeforeUnmount(() => leave());',
  ];
  return lines(typed ? '<script setup lang="ts">' : '<script setup>', code, '</script>', '', '<template>', what.isPlaced ? '  <div ref="place"></div>' : '  <slot />', '</template>', '');
}

function svelteFile(request: PageRequest, part: WidgetPart): string {
  const what = said(request);
  const typed = isTyped(request.technology, request.typed);
  const { create, modules } = part.use;
  const call = callOf(part, what, what.isPlaced ? { target: new Code('place') } : {});
  return lines(
    typed ? '<script lang="ts">' : '<script>',
    `  import { ${create} } from '${modules.code}';`,
    "  import { onMount } from 'svelte';",
    '',
    what.isPlaced && [`  let place${typed ? ': HTMLElement' : ''};`, ''],
    '  onMount(() => {',
    `    const chat = ${indented(call, 2)};`,
    addSlots('chat', what.slots).map((row) => `    ${indented(row, 2)}`),
    '    return () => chat.destroy();',
    '  });',
    '</script>',
    what.isPlaced && ['', '<div bind:this={place}></div>'],
    '',
  );
}

function angularFile(request: PageRequest, part: WidgetPart): string {
  const what = said(request);
  const { create, modules } = part.use;
  const call = callOf(part, what, what.isPlaced ? { target: new Code('place.nativeElement') } : {});
  return lines(
    `import { Component, DestroyRef, ${what.isPlaced ? 'ElementRef, ' : ''}afterNextRender, inject } from '@angular/core';`,
    `import { ${create} } from '${modules.code}';`,
    '',
    "@Component({ selector: 'app-support-chat', standalone: true, template: '' })",
    'export class SupportChatComponent {',
    '  constructor() {',
    what.isPlaced && '    const place = inject<ElementRef<HTMLElement>>(ElementRef);',
    '    const destroyed = inject(DestroyRef);',
    '    afterNextRender(() => {',
    `      const chat = ${indented(call, 3)};`,
    addSlots('chat', what.slots).map((row) => `      ${indented(row, 3)}`),
    '      destroyed.onDestroy(() => chat.destroy());',
    '    });',
    '  }',
    '}',
    '',
  );
}

function astroFile(request: PageRequest, part: WidgetPart): string {
  const what = said(request);
  const { create, modules } = part.use;
  const call = callOf(part, what, what.isPlaced ? { target: `#${PLACE}` } : {});
  const slots = addSlots('chat', what.slots);
  return lines(
    what.isPlaced && [`<div id="${PLACE}"></div>`, ''],
    '<script>',
    `  import { ${create} } from '${modules.code}';`,
    '',
    `  ${indented(slots.length ? lines(`const chat = ${call};`, slots) : `${call};`, 1)}`,
    '</script>',
    '',
  );
}

const SHORTCODE = 'support_chat';
const inPhp = (code: string) => code.replace(/<\?/g, '<\\?');

function wordpressFile(request: PageRequest, part: WidgetPart): string {
  const { connection } = request;
  const isSigned = request.session === 'wordpress';
  const { isPlaced } = said(request);
  const session = "admin_url( 'admin-ajax.php?action=wizmoni_session' )";
  const tag = inPhp(htmlSnippet({ ...request, sessionUrl: isSigned ? '__SESSION__' : request.sessionUrl }, part))
    .replace(`src="${scriptAddress({ ...request, source: 'file' })}"`, `src="<?php echo esc_url( plugins_url( 'chat.js', __FILE__ ) ); ?>"`)
    .replace('session-url="__SESSION__"', `session-url="<?php echo esc_url( ${session} ); ?>"`)
    .replace("sessionUrl: '__SESSION__'", `sessionUrl: <?php echo wp_json_encode( ${session} ); ?>`);
  const php = (value: string) => `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  return lines(
    '<?php',
    '/**',
    ' * Plugin Name: Wizmoni chat',
    isPlaced ? ` * Description: Shows the chat where a page has [${SHORTCODE}].` : ' * Description: Shows the chat on every page of this site.',
    ' * Version: 1.0.0',
    ' * Requires PHP: 7.4',
    ' */',
    '',
    "defined( 'ABSPATH' ) || exit;",
    '',
    isPlaced ? `add_shortcode( '${SHORTCODE}', 'wizmoni_chat_tag' );` : "add_action( 'wp_footer', 'wizmoni_chat_tag' );",
    '',
    'function wizmoni_chat_tag() {',
    isPlaced && '\tob_start();',
    '\t?>',
    tag,
    '\t<?php',
    isPlaced && '\treturn ob_get_clean();',
    '}',
    isSigned && [
      '',
      "add_action( 'wp_ajax_wizmoni_session', 'wizmoni_chat_session' );",
      "add_action( 'wp_ajax_nopriv_wizmoni_session', 'wizmoni_chat_nobody' );",
      '',
      'function wizmoni_chat_nobody() {',
      '\twp_send_json( null, 401 );',
      '}',
      '',
      'function wizmoni_chat_session() {',
      '\t$user     = wp_get_current_user();',
      '\t$response = wp_remote_post(',
      `\t\t${php(`${connection.apiUrl}/v1/bots/${connection.bot}/sessions`)},`,
      '\t\tarray(',
      "\t\t\t'timeout' => 15,",
      "\t\t\t'headers' => array(",
      "\t\t\t\t'Authorization' => 'Bearer ' . WIZMONI_SECRET_KEY,",
      "\t\t\t\t'Content-Type'  => 'application/json',",
      '\t\t\t),',
      "\t\t\t'body'    => wp_json_encode(",
      '\t\t\t\tarray(',
      `\t\t\t\t\t'publishableKey' => ${php(connection.publishableKey)},`,
      "\t\t\t\t\t'user'           => array(",
      "\t\t\t\t\t\t'id'    => (string) $user->ID,",
      "\t\t\t\t\t\t'name'  => $user->display_name,",
      "\t\t\t\t\t\t'email' => $user->user_email,",
      '\t\t\t\t\t),',
      '\t\t\t\t)',
      '\t\t\t),',
      '\t\t)',
      '\t);',
      '',
      '\tif ( is_wp_error( $response ) || wp_remote_retrieve_response_code( $response ) >= 300 ) {',
      '\t\twp_send_json( null, 502 );',
      '\t}',
      '',
      '\twp_send_json( json_decode( wp_remote_retrieve_body( $response ) ) );',
      '}',
    ],
    '',
  );
}

function gtmSnippet(request: PageRequest, part: WidgetPart): string {
  const what = said(request);
  const call = `window.Wizmoni.${callOf(part, what, what.isPlaced ? { target: `#${PLACE}` } : {}, true)}`;
  const slots = addSlots('chat', what.slots, true);
  const code = slots.length ? lines(`var chat = ${call};`, slots) : `${call};`;
  return lines(
    '<script>',
    '  (function () {',
    "    var script = document.createElement('script');",
    '    script.async = true;',
    `    script.src = ${quoted(scriptAddress(request))};`,
    integrity(request).length > 0 && [`    script.integrity = ${quoted(request.integrity ?? '')};`, "    script.crossOrigin = 'anonymous';"],
    '    script.onload = function () {',
    `      ${indented(code, 3)}`,
    '    };',
    '    document.head.appendChild(script);',
    '  })();',
    '</script>',
  );
}

const MOBILE: readonly MadeFile[] = [
  {
    path: 'react-native/ChatScreen.tsx',
    about: 'screen',
    code: lines("import { SafeAreaView } from 'react-native-safe-area-context';", "import { WebView } from 'react-native-webview';", '', 'export function ChatScreen() {', '  return (', '    <SafeAreaView style={{ flex: 1 }}>', `      <WebView source={{ uri: '${PAGE_ADDRESS}' }} />`, '    </SafeAreaView>', '  );', '}', ''),
  },
  {
    path: 'ios/ChatView.swift',
    about: 'screen',
    code: lines('import SwiftUI', 'import WebKit', '', 'struct ChatView: UIViewRepresentable {', `    private let address = URL(string: "${PAGE_ADDRESS}")!`, '', '    func makeUIView(context: Context) -> WKWebView {', '        let view = WKWebView()', '        view.load(URLRequest(url: address))', '        return view', '    }', '', '    func updateUIView(_ view: WKWebView, context: Context) {}', '}', ''),
  },
  {
    path: 'android/ChatScreen.kt',
    about: 'screen',
    code: lines(
      'package com.example.chat',
      '',
      'import android.annotation.SuppressLint',
      'import android.net.Uri',
      'import android.webkit.ValueCallback',
      'import android.webkit.WebChromeClient',
      'import android.webkit.WebView',
      'import android.webkit.WebViewClient',
      'import androidx.activity.compose.rememberLauncherForActivityResult',
      'import androidx.activity.result.contract.ActivityResultContracts',
      'import androidx.compose.foundation.layout.fillMaxSize',
      'import androidx.compose.runtime.Composable',
      'import androidx.compose.runtime.getValue',
      'import androidx.compose.runtime.mutableStateOf',
      'import androidx.compose.runtime.remember',
      'import androidx.compose.runtime.setValue',
      'import androidx.compose.ui.Modifier',
      'import androidx.compose.ui.viewinterop.AndroidView',
      '',
      '@SuppressLint("SetJavaScriptEnabled")',
      '@Composable',
      'fun ChatScreen() {',
      '    var waiting by remember { mutableStateOf<ValueCallback<Array<Uri>>?>(null) }',
      '    val picker = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->',
      '        waiting?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data))',
      '        waiting = null',
      '    }',
      '',
      '    AndroidView(',
      '        modifier = Modifier.fillMaxSize(),',
      '        factory = { context ->',
      '            WebView(context).apply {',
      '                settings.javaScriptEnabled = true',
      '                settings.domStorageEnabled = true',
      '                webViewClient = WebViewClient()',
      '                webChromeClient = object : WebChromeClient() {',
      '                    override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {',
      '                        waiting?.onReceiveValue(null)',
      '                        waiting = callback',
      '                        picker.launch(params.createIntent())',
      '                        return true',
      '                    }',
      '                }',
      `                loadUrl("${PAGE_ADDRESS}")`,
      '            }',
      '        },',
      '    )',
      '}',
      '',
    ),
  },
  {
    path: 'flutter/chat_screen.dart',
    about: 'screen',
    code: lines(
      "import 'package:flutter/material.dart';",
      "import 'package:webview_flutter/webview_flutter.dart';",
      '',
      'class ChatScreen extends StatefulWidget {',
      '  const ChatScreen({super.key});',
      '',
      '  @override',
      '  State<ChatScreen> createState() => _ChatScreenState();',
      '}',
      '',
      'class _ChatScreenState extends State<ChatScreen> {',
      '  final controller = WebViewController()',
      '    ..setJavaScriptMode(JavaScriptMode.unrestricted)',
      `    ..loadRequest(Uri.parse('${PAGE_ADDRESS}'));`,
      '',
      '  @override',
      '  Widget build(BuildContext context) {',
      '    return Scaffold(body: SafeArea(child: WebViewWidget(controller: controller)));',
      '  }',
      '}',
      '',
    ),
  },
];

/** Where the component of each technology goes, and how a page shows it. */
export const USES: Record<'react' | 'next' | 'vue' | 'nuxt' | 'svelte' | 'angular' | 'astro', (typed: boolean) => { file: string; into: string; code: string }> = {
  react: (typed) => ({
    file: `src/SupportChat.${typed ? 'tsx' : 'jsx'}`,
    into: `src/App.${typed ? 'tsx' : 'jsx'}`,
    code: lines("import { SupportChat } from './SupportChat';", '', 'export default function App() {', '  return (', '    <>', '      <main>Your page</main>', '      <SupportChat />', '    </>', '  );', '}', ''),
  }),
  next: (typed) => ({
    file: `components/support-chat.${typed ? 'tsx' : 'jsx'}`,
    into: `app/layout.${typed ? 'tsx' : 'jsx'}`,
    code: lines(typed && "import type { ReactNode } from 'react';", "import { SupportChat } from '@/components/support-chat';", '', `export default function RootLayout({ children }${typed ? ': { children: ReactNode }' : ''}) {`, '  return (', '    <html lang="en">', '      <body>', '        {children}', '        <SupportChat />', '      </body>', '    </html>', '  );', '}', ''),
  }),
  vue: (typed) => ({ file: 'src/components/SupportChat.vue', into: 'src/App.vue', code: lines(typed ? '<script setup lang="ts">' : '<script setup>', "import SupportChat from './components/SupportChat.vue';", '</script>', '', '<template>', '  <main>Your page</main>', '  <SupportChat />', '</template>', '') }),
  nuxt: () => ({ file: 'app/components/SupportChat.vue', into: 'app/app.vue', code: lines('<template>', '  <NuxtPage />', '  <SupportChat />', '</template>', '') }),
  svelte: (typed) => ({ file: 'src/lib/SupportChat.svelte', into: 'src/routes/+layout.svelte', code: lines(typed ? '<script lang="ts">' : '<script>', "  import SupportChat from '$lib/SupportChat.svelte';", '', '  let { children } = $props();', '</script>', '', '{@render children()}', '<SupportChat />', '') }),
  angular: () => ({ file: 'src/app/support-chat.component.ts', into: 'src/app/app.component.ts', code: lines("import { Component } from '@angular/core';", "import { RouterOutlet } from '@angular/router';", "import { SupportChatComponent } from './support-chat.component';", '', '@Component({', "  selector: 'app-root',", '  standalone: true,', '  imports: [RouterOutlet, SupportChatComponent],', "  template: '<router-outlet /><app-support-chat />',", '})', 'export class AppComponent {}', '') }),
  astro: () => ({ file: 'src/components/SupportChat.astro', into: 'src/layouts/Layout.astro', code: lines('---', "import SupportChat from '../components/SupportChat.astro';", '---', '', '<html lang="en">', '  <body>', '    <slot />', '    <SupportChat />', '  </body>', '</html>', '') }),
};

const COMPONENTS: Record<keyof typeof USES, (request: PageRequest, part: WidgetPart) => string> = { react: reactFile, next: reactFile, vue: vueFile, nuxt: vueFile, svelte: svelteFile, angular: angularFile, astro: astroFile };

const isFramework = (technology: PageTechnology): technology is keyof typeof USES => technology in USES;

/** The files and steps that put the finished chat into a page. */
export function widgetIntegration(request: PageRequest, part: WidgetPart): Integration {
  const { technology } = request;
  const shipsScript: MadeFile[] = request.source === 'file' ? [{ path: `${technology === 'mobile' ? 'web/' : ''}${SCRIPT_PATH}`, code: '', about: 'script' }] : [];
  const hosted: Step[] = request.source === 'file' ? [{ id: 'hosted', files: shipsScript.map((file) => file.path) }] : [];
  if (technology === 'html') {
    const snippet = htmlSnippet(request, part);
    return { files: [{ path: 'index.html', code: pageAround(snippet, 'Support chat', request.settings.layout === 'page'), about: 'page' }, ...shipsScript], steps: [...hosted, { id: 'tag', code: { code: snippet, lang: 'html' } }] };
  }
  const { isPlaced, draw } = said(request);
  const place: Step[] = isPlaced ? [{ id: 'place', code: { code: `<div id="${PLACE}"></div>`, lang: 'html' } }] : [];
  if (technology === 'gtm') {
    const snippet = gtmSnippet(request, part);
    const isNew = draw !== null && /=>|`|\b(?:const|let|class)\b/.test(draw);
    return { files: [{ path: 'gtm-tag.html', code: `${snippet}\n`, about: 'chat' }, ...shipsScript], steps: [...hosted, ...place, { id: 'gtm', code: { code: snippet, lang: 'html' } }], ...(isNew ? { notes: ['oldScript'] } : {}) };
  }
  if (technology === 'wordpress') {
    const files: MadeFile[] = [{ path: 'wizmoni-chat/wizmoni-chat.php', code: wordpressFile(request, part), about: 'plugin' }, ...(request.source === 'file' ? [{ path: 'wizmoni-chat/chat.js', code: '', about: 'script' } satisfies MadeFile] : [])];
    return { files, steps: [{ id: 'plugin', files: files.map((file) => file.path) }, ...(isPlaced ? [{ id: 'place', code: { code: `[${SHORTCODE}]`, lang: '' } } satisfies Step] : [])] };
  }
  if (technology === 'mobile') {
    const snippet = htmlSnippet({ ...request, settings: { ...request.settings, layout: 'page' } }, part);
    return { files: [{ path: 'web/chat.html', code: pageAround(snippet, 'Support', true), about: 'page' }, ...MOBILE, ...shipsScript], steps: [...hosted, { id: 'publish', files: ['web/chat.html'] }, { id: 'app', files: MOBILE.map((file) => file.path) }] };
  }
  const install: Step = { id: 'install', code: { code: installCommand(request), lang: 'bash' } };
  if (isFramework(technology)) {
    const use = USES[technology](isTyped(technology, request.typed));
    return { files: [{ path: use.file, code: COMPONENTS[technology](request, part), about: 'chat' }], steps: [install, { id: 'files', files: [use.file] }, { id: 'use', code: { code: use.code, lang: use.into.split('.').at(-1) ?? '', name: use.into } }] };
  }
  const extension = technology === 'typescript' ? 'ts' : 'js';
  return {
    files: [{ path: `src/support-chat.${extension}`, code: moduleFile(request, part), about: 'chat' }],
    steps: [install, { id: 'files', files: [`src/support-chat.${extension}`] }, { id: 'use', code: { code: "import './support-chat';\n", lang: extension, name: `src/main.${extension}` } }, ...place],
  };
}

const IMPORT = /^import\s*\{([^}]*)\}\s*from\s*['"]@wizmoni\/sdk\/chat['"];?[ \t]*$/m;

/** Code written for a bundler, for a page that loads the script file. */
export const withoutModules = (code: string): string => code.replace(IMPORT, (_, names: string) => `const {${names.replace(/\s+as\s+/g, ': ')}} = window.Wizmoni;`);

/** The types of the plain code of a design. */
const TYPES = lines("import type { ChatClientOptions } from '@wizmoni/sdk/chat';", '', 'export declare function mountChat(root: HTMLElement, options: ChatClientOptions): () => void;', '');

function ownWrapper(technology: keyof typeof USES, part: HeadlessPart, options: string, typed: boolean): string {
  const { mount } = part.use;
  const imports = (folder: string) => [`import { ${mount} } from '${folder}chat.js';`, `import '${folder}chat.css';`];
  if (technology === 'react' || technology === 'next') {
    return lines(
      technology === 'next' && ["'use client';", ''],
      "import { useEffect, useRef } from 'react';",
      imports('./'),
      '',
      `const options = ${options};`,
      '',
      'export function SupportChat() {',
      `  const place = useRef${typed ? '<HTMLDivElement>' : ''}(null);`,
      typed ? `  useEffect(() => (place.current ? ${mount}(place.current, options) : undefined), []);` : `  useEffect(() => ${mount}(place.current, options), []);`,
      '  return <div ref={place} />;',
      '}',
      '',
    );
  }
  if (technology === 'vue' || technology === 'nuxt') {
    return lines(
      typed ? '<script setup lang="ts">' : '<script setup>',
      "import { onBeforeUnmount, onMounted, ref } from 'vue';",
      imports('./'),
      '',
      `const options = ${options};`,
      `const place = ref${typed ? '<HTMLElement>' : ''}();`,
      'let leave = () => {};',
      '',
      'onMounted(() => {',
      typed ? `  if (place.value) leave = ${mount}(place.value, options);` : `  leave = ${mount}(place.value, options);`,
      '});',
      'onBeforeUnmount(() => leave());',
      '</script>',
      '',
      '<template>',
      '  <div ref="place"></div>',
      '</template>',
      '',
    );
  }
  if (technology === 'svelte') {
    return lines(typed ? '<script lang="ts">' : '<script>', "  import { onMount } from 'svelte';", imports('./').map((row) => `  ${row}`), '', `  const options = ${indented(options, 1)};`, `  let place${typed ? ': HTMLElement' : ''};`, '', `  onMount(() => ${mount}(place, options));`, '</script>', '', '<div bind:this={place}></div>', '');
  }
  if (technology === 'angular') {
    return lines(
      "import { Component, DestroyRef, ElementRef, ViewEncapsulation, afterNextRender, inject } from '@angular/core';",
      `import { ${mount} } from './chat.js';`,
      '',
      `const options = ${options};`,
      '',
      "@Component({ selector: 'app-support-chat', standalone: true, template: '', styleUrl: './chat.css', encapsulation: ViewEncapsulation.None })",
      'export class SupportChatComponent {',
      '  constructor() {',
      '    const place = inject<ElementRef<HTMLElement>>(ElementRef);',
      '    const destroyed = inject(DestroyRef);',
      `    afterNextRender(() => destroyed.onDestroy(${mount}(place.nativeElement, options)));`,
      '  }',
      '}',
      '',
    );
  }
  return lines('---', "import './chat.css';", '---', '', `<div id="${PLACE}"></div>`, '', '<script>', `  import { ${mount} } from './chat.js';`, '', `  ${mount}(document.querySelector('#${PLACE}')${typed ? '!' : ''}, ${indented(options, 1)});`, '</script>', '');
}

const OWN_FOLDER = '/chat';

/** The files and steps for a chat of your own design. */
export function ownIntegration(request: PageRequest, part: HeadlessPart): Integration {
  const { technology } = request;
  const design = request.design ?? { code: '', react: null, css: '', place: 'part' as const };
  const { mount, component, modules } = part.use;
  const { options } = said(request);
  const typed = isTyped(technology, request.typed);
  const written = wide(options);
  if (technology === 'html') {
    const snippet = lines(`<link rel="stylesheet" href="${OWN_FOLDER}/chat.css" />`, `<div id="${PLACE}"></div>`, scriptTag(request, [], false), '<script type="module">', `  import { ${mount} } from '${OWN_FOLDER}/chat.js';`, '', `  ${mount}(document.querySelector('#${PLACE}'), ${indented(written, 1)});`, '</script>');
    const files: MadeFile[] = [
      { path: 'index.html', code: pageAround(snippet, 'Support chat', design.place === 'page'), about: 'page' },
      { path: 'chat/chat.js', code: withoutModules(design.code), about: 'design' },
      { path: 'chat/chat.css', code: design.css, about: 'style' },
      ...(request.source === 'file' ? [{ path: SCRIPT_PATH, code: '', about: 'script' } satisfies MadeFile] : []),
    ];
    return { files, steps: [{ id: 'hosted', files: files.slice(1).map((file) => file.path) }, { id: 'tag', code: { code: snippet, lang: 'html' } }] };
  }
  const install: Step = { id: 'install', code: { code: installCommand(request), lang: 'bash' } };
  if (!isFramework(technology)) {
    const extension = typed ? 'ts' : 'js';
    const files: MadeFile[] = [
      { path: 'src/chat/chat.js', code: design.code, about: 'design' },
      ...(typed ? [{ path: 'src/chat/chat.d.ts', code: TYPES, about: 'types' } satisfies MadeFile] : []),
      { path: 'src/chat/chat.css', code: design.css, about: 'style' },
      { path: `src/support-chat.${extension}`, code: lines(`import { ${mount} } from './chat/chat.js';`, "import './chat/chat.css';", '', typed ? `const place = document.querySelector<HTMLElement>('#${PLACE}');` : `const place = document.querySelector('#${PLACE}');`, '', `if (place) ${mount}(place, ${written});`, ''), about: 'chat' },
    ];
    return { files, steps: [install, { id: 'files', files: files.map((file) => file.path) }, { id: 'use', code: { code: "import './support-chat';\n", lang: extension, name: `src/main.${extension}` } }, { id: 'place', code: { code: `<div id="${PLACE}"></div>`, lang: 'html' } }] };
  }
  const use = USES[technology](typed);
  const folder = use.file.split('/').slice(0, -1).join('/');
  if (design.react && typed && (technology === 'react' || technology === 'next')) {
    const isNext = technology === 'next';
    const name = isNext ? 'support-chat' : 'SupportChat';
    const files: MadeFile[] = [
      { path: `${folder}/chat.tsx`, code: `${isNext ? "'use client';\n\n" : ''}${design.react}`, about: 'design' },
      { path: `${folder}/chat.css`, code: design.css, about: 'style' },
      { path: `${folder}/${name}.tsx`, code: lines(`import { ${component} } from './chat';`, '', 'export function SupportChat() {', '  return (', `    <${component}`, props(options).map((row) => `      ${indented(row, 3)}`), '    />', '  );', '}', ''), about: 'chat' },
    ];
    return { files, steps: [install, { id: 'files', files: files.map((file) => file.path) }, { id: 'use', code: { code: use.code, lang: 'tsx', name: use.into } }] };
  }
  const files: MadeFile[] = [
    { path: use.file, code: ownWrapper(technology, part, written, typed || technology === 'angular' || technology === 'astro'), about: 'chat' },
    { path: `${folder}/chat.js`, code: design.code, about: 'design' },
    ...(typed || technology === 'angular' || technology === 'astro' ? [{ path: `${folder}/chat.d.ts`, code: TYPES.replace('@wizmoni/sdk/chat', modules.code), about: 'types' } satisfies MadeFile] : []),
    { path: `${folder}/chat.css`, code: design.css, about: 'style' },
  ];
  return { files, steps: [install, { id: 'files', files: files.map((file) => file.path) }, { id: 'use', code: { code: use.code, lang: use.into.split('.').at(-1) ?? '', name: use.into } }] };
}

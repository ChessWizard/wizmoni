#!/usr/bin/env node
/**
 * Records the GIFs of the documentation: one clip per big feature (scripts/tour-clips.mjs),
 * in each language and in the light and dark themes, from the real screens of a running wizmoni. A strip above the screen
 * carries the title of each scene, and a drawn pointer moves and clicks. It drives the
 * Chrome already installed on this machine (no browser download) and encodes the GIFs in
 * plain JavaScript, storing only what changes between two frames.
 *
 *   npm run docs:tour -- --project acme                       # every clip, language and theme
 *   npm run docs:tour -- --project acme --clips security,bots --languages tr --themes dark
 *
 * It films the project named by --project and signs in with WIZMONI_TOUR_EMAIL and
 * WIZMONI_TOUR_PASSWORD. The clips click for real: they acknowledge an incident, start a
 * scan and ask Claude. Film a project with sample data only, never a real one; the names
 * its systems need are in SAMPLE in scripts/tour-clips.mjs. `--icon` also writes
 * docs/assets/icon.png from the favicon, and `--frames <dir>` keeps the first and last
 * frame of every scene as a PNG, to review them.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import gifenc from 'gifenc';
import { chromium } from 'playwright-core';
import pngjs from 'pngjs';
import { run as writeDocsNavigation } from './docs-nav.mjs';
import { SAMPLE, clips } from './tour-clips.mjs';

const { GIFEncoder, applyPalette, quantize } = gifenc;
const { PNG } = pngjs;

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const { values: args } = parseArgs({
  options: {
    url: { type: 'string', default: 'http://localhost:3200' },
    project: { type: 'string' },
    languages: { type: 'string', default: 'en,tr' },
    themes: { type: 'string', default: 'light,dark' },
    out: { type: 'string', default: join(ROOT, 'docs', 'assets') },
    clips: { type: 'string', default: '' },
    chrome: { type: 'string' },
    icon: { type: 'boolean', default: false },
    frames: { type: 'string' },
  },
});

const WIDTH = 1280;
const SCREEN = 720;
const STRIP = 72;
const HEIGHT = SCREEN + STRIP;
const SAME = 3;
const MOVE_STEPS = 7;
const SCROLL_STEPS = 3;

const QUIET_CSS =
  'html{scrollbar-width:none} ::-webkit-scrollbar{display:none} *{caret-color:transparent!important} nextjs-portal{display:none}';

const quietPage = (css) => {
  const style = document.createElement('style');
  style.textContent = css;
  const add = () => (document.head ? document.head.append(style) : setTimeout(add, 5));
  add();
};

const drawPointer = ({ x, y, pressed }) => {
  const layer = 'position:fixed;left:0;top:0;pointer-events:none;';
  let pointer = document.getElementById('tour-pointer');
  let ring = document.getElementById('tour-ring');
  if (!pointer) {
    ring = document.createElement('div');
    ring.id = 'tour-ring';
    ring.style.cssText = `${layer}z-index:2147483646;width:36px;height:36px;border-radius:50%;border:2px solid #4cc9f0;background:rgba(76,201,240,.22)`;
    pointer = document.createElement('div');
    pointer.id = 'tour-pointer';
    pointer.style.cssText = `${layer}z-index:2147483647;width:28px;height:28px;filter:drop-shadow(0 2px 4px rgba(0,0,0,.5))`;
    pointer.innerHTML =
      '<svg width="28" height="28" viewBox="0 0 24 24"><path d="M4 2.5 20 11.4l-7 1.7-3.6 6.4z" fill="#fff" stroke="#0b1020" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    document.documentElement.append(ring, pointer);
  }
  pointer.style.transform = `translate(${x - 4}px,${y - 3}px)`;
  ring.style.transform = `translate(${x - 18}px,${y - 18}px)`;
  ring.style.display = pressed ? 'block' : 'none';
};

const scrollPage = (by) => {
  const main = document.querySelector('main');
  const inner = main && main.scrollHeight > main.clientHeight + 4 && getComputedStyle(main).overflowY !== 'visible';
  (inner ? main : document.scrollingElement).scrollBy(0, by);
};

const STRIP_COLOURS = {
  dark: { back: '#111a30', line: '#26324f', title: '#f5f7fb', text: '#b4bfd8', dot: '#33405e' },
  light: { back: '#f3f6fd', line: '#d5deee', title: '#0f1a33', text: '#4a5876', dot: '#c0cbe0' },
};

const MARK =
  '<svg viewBox="0 0 48 48" width="34" height="34"><defs><linearGradient id="tour-mark" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4cc9f0"/><stop offset="1" stop-color="#8b7bff"/></linearGradient></defs><ellipse cx="24" cy="24" rx="21" ry="12" fill="none" stroke="url(#tour-mark)" stroke-width="3"/><ellipse cx="24" cy="24" rx="12" ry="21" fill="none" stroke="url(#tour-mark)" stroke-width="2" opacity=".55"/><circle cx="24" cy="24" r="6" fill="url(#tour-mark)"/></svg>';

const escaped = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');

function stripHtml(index, total, [title, text], colours) {
  const dot = (at) => (at === index ? 'width:26px;background:linear-gradient(90deg,#4cc9f0,#8b7bff)' : `width:8px;background:${colours.dot}`);
  const dots = Array.from({ length: total }, (_, at) => `<i style="height:8px;border-radius:8px;${dot(at)}"></i>`).join('');
  return [
    `<div style="position:fixed;inset:0;height:${STRIP}px;box-sizing:border-box;padding:0 24px;display:flex;align-items:center;gap:16px;background:${colours.back};border-bottom:1px solid ${colours.line};color:${colours.title}">`,
    MARK,
    `<div style="flex:1;min-width:0"><div style="font-weight:700;font-size:22px;line-height:1.25;letter-spacing:-.01em">${escaped(title)}</div>`,
    `<div style="font-size:15.5px;line-height:1.35;color:${colours.text};white-space:nowrap">${escaped(text)}</div></div>`,
    `<div style="display:flex;gap:6px">${dots}</div></div>`,
  ].join('');
}

const eased = (part) => (part < 0.5 ? 2 * part * part : 1 - (-2 * part + 2) ** 2 / 2);

function director(page, { lang, base, snap }) {
  const at = { x: 900, y: 420 };
  const point = (pressed = false) => page.evaluate(drawPointer, { ...at, pressed }).catch(() => {});
  const find = (target) => (typeof target === 'string' ? page.locator(target) : target).filter({ visible: true }).first();
  const tools = {
    page,
    lang,
    hold: snap,
    say: (en, tr) => (lang === 'tr' ? tr : en),
    wait: (ms) => page.waitForTimeout(ms),
    goto: async (path, settle = 2200) => {
      await page.goto(`${base}${path}`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(settle);
      await point();
    },
    move: async (target) => {
      const item = find(target);
      await item.waitFor({ timeout: 8000 });
      await item.scrollIntoViewIfNeeded();
      const box = await item.boundingBox();
      const from = { ...at };
      const to = { x: box.x + Math.min(box.width / 2, 160), y: box.y + box.height / 2 };
      for (let step = 1; step < MOVE_STEPS; step += 1) {
        const part = eased(step / MOVE_STEPS);
        at.x = from.x + (to.x - from.x) * part;
        at.y = from.y + (to.y - from.y) * part;
        await point();
        await snap(45);
      }
      Object.assign(at, to);
      await point();
      await page.mouse.move(at.x, at.y);
      await page.waitForTimeout(120);
      await snap(260);
    },
    click: async (target, settle = 900, { hold = 500 } = {}) => {
      await tools.move(target);
      await point(true);
      await snap(130);
      await point();
      await page.mouse.click(at.x, at.y);
      await page.waitForTimeout(settle);
      await point();
      await snap(hold);
    },
    type: async (target, text, size = 5) => {
      const item = find(target);
      await item.focus();
      for (let from = 0; from < text.length; from += size) {
        await item.pressSequentially(text.slice(from, from + size), { delay: 0 });
        await snap(80);
      }
      await snap(500);
    },
    scroll: async (distance) => {
      for (let step = 1; step <= SCROLL_STEPS; step += 1) {
        await page.evaluate(scrollPage, distance / SCROLL_STEPS);
        await page.waitForTimeout(40);
        await snap(step === SCROLL_STEPS ? 400 : 90);
      }
    },
    jump: async (distance) => {
      await page.evaluate(scrollPage, distance);
      await page.waitForTimeout(300);
    },
    live: async (ms, every = 400) => {
      const until = Date.now() + ms;
      while (Date.now() < until) {
        const started = Date.now();
        await snap(every);
        await page.waitForTimeout(Math.max(0, every - (Date.now() - started)));
      }
    },
  };
  return tools;
}

async function film(context, { clip, lang, base, theme }) {
  const name = `${clip.name}-${lang}${theme === 'dark' ? '-dark' : ''}`;
  await context.addCookies([
    { name: 'wizmoni_locale', value: lang, url: base },
    { name: 'wizmoni_theme', value: theme, url: base },
  ]);
  const page = await context.newPage();
  const strip = await context.newPage();
  await strip.setViewportSize({ width: WIDTH, height: STRIP });
  await strip.goto(`${base}/login`, { waitUntil: 'networkidle' });
  const shots = [];
  let bar = null;
  let scene = 0;
  const snap = async (delay) => {
    shots.push({ png: await page.screenshot({ type: 'png' }), bar, delay, scene });
  };
  const tools = director(page, { lang, base, snap });
  for (const [index, item] of clip.scenes.entries()) {
    scene = index;
    const first = shots.length;
    if (item.path) await tools.goto(item.path, item.settle);
    if (item.before) await item.before(tools);
    await strip.evaluate((html) => {
      document.body.innerHTML = html;
    }, stripHtml(index, clip.scenes.length, item[lang], STRIP_COLOURS[theme]));
    bar = await strip.screenshot({ type: 'png' });
    await snap(item.first);
    if (item.run) await item.run(tools);
    if (item.last) await snap(item.last);
    if (args.frames) {
      const kept = [['first', shots[first]], ['last', shots.at(-1)]];
      for (const [edge, shot] of kept) await writeFile(join(args.frames, `${name}-${index + 1}-${edge}.png`), pngOf(compose(shot)));
    }
  }
  await page.close();
  await strip.close();
  const bytes = encode(shots);
  await writeFile(join(args.out, `${name}.gif`), bytes);
  const seconds = shots.reduce((sum, shot) => sum + shot.delay, 0) / 1000;
  console.log(`tour: ${name}, ${seconds.toFixed(1)} s, ${(bytes.length / 1e6).toFixed(2)} MB`);
}

function compose(shot) {
  const app = PNG.sync.read(shot.png);
  const bar = PNG.sync.read(shot.bar);
  return Buffer.concat([bar.data, app.data]);
}

function pngOf(data) {
  const png = new PNG({ width: WIDTH, height: HEIGHT });
  data.copy(png.data);
  return PNG.sync.write(png);
}

function paletteOf(shots) {
  const picks = shots.length <= 4 ? shots : [0, 0.35, 0.7, 1].map((part) => shots[Math.round(part * (shots.length - 1))]);
  return quantize(Buffer.concat(picks.map(compose)), 255, { format: 'rgb565' });
}

function encode(shots) {
  const gif = GIFEncoder();
  let shown = null;
  for (const scene of new Set(shots.map((shot) => shot.scene))) {
    const list = shots.filter((shot) => shot.scene === scene);
    const palette = paletteOf(list);
    const clear = palette.length;
    const table = [...palette, [0, 0, 0]];
    let held = null;
    const flush = () => held && gif.writeFrame(held.index, WIDTH, HEIGHT, { palette: table, delay: held.delay, transparent: !held.full, transparentIndex: clear, dispose: 1 });
    for (const [position, shot] of list.entries()) {
      const data = compose(shot);
      const index = applyPalette(data, palette, 'rgb565');
      const full = position === 0;
      let changed = 0;
      for (let pixel = 0, at = 0; pixel < index.length; pixel += 1, at += 4) {
        if (!full && Math.abs(data[at] - shown[at]) + Math.abs(data[at + 1] - shown[at + 1]) + Math.abs(data[at + 2] - shown[at + 2]) <= SAME) {
          index[pixel] = clear;
          for (let channel = 0; channel < 3; channel += 1) data[at + channel] = shown[at + channel];
        } else changed += 1;
      }
      if (held && !changed) held.delay += shot.delay;
      else {
        flush();
        held = { index, full, delay: shot.delay };
      }
      shown = data;
    }
    flush();
  }
  gif.finish();
  return Buffer.from(gif.bytes());
}

async function signIn(page, base) {
  const email = process.env.WIZMONI_TOUR_EMAIL;
  const password = process.env.WIZMONI_TOUR_PASSWORD;
  if (!email || !password) throw new Error('set WIZMONI_TOUR_EMAIL and WIZMONI_TOUR_PASSWORD for the account the tour signs in with');
  /* Filled only once the form is hydrated: a controlled input typed into earlier is reset by React. */
  await page.goto(`${base}/login`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
  await page.fill('input[type="email"]', email);
  await page.fill('input[type="password"]', password);
  await Promise.all([page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30_000 }), page.click('button[type="submit"]')]);
}

async function idsOf(page, base, language) {
  const linked = async (path, prefix, name) => {
    await page.goto(`${base}${path}`, { waitUntil: 'domcontentloaded' });
    const link = page.locator(`a[href^="${prefix}"]`, { hasText: name }).first();
    await link.waitFor({ timeout: 20_000 });
    return new URL((await link.getAttribute('href')) ?? '', base).pathname.slice(prefix.length).split('/')[0];
  };
  const project = `/p/${args.project}`;
  const id = {};
  for (const role of ['hub', 'store', 'proxy', 'identity', 'webapp']) id[role] = await linked(`${project}/resources`, `${project}/resources/`, SAMPLE[role]);
  id.dashboard = await linked(`${project}/dashboards`, `${project}/dashboards/`, SAMPLE.dashboard[language]);
  id.blank = await linked(`${project}/dashboards`, `${project}/dashboards/`, SAMPLE.blankDashboard[language]);
  id.bot = await linked('/bots', '/bots/', SAMPLE.customerBot[language]);
  id.ops = await linked('/bots', '/bots/', SAMPLE.teamBot[language]);
  id.product = await linked('/products', '/products/', SAMPLE.product[language]);
  id.incident = await linked(`${project}/incidents`, `${project}/incidents/`, '#');
  id.flow = await linked(`/bots/${id.bot}?tab=flows`, `/bots/${id.bot}/flows/`, '');
  const query = async (path, key) => {
    await page.goto(`${base}${path}`, { waitUntil: 'domcontentloaded' });
    const link = page.locator(`a[href*="${key}="]`).first();
    return (await link.count()) ? new URL((await link.getAttribute('href')) ?? '', base).searchParams.get(key) : '';
  };
  id.deploy = await query(`${project}/delivery?tab=flows`, 'flow');
  id.chat = await query(`${project}/assistant`, 's');
  return id;
}

async function recordLanguage(browser, language) {
  const base = args.url.replace(/\/$/, '');
  const context = await browser.newContext({ viewport: { width: WIDTH, height: SCREEN }, deviceScaleFactor: 1, locale: language === 'tr' ? 'tr-TR' : 'en-GB' });
  await context.addCookies([{ name: 'wizmoni_locale', value: language, url: base }]);
  await context.addInitScript(quietPage, QUIET_CSS);
  const page = await context.newPage();
  await signIn(page, base);
  const id = await idsOf(page, base, language);
  await page.close();
  const wanted = args.clips.split(',').map((name) => name.trim()).filter(Boolean);
  const themes = args.themes.split(',').map((name) => name.trim()).filter((name) => name in STRIP_COLOURS);
  for (const clip of clips(`/p/${args.project}`, id)) {
    if (wanted.length && !wanted.includes(clip.name)) continue;
    for (const theme of themes) await film(context, { clip, lang: language, base, theme });
  }
  await context.close();
}

async function writeIcon(browser) {
  const svg = await readFile(join(ROOT, 'public', 'favicon.svg'), 'utf8');
  const page = await browser.newPage({ viewport: { width: 256, height: 256 }, deviceScaleFactor: 1 });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', '<svg width="256" height="256" ')}</body></html>`);
  const file = join(args.out, 'icon.png');
  await writeFile(file, await page.screenshot({ type: 'png', omitBackground: true }));
  await page.close();
  return file;
}

async function main() {
  if (!args.project) throw new Error('say which project to film: --project <slug>, one with sample data only');
  await mkdir(args.out, { recursive: true });
  if (args.frames) await mkdir(args.frames, { recursive: true });
  const browser = await chromium.launch(args.chrome ? { executablePath: args.chrome } : { channel: 'chrome' });
  try {
    if (args.icon) console.log(`icon: ${await writeIcon(browser)}`);
    for (const language of args.languages.split(',').map((item) => item.trim()).filter(Boolean)) {
      await recordLanguage(browser, language);
    }
    writeDocsNavigation();
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(`docs:tour: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});

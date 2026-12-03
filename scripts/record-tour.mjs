#!/usr/bin/env node
/**
 * Records the documentation's tour of the console: one GIF per language, each scene a
 * real screen of a running wizmoni with its title and one line written into the frame, in
 * the light theme with one scene in the dark one. It drives the Chrome already installed on
 * this machine (no browser download) and encodes the GIF in plain JavaScript.
 *
 *   npm run docs:tour -- --project demo        # docs/assets/wizmoni-en.gif and -tr.gif
 *   npm run docs:tour -- --project demo --languages tr --url http://localhost:3200
 *
 * It films the project named by --project and signs in with WIZMONI_TOUR_EMAIL and
 * WIZMONI_TOUR_PASSWORD. Film a project that runs on demo traffic only (npm run demo:nats,
 * npm run demo:redis), never a real one, and let it run for a quarter of an hour first, so
 * the charts have history. `--icon` also writes docs/assets/icon.png from the favicon, and
 * `--frames <dir>` keeps the first frame of every scene as a PNG, to review them.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import gifenc from 'gifenc';
import { chromium } from 'playwright-core';
import pngjs from 'pngjs';
import { run as writeDocsNavigation } from './docs-nav.mjs';

const { GIFEncoder, applyPalette, quantize } = gifenc;
const { PNG } = pngjs;

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const { values: args } = parseArgs({
  options: {
    url: { type: 'string', default: 'http://localhost:3200' },
    project: { type: 'string' },
    languages: { type: 'string', default: 'en,tr' },
    out: { type: 'string', default: join(ROOT, 'docs', 'assets') },
    width: { type: 'string', default: '1440' },
    height: { type: 'string', default: '900' },
    scale: { type: 'string', default: '0.8333' },
    chrome: { type: 'string' },
    icon: { type: 'boolean', default: false },
    frames: { type: 'string' },
  },
});

/** The screens are filmed at a desktop size, where every layout is the one people see, and the GIF is drawn smaller. */
const WIDTH = Number(args.width);
const HEIGHT = Number(args.height);
const SCALE = Math.min(1, Math.max(0.25, Number(args.scale)));

/** Area-averaged downscale of RGBA pixels, enough for text to stay readable in the GIF. */
function shrink(data, width, height, scale) {
  if (scale >= 1) return { data, width, height };
  const outWidth = Math.round(width * scale);
  const outHeight = Math.round(height * scale);
  const out = new Uint8Array(outWidth * outHeight * 4);
  const step = 1 / scale;
  for (let y = 0; y < outHeight; y += 1) {
    const top = y * step;
    const bottom = Math.min(height, top + step);
    for (let x = 0; x < outWidth; x += 1) {
      const left = x * step;
      const right = Math.min(width, left + step);
      const sum = [0, 0, 0, 0];
      let weight = 0;
      for (let sy = Math.floor(top); sy < Math.ceil(bottom); sy += 1) {
        const wy = Math.min(sy + 1, bottom) - Math.max(sy, top);
        for (let sx = Math.floor(left); sx < Math.ceil(right); sx += 1) {
          const w = wy * (Math.min(sx + 1, right) - Math.max(sx, left));
          const at = (sy * width + sx) * 4;
          sum[0] += data[at] * w;
          sum[1] += data[at + 1] * w;
          sum[2] += data[at + 2] * w;
          sum[3] += data[at + 3] * w;
          weight += w;
        }
      }
      const to = (y * outWidth + x) * 4;
      for (let channel = 0; channel < 4; channel += 1) out[to + channel] = Math.round(sum[channel] / weight);
    }
  }
  return { data: out, width: outWidth, height: outHeight };
}

/** wizmoni's own mark and name in the side bar, whatever branding this installation was given, so the tour shows the product as it ships. */
async function defaultBrand(page) {
  await page.evaluate(() => {
    const lockup = document.querySelector('.rail .brand .brand-lockup');
    if (!lockup) return;
    lockup.innerHTML =
      '<svg viewBox="0 0 48 48" class="brand-mark" aria-hidden="true"><defs><linearGradient id="tour-mark" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4cc9f0"/><stop offset="1" stop-color="#8b7bff"/></linearGradient></defs><ellipse cx="24" cy="24" rx="21" ry="12" fill="none" stroke="url(#tour-mark)" stroke-width="3"/><ellipse cx="24" cy="24" rx="12" ry="21" fill="none" stroke="url(#tour-mark)" stroke-width="2" opacity=".55"/><circle cx="24" cy="24" r="6" fill="url(#tour-mark)"/></svg><span class="brand-name">wiz<span>moni</span></span>';
  });
}

/** Each scene: where it is, what it shows (by language), how many frames and how far apart. */
const SCENES = [
  {
    path: (p) => `/p/${p}`,
    en: ['See the whole system at a glance', 'Incoming, processed and waiting work across every kind of resource, the live map and what needs attention.'],
    tr: ['Tüm sistem tek bakışta', 'Her kaynak türü için gelen, işlenen ve bekleyen iş; canlı harita ve dikkat isteyenler.'],
  },
  {
    path: (p) => `/p/${p}/topology`,
    en: ['Every relation, live', 'Producers, queues, consumers and dependencies, with the flow along each line.'],
    tr: ['Her ilişki, canlı', "Üreticiler, kuyruklar, consumer'lar ve bağımlılıklar; her çizgide akan iş."],
  },
  {
    resource: 'nats-local',
    en: ['Inside each resource', 'Streams, consumers, rates and history, read live from the source.'],
    tr: ['Her kaynağın içi', "Stream'ler, consumer'lar, hızlar ve geçmiş; doğrudan kaynağından canlı okunur."],
  },
  {
    resource: 'fulfiller',
    en: ['Workers sized from measurements', 'Arrival, processing, backlog and the instances each consumer needs.'],
    tr: ["Ölçüme göre boyutlanan worker'lar", "Gelen, işlenen, backlog ve her consumer'ın ihtiyaç duyduğu instance."],
  },
  {
    resource: 'cache',
    en: ['Any technology, one language', 'Redis memory, hit ratio and latency beside NATS and the services around it.'],
    tr: ['Her teknoloji, tek dil', 'Redis belleği, isabet oranı ve gecikmesi; NATS ve servislerin yanında.'],
  },
  {
    path: (p) => `/p/${p}/insights`,
    en: ['Findings with evidence and a fix', 'Rules run after every collection; each finding says what it saw and what to do.'],
    tr: ['Kanıtı ve çözümüyle bulgular', 'Kurallar her toplamadan sonra çalışır; her bulgu ne gördüğünü ve ne yapılacağını söyler.'],
  },
  {
    path: (p) => `/p/${p}/insights?tab=system`,
    en: ['How the parts behave together', 'Flow balance, end-to-end paths, blast radius and single points of failure.'],
    tr: ['Parçalar birlikte nasıl davranıyor', 'Akış dengesi, uçtan uca yollar, etki alanı ve tek hata noktaları.'],
  },
  {
    path: (p) => `/p/${p}/insights?tab=capacity`,
    en: ['What breaks first under more load', 'Scenarios from measured rates: the instances, storage and memory each part would need.'],
    tr: ['Daha fazla yükte ilk ne kırılır', 'Ölçülmüş hızlardan senaryolar: her parçanın ihtiyaç duyacağı instance, depolama ve bellek.'],
  },
  {
    path: (p) => `/p/${p}/assistant?new=1`,
    en: ['Ask Claude about your system', 'Every question carries the live state and the collected history; answers come as actions.'],
    tr: ["Sistemini Claude'a sor", 'Her soru canlı durumu ve toplanan geçmişi taşır; yanıtlar aksiyon olarak gelir.'],
  },
  {
    path: (p) => `/p/${p}`,
    theme: 'dark',
    en: ['Light or dark, English or Turkish', 'Your name and logo on it, on your own servers. No telemetry.'],
    tr: ['Açık ya da koyu, Türkçe ya da İngilizce', 'Kendi adın ve logonla, kendi sunucularında. Telemetri yok.'],
  },
];

const FRAMES_PER_SCENE = 4;
const FRAME_MS = 900;
const SETTLE_MS = 2500;

function caption(language, index, total, [title, text]) {
  return { language, step: `${index + 1}/${total}`, title, text };
}

async function overlay(page, content) {
  await page.evaluate((value) => {
    document.getElementById('tour-caption')?.remove();
    const box = document.createElement('div');
    box.id = 'tour-caption';
    box.setAttribute('style', 'position:fixed;left:50%;bottom:26px;transform:translateX(-50%);z-index:2147483647;max-width:min(920px,86vw);padding:14px 22px 15px;border-radius:16px;background:rgba(12,18,32,.93);color:#f5f7fb;box-shadow:0 18px 50px rgba(8,12,24,.35);border:1px solid rgba(255,255,255,.14);font-family:Inter,ui-sans-serif,system-ui,-apple-system,Segoe UI,sans-serif;display:flex;gap:16px;align-items:flex-start;');
    const step = document.createElement('div');
    step.textContent = value.step;
    step.setAttribute('style', 'flex:none;margin-top:2px;padding:3px 9px;border-radius:999px;background:linear-gradient(90deg,#4cc9f0,#8b7bff);color:#0b1020;font:700 12px/1.4 ui-monospace,Menlo,monospace;');
    const words = document.createElement('div');
    const title = document.createElement('div');
    title.textContent = value.title;
    title.setAttribute('style', 'font-weight:700;font-size:19px;line-height:1.3;');
    const text = document.createElement('div');
    text.textContent = value.text;
    text.setAttribute('style', 'margin-top:3px;font-size:14.5px;line-height:1.45;color:#c7cede;');
    words.append(title, text);
    box.append(step, words);
    document.body.append(box);
    document.documentElement.style.scrollbarWidth = 'none';
  }, content);
}

function frameOf(png) {
  const decoded = PNG.sync.read(png);
  const image = shrink(decoded.data, decoded.width, decoded.height, SCALE);
  const palette = quantize(image.data, 256, { format: 'rgb565' });
  return { index: applyPalette(image.data, palette, 'rgb565'), palette, width: image.width, height: image.height };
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

async function resourcePath(page, base, project, name) {
  await page.goto(`${base}/p/${project}/resources`, { waitUntil: 'domcontentloaded' });
  const link = page.locator(`a[href*="/p/${project}/resources/"]`, { hasText: name }).first();
  await link.waitFor({ timeout: 20_000 });
  return new URL((await link.getAttribute('href')) ?? '', base).pathname;
}

async function recordLanguage(browser, language) {
  const base = args.url.replace(/\/$/, '');
  const { hostname } = new URL(base);
  const context = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1, locale: language === 'tr' ? 'tr-TR' : 'en-GB' });
  const setPreferences = (theme) =>
    context.addCookies([
      { name: 'wizmoni_locale', value: language, domain: hostname, path: '/' },
      { name: 'wizmoni_theme', value: theme, domain: hostname, path: '/' },
    ]);
  await setPreferences('light');
  const page = await context.newPage();
  await signIn(page, base);
  const gif = GIFEncoder();
  for (const [index, scene] of SCENES.entries()) {
    await setPreferences(scene.theme ?? 'light');
    const path = scene.resource ? await resourcePath(page, base, args.project, scene.resource) : scene.path(args.project);
    await page.goto(`${base}${path}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(SETTLE_MS);
    await defaultBrand(page);
    await overlay(page, caption(language, index, SCENES.length, scene[language]));
    for (let frame = 0; frame < FRAMES_PER_SCENE; frame += 1) {
      const shot = await page.screenshot({ type: 'png' });
      if (args.frames && frame === 0) await writeFile(join(args.frames, `${language}-${String(index + 1).padStart(2, '0')}.png`), shot);
      const encoded = frameOf(shot);
      const last = frame === FRAMES_PER_SCENE - 1;
      gif.writeFrame(encoded.index, encoded.width, encoded.height, { palette: encoded.palette, delay: last ? FRAME_MS * 2 : FRAME_MS });
      if (!last) await page.waitForTimeout(FRAME_MS);
    }
    console.log(`tour ${language}: ${index + 1}/${SCENES.length} ${scene[language][0]}`);
  }
  gif.finish();
  await context.close();
  const file = join(args.out, `wizmoni-${language}.gif`);
  await writeFile(file, gif.bytes());
  return file;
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
  if (!args.project) throw new Error('say which project to film: --project <slug>, one that runs on demo traffic only');
  await mkdir(args.out, { recursive: true });
  if (args.frames) await mkdir(args.frames, { recursive: true });
  const browser = await chromium.launch(args.chrome ? { executablePath: args.chrome } : { channel: 'chrome' });
  try {
    if (args.icon) console.log(`icon: ${await writeIcon(browser)}`);
    for (const language of args.languages.split(',').map((item) => item.trim()).filter(Boolean)) {
      const file = await recordLanguage(browser, language);
      console.log(`tour ${language}: ${file}`);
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

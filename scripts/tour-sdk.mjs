import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { button, m } from './tour-clips.mjs';

const shipped = (file) => readFileSync(new URL(`../public/wizmoni-sdk/${file}`, import.meta.url));
const manifest = JSON.parse(shipped('manifest.json').toString('utf8'));
const chat = manifest.products[0].parts.find((part) => part.id === 'chat');
const said = (t, words) => words[t.lang] ?? words.en;
const optionOf = (name) => chat.options.find((item) => item.name === name);
const field = (name) => `.sdk-field:has(label[title="${name}"])`;
const ABOVE = 12;

export async function showPublished(context) {
  const { version } = manifest;
  const files = Object.fromEntries([manifest.script, manifest.lab, 'dist/manifest.json'].map((path) => [path, shipped(path.split('/').at(-1))]));
  const headers = { 'access-control-allow-origin': '*' };
  await context.route(/^https:\/\/(data|cdn)\.jsdelivr\.(com|net)\//, (route) => {
    const { host, pathname, search } = new URL(route.request().url());
    const wanted = pathname.split(`@${version}/`)[1];
    if (host.startsWith('cdn.')) return files[wanted] ? route.fulfill({ headers, body: files[wanted], contentType: wanted.endsWith('.js') ? 'text/javascript' : 'application/json' }) : route.fulfill({ status: 404, headers });
    if (!search) return route.fulfill({ headers, json: { tags: { latest: version }, versions: [{ version }] } });
    return route.fulfill({ headers, json: { files: Object.entries(files).map(([name, body]) => ({ name: `/${name}`, size: body.length, hash: createHash('sha256').update(body).digest('base64') })) } });
  });
}

async function spotInPreview(page, selector, index) {
  const inner = page.frames().find((frame) => frame !== page.mainFrame() && frame.parentFrame());
  const at = await inner.evaluate(
    ([wanted, nth]) => {
      const all = (root) => [...root.querySelectorAll(wanted), ...[...root.querySelectorAll('*')].flatMap((item) => (item.shadowRoot ? all(item.shadowRoot) : []))];
      const box = all(document).at(nth)?.getBoundingClientRect();
      return box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : null;
    },
    [selector, index],
  );
  if (!at) throw new Error(`nothing in the preview matches ${selector}`);
  return page.evaluate(({ x, y }) => {
    const frame = document.querySelector('.sdk-device iframe');
    const box = frame.getBoundingClientRect();
    return { x: box.x + (x * box.width) / frame.offsetWidth, y: box.y + (y * box.height) / frame.offsetHeight };
  }, at);
}

const inPreview = (selector, index = -1) => ({ spot: (page) => spotInPreview(page, selector, index) });
const piece = (name, index) => inPreview(`[part~="${name}"]`, index);

const level = (t) =>
  t.page.evaluate((above) => {
    const bar = document.querySelector('.sdk-bar');
    const panes = document.querySelector('.sdk-panes');
    scrollTo({ top: scrollY + panes.getBoundingClientRect().top - Number.parseFloat(getComputedStyle(bar).top) - bar.offsetHeight - above, behavior: 'instant' });
  }, ABOVE);

async function openStudio(t) {
  await t.page.locator('.sdk-device iframe').waitFor({ timeout: 30_000 });
  await t.page.locator('.sdk-stage-over').waitFor({ state: 'detached', timeout: 30_000 }).catch(() => {});
  await t.wait(1200);
  if (t.theme === 'dark') await t.page.locator(`[aria-label="${m(t, 'sdk.stage.dark')}"]`).click({ timeout: 2000 }).catch(() => {});
  await level(t);
  await t.wait(900);
}

async function openGroup(t, id) {
  const name = said(t, chat.groups.find((group) => group.id === id).name);
  await t.page.evaluate((wanted) => {
    const groups = [...document.querySelectorAll('.sdk-side .sdk-editor > .sdk-group')];
    for (const group of groups) group.open = group.querySelector('summary').textContent.includes(wanted);
    document.querySelector('.sdk-side').scrollTop = 0;
  }, name);
  await t.wait(500);
}

const showField = async (t, name) => {
  await t.page.locator(field(name)).evaluate((item) => {
    const side = item.closest('.sdk-side');
    side.scrollTop += item.getBoundingClientRect().top - side.getBoundingClientRect().top - 48;
  });
  await t.wait(200);
};

async function choose(t, name, value, { settle = 900, hold = 900 } = {}) {
  const text = said(t, optionOf(name).choices.find((choice) => choice.value === value).label);
  const tab = t.page.locator(`${field(name)} [role=tab]`, { hasText: text });
  if (await tab.count()) return t.click(tab, settle, { hold });
  await t.click(`${field(name)} .select`, 250, { hold: 300 });
  return t.click(t.page.locator('[role=option]', { hasText: text }), settle, { hold });
}

async function whatIf(t, key, ms) {
  await t.click(t.page.locator('.sdk-stage-bar button[aria-haspopup=menu]').first(), 250, { hold: 400 });
  await t.click(t.page.locator('.sdk-acts .menu-item', { hasText: m(t, key) }), 150, { hold: 250 });
  await t.live(ms, 250);
}

const quietly = (t, key) => t.page.locator('.sdk-scenes button', { hasText: m(t, key) }).click();

export const sdkClips = ({ shop, bot }) => {
  const studio = (id = 'chat', of = bot) => `/sdk/bots/${id}${of ? `?bot=${of}` : ''}`;
  const wish = (t) => t.say('Draw a lamp that blinks as our logo. The button waits in the middle of the right side, and visitors can drag it.', 'Göz kırpan bir lamba çiz, logomuz olsun. Düğme sağ kenarın ortasında dursun, ziyaretçi onu sürükleyebilsin.');
  return [
    {
      name: 'sdk',
      rail: 'closed',
      scenes: [
        {
          path: `/sdk${bot ? `?bot=${bot}` : ''}`,
          en: ['wizmoni inside your own product', 'Each feature is a section of its own. Say what you want, and Claude opens the right one.'],
          tr: ['wizmoni kendi ürününün içinde', 'Her özelliğin kendi bölümü var. Ne istediğini söyle, Claude doğru olanı açsın.'],
          before: (t) => t.jump(206),
          first: 1400,
          run: async (t) => {
            await t.click('form textarea', 100, { hold: 100 });
            await t.type('form textarea', wish(t), 7);
            await t.click(button(m(t, 'sdk.home.start')), 200, { hold: 300 });
            await t.live(1200, 300);
          },
        },
        {
          en: ['What you see is what your site will show', 'Theme, logo, texts and place: change anything, and try it like a visitor.'],
          tr: ['Gördüğün, sitende görünecek olandır', 'Tema, logo, yazı ve yer: her şeyi değiştir, ziyaretçi gibi dene.'],
          before: async (t) => {
            await openStudio(t);
            await t.page.locator('.sdk-turn').first().waitFor({ timeout: 30_000 });
            await level(t);
            await t.wait(1200);
          },
          first: 2200,
          run: async (t) => {
            await t.drag(piece('launcher'), { x: -420, y: 60 }, 1300);
            await t.click(piece('launcher'), 700, { hold: 900 });
            await t.click(piece('starter', 1), 200, { hold: 200 });
            await t.live(3200, 250);
          },
          last: 1400,
        },
        {
          en: ['Take finished code for what you build with', 'For pages, apps and servers, with your address and your keys in it.'],
          tr: ['Kullandığın teknolojiye hazır kodu al', 'Sayfa, uygulama ve sunucu için; içinde kendi adresin ve anahtarların.'],
          first: 500,
          run: async (t) => {
            await t.click(button(m(t, 'sdk.take')), 900, { hold: 1300 });
            for (const technology of ['Vue.js', 'WordPress', 'Next.js']) await t.click(`.sdk-techs button.sdk-tech:has-text("${technology}")`, 500, { hold: 900 });
          },
          last: 900,
        },
        {
          tab: 'shop',
          path: shop,
          en: ['And it runs', 'A real shop with the SDK in it. The answer comes from your bot in wizmoni.'],
          tr: ['Ve çalışıyor', 'İçinde SDK olan gerçek bir mağaza. Cevap wizmoni’deki botundan gelir.'],
          before: (t) => freshShop(t, shop),
          first: 1500,
          run: async (t) => {
            await t.click('[data-wizmoni-ask] >> nth=1', 300, { hold: 300 });
            await t.live(4200, 250);
          },
          last: 2200,
        },
      ],
    },
    {
      name: 'sdk-look',
      rail: 'closed',
      scenes: [
        {
          path: studio('chat', ''),
          en: ['Shape the chat beside a sample page', 'Themes, colors, texts and behaviour: every change shows at once.'],
          tr: ['Sohbeti örnek bir sayfanın yanında biçimlendir', 'Tema, renk, yazı ve davranış: her değişiklik anında görünür.'],
          before: async (t) => {
            await openStudio(t);
            await openGroup(t, 'look');
            await quietly(t, 'sdk.scene.talk');
            await t.wait(3000);
            await level(t);
          },
          first: 1800,
          run: async (t) => {
            for (const preset of ['candy', 'midnight', 'forest']) await t.click(`.sdk-preset:has-text("${said(t, chat.theme.presets.find((item) => item.value === preset).label)}")`, 700, { hold: 1000 });
          },
          last: 700,
        },
        {
          en: ['On every device and in every language', 'Computer, tablet or phone, light or dark, also from right to left.'],
          tr: ['Her cihazda ve her dilde', 'Bilgisayar, tablet ya da telefon, açık ya da koyu; sağdan sola yazılan dillerde de.'],
          first: 700,
          run: async (t) => {
            await t.click(`.sdk-stage-tools [title="${m(t, 'sdk.device.phone')}"]`, 1600, { hold: 1500 });
            await t.click('.sdk-stage-tools .select >> nth=0', 250, { hold: 400 });
            await t.click('[role=option]:has-text("العربية")', 1600, { hold: 600 });
            await t.click(piece('launcher'), 900, { hold: 1900 });
          },
          last: 600,
        },
        {
          en: ['What if the connection drops?', 'Play what is hard to cause on a real site: a lost line, a refusal, your team that answers.'],
          tr: ['Ya bağlantı koparsa?', 'Gerçek sitede zor yaşanacak anları dene: kopan bağlantı, reddedilen mesaj, cevap yazan ekip.'],
          before: async (t) => {
            await t.page.locator(`.sdk-stage-tools [title="${m(t, 'sdk.device.desktop')}"]`).click();
            await t.page.locator('.sdk-stage-tools .select').first().click();
            await t.page.locator('[role=option]', { hasText: t.say('English', 'Türkçe') }).first().click();
            await t.wait(1800);
            await quietly(t, 'sdk.scene.talk');
            await t.wait(3200);
            await level(t);
          },
          first: 900,
          run: async (t) => {
            await whatIf(t, 'sdk.act.away', 300);
            await t.click(piece('input'), 100, { hold: 100 });
            await t.keys(t.say('How do I return something?', 'İade nasıl yapılır?'));
            await t.click(piece('send'), 200, { hold: 200 });
            await t.live(2600, 250);
            await whatIf(t, 'sdk.act.back', 4200);
          },
          last: 1500,
        },
      ],
    },
    {
      name: 'sdk-place',
      rail: 'closed',
      scenes: [
        {
          path: studio(),
          en: ['Put the button anywhere on the page', 'Not only in a corner: drag the dot, or type the numbers.'],
          tr: ['Düğmeyi sayfanın istediğin yerine koy', 'Yalnızca köşeye değil: noktayı sürükle ya da sayıları yaz.'],
          before: async (t) => {
            await openStudio(t);
            await openGroup(t, 'place');
            await showField(t, 'position');
          },
          first: 1800,
          run: async (t) => {
            await t.drag('.sdk-place-dot', { x: -160, y: -12 }, 900);
          },
          last: 1200,
        },
        {
          en: ['Or place it in the preview itself', 'Press the button, drag the chat where it belongs, done.'],
          tr: ['Ya da doğrudan önizlemede yerleştir', 'Düğmeye bas, sohbeti ait olduğu yere sürükle, tamam.'],
          first: 600,
          run: async (t) => {
            await t.click('.sdk-place > .btn', 700, { hold: 900 });
            await t.drag(piece('launcher'), { x: 610, y: 40 }, 900);
            await t.click('.sdk-place > .btn', 600, { hold: 700 });
          },
          last: 700,
        },
        {
          en: ['Visitors can move it too', 'You choose what they can drag, where it goes when let go, and how long that counts.'],
          tr: ['Ziyaretçi de taşıyabilir', 'Neyi sürükleyebileceğini, bırakınca nereye gideceğini ve ne kadar geçerli olacağını sen seçersin.'],
          before: (t) => showField(t, 'draggable'),
          first: 900,
          run: async (t) => {
            await choose(t, 'snap', 'corner', { settle: 400, hold: 700 });
            await t.drag(piece('launcher'), { x: -470, y: 30 }, 1300);
            await t.click(piece('launcher'), 800, { hold: 900 });
            await t.drag(piece('title'), { x: 190, y: 20 }, 900);
          },
          last: 1600,
        },
      ],
    },
    {
      name: 'sdk-logo',
      rail: 'closed',
      scenes: [
        {
          path: studio('chat', ''),
          en: ['Your own logo, also one that moves', 'PNG, SVG, GIF or a short film: upload it, or give its address.'],
          tr: ['Kendi logon, hareketli de olabilir', 'PNG, SVG, GIF ya da kısa bir film: yükle ya da adresini ver.'],
          before: async (t) => {
            await openStudio(t);
            await openGroup(t, 'logo');
          },
          first: 1800,
          run: async (t) => {
            const picture = await (await t.page.request.get(`${shop}/lumi.gif`)).body();
            const chooser = t.page.waitForEvent('filechooser');
            await t.click(`${field('avatarUrl')} .picture-acts .btn >> nth=0`, 100, { hold: 300 });
            await (await chooser).setFiles({ name: 'lumi.gif', mimeType: 'image/gif', buffer: picture });
            await t.live(3400, 140);
          },
          last: 300,
        },
        {
          en: ['Its size and its motion', 'Search for any setting. The button can float, hop, wiggle or send out rings.'],
          tr: ['Boyutu ve hareketi', 'Her ayarı arayarak bul. Düğme süzülebilir, zıplayabilir, sallanabilir ya da halka yayabilir.'],
          first: 500,
          run: async (t) => {
            const size = said(t, chat.theme.tokens.find((token) => token.name === 'launcherSize').label);
            await t.click('.sdk-search input', 100, { hold: 100 });
            await t.type('.sdk-search input', size, 6);
            await t.click(`${field('--wz-launcher-size')} input`, 100, { hold: 100 });
            await t.type(`${field('--wz-launcher-size')} input`, '112px', 5);
            await t.page.locator('.sdk-search input').fill('');
            await openGroup(t, 'logo');
            await showField(t, 'launcherMotion');
            await choose(t, 'launcherMotion', 'pulse', { settle: 200, hold: 200 });
            await t.live(2600, 110);
          },
          last: 300,
        },
        {
          en: ['And inside the window', 'In the header and beside every answer; a second picture can show while the bot writes.'],
          tr: ['Pencerenin içinde de', 'Başlıkta ve her cevabın yanında; bot yazarken ikinci bir resim görünebilir.'],
          first: 200,
          run: async (t) => {
            await t.click(piece('launcher'), 700, { hold: 600 });
            await t.click(piece('starter', 0), 200, { hold: 200 });
            await t.live(3600, 180);
          },
          last: 900,
        },
      ],
    },
    {
      name: 'sdk-claude',
      rail: 'closed',
      scenes: [
        {
          path: studio('chat', ''),
          en: ['Or say it to Claude', 'It draws the logo, sets place, colors and texts, and tells you what it changed.'],
          tr: ['Ya da Claude’a söyle', 'Logoyu çizer, yeri, renkleri ve yazıları ayarlar, neyi değiştirdiğini söyler.'],
          before: async (t) => {
            await openStudio(t);
            await t.page.locator('.sdk-side-head [role=tab]', { hasText: m(t, 'sdk.pane.claude') }).click();
            await t.wait(400);
            await level(t);
          },
          first: 1500,
          run: async (t) => {
            await t.click('.sdk-claude textarea >> nth=0', 100, { hold: 100 });
            await t.type('.sdk-claude textarea >> nth=0', wish(t), 7);
            await t.click(`.sdk-claude ${button(m(t, 'sdk.claude.build'))}`, 200, { hold: 300 });
            await t.live(3600, 200);
          },
          last: 2200,
        },
        {
          en: ['Go on from there', 'Ask for the next change, or undo it. It never reads your keys.'],
          tr: ['Oradan devam et', 'Bir sonraki değişikliği iste ya da geri al. Anahtarlarını hiçbir zaman okumaz.'],
          first: 600,
          run: async (t) => {
            await t.click('.sdk-claude form textarea >> nth=0', 100, { hold: 100 });
            await t.type('.sdk-claude form textarea >> nth=0', t.say('Make the window calmer.', 'Pencere daha sade olsun.'), 5);
            await t.click(`.sdk-claude ${button(m(t, 'sdk.claude.change'))}`, 200, { hold: 300 });
            await t.live(2800, 250);
          },
          last: 2200,
        },
      ],
    },
    {
      name: 'sdk-code',
      rail: 'closed',
      scenes: [
        {
          path: studio(),
          en: ['Finished code for what you build with', 'HTML, React, Next.js, Vue, Angular, WordPress and more, with your settings in it.'],
          tr: ['Kullandığın teknolojiye hazır kod', 'HTML, React, Next.js, Vue, Angular, WordPress ve dahası; içinde kendi ayarların.'],
          before: openStudio,
          first: 900,
          run: async (t) => {
            await t.click(button(m(t, 'sdk.take')), 900, { hold: 1500 });
            for (const technology of ['Next.js', 'Angular', 'WordPress', 'React']) await t.click(`.sdk-techs button.sdk-tech:has-text("${technology}")`, 500, { hold: 900 });
          },
          last: 600,
        },
        {
          en: ['Every file, complete', 'Read, copy or download them, or take everything as a ZIP.'],
          tr: ['Her dosya eksiksiz', 'Oku, kopyala, indir ya da hepsini ZIP olarak al.'],
          first: 300,
          run: async (t) => {
            await t.click('.sdk-take-main [role=tab] >> nth=1', 700, { hold: 1800 });
          },
          last: 900,
        },
        {
          en: ['Connect it without leaving the window', 'Allow your site and make the keys right here; what is missing is marked.'],
          tr: ['Pencereden çıkmadan bağla', 'Siteni burada izinli yap, anahtarları burada oluştur; eksik olan işaretlidir.'],
          first: 300,
          run: async (t) => {
            await t.click('.sdk-take-main [role=tab] >> nth=2', 900, { hold: 2200 });
          },
          last: 900,
        },
        {
          en: ['Or hand it to Claude Code', 'The whole task as text, for a coding agent in your project.'],
          tr: ['Ya da Claude Code’a ver', 'Bütün iş, projendeki kodlama aracı için metin olarak.'],
          first: 300,
          run: async (t) => {
            await t.click('.sdk-take-main [role=tab] >> nth=3', 700, { hold: 2000 });
          },
          last: 900,
        },
      ],
    },
    {
      name: 'sdk-server',
      rail: 'closed',
      scenes: [
        {
          path: studio('whatsapp'),
          en: ['WhatsApp from your own server', 'Fill in the call, run it, and see it arrive. Nothing leaves your browser.'],
          tr: ['Kendi sunucundan WhatsApp', 'Çağrıyı doldur, çalıştır, gelişini gör. Tarayıcından dışarı hiçbir şey çıkmaz.'],
          before: async (t) => {
            await openStudio(t);
            await level(t);
          },
          first: 1500,
          run: async (t) => {
            await t.click('.sdk-call .btn-primary', 300, { hold: 300 });
            await t.live(2600, 300);
          },
          last: 1200,
        },
        {
          path: studio('slack'),
          en: ['Notices and tickets in Slack', 'Your team works on them there, and your server hears about every step.'],
          tr: ['Slack’te bildirim ve talep', 'Ekibin orada ilgilenir, sunucun her adımı öğrenir.'],
          before: async (t) => {
            await openStudio(t);
            await t.page.locator('.sdk-op', { hasText: 'tickets.create' }).click();
            await t.wait(900);
            await level(t);
          },
          first: 1100,
          run: async (t) => {
            await t.click('.sdk-call .btn-primary', 300, { hold: 300 });
            await t.live(1800, 300);
            await t.click(inPreview('.card .button', 0), 900, { hold: 1300 });
          },
          last: 900,
        },
        {
          en: ['The code for exactly this call', 'Node.js, cURL, Python, PHP, Go, C#, Java and Ruby.'],
          tr: ['Tam bu çağrının kodu', 'Node.js, cURL, Python, PHP, Go, C#, Java ve Ruby.'],
          before: async (t) => {
            await t.page.locator('.sdk-code').evaluate((item) => scrollTo({ top: scrollY + item.getBoundingClientRect().top - 220, behavior: 'instant' }));
            await t.wait(400);
          },
          first: 1300,
          run: async (t) => {
            for (const technology of ['Python', 'Go', 'C#']) await t.click(`.sdk-lang[title="${technology}"]`, 500, { hold: 1200 });
          },
          last: 700,
        },
      ],
    },
    {
      name: 'sdk-check',
      rail: 'closed',
      scenes: [
        {
          path: '/sdk/versions',
          settle: 4000,
          en: ['Check a version before you use it', 'It goes through everything it promises, in front of you and at a pace you can follow.'],
          tr: ['Bir sürümü kullanmadan önce denetle', 'Vaat ettiği her şeyi gözünün önünde, izleyebileceğin bir hızda yapar.'],
          first: 1300,
          run: async (t) => {
            await t.click(`.sdk-versions ${button(m(t, 'sdk.checks.start'))}`, 300, { hold: 300 });
            await t.live(15_000, 300);
          },
        },
        {
          en: ['Pause it, or go straight to the result', 'Three speeds, a list of every check, and a report to download.'],
          tr: ['Duraklat ya da doğrudan sonuca geç', 'Üç hız, her denetimin listesi ve indirilebilen bir rapor.'],
          first: 300,
          run: async (t) => {
            await t.click(button(m(t, 'sdk.checks.skip')), 500, { hold: 500 });
            await t.live(6500, 300);
          },
          last: 1500,
        },
      ],
    },
    {
      name: 'sdk-acme',
      rail: 'closed',
      scenes: [
        {
          tab: 'shop',
          path: shop,
          en: ['A real shop with the SDK in it', 'One tag on the page. The look and the answers come from the bot in wizmoni.'],
          tr: ['İçinde SDK olan gerçek bir mağaza', 'Sayfada tek bir etiket. Görünüm ve cevaplar wizmoni’deki bottan gelir.'],
          before: (t) => freshShop(t, shop),
          first: 1700,
          run: async (t) => {
            await t.click('.when-out button', 1500, { hold: 1200 });
            await t.click('.order button', 300, { hold: 300 });
            await t.live(4600, 250);
          },
          last: 1800,
        },
        {
          en: ['When a person is needed', 'The bot hands the conversation to the team, and the customer stays in the same window.'],
          tr: ['Bir insan gerektiğinde', 'Bot konuşmayı ekibe devreder, müşteri aynı pencerede kalır.'],
          first: 400,
          run: async (t) => {
            await t.click('[part~="input"]', 100, { hold: 100 });
            await t.type('[part~="input"]', t.say('Could I talk to a person, please?', 'Bir kişiyle görüşebilir miyim?'), 5);
            await t.click('[part~="send"]', 200, { hold: 200 });
            await t.live(4200, 250);
          },
          last: 1500,
        },
        {
          tab: 'office',
          path: `${shop}/office`,
          en: ['The team answers from your own screen', 'The back office of the shop reads and writes through the SDK.'],
          tr: ['Ekip kendi ekranından cevaplar', 'Mağazanın ekip ekranı SDK üzerinden okur ve yazar.'],
          before: async (t) => {
            await t.page.locator('.talk').first().waitFor({ timeout: 15_000 });
            await t.page.locator('.talk').first().click();
            await t.wait(900);
          },
          first: 1800,
          run: async (t) => {
            await t.click('[data-do=take]', 900, { hold: 700 });
            await t.click('#reply input', 100, { hold: 100 });
            await t.type('#reply input', t.say('Hi, this is Mina from Acme. How can I help?', 'Merhaba, ben Acme’den Mina. Nasıl yardımcı olabilirim?'), 5);
            await t.click('#reply button', 900, { hold: 900 });
          },
          last: 900,
        },
        {
          tab: 'shop',
          en: ['The customer reads it in the same chat', 'At once, without loading the page again.'],
          tr: ['Müşteri aynı sohbette okur', 'Hemen, sayfayı yenilemeden.'],
          before: (t) => t.wait(1200),
          first: 2600,
        },
        {
          tab: 'wizmoni',
          path: `/bots/${bot}?tab=conversations`,
          settle: 3500,
          en: ['wizmoni keeps the whole conversation', 'Read it, answer there too, export it, or decide how long it is kept.'],
          tr: ['Konuşmanın tamamı wizmoni’de', 'Orada da oku, cevapla, dışa aktar ya da ne kadar saklanacağına karar ver.'],
          before: async (t) => {
            await t.page.locator(`a[href^="/bots/${bot}/conversations/"]`).first().click();
            await t.page.waitForURL(/\/conversations\/\w+/);
            await t.wait(3000);
          },
          first: 2000,
          run: async (t) => {
            await t.scroll(620);
          },
          last: 2600,
        },
      ],
    },
  ];
};

async function freshShop(t, shop) {
  await t.page.request.post(`${shop}/sign-out`).catch(() => {});
  await t.page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await t.goto(shop, 1800);
}

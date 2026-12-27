import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const words = Object.fromEntries(['en', 'tr'].map((l) => [l, JSON.parse(readFileSync(fileURLToPath(new URL(`../src/shared/i18n/messages/${l}.json`, import.meta.url)), 'utf8'))]));
const m = (t, key) => words[t.lang][key] ?? key;
const button = (text) => `button:has-text("${text}")`;

export const SAMPLE = {
  hub: 'nats-main',
  store: 'orders-db',
  proxy: 'edge-nginx',
  identity: 'auth',
  webapp: 'storefront',
  customer: 'northwind',
  dashboard: { en: 'Store today', tr: 'Mağaza bugün' },
  blankDashboard: { en: 'Morning check', tr: 'Sabah kontrolü' },
  customerBot: { en: 'Acme Assistant', tr: 'Acme Asistan' },
  teamBot: { en: 'Ops Buddy', tr: 'Nöbetçi Yardımcı' },
  product: { en: 'Acme Warehouse', tr: 'Acme Depo' },
};

export const clips = (P, id) => [
  {
    name: 'wizmoni',
    scenes: [
      {
        path: P,
        en: ['See every system you run', 'Servers, databases, queues, websites, sign-in and AI bots in one console.'],
        tr: ['Çalıştırdığın her sistemi gör', 'Sunucu, veritabanı, kuyruk, web sitesi, giriş ve botlar tek konsolda.'],
        first: 2100,
        run: async (t) => {
          await t.scroll(270);
        },
        last: 900,
      },
      {
        path: `${P}/incidents/${id.incident}`,
        en: ['Know what broke, and why', 'Related problems become one incident, with the probable cause.'],
        tr: ['Neyin neden bozulduğunu bil', 'İlgili sorunlar olası nedeniyle tek olayda toplanır.'],
        first: 2400,
      },
      {
        path: `${P}/assistant?s=${id.chat}`,
        en: ['Ask Claude, then approve the fix', 'Answers from your live data, with charts and one-click actions.'],
        tr: ['Claude’a sor, çözümü onayla', 'Canlı verinden yanıt, grafik ve tek tıkla aksiyon.'],
        before: async (t) => {
          await t.page.evaluate(() => { for (const el of document.querySelectorAll('*')) if (el.scrollHeight > el.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(el).overflowY) && el.querySelector('table')) el.scrollTop = 235; });
          await t.wait(400);
        },
        first: 2700,
      },
      {
        path: `${P}/security?tab=attacks`,
        en: ['Catch attacks, scan for weak spots', '60 security checks, and blocking from the same page.'],
        tr: ['Saldırıyı yakala, açıkları tara', '60 güvenlik kontrolü ve aynı sayfadan engelleme.'],
        first: 2300,
      },
      {
        path: `${P}/dashboards/${id.dashboard}`,
        settle: 4500,
        en: ['Boards from metrics and SQL', 'Business numbers beside the systems that carry them.'],
        tr: ['Ölçümden ve SQL’den panolar', 'İş rakamları, onları taşıyan sistemlerin yanında.'],
        first: 2400,
      },
      {
        path: `/bots/${id.bot}/flows/${id.flow}`,
        settle: 3200,
        en: ['Build bots for your customers', 'WhatsApp, Slack and Google Meet, limited to the data you choose.'],
        tr: ['Müşterilerin için bot kur', 'WhatsApp, Slack ve Google Meet; yalnızca seçtiğin veriyle.'],
        first: 2400,
      },
      {
        path: `/products/${id.product}?tab=installations`,
        en: ['Run on-prem customers with ease', 'Licences, signed releases and upgrades for every installation.'],
        tr: ['On-prem müşterilerini kolayca yönet', 'Her kurulum için lisans, imzalı sürüm ve yükseltme.'],
        first: 2500,
      },
    ],
  },
  {
    name: 'monitoring',
    scenes: [
      {
        path: P,
        en: ['Every system on one page', 'Databases, queues, servers, websites, sign-in: live, side by side.'],
        tr: ['Bütün sistemler tek sayfada', 'Veritabanı, kuyruk, sunucu, web sitesi, giriş: canlı ve yan yana.'],
        first: 1700,
        run: async (t) => {
          await t.scroll(270);
        },
        last: 1600,
      },
      {
        path: `${P}/topology`,
        en: ['See what depends on what', 'The map draws itself from real connections and shows what flows through them.'],
        tr: ['Ne neye bağlı, haritada gör', 'Harita gerçek bağlantılardan kendisi çizilir, akan trafiği gösterir.'],
        before: async (t) => {
          await t.page.locator(button(m(t, 'nav.collapse'))).first().click().catch(() => {});
          await t.wait(700);
        },
        first: 1200,
        run: async (t) => {
          await t.scroll(170);
          await t.live(1800, 450);
        },
        last: 900,
      },
      {
        path: `${P}/resources/${id.hub}`,
        en: ['Go deep on any of them', 'NATS streams, SQL queries, cache keys, certificates, logs and years of history.'],
        tr: ['İstediğinin içine in', 'NATS akışları, SQL sorguları, önbellek, sertifikalar, loglar ve yılların geçmişi.'],
        first: 1400,
        run: async (t) => {
          await t.scroll(560);
        },
        last: 1500,
      },
      {
        path: `${P}/resources/${id.store}`,
        en: ['Slow query? Find it here', 'Connections, locks, slow queries and a safe SQL console.'],
        tr: ['Yavaş sorgu mu? Burada bul', 'Bağlantılar, kilitler, yavaş sorgular ve güvenli bir SQL konsolu.'],
        first: 1300,
        run: async (t) => {
          await t.scroll(620);
        },
        last: 1700,
      },
    ],
  },
  {
    name: 'resources',
    scenes: [
      {
        path: `${P}/resources/new`,
        en: ['Add a system in a minute', 'Pick a kind, give the address, and measuring starts.'],
        tr: ['Bir dakikada sistem ekle', 'Türünü seç, adresini ver; ölçüm başlasın.'],
        first: 1200,
        run: async (t) => {
          await t.click(button('ZITADEL'), 500);
          await t.click(button(m(t, 'kind.proxy')), 500);
          await t.click(button(m(t, 'kind.stack')), 600, { hold: 1200 });
        },
      },
      {
        path: `${P}/resources/${id.proxy}`,
        en: ['Web servers and proxies', 'nginx, Traefik, HAProxy, Caddy and Envoy: traffic, errors, sites and logs.'],
        tr: ['Web sunucuları ve proxy’ler', 'nginx, Traefik, HAProxy, Caddy, Envoy: trafik, hata, siteler ve loglar.'],
        first: 1700,
        run: async (t) => {
          await t.scroll(420);
        },
        last: 1400,
      },
      {
        path: `${P}/resources/${id.identity}`,
        en: ['ZITADEL sign-ins, live', 'Who signs in, who fails, and which settings are too weak.'],
        tr: ['ZITADEL girişleri canlı', 'Kim giriyor, kim giremiyor, hangi ayar zayıf kalmış.'],
        first: 2200,
        run: async (t) => {
          await t.scroll(420);
        },
        last: 1400,
      },
      {
        path: `${P}/resources/${id.webapp}`,
        en: ['Your web app, page by page', 'Speed, weight, headers and errors of every page, with its framework recognised.'],
        tr: ['Web uygulaman sayfa sayfa', 'Her sayfanın hızı, ağırlığı ve başlıkları; çatısı kendiliğinden tanınır.'],
        first: 2000,
        run: async (t) => {
          await t.scroll(420);
        },
        last: 1400,
      },
    ],
  },
  {
    name: 'incidents',
    scenes: [
      {
        path: `${P}/insights`,
        en: ['Told what is wrong, and how to fix it', 'Rules watch every measurement and explain each problem in plain words.'],
        tr: ['Sorunu da çözümünü de söyler', 'Kurallar her ölçümü izler, her sorunu sade bir dille açıklar.'],
        first: 2200,
        run: async (t) => {
          await t.scroll(260);
        },
        last: 1200,
      },
      {
        path: `${P}/incidents/${id.incident}`,
        en: ['Many alarms, one incident', 'Related findings are grouped, with the probable root, an owner and a timeline.'],
        tr: ['Onlarca alarm, tek olay', 'İlgili bulgular birleşir: olası kök neden, sorumlu ve zaman çizelgesi.'],
        first: 1900,
        run: async (t) => {
          await t.click(`button:text-matches("${t.say('^Acknowledge$', '^(Üstlen|Onayla)$')}")`, 1500, { hold: 1500 });
        },
      },
      {
        path: `${P}/planning?tab=whatif`,
        en: ['What if traffic triples?', 'See which part breaks first and what to raise, before it happens.'],
        tr: ['Trafik üç katına çıkarsa?', 'Önce neyin tıkanacağını ve neyi artıracağını olmadan gör.'],
        first: 1500,
        run: async (t) => {
          await t.click(button('×3'), 1500, { hold: 900 });
          await t.scroll(430);
        },
        last: 1900,
      },
    ],
  },
  {
    name: 'automation',
    scenes: [
      {
        path: `${P}/flows`,
        en: ['Let the routine work run itself', 'Scale workers, block attackers, tell the team. Try it in dry run first.'],
        tr: ['Rutin işler kendi kendine yürüsün', 'Worker ekle, saldırganı engelle, ekibe haber ver. Önce kuru çalıştır.'],
        first: 2600,
        run: async (t) => {
          await t.scroll(420);
        },
        last: 1700,
      },
      {
        path: `${P}/flows/new`,
        en: ['Trigger, condition, action', 'A problem, an attack, a deploy, a schedule or a call can start it.'],
        tr: ['Tetikleyici, koşul, aksiyon', 'Bir sorun, saldırı, yayın, takvim ya da çağrı başlatabilir.'],
        first: 1000,
        run: async (t) => {
          await t.click(`[role=tab]:has-text("${m(t, 'flow.trigger.attack')}")`, 700, { hold: 900 });
          await t.scroll(460);
        },
        last: 1700,
      },
      {
        path: `${P}/backups`,
        en: ['Backups you can see', 'Databases, streams, sign-in and whole product groups, on a schedule.'],
        tr: ['Gözünün önünde yedekler', 'Veritabanı, akış, giriş ve bütün ürün grupları; takvime bağlı.'],
        first: 2600,
        run: async (t) => {
          await t.scroll(420);
        },
        last: 1500,
      },
    ],
  },
  {
    name: 'security',
    scenes: [
      {
        path: `${P}/security`,
        en: ['Scan everything you run', '60 checks for open doors, old versions, weak settings and leaked keys.'],
        tr: ['Çalıştırdığın her şeyi tara', 'Açık kapı, eski sürüm, zayıf ayar ve sızan anahtar için 60 kontrol.'],
        first: 1300,
        run: async (t) => {
          await t.click(`button:text-matches("${t.say('Scan now', '(Şimdi|Hemen) tara')}")`, 700, { hold: 1100 });
          await t.click(t.page.locator('[role=dialog], dialog').locator(`button:text-matches("${t.say('Scan now', '(Şimdi|Hemen) tara')}")`), 900, { hold: 500 });
          await t.live(4200, 600);
        },
        last: 2200,
      },
      {
        en: ['Know what to fix first', 'Sorted by risk, with the exact step for each.'],
        tr: ['Önce neyi düzelteceğini bil', 'Riske göre sıralı, her birinin çözüm adımı yanında.'],
        before: async (t) => {
          await t.jump(430);
        },
        first: 2600,
      },
      {
        path: `${P}/security?tab=attacks`,
        en: ['Catch attacks while they happen', 'Password guessing, SQL injection, scanners: read from your own logs.'],
        tr: ['Saldırıyı olurken yakala', 'Şifre denemesi, SQL injection, tarayıcılar: kendi loglarından okunur.'],
        first: 2300,
        run: async (t) => {
          await t.scroll(420);
        },
        last: 900,
      },
      {
        en: ['Who, from where, how often', 'See the addresses and block them from the same page.'],
        tr: ['Kim, nereden, ne kadar', 'Adresleri gör, aynı sayfadan engelle.'],
        first: 300,
        run: async (t) => {
          await t.click(`a:has-text("${m(t, 'attack.type.bruteforce')}")`, 2200, { hold: 2600 });
        },
      },
    ],
  },
  {
    name: 'assistant',
    scenes: [
      {
        path: `${P}/assistant?new=1`,
        en: ['Ask your systems anything', 'Claude reads the live measurements, logs and incidents before it answers.'],
        tr: ['Sistemlerine istediğini sor', 'Claude yanıt vermeden önce canlı ölçümleri, logları ve olayları okur.'],
        first: 1200,
        run: async (t) => {
          await t.click('textarea >> nth=-1', 100, { hold: 100 });
          await t.type('textarea >> nth=-1', t.say('Who attacked us last night, and what should I do?', 'Dün gece bize kim saldırdı? Ne yapmalıyım?'));
          await t.page.keyboard.press('Enter');
          await t.live(3000, 400);
        },
      },
      {
        en: ['Answers with tables and charts', 'Drawn from your own data, in the language you write in.'],
        tr: ['Tablo ve grafikli yanıtlar', 'Senin verinden çizilir, yazdığın dilde gelir.'],
        first: 200,
        run: async (t) => {
          await t.live(5200, 420);
        },
        last: 1700,
      },
      {
        en: ['One click from answer to action', 'Nothing changes until you approve it, and every action is logged.'],
        tr: ['Yanıttan aksiyona tek tık', 'Sen onaylamadan hiçbir şey değişmez; her aksiyon kayda geçer.'],
        first: 1300,
        run: async (t) => {
          await t.click(`${button(t.say('Apply', 'Uygula'))}`, 1800);
        },
        last: 2600,
      },
    ],
  },
  {
    name: 'dashboards',
    scenes: [
      {
        path: `${P}/dashboards/${id.blank}?edit=1`,
        en: ['Describe a board, Claude builds it', 'Metrics and SQL from your own databases, on one screen.'],
        tr: ['Panoyu anlat, Claude kursun', 'Ölçümler ve kendi veritabanından SQL, tek ekranda.'],
        first: 1000,
        run: async (t) => {
          await t.click(button(m(t, 'dashboards.plan.open')), 900, { hold: 500 });
          await t.type('textarea >> nth=0', t.say('Every morning I want to see orders, revenue and the health behind them.', 'Her sabah siparişleri, ciroyu ve arkasındaki sistemlerin sağlığını göreyim.'), 7);
          await t.click(button(m(t, 'dashboards.plan.ask')), 400, { hold: 300 });
          await t.live(3000, 500);
        },
      },
      {
        en: ['Live from the first second', 'Move, resize or change any widget, then save.'],
        tr: ['İlk andan itibaren canlı', 'İstediğini taşı, boyutla, değiştir; sonra kaydet.'],
        before: async (t) => {
          await t.page.waitForTimeout(1500);
          await t.page.locator(`${button(m(t, 'dashboards.plan.apply.append'))}, ${button(m(t, 'dashboards.plan.apply.replace'))}`).last().click({ timeout: 6000 }).catch(() => {});
          await t.wait(2500);
        },
        first: 2200,
        run: async (t) => {
          await t.scroll(330);
        },
        last: 1500,
      },
      {
        path: `${P}/dashboards/${id.dashboard}`,
        settle: 4500,
        en: ['Business and systems, side by side', 'Share a board by link, or send it as a PDF or Excel report.'],
        tr: ['İş ve sistem yan yana', 'Panoyu bağlantıyla paylaş, PDF ya da Excel raporu olarak gönder.'],
        first: 2400,
        run: async (t) => {
          await t.scroll(560);
        },
        last: 2000,
      },
    ],
  },
  {
    name: 'bots',
    scenes: [
      {
        path: '/bots/new',
        en: ['Describe the bot you need', 'Say it in your own words, or drop in a document.'],
        tr: ['İstediğin botu anlat', 'Kendi cümlelerinle yaz ya da bir belge bırak.'],
        first: 800,
        run: async (t) => {
          await t.click('textarea >> nth=0', 100, { hold: 100 });
          await t.type('textarea >> nth=0', t.say('A WhatsApp assistant for our shop. Friendly and short, answers delivery and returns.', 'Mağazamız için bir WhatsApp asistanı. Samimi ve kısa; teslimat ve iadeyi yanıtlasın.'), 7);
          await t.click(`${button(m(t, 'bots.draft.run'))}`, 400, { hold: 400 });
          await t.live(3000, 500);
        },
      },
      {
        en: ['Claude prepares every setting', 'Character, limits, knowledge and access. You review it and create.'],
        tr: ['Claude bütün ayarları hazırlar', 'Karakter, sınırlar, bilgi ve erişim. Sen bakar, oluşturursun.'],
        before: async (t) => {
          await t.wait(1200);
        },
        first: 1800,
        run: async (t) => {
          await t.scroll(620);
        },
        last: 1500,
      },
      {
        path: `/bots/${id.ops}?tab=access`,
        en: ['It reads only what you allow', 'Pick the projects and data each bot may see. A customer bot never sees the inside.'],
        tr: ['Yalnızca izin verdiğini okur', 'Her botun görebileceği projeyi ve veriyi sen seç. Müşteri botu içeriyi görmez.'],
        first: 2000,
        run: async (t) => {
          await t.scroll(260);
        },
        last: 1600,
      },
      {
        path: `/bots/${id.bot}/flows/${id.flow}`,
        settle: 3200,
        en: ['WhatsApp flows, drawn on a map', 'Buttons, lists, forms, API calls and a hand-over to your team.'],
        tr: ['WhatsApp akışları harita üzerinde', 'Düğme, liste, form, API çağrısı ve ekibe aktarma.'],
        first: 1700,
        run: async (t) => {
          await t.click(`[role=tab]:has-text("${m(t, 'botflow.tab.try')}")`, 900, { hold: 800 });
          const start = t.page.locator(`button:has-text("${t.say('Start a return', 'İade')}")`).filter({ visible: true }).last();
          if (await start.count()) await t.click(start, 900, { hold: 1200 });
        },
        last: 2200,
      },
    ],
  },
  {
    name: 'onprem',
    scenes: [
      {
        path: `/products/${id.product}`,
        en: ['Your product on the customer’s servers', 'Signed releases, pilots first, then everyone.'],
        tr: ['Ürünün müşterinin sunucusunda', 'İmzalı sürümler; önce pilotlar, sonra herkes.'],
        first: 2300,
        run: async (t) => {
          await t.move(`a:has-text("2.3.1")`);
        },
        last: 700,
      },
      {
        path: `/products/${id.product}?tab=installations`,
        en: ['Every customer in one table', 'Installed version, licence, servers and who still waits for a security update.'],
        tr: ['Bütün müşteriler tek tabloda', 'Kurulu sürüm, lisans, sunucular ve güvenlik güncellemesi bekleyenler.'],
        first: 2300,
        run: async (t) => {
          await t.click(`a:has-text("${t.say('Northwind', 'Kuzey')}")`, 2500, { hold: 400 });
        },
      },
      {
        path: `/p/${SAMPLE.customer}/onprem`,
        en: ['Licences and upgrades', 'Renew, upgrade and roll back, also for servers with no internet.'],
        tr: ['Lisans ve yükseltme', 'Yenile, yükselt, geri al; internetsiz sunucular için bile.'],
        first: 2500,
        run: async (t) => {
          await t.scroll(260);
        },
        last: 1200,
      },
      {
        path: `/p/${SAMPLE.customer}/onprem?tab=remote`,
        en: ['Help without a VPN', 'The customer opens the door, sets the limits, and can close it any time.'],
        tr: ['VPN’siz destek', 'Kapıyı müşteri açar, sınırını koyar, istediği an kapatır.'],
        first: 2300,
        run: async (t) => {
          await t.scroll(300);
        },
        last: 1800,
      },
    ],
  },
  {
    name: 'delivery',
    scenes: [
      {
        path: `${P}/delivery`,
        en: ['Every pipeline and deploy', 'GitHub Actions, GitLab, Argo CD and Cloud Build, tied to the servers they change.'],
        tr: ['Bütün yayın hatları bir arada', 'GitHub Actions, GitLab, Argo CD, Cloud Build; değiştirdikleri sunucuya bağlı.'],
        first: 2300,
        run: async (t) => {
          await t.scroll(300);
        },
        last: 1000,
      },
      {
        path: `${P}/delivery?tab=flows&flow=${id.deploy}`,
        en: ['Release many services in order', 'Deploy, check the speed, wait for a yes, go on. Roll back if it fails.'],
        tr: ['Servisleri sırasıyla yayınla', 'Yayınla, hızı ölç, onay bekle, devam et. Olmazsa geri al.'],
        before: async (t) => {
          await t.page.locator(button(m(t, 'nav.collapse'))).first().click().catch(() => {});
          await t.wait(700);
        },
        first: 2200,
        run: async (t) => {
          await t.scroll(320);
        },
        last: 1600,
      },
      {
        path: `${P}/environments`,
        en: ['Settings and secrets, compared', 'Spot what is missing in production before the release does.'],
        tr: ['Ayarlar ve gizli değerler yan yana', 'Canlıda eksik olanı yayından önce gör.'],
        first: 1300,
        run: async (t) => {
          await t.click(`${button(m(t, 'env.mode.compare'))}`, 1200, { hold: 900 });
          await t.scroll(260);
        },
        last: 1700,
      },
    ],
  },
  {
    name: 'access',
    scenes: [
      {
        path: '/settings?tab=roles',
        en: ['217 permissions, one tree', 'Six roles to start with. Open any area and decide each action.'],
        tr: ['217 izin, tek ağaç', 'Altı hazır rolle başla. Alanı aç, her işlemi tek tek belirle.'],
        first: 1500,
        run: async (t) => {
          await t.scroll(420);
          await t.click(t.page.locator(`button:has-text("${m(t, 'nav.dashboards')}")`).last(), 900, { hold: 2200 });
        },
      },
      {
        path: '/settings?tab=appearance',
        en: ['Seven themes, dark and light', 'Not only colours: menu, spacing and type change too.'],
        tr: ['Yedi tema, koyu ve açık', 'Yalnızca renk değil: menü, aralık ve yazı da değişir.'],
        first: 1500,
        run: async (t) => {
          for (const name of [m(t, 'look.classic.name'), m(t, 'look.control.name')]) await t.click(`button:has-text("${name}")`, 1000, { hold: 1500 });
        },
      },
    ],
  },
];

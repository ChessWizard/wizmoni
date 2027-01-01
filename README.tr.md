# <img src="docs/assets/icon.png" alt="" width="34" align="top"> wizmoni

**Çalıştırdığın her şeyi gör. Neden bozulduğunu sor. Aynı ekrandan düzelt.**

wizmoni, ürününün arkasındaki sistemler için kendi sunucunda çalışan açık kaynaklı bir kontrol odasıdır: izleme, güvenlik, otomasyon ve yapay zekâ tek konsolda. Sunucularını, veritabanlarını, kuyruklarını, web sitelerini ve giriş sistemini izler; güvenlik açıklarını tarar, saldırıları olurken yakalar ve bulduğuna göre harekete geçer: ölçekler, yedekler, engeller, yayınlar, doğru kişiye haber verir.

Claude her ekranda ne olduğunu açıklar ve çözümü hazırlar; sen onaylamadan hiçbir şey değişmez. Kendi verinden panolar kur, ekibine ve müşterilerine seçtiğin verilerden cevap veren botlar oluştur, ürününü kendi sunucularında çalıştıran müşterilerini tek yerden yönet.

**Birlikte çalıştıkları:** NATS, Redis, ClickHouse, PostgreSQL, ZITADEL, nginx, Traefik, Next.js, kendi API ve worker'ların; Google Cloud, AWS, Azure, Kubernetes, Docker ya da düz sunucularda. Tek container, senin sunucun, telemetri yok.

[![CI](https://github.com/ChessWizard/wizmoni/actions/workflows/ci.yml/badge.svg)](https://github.com/ChessWizard/wizmoni/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/ChessWizard/wizmoni?include_prereleases&sort=semver&logo=github)](https://github.com/ChessWizard/wizmoni/releases)
[![Docker pulls](https://img.shields.io/docker/pulls/chesswizard07/wizmoni?logo=docker&logoColor=white)](https://hub.docker.com/r/chesswizard07/wizmoni)
[![Image version](https://img.shields.io/docker/v/chesswizard07/wizmoni?sort=semver&label=image&logo=docker&logoColor=white)](https://hub.docker.com/r/chesswizard07/wizmoni/tags)
[![License](https://img.shields.io/github/license/ChessWizard/wizmoni)](LICENSE)

[Dene](#bir-dakikada-dene) · [Neler yapar](#neler-yapabilirsin) · [Dokümantasyon](docs/tr/README.md) · [Değişiklikler](CHANGELOG.tr.md) · [Discussions](https://github.com/ChessWizard/wizmoni/discussions) · [Katkı](CONTRIBUTING.md) · [English](README.md)

<!-- tour -->
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/wizmoni-tr-dark.gif"><img alt="wizmoni'de kısa bir tur: canlı harita, bir olay, Claude'dan bir yanıt, saldırılar, bir pano, bir WhatsApp akışı ve on-prem müşteriler" src="docs/assets/wizmoni-tr.gif"></picture>
<!-- /tour -->

## Bir dakikada dene

```bash
docker run -d --name wizmoni -p 3200:3200 -v wizmoni-data:/data chesswizard07/wizmoni:latest
```

http://localhost:3200 adresini aç ve ilk sahibi oluştur. Veritabanı içinde, tek bir container'dır; Linux (x86-64 ve ARM64), macOS ve Windows için. Bir sunucuda kalıcı çalıştırmak için [Sunucuda](#sunucuda) bölümüne bak.

## Neler yapabilirsin

Kayıtlarda, örnek veriyle çalışan uydurma bir internet mağazası olan **Acme** görünür; Claude'un yanıtları da kayıt için yazılmış örneklerdir.

| | |
|---|---|
| [👀 Bütün sistemlerini izle](#-bütün-sistemlerini-izle) | [🚨 Alarmı değil, nedeni bul](#-alarmı-değil-nedeni-bul) |
| [🔌 Elindeki her şeyi bağla](#-elindeki-her-şeyi-bağla) | [⚡ Rutin işleri kendi haline bırak](#-rutin-işleri-kendi-haline-bırak) |
| [🔒 Açıkları tara, saldırıyı durdur](#-açıkları-tara-saldırıyı-durdur) | [✨ Claude'a sor, çözümü onayla](#-claudea-sor-çözümü-onayla) |
| [📊 Panoyu anlat, canlı gelsin](#-panoyu-anlat-canlı-gelsin) | [🤖 Ekibin ve müşterilerin için bot kur](#-ekibin-ve-müşterilerin-için-bot-kur) |
| [🧩 wizmoni'yi kendi ürününe koy](#-wizmoniyi-kendi-ürününe-koy) | [🏢 On-prem müşterilerini yönet](#-on-prem-müşterilerini-yönet) |
| [🚀 Servisleri sırasıyla yayınla](#-servisleri-sırasıyla-yayınla) | [🔐 Kimin ne yapabileceğine karar ver](#-kimin-ne-yapabileceğine-karar-ver) |

### 👀 Bütün sistemlerini izle

Veritabanların, kuyrukların, sunucuların, web sitelerin ve giriş sistemin tek sayfada, canlı. Harita gerçek bağlantılardan kendisi çizilir; neyin neyi beslediğini, bir parça durursa neyin duracağını görürsün. İstediğin sistemi açıp derine in: NATS stream'leri, yavaş SQL sorguları, Redis anahtarları, loglar, izler, sertifikalar ve bir yıla kadar geçmiş.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/monitoring-tr-dark.gif"><img alt="wizmoni'de Acme Mağaza: genel bakış, canlı harita, bir NATS sunucusu ve bir PostgreSQL veritabanı" src="docs/assets/monitoring-tr.gif"></picture>

[Genel bakış](docs/tr/01-overview.md) · [Sorgu Gezgini](docs/tr/22-explorer.md) · [Loglar](docs/tr/23-logs.md) · [İzler](docs/tr/28-traces.md)

### 🔌 Elindeki her şeyi bağla

Türünü seç, adresini ver; ölçüm başlasın. NATS, Redis, ClickHouse, PostgreSQL, API'ler ve worker'lar, **web sunucuları ve proxy'ler** (nginx, Traefik, Caddy, HAProxy, Envoy), **web uygulamaları** (Next.js, React ve diğerleri) ve **ZITADEL** girişi; **Google Cloud, AWS, Azure**, Kubernetes, Docker ya da düz sunucularda. Bir bulut hesabı içinde çalışanları gösterir, sen işaretlediklerini eklersin. **Ürün grupları**, veritabanıyla ZITADEL gibi, bir ürünün parçalarını bir arada tutar.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/resources-tr-dark.gif"><img alt="Yeni sistem eklemek, ardından bir nginx sunucusunun, bir ZITADEL'in ve bir Next.js uygulamasının sayfaları" src="docs/assets/resources-tr.gif"></picture>

[Kaynaklar](docs/tr/03-projects-resources.md) · [Web sunucuları ve uygulamaları](docs/tr/45-web.md) · [ZITADEL](docs/tr/46-zitadel.md)

### 🚨 Alarmı değil, nedeni bul

Kurallar her ölçümü denetler; neyin, neden yanlış olduğunu ve nasıl düzeleceğini söyler. İlgili sorunlar olası nedeni, sorumlusu ve zaman çizelgesiyle **tek olayda** toplanır; nöbet çizelgesi doğru kişiye ulaşır. "Trafik üç katına çıkarsa?" diye sor, önce neyin tıkanacağını olmadan gör.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/incidents-tr-dark.gif"><img alt="Çözümüyle bir bulgu, üstlenilen bir olay ve üç kat trafik senaryosu" src="docs/assets/incidents-tr.gif"></picture>

[Bulgular](docs/tr/06-findings-rules.md) · [Olaylar ve nöbet](docs/tr/26-incidents.md) · [Planlama](docs/tr/29-planning.md)

### ⚡ Rutin işleri kendi haline bırak

Bir flow; tetikleyici, koşul ve aksiyondan oluşur. Sipariş birikince worker ekle, saldırganı bir gün engelle, ödeme yavaşlayınca ekibe haber ver, her gece yedek al. Her flow'u önce **dry run** ile dene; her aksiyon denetim kaydına yazılır. Yedekler şifrelenir, vardığı yerde kontrol edilir ve wizmoni olmadan da açılır.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/automation-tr-dark.gif"><img alt="Son çalışmalarıyla üç flow, kurulan yeni bir flow ve yedek sayfası" src="docs/assets/automation-tr.gif"></picture>

[Flow'lar ve otomatik ölçekleme](docs/tr/08-flows.md) · [Yedekler](docs/tr/09-backups.md)

### 🔒 Açıkları tara, saldırıyı durdur

Her sisteme ve OWASP Top 10'a göre seçilen **118 güvenlik kontrolü**; açık kapıları, bilinen açığı olan sürümleri, zayıf ayarları, eksik başlıkları ve korumasız yedekleri arar. Kendi kontrollerini ve ZAP, Nuclei, Nmap ya da Trivy sonuçlarını da ekle. Her sorun onu çözen adımlarla gelir; ekranda ya da PDF, Word veya Excel raporu olarak. Kendi logların şifre denemesi, SQL injection ve tarayıcılar için okunur; saldırganı nginx'te, HAProxy'de, Traefik'te, Caddy'de ya da bulut güvenlik duvarında **wizmoni kendisi engeller**, aynı sayfadan ya da bir flow'la. Google Cloud, AWS ve Azure hesaplarını da açık kapılar, eski anahtarlar ve fazla yetkiler için okur, çoğunu senin yerine kapatır.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/security-tr-dark.gif"><img alt="Çalışan bir güvenlik taraması, önce neyin düzeltileceği, günlere göre saldırılar ve bir saldırının ayrıntısı" src="docs/assets/security-tr.gif"></picture>

[Güvenlik](docs/tr/31-security.md)

### ✨ Claude'a sor, çözümü onayla

"Dün gece bize kim saldırdı? Ne yapmalıyım?" Claude canlı ölçümlerini, loglarını ve olaylarını okur, tablo ve grafikle yanıtlar, aksiyonu hazırlar; **uygulamak ya da reddetmek** sana kalır. Sorularına ekran görüntüsü, PDF ve belge ekle; karşılığında PDF, Word, Excel ve PowerPoint dosyaları, grafikler ve görseller al, panelde aç ya da indir. Anthropic API ya da kendi Claude Code'un ile çalışır.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/assistant-tr-dark.gif"><img alt="Claude'a dün geceki saldırıları sormak, grafikli bir yanıt ve bir engellemeyi onaylamak" src="docs/assets/assistant-tr.gif"></picture>

[Claude asistanı](docs/tr/11-assistant.md)

### 📊 Panoyu anlat, canlı gelsin

Her sabah ne görmek istediğini söyle, panoyu Claude kursun; hem sistem ölçümlerinden **hem de kendi veritabanlarına yazılan SQL'den**. Sipariş ve ciro, onları taşıyan sunucuların sağlığıyla yan yana durur. Başka türlü mü olsun? Anlat; Claude yalnızca onu ekler, değiştirir ya da siler, farkı da önce sana gösterir. İstediğini taşı ve boyutlandır, tablolarda ara ve süz; panoyu bağlantıyla paylaş, PDF ya da Excel raporu olarak gönder.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/dashboards-tr-dark.gif"><img alt="Claude'un tek cümleden kurduğu bir pano, ardından siparişleri ve sistem sağlığını gösteren hazır bir pano" src="docs/assets/dashboards-tr.gif"></picture>

[Panolar, kayıtlı görünümler ve arama](docs/tr/32-dashboards-views-search.md)

### 🤖 Ekibin ve müşterilerin için bot kur

İhtiyacın olan botu anlat; karakterini, sınırlarını ve bilgisini Claude hazırlasın. **Hangi projeleri ve hangi verileri okuyabileceğini tek tek sen seç.** Kendi sitende, WhatsApp'ta, Slack'te ve Google Meet'te cevap verir; WhatsApp akışları düğme, liste, form ve kendi sistemlerine istek ekler, gerektiğinde bir ekip arkadaşın devralır. Konuşmaların saklanıp saklanmayacağına, ne kadar ve hangi veritabanında duracağına sen karar verirsin. Müşteri botları yalnızca yardım merkezinden ve durum sayfandan cevap verir.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/bots-tr-dark.gif"><img alt="Anlatarak kurulan bir bot, okuyabildiği veriler ve denenen bir WhatsApp akışı" src="docs/assets/bots-tr.gif"></picture>

[Botlar](docs/tr/38-bots.md) · [WhatsApp akışları](docs/tr/42-whatsapp-flows.md) · [Yardım merkezi](docs/tr/39-help-center.md)

### 🧩 wizmoni'yi kendi ürününe koy

[SDK](https://github.com/ChessWizard/wizmoni-sdk), wizmoni'nin özelliklerini konsoldan çıkarıp bölüm bölüm kendi sitene, uygulamana ve sunucuna taşır. İlki **Botlar**: sohbeti örnek bir sayfanın yanında biçimlendir ya da **ne istediğini Claude'a anlat**: on iki tema, kendi logon ya da GIF'in, sayfada istediğin yer; ziyaretçi de onu sürükleyerek taşıyabilir. WhatsApp, Slack ve Google Meet çağrılarının hepsini dene, sonra HTML, React, Next.js, Vue.js, WordPress, mobil uygulamalar, Python, Go ve daha fazlası için eksiksiz dosyaları al.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/sdk-tr-dark.gif"><img alt="Claude’a yazılan bir istek, örnek sayfanın yanında sohbet, hazır kod ve içinde sohbet olan Acme mağazası" src="docs/assets/sdk-tr.gif"></picture>

[Canlı dene](https://chesswizard.github.io/wizmoni-sdk/) · [npm](https://www.npmjs.com/package/@wizmoni/sdk) · [Konsolda SDK](docs/tr/49-sdk.md) · [API ve SDK](docs/tr/47-api-sdk.md)

### 🏢 On-prem müşterilerini yönet

Müşterilerin ürününü kendi sunucularında çalıştırıyorsa bütün kurulumları tek tabloda gör: sürüm, lisans, sunucular ve güvenlik güncellemesi bekleyenler. **İmzalı lisans** ver, sürümü önce pilotlara aç, yükseltmeleri onayla; internetsiz ağlar için bile. Müşterinin izniyle sunucusunda **VPN olmadan** destek ver; sınırı müşteri koyar, kapıyı istediği an kapatır.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/onprem-tr-dark.gif"><img alt="Sürümler, dört müşterinin kurulumu, bir müşterinin lisansı ve yükseltmeleri, uzaktan erişim" src="docs/assets/onprem-tr.gif"></picture>

[On-prem müşteriler](docs/tr/43-onprem.md) · [Uzaktan erişim](docs/tr/44-remote-access.md)

### 🚀 Servisleri sırasıyla yayınla

GitHub Actions, GitLab, Cloud Build ve Argo CD'deki bütün pipeline'ları, değiştirdikleri sunucuların yanında izle. Deploy flow'u servisleri sırayla yayınlar, öncesiyle sonrasının hızını karşılaştırır, onayını bekler, bir şey ters giderse geri alır. Ortamların ayarlarını ve gizli değerlerini yan yana karşılaştır; eksik olanı yayından önce gör.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/delivery-tr-dark.gif"><img alt="Pipeline'lar, onay bekleyen bir deploy flow'u ve yan yana karşılaştırılan ortamlar" src="docs/assets/delivery-tr.gif"></picture>

[Teslimat](docs/tr/34-delivery.md) · [Ortamlar ve gizli değerler](docs/tr/41-environments-secrets.md)

### 🔐 Kimin ne yapabileceğine karar ver

Altı hazır rolle başla; **221 iznin** her birini bir rol, bir kişi ya da bir proje için değiştir. Google Workspace ya da herhangi bir OpenID Connect sağlayıcısıyla giriş yap. Koyu ve açık hâli olan yedi temayla konsolu kendine göre kur; Türkçe ve İngilizce.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/access-tr-dark.gif"><img alt="Bir rolün izin ağacı, ardından yedi temadan ikisi" src="docs/assets/access-tr.gif"></picture>

[Ayarlar, kişiler ve güvenlik](docs/tr/12-settings-security.md)

## Neden wizmoni

- **Tek container, çalıştıracak başka bir şey yok.** Konsol, arka plan işleri ve veritabanı tek bir imajda gelir; güncelleme tek komuttur.
- **Her kaynağın ne işe yaradığını bilir.** Her kaynağın bir rolü vardır (mesaj hub'ı, servis, depo ya da endpoint); canlı harita, kurallar, kapasite modeli ve Claude'un bağlamı bu rolden türer. Yeni bir teknoloji yeni bir türdür.
- **Metrikten aksiyona aynı ekranda.** Bulgular kanıtı ve numaralı çözümleriyle gelir; flow'lar kendiliğinden ölçekler, boyutlandırır, yedekler ve bildirir; her aksiyon onaylanır ve denetim kaydına yazılır.
- **Canlı ölçümlerinle Claude.** Herhangi bir bulgudan, kaynaktan ya da analizden sor; uygulayabileceği önceliklendirilmiş aksiyonlar al. Anthropic API, sunucudaki Claude Code ya da kendi makinendeki Claude Code ile.
- **Senin.** Kendi sunucunda, telemetri yok, Apache 2.0, Türkçe ve İngilizce.

<details>
<summary><b>Neler yapar, ayrıntılı</b></summary>

wizmoni, sistemlerinin üzerinde çalıştığı kaynakları izlemek ve yönetmek için kendi sunucunda çalışan bir konsoldur. Metriklerini toplar, gördüğünü açıklar, ölçümlere göre kurallar ve flow'larla aksiyon alır ve istediğin an Claude'a sistem hakkında soru sorup yanıtıyla aynı ekrandan harekete geçmeni sağlar.

Tek bir teknolojiye bağlı değildir: her kaynak rolü olan bir türdür (mesaj hub'ı, servis, depo ya da endpoint) ve harita, kurallar, kapasite modeli ve Claude'un bağlamı bu rolden türer. Bugünkü türler NATS sunucuları, worker'lar, API'ler, web uygulamaları, web sunucuları ve proxy'ler, ZITADEL, Redis, ClickHouse, PostgreSQL, HTTP/TCP endpoint'leri, makineler, sunucu cluster'ları ve ürün gruplarıdır; Google Cloud, AWS, Azure, Kubernetes, Docker ya da düz adresler üzerinde. Yeni bir teknoloji yeni bir türdür.

- **Her türden kaynak** — NATS sunucuları (stream'ler, consumer'lar, bağlantılar, JetStream depolaması), Cloud Run, Amazon ECS, AWS Lambda, Azure Container Apps, App Service, Kubernetes ya da Docker üzerindeki worker'lar ve API'ler (instance'lar, kullanım, istek hızı, p50/p95/p99 gecikme, hata oranı), Next.js ve React siteleri gibi web uygulamaları (sayfalar, hız, güvenlik başlıkları, sürümler), nginx, Traefik, Caddy, HAProxy ve Envoy gibi web sunucuları ve proxy'ler (istekler, hatalar, upstream'ler, sertifikalar), ZITADEL (girişler, olaylar, politikalar, projeksiyonlar), kendi kurduğun ya da Memorystore, ElastiCache veya Azure'daki Redis (bellek, isabet oranı, komutlar, kalıcılık, replikasyon), ClickHouse (sorgular, insert'ler, part'lar, merge'ler, replikasyon, diskler), PostgreSQL (transaction'lar, önbellek isabeti, bağlantılar, kilitler, wraparound, replikasyon ve slot'lar, en ağır tablolar ve sorgular), Cloud SQL, Amazon RDS, Aurora ya da Azure Database olarak da, üç bulutun sanal makineleri (işlemci, bellek, diskler) ve HTTP/TCP endpoint'leri (gecikme, durum, gövde, sertifika süresi). NATS, Redis ya da ClickHouse sunucularından oluşan bir cluster tek bir kaynaktır; üyelerin birlikte tuttuğu bir kez sayılır; ürün grubu ise veritabanıyla ZITADEL gibi, bir ürünün parçalarını bir arada gösterir.
- **Canlı izleme ve geçmiş** — her kaynağın değişen metrikleri, kaynakların birbirini nasıl beslediğini ve çağırdığını gösteren hareketli bir harita ve ham, dakikalık ve saatlik katmanlarda 15 dakikadan bir yıla geçmiş.
- **Sunucuya sor, loglarını oku** — Sorgu Gezgini her kaynağa, türünün ve altyapısının yanıtlayabildiklerini sorar: NATS stream'leri ve mesajları, Redis anahtarları, salt okunur ClickHouse ve PostgreSQL SQL'i, oturumlar, kilitler ve sorgular, Cloud Run revizyonları, ECS görevleri, Kubernetes pod'ları, Docker container'ları, bir kaynağı bulutunda kimin değiştirdiği; her satır eksiksiz açılır, kopyalanır ve kendi detayına götürür. Logs Explorer Cloud Logging, CloudWatch, Azure Monitor, Kubernetes, Docker, ClickHouse ve PostgreSQL loglarını tek bir sorgu diliyle okur. Trafikleriyle revizyonlar ve her TLS adresinin sunduğu sertifikalar da yanlarında.
- **Bulgular** — erişilebilirlik, kapasite, performans, kalıcılık, güvenlik ve yapılandırma kuralları her toplamadan sonra çalışır; kanıt ve numaralı düzeltmelerle, proje bazında eşiklerle; bilerek yapılan yeniden denemeler hatadan ayrılır.
- **Sistem analizi ve kapasite** — akış dengesi, yollar, etki alanı, tek hata noktaları ve "bugünkü trafiğin iki katında ilk ne bozulur" gibi yük senaryoları; hepsi ölçülmüş değerlerden.
- **Metriklerden aksiyon** — aralık, (bir saat diliminde) cron, bulgu ya da dış tetikleyicili flow'lar, koşullar ve aksiyonlar: ölçekleme, otomatik ölçekleme, boyutlandırma, bildirim, webhook, yedek, saldırganı engelleme; dry run ve bekleme süresi. Aynı aksiyonlar her kaynakta bir onayın arkasında, denetim kaydına yazılarak.
- **İstediğin an Claude** — bir proje konuşmasında ya da herhangi bir bulgu, kaynak ya da analizden sistem hakkında sor; her zaman en güncel ölçümlerle. Yanıtlar öncelik sırasına konmuş aksiyonlar olarak gelir, wizmoni'nin yapabildikleri işaretlenir. Claude yeni bulguları kendiliğinden analiz edebilir ve projeyi düzenli olarak gözden geçirebilir; iyi yanıtlar bir sonraki seferi çağrı yapmadan yanıtlayan kayıtlı çözümler olarak saklanır. Anthropic API, sunucudaki Claude Code ya da herkesin kendi eşleştirilmiş makinesindeki Claude Code üzerinden; model her çağrıda seçilir. Claude'un kendi sınırlarına kadar görsel, PDF ve belge ekleyebilirsin; karşılığında panelde bakıp indirebileceğin PDF, Word, Excel ve PowerPoint dosyaları, grafikler, görseller ve diyagramlar gelir.
- **Yedekler** — NATS stream'leri, Redis RDB kopyaları ve Memorystore dışa aktarımları, ClickHouse dışa aktarımları ve yerel yedekleri, PostgreSQL dökümleri, ZITADEL dışa aktarımları, web sunucusu yapılandırmaları, bütün ürün grupları ve platform tanımları bir klasöre, Cloud Storage'a ya da bir SFTP sunucusuna: çıkmadan önce şifrelenir, vardığı yerde doğrulanır, 3-2-1 için kopyalanır, günlük, haftalık ve aylık saklanır, yalnızca `openssl` ile açılır, her biri kendi geri yükleme komutlarıyla. Compute Engine disk snapshot'ları.
- **Olaylar ve nöbet** — ilişkili bulgular sahibi, zaman çizelgesi ve olası kökü olan tek bir olayda toplanır; tek tıkla akış çalıştıran runbook'lar; gürültüye karşı susturmalar, bakım pencereleri ve deploy toleransı; biri üstlenene kadar kişileri e-postayla ya da PagerDuty ve Opsgenie üzerinden çağıran nöbet rotasyonları ve eskalasyon politikaları; Claude'un taslağını yazdığı postmortem'ler.
- **Güvenilirlik ve izler** — hata bütçeli ve çok pencereli yanma hızı alarmlı SLO'lar; gizli değerli ve değer çıkaran çok adımlı HTTP, TCP/TLS ve DNS sentetik kontrolleri; eşleşen log satırlarını alarmlı metriklere çeviren log sayaçları; algılanan revizyonlar, CI bildirimleri ve notlarla beslenen, grafiklere ve olaylara işlenen bir deploy zaman çizelgesi; bütün iz örneklemeli, servis başına istek, hata ve gecikme serili ve şelale görünümlü OTLP/HTTP üzerinden OpenTelemetry izleri.
- **Planlama** — eğilim ve günlük ya da haftalık desenle her sınıra ne zaman ulaşılacağını tarihleyen ve önceden uyaran tahminler; günde 50 milyon mesaj gibi büyüme hedefleri için tarihli bir büyüme takvimiyle ya olursa senaryoları; elle ya da CI'dan içe aktarılan, instance başına kapasiteyi ölçüp modele besleyen k6 yük testleri; hipotezli, koruma sınırlı, otomatik geri almalı ve kararlı kaos deneyleri; ve kaynak başına, bildirilen davranış ve kaos kanıtıyla, çökerse neyin durduğu.
- **Maliyetler** — BigQuery'deki Google Cloud fatura dışa aktarımından, AWS Cost Explorer'dan ve Azure Cost Management'tan kaynak, hizmet ve SKU başına günlük, haftalık ve aylık maliyet, faturası olmayan sunucular için girilen fiyatlar; proje, kaynak ya da hizmet için aylık bütçeler, her eşikte ve ay sonu tahmininde uyarı, olağan dışı günde uyarı; hedef hacimde projeksiyonla 1.000 mesaj başına maliyet; ve tasarruf: bağlı olmayan diskler, kullanılmayan dış IP'ler, uzun süredir durmuş VM'ler ve gereğinden büyük servisler, her birinin tuttuğu tutarla.
- **Güvenlik** — her kaynağın, türüne ve OWASP Top 10'a göre seçilen 118 kontrolle ve sürümünün bilinen açıklarına karşı hızlı, standart ya da derin, kendi takviminle taranması; kendi yazdığın kontroller ve ZAP, Burp, Nuclei, Nmap, Nessus, OpenVAS, Trivy gibi tarayıcıların sonuçları; her sorunun onu çözen adımlar, komutlar ve ayarlarla, panelde ve PDF, Word, Excel, HTML, CSV ya da SARIF raporlarında gösterilmesi; loglarda bulunan saldırılar, botlar ve sızma girişimleri, adreslerinin elle ya da bir flow'la, wizmoni'nin kendisi tarafından nginx, HAProxy, Apache, Traefik, Caddy, Kubernetes ingress'leri, Google Cloud, AWS ve Azure'un güvenlik duvarları ya da liste okuyan herhangi bir güvenlik duvarında engellenmesi; bulut hesaplarının zayıflıkları, bunların arasında Security Command Center, GuardDuty, Security Hub ve Defender for Cloud bulguları, ve önce neyi değiştireceğini gösteren, çoğu geri alınabilen onarımlar; Claude'dan da alabileceğin, önce ne yapılacağını söyleyen bir plan; güvenlik duvarı kurallarının internete açtığı yönetim portları; saklanan her anahtarın, sertifikanın ve token'ın yaşı ve bitiş tarihi, veri alım token'ı yenileme ve adım adım servis hesabı anahtarı değiştirme; proje başına roller ve yalnızca üyelere açık projeler; Google Workspace ya da herhangi bir OpenID Connect sağlayıcısıyla tek oturum açma; ve Cloud Storage'a, BigQuery'ye, Amazon S3'e, Azure Blob Storage'a, bir webhook'a, Splunk'a ya da syslog'a kopyalanan denetim kaydı.
- **Panolar, kayıtlı görünümler ve arama** — yirmi widget türünden oluşan sürükle-bırak panolar: metrik grafikleri, eşikli tek değerler, göstergeler, sıralamalar, ısı haritaları, tablo, grafik ya da huni olarak kendi SQL'in, bulgular, olaylar, nöbet, SLO'lar, kontroller, kaynak sağlığı, deploy'lar, pipeline'lar, güvenlik, sertifikalar, maliyetler, bütçeler ve notlar; içinde arayıp süzebildiğin, sıralayıp sayfalayabildiğin tablolar; hazır bir panoyla ya da Claude'a söylenen bir cümleyle başlayan, neyin farklı olacağını anlattığında değişen, fareyle ya da klavyeyle düzenlenen panolar; bir sayfayı filtreleri ve sekmeleriyle hatırlayan, projeyle paylaşılan ya da kenar çubuğuna sabitlenen kayıtlı görünümler; açabildiğin her projede komutlarla birlikte ⌘K araması.
- **Durum sayfası ve telefonda nöbet** — kontrollerden, SLO'lardan ve kaynaklardan oluşan; günlük erişilebilirlik çubukları, herkese açık olaylar ve bakımlar, Atom akışı ve JSON sunan proje başına herkese açık bir durum sayfası; üstlenmek, çözmek ve susturmak için uygulama olarak yüklenebilen bir telefon nöbet görünümü.
- **Bildirimler** — uygulama içi gelen kutusu ve Slack'e, imzalı webhook'lara, PagerDuty'ye, Opsgenie'ye ve e-postaya giden, önem derecesi ve tür filtreli kanallar; düzeltme ya da Claude'un planı mesajın içinde.
- **Bulut ve şirket içi** — Google Cloud, AWS, Azure, Docker ve Kubernetes sağlayıcıları, her birinin ihtiyaç duyduğu yetkiler yapıştırmaya hazır yazılmış olarak; özel CA'lar ve karşılıklı TLS, token'lar, NKey'ler ve `.creds`, izlemenin önünde vekiller, TLS üzerinden Docker.
- **Sana göre biçimlenir** — bütün konsol için yedi tema; her birinin koyu ve açık hâli vardır ve yalnızca renkleri değil, menünün yerini, yazı tipini, yoğunluğu ve biçimleri de değiştirir. Kendi markan, Türkçe ve İngilizce, 200'den fazla tekil yetkisi rol, kişi ya da proje bazında değiştirilebilen altı rol, davetler ve denetim. Telemetri yok.
- **Teslimat** — GitHub Actions, GitLab CI, Cloud Build ve Argo CD tek yerde: pull request'ler, canlı çalıştırma logları, ulaştıkları sunuculara bağlı deploy'lar ve geri almalar; adım adım, zamanlanmış ya da filonun bir kısmına çalışan deploy flow'ları ve bir sürümün neyi değiştirdiğine dair Claude incelemesi.
- **Ortamlar ve gizli değerler** — her ortamın ayarları ve gizli değerleri tek yerde; yan yana karşılaştırılır, önizlendikten sonra GitHub'a, GitLab'a, Cloud Run'a, ECS'e, Lambda'ya, Azure'a, Kubernetes'e, Docker'a ya da bir `.env` dosyasına gönderilir. wizmoni'de şifreli durur ya da Google Secret Manager'da, AWS Secrets Manager'da, Azure Key Vault'ta veya Vault'ta tutulur; sürümleri, yenileme hatırlatmaları, onayları ve elle değiştirilen değerler için denetimi vardır.
- **On-prem müşteriler** — ürününün, senin erişemediğin sunuculardaki lisansları, sürümleri ve yükseltmeleri: sunucunun bağlantı olmadan doğruladığı imzalı lisanslar; CI'ında imzalanan ve önce pilot müşterilere açılan sürümler; müşterinin tek komutla yaptığı, onayladığı bakım penceresinde kendiliğinden başlayan ya da kapalı ağa USB bellekle taşınan yükseltmeler. Sunucular sorar; wizmoni onlara hiç bağlanmaz.
- **Uzaktan erişim** — müşterinin izniyle onun sunucusunu da kendi sunucuların gibi gör ve yönet: ölçümler, loglar, sorgular, yeniden başlatma ve ayarlar. Nelere ve ne zamana kadar izin verildiğine müşteri karar verir, parolalar onun sunucusunda kalır, yapılan her şey oradaki kayda yazılır.
- **İşler ve testler** — her Cloud Run job'ı, ECS görevi, Azure Container Apps işi ya da Kubernetes CronJob çalıştırması logları ile; hemen çalıştır, durdur ya da duraklat. Kod yazmadan kurulan testler: smoke, API regresyon, sözleşme, yük ve protokol kontrolleri ve kaos deneyleri, varsayılan olarak sandbox'ta.
- **Botlar ve yardım merkezi** — kendi adı, rolü, bilgi bankası ve proje erişimi olan, istersen yalnızca anlatarak kurduğun, kendi sitende, Slack'te, WhatsApp'ta ve Google Meet'te (toplantı notları ve aksiyon planlarıyla) insanların yazdığı dilde cevap veren asistanlar; sayfaların için on iki temalı bir sohbet ve botları kendi yazılımından kullanmak için tipleri hazır bir [SDK](https://github.com/ChessWizard/wizmoni-sdk) ile API, yanında her sürümü deneyip sohbeti elle ya da anlatarak ayarladığın ve React, Next.js, Vue.js, WordPress ve daha pek çoğu için hazır dosyalar aldığın, her özelliğe bir bölüm ayıran bir SDK sayfası; istediğin kadar ve istediğin yerde, wizmoni'de ya da kendi PostgreSQL veya ClickHouse veritabanında saklanan, aranıp dışa aktarılabilen ve silinebilen konuşmalar; harita üzerinde ya da anlatarak kurduğun, düğmeler, listeler, kartlar, formlar, şablonlar ve kendi sistemlerine isteklerle ilerleyen, telefonda gerçek mesajlarla denenen, takvimle çalışan ve Claude'un anlatıp geliştirdiği WhatsApp akışları; dosyaya kaydedilip taşınabilen botlar; ve müşteri botlarının cevap verdiği, kendi alan adında çalışabilen çok dilli herkese açık bir yardım merkezi.

</details>

## Kaynaktan çalıştırmak

```bash
docker compose -f docker-compose.dev.yml up -d
```

```bash
cp .env.example .env
```

`.env` içinde `AUTH_SECRET` değerini ayarla (`openssl rand -base64 48`), sonra:

```bash
npm install
```

```bash
npm run db:migrate
```

```bash
npm run dev
```

http://localhost:3200 adresini aç. Bakacak trafik için `npm run demo:nats` çalıştır.

## Sunucuda

İmaj Docker Hub'da [`chesswizard07/wizmoni`](https://hub.docker.com/r/chesswizard07/wizmoni) adıyla durur; Docker'lı Linux (x86-64 ve ARM64), macOS ve Windows'ta, kendi veritabanıyla birlikte çalışır. Denemek için:

```bash
docker run -d --name wizmoni --restart unless-stopped -p 3200:3200 -v wizmoni-data:/data chesswizard07/wizmoni:latest
```

Kalıcı bir makine için kurulum betikleri sürümü sabitler, ilk sahibi oluşturur, istenirse HTTPS ya da ayrı bir veritabanı ekler ve tek komutla günceller. Docker'lı bir Debian ya da Ubuntu sunucuda:

```bash
sudo docker run --rm --entrypoint cat chesswizard07/wizmoni:0.1.0-beta.20 /opt/wizmoni/deploy/install.sh > install.sh
```

```bash
sudo sh install.sh --version 0.1.0-beta.20 --owner-email sen@ornek.com
```

[Debian ya da Ubuntu](docs/tr/15-docker.md#debian-ya-da-ubuntu-adım-adım), [Windows](docs/tr/15-docker.md#windows-10-ve-11-adım-adım) ve [macOS](docs/tr/15-docker.md#macos-adım-adım) için adım adım kurulum ve [kurulumdan sonraki ilk adımlar](docs/tr/15-docker.md#kurulumdan-sonra) [Sunucuda çalıştırmak](docs/tr/15-docker.md) sayfasındadır. İmajı yayınlamak: [İmajları derlemek ve yayınlamak](docs/tr/19-images.md).

## Dokümantasyon

[Genel bakış](docs/tr/01-overview.md) ile başla; [dokümantasyon dizini](docs/tr/README.md) her bölümü listeler. Kod üzerinde çalışmak için: [Kodun düzeni](docs/tr/13-architecture.md) ve [wizmoni üzerinde çalışmak](docs/tr/14-development.md).

## Topluluk

- Sorular, fikirler ve kullanım örnekleri: [Discussions](https://github.com/ChessWizard/wizmoni/discussions).
- Hatalar ve özellik istekleri: [Issues](https://github.com/ChessWizard/wizmoni/issues/new/choose).
- Katkı vermek mi istiyorsun? [CONTRIBUTING.md](CONTRIBUTING.md)'yi oku; `good first issue` etiketli işler iyi bir başlangıçtır.
- Güvenlik açıkları: [SECURITY.md](SECURITY.md)'de anlatıldığı gibi gizli olarak.
- Herkesten [davranış kurallarına](CODE_OF_CONDUCT.md) uyması beklenir.

wizmoni işine yarıyorsa bir ⭐ başkalarının da onu bulmasına yardım eder.

## Lisans

Apache License 2.0 — bkz. [LICENSE](LICENSE). wizmoni ile gelen yazı tipi ve güvenlik listeleri kendi lisanslarını korur; hepsi [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) dosyasında yazar.

# <img src="docs/assets/icon.png" alt="" width="34" align="top"> wizmoni

**Her kaynağın içini gör, ne zaman harekete geçeceğini bil, aynı ekrandan harekete geç.**
Ürününün arkasındaki sistemler için kendi sunucunda çalışan bir gözlem ve operasyon konsolu: Google Cloud, Kubernetes, Docker ya da düz sunucular üzerindeki NATS, Redis, ClickHouse, PostgreSQL, ZITADEL, web sunucuları, web uygulamaları, API'ler ve worker'lar; içinde Claude ile.

[![CI](https://github.com/ChessWizard/wizmoni/actions/workflows/ci.yml/badge.svg)](https://github.com/ChessWizard/wizmoni/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/ChessWizard/wizmoni?include_prereleases&sort=semver&logo=github)](https://github.com/ChessWizard/wizmoni/releases)
[![Docker pulls](https://img.shields.io/docker/pulls/chesswizard07/wizmoni?logo=docker&logoColor=white)](https://hub.docker.com/r/chesswizard07/wizmoni)
[![Image version](https://img.shields.io/docker/v/chesswizard07/wizmoni?sort=semver&label=image&logo=docker&logoColor=white)](https://hub.docker.com/r/chesswizard07/wizmoni/tags)
[![License](https://img.shields.io/github/license/ChessWizard/wizmoni)](LICENSE)

[Dene](#bir-dakikada-dene) · [Dokümantasyon](docs/tr/README.md) · [Değişiklikler](CHANGELOG.tr.md) · [Discussions](https://github.com/ChessWizard/wizmoni/discussions) · [Katkı](CONTRIBUTING.md) · [English](README.md)

<!-- tour -->
![wizmoni'de kısa bir tur: genel bakış, harita, kaynaklar, bulgular, sistem analizi, kapasite, asistan ve koyu tema](docs/assets/wizmoni-tr.gif)
<!-- /tour -->

## Bir dakikada dene

```bash
docker run -d --name wizmoni -p 3200:3200 -v wizmoni-data:/data chesswizard07/wizmoni:latest
```

http://localhost:3200 adresini aç ve ilk sahibi oluştur. Veritabanı içinde, tek bir container'dır; Linux (x86-64 ve ARM64), macOS ve Windows için. Bir sunucuda kalıcı çalıştırmak için [Sunucuda](#sunucuda) bölümüne bak.

## Neden wizmoni

- **Tek container, çalıştıracak başka bir şey yok.** Konsol, arka plan işleri ve veritabanı tek bir imajda gelir; güncelleme tek komuttur.
- **Her kaynağın ne işe yaradığını bilir.** Her kaynağın bir rolü vardır (mesaj hub'ı, servis, depo ya da endpoint); canlı harita, kurallar, kapasite modeli ve Claude'un bağlamı bu rolden türer. Yeni bir teknoloji yeni bir türdür.
- **Metrikten aksiyona aynı ekranda.** Bulgular kanıtı ve numaralı çözümleriyle gelir; flow'lar kendiliğinden ölçekler, boyutlandırır, yedekler ve bildirir; her aksiyon onaylanır ve denetim kaydına yazılır.
- **Canlı ölçümlerinle Claude.** Herhangi bir bulgudan, kaynaktan ya da analizden sor; uygulayabileceği önceliklendirilmiş aksiyonlar al. Anthropic API, sunucudaki Claude Code ya da kendi makinendeki Claude Code ile.
- **Senin.** Kendi sunucunda, telemetri yok, Apache 2.0, Türkçe ve İngilizce.

## Bir bakışta

| | |
|---|---|
| **Gözle** | Canlı metrikler ve bir yıllık geçmiş, kaynakların birbirini nasıl beslediğini ve çağırdığını gösteren canlı harita, Sorgu ve Log Gezginleri, OpenTelemetry izleri, panolar |
| **Anla** | Kanıtlı bulgular, sistem analizi ve etki alanı, tahminler ve ya olursa kapasite, maliyetler ve tasarruf, güvenlik taramaları ve saldırılar |
| **Harekete geç** | Ölçekleyen, boyutlandıran, yedekleyen, bildiren ve saldırganı engelleyen flow'lar; şifreli yedekler; GitHub, GitLab, Cloud Build ve Argo CD üzerinden deploy flow'ları; testler, yük testleri ve kaos deneyleri; ürününü kendi sunucularında çalıştıran müşteriler için lisanslar ve yükseltmeler |
| **Müdahale et** | Olası kök nedeniyle olaylar, nöbet ve eskalasyon, SLO'lar ve sentetik kontroller, herkese açık durum sayfası, Claude'un taslağını yazdığı postmortem'ler |
| **Yardım al** | Her ekranda Claude; ekibin için Slack ve Google Meet'te, müşterilerin için WhatsApp'ta aynı verilerden, durum sayfandan ve yardım merkezinden cevap veren botlar |

<details>
<summary><b>Neler yapar, ayrıntılı</b></summary>

wizmoni, sistemlerinin üzerinde çalıştığı kaynakları izlemek ve yönetmek için kendi sunucunda çalışan bir konsoldur. Metriklerini toplar, gördüğünü açıklar, ölçümlere göre kurallar ve flow'larla aksiyon alır ve istediğin an Claude'a sistem hakkında soru sorup yanıtıyla aynı ekrandan harekete geçmeni sağlar.

Tek bir teknolojiye bağlı değildir: her kaynak rolü olan bir türdür (mesaj hub'ı, servis, depo ya da endpoint) ve harita, kurallar, kapasite modeli ve Claude'un bağlamı bu rolden türer. Bugünkü türler NATS sunucuları, worker'lar, API'ler, web uygulamaları, web sunucuları ve proxy'ler, ZITADEL, Redis, ClickHouse, PostgreSQL, HTTP/TCP endpoint'leri, makineler, sunucu cluster'ları ve ürün gruplarıdır; Google Cloud, Kubernetes, Docker ya da düz adresler üzerinde. Yeni bir teknoloji yeni bir türdür.

- **Her türden kaynak** — NATS sunucuları (stream'ler, consumer'lar, bağlantılar, JetStream depolaması), Cloud Run, Kubernetes ya da Docker üzerindeki worker'lar ve API'ler (instance'lar, kullanım, istek hızı, p50/p95/p99 gecikme, hata oranı), Next.js ve React siteleri gibi web uygulamaları (sayfalar, hız, güvenlik başlıkları, sürümler), nginx, Traefik, Caddy, HAProxy ve Envoy gibi web sunucuları ve proxy'ler (istekler, hatalar, upstream'ler, sertifikalar), ZITADEL (girişler, olaylar, politikalar, projeksiyonlar), kendi kurduğun ya da Memorystore Redis (bellek, isabet oranı, komutlar, kalıcılık, replikasyon), ClickHouse (sorgular, insert'ler, part'lar, merge'ler, replikasyon, diskler), PostgreSQL (transaction'lar, önbellek isabeti, bağlantılar, kilitler, wraparound, replikasyon ve slot'lar, en ağır tablolar ve sorgular) ve HTTP/TCP endpoint'leri (gecikme, durum, gövde, sertifika süresi). NATS, Redis ya da ClickHouse sunucularından oluşan bir cluster tek bir kaynaktır; üyelerin birlikte tuttuğu bir kez sayılır; ürün grubu ise veritabanıyla ZITADEL gibi, bir ürünün parçalarını bir arada gösterir.
- **Canlı izleme ve geçmiş** — her kaynağın değişen metrikleri, kaynakların birbirini nasıl beslediğini ve çağırdığını gösteren hareketli bir harita ve ham, dakikalık ve saatlik katmanlarda 15 dakikadan bir yıla geçmiş.
- **Sunucuya sor, loglarını oku** — Sorgu Gezgini her kaynağa, türünün ve altyapısının yanıtlayabildiklerini sorar: NATS stream'leri ve mesajları, Redis anahtarları, salt okunur ClickHouse ve PostgreSQL SQL'i, oturumlar, kilitler ve sorgular, Cloud Run revizyonları, Kubernetes pod'ları, Docker container'ları; her satır eksiksiz açılır, kopyalanır ve kendi detayına götürür. Logs Explorer Cloud Logging, Kubernetes, Docker, ClickHouse ve PostgreSQL loglarını tek bir sorgu diliyle okur. Trafikleriyle revizyonlar ve her TLS adresinin sunduğu sertifikalar da yanlarında.
- **Bulgular** — erişilebilirlik, kapasite, performans, kalıcılık, güvenlik ve yapılandırma kuralları her toplamadan sonra çalışır; kanıt ve numaralı düzeltmelerle, proje bazında eşiklerle; bilerek yapılan yeniden denemeler hatadan ayrılır.
- **Sistem analizi ve kapasite** — akış dengesi, yollar, etki alanı, tek hata noktaları ve "bugünkü trafiğin iki katında ilk ne bozulur" gibi yük senaryoları; hepsi ölçülmüş değerlerden.
- **Metriklerden aksiyon** — aralık, (bir saat diliminde) cron, bulgu ya da dış tetikleyicili flow'lar, koşullar ve aksiyonlar: ölçekleme, otomatik ölçekleme, boyutlandırma, bildirim, webhook, yedek; dry run ve bekleme süresi. Aynı aksiyonlar her kaynakta bir onayın arkasında, denetim kaydına yazılarak.
- **İstediğin an Claude** — bir proje konuşmasında ya da herhangi bir bulgu, kaynak ya da analizden sistem hakkında sor; her zaman en güncel ölçümlerle. Yanıtlar öncelik sırasına konmuş aksiyonlar olarak gelir, wizmoni'nin yapabildikleri işaretlenir. Claude yeni bulguları kendiliğinden analiz edebilir ve projeyi düzenli olarak gözden geçirebilir; iyi yanıtlar bir sonraki seferi çağrı yapmadan yanıtlayan kayıtlı çözümler olarak saklanır. Anthropic API, sunucudaki Claude Code ya da herkesin kendi eşleştirilmiş makinesindeki Claude Code üzerinden; model her çağrıda seçilir. Görsel, PDF ve belge ekleyebilirsin; karşılığında dosya, grafik ve diyagram gelir.
- **Yedekler** — NATS stream'leri, Redis RDB kopyaları ve Memorystore dışa aktarımları, ClickHouse dışa aktarımları ve yerel yedekleri, PostgreSQL dökümleri, ZITADEL dışa aktarımları, web sunucusu yapılandırmaları, bütün ürün grupları ve platform tanımları bir klasöre, Cloud Storage'a ya da bir SFTP sunucusuna: çıkmadan önce şifrelenir, vardığı yerde doğrulanır, 3-2-1 için kopyalanır, günlük, haftalık ve aylık saklanır, yalnızca `openssl` ile açılır, her biri kendi geri yükleme komutlarıyla. Compute Engine disk snapshot'ları.
- **Olaylar ve nöbet** — ilişkili bulgular sahibi, zaman çizelgesi ve olası kökü olan tek bir olayda toplanır; tek tıkla akış çalıştıran runbook'lar; gürültüye karşı susturmalar, bakım pencereleri ve deploy toleransı; biri üstlenene kadar kişileri e-postayla ya da PagerDuty ve Opsgenie üzerinden çağıran nöbet rotasyonları ve eskalasyon politikaları; Claude'un taslağını yazdığı postmortem'ler.
- **Güvenilirlik ve izler** — hata bütçeli ve çok pencereli yanma hızı alarmlı SLO'lar; gizli değerli ve değer çıkaran çok adımlı HTTP, TCP/TLS ve DNS sentetik kontrolleri; eşleşen log satırlarını alarmlı metriklere çeviren log sayaçları; algılanan revizyonlar, CI bildirimleri ve notlarla beslenen, grafiklere ve olaylara işlenen bir deploy zaman çizelgesi; bütün iz örneklemeli, servis başına istek, hata ve gecikme serili ve şelale görünümlü OTLP/HTTP üzerinden OpenTelemetry izleri.
- **Planlama** — eğilim ve günlük ya da haftalık desenle her sınıra ne zaman ulaşılacağını tarihleyen ve önceden uyaran tahminler; günde 50 milyon mesaj gibi büyüme hedefleri için tarihli bir büyüme takvimiyle ya olursa senaryoları; elle ya da CI'dan içe aktarılan, instance başına kapasiteyi ölçüp modele besleyen k6 yük testleri; hipotezli, koruma sınırlı, otomatik geri almalı ve kararlı kaos deneyleri; ve kaynak başına, bildirilen davranış ve kaos kanıtıyla, çökerse neyin durduğu.
- **Maliyetler** — BigQuery'deki Google Cloud fatura dışa aktarımından kaynak, hizmet ve SKU başına günlük, haftalık ve aylık maliyet, faturası olmayan sunucular için girilen fiyatlar; proje, kaynak ya da hizmet için aylık bütçeler, her eşikte ve ay sonu tahmininde uyarı, olağan dışı günde uyarı; hedef hacimde projeksiyonla 1.000 mesaj başına maliyet; ve tasarruf: bağlı olmayan diskler, kullanılmayan dış IP'ler, uzun süredir durmuş VM'ler ve gereğinden büyük servisler, her birinin tuttuğu tutarla.
- **Güvenlik** — her kaynağın, türüne ve OWASP Top 10'a göre seçilen 60 kontrolle hızlı, standart ya da derin, kendi takviminle taranması; loglarda bulunan saldırılar, botlar ve sızma girişimleri, adreslerinin elle, bir flow'la ya da Google Cloud üzerinden engellenmesi; Claude'dan da alabileceğin, önce ne yapılacağını söyleyen bir plan; güvenlik duvarı kurallarının internete açtığı yönetim portları; saklanan her anahtarın, sertifikanın ve token'ın yaşı ve bitiş tarihi, veri alım token'ı yenileme ve adım adım servis hesabı anahtarı değiştirme; proje başına roller ve yalnızca üyelere açık projeler; Google Workspace ya da herhangi bir OpenID Connect sağlayıcısıyla tek oturum açma; ve Cloud Storage'a, BigQuery'ye, bir webhook'a, Splunk'a ya da syslog'a kopyalanan denetim kaydı.
- **Panolar, kayıtlı görünümler ve arama** — metrik grafikleri, eşikli tek değerler, bulgular, olaylar, SLO'lar, kontroller, kaynak sağlığı, bütçeler ve notlardan oluşan, hazır bir panoyla başlayıp fareyle ya da klavyeyle düzenlenen sürükle-bırak panolar; bir sayfayı filtreleri ve sekmeleriyle hatırlayan, projeyle paylaşılan ya da kenar çubuğuna sabitlenen kayıtlı görünümler; açabildiğin her projede komutlarla birlikte ⌘K araması.
- **Durum sayfası ve telefonda nöbet** — kontrollerden, SLO'lardan ve kaynaklardan oluşan; günlük erişilebilirlik çubukları, herkese açık olaylar ve bakımlar, Atom akışı ve JSON sunan proje başına herkese açık bir durum sayfası; üstlenmek, çözmek ve susturmak için uygulama olarak yüklenebilen bir telefon nöbet görünümü.
- **Bildirimler** — uygulama içi gelen kutusu ve Slack'e, imzalı webhook'lara, PagerDuty'ye, Opsgenie'ye ve e-postaya giden, önem derecesi ve tür filtreli kanallar; düzeltme ya da Claude'un planı mesajın içinde.
- **Bulut ve şirket içi** — Google Cloud, Docker ve Kubernetes sağlayıcıları; özel CA'lar ve karşılıklı TLS, token'lar, NKey'ler ve `.creds`, izlemenin önünde vekiller, TLS üzerinden Docker.
- **Sana göre biçimlenir** — bütün konsol için yedi tema; her birinin koyu ve açık hâli vardır ve yalnızca renkleri değil, menünün yerini, yazı tipini, yoğunluğu ve biçimleri de değiştirir. Kendi markan, Türkçe ve İngilizce, 200'den fazla tekil yetkisi rol, kişi ya da proje bazında değiştirilebilen altı rol, davetler ve denetim. Telemetri yok.
- **Teslimat** — GitHub Actions, GitLab CI, Cloud Build ve Argo CD tek yerde: pull request'ler, canlı çalıştırma logları, ulaştıkları sunuculara bağlı deploy'lar ve geri almalar; adım adım, zamanlanmış ya da filonun bir kısmına çalışan deploy flow'ları ve bir sürümün neyi değiştirdiğine dair Claude incelemesi.
- **Ortamlar ve gizli değerler** — her ortamın ayarları ve gizli değerleri tek yerde; yan yana karşılaştırılır, önizlendikten sonra GitHub'a, GitLab'a, Cloud Run'a, Kubernetes'e, Docker'a ya da bir `.env` dosyasına gönderilir. wizmoni'de şifreli durur ya da Google Secret Manager'da veya Vault'ta tutulur; sürümleri, yenileme hatırlatmaları, onayları ve elle değiştirilen değerler için denetimi vardır.
- **On-prem müşteriler** — ürününün, senin erişemediğin sunuculardaki lisansları, sürümleri ve yükseltmeleri: sunucunun bağlantı olmadan doğruladığı imzalı lisanslar; CI'ında imzalanan ve önce pilot müşterilere açılan sürümler; müşterinin tek komutla yaptığı, onayladığı bakım penceresinde kendiliğinden başlayan ya da kapalı ağa USB bellekle taşınan yükseltmeler. Sunucular sorar; wizmoni onlara hiç bağlanmaz.
- **Uzaktan erişim** — müşterinin izniyle onun sunucusunu da kendi sunucuların gibi gör ve yönet: ölçümler, loglar, sorgular, yeniden başlatma ve ayarlar. Nelere ve ne zamana kadar izin verildiğine müşteri karar verir, parolalar onun sunucusunda kalır, yapılan her şey oradaki kayda yazılır.
- **İşler ve testler** — her Cloud Run job ya da Kubernetes CronJob çalıştırması logları ile; hemen çalıştır, durdur ya da duraklat. Kod yazmadan kurulan testler: smoke, API regresyon, sözleşme, yük ve protokol kontrolleri ve kaos deneyleri, varsayılan olarak sandbox'ta.
- **Botlar ve yardım merkezi** — kendi adı, rolü, bilgi bankası ve proje erişimi olan, istersen yalnızca anlatarak kurduğun, Slack'te, WhatsApp'ta ve Google Meet'te (toplantı notları ve aksiyon planlarıyla) insanların yazdığı dilde cevap veren asistanlar; harita üzerinde ya da anlatarak kurduğun, düğmeler, listeler, kartlar, formlar, şablonlar ve kendi sistemlerine isteklerle ilerleyen, telefonda gerçek mesajlarla denenen, takvimle çalışan ve Claude'un anlatıp geliştirdiği WhatsApp akışları; dosyaya kaydedilip taşınabilen botlar; ve müşteri botlarının cevap verdiği, kendi alan adında çalışabilen çok dilli herkese açık bir yardım merkezi.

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
sudo docker run --rm --entrypoint cat chesswizard07/wizmoni:0.1.0-beta.19 /opt/wizmoni/deploy/install.sh > install.sh
```

```bash
sudo sh install.sh --version 0.1.0-beta.19 --owner-email sen@ornek.com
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

Apache License 2.0 — bkz. [LICENSE](LICENSE).

# Değişiklikler

Her sürümün getirdikleri, en yenisi önce. Her sürümün imajı Docker Hub'da [`chesswizard07/wizmoni`](https://hub.docker.com/r/chesswizard07/wizmoni) olarak durur; `sh install.sh --version <sürüm>` ile yükseltilir ([Sunucuda çalıştırmak](docs/tr/15-docker.md#güncellemeler)).

[English](CHANGELOG.md)

## 0.1.0-beta.5

### Yeni

- **Sorgu widget'ları** — Query Explorer'daki herhangi bir sorunun cevabını, PostgreSQL ve ClickHouse'ta salt okunur SQL dahil, panoya tablo, sayı ya da çizgi, çubuk veya pasta grafik olarak koy. SQL düzenleyici veritabanlarını, tabloları ve sütunları önerir; sütunlar sıralanabilir, yeniden adlandırılabilir ve gizlenebilir; uzun değerler tam açılır; `{{from}}` ve `{{to}}` panonun zaman aralığını izler; Claude da panoları bunlarla tasarlayabilir ([Panolar](docs/tr/32-dashboards-views-search.md#sorgu-widgetları)).
- **Pano paylaşımı** — şirket içine, listelenen ofis ya da VPN adreslerine veya herkese açık, yalnızca okunur bir bağlantı; süre sınırı, yeni bağlantı düğmesi ve isteğe bağlı özel alan adıyla ([Panoyu paylaşmak](docs/tr/32-dashboards-views-search.md#panoyu-paylaşmak)).
- **Raporlar** — panoyu PDF, Excel ya da CSV olarak indir, indirme bağlantılarıyla bir Slack kanalına gönder, her gün, hafta içi, her hafta ya da her ay zamanla ve gönderilen raporların geçmişini gör ([Raporlar](docs/tr/32-dashboards-views-search.md#raporlar)).
- **Rapor dönemleri** — bir rapor 366 güne kadar istenen tarihleri kapsayabilir; Bugün, Dün, Bu hafta, Geçen hafta, Bu ay ve Geçen ay tek tıkla seçilir; dışa aktarma adresi `startDate` ve `endDate` alır ([Rapor dönemi](docs/tr/32-dashboards-views-search.md#rapor-dönemi)).

### İyileşen

- **Pull request etki analizi** — okunması daha kolay, sekmeli bir pencere; Claude'un cevabı sığmadığında ya da bozuk geldiğinde analiz artık başarısız olmaz: daha düşük efor ya da daha kısa girdiyle üç kereye kadar yeniden dener.
- **Kurulum betiği** — şeması iki kez yazılmış (`https://https://…`) ya da şemasız bir `--url` örnekle reddedilir, `--domain` yalnızca alan adı alır; şeması iki kez yazılmış bir `WIZMONI_URL` bağlantılarda da düzeltilir.

### Düzeltilen

- Uygulama içi bildirimlerde olay bildirimleri olayın numarası ve başlığı yerine `{number}` ve `{title}` gösteriyordu; eski bildirimler de artık doğru görünür.

### Yükseltme notları

- İki veritabanı migration'ı açılışta kendiliğinden çalışır; önce yedek al.

## 0.1.0-beta.4

### Yeni

- **Olaylar ve nöbet** — ilişkili bulgular sahibi, zaman çizelgesi, runbook'ları ve postmortem'i olan tek bir olaya dönüşür; nöbet çizelgeleri, eskalasyon politikaları, susturmalar ve bakım pencereleri.
- **Daha fazla bildirim kanalı** — Slack'in yanında webhook, PagerDuty, Opsgenie ve e-posta.
- **Güvenilirlik** — hata bütçeli ve burn-rate alarmlı SLO'lar, sentetik kontroller, log sayaçları ve grafiklerde deploy zaman çizelgesi.
- **İzler** — OTLP/HTTP ile OpenTelemetry, servis başına istek, hata ve gecikme serileri, her iz için şelale görünümü.
- **Planlama** — tahminler, what-if yük hedefleri, yük testleri ve kaos çalıştırmaları; hepsi ölçülmüş değerlerden.
- **Maliyetler** — kaynak başına günlük, haftalık ve aylık maliyet, bütçeler, 1.000 mesaj başına maliyet ve kullanılmadan ödenenler; Google Cloud faturasından ya da girilen fiyatlardan.
- **Güvenlik** — açık yönetim portları, anahtar, sertifika ve token'ların yaşı ve bitiş tarihi, proje rolleri, tek oturum açma (Google Workspace, OpenID Connect) ve denetim kaydı dışa aktarımı.
- **Panolar, kayıtlı görünümler ve arama** — kendi panolarınız, filtreleriyle kaydedilen sayfalar ve komutlu ⌘K araması.
- **Durum sayfası ve mobil nöbet** — temalı, yerleşimli ve özel alan adlı herkese açık durum sayfası; telefona kurulabilen `/oncall` görünümü.
- **Teslimat** — canlı iş loglarıyla GitHub pipeline'ları, wizmoni'den deploy ve onaylar, tag deploy'ları, her deploy'dan sonra 30 dakikalık regresyon izleme; inceleme, birleştirme, geçmiş ve Claude etki analiziyle pull request'ler.
- **CI/CD'de Claude** — Claude başarısız bir çalıştırmayı loglarından açıklar ve düzeltme önerir; workflow stüdyosu workflow dosyalarını yazar, denetler ve pull request olarak kaydeder; conflict çözücü çakışan pull request'leri adım adım birleştirir, istenirse Claude önerir.
- **Süreç başına Claude** — her proje her süreç için (sohbet, analizler, teslimat ve diğerleri) Claude modelini ve eforunu seçer.
- **İş çalıştırmaları** — Cloud Run job'ları ve Kubernetes CronJob'ları Çalıştırmalar sekmesi kazanır: çalıştırmalar, görevler, loglar, şimdi çalıştırma, durdurma ve duraklatma.

### İyileşen

- **Yükleme** — sekme geçişleri, kenar menü geçişleri ve her sayfa, eski sayfada donmak yerine tıklandığı anda skeleton ve ince bir ilerleme çubuğu gösterir.
- **Şifre alanları** — her şifre ve secret alanında değeri gösterip gizleyen bir göz düğmesi var.

### Yükseltme notları

- On dört veritabanı migration'ı açılışta kendiliğinden çalışır; önce yedek alın.
- Teslimat bir GitHub token'ı ister: Contents, Workflows, Actions ve Pull requests (okuma ve yazma) ile Metadata izinli fine-grained ya da `repo` ve `workflow` kapsamlı classic ([Teslimat](docs/tr/34-delivery.md)).
- Maliyetlerde gerçek harcama için BigQuery'de Cloud Billing ayrıntılı dışa aktarımı gerekir ([Maliyetler](docs/tr/30-costs.md)).

## 0.1.0-beta.3

### Yeni

- **PostgreSQL kaynakları** — transaction'lar, önbellek isabeti, bağlantılar, kilitler, wraparound, replikasyon ve slot'lar, en ağır tablolar ve sorgular; 15 kural; sürümü, rolü, TLS'i ve `pg_monitor` yetkisini bildiren bir bağlantı testi.
- **ClickHouse kaynakları** — sorgular, insert'ler, part'lar, merge'ler, replikasyon, diskler ve bellek, kendi kurallarıyla.
- **Cluster'lar** — NATS, Redis ya da ClickHouse sunucuları tek bir kaynakta: quorum, lider, split brain ve replika kuralları, yük bir kez sayılır.
- **Server Query Explorer** — her kaynağa türünün ve altyapısının yanıtlayabildiklerini sor; ClickHouse ve PostgreSQL için salt okunur SQL dahil.
- **Explorer'da satır detayı** — her satır eksiksiz açılır, her değer kopyalanır ve satır kendi detayına götürür (bir oturum, bir sorgu, bir ayar).
- **Logs Explorer** — Cloud Logging, Kubernetes, Docker, ClickHouse ve PostgreSQL logları tek bir sorgu diliyle, cluster üyeleri arasında birleştirilmiş.
- **Revizyonlar ve trafik** — bir servisin yayındaki revizyonları ve trafik dağılımı; değişiklikler aynı ekrandan, önce denetlenerek.
- **Sertifikalar** — bir kaynağın her TLS adresi bitiş tarihi, zinciri ve gücüyle; bunlar için kurallar.
- **Her veri deposu için yedek** — NATS stream'leri ve disk snapshot'larının yanında Redis RDB kopyaları, Memorystore dışa aktarımları, ClickHouse dışa aktarımları ve yerel yedekleri, PostgreSQL dökümleri ve platform tanımları.
- **Tahminler** — NATS depolamasının ve Redis belleğinin mevcut hızla ne zaman biteceği.
- **Düzenlenebilir harita** — topoloji haritasındaki kartları taşı; konumlar proje başına saklanır.

### İyileştirmeler

- **Yedekleme politikaları** — kaynak listesi yedeklenecek bir şeyi olan her kaynağı türe göre gruplu gösterir; ipuçları seçilen stratejiye göre değişir.
- **Kaynak kartları ve genel bakış** — ClickHouse, PostgreSQL ve cluster kartları kendi değerlerini gösterir.
- **Asistan** — ClickHouse, PostgreSQL ve cluster'ları tanır; yanıtlayabildiği Explorer ve Logs sorularına bağlantı verir.
- **İmaj** — PostgreSQL 17 istemcisini (`pg_dump`, `pg_dumpall`) taşır.

### Yükseltme notları

- Bir veritabanı migration'ı açılışta kendiliğinden çalışır.
- İsteğe bağlı: `PG_DUMP_BIN` ve `PG_DUMPALL_BIN`, 17'den yeni sunucular için daha yeni bir PostgreSQL istemcisini gösterir.

## 0.1.0-beta.2

### Yeni

- **Bir yol altında çalışmak** — `WIZMONI_BASE_PATH` (kurulumda `--base-path`, `--bind`, `--url`) konsolu başka uygulamalarla paylaşılan bir nginx arkasında `/wizmoni` gibi bir yolda çalıştırır; açılışta ayarlanır, yeniden derleme gerekmez.

### İyileştirmeler

- **Kurulum rehberleri** — Docker Hub'dan Debian ya da Ubuntu, Windows ve macOS'ta adım adım.

## 0.1.0-beta.1

### Yeni

- **İlk açık imaj** — `linux/amd64` ve `linux/arm64`, içinde kendi PostgreSQL'i, Linux, macOS ve Windows için kurulum betikleri.
- **Kaynaklar** — NATS sunucuları, Cloud Run, Kubernetes ya da Docker üzerindeki worker'lar ve API'ler, Redis (kendi kurduğun ya da Memorystore) ve HTTP/TCP endpoint'leri.
- **Bulgular, sistem analizi ve kapasite** — kanıt ve düzeltmeli kurallar, akış dengesi, etki alanı ve yük senaryoları.
- **Flow'lar, yedekler ve bildirimler** — metriklerden aksiyon, NATS stream yedekleri ve disk snapshot'ları, gelen kutusu ve Slack.
- **Claude** — sisteme dair soruları en güncel ölçümlerle Anthropic API ya da Claude Code üzerinden sor.

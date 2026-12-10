# Değişiklikler

Her sürümün getirdikleri, en yenisi önce. Her sürümün imajı Docker Hub'da [`chesswizard07/wizmoni`](https://hub.docker.com/r/chesswizard07/wizmoni) olarak durur; `sh install.sh --version <sürüm>` ile yükseltilir ([Sunucuda çalıştırmak](docs/tr/15-docker.md#güncellemeler)).

[English](CHANGELOG.md)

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

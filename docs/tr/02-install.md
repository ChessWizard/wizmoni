<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/02-install.md)
<!-- /nav -->

# Kurulum ve çalıştırma

wizmoni'yi geliştirme için birkaç dakikada yerelde ya da bir sunucuda tek container olarak çalıştır.

## Gereksinimler

- Node.js 20.9 ya da üstü (22 önerilir) ve npm.
- PostgreSQL 15 ya da üstü. `docker-compose.dev.yml` bir tane sağlar.
- İsteğe bağlı: stream yedekleri ve subject listesi için `nats` CLI, Docker worker'ları için Docker, asistan için Claude Code ya da bir Anthropic API anahtarı.

## Yerel geliştirme

```bash
docker compose -f docker-compose.dev.yml up -d
```

Bu, 55432 portunda PostgreSQL'i ve JetStream'i açık bir NATS sunucusunu 14222 (istemciler) ve 18222 (izleme) portlarında, her biri kendi volume'unda başlatır.

```bash
cp .env.example .env
```

`.env` içinde `AUTH_SECRET` değerini ayarla (`openssl rand -base64 48` ile üret). İlk sahibi açılışta oluşturmak için isteğe bağlı olarak `OWNER_EMAIL`, `OWNER_NAME` ve `OWNER_PASSWORD` değerlerini gir; aksi halde giriş sayfası onu oluşturmayı önerir.

```bash
npm install
```

```bash
npm run db:migrate
```

```bash
npm run dev
```

http://localhost:3200 adresini aç ve giriş yap.

## Demo trafiği

```bash
npm run demo:nats
```

Demo bir sipariş akışıdır: geliştirme NATS'ında dört stream (`INTAKE`, `ORDERS`, `AUDIT`, `ORDERS_DLQ`) oluşturur ve üzerlerinde intake worker'ları, fulfiller'lar ve bir audit yazıcı çalıştırır; her üç dakikada bir trafik patlaması olur ve sipariş kalemlerinin küçük bir kısmı dead-letter stream'inde biter. Seçenekler için `npm run demo:nats -- --help`. Bir NATS kaynağı olarak `nats://localhost:14222` ve izleme için `http://localhost:18222` ekle; `intake`, `fulfiller` ve `audit-writer` adlı worker'ları `intake-*`, `fulfiller-*` ve `audit-writer-*` bağlantı adlarıyla tanımla.

## Ortam değişkenleri

| Değişken | Anlamı |
|---|---|
| `DATABASE_URL` | PostgreSQL bağlantı adresi. |
| `AUTH_SECRET` | Oturumları imzalar ve saklanan her gizli bilgiyi şifreler. Sakla; değişirse saklanan gizli bilgiler okunamaz. |
| `OWNER_EMAIL`, `OWNER_NAME`, `OWNER_PASSWORD` | İlk sahip; hiç kullanıcı yokken bir kez oluşturulur. |
| `WIZMONI_HOME` | Yerel yedekler ve asistanın çalışma klasörü için klasör. Varsayılan `./.wizmoni`. |
| `WIZMONI_URL` | İnsanların wizmoni'yi açtığı adres; mesajlardaki bağlantılar, çağrılardaki üstlenme bağlantıları, flow tetikleme URL'leri, tek oturum açmanın dönüş adresi ve herkese açık durum sayfasının adresi ile akış bağlantıları için kullanılır. Verilmezse mesajlarda düğme, çağrılarda üstlenme bağlantısı olmaz; durum sayfasının adresi de konsolun çalıştığı adrese göre göreli gösterilir. |
| `WIZMONI_BASE_PATH` | Paylaşılan bir proxy arkasında wizmoni'nin sunulduğu yol, örneğin `/wizmoni`; kök için boş. Burada derleme sırasında, imajda başlangıçta okunur. |
| `WIZMONI_JOBS` | `on` (varsayılan) toplayıcıları, kuralları, flow'ları, yedekleri ve saklama işini çalıştırır. Ek instance'larda `off` yap. |
| `WIZMONI_METRICS_ENGINE` | `auto` (varsayılan) sunucuda varsa metrik geçmişi için TimescaleDB'yi, yoksa düz PostgreSQL'i kullanır; seçmek için `postgres` ya da `timescaledb`. Yalnızca metrik deposu kurulurken bir kez okunur. |
| `WIZMONI_SECURE_COOKIES` | HTTPS üzerinden sunulurken `true`. |
| `ANTHROPIC_API_KEY` | İsteğe bağlı; Ayarlar'da saklanan anahtar önceliklidir. |
| `WIZMONI_GATEWAY_API_URL`, `WIZMONI_GATEWAY_API_VERSION` | İsteğe bağlı; Gateway üzerinden bağlanan WhatsApp numaralarının kullandığı Gateway API adresi ve sürümü. Varsayılanlar `https://api.gateway.connexease.com` ve `v1`. Gateway yeni bir adres ya da sürüm yayımladığında bunları ayarlayıp wizmoni'yi yeniden başlatın; numaraları yeniden bağlamak gerekmez. |
| `WIZMONI_EMBED_AUTO_DOWNLOAD`, `WIZMONI_MODELS_DIR`, `WIZMONI_EMBED_MODEL_URL` | İsteğe bağlı; [anlamsal arama](40-semantic-search.md)nın yerel embedding modeli. `true` modeli açılışta indirir (aksi halde yalnızca ayarlardan), tutulduğu klasör (varsayılan `WIZMONI_HOME` altında `models`) ve indirileceği ayna. |
| `WIZMONI_SOURCES_ALLOW_PRIVATE` | İsteğe bağlı; `true` botların özel ağlardaki dış kaynakları okumasına izin verir ([Dış kaynaklar](38-bots.md)). Loopback, link-local ve bulut metadata adresleri yine reddedilir. |
| `CLAUDE_BIN`, `NATS_BIN`, `DOCKER_BIN`, `PG_DUMP_BIN`, `PG_DUMPALL_BIN` | `PATH` yanlış programı bulduğunda ya da kurulu istemciden yeni PostgreSQL sunucuları için daha yeni bir `pg_dump` ve `pg_dumpall` gerektiğinde isteğe bağlı tam yollar. |

## Üretim

```bash
npm run build
```

```bash
npm start
```

Ya da yayınlanan imajı Linux, macOS ya da Windows'ta [Sunucuda çalıştırmak](15-docker.md) bölümündeki gibi çalıştır.

<!-- foot -->
← Önceki: [Genel bakış](01-overview.md) · [Dokümantasyon](README.md) · Sonraki: [Projeler ve kaynaklar](03-projects-resources.md) →
<!-- /foot -->

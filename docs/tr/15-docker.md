<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/15-docker.md)
<!-- /nav -->

# Sunucuda çalıştırmak

Yayınlanan imaj konsolu, arka plan işlerini, SDK için [API sunucusunu](#api-sunucusu), `nats` CLI'ını, Compose'lu Docker CLI'ını, SFTP yedek hedefleri için `sftp` ve `ssh-keyscan`'i, PostgreSQL yedekleri için PostgreSQL 17 istemcisini (`pg_dump`, `pg_dumpall`) ve kendi veritabanını göstermediğin sürece PostgreSQL 17'yi taşır. Tek etiket hem `linux/amd64` hem `linux/arm64` içerir; aynı komut bir Debian sunucusunda, bir Mac'te ve bir Windows makinesinde çalışır.

## Docker Hub'daki imaj

İmaj [hub.docker.com/r/chesswizard07/wizmoni](https://hub.docker.com/r/chesswizard07/wizmoni) adresinde `chesswizard07/wizmoni` adıyla yayınlanır. **Tags** sekmesi her sürümü listeler; bu sayfadaki örnekler `0.1.0-beta.11`'yi kullanır. Kalıcı bir makinede bir sürümü sabitle ve daha yenisine ne zaman geçeceğine sen karar ver (bkz. [Güncellemeler](#güncellemeler)); `latest` en yeni sürümdür, `edge` ana branch'i izler ve yalnızca denemek içindir.

```bash
docker pull chesswizard07/wizmoni:0.1.0-beta.11
```

## Nerede çalışır

| Makine | Container'ı ne çalıştırır |
|---|---|
| Debian, Ubuntu ve diğer Linux sunucular, x86-64 ya da ARM64 | Compose eklentili Docker Engine |
| macOS, Intel ya da Apple silicon | Docker Desktop, OrbStack ya da Colima |
| Windows 10 ve 11 | WSL 2 altyapılı Docker Desktop, Linux containers modunda |
| Windows Server | Bir WSL 2 dağıtımı (Debian ya da Ubuntu) içinde Docker Engine, sonra Linux adımları |

İmaj bir Linux imajıdır: Docker Desktop'ın Windows containers modu onu çalıştıramaz. 32 bit ARM desteklenmez. Docker, makinenin işlemcisine uygun olanı kendisi indirir.

## Tek komutla denemek

```bash
docker run -d --name wizmoni --restart unless-stopped -p 3200:3200 -v wizmoni-data:/data chesswizard07/wizmoni:latest
```

Aynı satır Linux kabuğunda, macOS Terminal'de, PowerShell'de ve Windows komut isteminde çalışır. http://localhost:3200 adresini (ya da sunucunun adresini) aç ve sahip hesabını oluştur. İlk açılışta container `/data/auth-secret` içine bir `AUTH_SECRET` üretir, veritabanını `/data/postgres` altında hazırlar, migration'ları uygular ve başlar; sağlık kontrolü saniyeler içinde healthy olur.

Kalıcı bir makine için bunun yerine aşağıda sistemine uyan adımları izle: kurulum betiği sürümü sabitler, ayarları tek dosyada tutar, sahip hesabını oluşturur ve güncellemeyi tek komuta indirir.

## Debian ya da Ubuntu, adım adım

Bu adımlar bir Linux sunucuya SSH ile kurar. `sudo` çalıştırabilen bir kullanıcı gerekir.

**1. Compose'lu Docker Engine'i kur.** Docker'ın kendi apt deposundan gelir; Debian'ın `docker.io` paketinde Compose v2 yoktur. `docker compose version` zaten yanıt veriyorsa bu adımı atla.

```bash
sudo apt-get update && sudo apt-get install -y ca-certificates curl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | sudo tee /etc/apt/sources.list.d/docker.list
sudo apt-get update && sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
```

Ubuntu'da iki adreste de `debian` yerine `ubuntu` yaz. Kontrol et:

```bash
sudo docker compose version
```

**2. Kurulum betiğini imajdan çıkar.**

```bash
sudo docker run --rm --entrypoint cat chesswizard07/wizmoni:0.1.0-beta.11 /opt/wizmoni/deploy/install.sh > install.sh
```

**3. Çalıştır.** İlk sahibin e-postasını ver; parolayı sorar (en az 10 karakter).

```bash
sudo sh install.sh --version 0.1.0-beta.11 --owner-email sen@ornek.com
```

`/opt/wizmoni/compose.yaml` ve `/opt/wizmoni/.env` dosyalarını yazar, konsolu başlatır, healthy olana kadar bekler, sahip hesabını oluşturur ve adresi yazar. Adres varsayılan olarak `http://<sunucunun ilk IP'si>:3200` olur; insanlar bir adla bağlanıyorsa `--url http://wizmoni.ornek.com:3200`, HTTPS için `--domain wizmoni.ornek.com` ver (bkz. [HTTPS](#https)). Docker açılışta başladığı ve servis durdurulmadıkça yeniden başladığı için container'lar sunucuyla birlikte geri gelir.

**4. Kontrol et.**

```bash
curl -s http://localhost:3200/api/health
```

Yanıt `{"status":"ok"}` olur. Sonra yazılan adresi tarayıcıda aç ve [Kurulumdan sonra](#kurulumdan-sonra) ile devam et.

Docker, yayınladığı portları `ufw` kurallarının önünden geçirir. Konsolu yalnızca erişilmesi gereken yerden erişilebilir tut: bir bulut güvenlik duvarı, `--domain` (Caddy arkasında 127.0.0.1'e bağlar) ya da kendi proxy'nin arkasında `WIZMONI_BIND=127.0.0.1`.

Deponun bir kopyasındaki `deploy/install.sh` aynı dosyadır: sunucuya kopyala ve 1. adımı aynı çalıştırmada yapan `--install-docker`'ı ekle.

## Windows 10 ve 11, adım adım

**1. Docker Desktop'ı kur.** PowerShell'de ya da docker.com'daki kurulum dosyasıyla:

```powershell
winget install -e --id Docker.DockerDesktop
```

Docker Desktop WSL 2 kullanır. İsterse yönetici olarak açılmış bir PowerShell'de `wsl --install` çalıştır ve bilgisayarı yeniden başlat.

**2. Docker Desktop'ı bir kez başlat**, koşullarını kabul et ve Linux containers modunda bırak (varsayılan budur; bu moddayken sistem tepsisindeki menüde "Switch to Windows containers…" görünür). PowerShell'de kontrol et:

```powershell
docker version
```

`Server` altında `OS/Arch` değeri `linux/amd64` ya da `linux/arm64` olmalı.

**3. Kurulum betiğini imajdan çıkar.** PowerShell'de, dosyanın durmasını istediğin klasörde:

```powershell
docker run --rm --entrypoint cat chesswizard07/wizmoni:0.1.0-beta.11 /opt/wizmoni/deploy/install.ps1 > install.ps1
```

**4. Çalıştır.** Sahibin parolasını sorar.

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Version 0.1.0-beta.11 -OwnerEmail sen@ornek.com
```

Kurulum `%USERPROFILE%\wizmoni` klasörüne gider (`-Dir` ile seç) ve http://localhost:3200 adresinde açılır. Betik Windows PowerShell 5.1 ve PowerShell 7'de çalışır ve Linux betiğiyle aynı seçenekleri alır (bkz. [Kurulum seçenekleri](#kurulum-seçenekleri)). Docker Desktop'ı kendisi başlatırsa bir dakika bekle.

**5. Başkalarının bağlanmasına izin ver (isteğe bağlı).** 4. adımda `-Url http://<bilgisayar adı>:3200` ver ve portu yönetici olarak açılmış bir PowerShell'de izinli yap:

```powershell
New-NetFirewallRule -DisplayName "wizmoni" -Direction Inbound -Protocol TCP -LocalPort 3200 -Action Allow
```

wizmoni'nin yeniden başlatmadan sonra geri gelmesi için Docker Desktop'ın oturum açılınca başlamasına izin ver (varsayılan budur).

Windows Server'da bir Debian ya da Ubuntu dağıtımıyla WSL 2 kur, sonra onun içinde [Debian ya da Ubuntu, adım adım](#debian-ya-da-ubuntu-adım-adım) bölümünü izle.

## macOS, adım adım

**1. Bir container çalışma ortamı kur**: docker.com'dan Docker Desktop (Apple silicon ya da Intel olanı seç) ya da OrbStack (`brew install --cask orbstack`). Bir kez başlat, sonra Terminal'de kontrol et:

```bash
docker compose version
```

**2. Kurulum betiğini imajdan çıkar.**

```bash
docker run --rm --entrypoint cat chesswizard07/wizmoni:0.1.0-beta.11 /opt/wizmoni/deploy/install.sh > install.sh
```

**3. Çalıştır.** Sahibin parolasını sorar.

```bash
sh install.sh --version 0.1.0-beta.11 --owner-email sen@ornek.com
```

`sudo` olmadan kurulum `~/wizmoni` klasörüne gider ve http://localhost:3200 adresinde açılır. wizmoni'nin yeniden başlatmadan sonra geri gelmesi için Docker Desktop'ın ya da OrbStack'in oturum açılınca başlamasına izin ver.

## Kurulumdan sonra

Kurulum betiğinin yazdığı adresi aç ve sahibin e-postası ve parolasıyla giriş yap. Kurulum betiğine sahip verilmediyse ilk ekran **wizmoni'ye hoş geldin** olur: sahibi orada **Sahip hesabını oluştur** ile hemen oluştur, çünkü bir sahip olana kadar adrese ulaşan herkes oluşturabilir.

Sonra bu sırayla:

1. **Projeler → Yeni proje.** Bir proje tek bir sistemin kaynaklarını gruplar; örneğin Ödemeler. Bkz. [Projeler ve kaynaklar](03-projects-resources.md).
2. **Kaynaklar → Kaynak ekle.** Sistemin bağlı olduğu sunuculardan başla: izleme adresiyle (`http://<host>:8222`) bir NATS sunucusu ya da bir Redis gibi; sonra onları kullanan worker'ları ve API'leri, en son endpoint'leri ekle. Her tür [NATS'ı izlemek](04-nats.md) ve [Worker'lar, API'ler, endpoint'ler ve ilişkiler](05-workers-relations.md) sayfalarında anlatılır; [Bulut ve şirket içi](18-environments.md) wizmoni'nin çalıştığı yerden onlara nasıl ulaşılacağını gösterir.
3. **Genel bakış** ve **Topoloji** ilk toplamalardan sonra, bir dakika içinde dolar. **İçgörüler** bulguları, sistem analizini ve kapasiteyi gösterir ([Bulgular ve kurallar](06-findings-rules.md), [Kapasite ve sistem analizi](07-capacity.md)).
4. **Bildirimler.** Bulguların, olayların ve flow sonuçlarının insanlara ulaşması için bir kanal ekle (Slack, webhook, PagerDuty, Opsgenie ya da e-posta) ([Bildirimler ve kanallar](10-notifications.md)); nöbetçilerin çağrılabilmesi için **Ayarlar → E-posta**'yı kur ([Olaylar](26-incidents.md)).
5. **Ayarlar → Asistan.** Sisteme dair Claude'a soru sorabilmek ve bulguları analiz ettirebilmek için bir Anthropic API anahtarı ekle ya da Claude Code'lu bir makineyi eşleştir ([Claude asistanı](11-assistant.md)).
6. **Ayarlar → Kişiler.** Konsolu kullanacak kişileri rolleriyle ekle ([Ayarlar, kişiler ve güvenlik](12-settings-security.md)).

## Günlük komutlar

Bunları kurulum klasöründe çalıştır: Linux sunucuda `/opt/wizmoni` (`sudo` ile), Mac'te `~/wizmoni`, Windows'ta `%USERPROFILE%\wizmoni` (PowerShell'de `cd $env:USERPROFILE\wizmoni`).

| Amaç | Komut |
|---|---|
| Çalışıp çalışmadığını görmek | `docker compose ps` |
| Logları izlemek | `docker compose logs -f wizmoni` |
| Durdurmak, veri kalır | `docker compose stop` |
| Tekrar çalıştırmak | `docker compose start` |
| Konsolu yeniden başlatmak | `docker compose restart wizmoni` |
| Güncellemek, Linux ya da macOS | `sh install.sh --version <yeni sürüm>` (sunucuda `sudo` ile) |
| Güncellemek, Windows | `powershell -ExecutionPolicy Bypass -File .\install.ps1 -Version <yeni sürüm>` |
| Kaldırmak, veri kalır | `docker compose down` |

## Kurulum seçenekleri

| Linux, macOS | Windows | Etkisi |
|---|---|---|
| `--dir YOL` | `-Dir` | Kurulum klasörü: root iken `/opt/wizmoni`, değilse `~/wizmoni` |
| `--image AD` | `-Image` | İmaj deposu, varsayılan `chesswizard07/wizmoni` |
| `--version ETİKET` | `-Version` | Çalışacak etiket, örn. `0.1.0`; varsayılan `latest`, güncelleme mevcut olanı korur |
| `--port PORT` | `-Port` | Makinedeki port, varsayılan 3200 |
| `--url URL` | `-Url` | İnsanların açtığı adres; Slack bağlantılarında ve eşleştirme komutlarında kullanılır. `https://` ile başlayan bir adres güvenli çerezleri açar |
| `--base-path YOL` | `-BasePath` | Başka uygulamalarla paylaşılan bir proxy arkasında `/wizmoni` gibi bir yol altında sun; kök için `/` |
| `--bind ADRES` | `-Bind` | Portun yayınlandığı adres; aynı makinedeki bir proxy'nin arkasında `127.0.0.1` |
| `--domain AD` | `-Domain` | Bu alan adı için Caddy üzerinden HTTPS, sertifika Let's Encrypt'ten |
| `--database MOD` | `-Database` | `embedded` (varsayılan), `postgres`, `timescaledb` ya da `external` |
| `--database-url URL` | `-DatabaseUrl` | `external` için veritabanı |
| `--conversations YER` | `-Conversations` | `wizmoni` (varsayılan) ya da on milyonlarca mesaj için `clickhouse` ([Konuşmalar için ClickHouse](#konuşmalar-için-clickhouse)) |
| `--owner-email`, `--owner-name` | `-OwnerEmail`, `-OwnerName` | İlk sahip; parola sorulur ya da `WIZMONI_OWNER_PASSWORD`'den okunur |
| `--docker-socket` | `-DockerSocket` | wizmoni'nin bu makinedeki Docker container'larını okumasına ve ölçeklemesine izin verir |
| `--install-docker` | | Önce Docker Engine ve Compose'u kurar (Debian, Ubuntu) |
| `--no-start` | `-NoStart` | Dosyaları yazar, başlatmaz |
| `-y`, `--yes` | `-Yes` | Onay için durmaz |

Sahibin parolası hiçbir dosyaya yazılmaz: ilk container'a ortam değişkeniyle ulaşır, betik sahip oluşsun diye giriş sayfasını bir kez açar, sonra container'ı parolasız yeniden oluşturur. Sahip yoksa adresi ilk açan kişi bir sahip oluşturabilir; erişilebilir bir sunucuda ya `--owner-email` ver ya da sahibi hemen oluştur.

## Elle compose

Kurulum betikleri yalnızca senin de yazabileceğin dosyaları yazar. Kiti imajdan (ya da depodaki `deploy/` klasöründen) al:

```bash
mkdir wizmoni && cd wizmoni
for f in compose.yaml Caddyfile .env.example; do docker run --rm --entrypoint cat chesswizard07/wizmoni:latest /opt/wizmoni/deploy/$f > $f; done
cp .env.example .env
```

`.env`'i düzenle (her ayar içinde açıklanır), sonra:

```bash
docker compose up -d
```

Kendi değişikliklerin (ek volume'lar, kaynak sınırları, etiketler) yanındaki `compose.override.yaml` dosyasına gider; Compose onu kendiliğinden okur ve güncellemeler onu hiç değiştirmez.

## HTTPS

`--domain wizmoni.ornek.com` öne Caddy ekler: sertifikayı kendisi alır ve yeniler, konsolu 127.0.0.1'e bağlar, `WIZMONI_URL` ve `WIZMONI_SECURE_COOKIES` değerlerini ayarlar. Alan adının DNS kaydı sunucuyu göstermeli, 80 ve 443 portları açık olmalı. Elle: `.env` içinde `COMPOSE_PROFILES=https`, `WIZMONI_DOMAIN`, `WIZMONI_URL=https://...`, `WIZMONI_BIND=127.0.0.1` ve `WIZMONI_SECURE_COOKIES=true`.

Kendi proxy'nin (nginx, Traefik, bir yük dengeleyici) arkasında 3200 portuna yönlendir, proxy aynı makinedeyse `WIZMONI_BIND=127.0.0.1` tut, `WIZMONI_URL` ve `WIZMONI_SECURE_COOKIES=true` ayarla. Proxy 100 MB'lık yüklemeleri kabul etsin, çünkü insanlar Claude'a [dosya](11-assistant.md#dosyalar-grafikler-ve-çizimler) ekler ve [bot](38-bots.md#botu-yedeklemek-ve-taşımak) içe aktarır; nginx, `client_max_body_size` başka bir şey söylemedikçe yalnızca 1 MB kabul eder.

## Bir yol altında, nginx arkasında

Bir makine birden fazla uygulamayı her biri kendi yolunda sunuyorsa (`https://ornek.com/wizmoni` ile `https://ornek.com/baska` yan yana), wizmoni'ye yolunu ver. İmaj bu yolu container başlarken konsola yazar; yayınlanan imaj yeniden derlenmeden her yolda çalışır.

```bash
sudo sh install.sh --version 0.1.0-beta.11 --base-path /wizmoni --bind 127.0.0.1 --url https://ornek.com/wizmoni --owner-email sen@ornek.com
```

`--bind 127.0.0.1` 3200 portuna yalnızca bu makineden erişilmesini sağlar, böylece insanlar nginx üzerinden gelir; `https://` ile başlayan bir adres güvenli çerezleri açar. Elle aynısı `.env` içinde `WIZMONI_BASE_PATH=/wizmoni`, `WIZMONI_BIND=127.0.0.1`, `WIZMONI_URL=https://ornek.com/wizmoni` ve `WIZMONI_SECURE_COOKIES=true`, ardından `docker compose up -d`. Konsol sağlık kontrolüne `http://127.0.0.1:3200/wizmoni/api/health` adresinde yanıt verir, kökte hiçbir şeye yanıt vermez.

Sonra nginx'te o adresin `server` bloğuna:

```nginx
# Asistanın yanıtları akış olarak gelir: tampon yok, uzun zaman aşımı.
location ~ ^/wizmoni/api/(chat|bots/advice)/ {
    proxy_pass http://127.0.0.1:3200;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_read_timeout 1h;
}

location = /wizmoni {
    proxy_pass http://127.0.0.1:3200;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}

location /wizmoni/ {
    client_max_body_size 100m;
    proxy_pass http://127.0.0.1:3200;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

`proxy_pass` bir yol belirtmediği için nginx `/wizmoni/...` isteklerini olduğu gibi iletir. Değişikliği `sudo nginx -t && sudo systemctl reload nginx` ile denetle ve yükle. `Host` başlığı insanların açtığı adres olmalı; konsol başka bir adresten gönderilen formu reddeder. `client_max_body_size` insanların ne kadar yükleyebileceğidir: logo için 4 MB, dosyadan gelen bir bot için 32 MB, Claude'a verilen bir dosya için 90 MB. Hiçbir isteğin uzun süre açık kalması gerekmez: Claude'un 20 saniyeden uzun süren işleri (pano planlamak, pipeline teşhisi, pull request incelemesi ya da etki analizi, workflow taslağı, çakışma önerisi) sunucuda sürer ve tarayıcı yanıtı en çok 20 saniyelik turlarla alır; asistanın akışı da her 15 saniyede bir canlılık satırı gönderir. Bu yüzden nginx'in varsayılan 60 saniyelik zaman aşımı ve Cloudflare gibi bir proxy'nin 100 saniyesi yeterlidir. Yolu sonradan değiştirmek, `--base-path`'i (ya da `WIZMONI_BASE_PATH`'i) ve nginx bloklarını birlikte değiştirmek demektir; container yeni yolla yeniden oluşturulur.

## API sunucusu

[`@wizmoni/sdk`](47-api-sdk.md) ve kendi programlarının kullandığı API, imajın içindeki ikinci bir programdır. 3201 portunda cevap verir, konsolun veritabanını ve `AUTH_SECRET` değerini paylaşır; sen açana kadar kapalıdır.

**Konsolun container'ında**, en kolay yol: `.env` içinde `WIZMONI_API=on` yaz, sonra `docker compose up -d`. API durursa kendiliğinden yeniden başlar, konsol etkilenmez.

**Kendi container'larında**, yoğun trafik için. Bunun için yerleşik olandan başka bir veritabanı gerekir:

```bash
# .env
WIZMONI_API=off
COMPOSE_PROFILES=https,postgres,api
WIZMONI_API_UPSTREAM=api
```

```bash
docker compose up -d --scale api=3
```

Her kopya kendi başına çalışır; sınırlar, oturumlar ve yinelenen istekler veritabanı üzerinden ortaktır. Başka makinelerde ya da Kubernetes'te imajı `node api/server.mjs` komutu, `DATABASE_URL` ve konsolun `AUTH_SECRET` değeriyle çalıştır; canlılık ve hazır olma kontrollerini `/health` ve `/ready` yollarına gönder. Kopyaları konsolla birlikte güncelle; migration'ları konsol uygular.

| Ayar | Varsayılan | Etkisi |
|---|---|---|
| `WIZMONI_API` | `off` | `on` API'yi konsolun yanında çalıştırır |
| `WIZMONI_API_PORT` | boş | Konsolun yanındaki API'nin makinedeki portu; boşsa boştaki herhangi biri |
| `WIZMONI_API_PORTS` | boş | `api` profilinin container'ları için portlar, örneğin `3211-3219` |
| `WIZMONI_API_BIND` | `127.0.0.1` | Bu portların yayınlandığı adres |
| `WIZMONI_API_URL` | boş | API konsolun alan adında değilse dış adresi, örneğin `https://api.ornek.com` |
| `WIZMONI_API_TRUST_PROXY` | `off` | `X-Forwarded-For` yazan bir proxy'nin arkasında `on`; böylece sınırlar ve izin verilen adresler proxy'yi değil çağıranı görür |
| `WIZMONI_API_RATE` | `1200` | Her gizli anahtar için dakikadaki istek |
| `WIZMONI_API_LOG` | `on` | Her istek için, içeriği olmadan bir satır |

`https` profili alan adındaki `/v1` yolunu API'ye kendisi gönderir; yanında `WIZMONI_API_TRUST_PROXY=on` ayarla. Kendi nginx'inde, `WIZMONI_API_PORT=3201` ile:

```nginx
location /v1/ {
    client_max_body_size 110m;
    proxy_pass http://127.0.0.1:3201;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_read_timeout 1h;
}
```

Konsol bir yol altında sunulsa da `/v1` alan adının kökünde kalır. `WIZMONI_API_TRUST_PROXY=on` ayarını yalnızca her istek proxy üzerinden geliyorsa kullan: proxy yoksa herkes bu başlığı kendisi yazıp başka bir adresmiş gibi davranabilir.

## Veritabanı

| Seçim | Ne çalışır | Ne zaman |
|---|---|---|
| `embedded` | wizmoni container'ı içinde, `/data` volume'unda PostgreSQL 17 | Tek sunucu, en basit kurulum |
| `postgres` | Yanında bir `postgres:17-alpine` container'ı, parola üretilir | Veritabanını ayrıca yedeklemek ve ayarlamak istediğinde |
| `timescaledb` | Bir `timescale/timescaledb:latest-pg17` container'ı | Uzun metrik geçmişi: ham kayıtlar yaklaşık 4,5 kat, özetler 3 kat küçük |
| `external` | Hiçbir şey; `DATABASE_URL` senin sunucunu gösterir | Yönetilen veritabanları (Cloud SQL, RDS) ve mevcut kümeler |

İlk açılıştan önce seç: metrik deposu motorunu kurulurken seçer, sonradan değiştirmek boş bir veritabanıyla başlar (betik bunu yapmadan önce sorar). Kendine ait bir veritabanında konsol açılışta onu bir dakikaya kadar bekler. Yerleşik PostgreSQL'siz bir imaj için `--build-arg EMBEDDED_POSTGRES=false` ile derle. Bkz. [Veri nerede tutulur](16-data.md).

## Konuşmalar için ClickHouse

Botların konuşmaları wizmoni'nin veritabanında durur. On milyonlarca mesaj için eskileri ClickHouse'a taşıt:

```bash
sudo sh /opt/wizmoni/install.sh --conversations clickhouse
```

Windows'ta kurulum klasöründen `install.ps1 -Conversations clickhouse`. Yeni kurulumda da çalışan bir kurulumda da olur: konsolun yanında, parolası üretilmiş ve yalnızca diğer container'ların ulaşabildiği bir `clickhouse` container'ı başlar. Sonra onu **Saklama** altında bir bot için seç ([On milyonlarca mesaj](38-bots.md#on-milyonlarca-mesaj)). `--docker-socket` ile oradan tek tıkla da kurabilirsin.

- **Bellek:** `.env` içinde `CLICKHOUSE_MEMORY`, varsayılan olarak en fazla 4 GB. Hiçbir şey olmazken yaklaşık 100 MB kullanır.
- **Elle:** `COMPOSE_PROFILES`'a `clickhouse` ekle, `CLICKHOUSE_PASSWORD` (harf ve rakam) ile `WIZMONI_CONVERSATIONS_URL=http://wizmoni:<parola>@clickhouse:8123/wizmoni` değerlerini yaz, sonra `docker compose up -d`.
- **Geri dönmek:** önce onu kullanan her bot için **wizmoni'de** seçeneğini seç ve mesajların geri gelmesini bekle. Ardından `--conversations wizmoni` onu durdurur; volume kalır.

## Güncellemeler

```bash
sudo sh /opt/wizmoni/install.sh --version 0.2.0
```

Windows'ta kurulum klasöründen `install.ps1 -Version 0.2.0`. Elle: `.env` içinde `WIZMONI_VERSION`'ı değiştir, sonra `docker compose pull` ve `docker compose up -d`. Migration'lar her açılışta çalışır ve tekrar güvenlidir; yeni bir sürüm veritabanını taşıdıktan sonra eski sürüme dönmek desteklenmez, bu yüzden önce yedek al.

Yerleşik veritabanı PostgreSQL 17'de kalır. İleride bir imaj başka bir ana sürüme geçerse eski veri klasörünü açmayı reddeder ve bozmak yerine bunu söyler: veritabanını önceki imajla dök, yenisini boş başlat ve geri yükle.

## Yedekleme ve geri yükleme

`wizmoni_data` volume'u wizmoni'nin sahip olduğu her şeyi tutar; buna saklanan gizli bilgilerin okunması için gereken `auth-secret` de dahildir. Tutarlı bir kopya için konsolu kısa bir süre durdur:

```bash
docker compose stop wizmoni
docker run --rm --entrypoint tar -v wizmoni_data:/data -v "$PWD":/backup chesswizard07/wizmoni:latest czf /backup/wizmoni-data.tgz -C /data .
docker compose start wizmoni
```

Geri yükleme bunun tersidir: boş bir volume'a (`/data` içine `tar xzf`), sonra `docker compose up -d`. Durdurmadan yerleşik veritabanının SQL dökümü de olur: `docker compose exec -T wizmoni su-exec postgres pg_dump wizmoni > wizmoni.sql`; yanında `/data/auth-secret`'ın bir kopyasını sakla. `postgres` profiliyle o servisin veritabanını aynı yolla dök ve gizli anahtar için `wizmoni_data` volume'unu yedekle.

ClickHouse eski konuşmaları ayrı bir volume'da tutar: kurulum betiğiyle `wizmoni_clickhouse`, panelden `wizmoni-clickhouse`. Onu da container'ı durdurup yaklaşık aynı anda yedekle. Botlar bu sırada cevap vermeyi sürdürür, yeni gelenler oraya sonradan yazılır.

## Docker worker'ları

`--docker-socket` (ya da `compose.override.yaml`'daki soket satırı) `/var/run/docker.sock`'u bağlar. Container, uygulama kullanıcısını soketin sahibi olan gruba alır: Linux sunucuda `docker`, Docker Desktop'ta `root`. Container'ları okumak ya da worker'da yazan yola compose dosyası bağlandığında onları ölçeklemek için başka bir şey gerekmez. Soketi bağlamak wizmoni'ye makinenin Docker'ı üzerinde denetim verir; yalnızca bu isteniyorsa yap.

## Container içinde Claude Code

`--build-arg INSTALL_CLAUDE_CODE=true` ile derle ve `node` kullanıcısı için oturumu açık bir Claude Code ev klasörü bağla ya da bunun yerine anahtarla API motorunu kullan. Paylaşılan bir konsolda insanların kendi eşleştirilmiş makineleri genellikle daha iyi Claude Code'dur: kimsenin hesabı sunucuda durmaz. Eşleştirme komutlarında doğru adres yazsın diye `WIZMONI_URL`'i insanların wizmoni'ye ulaştığı adrese ayarla.

## Kubernetes

İmajı arka plan işleri için tek replikalı bir Deployment, bir Service ve `DATABASE_URL`'deki veritabanıyla çalıştır. Kümedeki worker'ları okuyup ölçekleyebilmesi için ona [Bulut ve şirket içi](18-environments.md) sayfasındaki `wizmoni` service account'unu ver.

## Birden fazla instance

Arka plan işleri bir kez çalışmalıdır. Bir instance'ta `WIZMONI_JOBS=on` bırak, diğerlerinde `off` yap; onlar yalnızca ekranları sunar. Aynı `DATABASE_URL` ve aynı `AUTH_SECRET` gerekir. Cloud Run'da işleri çalıştıran instance'ın en az bir instance'ı ve sürekli ayrılmış CPU'su olmalıdır.

## Derleme argümanları

| Argüman | Varsayılan | Etkisi |
|---|---|---|
| `EMBEDDED_POSTGRES` | `true` | PostgreSQL'i imaja dahil eder |
| `POSTGRES_MAJOR` | `17` | Yerleşik PostgreSQL'in ana sürümü |
| `INSTALL_DOCKER_CLI` | `true` | Docker worker'larını ölçeklemek için Compose'lu Docker CLI'ı dahil eder |
| `INSTALL_CLAUDE_CODE` | `false` | Asistanın Claude Code motoru için Claude Code'u dahil eder |
| `NODE_IMAGE` | `node:22-alpine3.24` | Temel imaj |
| `NATS_BOX_IMAGE` | `natsio/nats-box:0.20.2` | `nats` CLI'ının kopyalandığı yer |

İmajın derlenmesi ve yayınlanması [İmajları derlemek ve yayınlamak](19-images.md) sayfasında.

## Sağlık ve loglar

`GET /api/health`, veritabanına ulaşılabiliyorsa `{"status":"ok"}` döner; imajın sağlık kontrolü onu kullanır. `docker compose logs -f wizmoni` açılışı (gizli anahtar, veritabanı, migration'lar) ve konsolu gösterir; Docker container başına 10 MB'lık beş dosya tutar.

## Kaldırmak

Kurulum klasöründe `docker compose down` container'ları durdurur ve siler, veriyi korur; `docker compose down -v` volume'ları da, onlarla birlikte veriyi ve üretilen gizli anahtarı siler.

<!-- foot -->
← Önceki: [wizmoni üzerinde çalışmak](14-development.md) · [Dokümantasyon](README.md) · Sonraki: [Veri nerede tutulur](16-data.md) →
<!-- /foot -->

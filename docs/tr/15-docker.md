<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/15-docker.md)
<!-- /nav -->

# Sunucuda çalıştırmak

Yayınlanan imaj konsolu, arka plan işlerini, `nats` CLI'ını, Compose'lu Docker CLI'ını, SFTP yedek hedefleri için `sftp` ve `ssh-keyscan`'i ve kendi veritabanını göstermediğin sürece PostgreSQL 17'yi taşır. Tek etiket hem `linux/amd64` hem `linux/arm64` içerir; aynı komut bir Debian sunucusunda, bir Mac'te ve bir Windows makinesinde çalışır.

## Nerede çalışır

| Makine | Container'ı ne çalıştırır |
|---|---|
| Debian, Ubuntu ve diğer Linux sunucular, x86-64 ya da ARM64 | Compose eklentili Docker Engine |
| macOS, Intel ya da Apple silicon | Docker Desktop, OrbStack ya da Colima |
| Windows 10 ve 11 | WSL 2 altyapılı Docker Desktop, Linux containers modunda |
| Windows Server | Bir WSL 2 dağıtımı (Debian ya da Ubuntu) içinde Docker Engine, sonra Linux adımları |

İmaj bir Linux imajıdır: Docker Desktop'ın Windows containers modu onu çalıştıramaz. 32 bit ARM desteklenmez.

## Tek komut, her sistem

```bash
docker run -d --name wizmoni --restart unless-stopped -p 3200:3200 -v wizmoni-data:/data chesswizard07/wizmoni:latest
```

Aynı satır Linux kabuğunda, macOS Terminal'de, PowerShell'de ve Windows komut isteminde çalışır. http://localhost:3200 adresini (ya da sunucunun adresini) aç ve sahip hesabını oluştur. İlk açılışta container `/data/auth-secret` içine bir `AUTH_SECRET` üretir, veritabanını `/data/postgres` altında hazırlar, migration'ları uygular ve başlar; sağlık kontrolü saniyeler içinde healthy olur.

Kalıcı bir sunucu için aşağıdaki kurulum betiğini ya da compose'u kullan: sürümü sabitler, ayarları tek dosyada tutar ve güncellemeyi tek komuta indirir.

## Debian ya da Ubuntu sunucu

Docker Engine, Docker'ın kendi apt deposundan gelir; Debian'ın `docker.io` paketinde Compose v2 yoktur. Sunucuda henüz Docker yoksa kurulum betiği onu kurabilir (`--install-docker`) ya da Docker'ın kılavuzunu bir kez uygula:

```bash
sudo apt-get update && sudo apt-get install -y ca-certificates curl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | sudo tee /etc/apt/sources.list.d/docker.list
sudo apt-get update && sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
```

Ubuntu'da iki adreste de `debian` yerine `ubuntu` yaz. Sonra kurulum betiğini imajdan çıkar ve çalıştır:

```bash
sudo docker run --rm --entrypoint cat chesswizard07/wizmoni:latest /opt/wizmoni/deploy/install.sh > install.sh
```

```bash
sudo sh install.sh --version 0.1.0 --owner-email sen@ornek.com
```

Sahibin parolasını sorar, `/opt/wizmoni/compose.yaml` ve `/opt/wizmoni/.env` dosyalarını yazar, konsolu başlatır, healthy olana kadar bekler ve adresi yazar. Adres varsayılan olarak `http://<sunucunun ilk IP'si>:3200` olur; insanlar bir adla bağlanıyorsa `--url` ver. Docker açılışta başladığı ve servis durdurulmadıkça yeniden başladığı için container'lar sunucuyla birlikte geri gelir.

Deponun bir kopyasındaki `deploy/install.sh` aynı dosyadır: sunucuya kopyala, Docker'ı aynı çalıştırmada kurmak için `--install-docker` ekle.

Docker, yayınladığı portları `ufw` kurallarının önünden geçirir. Konsolu yalnızca erişilmesi gereken yerden erişilebilir tut: bir bulut güvenlik duvarı, `--domain` (Caddy arkasında 127.0.0.1'e bağlar) ya da kendi proxy'nin arkasında `WIZMONI_BIND=127.0.0.1`.

## Windows

Docker Desktop'ı kur (`winget install -e --id Docker.DockerDesktop`), bir kez başlat ve Linux containers modunda bırak. Sonra PowerShell'de:

```powershell
docker run --rm --entrypoint cat chesswizard07/wizmoni:latest /opt/wizmoni/deploy/install.ps1 > install.ps1
```

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Version 0.1.0 -OwnerEmail sen@ornek.com
```

Kurulum `%USERPROFILE%\wizmoni` klasörüne gider (`-Dir` ile seç) ve http://localhost:3200 adresinde açılır; başkaları bağlanacaksa `-Url http://<bilgisayar adı>:3200` ver ve portu Windows Güvenlik Duvarı'nda izinli yap. Betik Windows PowerShell 5.1 ve PowerShell 7'de çalışır, Linux betiğiyle aynı seçenekleri `-Port`, `-Domain`, `-Database`, `-DatabaseUrl`, `-OwnerEmail`, `-OwnerName`, `-DockerSocket`, `-NoStart`, `-Yes` olarak alır. Docker Desktop'ı kendisi başlatırsa bir dakika bekle. wizmoni'nin yeniden başlatmadan sonra geri gelmesi için Docker Desktop'ın oturum açılınca başlamasına izin ver (varsayılan budur).

Windows Server'da bir Debian ya da Ubuntu dağıtımıyla WSL 2 kur, içine Linux sunucudaki gibi Docker Engine kur ve `install.sh`'i orada çalıştır.

## macOS

Docker Desktop, OrbStack ya da Colima çalışırken:

```bash
docker run --rm --entrypoint cat chesswizard07/wizmoni:latest /opt/wizmoni/deploy/install.sh > install.sh
```

```bash
sh install.sh --owner-email sen@ornek.com
```

`sudo` olmadan kurulum `~/wizmoni` klasörüne gider.

## Kurulum seçenekleri

| Linux, macOS | Windows | Etkisi |
|---|---|---|
| `--dir YOL` | `-Dir` | Kurulum klasörü: root iken `/opt/wizmoni`, değilse `~/wizmoni` |
| `--image AD` | `-Image` | İmaj deposu, varsayılan `chesswizard07/wizmoni` |
| `--version ETİKET` | `-Version` | Çalışacak etiket, örn. `0.1.0`; varsayılan `latest`, güncelleme mevcut olanı korur |
| `--port PORT` | `-Port` | Makinedeki port, varsayılan 3200 |
| `--url URL` | `-Url` | İnsanların açtığı adres; Slack bağlantılarında ve eşleştirme komutlarında kullanılır |
| `--domain AD` | `-Domain` | Bu alan adı için Caddy üzerinden HTTPS, sertifika Let's Encrypt'ten |
| `--database MOD` | `-Database` | `embedded` (varsayılan), `postgres`, `timescaledb` ya da `external` |
| `--database-url URL` | `-DatabaseUrl` | `external` için veritabanı |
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

Kendi proxy'nin (nginx, Traefik, bir yük dengeleyici) arkasında 3200 portuna yönlendir, proxy aynı makinedeyse `WIZMONI_BIND=127.0.0.1` tut, `WIZMONI_URL` ve `WIZMONI_SECURE_COOKIES=true` ayarla.

## Veritabanı

| Seçim | Ne çalışır | Ne zaman |
|---|---|---|
| `embedded` | wizmoni container'ı içinde, `/data` volume'unda PostgreSQL 17 | Tek sunucu, en basit kurulum |
| `postgres` | Yanında bir `postgres:17-alpine` container'ı, parola üretilir | Veritabanını ayrıca yedeklemek ve ayarlamak istediğinde |
| `timescaledb` | Bir `timescale/timescaledb:latest-pg17` container'ı | Uzun metrik geçmişi: ham kayıtlar yaklaşık 4,5 kat, özetler 3 kat küçük |
| `external` | Hiçbir şey; `DATABASE_URL` senin sunucunu gösterir | Yönetilen veritabanları (Cloud SQL, RDS) ve mevcut kümeler |

İlk açılıştan önce seç: metrik deposu motorunu kurulurken seçer, sonradan değiştirmek boş bir veritabanıyla başlar (betik bunu yapmadan önce sorar). Kendine ait bir veritabanında konsol açılışta onu bir dakikaya kadar bekler. Yerleşik PostgreSQL'siz bir imaj için `--build-arg EMBEDDED_POSTGRES=false` ile derle. Bkz. [Veri nerede tutulur](16-data.md).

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

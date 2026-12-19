<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/19-images.md)
<!-- /nav -->

# İmajları derlemek ve yayınlamak

Tek komut imajı `linux/amd64` ve `linux/arm64` için derler ve sürümün gerektirdiği her etiketle Docker Hub'a gönderir; macOS, Linux ya da Windows fark etmez. Bir GitHub Actions iş akışı aynısını kendiliğinden yapar: her pull request'i denetler, `main`'den `edge` yayınlar, sürüm etiketlerinden sürüm yayınlar.

## Gerekenler

- Buildx'li Docker: macOS ve Windows'ta Docker Desktop; Linux'ta `docker-buildx-plugin`'li Docker Engine. Diğer işlemcinin yarısını derlemek birkaç adımı emülasyonla çalıştırır; Docker Desktop'ta bu hazırdır, bir Linux makinede emülatörleri bir kez `docker run --privileged --rm tonistiigi/binfmt --install all` ile kaydet.
- Geliştirmedeki gibi Node.js ve depo.
- Bir Docker Hub deposu ve oturum: Docker Hub kullanıcın ve okuma-yazma yetkili bir personal access token ile `docker login`. Sunucular oturum açmadan çekebilsin diye depoyu herkese açık yap; özel bir depo her sunucuda `docker login` ister.

## Yerelde denemek

```bash
npm run image:build
```

Yalnızca bu makine için derler ve sonucu Docker'a `wizmoni:local` olarak yükler. Kök dizindeki `docker-compose.yml` ile (`docker compose up -d`, `wizmoni:local` kullanır) ya da `docker run -p 3200:3200 wizmoni:local` ile çalıştır.

## Yayınlamak

```bash
docker login
```

```bash
npm run image:publish -- --image docker.io/<namespace>/wizmoni
```

`<namespace>` Docker Hub kullanıcın ya da organizasyonundur; `--image` yerine adı `WIZMONI_IMAGE` taşıyabilir. Sürüm `package.json`'dan gelir ve etiketleri belirler:

| Sürüm | Etiketler |
|---|---|
| `1.4.2` | `1.4.2`, `1.4`, `1`, `latest` |
| `0.3.0` | `0.3.0`, `0.3`, `latest` |
| `0.3.0-beta.2` | `0.3.0-beta.2`, `beta` ve 1.0 çıkana kadar `latest` |
| `1.5.0-rc.1` | `1.5.0-rc.1`, `rc` |
| `--edge` | `edge`, `sha-<commit>` |

`--no-latest` `latest`'ı yerinde tutar, `--latest` 1.0 sonrası bir ön sürüm için onu taşır, `--tag` bir etiket daha ekler, `--platforms linux/amd64` derlemeyi daraltır, `--dry-run` `docker buildx build` komutunu çalıştırmadan yazar. Her gönderim derleme kaynağını (provenance) ve bir SBOM'u taşır; Docker Hub bunları etiketin yanında gösterir. `org.opencontainers.image.version`, `revision`, `created` ve `source` etiketleri de eklenir.

Varsayılan builder iki platformu birden derleyemiyorsa (containerd imaj deposu olmayan Docker Engine), komut `docker-container` türünde bir `wizmoni-builder` oluşturur ve onu kullanır; `--builder` başkasını seçer.

Adım adım bir sürüm: `package.json`'da sürümü ayarla, `CHANGELOG.md` ve `CHANGELOG.tr.md` dosyalarına bölümünü ekle (`## <sürüm>`, ardından `### New` / `### Yeni`, `### Improved` / `### İyileştirmeler`, `### Fixed` / `### Düzeltmeler` ya da `### Upgrade notes` / `### Yükseltme notları` altında madde başına kısa bir satır, iki dilde aynı maddeler) ve commit'le, `npm run check` çalıştır, yayınla, sonra yayınlanan etiketi [Sunucuda çalıştırmak](15-docker.md) sayfasındaki kurulum betiğiyle temiz bir makinede dene.

## İş akışı

`.github/workflows/image.yml` GitHub'da şu depo ayarlarıyla çalışır:

| Ayar | Türü | Değeri |
|---|---|---|
| `DOCKERHUB_NAMESPACE` | Variable | Docker Hub kullanıcısı ya da organizasyonu |
| `DOCKERHUB_USERNAME` | Secret | Gönderimi yapan Docker Hub kullanıcısı |
| `DOCKERHUB_TOKEN` | Secret | Okuma ve yazma yetkili bir Docker Hub personal access token |
| `DOCKERHUB_OVERVIEW` | Variable, isteğe bağlı | Her sürümde `docker/hub-readme.md`'yi deponun tanıtım sayfasına kopyalamak için `true`; token'ın o zaman okuma, yazma ve silme yetkisi olmalı |

| Olay | Ne olur |
|---|---|
| Pull request | Her platform derlenir ve atılır |
| `main`'e push | `edge` ve `sha-<commit>` olarak yayınlanır |
| `v<sürüm>` etiketi | Sürüm etiketleriyle yayınlanır; etiket `package.json`'daki sürümle aynı olmalı ve değişiklik dosyalarında o sürümün notları bulunmalı, bu hiçbir şey gönderilmeden önce kontrol edilir. İmaj çıktıktan sonra İngilizce notlarla ve Türkçe notlara bağlantıyla `wizmoni <sürüm>` adlı bir GitHub sürümü açılır; sürümde `-beta.3` gibi bir ek varsa ön sürüm olarak işaretlenir |

Her platform kendi işlemcisi olan bir GitHub runner'ında yerel olarak derlenir: `linux/amd64` için `ubuntu-24.04`, `linux/arm64` için `ubuntu-24.04-arm`; böylece hiçbir adım emülasyonla çalışmaz. arm64 runner'ları herkese açık depolar için ücretsizdir. Her biri imajını yalnızca digest ile gönderir, son bir iş iki digest'i `node scripts/image.mjs merge` ile etiketler altında birleştirir; böylece hiçbir etiket tek bir platformu göstermez. Aynı iki adım elle de çalışır: her makinede `node scripts/image.mjs publish --platforms linux/arm64 --digest-dir digests`, sonra iki digest dosyası aynı klasördeyken `node scripts/image.mjs merge --digest-dir digests`.

Sürüm çıkarmak için sürüm değişikliği `main`'e girdikten sonra: `git tag v0.2.0 && git push origin v0.2.0`.

## İmaj nasıl derlenir

Next.js uygulaması bir kez, derleyen makinede yerel olarak derlenir: çıktısı JavaScript'tir ve her yerde çalışır. Yalnızca yerel kod taşıyan paketler, Prisma'nın motorları (ve migration'ları uygulayan CLI) ile sharp, her hedef platform için `package-lock.json`'daki sürümlerle kurulur. Hedef imaj sonra içindeki her yerel dosyayı denetler: her biri kendi işlemcisine ait olmalı ve her Node eklentisi yüklenebilmeli; yoksa derleme durur ve dosyayı adıyla söyler. Böylece yerel kod taşıyan yeni bir bağımlılık, diğer işlemcide bozulan bir imaj yayınlamak yerine Dockerfile'ın `native` aşamasına eklenene kadar derlemeyi durdurur.

Yerleşik PostgreSQL'in ana sürümü, temel imaj ne sunuyorsa o değil, bir derleme argümanıdır (`POSTGRES_MAJOR`, 17): bir veri klasörü yalnızca onu oluşturan ana sürümle açılır. Temel imajlar sabitlenmiştir (`node:22-alpine3.24`, `natsio/nats-box:0.20.2`); bilerek yükselt.

## Docker Hub olmadan yayını denemek

Yerel bir registry aynı gönderimi alır:

```bash
docker run -d --name registry -p 5000:5000 registry:2
```

```bash
npm run image:publish -- --image localhost:5000/wizmoni --version 0.1.0
```

```bash
sh deploy/install.sh --image localhost:5000/wizmoni --version 0.1.0 --dir /tmp/wizmoni-try --port 3300
```

`docker buildx imagetools inspect localhost:5000/wizmoni:0.1.0` iki platformu ve ekleri listeler.

## Docker Hub sayfası

`docker/hub-readme.md`, deponun Docker Hub'daki tanıtım sayfasıdır: wizmoni'nin ne olduğu, platformlar, hızlı başlangıç, etiketler ve ayarlar. Bir kez deponun ayarlarına yapıştır ya da `DOCKERHUB_OVERVIEW` ile iş akışının kopyalamasına izin ver.

<!-- foot -->
← Önceki: [Bulut ve şirket içi](18-environments.md) · [Dokümantasyon](README.md) · Sonraki: [ClickHouse'u izlemek](20-clickhouse.md) →
<!-- /foot -->

<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/14-development.md)
<!-- /nav -->

# wizmoni üzerinde çalışmak

Komutlar, kodun uyduğu kurallar ve bir kural, bir flow aksiyonu ya da yepyeni bir kaynak türü eklemek.

## Komutlar

| Komut | Ne yapar |
|---|---|
| `npm run dev` | 3200 portunda geliştirme sunucusu |
| `npm run typecheck` | TypeScript, katı mod |
| `npm run lint` | Next.js ve React kurallarıyla ESLint |
| `npm test` | Vitest: birim, mimari, i18n ve dokümantasyon testleri |
| `npm run check` | Yukarıdakilerin hepsi ve bir üretim derlemesi |
| `npm run db:dev` | `prisma/schema.prisma` değiştikten sonra migration oluşturur |
| `npm run db:migrate` | Migration'ları uygular |
| `npm run db:studio` | Veritabanını gezmek için |
| `npm run api:dev` | 3201 portunda API sunucusu; kod değişince yeniden derlenir |
| `npm run api:openapi` | Bir yol ya da sözleşme değişince `docs/openapi.json` dosyasını yeniden yazar |
| `npm run sdk:pull -- <sürüm ya da klasör>` | wizmoni ile gelen SDK'yi günceller; npm'den ya da `wizmoni-sdk`'nin derlenmiş bir kopyasından |
| `npm run docs:nav` | Dokümantasyon gezinmesini ve dizinlerini yeniden yazar |
| `npm run security:data` | Güvenlik taramalarının karşılaştırdığı listeleri herkese açık kaynaklarından yeniden yazar: bilinen açıklar, JavaScript kütüphaneleri, CDN'lerin ağları ve standartların metinleri. `--` sonrasındaki bir ad yalnızca o listeyi yeniler: `vulnerabilities`, `libraries`, `fronts` ya da `standards`. Kaynaklar [üçüncü taraf bildirimlerinde](../../THIRD-PARTY-NOTICES.md) yazar |
| `npm run demo:nats` | Geliştirme NATS'ına demo trafiği |
| `npm run demo:acme -- ../wizmoni-sdk --language tr` | Örnek mağaza Acme'yi açar: bir proje, web sohbetiyle Lumi botu ve SDK ile gelen mağazanın anahtarları. `--language tr` olmadan İngilizce açılır ([İncelemek için gerçek bir mağaza](49-sdk.md#i̇ncelemek-için-gerçek-bir-mağaza)) |
| `npm run docs:tour -- --project <slug>` | Dokümantasyonun GIF'lerini (`docs/assets/<klip>-en.gif`, `-tr.gif`), her büyük özellik için bir tane olmak üzere, bu makinedeki Chrome ile çalışan konsoldan kaydeder; `WIZMONI_TOUR_EMAIL` / `WIZMONI_TOUR_PASSWORD` ile giriş yapar. Her klip açık ve koyu temada kaydedilir (`<klip>-tr-dark.gif`); sayfalar açık olanı, GitHub'ı koyu temada olan okuyuculara ise koyu olanı gösterir. `--clips security,bots`, `--languages tr` ve `--themes dark` yalnızca onları kaydeder. Klipler ve ihtiyaç duydukları örnek sistemlerin adları `scripts/tour-clips.mjs` içindedir; SDK bölümünün klipleri `scripts/tour-sdk.mjs` içindedir. Bunlar `demo:acme` projesini ve adresini `--shop http://localhost:4330` ile verdiğin açık mağazayı, mağazanın konuştuğu dilde kaydeder; mağaza yoksa atlanır. Bütün klipler gerçekten tıklar; yalnızca örnek veriyle çalışan bir projeyi kaydet, asla gerçek sistemleri değil |

## Kodun kuralları

- [Kodun düzeni](13-architecture.md) bölümündeki katmanlara uy; aksi halde mimari testi başarısız olur.
- Görünen her metin iki dilde de bir katalog anahtarıdır; adlandırılmış yer tutucularla bütün bir cümle. Kodda asla parça birleştirme. Çalışma zamanında seçilen anahtarlar (kural metinleri, gerekçeler, bildirim başlıkları) `tests/i18n.test.ts` ile kapsanır.
- Mesaj gövdelerini ya da stream içeriklerini asla saklama. Gizli bilgileri asla loglama; server action argümanları loglanmaz (`logging.serverFunctions` kapalı).
- Ekranda gösterilen zamanlar `useFormat()`'tan geçer; bu, hydration sırasında sunucunun saatini ve saat dilimini, sonra tarayıcınınkini kullanır.
- İnsanlara gösterilen bir hata `describeError()`'dan geçer; bu, `fetch`'in gizlediği nedeni ortaya çıkarır.

## Kural eklemek

1. Kuralı türünün kural dosyasında (`nats-rules.ts`, `redis-rules.ts`, `clickhouse-rules.ts`, `worker-rules.ts`…) ya da tek bir türe ait olmayan kurallar için `cluster-rules.ts`, `cert-rules.ts` veya `backup-rules.ts` içinde tanımla: anahtar, `appliesTo` (bir tür, `cluster` ya da her türün sahip olabileceği bir şey için `any`), `scope` (stream ve consumer kuralları için `channel`; bir cluster bunları liderlerinin sayıları üzerinde bir kez çalıştırır), kategori, varsayılanlar, düzeltme sayısı ve `evaluate`. Bir sınıra ulaşmayı öngören bir kural `forecast.ts` içindeki `forecastTo`'yu kullanır.
2. Dışa aktarılan listeye ekle.
3. İki kataloğa da `rule.<key>.title`, `.message`, `.about` ve `.fix.1…n` ekle; mesaj eşleşmenin parametrelerini ve `{resource}`'u kullanabilir.
4. Konusunu gösteren bir Explorer sorusu varsa kuralı `src/core/insights/links.ts` içinde ona eşle; böylece bulgu onu açar.
5. `tests/rules.test.ts` ya da `tests/insights-rules.test.ts` içine bir test ekle.

## Kaynak türü eklemek

Bir tür özelliklerini bildirir; harita, ilişkiler, canlı görünümler, kurallar, Explorer, yedekler ve Claude'un bağlamı bunlardan türer. Derleyici yeni bir türün ele alınması gereken her yeri listeler: türler üzerindeki her switch `assertNever` ile biter. ClickHouse, baştan sona eklenmiş bir deponun örneğidir.

1. `src/core/resources/kinds.ts`: türü `RESOURCE_KINDS`'a `KIND_TRAITS` ile ekle — rol, bir cluster'da gruplanıp gruplanamayacağı (öyleyse `CLUSTERABLE_KINDS`'a da), başlattığı ve kabul ettiği ilişkiler, kanallar, okunabilir mesajlar ve aralığı — bir yapılandırma şeması ve bir gizli bilgi şeması (`SECRET_FIELDS` ile). Bir sunucu türü `serverHostFields`'ı yayarak **Çalıştığı yer** alanını, onunla da logları, platform sorularını, snapshot'ları ve tanım yedeklerini alır.
2. `src/core/<tür>/derive.ts` içinde saf bir türetme ve metrikleri `src/core/metrics/flatten.ts` içinde.
3. `src/services/<tür>/` içinde bir toplayıcı ve `collectByKind` içindeki dalı (`src/services/collectors/collect.ts`).
4. `src/core/system/adapters.ts` içinde düğümü, `src/services/live/views.ts` içinde başlığı ve küçük grafikleri, `src/services/claude/context.ts` içinde özeti, `src/core/rules/` içinde kuralları.
5. Ona neler sorulabileceği: `src/core/explorer/catalog.ts` içindeki sorular ve `src/services/explorer/` içindeki yanıtları; `src/core/certs/targets.ts` içinde TLS adresleri; altyapısında yoksa kendi logları `src/services/logs/read.ts` içinde; yedek stratejileri `strategiesFor` (`src/core/backups/types.ts`) ve `src/services/backups/strategies.ts` içinde.
6. Cluster oluşturabiliyorsa üyelerin nasıl birleştiği `src/core/clusters/derive.ts` içinde.
7. `features/resources/components/resource-form.tsx` içinde form alanları, bir ekran, `KIND_ICON` içinde bir ikon ve `kind.*` metinleri.
8. Bir sunucuda nasıl tanındığı: imajları, adları, ayarları ve portları `src/core/resources/recognize.ts` içinde; erişim ajanının onun için ayrı bir kapı açması gerekiyorsa `public/onprem-access.mjs` içinde.
9. Güvenlik taramasının onda neyi kontrol ettiği: kontrolleri `src/core/security/checks.ts` içinde ([aşağıda](#güvenlik-kontrolü-eklemek)), varsa saldırı izlemenin okuyacağı logu.

Endpoint ve API türleri daha küçük örneklerdir; API türü ayrıca bir rolü başka bir türle paylaşan bir türü de gösterir (`canSwitchKind`, `src/core/resources/convert.ts`).

## Güvenlik kontrolü eklemek

1. `src/core/security/checks.ts` içindeki `SECURITY_CHECKS`'e bir satır ekle: anahtar, alan, çalıştığı türler (ya da `project`), derinlik, OWASP riski, en yüksek önem ve kısa düzeltme sayısı.
2. Kararını benzerlerinin yanında (`stores.ts`, `sites.ts`, `runtime.ts`, `cloud.ts`, `repositories.ts`) saf bir fonksiyonda ver; gerekenleri bir kaynak için `src/services/security/gather.ts`, tüm proje için `project-gather.ts` içinde oku; ikisi de yanıtladıkları anahtarları listeler. Okunamayan şey *Okunamadı* olarak biter, asla geçti sayılmaz.
3. Metinlerini ekle: `scan.check.<key>` iyi durumu, `rule.<key>.title`, `.message`, `.about` ve `.fix.1…n` sorunu anlatır.
4. Onu kapatan adımları, çıkabileceği her yer için satırlarıyla `src/core/security/guides/` içine yaz ve standartlarını `references.ts`'de belirt.
5. Verdiği kararı test et. `tests/security-guides.test.ts`, adımları olmayan bir kontrol varken başarısız olur ve kılavuzlardaki her satırı kabuk, YAML, SQL ya da proxy yapılandırması olarak okur.

## Yetki eklemek

Bir kişinin açabildiği ya da yapabildiği her şey `src/core/auth/features.ts` içindeki bir yetkidir: alanının altında noktalı bir anahtar ve onu getiren seviye; örneğin `resources.explorer.sql`. Başka bir anahtarın altındaki anahtar onunla birlikte kapanır. Anahtarı ve metinlerini ekle (ad için `claims.feature.*`, soru işaretinin arkasındaki açıklama için `claims.featureHint.*`), sonra gerektiği yerde iste: server action ya da sayfada `requireFeature`, route'ta `apiFeature`; bileşende `useAllowed()` yalnızca düğmeyi gizlemek içindir. `tests/access-features.test.ts` ve `tests/security.test.ts` eksik metinleri ve korumasız action'ları bulur.

## Flow aksiyonu eklemek

`src/core/flows/types.ts` içindeki `actionSchema`'yı genişlet, onu `planAction` içinde planla (`src/services/flows/runner.ts`), editör alanlarını `features/flows/components/flow-editor.tsx`'e ve `flow.action.*`, `flow.actionHint.*` ve `flow.reason.*` metinlerini ekle.

## Ajanı değiştirmek

Ajan, bağımlılığı olmayan düz JavaScript'tir ve `public/` altından sunulur. `core/agent/protocol.ts` ile ajanı birlikte değiştir; makinelere `update` demeleri söylensin diye ajandaki `AGENT_VERSION`'ı ve protokoldeki `CURRENT_AGENT_VERSION`'ı artır; `AGENT_PROTOCOL_VERSION`'ı yalnızca eski bir ajanın yanlış yapacağı bir değişiklikte artır. Gerçek bir Claude hesabı olmadan denemek için `use claude <yol>` ile bir taklit (stub) sabitle ve ajanı `HOME` geçici bir klasörü gösterecek şekilde çalıştır.

## Geliştirmeye dair notlar

- Arka plan işleri başladıkları kodla çalışmaya devam eder; toplayıcıları, kuralları, flow'ları ya da yedekleri değiştirdikten sonra `npm run dev`'i yeniden başlat.
- `experimental.mcpServer` kapalıdır: Next.js tarayıcı loglarını `.next/dev/logs` içine kopyalar ve geliştirme izleyicisi her yazımı bir sayfa yenilemesine çevirir.
- `WIZMONI_DIST=.next-build npm run build`, geliştirme sunucusu çalışırken başka bir klasöre derler.
- Metrik deposunun PostgreSQL testi, `WIZMONI_TEST_DATABASE_URL` silinebilecek bir veritabanını gösterdiğinde çalışır; örneğin geliştirme PostgreSQL'indeki bir `wizmoni_test` veritabanı: `WIZMONI_TEST_DATABASE_URL=postgresql://…/wizmoni_test npx vitest run tests/metric-store.pg.test.ts`. TimescaleDB'li bir sunucuda çalıştırmak için `WIZMONI_TEST_METRICS_ENGINE=timescaledb` ekle.
- Aynı değişken öteki veritabanı testlerini de çalıştırır. Bunlardan biri bir botun konuşmalarını o PostgreSQL'in ikinci bir şemasında, `WIZMONI_TEST_CLICKHOUSE_URL=http://kullanici:parola@localhost:8123` eklersen ClickHouse'ta da saklar: `npx vitest run tests/bot-stores.pg.test.ts`. Kendi şemasını ve veritabanını açar, bitince siler.
- `wizmoni_metrics` şemasını Prisma değil metrik deposu kurar; bu yüzden çalışırken açılan bölümleri hiçbir zaman migration kayması (drift) olarak görünmez.

<!-- foot -->
← Önceki: [Kodun düzeni](13-architecture.md) · [Dokümantasyon](README.md) · Sonraki: [Sunucuda çalıştırmak](15-docker.md) →
<!-- /foot -->

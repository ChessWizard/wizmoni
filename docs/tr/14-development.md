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
| `npm run docs:nav` | Dokümantasyon gezinmesini ve dizinlerini yeniden yazar |
| `npm run demo:nats` | Geliştirme NATS'ına demo trafiği |
| `npm run docs:tour -- --project <slug>` | Dokümantasyonun tur GIF'lerini (`docs/assets/wizmoni-en.gif`, `-tr.gif`) çalışan konsoldan bu makinedeki Chrome ile, `WIZMONI_TOUR_EMAIL` / `WIZMONI_TOUR_PASSWORD` hesabıyla kaydeder, sonra README'leri yeniler. Yalnızca demo trafiğini izleyen bir projeyi kaydet, gerçek sistemleri asla |

## Kodun kuralları

- [Kodun düzeni](13-architecture.md) bölümündeki katmanlara uy; aksi halde mimari testi başarısız olur.
- Görünen her metin iki dilde de bir katalog anahtarıdır; adlandırılmış yer tutucularla bütün bir cümle. Kodda asla parça birleştirme. Çalışma zamanında seçilen anahtarlar (kural metinleri, gerekçeler, bildirim başlıkları) `tests/i18n.test.ts` ile kapsanır.
- Mesaj gövdelerini ya da stream içeriklerini asla saklama. Gizli bilgileri asla loglama; server action argümanları loglanmaz (`logging.serverFunctions` kapalı).
- Ekranda gösterilen zamanlar `useFormat()`'tan geçer; bu, hydration sırasında sunucunun saatini ve saat dilimini, sonra tarayıcınınkini kullanır.
- İnsanlara gösterilen bir hata `describeError()`'dan geçer; bu, `fetch`'in gizlediği nedeni ortaya çıkarır.

## Kural eklemek

1. `src/core/rules/nats-rules.ts` ya da `worker-rules.ts` içinde tanımla: anahtar, tür, kategori, varsayılanlar, düzeltme sayısı ve `evaluate`.
2. Dışa aktarılan listeye ekle.
3. Her iki kataloğa `rule.<anahtar>.title`, `.message`, `.about` ve `.fix.1…n` ekle; mesaj eşleşmenin parametrelerini ve `{resource}`'u kullanabilir.
4. `tests/rules.test.ts` içine bir test ekle.

## Kaynak türü eklemek

Bir tür rolünü bildirir; harita, ilişkiler, canlı görünümler ve Claude'un bağlamı bundan çıkar. Yeni bir türün ele alınması gereken her yeri derleyici listeler: türler üzerindeki her switch `assertNever` ile biter.

1. `src/core/resources/kinds.ts`: onu `RESOURCE_KINDS`'a, rolünü `KIND_ROLE`'a ekle; bir aralık, bir ayar şeması ve bir gizli bilgi şeması (`SECRET_FIELDS` ile) tanımla.
2. `src/core/<tür>/derive.ts` içinde saf bir türetme ve `src/core/metrics/flatten.ts` içinde metrikleri.
3. `src/services/<tür>/` içinde bir toplayıcı ve `collectByKind` içinde dalı (`src/services/collectors/collect.ts`).
4. `src/services/live/views.ts` içinde başlık değerleri ve küçük grafikleri, `src/services/claude/context.ts` içinde özeti, `src/core/rules/` içinde kuralları.
5. `features/resources/components/resource-form.tsx` içinde form alanları, bir ekran, `KIND_ICON` içinde bir ikon ve `kind.*` metinleri.

Endpoint ve API türleri işlenmiş örneklerdir; API türü aynı rolü başka bir türle paylaşan bir türü de gösterir (`canSwitchKind`).

## Flow aksiyonu eklemek

`src/core/flows/types.ts` içindeki `actionSchema`'yı genişlet, onu `planAction` içinde planla (`src/services/flows/runner.ts`), editör alanlarını `features/flows/components/flow-editor.tsx`'e ve `flow.action.*`, `flow.actionHint.*` ve `flow.reason.*` metinlerini ekle.

## Ajanı değiştirmek

Ajan, bağımlılığı olmayan düz JavaScript'tir ve `public/` altından sunulur. `core/agent/protocol.ts` ile ajanı birlikte değiştir; makinelere `update` demeleri söylensin diye ajandaki `AGENT_VERSION`'ı ve protokoldeki `CURRENT_AGENT_VERSION`'ı artır; `AGENT_PROTOCOL_VERSION`'ı yalnızca eski bir ajanın yanlış yapacağı bir değişiklikte artır. Gerçek bir Claude hesabı olmadan denemek için `use claude <yol>` ile bir taklit (stub) sabitle ve ajanı `HOME` geçici bir klasörü gösterecek şekilde çalıştır.

## Geliştirmeye dair notlar

- Arka plan işleri başladıkları kodla çalışmaya devam eder; toplayıcıları, kuralları, flow'ları ya da yedekleri değiştirdikten sonra `npm run dev`'i yeniden başlat.
- `experimental.mcpServer` kapalıdır: Next.js tarayıcı loglarını `.next/dev/logs` içine kopyalar ve geliştirme izleyicisi her yazımı bir sayfa yenilemesine çevirir.
- `WIZMONI_DIST=.next-build npm run build`, geliştirme sunucusu çalışırken başka bir klasöre derler.
- Metrik deposunun PostgreSQL testi, `WIZMONI_TEST_DATABASE_URL` silinebilecek bir veritabanını gösterdiğinde çalışır; örneğin geliştirme PostgreSQL'indeki bir `wizmoni_test` veritabanı: `WIZMONI_TEST_DATABASE_URL=postgresql://…/wizmoni_test npx vitest run tests/metric-store.pg.test.ts`. TimescaleDB'li bir sunucuda çalıştırmak için `WIZMONI_TEST_METRICS_ENGINE=timescaledb` ekle.
- `wizmoni_metrics` şemasını Prisma değil metrik deposu kurar; bu yüzden çalışırken açılan bölümleri hiçbir zaman migration kayması (drift) olarak görünmez.

<!-- foot -->
← Önceki: [Kodun düzeni](13-architecture.md) · [Dokümantasyon](README.md) · Sonraki: [Sunucuda çalıştırmak](15-docker.md) →
<!-- /foot -->

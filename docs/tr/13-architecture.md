<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/13-architecture.md)
<!-- /nav -->

# Kodun düzeni

wizmoni, arka plan işleri aynı süreçte çalışan tek bir Next.js uygulamasıdır. Kod katmanlıdır; I/O olmadan test edilebilecek her şey öyle test edilir.

## Katmanlar

```
src/
  core/       saf mantık: NATS türetme, kurallar, kapasite, flow'lar, biçimler, şemalar — I/O yok
  services/   I/O: veritabanı, toplayıcılar, NATS, Google Cloud, Docker, Claude, bildirimler, zamanlayıcı
  features/   ekranlar ve server action'lar, özellik başına bir klasör
  app/        rotalar: sayfalar ve API işleyicileri, ince
  shared/     tasarım sistemi, arayüz parçaları, i18n, istemci yardımcıları
```

`core ← services ← features ← app`; `shared` yanlarında. `tests/architecture.test.ts` bunu zorlar: core başka hiçbir katmanı ve hiçbir Node, React, Next, Prisma ya da SDK modülünü import etmez; shared asla services ya da features import etmez; services asla features ya da rotaları import etmez; bir istemci bileşeni asla sunucu kodu import etmez.

## Önemli modüller

| Modül | Rolü |
|---|---|
| `core/resources/kinds.ts` | Kaynak türleri, her birinin rolü (hub, servis, endpoint), ayarları ve gizli bilgileri, aralarına hangi ilişkilerin kurulabileceği |
| `core/nats/monitor.ts` | İzleme uç noktalarının esnek şemaları |
| `core/nats/derive.ts` | Sayaçlar → oranlar, consumer'lar, bağlantılar, öngörüler |
| `core/workers/derive.ts`, `capacity.ts` | Worker instance'ları, ortak metrikler, kapasite tahminleri |
| `core/apis/derive.ts`, `cloud-run.ts` | API trafiği, hata payları, eşzamanlılık ve sağlık; Cloud Run trafiğinin bir dakikasını okumak |
| `core/metrics/distribution.ts` | Bir Cloud Monitoring dağılımından yüzdelikler |
| `core/rules/*` | Kural tanımları ve değerlendirilmeleri |
| `core/system/*` | Teknolojiden bağımsız sistem modeli (tür başına adaptörler → düğümler ve kenarlar), akış dengesi, yollar, etki alanı, tek hata noktaları, yük senaryoları ve Claude'un bunlardan okudukları |
| `core/redis/*` | INFO ayrıştırma, sayaçlar → hızlar, Memorystore'un yönetim ve Monitoring okumaları |
| `core/providers/registry.ts` | Altyapı sağlayıcıları, uydukları ortamlar ve bağlantı türleri |
| `core/claude/playbook.ts` | Kayıtlı çözüm şablonları: değişen değerler için yer tutucular ve doldurulmaları |
| `core/notifications/types.ts` | Bildirim türleri ve grupları, kanal süzgeci, Slack mesajı |
| `core/flows/*` | Flow şemaları, koşullar, cron zamanlamaları, otomatik ölçekleme kararı |
| `core/agent/protocol.ts` | Eşleştirilmiş makine protokolü: eşleştirme kodları, bir makinenin kabul ettiği istek, iki tarafın da kurduğu Claude Code komut satırı |
| `core/claude/*` | Prompt'lar, kapsamlar ve ayarları, her modelin kabul ettikleri |
| `services/collectors/collect.ts` | Bir toplama: oku → türet → kayıt → durum → kurallar → bulgular |
| `services/scheduler/runtime.ts` | `src/instrumentation.ts`'ten başlatılan arka plan işleri |
| `services/live/*` | Bellekteki canlı önbellek ve ekranların sorguladığı görünümler |
| `services/metrics/*` | Metrik deposu: şeması ve motoru (`schema.ts`), metrik adı sözlüğü (`keys.ts`), yazma ve katmana göre seriler (`store.ts`), özetleme, saklama ve durum (`maintenance.ts`) |
| `services/insights/findings.ts` | Bulguları açmak, ağırlaştırmak ve çözmek |
| `services/flows/runner.ts`, `services/backups/runner.ts` | Flow'ları ve yedekleri çalıştırmak |
| `services/claude/*` | Bağlam kurma, üç motor, sohbetler, analizler, kayıtlı çözümler (bulguları da duyuran `playbooks.ts`), analiz geçmişi ve periyodik inceleme |
| `services/system/model.ts` | Projenin canlı önbellekten ve saklanan durumdan sistem modeli |
| `services/credentials/*` | Bağlantılar: Google Cloud anahtarları, Docker engine'leri ve Kubernetes cluster'ları, testleri ve bir platform için çözümlenmeleri |
| `services/db/cursor.ts` | Gelen kutusu, bulgular, analizler ve kayıtlı çözümlerin paylaştığı anahtar kümesi sayfalaması |
| `services/agent/*` | Eşleştirme, makine kaydı ve eşleştirilmiş makinelere giden iş kuyruğu |
| `services/platforms/workers.ts` | Worker'lar ve API'ler için Cloud Run, Kubernetes ve Docker üzerinde tek arayüz: okuma, ölçekleme, boyutlandırma |
| `services/apis/traffic.ts` | Bir API'nin istek değerleri, platformundan en fazla dakikada bir okunur |
| `services/net/http.ts` | İzleme, endpoint'ler ve API'ler için özel CA, karşılıklı TLS ve kimlik doğrulamalı HTTP |

## Arka plan işleri

`src/instrumentation.ts` içindeki `register()`, `WIZMONI_JOBS=off` değilse sunucu süreci başına bir zamanlayıcı başlatır:

| İş | Sıklık | Ne yapar |
|---|---|---|
| Toplayıcılar | 1 sn'lik tik | Aralığı gelen her açık kaynağı toplar; aynı anda en fazla 8 |
| Flow'lar | 5 sn | Zamanı gelen aralık flow'larını çalıştırır |
| Yedekler | 30 sn | Zamanı gelen politikaları çalıştırır |
| Özetleme | 1 dk | Ham kayıtları dakikalık, dakikalıkları saatlik özetlere çevirir; her katmanın su işaretinden devam eder |
| Periyodik inceleme | 1 dk kontrol | Aralığı dolan bir projenin asistan incelemesini başlatır |
| Saklama | 1 sa | Katmanının saklama süresini aşan metrik bölümlerini ya da parçalarını düşürür, sonraki bölümleri açar, eski bildirimleri siler, biten ajan işlerini ve kullanılmamış eşleştirme kodlarını temizler |

Bulguyla tetiklenen flow'lar ve otomatik analizler, bir bulgu açıldığında ya da ağırlaştığında kanca olarak çalışır. Zamanlama tetikleyicili flow'lar aralık flow'larıyla birlikte kontrol edilir ve cron dakikalarında ateşlenir.

## Eşleştirilmiş makineler

Ajan (`public/wizmoni-agent.mjs`, `/wizmoni-agent.mjs` adresinden sunulur) dört rotayla konuşur: `POST /api/agent/pair` bir kodu token'a çevirir, `POST /api/agent/hello` makinenin bildirdikleriyle birlikte nabızdır, `GET /api/agent/jobs` iş için 25 saniyeye kadar bekleyen uzun bir yoklamadır ve `POST /api/agent/jobs/:id` sıra numaralı çıktı satırlarını ve sonucu taşır. Kuyruk `AgentJob` tablosudur; bu yüzden birden fazla sunucu süreciyle de çalışır. Ajanın protokol kopyası `core/agent/protocol.ts`'ten saparsa `tests/agent-protocol.test.ts` başarısız olur.

## Canlı ekranlar

Toplamalar en son durumu ve bir saate kadar noktayı bellekteki bir önbelleğe yazar; ekranlar her 2,5 saniyede küçük JSON görünümleri sorgular ve değerler arasında animasyon yapar. Geçmiş grafikleri aralıklarına uyan metrik katmanından, henüz özetlenmemiş kısım için de daha ayrıntılı katmanlardan okur; bkz. [Veri nerede tutulur](16-data.md).

## Metin ve tasarım

Görünen her metin `src/shared/i18n/messages/{en,tr}.json` içinde bir anahtardır; iki dosya aynı anahtarlara ve yer tutuculara sahiptir ve cümlelerdeki sayılar okuyucunun yerel ayarını izler. Tasarım sistemi koyu ve açık temalarla `src/shared/design-system/wizmoni.css`'tir.

<!-- foot -->
← Önceki: [Ayarlar, kişiler ve güvenlik](12-settings-security.md) · [Dokümantasyon](README.md) · Sonraki: [wizmoni üzerinde çalışmak](14-development.md) →
<!-- /foot -->

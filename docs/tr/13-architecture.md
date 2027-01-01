<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/13-architecture.md)
<!-- /nav -->

# Kodun düzeni

wizmoni, arka plan işleri aynı süreçte çalışan bir Next.js uygulamasıdır; yanında bir API sunucusu vardır: aynı core ve services üzerinde çalışan yalın bir Node.js programı. Kod katmanlıdır; I/O olmadan test edilebilecek her şey öyle test edilir.

## Katmanlar

```
src/
  core/       saf mantık: NATS türetme, kurallar, kapasite, flow'lar, biçimler, şemalar — I/O yok
  services/   I/O: veritabanı, toplayıcılar, NATS, Google Cloud, AWS, Azure, Docker, Claude, bildirimler, zamanlayıcı
  features/   ekranlar ve server action'lar, özellik başına bir klasör
  app/        rotalar: sayfalar ve API işleyicileri, ince
  api/        SDK için API sunucusu: yollar, anahtarlar, sınırlar ve akışlar; Next.js olmadan, Node'un http modülüyle
  shared/     tasarım sistemi, arayüz parçaları, i18n, istemci yardımcıları
```

`core ← services ← features ← app`; `shared` yanlarında, `api` ise `app`'in yanında. `tests/architecture.test.ts` bunu zorlar: core başka hiçbir katmanı ve hiçbir Node, React, Next, Prisma ya da SDK modülünü import etmez; shared asla services ya da features import etmez; services asla features ya da rotaları import etmez; bir istemci bileşeni asla sunucu kodu import etmez.

## Önemli modüller

| Modül | Rolü |
|---|---|
| `core/resources/kinds.ts` | Kaynak türleri ve özellikleri (rol, cluster'a girebilme, başlatıp kabul ettiği ilişkiler, kanallar, mesajlar, aralık), ayarları ve gizli bilgileri; bir cluster üyelerinin özelliklerini alır |
| `core/nats/monitor.ts` | İzleme uç noktalarının esnek şemaları |
| `core/nats/derive.ts` | Sayaçlar → oranlar, consumer'lar, bağlantılar, öngörüler |
| `core/workers/derive.ts`, `capacity.ts` | Worker instance'ları, ortak metrikler, kapasite tahminleri |
| `core/apis/derive.ts`, `cloud-run.ts`, `cloud-traffic.ts` | API trafiği, hata payları, eşzamanlılık ve sağlık; Cloud Run'dan, AWS'ten ve Azure'dan trafiğin bir dakikasını okumak |
| `core/metrics/distribution.ts` | Bir Cloud Monitoring dağılımından yüzdelikler |
| `core/rules/*` | Kural tanımları ve değerlendirilmeleri |
| `core/rules/forecast.ts` | Tahmin kuralları için geçmiş üzerinde en küçük kareler eğilimleri ve bir sınıra kalan süre |
| `core/hosts/*` | Bir sunucunun nerede çalıştığı (bir bulutun makinesi, container'ı ya da yönetilen servisi, Kubernetes, Docker), o altyapının neler verebildiği (loglar, revizyonlar, rollout'lar, snapshot'lar, tanımlar, cert-manager) ve ortam değerlerinin maskelenmesi |
| `core/aws/*`, `core/azure/*`, `core/gcp/*` | Bir bulutun servislerinin verdiği cevapların aynı biçimlere okunması: durumu ve kullanımıyla instance'lar, yönetilen veritabanları ve önbellekler, makineler; log satırları, boyutlar ve adresler |
| `core/cloud/rights.ts` | Bir bağlantının ihtiyaç duyduğu yetkiler, alan alan, ve onları veren ilke ya da rol; yazıldıkları tek yer |
| `core/discovery/model.ts` | Kaynak ararken her tür bağlantıda nelerin bulunabileceği ve bulunanın hangi kaynağa dönüştüğü |
| `core/cloudsec/*` | I/O'suz bulut güvenliği: kurallar (`gcp.ts`, `aws.ts`, `azure.ts`), güvenlik duvarı kapıları, son değişiklikler ve geri alınmalarıyla birlikte onarımlar |
| `core/clusters/derive.ts` | Üyeleri bir cluster'da birleştirmek: lider öncelikli, düşünce diğerine geçen stream ve consumer okumaları, birleştirilmiş bağlantılar, route ve gateway konuşmasından ayrı istemci yükü, quorum |
| `core/clickhouse/derive.ts` | ClickHouse okumaları → wizmoni'nin kendi sorguları hariç hızlar, part'lar, merge'ler, replikasyon |
| `core/postgres/*` | PostgreSQL okumaları → wizmoni'nin kendi transaction'ları hariç hızlar, bağlantılar, wraparound, replikasyon; salt okunur ifade denetimi, log ayrıştırma ve geri yükleme komutları |
| `core/explorer/catalog.ts` | Her Explorer sorusu: parametreleri, rolü, denetimi, kapsamı (ortak ya da üye başına) ve bir kaynağın onu ne zaman sunduğu; JSON, metin ya da hex olarak çözülen mesaj gövdeleri |
| `core/logs/query.ts` | Log sorgusu, satırlardan okunan seviyeler, Cloud Logging filtreleri, Docker akışlarının ayrıştırılması, Logs Explorer bağlantıları |
| `core/certs/*`, `core/revisions/split.ts` | Bir kaynağın hangi adreslerinin TLS konuştuğu; bir trafik dağılımının kontrolü |
| `core/topology/layout.ts` | Haritanın geometrisi: bakan kenarlar, eğri yollar, yelpaze gibi açılan paralel bağlantılar, ızgaraya oturma ve kayıtlı konumlar |
| `core/insights/links.ts` | Bir bulgunun açtıkları: log penceresi, Explorer sorusu ve onu düzelten sayfa |
| `core/backups/*` | Tür ve altyapıya göre yedek stratejileri, hedefler ve saklama; güvenli tırnaklama ve ClickHouse yedek ve geri yükleme ifadeleri |
| `core/system/*` | Teknolojiden bağımsız sistem modeli (tür başına adaptörler → düğümler ve kenarlar), akış dengesi, yollar, etki alanı, tek hata noktaları, yük senaryoları ve Claude'un bunlardan okudukları |
| `core/redis/*` | INFO ayrıştırma, sayaçlar → hızlar, Memorystore'un yönetim ve Monitoring okumaları |
| `core/providers/registry.ts` | Altyapı sağlayıcıları, uydukları ortamlar ve bağlantı türleri |
| `core/claude/playbook.ts` | Kayıtlı çözüm şablonları: değişen değerler için yer tutucular ve doldurulmaları |
| `core/notifications/types.ts` | Bildirim türleri ve grupları, kanal süzgeci, Slack mesajı |
| `core/flows/*` | Flow şemaları, koşullar, cron zamanlamaları, otomatik ölçekleme kararı |
| `core/botflow/*` | Botların WhatsApp akışları: adım türleri ve şemaları (`model.ts`), bir kişinin geçişini I/O olmadan oynatan motor (`engine.ts`), yazdığı mesajlar ve şablonlar (`message.ts`, `templates.ts`), WhatsApp sınırlarına göre kontroller (`check.ts`), deneme (`sim.ts`), harita (`layout.ts`) ve Claude'un döndürdüğü plan (`plan.ts`) |
| `core/bots/storage.ts`, `core/bots/stores/*` | Bir botun konuşmalarını nerede tuttuğu: ne kadar süreyle, kendi PostgreSQL ya da ClickHouse'un için tablolar ve ifadeler, wizmoni ile gelen ClickHouse |
| `core/bots/amounts.ts`, `services/bots/amounts.ts` | Konuşma ve mesaj saymak: azken tek tek, çok fazlayken PostgreSQL'in tahminiyle |
| `core/dashboards/*` | I/O olmadan panolar: widget'lar ve ayarları (`model.ts`), ızgarada taşımak ve boyutlandırmak (`layout.ts`), aramalı, filtreli ve sayfalı tablolar (`table.ts`), Claude'un bir panoda neleri değiştirebildiği (`plan.ts`, `plan-changes.ts`) |
| `core/documents/*`, `core/drawing/*`, `core/files/*` | Biçimi olmadan önce belgeler (Markdown'dan bloklar, çalışma kitapları, slaytlar); şekil, SVG ve piksel olarak grafikler ve diyagramlar; dosya türleri, her birinin nasıl gösterildiği ve hangi biçimlerde indirilebildiği |
| `core/security/*` | I/O olmadan güvenlik: kontroller (`checks.ts`), kendi kontrollerin (`own-checks.ts`, `nuclei.ts`), bir sorunu kapatan adımlar (`guides/`), başka araçların sonuçları (`imports/`), raporlar (`report/`), loglardan okunan saldırılar (`attacks.ts`), kimin hiç engellenmediği (`block-refusal.ts`) ve karşılaştırdığı herkese açık listeler (`data/`) |
| `core/proxies/blocking/*` | nginx, HAProxy, Apache, Traefik ve Caddy'de adresleri reddeden satırlar ve Kubernetes'te nereye yazıldıkları |
| `core/agent/protocol.ts` | Eşleştirilmiş makine protokolü: eşleştirme kodları, bir makinenin kabul ettiği istek, iki tarafın da kurduğu Claude Code komut satırı |
| `core/claude/*` | Prompt'lar, kapsamlar ve ayarları, her modelin kabul ettikleri |
| `core/auth/claims.ts`, `roles.ts` | Alanlar ve dört düzeyi, her rolün neyle başladığı, kişiye özel istisnalar ve kimin kimi değiştirebileceği |
| `core/projects/traits.ts` | Proje türleri (bulut, on-prem, hibrit) ve her birinin açtıkları; ekranlar türü değil özelliği sorar |
| `core/onprem/*` | I/O olmadan on-prem müşteriler: sürümler ve sıraları (`version.ts`), sürüm bildirimi ve denetimleri (`release.ts`), lisanslar ve tarihleri (`licence.ts`, `dates.ts`), bir kurulumun sırada hangi sürümü kurabileceği (`upgrade.ts`), her erişim türünün neye izin verdiği (`access.ts`), sunucunun raporu (`report.ts`), betiğin sunucudaki adı, klasörü ve komutları (`tool.ts`), bakılması gerekenler (`attention.ts`) ve müşteriye giden e-postalar (`mail.ts`) |
| `core/remote/*` | I/O olmadan uzaktan erişim: izinler, ajanın bildirdiği durum, servislerinin özel adresleri ve hangi kaynaklara dönüştükleri (`model.ts`, `drafts.ts`) |
| `core/sdk/*` | I/O olmadan konsolun SDK'si: hangi sürümlerin olduğu (`versions.ts`), bir sürümün anlattığı bölümler, gruplar ve parçalar (`manifest.ts`), simülatörüne giden mesajlar ve içinde çalıştığı sayfa (`protocol.ts`), her teknoloji için kod (`integrate/`), sürümleri karşılaştırmak (`compare.ts`) ve Claude'un neleri değiştirebileceği (`design.ts`) |
| `core/machines/derive.ts` | Bir makinenin okumaları: işlemci, bellek, diskler ve container'lar |
| `core/environments/*` | Değer türleri ve her birinde nelerin denetlendiği, `.env` dosyalarını okumak ve yazmak, her hedefin hangi adları kabul ettiği ve bir ortamla bir hedef arasındaki fark |
| `core/appearance/looks.ts` | Konsolun temaları ve her birinin menüyü nereye koyduğu |
| `services/collectors/collect.ts` | Bir toplama: oku → türet → kayıt → durum → kurallar → bulgular |
| `services/scheduler/runtime.ts` | `src/instrumentation.ts`'ten başlatılan arka plan işleri |
| `services/live/*` | Bellekteki canlı önbellek ve ekranların sorguladığı görünümler |
| `services/metrics/*` | Metrik deposu: şeması ve motoru (`schema.ts`), metrik adı sözlüğü (`keys.ts`), yazma ve katmana göre seriler (`store.ts`), özetleme, saklama ve durum (`maintenance.ts`) |
| `services/insights/findings.ts` | Bulguları açmak, ağırlaştırmak ve çözmek |
| `services/flows/runner.ts`, `services/backups/runner.ts` | Flow'ları ve yedekleri çalıştırmak |
| `services/claude/*` | Bağlam kurma, üç motor, sohbetler, analizler, kayıtlı çözümler (bulguları da duyuran `playbooks.ts`), analiz geçmişi ve periyodik inceleme |
| `services/claude/sandbox.ts`, `exports.ts` | Anthropic'te kod çalıştırmak ve dosyaları getirmek; Claude'un her metnini belge olarak vermek |
| `services/documents/*` | PDF, Word, PowerPoint, Excel, web sayfası ve PNG'yi başka bir program olmadan, kendi yazı tipleriyle yazar |
| `services/files/*` | Kişilerin eklediği ve Claude'un hazırladığı dosyalar: ne oldukları, içlerindeki metin ve kimin açabildiği |
| `services/security/*` | Taramalar ve okudukları (`scans.ts`, `gather.ts`, `project-gather.ts`, `site-reads.ts`, `port-reads.ts`), saldırı izleme (`watch.ts`), içe aktarma ve raporlar, bir de engelleme: yerler (`block-places.ts`) ve tür başına bir sürücü (`places/`) |
| `services/bots/stores/*` | Bir botun konuşmalarını kendi veritabanına kopyalamak ve oradan geri okumak |
| `services/system/model.ts` | Projenin canlı önbellekten ve saklanan durumdan sistem modeli |
| `services/credentials/*` | Bağlantılar: Google Cloud, AWS ve Azure, Docker engine'leri ve Kubernetes cluster'ları, testleri ve bir platform için çözümlenmeleri |
| `services/aws/*`, `services/azure/*`, `services/gcp/*` | Üç bulutun istemcileri, SDK'ları olmadan: token'lar ve imzalar, sayfalama ve servis başına bir dosya |
| `services/cloud/*` | Bir projenin ulaştığı hesaplar ve abonelikler, tasarruf taraması için orada çalışanlar, snapshot'lar ve kimin neyi değiştirdiği |
| `services/discovery/*` | Bir bağlantının ulaştığı yerde çalışanları arar |
| `services/cloudsec/*` | Bir bulut hesabının güvenliğini parça parça okur, böylece reddedilen bir yetki yalnızca bir parçayı gizler; onarımları yapar (`repairs/`) ve geri almak için gerekenleri saklar |
| `services/db/cursor.ts` | Gelen kutusu, bulgular, analizler ve kayıtlı çözümlerin paylaştığı anahtar kümesi sayfalaması |
| `services/agent/*` | Eşleştirme, makine kaydı ve eşleştirilmiş makinelere giden iş kuyruğu |
| `services/platforms/workers.ts` | Worker'lar ve API'ler için Cloud Run, ECS, Lambda, Container Apps, App Service, Kubernetes ve Docker üzerinde tek arayüz: okuma, ölçekleme, boyutlandırma |
| `services/apis/traffic.ts` | Bir API'nin istek değerleri, platformundan en fazla dakikada bir okunur |
| `services/net/http.ts` | İzleme, endpoint'ler ve API'ler için özel CA, karşılıklı TLS ve kimlik doğrulamalı HTTP |
| `services/hosts/*` | Bir kaynağa ve cluster üyelerine gizli bilgileri ve platform bağlantısıyla ulaşmak; bir kaynağın sunduğu sekmeler |
| `services/explorer/*` | Explorer sorularını teknolojiye göre yanıtlamak (NATS, Redis, ClickHouse, PostgreSQL, platformlar), rolü kontrol etmek ve denetim kaydını yazmak |
| `services/logs/read.ts` | Logları Cloud Logging'den, CloudWatch'tan, Log Analytics'ten, Kubernetes'ten, Docker'dan, ClickHouse'tan ve PostgreSQL'den okumak, cluster üyeleri arasında birleştirmek |
| `services/revisions/*`, `services/certs/*` | Cloud Run revizyonları ve dağılımları, Kubernetes rollout'ları, ECS, Lambda, Container Apps ve App Service sürümleri; sertifika kontrolleri ve cert-manager yenilemeleri |
| `services/clickhouse/*` | ClickHouse HTTP istemcisi ve toplaması |
| `services/postgres/*` | PostgreSQL istemcisi (TLS modları, salt okunur transaction'lar), toplaması ve `pg_dump` yedekleri |
| `services/backups/strategies.ts` | Her yedek stratejisinin planı (dry run) ve çalışması |
| `services/claude/log-tools.ts` | Asistanın `search_logs` aracı |
| `services/insights/rule-data.ts` | Kurallara verilen yedek politikaları ve ilişkiler, proje başına önbellekli |
| `services/notifications/changes.ts` | wizmoni'den yapılan değişikliklerin bildirimleri (trafik, rollout'lar, sertifikalar) |
| `features/bots/whatsapp/*` | Gelen WhatsApp mesajları: webhook, bir kişinin mesajlarının sırası, akışları oynatmak ve bekleyenleri uyandırmak (`flow-timers.ts`, 5 saniyede bir) |
| `services/environments/*` | Değerler ve sürümleri, gizli değer depoları (yerleşik, Google Secret Manager, AWS Secrets Manager ve Parameter Store, Azure Key Vault, Vault), her hedef türü için bir dosya, onaylar, bir değeri göstermek, sunucuların değer çektiği anahtarlar ve saatlik karşılaştırma |
| `services/onprem/*` | Ürünler, imza anahtarları, sürümler, kurulumlar, lisanslar ve yükseltmeler; sunucuların bilgi göndermesi (`checkin.ts`), imaj girişleri (`registry.ts`), kapalı ağlar için paketler (`package.ts`), onay sayfası ve hatırlatmalar (`watch.ts`) |
| `services/remote/*` | Uzaktan erişim: şifreli kanal (`wire.ts`), içindeki akışlar (`tunnel.ts`), açmak, onaylamak ve kapatmak (`links.ts`), kimin sorduğu (`context.ts`), servisler, loglar, komutlar ve konsol |
| `services/sdk/*` | Gerçek bir botu denemek için iki saatlik anahtarlar (`trial.ts`), bir çağrıyı API sunucusuna iletmek (`relay.ts`), kayıtlı kurulumlar ve Claude'un tasarladıkları |
| `features/sdk/*` | Konsolda SDK: genel bakış (`home.tsx`), her bölüm için bir sayfa (`section.tsx`) ve bir parçanın stüdyosu; hepsi sürümün manifestinden çizilir, bu yüzden yeni bir bölüm yeni bir sayfa istemez. Bir bölümün neyle kullanıldığı, örneğin bot, `pickers.tsx` ve `services/sdk/subjects.ts` içinde kayıtlıdır. Tarayıcı bir sürümü npm'in CDN'inden getirir (`lib/load.ts`) ve simülatörünü tek bir port üzerinden yönetir (`lib/session.ts`) |
| `services/net/dial.ts` | `….agent.internal` adresine giden bir bağlantının ajandan geçtiği tek yer; her türün istemcisi bunu kullanır |
| `public/onprem-server.sh`, `public/onprem-release.sh` | Müşterinin sunucusundaki betik ve CI'da sürümleri imzalayan betik: `openssl` kullanan, kurulum istemeyen POSIX kabuk betikleri. İstenen her adla verilirler; bu yüzden ikisi de kendi adına güvenemez ve içlerinde wizmoni adı geçmez. `tests/onprem-tool.test.ts` ikisini de sahte bir Docker ve systemd ile çalıştırır |
| `public/onprem-access.mjs` | Müşterinin sunucusundaki ajan: bağımlılığı olmayan, Node.js için tek bir dosya. Müşterinin izin verdiklerini o uygular; sunucudaki betik dosyanın özetini bilir (`AGENT_SHA256`), bu yüzden dosya değişince özet orada da yenilenmelidir. `tests/onprem-access-tool.test.ts` ve `tests/remote-*.test.ts` iki tarafı da dener |
| `public/wizmoni-sdk/*` | wizmoni ile gelen SDK sürümü. Bu dosyaları ve `core/sdk/bundled.ts` içindeki özetlerini `npm run sdk:pull` yazar; elle değiştirme |
| `proxy.ts` | Katmanların dışında: her ekran isteğinden önce çalışır ve sayfanın yolunu iletir; böylece oturumu olmayan biri giriş yaptıktan sonra o sayfaya döner (hangi yolların güvenli olduğuna `core/auth/return-path.ts` karar verir); API, statik dosyalar, durum sayfaları ve giriş bundan geçmez |

## Arka plan işleri

`src/instrumentation.ts` içindeki `register()`, `WIZMONI_JOBS=off` değilse sunucu süreci başına bir zamanlayıcı başlatır:

| İş | Sıklık | Ne yapar |
|---|---|---|
| Toplayıcılar | 1 sn'lik tik | Aralığı gelen her açık kaynağı toplar; aynı anda en fazla 8 |
| Flow'lar | 5 sn | Zamanı gelen aralık flow'larını çalıştırır |
| Yedekler | 30 sn | Zamanı gelen politikaları çalıştırır |
| Özetleme | 1 dk | Ham kayıtları dakikalık, dakikalıkları saatlik özetlere çevirir; her katmanın su işaretinden devam eder |
| Periyodik inceleme | 1 dk kontrol | Aralığı dolan bir projenin asistan incelemesini başlatır |
| Güvenlik taramaları | 30 sn kontrol | Zamanı gelen tarama planlarını başlatır |
| Saldırı izleme | 30 sn kontrol | Aralığı dolan her projenin erişim loglarını okur |
| Engelleme | 1 dk | Süresi dolan engelleri kaldırır, her yere yaklaşık beş dakikada bir bakar |
| Güvenlik envanteri | 1 sa | Anahtarları, sertifikaları ve kabul edilen riskleri yeniler; açık portları günde bir |
| Maliyetler | 10 dk kontrol, 1 sa | Zamanı gelen faturaları okur (Google Cloud ve Azure 6 saatte bir, AWS günde bir), bütçelerle karşılaştırır ve günde bir tasarruf arar |
| Konuşma saklama | 15 sn, 10 dk kontrol | Konuşmaları botların veritabanlarına kopyalar, süresi geçenleri siler |
| On-prem müşteriler | 1 dk | Penceresi ya da süresi geçen yükseltmeleri kapatır, bilgi göndermeyi bırakan sunucuları ve bağlı olmayan ajanları fark eder, zamanı gelen lisans hatırlatmalarını gönderir |
| Ortam hedefleri | 10 dk kontrol | Son karşılaştırmasının üzerinden yaklaşık bir saat geçen her hedefi, wizmoni'nin gönderdikleriyle karşılaştırır |
| Saklama | 1 sa | Katmanının saklama süresini aşan metrik bölümlerini ya da parçalarını düşürür, sonraki bölümleri açar, eski bildirimleri, güvenlik taramalarını, saldırıları ve biten engelleri siler, biten ajan işlerini ve kullanılmamış eşleştirme kodlarını temizler |

Bulguyla tetiklenen flow'lar ve otomatik analizler, bir bulgu açıldığında ya da ağırlaştığında kanca olarak çalışır. Zamanlama tetikleyicili flow'lar aralık flow'larıyla birlikte kontrol edilir ve cron dakikalarında ateşlenir.

## Eşleştirilmiş makineler

Ajan (`public/wizmoni-agent.mjs`, `/wizmoni-agent.mjs` adresinden sunulur) dört rotayla konuşur: `POST /api/agent/pair` bir kodu token'a çevirir, `POST /api/agent/hello` makinenin bildirdikleriyle birlikte nabızdır, `GET /api/agent/jobs` iş için 25 saniyeye kadar bekleyen uzun bir yoklamadır ve `POST /api/agent/jobs/:id` sıra numaralı çıktı satırlarını ve sonucu taşır. Kuyruk `AgentJob` tablosudur; bu yüzden birden fazla sunucu süreciyle de çalışır. Ajanın protokol kopyası `core/agent/protocol.ts`'ten saparsa `tests/agent-protocol.test.ts` başarısız olur.

## On-prem müşterilerin sunucuları

Müşterinin sunucusunun ya da CI'ının çağırabildiği her şey `/api/onprem/` altındadır; böylece ayrı bir alan adı yalnızca bu yolu iletebilir. Buradaki hiçbir rota oturum istemez:

| Rota | Kim çağırır | Ne yapar |
|---|---|---|
| `POST enroll` | Tek kullanımlık koduyla bir sunucu | Sunucuyu bağlar, token'ını ve açık anahtarları döndürür |
| `POST check` | Token'ıyla bir sunucu | Raporunu alır; lisansı, kurabileceği sürümü ve onaylanmış yükseltmeyi döndürür |
| `GET licence`, `POST registry` | Bir sunucu | Güncel lisans; imaj deposu için bir giriş |
| `GET releases/:version/:file` | Bir sunucu | Kurabileceği bir sürümün bildirimi, imzası ve dosya paketi |
| `POST runs`, `POST runs/:id` | Bir sunucu | Sırası geldiyse yükseltmeyi başlatır; her adımı ve sonucu bildirir |
| `POST releases` | Yayın token'ıyla CI | İmzalı bir sürümü taslak olarak ekler |
| `GET tool/server/:name`, `GET tool/release/:name`, `GET tool/onprem-access.mjs` | Herkes | İstenen adla iki kabuk betiği ve ajan. İçlerinde gizli bir şey yoktur |
| `GET`, `POST approvals/:token` | Müşterinin iletişim kişisi | Bakım penceresini onaylayan ya da reddeden sayfa |
| `POST access/enroll`, `POST access/close` | Sunucunun token'ıyla sunucudaki betik | Uzaktan erişimin açık anahtarlarını değiş tokuş eder; erişimi kapatır |
| `POST access/hello`, `pull`, `push`, `leave` | Ajan | Şifreli kanalı başlatır, istekleri bekler, yanıtları gönderir, ayrıldığını bildirir |

Token'lar HMAC olarak saklanır ve tek bir sunucuyu ya da tek bir ürünü açar. Sunucular lisansları ve sürümleri yalnızca açık anahtarlarla doğrular.

Bir [uzaktan erişimin](44-remote-access.md) kanalı tek bir sunucu sürecinin belleğinde yaşar. `access/pull` 25 saniyeye kadar bekleyen uzun bir yoklamadır; içindeki her şey ajan ile wizmoni arasında şifrelidir ve her akışın kendi akış denetimi vardır. Bir istemci, müşterideki bir servise `postgres://orders-db.<anahtar>.agent.internal:5432` gibi özel adresiyle ulaşır; arada bir ajan olduğunu başka hiçbir kodun bilmesi gerekmez.

## Canlı ekranlar

Toplamalar en son durumu ve bir saate kadar noktayı bellekteki bir önbelleğe yazar; ekranlar her 2,5 saniyede küçük JSON görünümleri sorgular ve değerler arasında animasyon yapar. Geçmiş grafikleri aralıklarına uyan metrik katmanından, henüz özetlenmemiş kısım için de daha ayrıntılı katmanlardan okur; bkz. [Veri nerede tutulur](16-data.md).

## Metin ve tasarım

Görünen her metin `src/shared/i18n/messages/{en,tr}.json` içinde bir anahtardır; iki dosya aynı anahtarlara ve yer tutuculara sahiptir ve cümlelerdeki sayılar okuyucunun yerel ayarını izler. Tasarım sistemi, koyu ve açık renk moduyla `src/shared/design-system/wizmoni.css`'tir. Diğer [temalar](12-settings-security.md#temalar) yanındaki `looks.css` içindedir: her biri tasarım sisteminin değişkenlerini iki mod için de `[data-look='…']` altında belirler ve onu farklı kılan birkaç biçimi ekler; böylece ortak sınıflarla ve değişkenlerle yazılmış bir ekran her temada doğru görünür.

<!-- foot -->
← Önceki: [Ayarlar, kişiler ve güvenlik](12-settings-security.md) · [Dokümantasyon](README.md) · Sonraki: [wizmoni üzerinde çalışmak](14-development.md) →
<!-- /foot -->

<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/16-data.md)
<!-- /nav -->

# Veri nerede tutulur

wizmoni kendi kayıtlarını PostgreSQL'de tutar; geri kalan her şeyi zaten bulunduğu yerden canlı okur. Kayıtlar iki parçadır: Prisma'nın yönettiği ilişkisel tablolar ve kendi şemasındaki (`wizmoni_metrics`) metrik geçmişi.

## Neden PostgreSQL

Konsolun verisinin çoğu ilişkiseldir: projeler, kaynaklar, ilişkiler, bulgular, flow'lar, politikalar ve kişiler. Tek zaman serisi parçası olan metrik geçmişi, yıllarca küçük ve hızlı kalan katmanlarda tutulur: zamana göre bölümlenmiş tablolar, özetler ve metrik adlarının sözlüğü. PostgreSQL ikisini de taşır. Tek bağımlılıktır, işlemseldir ve her yerde bulunur: her bulutta yönetilen, on-prem'de paketli ve imajda gömülü. Sunucuda TimescaleDB varsa wizmoni onu kendiliğinden kullanır ve geçmişini sıkıştırır.

## Ne saklanır

| Veri | Nerede |
|---|---|
| Kişiler, oturumlar, konsol ayarları, denetim | `User`, `Session`, `Setting`, `AuditEvent` |
| Projeler (kişilerin kaydettiği harita konumlarıyla), kimlik bilgileri (şifreli), kaynaklar (gizli bilgileri şifreli, her birinin ait olduğu cluster'la), ilişkiler | `Project` (`topologyLayout`), `Credential`, `Resource` (`clusterId`), `Relation` |
| Kaynak başına son durum; yeni açılmış bir konsolun yedeği | `ResourceState` |
| Metrik geçmişi | `wizmoni_metrics`: `frames_raw`, `frames_1m`, `frames_1h`, `metric_keys`, `meta` |
| Kural geçersiz kılmaları ve bulgular | `RuleOverride`, `Finding`, `Analysis` |
| Bildirimler, kanallar (şifreli), gönderimler | `Notification`, `NotificationChannel`, `NotificationDelivery` |
| Olaylar ve zaman çizelgeleri, runbook'lar, susturmalar, bakım pencereleri, nöbet çizelgeleri, eskalasyon politikaları; her projenin olay ayarları | `Incident`, `IncidentEvent`, `Runbook`, `Silence`, `MaintenanceWindow`, `OnCallSchedule`, `EscalationPolicy`; `Project` (`incidentSettings`) |
| SLO'lar ve dakikalık örnekleri, sentetik kontroller (gizli değerleri şifreli) son sonuçları ve dikkat çeken çalışmalarıyla, log sayaçları, deploy işaretleri, veri alım token'ları (HMAC olarak); her projenin iz ayarları | `Slo`, `SloSample`, `SyntheticCheck`, `CheckRun`, `LogMetric`, `DeployMarker`, `IngestToken`; `Project` (`traceSettings`) |
| Saklanan izlerin span'leri | `wizmoni_metrics.spans`, günde bir bölüm (bkz. [İzler](28-traces.md)) |
| Temel çizgisi ve zamanlamasıyla test senaryoları (gizli bilgileri şifreli), adımları, logları ve kararıyla test çalıştırmaları, k6 özeti ve analiziyle yük testleri, kaos deneyleri ve çalıştırmaları (plan, geri alma durumu, sonuç); her projenin planlama ayarları ve her ilişkinin bildirilen hata davranışı | `TestScenario`, `TestRun`, `LoadTest`, `ChaosExperiment`, `ChaosRun`; `Project` (`planningSettings`), `Relation` (`resilience`) (bkz. [Testler](37-tests.md) ve [Planlama](29-planning.md)) |
| Fatura kaynakları (Google Cloud dışa aktarımı, AWS, Azure) ve günlük satırları, girilen fiyatlar, kaynaklara atanan faturalı kalemler, bütçeler, kararlarıyla tasarruf önerileri; her projenin maliyet ayarları (birim maliyet metriği, olağan dışı gün uyarısı, boşta gün sayısı, son tarama) | `CostSource`, `CostLine`, `CostRate`, `CostAssignment`, `CostBudget`, `CostSaving`; `Project` (`costSettings`) (bkz. [Maliyetler](30-costs.md)) |
| Kimin, hangi tarihe kadar kabul ettiğiyle birlikte güvenlik ögeleri, her projenin güvenlik ayarları ve son taraması, proje üyeleri ve bir projenin kısıtlı olup olmadığı, saklanan her gizli bilginin son değiştiği an, tek oturum açma ayarları ve her kişinin bağlı kimliği, konumlarıyla birlikte denetim dışa aktarımı hedefleri | `SecurityItem`; `Project` (`securitySettings`, `restricted`); `ProjectMember`; `Resource` ve `Credential` (`secretChangedAt`); `Setting` (`sso`); `User` (`externalId`); `AuditExport` (bkz. [Güvenlik](31-security.md)) |
| Widget'ları ve varsayılan aralıklarıyla panolar; sahibi, yolu, filtreleri ve seçenekleriyle kayıtlı görünümler; bileşenleri, görünümü, özel alan adı ve otomatik olay ayarıyla her projenin herkese açık durum sayfası (olaylar sayfadaki başlıklarını, etkilerini, seçilen bileşenlerini ve sayfadan gizlenip gizlenmediklerini saklar) | `Dashboard`, `SavedView`, `StatusPage` (bkz. [Panolar, kayıtlı görünümler ve arama](32-dashboards-views-search.md) ve [Durum sayfası ve mobil nöbet](33-status-page-oncall.md)) |
| Flow'lar ve çalışmaları | `Flow`, `FlowRun` |
| Yedek hedefleri, politikaları ve çalışmaları | `BackupTarget`, `BackupPolicy`, `BackupRun` |
| Asistan konuşmaları | `ChatSession`, `ChatMessage` |
| Claude'a verilen ve Claude'un ürettiği dosyalar; her biri en fazla 90 MB, metin dosyalarındaki gizli bilgiler maskeli; bir belgenin hazırlandığı metin de saklanır. Konuşmaları ya da analizleriyle birlikte silinir; eklenip gönderilmeyen dosya 24 saat sonra gider | `ClaudeFile` (bkz. [Dosyalar](11-assistant.md#dosyalar-grafikler-ve-çizimler)) |
| Güvenlik tarama planları, her bulgusuyla taramalar ve içe aktarılan sonuçlar, planların yazdığı rapor dosyaları, log satırları olmadan yalnızca sayıları, adresleri ve yollarıyla saldırılar ve engellenen adresler; başka bir süre seçmedikçe 180 gün, içe aktarılan sonuçlar en az 400 gün saklanır | `SecurityScanProfile`, `SecurityScanRun`, `SecurityScanResult`, `SecurityScanReport`, `SecurityAttack`, `SecurityBlock` (bkz. [Güvenlik](31-security.md)) |
| Kendi güvenlik kontrollerin (gizli değerleri şifreli) ve adreslerin engellendiği yerler, orada en son görülenle birlikte | `SecurityOwnCheck`, `SecurityBlockPlace` (bkz. [Kendi kontrollerin](31-security.md#kendi-kontrollerin) ve [Adres engelleme](31-security.md#adres-engelleme)) |
| wizmoni'nin bir bulut hesabında onardıkları, kimin yaptırdığı ve geri alınabilmesi için önceki ayarlar; orada kabul edilen riskler. Zayıflıkların kendisi her seferinde buluttan okunur | `CloudRepair` (bkz. [Bulut güvenliği](31-security.md#bulut-güvenliği)) |
| Botlar; erişimleri, bilgi bankaları ve kanalları (gizli bilgiler şifreli), konuşmaları ve mesajları, günlük kullanımları, toplantıları ve bunların dökümü, notları ve aksiyon planı. Mesajların ve dökümlerin ne kadar saklanacağına her bot kendisi karar verir; onları kendi veritabanınızda ya da wizmoni ile gelen ClickHouse'ta da tutabilir, bunun parolası şifreli saklanır | `Bot`, `BotGrant`, `BotKnowledge`, `BotChannel`, `BotSession`, `BotConversation`, `BotMessage`, `BotUsage`, `BotMeeting`, `BotUtterance`, `BotActionItem`, `BotStore`, `BotStoreTask` (bkz. [Saklama](38-bots.md#saklama)) |
| Taslağı ve yayınlanan sürümüyle WhatsApp akışları, her kişinin kaydedilen cevaplarıyla geçişi, ulaştığı adımlar ve istek adımlarının anahtarları (şifreli) | `BotFlow`, `BotFlowRun`, `BotFlowVisit`, `BotFlowSecret` (bkz. [WhatsApp akışları](42-whatsapp-flows.md)) |
| Bot danışmanıyla sohbetler ve hazırladığı adımlar; numaralarıyla birlikte akışların gerçek testleri | `BotAdvice`, `BotAdviceMessage`, `BotAdviceStep`, `BotTest`, `BotTestTarget`, `BotTestNumber` (bkz. [Botlar](38-bots.md)) |
| Her projenin yardım merkezleri; ayarları, tasarımı, alan adları, dilleri, bölümleri ve sayfaları, her sayfanın taslağı ve yayımlanmış kopyası, diğer dillerdeki sürümleri | `HelpCenter`, `HelpDomain`, `HelpSection`, `HelpPage`, `HelpPageTranslation` (bkz. [Yardım merkezi](39-help-center.md)) |
| Botların dış kaynakları (sayfalar, siteler ve uzak MCP sunucuları; token'lar şifreli) ve her yanıtın kullandığı kaynaklar | `BotSource`, `BotSourceUse` (bkz. [Botlar](38-bots.md)) |
| Kelimeyle ve anlamla arama için yardım sayfalarının ve dış kaynakların pasajları ve embedding'leri | `KnowledgeChunk` (bkz. [Anlamsal arama](40-semantic-search.md)) |
| Her projenin ortamları; değerleri ve her sürümleri (gizli değerler şifreli ya da yalnızca bağlı bir depodaki yerleri), gizli değer depoları, hedefler ve her birine gönderilenler, gönderimler, onay istekleri ve sunucuların değer çektiği anahtarlar (HMAC olarak) | `AppEnvironment`, `EnvEntry`, `EnvVersion`, `SecretStore`, `EnvTarget`, `EnvBinding`, `EnvDelivery`, `EnvRequest`, `EnvToken` (bkz. [Ortamlar ve gizli değerler](41-environments-secrets.md)) |
| Lisans planları, sunuculardaki betiğin adı ve klasörü ve açık anahtarlarıyla ürünler (özel lisans anahtarı şifreli ya da yalnızca bağlı bir depodaki yeri), imzalı bildirimi ve dosya paketiyle sürümler; her müşterinin kurulumu, sunucuları ve son raporları, lisansları, her sunucunun adımlarıyla yükseltmeler, müşteriye giden e-postalar (konusu ve alıcıları, metni değil) ve bir sunucunun uzaktan erişimi: iki anahtar (wizmoni'ninki şifreli), nelere izin verildiği ve servislerinin adları | `Product`, `ProductKey`, `ProductRelease`, `ReleaseBundle`, `Installation`, `InstallationServer`, `Licence`, `Upgrade`, `UpgradeServer`, `CustomerMail`, `RemoteLink` (bkz. [On-prem müşteriler](43-onprem.md) ve [Uzaktan erişim](44-remote-access.md)) |
| Düzenlenebilir her rolün neler yapabileceği ve asistanın onun için neleri okuyabileceği; kişiye özel istisnalar kişide, proje rolünde ve bir projedeki herkes için projede tutulur | `RoleTemplate`, `User`, `ProjectMember`, `Project` (bkz. [Roller ve izinler](12-settings-security.md#roller-ve-izinler)) |

Sentetik kontroller, log sayaçları ve izlenen servisler serilerini kaynaklarla aynı metrik deposunda, `check:<id>`, `logm:<id>` ve `trace:<proje>:<servis>` kimlikleri altında tutar; böylece aynı katmanlara ve saklama sürelerine sahiptirler; kontrolü, sayacı ya da projeyi silmek onları da siler. Bir kontrolün sonuçları, doğrulamalarının gördüğünü her biri için en fazla 200 karakter olarak saklar.

## Ne saklanmaz

Mesaj gövdeleri, stream içerikleri, subject listeleri, Redis anahtarları ve değerleri, ClickHouse ve PostgreSQL sorgu sonuçları, log satırları, bulut hesaplarının durumu ve güvenlik ayarları, revizyonlar, sertifikalar ve container listeleri bir ekran, Explorer, Logs Explorer ya da asistan ihtiyaç duyduğunda okunur, asla kopyalanmaz. İçerik okumak, neyin geri geldiğini değil neyin sorulduğunu içeren bir denetim kaydı bırakır. Log sayaçları sayıları tutar, saydıkları satırları asla.

## Üç katmanlı metrik geçmişi

Her toplama, ölçülenleri metrik anahtarı ve sayıdan oluşan bir kayda düzleştirir: `server.in_msgs_rate`, `stream.ORDERS.pub_rate`, `consumer.ORDERS/fulfiller.backlog` gibi.

| Katman | Tablo | Bir satır | Varsayılan saklama | Beslediği |
|---|---|---|---|---|
| Her toplama | `frames_raw` | bir toplama | süresiz | 15 dakikalık, 1 ve 6 saatlik grafikler; yeniden başlatmadan sonra kuralların geriye baktığı veri |
| Dakikalık özetler | `frames_1m` | bir dakika: her metriğin ortalaması, en düşüğü, en yükseği ve içerdiği toplama sayısı | süresiz | 24 saatlik grafik |
| Saatlik özetler | `frames_1h` | bir saat; dakikalık özetlerden aynı şekilde üretilir | süresiz | 7, 30 ve 90 günlük, 1 yıllık grafikler, uzun vadeli eğilimler ve Planlama tahminleri |

- **Özetleme.** Bir iş, bir dakikayı iki dakika geçtikten sonra, bir saati de dakikaları tamamlanınca özetler. Her katmanın bir su işareti (watermark) nereye kadar geldiğini tutar. Durdurulmuş bir konsol yeniden açıldığında en eskiden başlayarak, sınırlı adımlarla yetişir. Bir özetlemeyi yeniden çalıştırmak hiçbir şeyi değiştirmez.
- **Tam ortalamalar.** Grafik, aralığına uyan katmandan okur. Henüz özetlenmemiş kısım daha ayrıntılı katmanlardan gelir. Her satır arkasındaki toplama sayısıyla ağırlıklandırıldığı için ortalamalar katmanların birleştiği yerde de tam kalır. Grafiğin altındaki çözünürlük satırı her noktanın ne olduğunu söyler.
- **Boşluklar boşluk kalır.** Hiçbir şey toplanmayan süre çizgiyle birleştirilmez.
- **Metrik adları** `metric_keys` tablosunda bir kez tutulur. Kayıtlar adlara numarayla başvurur; bu her satırın boyutunu kabaca yarıya indirir. Tablolara SQL ile bakan biri için `frames_raw_named`, `frames_1m_named` ve `frames_1h_named` görünümleri numaraları yeniden ada çevirir.

Claude asistanı aynı katmanları okur: her soru ve analizle birlikte her kaynağın ana metriklerinin bir özeti gider, API konuşmalarında Claude saklanan herhangi bir metriği herhangi bir pencerede okuyabilir (bkz. [Claude asistanı](11-assistant.md)). Verileri yerinde okur; onun için hiçbir şey kopyalanmaz.

## Bölümler ve saklama

Düz PostgreSQL'de her katman zamana göre bölümlenir. Ham kayıtlar günde bir bölümde, dakikalık özetler haftada bir bölümde (pazartesiden başlar), saatlik özetler ayda bir bölümde tutulur; hepsi UTC'dir. Bölümler birkaç dönem önceden açılır, böylece bir yazma hiçbir zaman bölüm beklemez.

Saklama, içindeki her satır katmanın saklama süresini geçtiğinde bölümü bütünüyle düşürür. Hiçbir şey satır satır silinmez, bu yüzden tablolar şişmez; bir katman en fazla bir dönem fazladan tutulur. Bir katman, bir sonraki katmanın ondan özetlediği yerden daha geriye hiç budanmaz: özetleme geride kalırsa ham kayıtlar onu bekler.

Varsayılan olarak **hiçbir şey silinmez**: her katman süresiz saklanır; wizmoni'nin topladığı geçmiş, her toplama dahil, veritabanı durdukça kalır. Her katmanın saklama süresi **Ayarlar → Veri** altından gün sayısı olarak ya da yeniden süresiz olarak ayarlanabilir. Daha kaba katmanlar en az daha ayrıntılı olanlar kadar tutulmalıdır, çünkü ayrıntılı bir katmanın bıraktığından geriye onlar kalır: her toplamayı 14 güne kırpmak o günleri en düşük ve en yüksek değerleriyle dakikalık ve saatlik ortalamalar olarak yine tutar; grafikler ve asistan onları okur. Geçmişin gitmesinin tek diğer yolu bir kaynağı silmektir; kaynakla birlikte geçmişi de silinir. Aynı panel her katmanın satır sayısını, boyutunu, en eski ve en yeni verisini, özetlemenin nereye kadar geldiğini, özetleme ve saklama işlerinin en son ne zaman çalıştığını ve başarısız olup olmadığını gösterir.

## TimescaleDB ile

Depo ilk kurulurken TimescaleDB eklentisi yüklüyse ya da etkinleştirilebiliyorsa, üç katman bir gün, yedi gün ve otuz gün genişliğinde parçalı (chunk) hypertable'lara dönüşür. Ham parçalar 2 gün, dakikalık parçalar 7 gün, saatlik parçalar 30 gün sonra sıkıştırılır. Saklama parçaları aynı şekilde bütünüyle düşürür. Grafikler, özetleme ve silme sıkıştırılmış parçalarda da aynen çalışır.

- `WIZMONI_METRICS_ENGINE=postgres`, TimescaleDB olsa bile düz PostgreSQL'de kalır. `timescaledb` onu ister; etkinleştirilemezse panel nedenini söyler.
- Motor bir kez, depo kurulurken seçilir. Sonradan farklı bir ayar verilirse bildirilir, uygulanmaz.
- Google Cloud SQL ve Amazon RDS gibi yönetilen PostgreSQL hizmetleri TimescaleDB sunmaz. Orada düz bölümlenmiş katmanlar kullanılır.

## Hacim

Bir NATS sunucusu (73 metrik anahtarı) ve yedi worker (her biri 12 anahtar), 10 saniyede bir toplanırken ve her değer bir öncekinden farklıyken ölçüldü:

| Katman | Satır başına | Günde, sekizi birlikte | Bir yılda, sekizi birlikte |
|---|---|---|---|
| Her toplama | ~513 B | ~35 MB | ~12,8 GB |
| Dakikalık özetler | ~1,1 KB | ~13 MB | ~4,7 GB |
| Saatlik özetler | ~1,2 KB | ~0,23 MB | ~85 MB |

Satırlar, sunucunun stream ve consumer sayısıyla büyür. Varsayılandaki gibi süresiz saklandığında bu, düz PostgreSQL'de yılda yaklaşık 17,6 GB eder. TimescaleDB sıkıştırması aynı veriyi ham kayıtlarda 4,5 kat, özetlerde 3 kat küçülttü: yılda yaklaşık 2,9 GB, 1,6 GB ve 28 MB, toplam 4,5 GB civarı. Bunun yerine her toplamayı 14 güne, dakikalık özetleri 30 güne kırpmak PostgreSQL'de yaklaşık 0,9 GB (TimescaleDB'de 0,24 GB) ve saatlik özetleri tutar. Aynı ölçümde grafikler 15 dakikadan 90 güne kadar 4–60 ms'de, bir yıllık saatlik özetler 225 ms'de çizildi. Bir yazma 0,4 ms sürdü.

## Tek kayıt tablosundan yükseltme

Katmanlardan önce geçmiş tek bir Prisma tablosundaydı: `MetricFrame`. `metric_store` migration'ı onu `legacy_frames` adıyla `wizmoni_metrics` şemasına taşır. Depo açılışta bu satırları parti parti ham katmana kopyalar, adları numaralara çevirir ve sonra eski tabloyu siler. Özetler bu kayıtlardan diğerleri gibi üretilir. Önceki tek saklama değeri ham katmanın saklama süresi olur.

## wizmoni'nin kendisini yedeklemek

Veritabanını `AUTH_SECRET` ile birlikte yedekle: dış bir veritabanı için `pg_dump`, yerleşik veritabanı için `/data` volume'u. Tüm veritabanının `pg_dump`'ı `wizmoni_metrics` şemasını da içerir. Geçmiş olmadan küçük bir yedek için `--exclude-schema=wizmoni_metrics` ekle.

## Geçmiş başka bir yere gitmesi gerektiğinde

- **Prometheus** — resmi NATS exporter'ı (`prometheus-nats-exporter`), wizmoni'nin yanında Grafana panolarını besleyebilir.
- **ClickHouse** — birçok sistem arasında analiz için. Kayıtlar satır satır değil, partiler halinde yazılır.

<!-- foot -->
← Önceki: [Sunucuda çalıştırmak](15-docker.md) · [Dokümantasyon](README.md) · Sonraki: [Sorun giderme](17-troubleshooting.md) →
<!-- /foot -->

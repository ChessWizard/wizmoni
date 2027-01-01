<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/22-explorer.md)
<!-- /nav -->

# Server Query Explorer

Server Query Explorer bir kaynağa sorular sorar ve yanıtları tablo, JSON ya da mesaj olarak gösterir. Kaynağın içinden (**Sorgu Gezgini** sekmesi) girilir ve sunduğu şey kaynağın türüne ve çalıştığı yere bağlıdır: bir NATS sunucusu NATS sorularını, bir Cloud Run servisi Cloud Run sorularını, Docker'daki bir ClickHouse sunucusu hem ClickHouse hem Docker sorularını yanıtlar.

## Neler sorulabilir

| Kaynak | Sorular |
|---|---|
| NATS | Sunucu (`varz`), sağlık (`healthz`), JetStream (`jsz`), hesaplar, bağlantılar (sıralanabilir), route'lar, leaf node'lar; stream'ler, tek bir stream, consumer'ları, tek bir consumer, subject'leri; bir stream'deki **mesajlar** ve tek bir mesajın tamamı |
| Redis | Bölüme göre `INFO`, yapılandırma, istemciler, slow log, gecikme, bellek istatistikleri; desen ve türe göre **anahtarlar**, tek bir anahtarın değeri |
| ClickHouse | **Salt okunur SQL**, çalışan sorgular, query log'dan yavaş ya da başarısız sorgular, merge'ler, tablolar, sütunlar, part'lar, mutation'lar, diskler, replikalar, replikasyon kuyruğu, cluster'lar, hatalar, ayarlar; tek bir sorgunun tamamı |
| PostgreSQL | **Salt okunur SQL**, oturumlar ve tek bir oturumun tamamı (transaction'ı, onu neyin engellediği, kimi engellediği, kilitleri), kilit beklemeleri, `pg_stat_statements`'tan sorgular ve tek bir sorgunun tamamı, çalışan vacuum'lar, veritabanları, tablolar, sütunlar, indeksler, wraparound, replikasyon ve slot'lar, ayarlar ve tek bir ayarın tamamı, roller |
| Web sunucusu / proxy | Sunucu durumu, arkasındaki sunucular, rotalar ve servisler, sitelerinin kontrolü, gizli bilgileri maskelenmiş yapılandırma dosyaları ([ayrıntı](45-web.md#sorgu-gezgini)) |
| Web uygulaması | Başlıklarıyla tek bir sayfa, dosyaları, güvenlik başlıkları, içindeki bağlantılar; ayrıca platformunun soruları ([ayrıntı](45-web.md#sorgu-gezgini-1)) |
| ZITADEL | **Event store** ve tek bir nesnenin geçmişi, giriş kayıtları, denetim kaydı, kullanıcılar, oturumlar, organizasyonlar, projeler, uygulamalar, kimlik sağlayıcıları, yöneticiler, anahtarlar ve token'lar, politikalar, projeksiyonlar, başarısız event'ler ([ayrıntı](46-zitadel.md#sorgu-gezgini)). Bu soruların dördünü arkasındaki PostgreSQL de yanıtlar |
| Endpoint, sağlık kontrolü olan API | Bir HTTP yoklaması: durum, süre, boyut, başlıklar, sertifika ve gövdenin başı |
| Compute Engine | Google'ın tanımladığı hâliyle VM: makine tipi, durum, diskler, ağ; değerleri olmadan metadata anahtarları |
| Cloud Run | Servis ya da worker pool, revision'ları ve trafik ya da instance dağılımları |
| Kubernetes | Workload, pod'ları, tek bir pod, workload nesnelerinin olayları (events) |
| Docker | Container'lar, tek bir container'ın inspect çıktısı, süreçleri |
| Memorystore | Google'ın tanımladığı hâliyle instance: tier, sürüm, bellek, replikalar, bakım |
| Cloud SQL, AWS ve Azure'daki her şey | Bulutun verdiği hâliyle tanım: ayarlar, ağ, imaj ve sınırlar. ECS servisi olaylarını da yanıtlar: başlayan ve duran görevler, başarısız yerleştirmeler ve sağlık kontrolleri |
| Buluttaki her şey | **Kim değiştirdi** — bu kaynaktaki değişiklikler, Cloud Audit Logs'tan, CloudTrail'den ya da Azure etkinlik günlüğünden: kim, ne, hangi adresten ve başarılı oldu mu. Bulutlar en çok 90 gün saklar |

Bir soru yalnızca kaynak onu yanıtlayabiliyorsa görünür: istemci adresi olmayan bir NATS sunucusu izleme portunun yanıtladıklarını sunar, bir altyapı sorusu altyapı tam tanımlandığında görünür ve bir cluster üye türünün sorularını sunar. Tek bir container ya da pod hakkındaki sorular o anda çalışanları liste olarak sunar; adlarını bilmen gerekmez.

## İçerik okumak

Verinin ya da istemcilerinin tuttuklarını gösterebilen sorular **operate** rolünü ister: NATS mesajları, Redis anahtarları, yapılandırması, istemcileri ve slow log'u, ClickHouse SQL'i, çalışan ve kayıtlı sorgular, PostgreSQL SQL'i, oturumları, kilit beklemeleri ve sorguları, ZITADEL'in kişileri, anahtarları ve event'leri, bir web sunucusunun yapılandırma dosyaları, bir kaynağı bulutunda kimin değiştirdiği. Mesaj, anahtar ve SQL okumaları ayrıca parametreleriyle denetim kaydına yazılır. Geri kalan her şey **view** ister. Her soru grubu ayrıca kendi başına bir yetkidir: **Sorgular** kapatılırsa kişi kaynakları hiçbir sorgu olmadan görür; **Kayıtlı veri sorguları**, **Performans sorguları** ve **Kendi SQL'i** tek tek kapatılabilir ([Roller ve izinler](12-settings-security.md#roller-ve-izinler)).

- **NATS mesajları** JetStream'in mesaj okuma API'siyle, sequence'e göre okunur: hiçbir consumer oluşturulmaz, hiçbir şey ack'lenmez ve servislerine teslimat etkilenmez. Bir stream'i en yeniden başlayarak gez, subject'e göre süz, daha eski ya da daha yeni mesajlara sayfala ve birini açarak başlıklarını ve gövdesini biçimlenmiş JSON, metin ya da ikili veri için hex dökümü olarak gör (ilk 256 KB). İleride eklenecek başka bir kuyruk türü kendi mesaj sorularını aynı yerde alır.
- **ClickHouse SQL'i** yalnızca okuyan ifadeleri çalıştırır ve sunucudan yazmaları da reddetmesini ister (`readonly = 2`); 30 saniyelik bir süre, bir satır sınırı ve bir bellek sınırıyla. Satır sınırı ClickHouse'a `limit` ayarı olarak gider, yani ifadenin sonundaki bir `LIMIT` gibi çalışır: `LIMIT`'siz bir `SELECT * … ORDER BY timestamp DESC` tablonun tamamını sıralamaz; yalnızca döndüreceği satırları sıralar ve geniş sütunları yalnızca o satırlar için okur. Sorgudaki daha küçük bir `LIMIT` yine geçerlidir. Bellek sınırı sunucunun kendi bellek sınırının dörtte biri (64 MiB ile 4 GiB arasında; sunucunun sınırı okunamazsa 512 MiB). Daha fazlasına ihtiyaç duyan sorgu bir bellek hatasıyla durur; sunucunun tamamını sınıra dayamaz, çünkü orada ClickHouse insert'ler gibi başka işleri de reddetmeye başlar. Sayfa o zaman sorguyu nasıl daraltacağını önerir. Kullanıcının ayar profili bu ayarlardan birini daha düşük bir değerle sınırlıyorsa (örneğin `max_memory_usage` en fazla 1 GB), wizmoni sunucunun sınırını kullanır, bunu o sunucu ve kullanıcı için yeniden başlayana kadar hatırlar ve profilin değiştirmesine izin vermediği bir ayarı göndermez.
- **Platform yanıtları** ortam değişkenlerinin değerlerini ve cookie'leri maskeler: Explorer bir değişkenin tanımlı olduğunu gösterir, değerini değil.

## Yanıtlar arasında ilerlemek

**Her satır eksiksiz açılır.** Bir satıra tıklayın ya da üzerindeyken Enter'a basın; açılan pencere tüm sütunları hiçbir şey kesmeden gösterir: uzun metin ve SQL satır kaydırılır, JSON biçimlendirilir, 2.000 karakterden uzun değerler siz isteyene kadar katlanır ve her değerin kendi kopyalama düğmesi vardır. Satır JSON ya da sekmeyle ayrılmış metin olarak da kopyalanabilir; ↑/↓ (ya da düğmeler) pencereyi kapatmadan önceki ve sonraki satıra geçer. Tablonun kendisinde uzun bir değer, satırının üzerine gelince bir kopyalama düğmesi gösterir; fareyle metin seçmek pencereyi açmaz. Bu her kaynak türünde aynı çalışır.

Bir satır bir sonraki soruya da götürebilir: bir stream consumer'larına, bir consumer ayrıntılarına, bir subject mesajlarına, bir mesaj gövdesine, bir Redis anahtarı değerine; bir PostgreSQL oturumu onunla ilgili her şeye (transaction'ı, onu neyin engellediği, kimi engellediği, kilitleri), bekleyen bir kilit onu tutan oturuma, bir sorgu tüm `pg_stat_statements` değerlerine, bir veritabanı tablolarına, bir tablo sütunlarına ve indekslerine, bir ayar aralığına ve varsayılanına; bir ClickHouse sorgusu (çalışan ya da sorgu logundaki) ayarları ve profil olaylarıyla tam log kaydına, bir merge, mutation ya da replika da tablonun part'larına ve sütunlarına. Parametreleriyle her soru bir bağlantıdır (`…/explorer?q=nats.consumer&p.stream=ORDERS&p.consumer=billing`); paylaşılabilir, yer imine eklenebilir, Insights'taki bir bulgudan ya da asistan tarafından açılabilir.

## Bir cluster'da

Veriyle ilgili sorular bir kez, yanıt veren herhangi bir üye üzerinden sorulur. Bir sunucuyla ilgili sorular seçtiğin bir üyede ya da hepsinde sorulur; yanıtlar üyeyi adlandıran bir sütunla birleştirilir.

## Hiçbir şey saklanmaz

Yanıtlar gösterilir ve bırakılır. Explorer'ın okuduğu hiçbir şey wizmoni'nin veritabanına yazılmaz; yalnızca içerik okumalarının denetim kaydı kalır.

<!-- foot -->
← Önceki: [Cluster'lar](21-clusters.md) · [Dokümantasyon](README.md) · Sonraki: [Logs Explorer](23-logs.md) →
<!-- /foot -->

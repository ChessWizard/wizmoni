<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/03-projects-resources.md)
<!-- /nav -->

# Projeler ve kaynaklar

Bir proje tek bir sistemle ilgili her şeyi gruplar; kaynak ise içinde wizmoni'nin izlediği tek bir şeydir.

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/resources-tr-dark.gif"><img alt="Yeni sistem eklemek, ardından bir nginx sunucusunun, bir ZITADEL'in ve bir Next.js uygulamasının sayfaları" src="../assets/resources-tr.gif"></picture>

## Projeler

**Projeler → Yeni proje** ile bir ad, isteğe bağlı bir açıklama ve nerede çalıştığıyla bir proje oluştur: **bulut**, **on-prem** ya da **hibrit**. Adresi addan türetilir. Nerede çalıştığı, hangi sağlayıcıların önce önerileceğini belirler: bulut için Google Cloud, AWS ve Azure, on-prem için Docker; tüm sağlayıcılar kullanılabilir kalır. On-prem ya da hibrit bir projede ayrıca **On-prem** sayfası açılır; ürününün bir müşterideki kurulumunu, yani lisansını, sürümlerini ve yükseltmelerini oradan yönetirsin ([On-prem müşteriler](43-onprem.md)); müşteri izin verirse sunucularını da ([Uzaktan erişim](44-remote-access.md)). Projeler listesi her projenin kaynaklarını türe göre, üzerinde çalıştıkları sağlayıcıları ve açık bulgularını gösterir.

**Proje ayarları** yedi sekmedir:

- **Genel** — ad, açıklama ve nerede çalıştığı. Kurulumu olan bir proje bulut projesine çevrilemez.
- **Sağlayıcılar ve bağlantılar** — her sağlayıcı için bir kart (Google Cloud, AWS, Azure, Docker, Kubernetes): wizmoni'nin onunla ne yaptığı ve bağlantıları. Bağlantı bir giriş yoludur: bir anahtarla ya da wizmoni'nin çalıştığı makinenin kimliğiyle bir bulut hesabı ([Google Cloud, AWS ve Azure](48-clouds.md)); unix soketi ya da TLS portu üzerinden bir Docker engine; service account token'ıyla bir Kubernetes API sunucusu ya da bir bulut hesabının kümesi. Her biri hiçbir şeyi değiştirmeden test edilebilir (bir Google token'ı, engine'in ya da cluster'ın sürümü). Docker ya da Kubernetes üzerindeki worker'lar ve API'ler adresi ve anahtarı tekrar girmek yerine bir bağlantı seçer; böylece tek engine üzerindeki on servis tek bağlantıyı paylaşır. Bir bulutun kartındaki **Gereken yetkiler** seçtiğin işler için ilkeyi ya da rolü yazar; **Kaynakları bul** bir bağlantının arkasında çalışanları listeler, hepsini birlikte ekleyebilirsin.
- **Olaylar** — bulguların nasıl olaya dönüştüğü, kanalların ne aldığı ve deploy toleransı; bkz. [Olaylar](26-incidents.md).
- **Veri alımı** — servislerin ve pipeline'ların iz ve deploy bildirimi gönderdiği token'lar ve iz ayarları; bkz. [İzler](28-traces.md).
- **Durum sayfası** — projenin herkese açık durum sayfası; bkz. [Durum sayfası ve mobil nöbet](33-status-page-oncall.md).
- **Claude** — bu projede her iş türünün modeli ve eforu; bkz. [Claude asistanı](11-assistant.md).
- **Tehlikeli bölge** — projeyi kaynakları, bulguları, akışları, yedekleri, SLO'ları, kontrolleri, izleri, kurulumu, lisansları ve geçmişiyle silmek. Önceden yazılmış yedek dosyaları asla silinmez, müşteride de hiçbir şey durmaz.

## Kaynak türleri

wizmoni kaynakları ürüne göre değil, oynadıkları role göre tanır; bu yüzden harita ve ilişkiler her türde aynı çalışır:

| Tür | Rol | Nereden toplanır | Tipik aralık |
|---|---|---|---|
| NATS sunucusu | Hub: mesajları kanallarda (stream'lerde) taşır | HTTP izleme uç noktası (`nats-server -m 8222`), isteğe bağlı olarak bir istemci bağlantısı | 10 sn |
| Worker | Servis: bir hub'dan tüketir ve ona yayınlar, endpoint'leri ve başka servisleri çağırır | Bağlıysa platformu (Cloud Run, ECS, Lambda, Container Apps, App Service, Kubernetes, Docker) ve NATS'ın onun okuduğu consumer'lar hakkında bildirdikleri | 30 sn (demolarda 10 sn) |
| API | Servis: isteklere yanıt verir; bir hub'a yayınlayıp ondan okuyabilir, endpoint'leri ve başka servisleri çağırabilir | Platformu; bulutta ayrıca bulutun kendi metriklerinden durum koduna göre istekler ve gecikme; wizmoni'den kendi sağlık kontrolü | 30 sn |
| Endpoint | Endpoint: bir şeyin bağımlı olduğu HTTP ya da TCP adresi | wizmoni'nin attığı istek: durum, gecikme, gövde, sertifika | 30 sn |
| Redis | Depo: servislerin kullandığı veriyi tutar | Doğrudan bağlantı üzerinden INFO; Memorystore, ElastiCache ve Azure Redis için ayrıca buluttan örnek bilgisi ve metrikleri | 10 sn |
| ClickHouse | Depo: servislerin yazdığı ve sorguladığı veriyi tutar | HTTP arayüzü üzerinden sistem tabloları ([ClickHouse'u izlemek](20-clickhouse.md)) | 30 sn |
| PostgreSQL | Depo: servislerin yazdığı ve sorguladığı veriyi tutar | Normal bir bağlantı üzerinden istatistik görünümleri; Cloud SQL, RDS, Aurora ve Azure için ayrıca buluttan örnek bilgisi ([PostgreSQL'i izlemek](25-postgres.md)) | 30 sn |
| Web sunucusu / proxy | Servis: diğerlerinin önünde durur ve istekleri onlara iletir | Durum adresi, erişim logu ve yayınladığı siteler ([Web sunucularını ve web uygulamalarını izlemek](45-web.md)) | 30 sn |
| Web uygulaması | Servis: ziyaretçilerin açtığı sayfalar; başka servisleri çağırabilir | Dışarıdan açılan sayfaları, dosyaları ve başlıkları, ayrıca platformu ([Web sunucularını ve web uygulamalarını izlemek](45-web.md#web-uygulaması)) | 60 sn |
| ZITADEL | Servis: kullanıcıların giriş yaptığı sunucu; diğerleri onu çağırır ya da ona bağımlıdır | API'si ve event'leri, süreç ölçümleri ve çalıştığı yer ([ZITADEL'i izlemek](46-zitadel.md)) | 60 sn |
| Makine | Ana makine: buluttaki bir sanal makine ya da ürününü çalıştıran müşteri sunucusu | Compute Engine, EC2 ya da Azure makinesinde bulutu; diğerlerinde o sunucudaki ajan: işlemci, bellek, diskler ve ürünün container'ları ([Uzaktan erişim](44-remote-access.md)) | 60 sn |
| Cluster | Üyelerinin rolünü alır: tek bir kaynakta toplanmış NATS sunucuları, Redis ya da ClickHouse | Üyelerinin son okumaları, birleştirilmiş ([Cluster'lar](21-clusters.md)) | 10 sn |
| Ürün grubu | Bir ürünü oluşturan kaynaklar; örneğin veritabanı ve proxy'siyle ZITADEL. Her biri kendi başına kaynak olarak kalır | Üyelerinin son okumaları ([Ürün grubu ayarları](#ürün-grubu-ayarları)) | 30 sn |

Her kaynağın projede benzersiz bir adı, bir aralığı, bir **Topla** anahtarı ve isteğe bağlı bir açıklaması vardır. **Bağlantıyı test et**, ayarları yazıldığı haliyle ve saklı gizli bilgilerle birlikte kaydetmeden önce dener; **Şimdi topla** hemen bir toplama çalıştırır. Yeni bir kaynak türü kodda bir kez eklenir ve her yerde görünür: bkz. [wizmoni üzerinde çalışmak](14-development.md).

Her tür özelliklerini tek bir yerde bildirir: rolünü, bir cluster'da gruplanıp gruplanamayacağını, hangi ilişkileri başlatıp kabul edebileceğini, kanalları ve okunabilir mesajları olup olmadığını ve varsayılan aralığını. Formlar, ilişki düzenleyicisi, harita, kurallar, Explorer ve yedekler türlerin adını değil bu özellikleri okur; böylece hiçbir şey NATS'ın orada olduğunu varsaymaz: API'lerden, bir Redis'ten ve bir ClickHouse'tan oluşan bir proje, bir kuyruk etrafında kurulmuş bir proje gibi çalışır.

### Türü tanımak ve değiştirmek

Bir sunucudan kaynak eklenirken wizmoni her konteynerin ne olduğunu kendisi anlar: önce imajından, sonra ayarlarından, adından ve portlarından. nginx bir proxy, Next.js konteyneri bir web uygulaması, ZITADEL imajı bir ZITADEL sunucusu olur. Yalnızca diğerlerini hazırlayan ya da kontrol eden konteynerler (`migrate` ya da `healthcheck` gibi) yardımcı olarak listelenir ve seçili gelmez. Hakkında hiçbir ipucu olmayan worker olur.

- Liste her türün neden seçildiğini gösterir; eklemeden önce değiştirebilirsin.
- Var olan kaynaklardan bazıları başka bir türe benziyorsa **Kaynaklar** sayfası bunu söyler. **Türleri düzelt** doğru olanları önerir; hepsini birlikte değiştir ya da olduğu gibi bırak, not kaybolur.
- Worker, API, web uygulaması, proxy ve ZITADEL türleri kendi ayarlarından da birbirine çevrilebilir. İlişkiler, geçmiş ve çalıştığı yere bağlantı korunur; açık bulgular yeni türün karşılık gelen kuralına taşınır.

### NATS sunucusu ayarları

- **İzleme URL'i** — zorunlu; örneğin `http://10.0.0.5:8222`. **İzleme erişimi** altında, bir ters vekilin (reverse proxy) arkasındaki izleme portu için basic, bearer ya da başlık kimlik doğrulaması ve TLS taşıyabilir.
- **İstemci URL'i** — isteğe bağlı; örneğin `nats://10.0.0.5:4222` ya da `tls://nats.internal:4222`. Subject listelemek, mesajlara göz atmak ve stream yedeklemek için gerekir.
- **İstemci kimlik doğrulaması** — yok, token, kullanıcı ve şifre, NKey seed'i ya da bir `.creds` dosyası. **İstemci TLS'i** özel bir CA, karşılıklı TLS (mTLS) için istemci sertifikası ve anahtarı, beklenen sunucu adı ve test ortamı için doğrulamayı atlama seçeneğini alır. Adres sertifikada geçmeyen bir iç host adıysa sertifika, her istemci bağlantısında ve sertifika kontrolünde bu sunucu adına göre doğrulanır.
- **Hesap** — okunacak JetStream hesabı; hesap yoksa `$G`.
- **Dead-letter stream'leri** — adında `dlq` ya da `dead` geçenlere ek olarak dead-letter sayılacak stream adları.
- **Çalıştığı yer** — bir sanal makine (Compute Engine, EC2 ya da Azure), bir servis (ECS ya da Container Apps), Docker, Kubernetes ya da diğer; aynı alan Redis, ClickHouse ve PostgreSQL'de de vardır, PostgreSQL ayrıca Cloud SQL, RDS ya da Azure Database for PostgreSQL olabilir. wizmoni'nin sunucunun kendi protokolünün yanında neleri okuyacağını belirler: bir sanal makinede durumunu, buluttaki loglarını ve yedek olarak disk snapshot'larını; ECS ve Container Apps'te görevleri ya da replikaları, loglarını ve sürümlerini; Docker'da container'ın durumunu, süreçlerini ve loglarını ve yedek olarak tanımını; Kubernetes'te pod'ları, logları ve olayları, rollout'ları ve namespace'in cert-manager sertifikalarını. **Diğer** seçiliyse wizmoni yalnızca sunucunun kendisini okur.

Gizli bilgiler — şifreler, token'lar, seed'ler, `.creds` dosyaları ve özel anahtarlar — şifreli saklanır ve bir daha gösterilmez. Saklı değeri korumak için alanı boş bırak; **Saklanan gizli bilgiyi kaldır** hepsini siler.

### Worker ayarları

- **Platform** — yok ya da Google Cloud, AWS ve Azure servislerinden biri, Kubernetes veya Docker. Bkz. [Worker'lar, API'ler, endpoint'ler ve ilişkiler](05-workers-relations.md).
- **NATS bağlantı adı** — worker'ın NATS bağlantılarının kullandığı ad; `*` joker karakterdir (`order-worker-*`). Hiçbir platform bildirmediğinde eşleşen bağlantılar instance olarak sayılır.
- **Instance başına eşzamanlılık** ve **instance başına saniyede mesaj** — kapasite tahminlerini iyileştiren isteğe bağlı bilgiler.

### API ayarları

- **Platform** — yok, Cloud Run servisi, ECS servisi, Lambda, Container App, App Service, Kubernetes ya da Docker; alanları worker'ınkiyle aynıdır. Bkz. [Worker'lar, API'ler, endpoint'ler ve ilişkiler](05-workers-relations.md).
- **Gecikme hedefi** — API'nin değerlendirildiği 95. yüzdelik, milisaniye cinsinden (varsayılan 2000).
- **Hata hedefi** — API'nin izin verilen 5xx yanıt payı, yüzde olarak (varsayılan 1).
- **Instance başına eşzamanlı istek** — yalnızca Cloud Run dışında; kapasite hesabı için bir instance'ın aynı anda işlediği en fazla istek. Cloud Run bunu kendisi bildirir.
- **NATS bağlantı adı** — worker'daki gibi; hiçbir platform instance bildirmediğinde kullanılır.
- **Sağlık kontrolü** — isteğe bağlı: wizmoni'nin her toplamada çağırdığı bir `http://` ya da `https://` adresi; endpoint kontrolündeki yöntem, beklenen durum, gövde metni, zaman aşımı, başlıklar, kimlik doğrulama ve TLS ile.

### Web sunucusu, web uygulaması ve ZITADEL ayarları

Bkz. [Web sunucularını ve web uygulamalarını izlemek](45-web.md) ve [ZITADEL'i izlemek](46-zitadel.md#ayarlar).

### Redis ayarları

- **Nerede çalışır** — kendi yönettiğin (herhangi bir Redis, herhangi bir yerde), Google Cloud Memorystore, Amazon ElastiCache ya da Azure Redis (Azure Managed Redis ve Azure Cache for Redis). Yönetilen bir Redis için adını ve bulutunun bağlantısını ver; adres örnekten gelir, Memorystore'da sunucu CA'sıyla birlikte. Memorystore ayrıca projeyi ve bölgeyi, bağlantıda da *Memorystore Redis Viewer* rolünü ister.
- **Adres** — `redis://host:port` ya da TLS için `rediss://`. Adreste kullanıcı ya da şifre olmaz.
- **ACL kullanıcısı ve şifre** — şifreli saklanır; varsayılan kullanıcı için kullanıcıyı boş bırak.
- **Zaman aşımı** ve **TLS** — doğrudan bağlantı için.

Doğrudan bağlantıyla wizmoni INFO, PING ve SLOWLOG okur: `maxmemory`'ye ve tahliye politikasına göre bellek, parçalanma, istemciler, komut başına p50/p99 ile saniyedeki komutlar, isabet oranı, tahliyeler, süresi dolanlar, reddedilen bağlantılar, kalıcılık ve replikasyon. Doğrudan bağlantısı olmayan yönetilen bir Redis'te bulutunun ölçtüğü değerler oradan gelir; örneğin durumu, katmanı, boyutu, sürümü, bakım penceresi ve düğüm belleğiyle birlikte.

### ClickHouse ayarları

HTTP adresi, salt okunur bir kullanıcı, varsayılan veritabanı, TLS, `remote_servers` cluster adı ve nerede çalıştığı. Bkz. [ClickHouse'u izlemek](20-clickhouse.md).

### Makine ayarları

Buluttaki bir makine diğer kaynaklar gibi eklenir: Compute Engine, EC2 ya da Azure'u seç, adını ve bağlantısını ver ya da makinelerini **Kaynakları bul** ile listele. Durumunu, işlemcisini ve ağını bulutu bildirir; makineye hiçbir şey kurulmaz. Bellek ve diskler için makinede bulutun kendi ajanı gerekir (CloudWatch agent, Ops Agent); Azure belleği kendisi bildirir ama bir diskin ne kadar dolu olduğunu bildirmez.

Müşterideki bir makinenin ayarı yoktur: On-prem sayfasının **Uzaktan erişim** sekmesinden eklenir ve adresi yalnızca ajanının açtığı bağlantının içinde vardır. Müşteri sunucusundaki diğer servisler için de böyledir: oradan adres ve parola girmeden eklenirler; eşikler ve aralık gibi diğer ayarları her zamanki gibi buradan değiştirilir.

### Cluster ayarları

Üyelerinin türü, isteğe bağlı bir quorum ve bir not; üyeler cluster'ın sayfasında seçilir. Bkz. [Cluster'lar](21-clusters.md).

### Ürün grubu ayarları

Bir grup bir **ürüne** aittir: ZITADEL, Keycloak ya da bir başkası. Üyelerini formda seç ya da bir ZITADEL'in sayfasındaki **Grubu oluştur** ile başla. Her üye için ürünün ona **gerek duyup duymadığını** söyle: gerekli bir üye çalışmıyorsa ürün çalışmıyor, gerekli olmayan bir üye çalışmıyorsa ürün sorunlu sayılır.

Grubun sayfası kaç üyenin sağlıklı, sorunlu ya da kapalı olduğunu; her üyenin görevini (giriş, veritabanı, proxy…) ve durumunu; eksik olanı, örneğin veritabanı eklenmemiş bir ZITADEL'i gösterir. **Kaynaklar** sayfasında ve haritada üyeler tek bir çerçevenin içinde durur. Tek bir yedek politikası bütün grubu bir set olarak saklayabilir ([Yedekler](09-backups.md)).

| Kural | İzlediği |
|---|---|
| `stack.member.down` | Çalışmayan üye; ürün ona gerek duyuyorsa kritik |
| `stack.role.missing` | Üründe olup grupta olmayan parça |
| `stack.empty` | Üyesi olmayan grup |

Ürün grubu ile [cluster](21-clusters.md) farklı şeylerdir: cluster, aynı veriyi tutan aynı türdeki sunucuları; grup, bir ürünün farklı parçalarını bir araya getirir. Bir cluster da grubun üyesi olabilir.

### Endpoint ayarları

- **Adres** — `https://api.example.com/health`, `http://10.0.0.7:8080/ready` ya da `tcp://db.internal:5432`.
- **Yöntem**, **beklenen durum** (`200-399`, `200,204`, `2xx`), **gövdede geçmeli**, **zaman aşımı** ve **yavaş** eşiği.
- Her satıra bir `Ad: değer` olacak şekilde **başlıklar** ve **kimlik doğrulama**: basic, bearer ya da adlandırılmış bir başlık.
- **TLS**: özel bir CA, istemci sertifikası ve anahtarı, sunucu adı ya da doğrulamayı atlamak. Sertifikanın kalan gün sayısı her kontrolde ölçülür.

## Bir kaynağın sekmeleri

| Sekme | Ne zaman görünür | Ne içerir |
|---|---|---|
| Genel bakış | Her zaman | Türüne göre düzenlenmiş canlı metrikler, geçmiş, ilişkiler ve bulgular |
| Sorgu Gezgini | Türü ya da çalıştığı yer soru yanıtlayabiliyorsa | [Server Query Explorer](22-explorer.md) |
| Loglar | Logları olan bir yerde çalışıyorsa (bir bulut, Kubernetes, Docker) ya da bir ClickHouse veya PostgreSQL ise | [Logs Explorer](23-logs.md) |
| Revizyonlar ve trafik | Cloud Run, ECS, Lambda, Container Apps, App Service ya da Kubernetes'te çalışıyorsa | [Revizyonlar ve trafik](24-revisions-certificates.md) |
| Sertifikalar | Bir TLS adresi varsa | [Sertifikalar](24-revisions-certificates.md#sertifikalar) |
| Çalıştırmalar | Bir Cloud Run job'ı, ECS zamanlanmış görevi, Container Apps işi ya da Kubernetes CronJob ise | [İş çalıştırmaları](35-executions.md) |
| Yedekler | Yedeklenebiliyorsa | Politikaları ve çalıştırmaları ([Yedekler](09-backups.md)) |
| Güvenlik | Müşteri makineleri dışında her zaman | Kontrolleri, saldırıları ve taramaları ([Güvenlik](31-security.md)) |
| Maliyet | Endpoint'ler ve ürün grupları dışında her zaman | [Maliyetlerdeki](30-costs.md) payı |
| Ayarlar | Her zaman | Yukarıdaki form |

Bir cluster'ın ya da ürün grubunun üyesi sekmelerinden ona bağlanır; grup da üyelerini listeler.

## Genel bakış ekranı

Proje genel bakışı sistemin tamamını her kaynak türü için geçerli terimlerle anlatır; proje worker'lı bir kuyruk da olsa, bir grup API de olsa, ikisi birden de olsa aynı biçimde okunur. Birkaç saniyede bir yenilenir.

| Kutu | Neyi sayar |
|---|---|
| **Gelen iş** | Sisteme dışarıdan saniyede giren iş: başka hiçbir şeyin çağırmadığı servislere gelen istekler, izlenen hiçbir servisin yazmadığı kuyruklara gelen mesajlar ve hiçbir şeyin beslemediği servislerin ürettikleri. Bir API'nin bir istekten sonra yayınladığı mesaj o istekle aynı iştir; bu yüzden girdiği yerde bir kez sayılır. Dead-letter kuyrukları gelen iş sayılmaz. |
| **İşlenen iş** | Servislerin saniyede bitirdiği iş: onayladıkları mesajlar ve yanıtladıkları istekler. |
| **Bekleyen iş** | Şu an kuyruklarda bekleyen iş: henüz teslim edilmemiş ya da teslim edilip onaylanmamış. |

Üçü de [sistem modelinden](07-capacity.md) gelir: her türün adaptörü kaynaklarının ne aldığını, ne bitirdiğini ve ne tuttuğunu söyler, ilişkiler de işin nereden girdiğini. Sonradan eklenen bir tür, ekranda değişiklik gerekmeden aynı kutularda sayılır. Projede bir kutuyu ölçen hiçbir şey yoksa kutu `—` gösterir; örneğin kuyruğu olmayan bir projede bekleyen iş.

Topolojinin yanındaki sağlık panelinin göstergesi, tüm kaynaklar arasında sınırına en yakın ölçülmüş boyutu (bir stream'in ya da sunucunun depolaması, bir önbelleğin belleği, bir CPU, istemci bağlantıları) gösterir ve adını yazar; panel ayrıca açık bulguları, kaç kaynağın çalıştığını ve projede varsa çalışan instance'ları, istek hızlarını ve depo işlemlerini listeler. Alttaki tablo her kaynağı durumu, kendi throughput'u ve üzerinde bekleyen işle listeler.

<!-- foot -->
← Önceki: [Kurulum ve çalıştırma](02-install.md) · [Dokümantasyon](README.md) · Sonraki: [NATS'ı izlemek](04-nats.md) →
<!-- /foot -->

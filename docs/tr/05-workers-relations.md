<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/05-workers-relations.md)
<!-- /nav -->

# Worker'lar, API'ler, endpoint'ler ve ilişkiler

Worker, NATS'tan tüketen ya da ona yayınlayan ve başka şeyleri çağıran bir servistir; API, isteklere yanıt veren ve NATS'a yazıp ondan okuyabilen bir servistir; endpoint ise bir şeyin bağımlı olduğu bir adrestir. İlişkiler bunları birbirine bağlar; ortak metrikler ve harita buradan gelir.

## Worker platformları

| Platform | Ne okur | Neyle ölçekler | Yeniden boyutlandırma (CPU, bellek) |
|---|---|---|---|
| Yok | NATS'tan instance'lar: eşleşen bağlantı adları ya da bir push consumer'ın abonelikleri | — | — |
| Cloud Run servisi | Instance sayısı, CPU ve bellek kullanımı (Cloud Monitoring), en az ve en çok instance, CPU kısıtlaması, revision, limitler | `scaling.minInstanceCount` (servis manuel ölçekleme kullanıyorsa manuel sayı) | Container limitleri, yeni bir revision olarak |
| Cloud Run worker pool | Manuel instance sayısı, aynı kullanım değerleri, limitler | `scaling.manualInstanceCount` | Container limitleri |
| Cloud Run job | Çalışan görevler, çalıştırma başına görev, paralellik, son ve son biten çalıştırma ile sonucu, yeniden denemeler, limitler | — (çalıştırmalar halinde çalışır) | — (görev şablonunu düzenle) |
| ECS servisi | Görevler (istenen, çalışan), otomatik ölçeklemesinin sınırları, servisin ve Container Insights varsa her görevin CPU ve belleği, görev tanımı, imaj, boyut | `desiredCount` | CPU ve bellek, yeni bir görev tanımı olarak |
| ECS zamanlanmış görevi | EventBridge'deki zamanlamaları, çalışan görevler, son ve son biten çalıştırma ile sonucu, boyut | — (zamanlamasına göre çalışır) | — (görev tanımını düzenle) |
| Lambda işlevi | Aynı anda çalışanlar, durum, son güncelleme, imaj ya da çalışma ortamı, bellek | — (AWS her çağrı için bir tane başlatır) | Bellek; CPU onu izler |
| Container App | Çalışan her revizyonun replikaları ve yeniden başlamaları, CPU ve bellek, en az ve en çok replika, imaj, boyut | `scale.minReplicas` | İlk container'ın CPU ve belleği, yeni bir revizyon olarak |
| Container Apps işi | Çalışan replikalar, paralellik, son ve son biten çalıştırma ile sonucu, boyut | — (çalıştırmalar halinde çalışır) | — (işi düzenle) |
| App Service | Planının instance'ları, durumları, CPU ve bellekleri, imaj ya da çalışma ortamı | Planın instance sayısı | Planın boyutu |
| Kubernetes | Replica'lar (istenen, hazır), pod'lar ve yeniden başlamalar, `metrics.k8s.io`'dan CPU ve bellek, limitler | Deployment'ın ya da stateful set'in `/scale` alt kaynağı | Container'ın limitleri ve request'leri |
| Kubernetes CronJob | Aktif job'lar, tamamlanma sayısı, paralellik, son ve son biten job ile sonucu, başarısız pod'lar, limitler | — (zamanlamasına göre çalışır) | — (job şablonunu düzenle) |
| Docker | Bir compose servisinin ya da bir container'ın çalışan container'ları, yeniden başlamalar | `docker compose up --scale` | — (compose dosyasını düzenle) |

- **Cloud Run**, projede `run.services.get` ve `run.services.update` (ya da worker pool karşılıkları) ile `monitoring.timeSeries.list` izinleri olan bir Google Cloud kimlik bilgisi ister.
- **ECS, Lambda, Container Apps ve App Service** bulutlarına bir bağlantı ister. Bağlantının nasıl kurulduğunu, hangi yetkileri gerektirdiğini ve servisler arasındaki farkları [Google Cloud, AWS ve Azure](48-clouds.md) anlatır.
- **Kubernetes** API sunucusuna üç yoldan ulaşır. Küme içindeyken API URL'ini boş bırak; wizmoni pod'un servis hesabını kullanır. Dışarıdan API URL'ini, bir token'ı ve kümenin CA'sını ver. GKE, EKS ve AKS'te kümeyi [bulutunun bağlantısından](48-clouds.md#buluttaki-kubernetes) seç. Hesabın deployment ya da stateful set ile onun `scale` alt kaynağında `get` ve `patch`, pod'larda `list`, kullanım için de `pods.metrics.k8s.io` üzerinde `get` ve `list` izni olmalı.
- **Docker** yerel soketi ya da `tcp://host:2376` adresindeki uzak bir engine'i, engine'in güvendiği istemci sertifikası ve anahtarıyla okur. Bir compose servisini ölçeklemek için compose'lu docker CLI ve compose dosyasının yolu gerekir.
- **Job'lar** — istek karşılamak yerine çalışıp biten bir worker: bir *Cloud Run job*'u, *ECS zamanlanmış görevi*, *Container Apps işi* ya da workload'u *CronJob* olan bir *Kubernetes* worker'ı. Revision ve ölçekleme yerine bir **Çalıştırmalar** sekmesi vardır: çalışmaları, görevleri ve logları, override'larla hemen çalıştırma, durdurma, silme ve zamanlamayı duraklatma. Bir servisi iki çalışma arasında yargılayan kurallar (instance yok, hazır değil, en çok sınırında, yeniden başlamalar, sessiz çıktı, fazla kaynak) job için sessiz kalır; son biten çalıştırma başarısız olunca `worker.job_failed` bir bulgu açar. Bkz. [Job çalıştırmaları](35-executions.md).

## API'ler

API, worker'la aynı platformlarda çalışır; yalnızca istek almayan worker pool'lar ve işler bunun dışındadır. NATS'a ve endpoint'lere de aynı şekilde bağlanır. Onu ayıran, neyle değerlendirildiğidir: trafiği.

| Değer | Nereden gelir |
|---|---|
| Durum sınıfına göre (2xx–5xx) saniyedeki istek | Cloud Run: `run.googleapis.com/request_count`, sınıf başına toplanır. ECS: Application Load Balancer'ının hedef grubu. Lambda: çağrılar; hatalar ve kısıtlanan çağrılar 5xx sayılır. Container Apps: `Requests`. App Service: `Http2xx`'ten `Http5xx`'e |
| Hata oranı (5xx payı) ve 4xx payı | Aynı sayımlar |
| Gecikme p50, p95, p99 ve ortalama | Cloud Run: revizyonlar arasında tek bir dağılımda birleştirilen `request_latencies`; yüzdelikler bu dağılımdan okunur, böylece tek okuma hepsini verir. ECS ve Lambda: CloudWatch'ın yüzdelikleri. Container Apps ve App Service: yalnızca ortalama |
| Instance başına aynı anda işlenen istek ve sınırı | Cloud Run: `container/max_request_concurrencies` ve servisin eşzamanlılık ayarı; diğer platformlarda elle girilen bir sınır |
| İşlenmekte olan istek | Little yasası: saniyedeki istek × ortalama gecikme |
| Sağlık kontrolü | Her toplamada wizmoni'den API'nin sağlık adresine bir istek: çalışıyor mu, yanıt süresi, durum kodu, sertifika |
| Instance'lar, CPU, bellek, sınırlar, CPU tahsisi, revizyon | Worker'daki gibi platformdan |

- Bulutlar istekleri dakika dakika sayar ve bir iki dakika gecikmeyle yayınlar. wizmoni son dakikayı en fazla dakikada bir, AWS'te iki dakikada bir okur ve aradaki toplamalarda yeniden kullanır. Cloud Run'da bu, API başına dakikada üç Monitoring okumasıdır; worker'ın da istediği `monitoring.timeSeries.list` izniyle.
- Application Load Balancer'ı olmayan bir ECS servisinde, Kubernetes'te, Docker'da ya da platform yokken istek değerleri yoktur; API'nin dışarıdan yanıt verip vermediğini sağlık kontrolü, instance'larını ve kullanımını platform gösterir.
- Her API'nin iki hedefi vardır: 95. yüzdelik için bir **gecikme hedefi** (varsayılan 2000 ms) ve 5xx payı için bir **hata hedefi** (varsayılan %1). Dakikada en az on istekte hata hedefini kaçırırken API bozulmuş, sağlık kontrolü başarısızken erişilemez görünür.
- Önce worker olarak eklenmiş bir kaynak, ayarlarından API'ye (ve geri) çevrilebilir. İlişkiler, geçmiş ve platform bağlantısı kalır; açık bulgular aynı adlı API kuralına taşınır, böylece hâlâ geçerli olan bir şey yeniden duyurulmaz.
- Flow'lar bir API'nin instance sayısını ve boyutunu worker'ınki gibi ayarlayabilir; bir consumer'a göre otomatik ölçekleme worker'a özgü kalır, çünkü API'yi platform trafiğine göre ölçekler.

| Kural | Ne zaman tetiklenir |
|---|---|
| API erişilemiyor | Art arda iki sağlık kontrolü başarısız olursa (kritik) |
| API hata oranı yüksek | 10 toplamadaki 5xx payı, en az 20 istekte hata hedefinin üstündeyse; hedefin beş katında kritik |
| İsteklerin çoğu reddediliyor (4xx) | 10 toplamadaki 4xx payı %25 ya da üstündeyse |
| API yavaş | p95 10 toplama boyunca gecikme hedefinin üstünde kalırsa; hedefin iki katında kritik |
| API trafiği kesildi | Önceki 40 toplamada dakikada en az 3 istek varken 20 toplama boyunca hiç istek gelmezse |
| Eşzamanlılık sınırına yakın | Instance başına aynı anda işlenen istek 6 toplama boyunca sınırın %80'indeyse; instance üst sınırındayken kritik |
| Yanıtlardan sonra CPU kısılıyor | NATS ile de çalışan bir API'ye CPU yalnızca istek sırasında veriliyorsa |

API'nin worker'la paylaştığı platform kuralları ve tüm varsayılanlar [Bulgular ve kurallar](06-findings-rules.md) sayfasındadır.

## Endpoint'ler

Endpoint kaynağı bir HTTP ya da TCP adresini kendi aralığında kontrol eder: yanıt veriyor mu, ne kadar hızlı, hangi durum koduyla, gövdede beklenen metin var mı ve TLS sertifikasının kaç günü kaldı. Ekranı bu değerleri, geçmişlerini ve onu hangi servislerin çağırdığını gösterir.

| Kural | Ne zaman tetiklenir |
|---|---|
| Endpoint kapalı | Art arda iki kontrol başarısız olursa (kritik) |
| Endpoint yavaş | Art arda üç kontrol endpoint'in yavaş eşiğinden uzun sürerse |
| Sertifikanın süresi doluyor | Sertifikanın 21 günden az süresi kaldıysa (5 günün altında kritik) |

## İlişkiler

İlişkileri **Topoloji** sayfasında oluştur. Neyin neye bağlanabileceği her türün özelliklerinden — başlatabildiği ve kabul ettiği ilişkilerden — çıkar; bu yüzden yeni bir tür, yeni ilişki tipleri gerektirmeden yerine oturur:

| İlişki | Kimden → kime | Ne taşır |
|---|---|---|
| Tüketir | Servis → hub | Bir JetStream consumer'ı (stream ve durable adı) ya da bir core subject |
| Üretir | Servis → hub | Yayınladığı subject'lerle birlikte bir stream |
| Çağırır | Servis → endpoint ya da servis → servis | Bir not; örneğin yol ya da amaç. Bir web sunucusu önünde durduğu servisleri çağırır |
| Kullanır | Servis → depo ya da ZITADEL | Bir not; trafiği deponun işlemleri ya da ZITADEL'e gelen istekler temsil eder. Çökmüşse ilişki durmuş olarak işaretlenir |
| Bağımlıdır | Herhangi bir kaynak → herhangi bir diğeri | Bir not. Ölçülen bir akış yoktur: biri çalışmak için diğerine ihtiyaç duyar; örneğin başka bir sunucuya ihtiyaç duyan bir sunucu. Diğeri arızalandığında bu kaynak onun etki alanında görünür. |

Bir [cluster](21-clusters.md)'a ait bir NATS sunucusuna giden ilişkiler cluster'a aittir; cluster her replike stream'i bir kez okur ve cluster sayfası mevcut ilişkileri geçmişleriyle birlikte oraya taşır.

Harita kaynakları role göre sütunlara dizer — yalnızca yayınlayan servisler, kanallarıyla hub'lar, servisler, depolar ve endpoint'ler — ve her ilişkiyi oranı ve backlog'uyla, diğer kutuya bakan kenardan çıkan bir eğri olarak çizer; aynı iki kutu arasındaki birden fazla ilişki üst üste binmek yerine yelpaze gibi açılır. Çağrılar noktalı, bağımlılıklar kesik çizgilidir. Bir cluster ya da [ürün grubu](03-projects-resources.md#ürün-grubu-ayarları), üyeleri içinde duran tek bir çerçeveli kutudur. Bir kaynağın üzerine gelince bağlı olmadığı her şey soluklaşır.

**Düzenle** kutuları istediğin yere sürüklemeni sağlar (bu sırada bağlantılar kapalıdır); kutular 8 piksellik bir ızgaraya oturur, klavyeyle odaklanan bir kutu ok tuşlarıyla, Shift ile daha uzağa taşınır. **Yerleşimi kaydet** (yöneticiler) konumları projedeki herkes için saklar; **Otomatik yerleşim** sütunlara geri döner. Sonradan eklenen bir kutu, sen taşıyana kadar otomatik bir yer alır.

## Ortak metrikler

Her tüketim ilişkisi için worker ekranı varışı, işlemeyi, backlog'u, boşaltma süresini, teslim çarpanını ve şunları gösterir:

- **Instance başına oran.** Instance'lar meşgulken *ölçülür* — onay bekleyen mesajlar `max_ack_pending`'in %80'i ya da üstündeyse veya mevcut hızla en az beş saniyelik iş kuyruktaysa. Worker'da sen ayarladıysan *yapılandırılmış*tır. Aksi halde bir *alt sınır*dır: boşta bekleyen bir worker yapabileceğini değil, gelen kadarını işler.
- **Kullanım** — varışın, mevcut instance'ların kapasitesine oranı.
- **Gereken instance** — varışın, hedef kullanımda (varsayılan %70, bkz. Ayarlar) instance başına orana bölümü. Oran alt sınırsa gereksinim bir üst sınırdır ve bunu söyler.

Çekişler arasında bir saniyelik mesajın birikmesine izin veren bir toplu (batch) consumer doymuş değildir; bu yüzden daha fazla instance istemez.

## Elle ölçeklemek ve boyutlandırmak

Platformu bir sayı kabul eden worker ya da API'de **Instance sayısını ayarla**, bir onaydan sonra ölçekler. Onay mevcut ve yeni sayıyı, ayrıca onunla birlikte değişecek olanı söyler: otomatik ölçeklemenin bir sınırı ya da aynı App Service planındaki diğer uygulamalar. Lambda'nın ve işlerin ayarlanacak bir sayısı yoktur. Her ölçekleme denetim kaydına yazılır. CPU ve belleği değiştirmek bir flow aksiyonudur; böylece planlanabilir, dry run'da denenebilir ve zamanlanabilir: bkz. [Flow'lar ve otomatik ölçekleme](08-flows.md).

<!-- foot -->
← Önceki: [NATS'ı izlemek](04-nats.md) · [Dokümantasyon](README.md) · Sonraki: [Bulgular ve kurallar](06-findings-rules.md) →
<!-- /foot -->

<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/48-clouds.md)
<!-- /nav -->

# Google Cloud, AWS ve Azure

Bir Google Cloud, AWS ya da Azure hesabını bir kez bağla; wizmoni orada çalışanlarla kendi sunucularınla çalıştığı gibi çalışır: metrikler, loglar, ölçekleme, yeni sürümler, yedekler, maliyetler, gizli değerler ve güvenlik. Bu sayfa her bulutun nasıl bağlandığını, bunun hangi yetkileri gerektirdiğini, her servisin neler yapabildiğini ve okumanın neye mal olduğunu anlatır.

## Ne nerede çalışır

| wizmoni'de | Google Cloud | AWS | Azure |
|---|---|---|---|
| Worker | Cloud Run servisi ya da worker pool | ECS servisi, Lambda işlevi | Container App, App Service |
| Çalışıp biten worker | Cloud Run job | ECS zamanlanmış görevi | Container Apps işi |
| API, web uygulaması | Cloud Run servisi | ECS servisi, Lambda işlevi | Container App, App Service |
| PostgreSQL | Cloud SQL | RDS, Aurora | Azure Database for PostgreSQL |
| Redis | Memorystore | ElastiCache | Azure Cache for Redis, Azure Managed Redis |
| Makine | Compute Engine | EC2 | Sanal makine |
| Kubernetes | GKE | EKS | AKS |
| Metrikler ve loglar | Cloud Monitoring, Cloud Logging | CloudWatch | Azure Monitor, Log Analytics |
| [Maliyetler](30-costs.md) | BigQuery'ye faturalama dışa aktarımı | Cost Explorer | Cost Management |
| [Yedek hedefi](09-backups.md#hedefler) | Cloud Storage | S3 | Blob Storage |
| [Gizli değer deposu](41-environments-secrets.md#gizli-değer-depoları) | Secret Manager | Secrets Manager, SSM Parameter Store | Key Vault |
| [Güvenlik bulguları](31-security.md#bulut-güvenliği) | Security Command Center | GuardDuty, Security Hub | Defender for Cloud |
| [Adres engelleme](31-security.md#adres-engelleme) | VPC güvenlik duvarı, Cloud Armor | AWS WAF, ağ listesi (network ACL) | WAF ilkesi, ağ güvenlik grubu |
| Kim neyi değiştirdi | Cloud Audit Logs | CloudTrail | Activity log |
| [Denetim kaydının kopyası](31-security.md#denetim-kaydı-dışa-aktarımı) | Cloud Storage, BigQuery | S3 | Blob Storage |
| [Bir ürünün imaj deposu](43-onprem.md#i̇maj-deposu) | Artifact Registry | ECR | Container Registry |

Kendi kurduğun sunucular (NATS, ClickHouse, bir proxy ya da ZITADEL gibi) üçünün de makinelerinde ve Kubernetes'inde, ayrıca ECS'te ve Container Apps'te çalışabilir. Bunu **Çalıştığı yer** alanında belirt; sunucunun sayfası o zaman instance'larını, loglarını ve olaylarını da gösterir.

AWS App Runner bilerek dışarıda bırakıldı: AWS onu artık yeni müşterilere açmıyor. Aynı iş için ECS kullan.

## Bir bulutu bağlamak

**Proje ayarları → Sağlayıcılar ve bağlantılar** sayfasını aç, bulutu seç ve bir bağlantı ekle. **Test et** hiçbir şeyi değiştirmeden bağlantıyı dener. Bir projenin aynı buluta, her hesap için bir tane olmak üzere birden çok bağlantısı olabilir.

### Google Cloud

Bir hizmet hesabının anahtar dosyasıyla, uygulama varsayılan kimlik bilgileriyle ya da wizmoni'nin çalıştığı makinenin metadata sunucusuyla oturum aç. Son ikisi hiçbir şey saklamaz.

### AWS

| Oturum açma yolu | Ne zaman |
|---|---|
| **Erişim anahtarı** | wizmoni AWS'in dışında çalışıyorsa. Onun için bir IAM kullanıcısı oluştur, anahtarın kimliğini ve gizli kısmını gir |
| **Bu makinenin yetkisi** | wizmoni AWS'te çalışıyorsa. Makinesinin, container'ının ya da pod'unun rolünü veya ortamındaki AWS anahtarlarını kullanır ve hiçbir şey saklamaz |

- **Bölge**, kaynaklarının çoğunun bulunduğu yerdir. Bir kaynak başka bir bölge belirtebilir.
- **Üstlenilecek rol** isteğe bağlıdır. wizmoni bu rolü birer saatliğine üstlenir. Başka bir hesabı okumak ya da anahtarın kendisini yetkisiz bırakmak için kullan. **Harici kimlik** alanını yalnızca rolün güven ilkesi istiyorsa doldur.

### Azure

| Oturum açma yolu | Ne zaman |
|---|---|
| **Uygulama** | wizmoni Azure'un dışında çalışıyorsa. Microsoft Entra ID'de bir uygulama kaydet; kiracı kimliğini, istemci kimliğini ve bir gizli anahtar ya da sertifika gir |
| **Yönetilen kimlik** | wizmoni Azure'da çalışıyorsa. Makinesinin, uygulamasının ya da pod'unun kimliğini kullanır ve hiçbir şey saklamaz |

Azure Government ve Azure China da desteklenir; **Azure bulutu** alanından seç. **Abonelik kimliği**, başka bir abonelik belirtmeyen kaynakların ait olduğu yerdir.

### Buluttaki Kubernetes

GKE, EKS ya da AKS kümesi için token saklanmaz. Bir **Kubernetes** bağlantısı ekle, **Bir bulut hesabının kümesi** seçeneğini seç ve kümeyi listeden al. wizmoni kısa ömürlü token'ları bulut bağlantısıyla kendisi üretir.

Bağlantının kimliğinin kümenin içinde de yetkisi olmalıdır: EKS'te bir [erişim girdisi (access entry)](https://docs.aws.amazon.com/eks/latest/userguide/access-entries.html), AKS'te bir role binding ya da Azure rolü, GKE'de bir role binding ya da IAM rolü. Bu yetkinin neleri kapsaması gerektiğini [Kubernetes rolü](18-environments.md#kubernetes-gke-ya-da-on-prem) listeler.

## Bağlantının ihtiyaç duyduğu yetkiler

Her bulutun kartında bir **Gereken yetkiler** düğmesi vardır. wizmoni'nin bu bulutla ne yapacağını seç; tam olarak bunun için gereken yetkileri yazar:

- **Google Cloud** — rolleri veren `gcloud` komutları.
- **AWS** — bir IAM ilkesi (`policy.json`) ve onu bağlayan komutlar.
- **Azure** — özel bir rol (`role.json`) ve onu oluşturup atayan komutlar.

İlk iki satırla başla, diğerlerini istediğinde ekle.

| wizmoni ne yapar | Google Cloud rolleri | AWS ve Azure'da |
|---|---|---|
| **Kaynakları göster** | Cloud Run, Compute, Cloud SQL, Memorystore, Cloud Scheduler, Monitoring ve Logging'in Viewer rolleri ile `roles/container.clusterViewer` | Yalnızca okuma: AWS'te `List…`, `Describe…` ve `Get…`, Azure'da `*/read` |
| **Logları oku** | `roles/logging.viewer` | CloudWatch Logs, RDS log dosyaları, makinelerin konsol çıktısı; Log Analytics sorguları ve container logları |
| **Maliyetleri göster** | `roles/bigquery.jobUser`, `roles/bigquery.dataViewer`, `roles/compute.viewer`, `roles/monitoring.viewer` | Cost Explorer; Cost Management |
| **Ölçekle, yayınla ve çalıştır** | `roles/run.developer`, `roles/iam.serviceAccountUser`, `roles/cloudscheduler.admin` | ECS, Lambda, EventBridge ve görevlerle zamanlamalar için `iam:PassRole`; Container Apps ve App Service |
| **Yedekle** | `roles/compute.storageAdmin`, `roles/cloudsql.admin`, `roles/redis.editor`, `roles/storage.objectAdmin` | Anlık görüntüler ve tek bir bucket ya da kapsayıcıdaki dosyalar |
| **Gizli değerleri sakla** | `roles/secretmanager.admin` | Secrets Manager ve SSM; Key Vault'taki gizli değerler |
| **Güvenliği denetle** | `roles/iam.securityReviewer`, `roles/securitycenter.findingsViewer`, `roles/recommender.iamViewer`, `roles/orgpolicy.policyViewer`, `roles/logging.viewer` | IAM, güvenlik duvarları, depolama, veritabanları, kümeler ve bulutun kendi bulguları |
| **Güvenlik sorunlarını düzelt** | Her onarım türü için bir rol ([Bulut güvenliği](31-security.md#bulut-sekmesi-için-yetkiler)) | Her onarımın yaptığı değişiklikler |
| **Adresleri engelle** | `roles/compute.securityAdmin` | WAF ve ağ listesi (network ACL); WAF ilkeleri ve ağ güvenlik grupları |

Eksik bir yetki gerisini bozmaz. O yetkiyi isteyen bölüm neyin eksik olduğunu söyler, diğer her şey çalışmaya devam eder.

## Kaynakları bulmak

Kaynakları tek tek eklemen gerekmez. **Kaynaklar → Kaynakları bul** ya da ayarlardaki bir bağlantının **Kaynakları bul** düğmesi; bir Google Cloud, AWS, Azure, Docker ya da Kubernetes bağlantısının arkasında çalışanları listeler.

wizmoni her birini imajından, adından ve portlarından tanır: PostgreSQL container'ını PostgreSQL, bir fonksiyonu worker olarak önerir. Türü yanlış tahmin ettiyse düzelt, istediklerini seç ve hepsini birlikte ekle. Zaten kaynak olanlar ayrı listelenir; böylece her deploy'dan sonra yeniden bakabilirsin. Bakmak yalnızca okur.

- **Google Cloud** bir projeyi tüm bölgeleriyle listeler.
- **AWS** her seferinde bir bölgeyi listeler. Bağlantının kendi bölgesi için alanı boş bırak.
- **Azure** bir aboneliği listeler.
- **Kubernetes** kümenin tamamını, token yalnızca bir namespace'i okuyabiliyorsa o namespace'i listeler.

## Her servis neler yapabilir

| Servis | İstekler ve gecikme | Instance sayısı | Boyut | Sürümler |
|---|---|---|---|---|
| Cloud Run servisi | Durum koduna göre, p50'den p99'a | En az sayı ya da elle ayarlanan sayı | CPU ve bellek | Trafiği böler, geri alır |
| ECS servisi | Application Load Balancer'ından durum koduna göre, p50'den p99'a | İstenen sayı | CPU ve bellek, yeni bir görev tanımı olarak | Bir görev tanımına geri döner |
| Lambda işlevi | Çağrılar, hatalar ve kısıtlamalar, p50'den p99'a | AWS her çağrı için bir tane başlatır | Bellek; AWS CPU'yu ona bağlar | Alias üzerinden iki sürüm arasında böler ve geri alır |
| Container App | Durum koduna göre, ortalama gecikme | En az replika | CPU ve bellek | Trafiği böler, geri alır |
| App Service | Durum koduna göre, ortalama gecikme | Planının instance'ları | Planının boyutu | Slotlar arasında paylaştırır, slot değiştirir |

- **ECS** — ECS'in kendisi istek saymaz. Network Load Balancer arkasındaki ya da hiçbir yük dengeleyicisi olmayan bir servis istek değeri göstermez. Girdiğin sayı otomatik ölçeklemenin sınırları dışındaysa sınır da onunla birlikte değişir; pencere bunu baştan söyler.
- **Lambda** — trafiği bölmek ya da geri almak için fonksiyonu `ad:alias` biçiminde yaz. `$LATEST` trafik paylaşamaz.
- **Container Apps** — trafik yalnızca *Multiple* revizyon modunda bölünebilir. *Single* modunda geri almak, eski revizyonun bir kopyasını başlatır.
- **App Service** — bir plan birden çok uygulama taşıyabilir; instance sayısı ve boyutu hepsi için değişir. Pencere planın adını ve kaç uygulama taşıdığını söyler.
- **İşler** — ECS zamanlanmış görevinin ve Container Apps işinin bunların yerine çalıştırmaları vardır: bir tane başlat, durdur, loglarını oku ([Job çalıştırmaları](35-executions.md)).

Sürümler için [Revizyonlar, trafik ve sertifikalar](24-revisions-certificates.md), loglar okunmadan önce her bulutta neyin gerektiği için [Logs Explorer](23-logs.md) sayfasına bak.

## Veritabanları, önbellekler ve makineler

- **PostgreSQL** — wizmoni veritabanının kendisini SQL ile, yanında da yönetilen servisini okur: durum, boyut, depolama, replikalar, otomatik yedekler ve bakım penceresi. Veritabanı yanıt vermediğinde sayfa bulutun onun hakkında söylediklerini yine de gösterir.
- **Redis** — wizmoni Redis'in kendisine ulaşamadığında (özel adreslerde sık görülür) bellek, istemciler, komutlar, isabet oranı ve tahliyeler bulutun metriklerinden gelir.
- **Makineler** — sanal bir makineye betik kurman gerekmez. Durumunu, boyutunu ve CPU'sunu bulutu bildirir. EC2 ve Compute Engine belleği ve diskleri yalnızca makinede CloudWatch agent ya da Ops Agent varsa görür. Azure belleği kendisi bildirir ama disklerin ne kadar dolu olduğunu bildirmez.

## Ne kadar günceldir, okumak neye mal olur

wizmoni okuduğunu bir süre saklar ve ancak ondan sonra yeniden sorar:

| | Google Cloud | AWS | Azure |
|---|---|---|---|
| Metrikler | Yaklaşık bir dakika | Yaklaşık iki dakika | Yaklaşık bir dakika |
| Maliyetler | 6 saatte bir | Günde bir | 6 saatte bir |
| [Bulut güvenliği](31-security.md#bulut-güvenliği) | 10 dakika | 10 dakika | 10 dakika |

Okumaların çoğu ücretsizdir. Şunlar değildir:

- **CloudWatch metrikleri** — AWS okunan her metriği ücretlendirir; 1.000 metrik 0,01 $'dır ([fiyatlar](https://aws.amazon.com/cloudwatch/pricing/)). Bir okuma, yük dengeleyici arkasındaki bir ECS API'si için 11-15, Lambda'daki bir API için 8, ElastiCache için 13, EC2 için en çok 6, RDS için 3 metrik ister. Günde yaklaşık 720 okuma yapılır; yani ECS'teki bir API ayda yaklaşık 3 dolar, bir RDS veritabanı bir dolardan az tutar. Kaynağın ayarlarında daha uzun bir aralık bunu ucuzlatır.
- **Cost Explorer** — her istek 0,01 $ ([fiyatlar](https://aws.amazon.com/aws-cost-management/aws-cost-explorer/pricing/)). AWS maliyetlerinin günde bir okunmasının nedeni budur.
- **Google Cloud metrikleri** — ayda ilk bir milyon zaman serisi ücretsizdir, sonrası milyon başına 0,50 $ ([fiyatlar](https://cloud.google.com/products/observability/pricing)).
- **Azure metrikleri** — ayda ilk bir milyon çağrı ücretsizdir ([fiyatlar](https://azure.microsoft.com/pricing/details/monitor/)).
- **AWS WAF ve Secrets Manager** — bir engelleme kuralının ve saklanan her gizli değerin kendi aylık ücreti vardır. Bunları açtığın sayfalar bunu söyler.

<!-- foot -->
← Önceki: [API ve SDK](47-api-sdk.md) · [Dokümantasyon](README.md) · Sonraki: [Konsolda SDK](49-sdk.md) →
<!-- /foot -->

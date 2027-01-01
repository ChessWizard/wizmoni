<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/35-executions.md)
<!-- /nav -->

# Job çalıştırmaları: bulut job'ları ve Kubernetes CronJob'ları

Çalışıp biten bir worker, bir **Çalıştırmalar** sekmesi alır: her çalışma görevleri, sonucu ve loglarıyla birlikte görünür; job'u override'larla hemen çalıştırabilir, bir çalışmayı durdurabilir ya da silebilir, zamanlamayı duraklatabilirsin. Her değişiklik önce denetlenir ve denetim kaydına yazılır. Bu worker bir Cloud Run job'u, Amazon ECS zamanlanmış görevi, Azure Container Apps job'u ya da Kubernetes CronJob'u olabilir.

## Burada neler yapabilirsin

- Job'un her çalışmasını gör: ne zaman başladı, ne kadar sürdü, kaç görev bitti ya da başarısız oldu, kim ya da ne başlattı.
- Bir çalışmayı açıp görevlerini (Cloud Run), container'larını (ECS) ya da pod'larını (Kubernetes) çıkış kodları, yeniden denemeleri ve mesajlarıyla gör, loglarını oku. Azure'daki bir çalışma loglarını gösterir.
- Job'u hemen çalıştır: job'un kendi ayarlarıyla ya da yalnızca o çalışmaya özel override'larla (argümanlar ve ortam değişkenleri; Cloud Run ve Kubernetes'te görev sayısı ve zaman aşımı da).
- Bitmemiş bir çalışmayı durdur. Cloud Run ve Kubernetes'te bitmiş olanı sil.
- Zamanlamayı duraklat ya da devam ettir: Cloud Run job'u için bir Cloud Scheduler tetikleyicisi, ECS görevi için bir EventBridge kuralı ya da zamanlaması, CronJob için `suspend`.
- Son biten çalışma başarısız olunca bir bulgu, burada yapılan her değişiklik için bir bildirim al.

## Kurulum

| Job nerede çalışıyor | Nasıl eklenir | wizmoni'nin neye ihtiyacı var |
|---|---|---|
| Cloud Run job | Platformu **Cloud Run job** olan bir worker; proje, bölge ve job adı ile bir Google Cloud kimlik bilgisi | Okumak: Cloud Run Viewer, Logs Viewer, Cloud Scheduler Viewer. Değiştirmek: Cloud Run Developer, tetikleyici duraklatmak için Cloud Scheduler Admin |
| Amazon ECS zamanlanmış görevi | Platformu **Amazon ECS zamanlanmış görevi** olan bir worker; bölge, küme ve görev tanımının adı (*family*) ile bir AWS bağlantısı | Okumak için **Gereken yetkiler → Kaynakları göster**, değiştirmek için **Ölçekle, yayınla ve çalıştır** |
| Azure Container Apps job'u | Platformu **Azure Container Apps işi** olan bir worker; kaynak grubu ve job'un adı ile bir Azure bağlantısı | Aynı iki alan |
| Kubernetes CronJob | Platformu **Kubernetes**, workload'u **CronJob** olan bir worker; namespace, ad ve birden çok container varsa container | CronJob'da `get` ve `patch`; job'larda `get`, `list`, `create`, `patch` ve `delete`; pod'larda `list` ve `pods/log` üzerinde `get` |

Tam izinler ve kopyalanacak bir Kubernetes rolü [Ortamlar](18-environments.md) sayfasında; bir AWS ya da Azure bağlantısının yetkilerini ise bağlantının **Gereken yetkiler** penceresi senin için yazar ([Google Cloud, AWS ve Azure](48-clouds.md#bağlantının-ihtiyaç-duyduğu-yetkiler)).

## Sayfa

| Bölüm | Cloud Run job | Kubernetes CronJob |
|---|---|---|
| **Job** | Image, komut ve argümanlar, değişken adları (değerleri asla), çalıştırma başına görev, paralellik, görev başına yeniden deneme, zaman aşımı, servis hesabı, çalıştırma sayısı, son 20 biten çalışmanın başarı oranı | Aynısı job şablonundan: tamamlanma sayısı, paralellik, backoff sınırı, `activeDeadlineSeconds` |
| **Zamanlama** | Job'un bölgesinde hedefi bu job olan Cloud Scheduler job'ları; cron ifadesi, saat dilimi, son ve sonraki çalışma | CronJob'un kendi zamanlaması, saat dilimi ve son zamanlanan çalışması |
| **Çalıştırmalar** | En yeniden başlayarak en çok 200 çalıştırma; tümü, çalışan ya da başarısız filtresiyle | CronJob'un kendi job'ları (sahibi CronJob olanlar), en yeniden başlayarak |
| Bir çalışmanın **Ayrıntılar**'ı | Görevleri: sıra, durum, başlama, süre, çıkış kodu, yeniden deneme ve mesaj; bir görevin ya da tüm çalışmanın logları Cloud Logging'den, bir de Cloud Logging bağlantısı | Pod'ları: node, durum, çıkış kodu, yeniden başlama ve mesaj; bir pod'un logunun son 1000 satırı, yeniden başlamışsa önceki denemenin logu |
| **Şimdi çalıştır** | Bir çalıştırma başlatır; override'lar çalıştırma isteğine girer, job'u değiştirmez | Şablondan bir Job oluşturur (`kubectl create job --from=cronjob` gibi); override'lar yalnızca o Job'u değiştirir |

Diğer ikisi için aynı sayfa:

| Bölüm | Amazon ECS zamanlanmış görevi | Azure Container Apps job'u |
|---|---|---|
| **Job** | En yeni görev tanımından: image, komut, değişken adları, rol | Job'dan: image, komut, değişken adları, kopya sayısı, paralellik, yeniden deneme ve süre sınırı |
| **Zamanlama** | Bu görevi başlatan EventBridge kuralları ve EventBridge Scheduler zamanlamaları; ifadeleri ve saat dilimleriyle | Job'un kendi cron ifadesi, UTC ile. Olayla ya da elle başlatılan bir job'un zamanlaması yoktur |
| **Çalıştırmalar** | Çalışan ve durmuş görevlerin her birinden en çok 200. ECS bir görevi durduktan yaklaşık bir saat sonra unutur | Azure'un hâlâ bildiği en yeni 100 çalıştırma |
| Bir çalışmanın **Ayrıntılar**'ı | Container'ları, çıkış kodu ve nedeniyle; satırları CloudWatch'tan | Yazdığı satırlar, ortamın Log Analytics çalışma alanından. Kopyaları listelenmez |
| **Şimdi çalıştır** | Zamanlamasının kullandığı ağ ve başlatma türüyle tek bir görev başlatır. Zamanlama yoksa bunlar çalışan bir görevden alınır | Job'u başlatır. Override verilirse şablonun tamamı yalnızca o çalışma için gönderilir |

- **Başlatan**, çalışma CronJob'dan, EventBridge'den ya da bir Cloud Scheduler tetikleyicisinin servis hesabından geldiyse *Zamanlama*, başka biri başlattıysa *Elle* (Cloud Run ve ECS kimin başlattığını da gösterir), aksi halde *Bilinmiyor* olur. Azure, zamanlanmış bir job'un çalışmasını neyin başlattığını söylemez.
- Bir çalışma sürerken sayfa her 10 saniyede kendini yeniler.
- Worker'ın genel bakışında bir job, instance sayıları ve ölçekleme kontrolü yerine çalışan görevleri, çalıştırma başına görevi, son ve son biten çalışmayı ve sonucunu gösterir.

## Değişiklikler

| İşlem | Cloud Run job | Kubernetes CronJob |
|---|---|---|
| Şimdi çalıştır | Override'larla `jobs.run`; önce `validateOnly` ile denetlenir | Bir Job'un `POST` edilmesi; önce `dryRun=All` ile denetlenir |
| Durdur | `executions.cancel`: çalışan görevler durur, çalışma *Durduruldu* olarak kalır | Job'a `suspend: true` ve kimin durdurduğunu yazan bir annotation eklenir: pod'ları silinir, Job *Durduruldu* olarak kalır |
| Sil | `executions.delete`; loglar Cloud Logging'de kalır | Arka planda yayılımla `DELETE`: Job ve pod'ları gider, cluster'daki logları da onlarla gider |
| Zamanlamayı duraklat ya da devam ettir | Bu job'u hedefleyen bir tetikleyicinin Cloud Scheduler `pause` ya da `resume`'u; buradan başka bir şey duraklatılamaz | CronJob'da `spec.suspend` |

| İşlem | Amazon ECS zamanlanmış görevi | Azure Container Apps job'u |
|---|---|---|
| Şimdi çalıştır | Tek görev için `RunTask`; önce ağ, tanım ve zamanlama okunur | Job'un `start`'ı; önce şablonu okunur |
| Durdur | `StopTask`; neden olarak kimin durdurduğu yazılır | Çalıştırmanın `stop`'u |
| Sil | Yapılamaz: ECS durmuş bir görevi kendisi kaldırır | Yapılamaz: Azure son çalıştırmaları kendisi tutar |
| Zamanlamayı duraklat ya da devam ettir | Kural ya da zamanlama devre dışı bırakılır ya da etkinleştirilir; içindeki başka hiçbir şey değişmez | Yapılamaz: cron ifadesi job'un kendisine aittir. Azure'da değiştir |

- Her değişiklik projede **operate** izni ister, onay sorar, önce yapılmadan denetlenir ve neyin yerine geçtiğiyle birlikte denetim kaydına yazılır.
- Override olarak verilen ortam değişkeni değerleri platforma gönderilir ama denetim kaydına ya da bildirime asla yazılmaz; yalnızca adları yazılır.
- Bildirim türü **Job çalıştırma değişikliği**'dir, kanalın *Değişiklikler* grubunda.
- wizmoni yalnızca bu job'un çalışmalarını siler: başka bir CronJob'a ait bir Job ya da başka bir job'un pod'u reddedilir.

## Bulgular

Job'un son biten çalışması başarısız olunca `worker.job_failed` açılır, sonraki bir çalışma başarılı olunca kapanır. Her zaman çalışıyor olması gereken bir servisi yargılayan kurallar job için sessiz kalır, çünkü iki çalışma arasında instance olmaması normaldir: instance yok, hazır değil, en çok sınırında, yeniden başlamalar, sessiz çıktı, kapasite ve fazla kaynak.

## Sınırlar

- Cloud Scheduler tetikleyicileri job'un kendi bölgesinde aranır; başka bir bölgede tutulan bir tetikleyici job'u yine başlatır ama burada listelenmez ve duraklatılamaz.
- ECS kuralları ve zamanlamaları görevin kendi bölgesinde, varsayılan event bus'ta aranır. ECS durmuş görevleri yaklaşık bir saat sonra unuttuğu için bir ECS görevinin başarı oranı yalnızca hâlâ bildiklerini kapsar; logları CloudWatch'ta kalır.
- Kendi ağı olan (`awsvpc`) bir ECS görevi buradan ancak bir zamanlama ya da çalışan bir görev alt ağlarını söylüyorsa başlatılabilir.
- CronJob'u olmayan düz bir Kubernetes Job'u worker platformu değildir; onun yerine CronJob'u ver.
- Docker'ın kendine ait bir job kavramı yok, bu yüzden Docker worker'ında Çalıştırmalar sekmesi olmaz.
- Cloud Run sınırlı bir çalıştırma geçmişi tutar; bir CronJob da `successfulJobsHistoryLimit` ve `failedJobsHistoryLimit`'in izin verdiği kadar biten job tutar. Daha eski çalışmalar görünmez.

## Örnek

Gece raporu, `nightly-report` adlı Cloud Run job'u olarak çalışıyor ve 02:00'de bir Cloud Scheduler tetikleyicisiyle başlıyor. Bir sabah worker'da *Job çalıştırması başarısız* bulgusu görünüyor.

1. Worker'ı, sonra **Çalıştırmalar**'ı aç. Son çalışma *Başarısız*: 4 görevden 3'ü tamam, 1'i başarısız.
2. **Ayrıntılar**'ı aç. 2 numaralı görev 3 yeniden denemeden sonra 1 çıkış koduyla bitmiş.
3. O görevde **Loglar**'a bas: rapor sorgusu veritabanında zaman aşımına uğramış.
4. Veritabanı düzeltildikten sonra **Şimdi çalıştır**'a git, **Bu çalışma için argümanları değiştir**'i işaretle, iki satıra `--date` ve `2026-12-13` yaz, **Denetle**'ye bas: Cloud Run kabul ediyor.
5. **Şimdi çalıştır**'a basıp onayla. Yeni çalıştırma birkaç saniye içinde görünür; sayfa bitene kadar kendini yeniler.
6. Çalışma başarılı olur ve bulgu bir sonraki toplamada kapanır.

<!-- foot -->
← Önceki: [Teslimat: GitHub, pipeline'lar, pull request'ler ve deploy'lar](34-delivery.md) · [Dokümantasyon](README.md) · Sonraki: [CI/CD sağlayıcıları: GitLab CI, Cloud Build ve Argo CD](36-ci-cd-providers.md) →
<!-- /foot -->

<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/18-environments.md)
<!-- /nav -->

# Bulut ve şirket içi

wizmoni'ye bir adres vermek, ağ üzerinden ulaşabildiği her şey için yeterlidir; bulutla veri merkezi arasında değişen, o adrese nasıl ulaştığı ve kim olduğunu nasıl kanıtladığıdır. Bu sayfa her kaynak türünü iki ortamda da adım adım anlatır.

## Kısa cevap

| Kaynak | wizmoni'nin neye ihtiyacı var | Bulutla on-prem arasında ne değişir |
|---|---|---|
| NATS sunucusu | İzleme URL'i; istemci URL'i yalnızca subject'ler, göz atma ve yedekler için | Ağ yolu (VPC, VPN, vekil) ve kimlik doğrulama (token, NKey, `.creds`, TLS) |
| Worker | NATS üzerinden görülmek için başka bir şey (bağlantı adları yeter); instance'ları ve kullanımı görmek, ölçeklemek ve boyutlandırmak için platformunun API'si | Platform: bulutlarının bağlantısı üzerinden Cloud Run, ECS, Lambda, Container Apps ve App Service, servis hesabıyla Kubernetes, soket ya da TLS uç noktasıyla Docker |
| Endpoint | URL | Özel sertifikalar, karşılıklı TLS, endpoint'in istediği başlıklar ya da token'lar |
| Redis | Adres; Memorystore, ElastiCache ve Azure Redis için buluttaki adı | Herhangi bir yerde kendi yönettiğin ya da bulutunun bağlantısı üzerinden okunan yönetilen bir Redis |
| Makine | Bulutunun bağlantısı ya da makinedeki betik | Sanal makine bulutu üzerinden okunur; diğer makineler [betikle](43-onprem.md#sunucuları-bağlamak) bildirir |
| API | Worker'daki gibi platformu; sağlık kontrolü URL'i | Worker'larla aynı platformlar |
| Yedek hedefi | Bir klasör, bir bucket ya da bir SFTP sunucusu | İkinci bir kopyanın nerede durabileceği |
| Flow'lar | Hiçbir şey: zamanlayıcı wizmoni'nin içinde | Dışarıdaki bir zamanlayıcının onları çağırıp çağırmayacağı |
| Asistan | Anthropic'e giden HTTPS'i olan bir API anahtarı ya da kişilerin eşleştirilmiş makineleri | Giden trafik için bir vekil ya da dışarı bağlanan ajanlar |

## Sağlayıcılar ve bağlantılar

Bir proje bulutta mı, on-prem mi yoksa ikisinde birden mi çalıştığını söyler ve wizmoni buna uyan sağlayıcıları önerir: bulut projeleri için **Google Cloud**, **AWS** ve **Azure**, on-prem projeleri için **Docker**, ikisi için de **Kubernetes**. Müşteride duran ve wizmoni'nin erişemediği bir sunucu, projenin kurulumunun parçası olarak kendisi bağlanır ([On-prem müşteriler](43-onprem.md#sunucuları-bağlamak)). Müşteri orada [uzaktan erişimi](44-remote-access.md) açarsa sunucu ve servisleri, sağlayıcı ya da bağlantı tanımlamadan projenin kaynakları olur. Her sağlayıcı kendi bağlantılarını alır; bunlar proje başına **Proje ayarları → Sağlayıcılar ve bağlantılar** altında tutulur: bir anahtarla ya da wizmoni'nin çalıştığı makinenin kimliğiyle Google Cloud, AWS ve Azure hesapları; soket ya da TLS portuyla Docker engine'leri; token'la Kubernetes API sunucuları ya da token'sız bir bulut hesabının kümesi. Kaynaklar platformlarına uyan bağlantıyı seçer.

[Google Cloud, AWS ve Azure](48-clouds.md) üç bulutu da anlatır: her birinin nasıl bağlandığını, hangi yetkilerin gerektiğini, her servisin neler yapabildiğini ve okumanın neye mal olduğunu. Bağlantının üzerindeki **Kaynakları bul** arkasında çalışanları listeler; böylece kaynakları tek tek eklemen gerekmez.

## wizmoni nerede çalışır

| wizmoni nerede | Özel adreslere neyle ulaşır | Notlar |
|---|---|---|
| Aynı ağdaki bir VM (Compute Engine, EC2, Azure) | Ağın kendisi | Buluttaki en basit yol; wizmoni makinenin kendi kimliğiyle oturum açar, hiçbir anahtar saklanmaz |
| Cloud Run | Direct VPC egress ya da bir Serverless VPC Access bağlayıcısı | İşleri çalıştıran instance'ı en az bir instance ve her zaman ayrılmış CPU ile tut (bkz. [Sunucuda çalıştırmak](15-docker.md)) |
| On-prem bir sunucu ya da Kubernetes | Yerel ağ | Bir bulutun API'lerine internet üzerinden, bir anahtarla ulaşır |
| Bir dizüstü | Bir VPN | Denemek için uygundur; makine uyuyunca arka plan işleri durur |

wizmoni nerede çalışırsa çalışsın, her adrese oradan ulaşabilmelidir. En hızlı test wizmoni sunucusundan `curl http://<host>:8222/varz`'dır; kaynak formundaki **Bağlantıyı test et** aynı kontrolü kendi ayarlarıyla yapar.

## NATS

- **Aynı özel ağ** — izleme `http://10.0.0.5:8222`, istemci `nats://10.0.0.5:4222`. 8222 portuna yalnızca wizmoni'nin adresinden izin ver (IP'si ya da ağ etiketi üzerinde bir güvenlik duvarı kuralı); izleme portunun kendi kimlik doğrulaması yoktur ve herkese açıksa wizmoni bir bulgu açar.
- **Bir ters vekilin arkasında** — izlemeyi kimlik isteyen ve HTTPS konuşan nginx, Caddy ya da bir yük dengeleyici üzerinden yayınla: izleme `https://nats-mon.example.com`, **İzleme erişimi** altında basic, bearer ya da adlandırılmış başlık ve özelse vekilin CA'sı.
- **İstemci portunda TLS ve hesaplar** — istemci `tls://nats.internal:4222`, **İstemci TLS'i** ile (CA; sunucu karşılıklı TLS istiyorsa istemci sertifikası ve anahtarı) ve sunucunun kullandığı kimlik doğrulamayla: bir token, kullanıcı ve şifre, bir NKey seed'i ya da operatörle yönetilen hesaplarda bir `.creds` dosyası (`nsc generate creds -a <hesap> -n wizmoni > wizmoni.creds`). Kullanıcının JetStream API'sine (`$JS.API.>`) ve yanıtlara (`_INBOX.>`) izni olmalı.
- **Yalnızca bir SOCKS vekiliyle** — `nats` CLI için wizmoni sunucusunda `NATS_SOCKS_PROXY` ayarla.

## Worker'lar

### Cloud Run

Platform *Cloud Run servisi* ya da *Cloud Run worker pool*; proje, bölge ve adla birlikte, projede bir Google Cloud kimlik bilgisi. Okumak için `run.services.get` ve `monitoring.timeSeries.list` (Cloud Run Viewer ve Monitoring Viewer) gerekir; ölçeklemek ve boyutlandırmak için ayrıca `run.services.update` (Cloud Run Developer). Google Cloud'da kimlik bilgisi, anahtar dosyası olmadan metadata sunucusu olabilir.

Platform *Cloud Run job*; job'u, çalıştırmalarını ve görevlerini Cloud Run Viewer ile (`run.jobs.get`, `run.executions.list`, `run.tasks.list`), görevlerin loglarını Logs Viewer ile, Cloud Scheduler tetikleyicilerini Cloud Scheduler Viewer ile okur. Override'larla çalıştırmak, çalıştırmaları durdurmak ve silmek Cloud Run Developer ister (`run.jobs.runWithOverrides`, `run.executions.cancel`, `run.executions.delete`); Cloud Run `iam.serviceAccounts.actAs` isterse job'un servis hesabında Service Account User da gerekir. Bir tetikleyiciyi duraklatmak Cloud Scheduler Admin ister.

### ECS, Lambda, Container Apps ve App Service

Platformu seç ve servisin adını gir. Bölgeyi ya da aboneliği boş bırakırsan bağlantıdan gelir; ECS için ayrıca kümenin adını, Azure için kaynak grubunu gir. Okumak **Kaynakları göster**, ölçeklemek, yayınlamak ve işleri çalıştırmak **Ölçekle, yayınla ve çalıştır** yetkilerini gerektirir. Bulutun kartındaki **Gereken yetkiler** [ikisini de hazırlar](48-clouds.md#bağlantının-ihtiyaç-duyduğu-yetkiler). Aralarındaki farklar için bkz. [Her servis neler yapabilir](48-clouds.md#her-servis-neler-yapabilir).

### Kubernetes (GKE ya da on-prem)

Bir GKE, EKS ya da AKS kümesini, token saklamadan, [bulutunun bağlantısından](48-clouds.md#buluttaki-kubernetes) seçebilirsin. Kümenin içindeki yetkiler iki durumda da aynıdır. wizmoni'ye tek bir namespace'in iş yüklerini okuyup ölçekleyebilen ve başka hiçbir şey yapamayan bir servis hesabı ver:

```yaml
apiVersion: v1
kind: ServiceAccount
metadata: { name: wizmoni, namespace: workers }
---
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata: { name: wizmoni, namespace: workers }
rules:
  - apiGroups: [apps]
    resources: [deployments, statefulsets, deployments/scale, statefulsets/scale]
    verbs: [get, patch]
  - apiGroups: [""]
    resources: [pods]
    verbs: [list]
  - apiGroups: [metrics.k8s.io]
    resources: [pods]
    verbs: [get, list]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata: { name: wizmoni, namespace: workers }
subjects: [{ kind: ServiceAccount, name: wizmoni, namespace: workers }]
roleRef: { apiGroup: rbac.authorization.k8s.io, kind: Role, name: wizmoni }
```

Bir CronJob worker'ı için role şu kuralları, job'ların loglarını okumak için de `pods/log` üzerinde `get` ekle:

```yaml
  - apiGroups: [batch]
    resources: [cronjobs]
    verbs: [get, patch]
  - apiGroups: [batch]
    resources: [jobs]
    verbs: [get, list, create, patch, delete]
```

Bu namespace'teki bir proxy'de [adres engellemek](31-security.md#adres-engelleme) için şu kuralları da ekle. İkincisi yalnızca yollarını kümeden okuyan bir Traefik içindir:

```yaml
  - apiGroups: [""]
    resources: [configmaps]
    verbs: [get, create, patch]
  - apiGroups: [traefik.io]
    resources: [middlewares, ingressroutes]
    verbs: [get, create, patch, delete]
```

- **wizmoni küme içinde** — pod'unu `serviceAccountName: wizmoni` ile çalıştır ve worker'ın API URL'ini boş bırak: pod'un token'ı ve CA'sı kullanılır.
- **wizmoni küme dışında** — API URL'i (`kubectl config view --minify -o jsonpath='{.clusters[0].cluster.server}'`), bir token (`kubectl -n workers create token wizmoni --duration=8760h` ya da uzun ömürlü bir servis hesabı token secret'ı) ve kümenin CA'sı (`kubectl config view --raw --minify -o jsonpath='{.clusters[0].cluster.certificate-authority-data}' | base64 -d`).

`metrics-server` yoksa instance sayısı ve limitler yine görünür; kullanım boş kalır.

### Docker

- **wizmoni aynı sunucuda** — `/var/run/docker.sock`'u bağla (kurulum betiklerinde `--docker-socket`); container soketin grubuna kendiliğinden katılır. Yayınlanan imaj compose'lu docker CLI'ı içerir; bir compose servisini ölçeklemek için yalnızca compose dosyasının worker'da yazan yola bağlanması gerekir.
- **Başka bir sunucu** — oradaki engine'i 2376 portunda TLS ile koru (Docker'ın *Protect the Docker daemon socket* rehberi), sonra worker'a `tcp://docker-host:2376` adresini, CA'yı ve istemci sertifikası ile anahtarını ver. Engine'i asla TLS'siz açma: o sunucuda root demektir.

## Endpoint'ler

URL ve endpoint'in istedikleri: başlıklar, basic ya da bearer kimlik doğrulama, özel bir CA, karşılıklı TLS için istemci sertifikası. İç ağdaki bir endpoint'e, tıpkı bir NATS sunucusu gibi wizmoni'den ulaşılabilmelidir.

## ClickHouse

- **Aynı özel ağ** — `http://10.0.0.8:8123` ve salt okunur bir kullanıcı (`GRANT SELECT ON system.*` ve keşfetmek istediğin veritabanlarında `SELECT`). HTTP portuna yalnızca wizmoni'nin adresinden izin ver.
- **TLS** — özel ise CA ile `https://clickhouse.internal:8443` ve sunucu istemcileri kontrol ediyorsa bir istemci sertifikası.
- **ClickHouse Cloud ya da yönetilen bir servis** — HTTPS adresi ve sana verdiği bir kullanıcı; **Çalıştığı yer** *Diğer* kalır, bu yüzden loglar sunucunun `system.text_log` tablosundan gelir.
- **Yerel yedekler** sunucu yapılandırmasında bir yedek diski (`backups.allowed_disk`) ister; taşınabilir dışa aktarım sunucuda hiçbir şey istemez. Bkz. [ClickHouse'u izlemek](20-clickhouse.md).

## PostgreSQL

- **Aynı özel ağ** — sunucunun adresi ve 5432 portu, bir izleme rolüyle: `CREATE ROLE wizmoni LOGIN PASSWORD '…'; GRANT pg_monitor TO wizmoni;` ve `pg_hba.conf` içinde yalnızca wizmoni'nin adresinden girişe izin veren bir satır. `prefer` SSL modu, sunucu sunuyorsa TLS kullanır.
- **TLS** — `require` sertifikayı kontrol etmeden şifreler; `verify-full` onu TLS bölümündeki CA'ya ve ana makine adına göre doğrular, ağlar arasında doğru seçim budur.
- **Cloud SQL, RDS, Aurora ya da Azure Database for PostgreSQL** — özel adresi ya da Cloud SQL Auth Proxy'nin adresi ve `pg_monitor` yetkisi olan bir kullanıcı; bu yetkiyi servisin yöneticisi verebilir. Servisi **Çalıştığı yer** alanında seç: durumu, boyutu, depolaması, yedekleri ve logları o zaman buluttan gelir.
- **Başka bir yönetilen servis** — adresi ve verdiği bir kullanıcı, **Çalıştığı yer** *Diğer*. Logları okunamaz.
- **Yedekler** `pg_dump`'ı wizmoni sunucusundan çalıştırır; istemcisi en az sunucunun ana sürümünde olmalıdır. Bkz. [PostgreSQL'i izlemek](25-postgres.md).

## Loglar, Explorer ve sertifikalar

wizmoni'nin bir sunucunun kendi protokolünün yanında neleri okuyabileceği **Çalıştığı yer**'e bağlıdır ve her yer kendi iznini ister:

| Nerede çalışıyor | Loglar için gereken | Platform soruları ve revizyonlar için gereken |
|---|---|---|
| Compute Engine, Cloud Run, Cloud SQL, Memorystore | Google Cloud bağlantısında `roles/logging.viewer` | Compute Viewer, Cloud Run Viewer (dağılımları değiştirmek için Cloud Run Developer), Cloud SQL Viewer, Memorystore Redis Viewer |
| ECS, Lambda, EC2, RDS, ElastiCache | [AWS ilkesinin](48-clouds.md#bağlantının-ihtiyaç-duyduğu-yetkiler) **Logları oku** yetkileri | **Kaynakları göster**; sürüm değiştirmek için **Ölçekle, yayınla ve çalıştır** |
| Container Apps, App Service, Azure makineleri, PostgreSQL'i ve Redis'i | [Azure rolünün](48-clouds.md#bağlantının-ihtiyaç-duyduğu-yetkiler) **Logları oku** yetkileri ve bir Log Analytics çalışma alanına giden loglar ([Logs Explorer](23-logs.md)) | **Kaynakları göster**; sürüm değiştirmek için **Ölçekle, yayınla ve çalıştır** |
| Kubernetes, GKE ya da şirket içi | Namespace'te `pods/log` üzerinde `get` | Pod'lar, olaylar, workload ve onun ReplicaSet'leri ya da ControllerRevision'ları üzerinde `get`/`list`; rollout'lar için deployment'larda `patch`; yenilemek için cert-manager `certificates/status` üzerinde `get`/`patch` |
| Docker | Engine bağlantısı (socket ya da TLS portu) | Aynı bağlantı |

Sertifikalar wizmoni sunucusundan bir TLS el sıkışmasıyla okunur; bu yüzden bir TLS adresi, diğer her adres gibi ondan erişilebilir olmalıdır. Bkz. [Server Query Explorer](22-explorer.md), [Logs Explorer](23-logs.md) ve [Revizyonlar, trafik ve sertifikalar](24-revisions-certificates.md).

## Maliyetler

- **Google Cloud** — BigQuery'ye Cloud Billing dışa aktarımı (detaylı kullanım maliyeti); sorguları çalıştıran projede `roles/bigquery.jobUser` ve dışa aktarım dataset'inde `roles/bigquery.dataViewer` ile okunur; tasarruf taraması okuduğu her projede `roles/compute.viewer` ister. Google harcamayı başka hiçbir yerde vermez: ne Budget, ne Cloud Billing ne de Catalog API'leri döndürür.
- **AWS** — Cost Explorer; AWS her isteği ücretlendirdiği için `ce:GetCostAndUsage` ile günde bir kez okunur.
- **Azure** — Cost Management; abonelikte *Cost Management Reader* ya da *Reader* rolüyle altı saatte bir okunur.
- **Şirket içi, Docker ve Kubernetes** — okunacak fatura yoktur: sunucu, bağlantı ya da kaynak başına aylık fiyat gir; wizmoni bunu üzerindeki kaynaklara dağıtır. Bkz. [Maliyetler](30-costs.md).

## Güvenlik

- **Google Cloud, AWS ve Azure** — [Bulut sekmesi](31-security.md#bulut-güvenliği) bir hesabın tamamını denetler: rolleri, anahtarları, güvenlik duvarı kurallarını, depolamayı, veritabanlarını, kümeleri ve kayıtları. Bulduklarını onarabilir de. Yetkiler, [Gereken yetkiler](48-clouds.md#bağlantının-ihtiyaç-duyduğu-yetkiler) penceresindeki **Güvenliği denetle** ve **Güvenlik sorunlarını düzelt** yetkileridir.
- **Google Cloud** — açık port taraması güvenlik duvarı kurallarını ve VM'leri her projede `roles/compute.viewer` ile okur. Rollerin, bucket'ların, Cloud SQL'in ve Cloud Run'ın da kontrol edilmesi için `roles/iam.securityReviewer` ver. VPC güvenlik duvarında ya da Cloud Armor'da adres engellemek [kendi yetkilerini](31-security.md#gereken-yetkiler) ister. Servis hesabı anahtarlarının gerçek oluşturulma tarihleri, hesabın bağlı olduğu projede `roles/iam.serviceAccountViewer` ile IAM'den gelir. Denetim dışa aktarımı Cloud Storage'a bucket üzerinde `roles/storage.objectCreator` ile, BigQuery'ye dataset üzerinde `roles/bigquery.dataEditor` ile yazar. Google Workspace ile tek oturum açma, Web application türünde bir OAuth istemcisi kullanır.
- **Şirket içi, Docker ve Kubernetes** — okunacak bir güvenlik duvarı API'si yoktur; onun yerine derin bir [tarama](31-security.md#ne-kadar-derin) kendi kaynaklarının genel adreslerinde 46 bilinen portu dener. Ayarlar, sürümler, sertifikalar, token'lar ve saklanan gizli bilgiler aynı şekilde denetlenir. Adresler proxy'nde ya da bir sunucunun wizmoni'den okuduğu listeyle engellenir. Denetim olayları TLS üzerinden (gerekirse kendi CA'nla) bir webhook'a, Splunk'a ya da bir syslog sunucusuna gidebilir; tek oturum açma da hem wizmoni'nin hem de tarayıcıların HTTPS üzerinden ulaşabildiği Keycloak ya da Authentik gibi herhangi bir OpenID Connect sağlayıcısıyla çalışır. Bkz. [Güvenlik](31-security.md).

## Yedekler, flow'lar ve asistan

- **Yedekler** — bulutta sürümlemesi açık bir bucket ya da Blob kapsayıcısı; on-prem'de bir SFTP sunucusu ya da bağlanmış bir NAS klasörü; ikisinde de 3-2-1 için diğer konumdaki bir hedefe **ayrıca şuraya kopyala**. Bkz. [Yedekler](09-backups.md).
- **Flow'lar** — zamanlamalar ve aralıklar her yerde wizmoni'nin içinde çalışır. wizmoni'nin adresi ona açıksa Google Cloud'da Cloud Scheduler bir seçenektir; on-prem'de bir crontab ya da bir Kubernetes CronJob'u aynı işi yapar. Bkz. [Flow'lar ve otomatik ölçekleme](08-flows.md).
- **Asistan** — API motoru `api.anthropic.com`'a giden HTTPS ister (trafik bir vekilden geçiyorsa `HTTPS_PROXY` ayarla). Eşleştirilmiş makineler wizmoni'ye kendileri bağlanır; bu yüzden wizmoni'nin onlara bir yola ihtiyacı yoktur. Bkz. [Claude asistanı](11-assistant.md).
- **Sandbox test çalıştırmaları** — kopyaladıkları ortamdan hiçbir şey istemez: bir kişinin eşleştirilmiş makinesinde Docker'da çalışırlar; o makine tanımın adını verdiği imajları kendi registry'lerinden çeker (özel bir registry için orada `docker login` gerekir) ve test isteklerini yalnızca `127.0.0.1` üzerindeki kendi konteynerlerine gönderir. Bkz. [Testler](37-tests.md#makinendeki-bir-sandboxta).

## Durum sayfası ve nöbet uygulaması

- **Durum sayfası** — müşterilerin tarayıcıları `/status/<adres>`, `/api/status/<adres>` ve `/feed` akışını ve sayfanın `/_next/` altındaki betiklerini ve stillerini yükler; varsa hepsi base path altındadır. Konsolun kendisi özelse (bir VPN ya da iç yük dengeleyici arkasında), reverse proxy'nden yalnızca bu yolları yayınla, gerisini içeride tut. Ayarların müşterilerin kullandığı bağlantıyı göstermesi ve akış bağlantılarının çalışması için `WIZMONI_URL`'yi herkese açık adrese ayarla. Kendi alan adı olan bir sayfa için konsolun adresinde bunların hiçbiri gerekmez: alan adının reverse proxy'sini `Host` başlığını koruyarak wizmoni'ye yönlendir; orada yalnızca durum sayfası yanıt verir. Bkz. [Durum sayfası ve mobil nöbet](33-status-page-oncall.md#kendi-alan-adın).
- **Yardım merkezi** — ziyaretçilerin tarayıcıları sayfaları ve aramasıyla `/help/<adres>` yolunu ve aynı şekilde `/_next/` altındaki betikleri ve stilleri yükler. Konsol özelse bu yolları da reverse proxy'nden yayınla ya da yardım merkezine kendi alan adını ver; orada kökten cevap verir ve konsoldan hiçbir şey sunmaz. Destek botları yardım merkezini wizmoni'nin içinden okur, ayrı bir yol gerekmez. Bkz. [Yardım merkezi](39-help-center.md#özel-alan-adı).
- **Nöbet uygulaması** — yüklemek için HTTPS gerekir (bkz. [Sunucuda çalıştırmak](15-docker.md)); telefonlar konsola, insanların tarayıcılarının ulaştığı yoldan ulaşır: yalnızca VPN ile erişilen bir konsolda telefonun da VPN'e ihtiyacı vardır. Telefonlara hiçbir şey push edilmez; görünüm açıkken konsolu 20 saniyede bir yoklar, çağrılar ise insanlara e-posta, PagerDuty ve Opsgenie üzerinden ulaşmaya devam eder.

## Canlı bir sistemi güvenle izlemek

Salt okunur başla ve adım adım genişlet:

1. NATS sunucusunu **yalnızca izleme URL'iyle** ekle. Toplamalar dört HTTP uç noktasını okur; NATS'a hiçbir şey yazılmaz.
2. Subject'leri, göz atmayı ya da yedekleri isteyene kadar **istemci URL'ini** boş bırak; sonra da yalnızca okuyabilen bir kullanıcı kullan.
3. Worker'larda *Yok* platformuyla ya da okuyabilen ama güncelleyemeyen bir kimlik bilgisiyle başla: Cloud Run Viewer ve Monitoring Viewer, AWS'de ya da Azure'da **Kaynakları göster** yetkileri ya da yalnızca `get` ve `list` içeren bir Kubernetes rolü. Daha fazlasını verene kadar ölçekleme platformun kendi reddiyle başarısız olur.
4. Yeni flow'lar kapalı ve dry run'da başlar; kaydettikleri gerekçeler doğru görünene kadar öyle tut.

<!-- foot -->
← Önceki: [Sorun giderme](17-troubleshooting.md) · [Dokümantasyon](README.md) · Sonraki: [İmajları derlemek ve yayınlamak](19-images.md) →
<!-- /foot -->

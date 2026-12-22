<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/36-ci-cd-providers.md)
<!-- /nav -->

# CI/CD sağlayıcıları: GitLab CI, Cloud Build ve Argo CD

**İşletim → Teslimat**, GitHub Actions'ın yanında GitLab CI, Google Cloud Build ve Argo CD ile de çalışır. Her birinde bir kaynak bağlar, çalıştırmalarını ve loglarını canlı izler, tipli bir formdan çalıştırma başlatır, onaylar, yeniden çalıştırır ve iptal eder, deploy'ları kaydeder ve geri alırsın. Pull request'ler, workflow düzenleyicisi ve çakışma çözümü yalnızca GitHub'da kalır.

Pipeline'ların, deploy'ların ve geri almaların kendisi [Teslimat](34-delivery.md) bölümünde anlatıldığı gibi çalışır. Bu sayfa sağlayıcıya göre değişenleri anlatır: bağlanmayı, verilecek izinleri ve her sağlayıcının kavramlarının çalıştırma, job ve adımlara nasıl karşılık geldiğini.

## Bağlanmak

**Teslimat → Repolar**'ı aç, **Sağlayıcı bağlayın**'a bas ve pencerenin en üstünde sağlayıcıyı seç. Her bağlantı kaydedilmeden önce sağlayıcıyla doğrulanır; gizli bilgisi şifreli saklanır ve bir daha gösterilmez. **Test et** bağlantıyı yeniden dener, **Token'ı değiştir** ise repolara ve bağlantılara dokunmadan token'ı değiştirir. Cloud Build'in kendi token'ı yoktur; projenin bir kimlik bilgisini kullanır.

Bağladıktan sonra, GitHub'da olduğu gibi, **Repo ekle** sağlayıcının deploy ettiği kaynağı ekler, **Sunucu bağla** da onu deploy ettiği sunuculara bağlar. Bağlantılarda ve repolarda bir sağlayıcı etiketi bulunur. Çalıştırmalarda bu etiket GitHub dışındaki sağlayıcılarda görünür; proje birden fazla sağlayıcı kullanıyorsa her çalıştırmada görünür.

### GitLab CI

| Alan | Ne girilir |
|---|---|
| **Ad** | Bağlantı için bir ad; örneğin `GitLab` |
| **Token** | Kişisel, proje ya da grup erişim token'ı |
| **Kendi sunucunuzdaki GitLab** | Kendi GitLab'in için işaretle ve adresini gir; örneğin `https://gitlab.example.com`. gitlab.com için işaretleme. |

**Token kapsamları.**

- `api`, wizmoni'nin pipeline oluşturmasına, yeniden denemesine, iptal etmesine, job oynatmasına ve deployment onaylamasına izin verir.
- Yalnızca pipeline'ları izlemek ve job loglarını okumak için `read_api` yeterlidir.

**Roller.** Token'ın kullanıcısının projelerde en az Developer rolü olmalıdır. Korumalı branch'lerdeki pipeline'lar için branch'e merge ya da push izni, korumalı environment'lara deployment için de environment erişimi gerekir. Bir ortamın değerlerini CI/CD değişkeni olarak göndermek `api` kapsamını ve Maintainer rolünü ister ([Ortamlar ve gizli değerler](41-environments-secrets.md)). Bir proje, pipeline'ları kimin iptal edebileceğini CI/CD ayarlarında kısıtlayabilir. En güvenlisi, yalnızca deploy yaptığın projeleri gören bir proje ya da grup erişim token'ıdır.

**Repolar.** Bir projeyi yoluyla ekle; örneğin `platform/payments-api`. Alt gruplar da olur. wizmoni projenin varsayılan branch'ini ve CI/CD yapılandırma dosyasının yolunu okur; proje başka bir yol belirlemediyse bu `.gitlab-ci.yml`'dir.

**Bağlantılar.**

- **Pipeline dosyası**, projenin CI/CD yapılandırma dosyasıdır.
- **Branch**, başarılı pipeline'ları deploy olarak kaydedilen branch'tir.
- **Environment** isteğe bağlıdır. Girilirse onun yerine o environment'a yapılan başarılı GitLab deployment'ları, deployment job'larıyla birlikte kaydedilir. Geri alma için gereklidir.

### Google Cloud Build

Cloud Build, projede zaten bulunan ve **Proje ayarları → Kimlik bilgileri** altında eklenmiş bir Google Cloud kimlik bilgisini kullanır: bir servis hesabı anahtarı, Application Default Credentials ya da metadata sunucusu. Yeni bir gizli bilgi saklanmaz.

| Alan | Ne girilir |
|---|---|
| **Ad** | Bağlantı için bir ad; örneğin `Cloud Build` |
| **Google Cloud kimlik bilgisi** | Projenin Google Cloud kimlik bilgilerinden biri |
| **Google Cloud projesi** | Build'leri izlenecek proje. Kimlik bilgisinin kendi projesini kullanmak için boş bırak. |

O projede gereken **roller**:

| Rol | Ne sağlar |
|---|---|
| Cloud Build Viewer (`roles/cloudbuild.builds.viewer`) | Yalnızca build'leri ve trigger'ları izlemek |
| Cloud Build Editor (`roles/cloudbuild.builds.editor`) | Trigger çalıştırmak, build'leri yeniden denemek ve iptal etmek |
| Cloud Build Approver (`roles/cloudbuild.builds.approver`) | Onay bekleyen build'leri onaylamak ya da reddetmek |
| Logs Viewer (`roles/logging.viewer`) | Adım loglarını Cloud Logging'den okumak |
| Service Account User (`roles/iam.serviceAccountUser`) | Kendi servis hesabıyla çalışan bir trigger'ı çalıştırmak; o servis hesabı üzerinde verilir |

wizmoni, çağrılarında seçilen projeyi kota projesi olarak belirtir. Kimlik bilgisinin servis hesabı başka bir projedeyse Google, seçilen projede Service Usage Consumer (`roles/serviceusage.serviceUsageConsumer`) rolünü de isteyebilir.

**Repolar.** Bir proje ve bölgenin build'lerini `proje/bölge` biçiminde ekle; örneğin `example-project/global` ya da `example-project/europe-west1`. O bölgedeki her trigger'ın build'leri görünür; trigger olmadan başlatılan build'ler de.

**Bağlantılar.**

- **Trigger**, sunucuyu deploy eden trigger'dır. **Deploy et** onu çalıştırır.
- **Branch**, o trigger'ın başarılı build'leri deploy olarak kaydedilen branch'tir.

### Argo CD

| Alan | Ne girilir |
|---|---|
| **Ad** | Bağlantı için bir ad; örneğin `Argo CD` |
| **Argo CD adresi** | Sunucunun adresi; örneğin `https://argocd.example.com` |
| **Token** | Bir Argo CD hesabının token'ı (aşağıya bak) |
| **CA sertifikası (PEM)** | Sunucu özel bir CA kullanıyorsa sertifika otoritesi |
| **TLS sertifika doğrulamasını atla** | Yalnızca başka yol yoksa. CA sertifikasını tercih et. |

**Hesap.** `argocd-cm` içinde `apiKey` yetkisine sahip yerel bir hesap oluştur:

```yaml
data:
  accounts.delivery: apiKey
```

`argocd-rbac-cm` içinde ona uygulamalar üzerinde `get` ve `sync` izni ver:

```yaml
data:
  policy.csv: |
    p, role:delivery, applications, get, */*, allow
    p, role:delivery, applications, sync, */*, allow
    g, delivery, role:delivery
```

- `server.rbac.rollback.enforce.enable` açıksa `rollback` iznini de ekle; değilse geri alma için `sync` yeterlidir.
- `application.sync.requireOverridePrivilegeForRevisionSync` açıksa ve uygulamanın hedef revizyonu dışında revizyonlar deploy edeceksen `override` iznini de ekle.
- `*/*` yerine deploy ettiğin proje ve uygulamaları yaz; örneğin `payments/*`.

Ardından token'ı `argocd account generate-token --account delivery` ile üret. Token'ın bir son kullanma tarihi varsa bağlantıda görünür.

**Repolar.** Bir uygulamayı `namespace/ad` biçiminde ekle; örneğin `argocd/payments-api`. Argo CD'nin kendi namespace'indeyse yalnızca adıyla da eklenebilir.

**Bağlantılar.** Uygulamanın her başarılı senkronizasyonu sunucunun deploy'u olarak kaydedilir. Ayarlanacak workflow, branch, environment ya da kod yolu yoktur.

## Kavramların karşılıkları

| | GitHub Actions | GitLab CI | Cloud Build | Argo CD |
|---|---|---|---|---|
| **Bir çalıştırma** | Workflow çalıştırması | Pipeline | Build | Senkronizasyon işlemi |
| **Job'lar** | `needs` ile sıralanan job'lar | Stage'e göre gruplanan, `needs` ile sıralanan job'lar | `waitFor` ile sıralanan build adımları | Senkronizasyon fazları ve dalgaları |
| **Bir job'un adımları** | Job'un adımları | Job'un log bölümleri | Adımın kendisi | O dalgada senkronize edilen kaynaklar |
| **Canlı log** | Job logu | Job trace'i | Cloud Logging'den adım logu | İşlem ve kaynak mesajları |
| **Başlatma formu** | `workflow_dispatch` girdileri | Yapılandırma dosyasının `spec: inputs` girdileri ve `description` taşıyan değişkenler | Trigger'ın `_` ile başlayan substitution'ları | Revizyon, prune ve dry run |
| **Onaylama ve reddetme** | Environment inceleyicileri | Manuel job'lar ve deployment onayları | Onay bekleyen build'ler | Yok |
| **Yeniden çalıştırma** | Bütün job'ları ya da yalnızca başarısız olanları yeniden çalıştırır | Pipeline'ın başarısız job'larını yeniden dener ya da aynı branch'te yeni bir pipeline başlatır | Build'i yeni bir build olarak yeniden dener | Aynı revizyonu yeniden senkronize eder |
| **İptal** | Çalıştırmayı iptal eder | Pipeline'ı iptal eder | Build'i iptal eder | İşlemi sonlandırır |
| **Kaydedilen deploy** | Bağlı workflow'un bağlantının branch'inde ya da tag'inde başarılı bir çalıştırması | Bağlantının branch'inde ya da tag'inde başarılı bir pipeline ya da bağlantının environment'ına başarılı bir deployment | Bağlı trigger'ın bağlantının branch'inde ya da tag'inde başarılı bir build'i | Dry run'lar dışında her başarılı senkronizasyon |
| **Geri alma** | Önceki deploy'un çalıştırmasını 30 gün içinde yeniden çalıştırır | Önceki deployment'ın job'unu yeniden dener | Önceki deploy'un build'ini yeniden dener | Önceki deploy'un geçmiş kaydına geri döner |

Çalıştırmanın grafiği aynı sırayı kullanır: GitLab job'ları stage'e ve `needs`'e göre dizilir; `waitFor` taşımayan bir Cloud Build adımı kendinden önceki bütün adımları bekler, `waitFor: ['-']` ise hemen başlar; Argo CD fazları (PreSync, Sync, PostSync) ve dalgaları birbirini izler.

### Çalıştırma başlatmak

**Pipeline çalıştır** ve **Deploy et**, formu sağlayıcıdan oluşturur:

- **GitLab:** yapılandırma dosyasının `spec: inputs` başlığı tipli girdileri türleri, varsayılanları ve seçenekleriyle verir. `description` taşıyan üst düzey değişkenler de alan olur; `options` değerleri seçenek olarak gelir. Girdiler pipeline girdisi, değişkenler pipeline değişkeni olarak gönderilir.
- **Cloud Build:** trigger'ın `_` ile başlayan, kullanıcı tanımlı substitution'ları alan olur; varsayılanları trigger'daki değerlerdir. Ref serbest metindir: bir branch, bir tag ya da tam bir commit SHA'sı.
- **Argo CD:** **Revizyon** serbest metindir; Argo CD listeleyebiliyorsa reponun branch ve tag'leri öneri olarak çıkar. Boş bırakılırsa uygulamanın hedef revizyonuna senkronize edilir. **prune** ve **dryRun** birer anahtardır. Dry run bir çalıştırma olarak görünür ama hiçbir zaman deploy olarak kaydedilmez.

### Onaylar

- **GitLab:** manuel bir job'u bekleyen pipeline bekliyor olarak görünür. **Onayla**, job onay isteyen bir environment'a deploy ediyorsa deployment'ı onaylar ve job'u oynatır. **Reddet** yalnızca onay isteyen deployment'larda çalışır; sıradan bir manuel job yalnızca oynatılabilir ya da oynatılmadan bırakılıp pipeline iptal edilir.
- **Cloud Build:** onay bekleyen bir build bekliyor olarak görünür; **Onayla** ve **Reddet** onu yorumunla yanıtlar.
- **Argo CD**'de onay yoktur.

### Geri almalar

- **GitLab**, önceki deploy'un deployment job'unu yeniden dener; bu yüzden bağlantıda environment girilmiş olmalıdır. Girilmemişse wizmoni bunu hiçbir şey gönderilmeden söyler.
- **Cloud Build**, önceki deploy'un build'ini yeni bir build olarak, aynı kaynak revizyonu ve aynı substitution'larla yeniden dener.
- **Argo CD**, uygulamayı önceki deploy'un geçmiş kaydına geri döndürür. Otomatik senkronizasyon açıkken Argo CD bunu reddeder; önce otomatik senkronizasyonu kapat.

GitHub'ın 30 günlük geri alma süresi diğer sağlayıcılarda geçerli değildir.

## Sınırlar

- Pull request'ler, Claude'un etki analizi ve kod incelemesi, workflow düzenleyicisi, çakışma çözümü ve Claude'un başarısız bir çalıştırma için önerdiği düzeltmeyi pull request'e çevirmek yalnızca GitHub'da var. Claude bir çalıştırmanın neden başarısız olduğunu her sağlayıcıda açıklayabilir.
- wizmoni webhook almak yerine her sağlayıcıyı GitHub'daki hızla yoklar: bir çalıştırma sürerken 20 saniyede bir, diğer zamanlarda 2 dakikada bir.
- Cloud Build adım logları Cloud Logging'den okunur. Loglarını yalnızca bir Cloud Storage bucket'ına yazan bir build'in adım logu burada görünmez; onu konsolda aç.
- Argo CD kaynak sonuçlarını yalnızca güncel işlem için tutar. Eski geçmiş kayıtları tek bir *Sync* job'u olarak görünür ve logları geçmiş kaydının kendisidir. Argo CD logları pod logları değil, işlem mesajlarıdır.
- GitLab'in alt pipeline'ları ve merge request pipeline'ları ayrı çalıştırmalar olarak görünür ama hiçbir zaman deploy olarak kaydedilmez.
- GitLab, API üzerinden pipeline girdilerini 17.10 sürümünden itibaren alır. Daha eski sürümlerde girdileri boş bırak ya da değişken kullan.

## Örnek

1. **GitLab.** `platform/payments-api` projesi bir `deploy` job'uyla `production` environment'ına deploy ediyor. GitLab'i `api` kapsamlı ve Developer rollü bir proje erişim token'ıyla bağlıyor, projeyi ekliyor ve onu `main` branch'i ve `production` environment'ıyla *payments-prod*'a bağlıyorsun.
2. **Deploy.** **Deploy et**, `.gitlab-ci.yml` dosyasının `spec: inputs` girdilerini bir form olarak gösteriyor. Yeni pipeline manuel `deploy` job'unu bekliyor; **Onayla** onu oynatıyor ve başarılı deployment *payments-prod*'a kaydediliyor.
3. **Argo CD.** `argocd/orders-api` uygulaması *orders-prod*'u senkronize ediyor. GitOps'un başlattığı bir senkronizasyon kendiliğinden deploy olarak kaydediliyor ve regresyon izleme onu her deploy gibi kontrol ediyor.
4. **Geri alma.** Regresyon izleme senkronizasyonu işaretliyor. **Geri al** önceki geçmiş kaydını gösteriyor; otomatik senkronizasyon kapatıldıktan sonra Argo CD uygulamayı ona döndürüyor.

<!-- foot -->
← Önceki: [Job çalıştırmaları: Cloud Run job'ları ve Kubernetes CronJob'ları](35-executions.md) · [Dokümantasyon](README.md) · Sonraki: [Testler](37-tests.md) →
<!-- /foot -->

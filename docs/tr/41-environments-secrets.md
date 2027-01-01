<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/41-environments-secrets.md)
<!-- /nav -->

# Ortamlar ve gizli değerler

Her ortamın (production, staging, test ve benzeri) ayarlarını ve gizli değerlerini tek yerde tutun, aralarındaki farkları görün ve gereken yere buradan gönderin: GitHub, GitLab, Cloud Run, AWS, Azure, Kubernetes, Docker ya da bir sunucudaki `.env` dosyası. Gizli değerler wizmoni'de ya da ekibinizin zaten kullandığı bir depoda şifreli durur, her değişikliğin geçmişi saklanır ve siz neyin değişeceğini görmeden hiçbir şey wizmoni'den çıkmaz.

Sayfa, projede **İşletim → Ortamlar** altındadır.

## Nasıl çalışır

| Terim | Ne demek |
|---|---|
| Ortam | *Production* gibi adı olan bir değer kümesi. Türü development, test, preview, staging ya da production olur |
| Değer | Bir ad ve içinde tuttuğu şey: düz bir **değişken** ya da bir **gizli değer** |
| Hedef | Tek bir ortamın değerlerini alan yer |
| Gönderim | Değerlerin bir hedefe bir kez gönderilmesi: neyin eklendiği, değiştiği ve kaldırıldığı |
| Gizli değer deposu | Gizli değerlerin durduğu yer: wizmoni, bir bulutun gizli değer deposu ya da Vault |

1. **Bir ortam oluşturun** ve wizmoni'nin addan okuduğu türü kontrol edin. Ortam boş ya da başka bir ortamın değerleriyle başlar.
2. **Değerlerini ekleyin**: tek tek, bir `.env` dosyasından, başka bir ortamdan ya da onları zaten tutan bir yerden.
3. **Bir hedef ekleyin** ve hangi değerleri alacağını seçin. Hedef eklemek hiçbir şey göndermez.
4. **Önizleyin ve gönderin.** wizmoni hedefte şu anda ne olduğunu okur, farkı gösterir ve yalnızca farkı gönderir.

## Değerler

Her değerin bir türü vardır. wizmoni siz yazarken türü addan ve değerden tahmin eder. Form, seçilen türü anlatır: böyle bir değerin nerede durması gerektiğini ve kesinti olmadan nasıl değiştirileceğini.

| Tür | Ne için | Nasıl ele alınır | Hatırlatma |
|---|---|---|---|
| Ayar | Port, log düzeyi, herkese açık bir adres | Düz değişkendir. Sayfayı açabilen herkes görür | — |
| Şifre | Veritabanının, önbelleğin ya da kendi sistemlerinizin denetlediği bir hesabın şifresi | Her yerde gizlidir | 90 gün |
| Bağlantı adresi | `postgres://kullanici:sifre@sunucu/db` gibi, kullanıcı adını ve şifresini içinde taşıyan bir adres | Adresin tamamı gizlidir; listede yalnızca protokol, sunucu ve veritabanının adı görünür | 90 gün |
| API anahtarı | Başka bir şirketin verdiği anahtar | Gizlidir; her ortama kendi anahtarını verin | 90 gün |
| İmza anahtarı | Oturumları, çerezleri ya da token'ları imzalayan rastgele bir anahtar | Gizlidir; tüm hedeflere birlikte gönderin | 180 gün |
| Sertifika ya da anahtar dosyası | Sertifika, özel anahtar ya da servis hesabı dosyası | Birden çok satırlı gizli değerdir, olduğu gibi saklanır; GitLab'da dosya değişkeni olur | wizmoni'nin sertifikadan okuduğu bitiş tarihi |
| Yalnızca pipeline | Yalnızca derleme ve deploy pipeline'larının kullandığı bir anahtar | GitHub ya da GitLab için gizli değerdir; çalışan bir servise gidecekse wizmoni uyarır | 90 gün |

Hatırlatma bir öneridir, değiştirebilir ya da kapatabilirsiniz. Süresi gelince değer **Yenileme zamanı geldi** diye işaretlenir. **Üret**, tarayıcınızda rastgele bir şifre ya da anahtar oluşturur.

### wizmoni'nin dikkat çektikleri

Her değer kaydedilirken denetlenir ve liste, bakılması gerekenleri işaretler (**Bakılacaklar**):

- henüz değeri olmayan bir ad (**Değer bekliyor**);
- düz ayar olarak saklanan bir gizli değer;
- production'daki bir test anahtarı ya da başka bir ortamdaki canlı anahtar;
- production ile başka bir ortamda aynı olan gizli değer;
- `changeme` gibi bir örnek değer ya da 16 karakterden kısa bir gizli değer;
- staging'de ya da production'da `localhost`'u gösteren bir adres;
- başta ya da sonda boşluk, değerin etrafında tırnak ya da boş bir değer;
- süresi dolmuş, 14 gün içinde dolacak ya da yenilenme zamanı gelmiş bir değer.

Bilinen sağlayıcıların (Stripe, GitHub, GitLab, Slack, AWS, Google, Anthropic, OpenAI, SendGrid, npm, Docker Hub ve Vault) anahtarları biçimlerinden tanınır. Hiçbir sağlayıcıya bağlanılmaz.

### Bir `.env` dosyasını içe aktarmak

**İçe aktar**, yapıştırılan bir metni ya da bir dosyayı alır. Metin tarayıcınızda okunur: her adı wizmoni'nin önerdiği türle ve içe aktarınca burada ne olacağıyla görür, alacaklarınızı seçersiniz; ancak ondan sonra bir şey kaydedilir. **Zaten var olan değerleri de değiştir** seçeneğini işaretlemedikçe var olan değerler olduğu gibi kalır; değişen bir değer, listede seçtiğiniz türü alır.

Filtrelerin yanındaki indirme düğmesi bunun tersini yapar: reponuz için, bütün adları ve notları içeren bir `.env.example` verir; düz ayarlar değerleriyle yazılır, gizli değerler boş bırakılır.

### Başka bir ortamdan başlamak

Ortamı oluştururken **Başlangıç değerleri** altında, sonradan da **İçe aktar → Başka bir ortam** altında kaynak ortamı seçin. Ayarlar değerleriyle gelir. Gizli değerlerin yalnızca adı gelir ve **Değer bekliyor** diye işaretlenir; böylece her ortam kendi şifrelerini ve anahtarlarını alır. Değer bekleyen bir ad hiçbir hedefe gönderilmez.

İki ortam gizli değerleri gerçekten paylaşıyorsa **Gizli değerleri de değerleriyle kopyala** seçeneğini işaretleyin. Kaynak ortam onay istiyorsa bunu yalnızca onun korumasını değiştirebilen biri yapabilir.

### Ortamları karşılaştırmak

**Karşılaştır**, ortamları yan yana koyar: hangi adın nerede eksik olduğunu ve hangi değerlerin farklı olduğunu gösterir. Gizli değerler parmak izleriyle karşılaştırılır; böylece iki ortamın aynı gizli değeri kullandığını, değeri görmeden anlarsınız. Eksik bir adın yanındaki **+**, formu diğer ortamdaki türle, notla ve düz bir ayarsa değeriyle dolu açar.

### Geçmiş

Kaydedilen her değer, kimin ne zaman değiştirdiğiyle birlikte bir sürümdür. **Geri getir** eski bir sürümü yeniden geçerli yapar, **Bu sürümü sil** eski bir sürümün içeriğini siler. Silinen bir değer geçmişiyle birlikte gider; listenin üstündeki **Seç** ile birkaçını işaretleyip birlikte silebilirsiniz. Bir ortam, her biri en çok 48 KB olan en çok 500 değer tutar.

## Gizli bir değeri görmek

Gizli değerler sayfada hiç gösterilmez, sahiplere bile. Ekibinizin buna ihtiyacı varsa ortamın ayarlarındaki **Gizli değerlerin gösterilmesine izin ver** seçeneği bunu yalnızca o ortam için açar:

- yalnızca Gizli değerler alanında **Yapılandır** düzeyi olanlar, kendi şifrelerini yazarak ve her seferinde tek bir değeri görebilir;
- değer 30 saniye sonra yeniden gizlenir;
- her görüntüleme ve her yanlış şifre denetim kaydına yazılır, beş yanlış şifreden sonra 15 dakika beklenir.

Yalnızca tek oturum açmayla (SSO) giren birinin wizmoni'de şifresi yoktur; bir yönetici ona şifre belirleyene kadar değer gösteremez.

## Hedefler

| Hedef | Ne alır | wizmoni ne yapar | Ne gerekir |
|---|---|---|---|
| GitHub | GitHub Actions için secret ve değişkenler; tek bir GitHub environment'ında (önerilir) ya da reponun tamamında | Her gizli değeri wizmoni'den çıkmadan GitHub'ın açık anahtarıyla mühürler; GitHub environment'ı yoksa ilk gönderimde oluşturur | Token'ında aşağıdaki izinler olan bağlı bir repo ([Teslimat](34-delivery.md)) |
| GitLab | Ortam kapsamı olan CI/CD değişkenleri | GitLab'ın izin verdiği gizli değerleri job loglarında maskeler; onları yalnızca korumalı dallara ve etiketlere verebilir | Token'ında `api` kapsamı ve Maintainer rolü olan bağlı bir GitLab projesi |
| Cloud Run | Bir servisin, job'un ya da worker pool'un değişkenleri | Yalnızca container'ın değişkenlerini değiştirir; gizli değerler Secret Manager'a yazılır, servise bir referans verilir | Google Cloud bağlantısı servisi deploy edebilen ve `roles/secretmanager.admin` rolü olan bir Cloud Run kaynağı |
| Amazon ECS | Bir servisin ya da zamanlanmış görevin değişkenleri | Görev tanımının yeni bir revizyonunu kaydeder; servis hemen ona geçer. Gizli değerler Secrets Manager ya da Parameter Store üzerinden gider, tanıma yalnızca adresleri yazılır | AWS bağlantısında **Ölçekle, yayınla ve çalıştır** yetkileri, gizli değerler için ayrıca **Gizli değerleri sakla** yetkileri olan bir ECS kaynağı |
| AWS Lambda | Bir fonksiyonun değişkenleri | Fonksiyonun değişkenlerini değiştirir; istediğinizde bir takma ad (alias) için yeni sürüm yayınlar | AWS bağlantısında **Ölçekle, yayınla ve çalıştır** yetkileri olan bir Lambda kaynağı |
| Azure Container Apps | Bir uygulamanın ya da job'ın değişkenleri | Yeni bir revizyon oluşturur; gizli değer uygulamanın kendi gizli değeri ya da Key Vault'a bir bağlantı olur | Azure bağlantısında **Ölçekle, yayınla ve çalıştır** yetkileri olan bir Container Apps kaynağı |
| Azure App Service | Bir uygulamanın, function app'in ya da slotun uygulama ayarları | Yalnızca gönderdiğiniz ayarları değiştirir; Azure uygulamayı yeniden başlatır | Azure bağlantısında **Ölçekle, yayınla ve çalıştır** yetkileri olan bir App Service kaynağı |
| Kubernetes | Bir iş yükü için kendi Secret ve ConfigMap'i | İkisini de iş yüküne bağlar (`envFrom`) ve pod'ları sırayla yeniden başlatır | Hesabı secret ve config map'lerde `get`, `create` ve `patch`, iş yükünde `get` ve `patch` yapabilen bir Kubernetes kaynağı |
| Docker | Bir container'ın değişkenleri | Aynı ayarlarla yeni bir container başlatır ve eskisini durdurur; çünkü çalışan bir container'ın değişkenleri değiştirilemez | Bir Docker kaynağı |
| Sunucudaki `.env` dosyası | Docker Compose, systemd ya da bir kabuk betiği için bir dosyadaki satırlar | SSH üzerinden yalnızca kendi satırlarını değiştirir ve dosyayı tek adımda yeniler | Bir SSH anahtarı ve dosyayı yazabilen bir kullanıcı |
| Müşteri sunucusu | [Uzaktan erişimi](44-remote-access.md#ayarlar) açık bir sunucuda ürününüzün ayarları | Sunucudaki betik ayarları yazar, değişen servisleri yeniden başlatır; bir servis sağlıklı açılmazsa eski ayarlara döner | Kaynak olarak eklenmiş sunucu ve müşterinin `settings` izni |

Bir hedef, sonradan ekledikleriniz dahil ortamdaki her şeyi ya da yalnızca seçtiklerinizi alır. **Gizli değerleri de gönder** kapatılırsa hedefe yalnızca düz değişkenler gider. **Burada silineni oradan da kaldır**, wizmoni'de sildiğiniz bir değeri hedeften de kaldırır; yalnızca wizmoni'nin gönderdiği değerler kaldırılır.

### Gönderince ne olur

1. **Önizle ve gönder** hedefi okur; neyin ekleneceğini, değişeceğini ya da kaldırılacağını ve nedenini listeler. Burada değerler hiç gösterilmez, yalnızca adlar görünür.
2. Cloud Run ve Kubernetes değişikliği önce kendileri denetler; böylece bir hata, hiçbir şey değişmeden ortaya çıkar. AWS ve Azure için wizmoni değişikliği o anda orada olanla karşılaştırır. Henüz Secret Manager'da ya da Secrets Manager'da olmayan gizli değerler bunun dışındadır: onları önceden kimse denetleyemez ve önizleme bunu söyler.
3. **Gönder** yalnızca farkları yazar. Çalışan bir servis onları okumak için yeniden başlar.
4. **Gönderimler**, kimin neyi ne zaman ve hangi sonuçla gönderdiğini saklar; burada da değerler yazmaz.

Hedefte olup buradan yönetilmeyen değerlere dokunulmaz. **Buradan yönet**, onları hedefi değiştirmeden ortama alır; ortam onay istiyorsa önce onay bekler. GitHub'ın secret'ları ve gizlenmiş GitLab değişkenleri geri okunamaz; onları elle ekleyin.

wizmoni her hedefi, gönderdikleriyle saatte bir karşılaştırır. Biri bir değeri elle değiştirdiyse hedef, adlarla birlikte **Dışarıda değişen** diye işaretlenir ve projeye *Değerler wizmoni dışında değişti* bildirimi gider ([Bildirimler](10-notifications.md)).

### Hedeflere göre notlar

**GitHub.** Fine-grained bir token'ın değerler için şu repo izinleri gerekir:

| İzin | Erişim | Ne için |
|---|---|---|
| Environments | Okuma ve yazma | Bir GitHub environment'ının secret'ları ve değişkenleri |
| Secrets, Variables | Okuma ve yazma | Reponun tamamının secret'ları ve değişkenleri |
| Actions | Okuma | Reponun environment'larını listelemek |
| Administration | Okuma ve yazma | Environment oluşturmak ve koruma kurallarını kaydetmek |

GitHub hedefindeki **Koruma kuralları**, GitHub environment'ının kurallarını gösterir ve değiştirir: bir deploy'un ne kadar bekleyeceği, kişilerin kendi deploy'larını onaylayıp onaylayamayacağı ve hangi dalların deploy edebileceği. Onaylayacak kişiler GitHub'da seçilir ve olduğu gibi kalır.

**Cloud Run.** Varsayılan seçenek **Secret Manager üzerinden**'dir. Ortam gizli değerlerini Google Secret Manager'da tutuyorsa servis onlara referans verir; tutmuyorsa wizmoni onları servisin kendi projesindeki Secret Manager'a yazar. Servisin çalıştığı servis hesabı bu değerleri okuyabilmelidir (`roles/secretmanager.secretAccessor`). **Düz metin olarak** seçeneği Secret Manager gerektirmez, ama servisi Google Cloud'da açabilen herkes değerleri okuyabilir. Her gönderim yeni bir revizyon oluşturur; trafik eski bir revizyona sabitlenmişse önizleme bunu söyler.

**ECS.** Varsayılan seçenek **Secrets Manager üzerinden**'dir. Görevin *yürütme rolü* gizli değerleri okuyabilmelidir: `secretsmanager:GetSecretValue` ya da `ssm:GetParameters`, kendi anahtarınızla ayrıca `kms:Decrypt`. Görevin sabit bir revizyonunu anan bir zamanlama eskisini başlatmayı sürdürür; önizleme bunu söyler.

**Lambda.** Lambda başka yerde tutulan bir gizli değere başvuramaz: fonksiyonun ayarlarını açabilen herkes değişkenlerini okuyabilir. Tüm değişkenler birlikte en çok 4 KB olabilir. Yayınlanmış bir sürüm, yayınlandığı değişkenleri korur. Kaynak bir takma ad (alias) belirtiyorsa wizmoni yeni bir sürüm yayınlayıp takma adı ona yönlendirebilir.

**Container Apps ve App Service.** Ortam gizli değerlerini Azure Key Vault'ta tutuyorsa uygulama değerin kendisi yerine bir bağlantı alabilir. Bunun için yönetilen kimliğinin kasada *Key Vault Secrets User* rolü olmalıdır.

**Docker.** Yeni container imajı, portları, volume'leri, ağları ve diğer bütün ayarları korur. Ayakta kalamazsa ya da sağlık kontrolü başarısız olursa wizmoni onu kaldırır ve eskisini yeniden başlatır. Varsayılan olarak eski container durdurulmuş hâlde saklanır ve isterseniz ona elle dönebilirsiniz; Docker Compose'un yönettiği bir container ise saklanmaz, kaldırılır. Böyle bir container'da compose ya da `.env` dosyasını da değiştirin veya onun yerine `.env` dosyası hedefini kullanın: bir sonraki `docker compose up`, compose dosyasındaki değerleri geri getirir. wizmoni kendi çalıştığı container'ı yenileyemez.

**`.env` dosyası.** wizmoni sunucudan host anahtarını ister, siz onaylarsınız; ondan sonra başka bir anahtarı kabul etmez. Bu dosyayı yazabilen ve başka yetkisi az olan bir kullanıcı için, şifresiz bir SSH anahtarı kullanın. Dosyanın sahibi ve izinleri korunur, yeni oluşturulan bir dosyayı yalnızca sahibi okuyabilir. Yorumlar ve wizmoni'nin yazmadığı satırlar kalır. Servis dosyayı bir sonraki başlangıcında okur.

## Onaylar

Önemli ortamlarda, genellikle production'da, **Onay iste** seçeneğini açın. Bundan sonra her değişiklik ve her gönderim, Gizli değerler alanında **Yapılandır** düzeyi olan başka biri **Onaylar** sekmesinde onaylayana kadar bekler:

- İstekte kimin istediği, hangi adlara dokunduğu, düz ayarların şimdiki ve yeni değeri, var olan değerlerin değişip değişmeyeceği ve yazılan not görünür. İçindeki gizli değerler şifreli durur ve istek karara bağlanınca silinir.
- Kendi değişikliğinizi onaylayamazsınız; projede onaylayabilecek tek kişi sizseniz bu kural uygulanmaz.
- Onaylamak değişikliği hemen uygular.
- Bir sahip, nedenini yazarak onayı atlayabilir; neden denetim kaydına geçer.

Bekleyen bir istek için *Gizli değer değişikliği onay bekliyor* bildirimi gönderilir.

## Gizli değer depoları

Düz değişkenler her zaman wizmoni'de durur. Bir depo bağlayıp ortamın ayarlarından seçmedikçe gizli değerler de orada kalır:

| Depo | Gizli değer nerede durur | Ne gerekir |
|---|---|---|
| wizmoni (yerleşik) | wizmoni'nin veritabanında, AES-256-GCM ve `AUTH_SECRET` ile şifreli | Hiçbir şey |
| Google Secret Manager | Her değer için `<önek><ortam>-<AD>` adlı bir secret, her değişiklik için bir sürüm | Projede `roles/secretmanager.admin` rolü olan bir Google Cloud bağlantısı |
| AWS Secrets Manager | Her değer için `<önek><ortam>/<AD>` adlı bir secret, her değişiklik için bir sürüm | **Gizli değerleri sakla** yetkileri olan bir AWS bağlantısı ([Bağlantının ihtiyaç duyduğu yetkiler](48-clouds.md#bağlantının-ihtiyaç-duyduğu-yetkiler)). AWS her gizli değeri aylık faturalar |
| AWS Parameter Store | Her değer için şifreli bir parametre (*SecureString*) | Aynı yetkiler. 4 KB'a kadar ücretsizdir; daha uzun bir değer gelişmiş parametre olur ve AWS bunu faturalar |
| Azure Key Vault | Her değer için bir secret, her değişiklik için bir sürüm | Kasada *Key Vault Secrets Officer* rolü olan bir Azure bağlantısı ve Azure rol tabanlı erişim denetimini kullanan bir kasa |
| HashiCorp Vault, OpenBao | Sürüm 2 bir key/value motorunda, her ortam için bir belge: `<yol>/<ortam>` | O yolun altında oluşturma, okuma ve güncelleme yapabilen bir token ya da AppRole |

Vault'ta `secret` mount'u ve `wizmoni` yolu için şöyle bir politika yeter:

```hcl
path "secret/data/wizmoni/*" {
  capabilities = ["create", "read", "update"]
}
```

AWS'te kendi şifreleme anahtarınızı kullanıyorsanız bağlantıya ayrıca `kms:Decrypt` ve `kms:GenerateDataKey` gerekir. wizmoni'nin Secrets Manager'da sildiği bir değer 30 gün boyunca, Key Vault'ta sildiği ise kasa silinenleri sakladığı sürece geri getirilebilir.

wizmoni, bağlantıyı kaydetmeden önce depoyu denetler. Başka bir depo seçmek her gizli değerin geçerli hâlini oraya kopyalar; eski sürümler yazıldıkları yerde kalır. Biri gizli bir değeri deponun kendisinde değiştirirse wizmoni onu bir sonraki okuyuşunda yeni bir sürüm olarak alır.

## Değerleri kendisi çeken sunucular

Değerleri sunucuya göndermek yerine, sunucunun başlarken onları kendisinin çekmesini sağlayabilirsiniz. **Depo ve anahtarlar** sekmesindeki **Yeni anahtar**, tek bir ortamı yalnızca okumak için açan bir anahtar oluşturur. Anahtarı bazı değerlerle, kullanılabileceği adreslerle ve bir gün sayısıyla sınırlayabilir, istediğiniz zaman iptal edebilirsiniz. wizmoni yalnızca parmak izini saklar; anahtarı gösterildiği anda kopyalayın.

```bash
umask 077 && curl -fsS -H "Authorization: Bearer $WIZMONI_ENV_KEY" "https://wizmoni.example.com/api/env/pull?format=dotenv" -o .env
```

Sayfa bu komutu sizin adresinizle yazar: `WIZMONI_URL` değerindeki ya da wizmoni'yi açtığınız adresle. **Adresi dene**, bu adrese bir sunucunun yapacağı gibi sorar ve orada wizmoni'nin mi, yoksa önündeki bir web sunucusunun ya da giriş sayfasının mı yanıt verdiğini söyler.

| `format` | Ne verir |
|---|---|
| `dotenv` | Docker Compose, systemd ve çoğu framework için bir `.env` dosyası |
| `docker` | `docker run --env-file` için bir dosya; birden çok satırlı değerler buna sığmaz |
| `shell` | Başlatma betiğinin başında yüklenecek `export` satırları |
| `json` | Adlardan ve değerlerden oluşan tek bir JSON nesnesi |

Yanıt bir `ETag` taşır; `If-None-Match` ile geri gönderilirse, hiçbir şey değişmediği sürece 304 döner. wizmoni'ye ulaşılamazsa komut hata verir ve önceki dosya kalır. Değer dönen her istek, anahtarı ve adresiyle denetim kaydına yazılır. İptal edilmiş, süresi dolmuş ya da izin verilmeyen bir adresten kullanılan bir anahtarın reddedilmesi de, adres başına en çok on dakikada bir, orada görünür.

## Kim ne yapabilir

Buna iki alan karar verir ([Roller](12-settings-security.md#roller-ve-izinler)): düz değişkenler ve hedefler için **Ortamlar**, gizli olan her şey için **Gizli değerler**.

| Düzey | Ortamlar | Gizli değerler |
|---|---|---|
| Görüntüle | Sayfayı açar: düz değişkenler, hedefler, gönderimler ve istekler | Gizli değerlerin adlarını, yaşını, uyarılarını ve sürümlerini görür; değerlerini asla görmez |
| İşlem yap | Düz değişkenleri ekler, değiştirir ve siler; hedeflere gönderir | Gizli değerleri ekler, yeniler, içe aktarır ve geri getirir; hedeflere gönderir |
| Yapılandır | Ortamları ve hedefleri oluşturur, değiştirir ve siler; GitHub koruma kurallarını ayarlar | Bir değeri gösterir, gizli değerleri ve sürümleri siler, depo bağlar, sunucular için anahtar oluşturur, istekleri onaylar; bir ortamın onay, gösterme ve depo ayarlarını değiştirir |

Cloud Run'a, Kubernetes'e, Docker'a ya da müşteri sunucusuna göndermek bir servisi yeniden başlatır; bu yüzden Kaynaklar alanında da **İşlem yap** düzeyi gerekir. Sahipler ve yöneticiler her şeyle başlar, geliştiriciler iki alanda da işlem yapar; editörler, destek ve izleyiciler sayfayı görmez.

Asistan "staging'de hangi gizli değerler eksik?" ya da "neyin yenilenme zamanı geldi?" gibi soruları cevaplayabilir. Kişinin erişimi içinde adları, uyarıları, hedefleri ve bekleyen istekleri görür; hiçbir değeri, düz olanları bile, görmez.

## Bir şey ters giderse

| Ne görüyorsunuz | Ne yapmalı |
|---|---|
| *Hedef bazı adları kabul etmiyor* | GitHub, `GITHUB_` ile başlayan adları kabul etmez; Cloud Run `PORT`'u ve `K_…` adlarını kendisi belirler. Değerin adını değiştirin ya da hedefe göndermeyin |
| *Yeni container ayakta kalamadı; eskisi eski değerlerle yeniden çalışıyor* | Hiçbir şey değişmedi. Container'ın loglarını okuyun, değeri düzeltip yeniden gönderin |
| *İş yükü bu adları kendisi de tanımlıyor* | Kubernetes'te iş yükünün kendi `env` değeri, Secret'ın ve ConfigMap'in önüne geçer. Adı iş yükünden kaldırın |
| Google bir gizli değer yüzünden yeni revizyonu reddediyor | Servisin kendi servis hesabına `roles/secretmanager.secretAccessor` rolünü verin |
| Yeni ECS görevleri `ResourceInitializationError` ile duruyor | Yürütme rolü gizli değeri okuyamıyor. Yukarıdaki yetkileri verin |
| Bir Azure uygulaması açılmıyor ya da değer olarak `@Microsoft.KeyVault(…)` gösteriyor | Yönetilen kimliği kasayı okuyamıyor. Ona *Key Vault Secrets User* rolünü verin |
| GitHub 403 dönüyor | Token'da yukarıdaki izinlerden biri eksik |
| *wizmoni yerine önündeki bir katman yanıt verdi* | Değerlerini çeken sunucu, nginx'in ya da bir giriş servisinin sayfasını alıyor. wizmoni'nin yolu altındaki her adresi ona iletin ([Bir yol altında, nginx arkasında](15-docker.md#bir-yol-altında-nginx-arkasında)) ve `/api/env/pull` için ek bir giriş istemeyin: bu adres anahtarı olmayan kimseyi kabul etmez |
| *Sunucudan yanıt gelmedi* | Bağlantı koptu ya da wizmoni'nin önündeki bir şey onun yerine yanıt verdi. Yazdıklarınız formda durur: bağlantıyı kontrol edin ya da başka bir sekmede yeniden giriş yapın, sonra düğmeye bir kez daha basın |
| *Kayıtlı değer okunamıyor* | Değer kaydedildikten sonra `AUTH_SECRET` değişmiş. Eskisini geri getirin ya da değerleri yeniden girin |

## Örnek: bir mağazanın production ve staging ortamları

1. **Staging** ve **Production** ortamlarını oluşturun. Production için **Onay iste** seçeneğini açın.
2. Staging'de **.env dosyası içe aktar**'ı seçip ekibin bugün kullandığı dosyayı yapıştırın. wizmoni gizli değerleri ayarlardan ayırır; yanlış tahmin ettiği türü düzeltin.
3. Aynısını Production için yapın. **Karşılaştır**, Production'da eksik adları gösterir ve iki ortamın aynı `SESSION_SECRET` değerini kullandığı konusunda uyarır. Staging için yenisini üretin.
4. Her ortam için bir **GitHub** hedefi ekleyin; böylece değerleri yalnızca o ortamı kullanan job'lar alır. API için bir **Cloud Run** hedefi ekleyin.
5. **Önizleyin ve gönderin.** Staging hemen gider; Production, bir ekip arkadaşınız onaylayana kadar **Onaylar** sekmesinde bekler.
6. Doksan gün sonra ödeme anahtarı **Yenileme zamanı geldi** diye işaretlenir. Sağlayıcıda ikinci bir anahtar oluşturun, buraya kaydedin, gönderin; istekler başarılı olunca eski anahtarı silin.

<!-- foot -->
← Önceki: [Anlamsal arama](40-semantic-search.md) · [Dokümantasyon](README.md) · Sonraki: [WhatsApp akışları](42-whatsapp-flows.md) →
<!-- /foot -->

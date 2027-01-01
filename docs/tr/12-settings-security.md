<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/12-settings-security.md)
<!-- /nav -->

# Ayarlar, kişiler ve güvenlik

Kim neyi yapabilir, konsol çapındaki ayarlar neleri tutar ve gizli bilgiler, oturumlar ve eşleştirilmiş makineler nasıl korunur.

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/access-tr-dark.gif"><img alt="Bir rolün izin ağacı, ardından yedi temadan ikisi" src="../assets/access-tr.gif"></picture>

## Roller ve izinler

wizmoni konsolu **alanlara** ayırır ve her kişiye her alanda bir **seviye** verir. Seviyelerin altında her alan, tek tek açılıp kapatılabilen **yetkilerden** oluşan bir ağaçtır.

| Seviye | Anlamı |
|---|---|
| Erişim yok | Alanın ekranları, arama sonuçları ve asistan cevapları gizlenir |
| Görüntüle | Alanı okur |
| İşlem yap | Ayrıca var olan üzerinde işlem yapar: onaylar, çalıştırır, cevaplar, yazar ve yayınlar |
| Yapılandır | Ayrıca alanın kurulumunu değiştirir |

Alanlar şunlardır: kaynaklar (genel bakış, harita, izler, revizyonlar, sertifikalar, işler ve gezginler), panolar (kayıtlı görünümler, raporlar ve paylaşım linkleriyle), içgörüler, güvenilirlik (SLO'lar, sentetik kontroller, durum sayfası), olaylar (nöbet, runbook'lar ve postmortem'lerle), bildirimler, asistan, yardım merkezleri, teslimat, planlama, maliyetler, flow'lar, yedekler, ortamlar, gizli değerler, on-prem kurulumlar, testler, güvenlik ve erişim, proje ayarları ve — konsol genelinde — botlar, SDK bölümü ve ürünler.

Bir **rol**, başlangıç seviyelerinden oluşan bir settir:

| Rol | Başlangıçta |
|---|---|
| İzleyici | Ortamlar ve gizli değerler dışında her proje alanını, SDK bölümünü ve ürünleri görüntüler |
| Editör | Panoları ve yardım merkezlerini yapılandırır, asistanda işlem yapar, içgörüleri, güvenilirliği ve olayları görüntüler; başka bir şey değil |
| Destek | Yardım merkezlerinde, olaylarda ve bot konuşmalarında işlem yapar; güvenilirliği, bildirimleri, panoları, içgörüleri ve on-prem kurulumları görüntüler; başka bir şey değil |
| Geliştirici | Sistemi kurar ve işletir: kaynakları, akışları ve testleri yapılandırır; diğer her alanda işlem yapar (deploy'lar, pipeline'lar, ortamlar ve gizli değerler, panolar, olaylar, yedekler, on-prem kurulumlar, SDK bölümü, ürünler); yardım merkezlerini, maliyetleri, güvenliği ve proje ayarlarını görüntüler; botlar yok |
| Yönetici | Her şeyi yapılandırır; kişileri ve konsol ayarlarını da. Bir sahip, tek bir yöneticinin izinlerini daraltabilir |
| Sahip | Her izne sahiptir; kaldırılamaz, rolü düşürülemez ve izinleri daraltılamaz |

Sahipler ve yöneticiler izleyici, editör, destek ve geliştirici rollerinin seviyelerini **Ayarlar → Roller ve izinler** altında değiştirir; o role sahip herkes buna uyar, **Varsayılana dön** ilk seti geri getirir. Sahip her zaman tüm izinlere sahiptir, yönetici tüm izinlerle başlar.

Geliştirici, eski Operatör rolünün yerini alır: operatör olan kişiler, davetler, proje rolleri ve SSO rol eşlemeleri yükseltmede geliştirici olur; SSO rol eşlemesinde `OPERATOR` hâlâ kabul edilir. Özelleştirilmiş operatör rolü taşınmaz; Geliştirici kendi varsayılanlarıyla başlar.

Asistan da aynı seviyelere uyar: yalnızca kişinin görebildiği alanları okur ve araçlarını buna göre sunar. Konsol yönetimi — kişiler, roller, tek oturum açma, e-posta, botlara proje erişimi vermek — yöneticilerde ve sahiplerde kalır.

### Tek tek yetkiler

Her alan genişleyip tek tek yetkilerini gösterir; hepsi birlikte 200'den fazladır. Hangilerinin geleceğine seviye karar verir; yanlarındaki anahtar her birini kendi başına açar ya da kapatır. **Kaynaklar** görünür kalırken yalnızca sorgularını böyle kapatırsın:

| Alan | Yetkilerinden bazıları |
|---|---|
| Kaynaklar | Topoloji haritası · İzler · **Sorgular** → Performans sorguları, Kayıtlı veri sorguları, Kendi SQL'i · Loglar · Stream mesajları · Sertifikalar → Denetle ve yenile, Yükle ve sil · Revizyonlar → Deploy ve trafik · İş çalıştırmaları → Çalıştır ve iptal et · Ölçekle · Ekle ve düzenle → Sil |
| Teslimat | Pipeline'lar → İş logları, Çalıştırma başlat, Geri al · Pull request'ler → İncele ve yorumla, Birleştir · Deploy flow'ları → Başlat ve iptal et, Adım onayla |
| Güvenlik ve erişim | Taramalar → Hemen tara, Tarama planları · Saldırılar → Saldırılar üzerinde çalış, Adres engelle · Bulut hesapları → Bulut hesaplarını onar · Anahtarlar → Anahtar yenile · Üyeler → Üyeleri yönet |
| Botlar | Konuşmalar → Yanıtla, Sil · Konuşma saklama → Konuşma veritabanları · Akışlar → Akışları düzenle, Akış yayınla, Akış gizli değerleri · Botu dene → Gerçek test · Bilgi bankası · Kaynaklar · Kanallar · API anahtarları · Dışa ve içe aktar |
| SDK | Kurulum kaydet · Simülatörde gerçek bot · Claude ile kur |

- Bir yetkiyi kapatmak altındaki her şeyi de kapatır. Satır nedenini söyler: *Sorgular kapalı olduğu için kapalı*.
- Yetkinin yanındaki soru işareti neye izin verdiğini anlatır.
- **Yetki ara** ağaçta arar, **Yalnızca farklar** rolden farklı olanları gösterir; her alanda kaç yetkinin açık olduğu da yazar.
- Kapalı bir yetki her yerde kapalıdır: sayfa ya da düğme kaybolur, adresi erişim yok yanıtı verir, arama ve asistan onu dışarıda bırakır, sunucu da işlemi reddeder.

Aynı ağaç dört yerde kullanılır:

| Nerede | Kime uygulanır |
|---|---|
| **Ayarlar → Roller ve izinler** | O roldeki herkese |
| **Ayarlar → Kişiler** → bir kişi | O kişiye, tüm projelerde |
| Kişinin proje rolünün yanındaki **Yetkiler** | O kişiye, yalnızca o projede |
| **Bu projede herkes için sınırlar** (**Güvenlik → Erişim**) | Sahipler dışında o projedeki herkese; yalnızca kısıtlar |

### Tek bir kişinin erişimi

Rolün üstüne her kişinin **kendine özel istisnaları** olabilir. **Ayarlar → Kişiler** herkesi listeler; listede arayabilir, role göre süzebilir, yalnızca istisnası olanları ya da devre dışı hesapları gösterebilirsin. Neler yapabildiğini görmek ve değiştirmek için bir kişi seç:

| Bölüm | Ne yapar |
|---|---|
| **Rol** | Her rol için, neyle başladığını anlatan bir kart. Rolü değiştirdiğinde kişinin istisnaları korunur. |
| **Alanlara göre izinler** | Her alanın dört basamağı vardır: erişim yok, görüntüle, işlem yap ve yapılandır. Bu kişinin iznini orada artırmak ya da azaltmak için bir basamağa tıkla ya da tek tek yetkileri açıp kapatmak için alanı genişlet. Basamağın altındaki nokta rolün verdiği düzeyi gösterir; yeşil kenar rolden fazlasını, sarı kenar rolden azını belirtir. **Role dön** istisnayı kaldırır. |
| **Asistan erişimi** | Asistanın bu kişi için hangi veri türlerini okuyabileceği ([Asistan erişimi](11-assistant.md#asistan-erişimi)). |
| **Projeler** | Hangi projeleri, hangi rolle açtığı ([aşağıda](#bir-kişinin-projeleri)). |
| **… neyi görür** | Ekrandaki ayarlarla, sen kaydetmeden önce, hangi proje sayfalarını açabildiği. |
| **Erişim geçmişi** | Bu kişi için kimin neyi ne zaman değiştirdiği. |

Bir çubuk kaydedilmemiş değişiklikleri sayar ve **Erişimi kaydet**'e basana kadar hiçbir şey değişmez; kaydedilen değişiklik kişinin bir sonraki tıklamasından itibaren geçerlidir. İki kısayol formu senin için doldurur: **Erişimi şu kişiden kopyala** başka birinin erişimini alır; **Claude ile belirle** ise düz bir anlatımı — "destek lideri, yardım makalelerini tüm dillerde yazar, WhatsApp'a cevap verir, maliyetleri görmemeli" — alıp her biri gerekçeli bir rol, tek tek yetkilere kadar inen istisnalar ve proje erişimi önerir. Formu sen kontrol edip kaydedersin.

**Kim kimi değiştirebilir.** Sahip, kendisi dışında herkesi değiştirebilir. Yönetici, rolü yöneticinin altında olan kişileri değiştirebilir, onlara yalnızca bu rolleri verebilir ve hiç kimseyi bir alanda kendi düzeyinin üzerine çıkaramaz. Kimse kendi erişimini değiştiremez.

**Ekle** iki yoldan kişi oluşturur: kişinin kendisinin açacağı bir davet bağlantısıyla ya da senin belirleyip ilettiğin bir şifreyle. Kişinin sayfasından yeni şifre belirleyebilir ya da hesabı devre dışı bırakabilirsin; ikisi de açık oturumlarını kapatır. Herkes kendi şifresini **Hesabım** altında değiştirebilir. Şifreler en az 10 karakterdir ve scrypt ile saklanır.

### Bir kişinin projeleri

**Yeni bir kişi, biri onu ekleyene kadar hiçbir projeyi görmez.** Giriş yapabilir; bir projede rol aldığı anda o proje karşısına çıkar. Projeleri kişiyi eklerken ya da sonradan seç:

- **Proje başına rol.** Kişinin çalıştığı her projede bir rol ver. Konsoldaki rolünden yüksek ya da düşük olabilir ve yalnızca orada geçerlidir. Yanındaki **Yetkiler** yalnızca o projeye ince ayar yapar.
- **Yeni eklenecekler dahil tüm projeler.** Şimdi ve ileride her şeyi açması gereken kişiler için aç; projeleri konsol rolleriyle açarlar. Yalnızca üyelerine açık projeler onlara kapalı kalır.

Proje yöneticileri aynısını projenin içinden, **Güvenlik → Erişim** altında yapar; orada herkes için sınır koyabilir ve projeyi yalnızca üyelerine açabilirler ([Proje erişimi](31-security.md#proje-erişimi)). Sahipler her projeyi açar ve sınırlanamaz.

0.1.0-beta.19 öncesinden kalan kişiler ve bekleyen davetler eskisi gibi tüm projeleri açmaya devam eder; açmaması gerekenler için anahtarı kapat.

**Asistan erişimi** alanların yanında ayarlanır: rol matrisinde **Rollere göre asistan erişimi** tablosu, bir kişinin **Kişiler** altındaki sayfasında da kendi kutuları vardır. Sahipler ve yöneticiler her zaman tam asistan erişimine sahiptir. Bkz. [Asistan erişimi](11-assistant.md#asistan-erişimi).

## Konsol ayarları

**Ayarlar** sekmelere ayrılmıştır; herkes rolünün izin verdiklerini görür.

- **Genel** — kapasite tahminlerinin hedeflediği kullanım (%70), bildirimlerin ne kadar tutulacağı ve **marka**: konsolun adı, açıklaması, logosu ve favicon'u; bilgisayarından sürükleyip bırakılır ya da seçilir (PNG, JPEG, WebP, SVG ya da ICO, en fazla 1 MB) ve başka bir yerden bağlanmak yerine wizmoni'nin veri klasöründe (container'da `/data`) saklanır; kenar çubuğunda, giriş sayfasında ve tarayıcı sekmesinde gösterilir.
- **Görünüm** (sahipler) — konsolun herkes için teması ve varsayılan renk modu; bkz. [Temalar](#temalar).
- **Kişiler** (yöneticiler) — hesaplar, her kişinin neler yapabildiği ([Tek bir kişinin erişimi](#tek-bir-kişinin-erişimi)) ve **davetler**: bir yönetici adres, ad ve rol girer ve yedi gün boyunca bir kez çalışan, o hesabı kendi şifresiyle kurmaya yarayan bir bağlantı alır. Aynı adrese yeni bir davet eskisinin yerini alır; her biri geri çekilebilir.
- **Roller ve izinler** (yöneticiler) — her rolün neyle başladığı, yan yana **Tüm rolleri karşılaştır** görünümü ve **Varsayılana dön**; bkz. [Roller ve izinler](#roller-ve-izinler).
- **Güvenlik** (yöneticiler) — Google Workspace ya da herhangi bir OpenID Connect sağlayıcısıyla **tek oturum açma** (kimlerin giriş yapabileceği, gruplardan roller ve şifreyle girişin sürüp sürmeyeceği) ile Cloud Storage'a, BigQuery'ye, Amazon S3'e, Azure Blob Storage'a, bir webhook'a, Splunk'a ya da bir syslog sunucusuna **denetim kaydı dışa aktarımı**. Bkz. [Güvenlik](31-security.md).
- **Claude asistanı** — her kapsamın (sohbet, isteğe bağlı analiz, otomatik analiz, periyodik inceleme) motoru, modeli ve eforu, arka plan kapsamlarının ne zaman çalıştığı, sunucu tarafı yedek model, Claude'un [korumalı alanda](11-assistant.md#korumalı-alan) kod çalıştırıp çalıştıramayacağı ve API anahtarı. Bkz. [Claude asistanı](11-assistant.md).
- **API** (sahipler ve yöneticiler) — başka programların ve sitelerin botlara erişmek için kullandığı anahtarlar, API sunucusunun çalışıp çalışmadığı ve SDK ile nasıl başlanacağı. Bkz. [API ve SDK](47-api-sdk.md).
- **E-posta** (yöneticiler) — wizmoni'nin nöbetçilere giden çağrıları ve e-posta kanallarını nasıl gönderdiği: bir SMTP sunucusu ya da Brevo üzerinden. SMTP'de bağlantı ilk bayttan TLS (genelde 465 numaralı port), STARTTLS (genelde 587) ya da güvenilir ağdaki bir relay için şifresiz olabilir; kendinden imzalı bir sertifika için kapatmadıkça sunucunun sertifikası doğrulanır. **Brevo** için bir v3 API anahtarı (`xkeysib-…`, Brevo'da **SMTP & API → API keys**; SMTP anahtarı burada çalışmaz) ve Brevo'da doğrulanmış bir gönderen adresi girin; wizmoni kaydederken anahtarı Brevo'ya sorar ve e-postaları Brevo'nun transactional e-posta API'si üzerinden HTTPS ile gönderir, bu yüzden SMTP portunun açık olması gerekmez. Parolalar ve API anahtarları şifreli saklanır; **Bana test e-postası gönder** her şeyi dener. Bkz. [Olaylar](26-incidents.md).
- **Makinelerim** — herkesin kendisi için Claude Code çalıştıran eşleşmiş bilgisayarları.
- **Veri** — her toplamanın, dakikalık ve saatlik özetlerin ne kadar tutulacağı ve metrik deposunun içeriği. Bkz. [Veri nerede tutulur](16-data.md).
- **Hesabım** — ad ve şifre ile **renk modu** (koyu, açık ya da sistemin) ve **dil**. İkisi de tarayıcıya aittir: yalnızca o tarayıcıda saklanır ve başka hiç kimse için bir şey değiştirmez.

## Temalar

**Ayarlar → Görünüm**, yeniden kurulum gerekmeden bütün konsolun görünümünü herkes için değiştirir. Bu sekmeyi yalnızca sahip görür. Tema yalnızca renkleri değiştirmez: menünün yerini, yazı tipini, bir sayfaya ne kadar bilgi sığdığını ve kartların, tabloların, düğmelerin biçimini de değiştirir. Her temanın koyu ve açık hâli vardır.

| Tema | Nasıl görünür |
|---|---|
| **Gözlemevi** | İlk tema: yanda menü, yumuşak paneller ve ışıldayan sinyal renkleri |
| **Kontrol odası** | Bir ekranda en çok veri: dar bölüm karoları, sayfa şeridi ve sıkı aralıklar. Renk yalnızca durum için kullanılır |
| **Klasik konsol** | Bulut konsollarından tanıdık düzen: üstte koyu çubuk, başlık bantlı kartlar ve şeritli tablolar |
| **Rapor** | Okumak için: üstte menüler, daha dar sayfa, serifli başlıklar ve kutu yerine çizgiler |
| **Terminal** | Tek ve eş aralıklı yazı tipi, çerçeveye oturan başlıklar, keskin köşeler ve fosfor yeşili |
| **Cam** | Renkli bir gökyüzü üzerinde yüzen menü ve yarı saydam paneller, yuvarlak biçimler |
| **Yüksek karşıtlık** | Daha büyük yazı, kalın çerçeveler, büyük düğmeler ve hareketsiz ekran; az görenler ve uzaktan okunan ekranlar için |

Bir tema seçmek onu yalnızca denemektir: açtığın her sayfada onu görürsün, alttaki bir çubuk bunu söyler ve başka kimse fark etmez. **Herkes için uygula** onu konsolun teması yapar; açık olan her konsol birkaç saniye içinde, yenilenmeden değişir. **Denemeyi bırak** geri döner.

**Varsayılan renk modu**, koyu ya da açık seçimi yapmamış kişiler içindir; herkes kendi seçimini sağ üstteki menüden değiştirebilir. Herkese açık durum sayfaları, yardım merkezleri ve paylaşılan panolar kendi görünümlerini korur. Her değişiklik denetim kaydına yazılır.

## Gizli bilgiler

`AUTH_SECRET` oturum çerezlerini imzalar ve saklanan her gizli bilgiyi AES-256-GCM ile şifreler: NATS token'ları, şifreleri, NKey seed'leri ve `.creds` dosyaları, TLS özel anahtarları, Kubernetes token'ları, endpoint kimlik bilgileri, SFTP özel anahtarları ve yedek parolaları, Google Cloud anahtar dosyaları, AWS gizli erişim anahtarları, Azure uygulamalarının gizli anahtarları ve sertifikaları, bildirim kanallarının adresleri ve anahtarları (Slack webhook URL'leri, webhook imza anahtarları ve başlık değerleri, PagerDuty ve Opsgenie anahtarları), sentetik kontrollerin, test senaryolarının ve kendi güvenlik kontrollerinin gizli değerleri, SMTP şifresi, Brevo API anahtarı, Anthropic API anahtarı, ortamların gizli değerleri, bağlı gizli değer depolarının token'ları ve `.env` dosyası hedeflerinin SSH anahtarları ([Ortamlar ve gizli değerler](41-environments-secrets.md)), bot kanallarının token'ları ve gizli anahtarları (Slack bot ve uygulama token'ları, WhatsApp erişim token'ları, uygulama gizli anahtarları ve doğrulama token'ları, toplantı botu servislerinin API anahtarları ve webhook anahtarları), WhatsApp akışlarının anahtarları ([WhatsApp akışları](42-whatsapp-flows.md#sistemlerinize-istekler)), burada saklanan lisans anahtarlarının özel yarısı ve ürünlerin imaj deposu parolaları ([On-prem müşteriler](43-onprem.md#anahtarlar)), müşteri sunucularına uzaktan erişimlerde wizmoni'nin anahtarları ([Uzaktan erişim](44-remote-access.md#sunucu-nasıl-korunur)), teslimat bağlantılarının GitHub, GitLab ve Argo CD token'ları, tek oturum açma istemci gizli anahtarı ve denetim dışa aktarımının gizli bilgileri (imzalama anahtarı, gizli başlık değeri ve Splunk HEC token'ı). Gizli bilgiler tarayıcıya asla geri gönderilmez; formlar birinin saklı olduğunu gösterir ve alan boş bırakılırsa onu korur. Tek istisna, buna izin veren bir ortamın gizli değeridir: gizli değerleri yapılandırabilen bir kişiye, şifresini yazdıktan sonra gösterilir ([Gizli bir değeri görmek](41-environments-secrets.md#gizli-bir-değeri-görmek)). `AUTH_SECRET`'ı veritabanıyla birlikte yedekle: o olmadan saklanan gizli bilgiler okunamaz. Veri alım token'ları, sunucuların ortam değerlerini çektiği anahtarlar, müşteri sunucularının token'ları ve kodları ile sürüm yayınlayan token'lar farklıdır: wizmoni onlara asla geri ihtiyaç duymaz, bu yüzden her birinin yalnızca `AUTH_SECRET` ile anahtarlanmış bir HMAC'ini tutar; `AUTH_SECRET`'ı değiştirmek hepsini geçersiz kılar. Güvenlik raporlarının bağlantıları ve sunucuların neyi engelleyeceğini okuduğu [liste adresleri](31-security.md#wizmoninin-ulaşmadığı-bir-sunucuda) de `AUTH_SECRET`'tan hesaplanır: değiştirdikten sonra o sunucularda listeleri yeniden kur.

## Eşleştirilmiş makineler

Eşleştirme kodu sekiz karakterdir, tek kullanımlıktır ve on dakika geçerlidir; makineye, wizmoni'nin yalnızca HMAC'ini sakladığı bir token kazandırır. Bir makine yalnızca kendi işlerini alıp yanıtlayabilir, `claude` dışında hiçbir şey çalıştırmaz, o komut satırını kendisi kurar ve düzgün biçimli bir soru olmayan isteği reddeder (bkz. [Claude asistanı](11-assistant.md)). Makine kartındaki **Kaldır** token'ı anında iptal eder. Bir makinedeki konuşma yalnızca o makinenin sahibi için devam eder.

## Oturumlar

Oturumlar HTTP-only bir çerezde 14 gün sürer. wizmoni'yi bir reverse proxy arkasında HTTPS üzerinden sun ve `WIZMONI_SECURE_COOKIES=true` yap. Tek oturum açmayla giriş de aynı türde bir oturum başlatır; bkz. [Güvenlik](31-security.md#tek-oturum-açma). Girişten sonra kişi, konsolun içinde bir yol olduğu sürece istediği sayfaya döner; bkz. [Durum sayfası ve mobil nöbet](33-status-page-oncall.md#giriş-yapıp-geri-dönmek).

## wizmoni nereye bağlanır

Yalnızca senin yapılandırdıklarına: NATS, Redis, ClickHouse ve PostgreSQL sunucularına, endpoint'lerine ve sertifikası için her TLS adresine, derin bir [güvenlik taramasında](31-security.md#ne-kadar-derin) kendi kaynaklarının genel adreslerindeki 46 bilinen porta, alan adlarının kayıtları için DNS sunucuna, sentetik kontrollerinin çağırdığı adreslere, kimlik bilgilerinin Google Cloud API'lerine (Cloud Run, Cloud Scheduler, Cloud Monitoring, Cloud Logging, Compute Engine, Kubernetes Engine, Memorystore, Cloud SQL, Cloud Storage, fatura dışa aktarımı için BigQuery, Secret Manager, müşteri sunucularının bir saatlik imaj girişleri için IAM Credentials, OAuth token uç noktası ya da metadata sunucusu; [bulut güvenliği](31-security.md#bulut-güvenliği) için ayrıca Cloud Resource Manager, IAM, Recommender, Security Command Center, Organization Policy ve API Keys), kimlik bilgilerinin AWS servislerine kullandığın bölgelerde (`<servis>.<bölge>.amazonaws.com`: STS, ECS, Lambda, EC2, Elastic Load Balancing, RDS, ElastiCache, EKS, S3, CloudWatch ve logları, Application Auto Scaling, EventBridge ve zamanlayıcısı, Secrets Manager, parametreler için Systems Manager, müşteri sunucularının imaj girişleri için ECR, WAF, Cost Explorer, CloudTrail, bulut güvenliği için IAM, GuardDuty ve Security Hub ya da kendi makinesinin metadata servisi), kimlik bilgilerinin Azure servislerine (login.microsoftonline.com, management.azure.com, api.loganalytics.azure.com, anahtar kasaların, depolama hesapların ve container depoların ya da kendi makinesinin metadata servisi; o bulutu seçtiysen Azure Government ya da Çin'deki Azure'un adresleri), Kubernetes API sunucularına, Docker engine'lerine, SFTP sunucularına, bir ortamın `.env` dosyasını yazdığı sunuculara (SSH ile), Vault sunucuna, Slack webhook'larına, Slack botları için Slack'e (slack.com, Socket Mode bağlantısıyla), WhatsApp botları için Meta Graph API'ye (graph.facebook.com) ya da Gateway API'sine (api.gateway.connexease.com), akışlarının istek adımlarının çağırdığı adreslere, Google Meet botları için Recall.ai'ye (`<bölge>.recall.ai` ve dökümler için verdiği indirme bağlantıları) ya da Attendee sunucuna, Recall.ai üzerinden sesli cevaplar için Google Cloud Text-to-Speech'e (texttospeech.googleapis.com), kendi webhook adreslerine, bu türde kanallar için PagerDuty'ye (events.pagerduty.com) ve Opsgenie'ye (api.opsgenie.com ya da api.eu.opsgenie.com), SMTP sunucuna ya da Brevo'ya (api.brevo.com), flow webhook'larına, teslimat bağlantılarının CI/CD sağlayıcılarına (api.github.com ya da GitHub Enterprise Server'ındaki GitHub, gitlab.com ya da kendi kurulumundaki GitLab, cloudbuild.googleapis.com'daki Cloud Build ve derleme günlükleri için logging.googleapis.com, ve Argo CD sunucun), API motoru kullanılıyorsa Anthropic'e, tek oturum açma sağlayıcına (Google Workspace için accounts.google.com, oauth2.googleapis.com ve www.googleapis.com), servis hesabı anahtarlarının tarihleri için IAM API'sine (iam.googleapis.com) ve eklediğin denetim dışa aktarımı hedeflerine (Cloud Storage, BigQuery, Amazon S3, Azure Blob Storage, webhook'lar, bir Splunk HTTP Event Collector ya da bir syslog sunucusu). Eşleştirilmiş makineler wizmoni'ye bağlanır, asla tersi değil; bir veri alım token'ıyla iz, deploy bildirimi ve k6 yük testi özeti gönderen servisler ve pipeline'lar, on-prem müşterilerinin sunucuları ve onlar için sürüm yayınlayan pipeline'lar da öyle. Müşteri [uzaktan erişimi](44-remote-access.md) açtıysa wizmoni'nin istekleri, sunucunun kendi açtığı bu bağlantı üzerinden gider. Kaos deneyleri, kaynağın zaten kullandığı bağlantıyla ölçekler. [SDK bölümünde](49-sdk.md#sürümler) SDK'nin yayınlanan sürümlerini kendi tarayıcın npm'in CDN'inden okur (data.jsdelivr.com ve cdn.jsdelivr.net, cevap vermezlerse unpkg.com); sunucu bunu hiç yapmaz. Telemetri yok.

## Denetim

Değişiklikler ve aksiyonlar — girişler, projeler, kaynaklar, cluster üyeleri, ilişkiler ve bir cluster'a taşınmaları, harita yerleşimi, kurallar, flow'lar, flow aksiyonları, yedek hedefleri, politikalar (açılıp kapanmaları da) ve çalışmalar, kanallar, kimlik bilgileri, ayarlar, kişiler, ölçekleme, trafik dağılımları, rollout'lar, sertifika yenilemeleri, SLO'lar, sentetik kontroller, log sayaçları, deploy notları ve CI'dan gelen deploy bildirimleri, veri alım token'ları ve iz ayarları, tahmin uyarı ayarları, yük testleri (içe aktarılan, uygulanan, silinen), kaos deneyleri ve çalıştırmaları (açılıp kapanma, yazılma, başlama, başlayamama, bitiş, geri alma, elle geri döndürme, karar), bildirilen bağımlılık davranışları, fatura dışa aktarımları ve senkronları, girilen fiyatlar, maliyet atamaları, bütçeler, maliyet ayarları, tasarruf taramaları ile kararları, güvenlik taramaları, kendi güvenlik kontrollerin ve içe aktarılan sonuçlar, üstlenilen ya da kapatılan saldırılar, engellenen adresler ve onları engelleyen yerler, bir bulut hesabındaki onarımlar ve geri alınmaları, kabul edilen ve yeniden açılan riskler, güvenlik ayarları, anahtar ve token yenilemeleri, proje rolleri ve kısıtlamaları, SDK bölümünün kayıtlı kurulumları, anahtarları, gerçek botlara gönderdiği çağrılar ve Claude'un orada tasarladıkları, tek oturum açma ayarları, onunla yapılan ve reddedilen girişler, onun engellediği parolalı girişler ve denetim dışa aktarımı hedefleri — kimin yaptığıyla birlikte denetim kaydına yazılır. İçerik okumaları da öyle: mesajları, anahtarları ya da SQL sonuçlarını gösteren Explorer soruları ve her log okuması, asistan biri adına log okuduğunda da.

Denetim kaydı yazıldığı anda bir bulutun depolama alanına, BigQuery'ye, bir SIEM'e ya da bir syslog sunucusuna da kopyalanabilir; böylece wizmoni'nin veritabanı dışında da bir kopyası olur. Bkz. [Denetim kaydı dışa aktarımı](31-security.md#denetim-kaydı-dışa-aktarımı).

<!-- foot -->
← Önceki: [Claude asistanı](11-assistant.md) · [Dokümantasyon](README.md) · Sonraki: [Kodun düzeni](13-architecture.md) →
<!-- /foot -->

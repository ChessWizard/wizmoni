<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/34-delivery.md)
<!-- /nav -->

# Teslimat: GitHub, pipeline'lar, pull request'ler ve deploy'lar

**İşletim → Teslimat**, bir değişikliği pull request'inden çalıştığı sunuculara kadar izler. GitHub'ı bağlar, her repoyu deploy ettiği sunuculara bağlar ve bütün yolu tek bir yerden yönetirsin.

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/delivery-tr-dark.gif"><img alt="Pipeline'lar, onay bekleyen bir deploy flow'u ve yan yana karşılaştırılan ortamlar" src="../assets/delivery-tr.gif"></picture>

Burada yapabileceklerin:

- her CI/CD çalıştırmasını görmek ve loglarını canlı izlemek;
- bir çalıştırmanın neden başarısız olduğunu Claude'a sormak ve düzeltmesini pull request'e çevirmek;
- GitHub Actions workflow'larını şablonlarla ya da Claude'la yazmak ve değiştirmek;
- deploy, test, migration ya da sürüm gibi herhangi bir workflow'u girdilerinden oluşturulan bir formla başlatmak ve canlı bir pipeline grafiğiyle izlemek;
- bir sunucuyu tek tıkla önceki deploy'una geri almak ya da bir deploy regresyona yol açınca bunu bir flow'a yaptırmak;
- onay bekleyen deploy'ları onaylamak;
- kapananlar ve birleştirilenler dahil pull request'leri Claude'un etki analiziyle inceleyip birleştirmek;
- birleştirme çakışmalarını adım adım çözmek ya da çözümü Claude'a önermek;
- her deploy'u regresyona karşı izlemek;
- birden çok depo ve sunucuya yayılan bir sürümü, sıralı ya da paralel, deploy'lar arasında testler, kontroller ve onaylarla tek bir [sürüm akışı](#sürüm-akışları) olarak yayına almak.

wizmoni kendisi hiçbir şeyi derlemez ya da deploy etmez. Zaten var olan GitHub Actions workflow'larını başlatır; secret'lar ve deploy yetkileri GitHub'da kalır.

## Parçalar nasıl birleşir

| Parça | Nedir |
|---|---|
| **Bağlantı** | GitHub'da doğrulanan ve şifreli saklanan bir GitHub token'ı |
| **Repo** | Token'ın görebildiği, projeye eklenmiş bir repo |
| **Bağ** | Bir repo ile bir sunucunun eşleşmesi. Sunucuyu hangi workflow'un, hangi branch'ten ve hangi GitHub environment ile deploy ettiğini söyler. Monorepo'larda hangi klasörlerin sunucuya ulaştığını da söyler. |
| **Çalıştırma** | Bir GitHub Actions workflow çalıştırması; GitHub'dan 20 saniye ile 2 dakika arasında bir okunur |
| **Deploy** | Bir bağın workflow'unun, bağın branch'inde başarılı biten ve pull request için başlamamış bir çalıştırması. wizmoni bunu sunucuya *GitHub Actions* kaynaklı bir deploy işareti olarak yazar. |
| **Regresyon kontrolü** | Bir deploy'dan ve ısınma süresinden sonra wizmoni sunucunun deploy sonrası metriklerini öncesiyle karşılaştırır ve şüpheli bir regresyonu bildirmeden önce yeniden ölçer |

Bir değişiklik şu yolu izler; Teslimat her adımı gösterir:

1. pull request
2. inceleme
3. birleştirme
4. deploy branch'inde workflow çalıştırması
5. deploy işareti
6. regresyon kontrolü

Deploy işareti, diğer kaynaklardan gelen işaretler gibi sunucunun grafiklerinde de görünür.

## GitHub'ı bağlamak

**Teslimat → Repolar → Sağlayıcı bağlayın**'ı aç ve **GitHub**'ı seçili bırak; bunu yalnızca yöneticiler yapabilir. GitLab CI, Cloud Build ve Argo CD de aynı pencereden bağlanır; [CI/CD sağlayıcıları](36-ci-cd-providers.md) bölümü anlatıyor. Bağlantıya tanıyacağın bir ad ver (örneğin token'ın sahibi olan organizasyon ya da ekip) ve token'ı yapıştır.

GitHub Enterprise Server için **GitHub Enterprise Server**'ı aç ve sunucunun API adresini yaz; genellikle `https://HOST/api/v3` olur.

### Token

Daha güvenli seçenek fine-grained token'dır. Oluştururken yalnızca deploy ettiğin repoları seç ve şu repo izinlerini ver:

| İzin | Erişim | Ne için |
|---|---|---|
| Actions | Okuma ve yazma | Çalıştırmaları ve işleri okumak; workflow başlatmak, yeniden çalıştırmak, iptal etmek |
| Deployments | Okuma ve yazma | Bir GitHub environment kuralıyla bekleyen deploy'ları onaylamak ya da reddetmek |
| Contents | Okuma; wizmoni'den birleştirecek, workflow kaydedecek ya da conflict çözeceksen okuma ve yazma | Branch'leri, dosyaları ve değişiklikleri okumak; pull request birleştirmek; workflow dosyalarını ve merge commit'lerini commit etmek |
| Workflows | wizmoni'den workflow kaydedeceksen okuma ve yazma | `.github/workflows` altındaki dosyaları commit etmek; GitHub bu izin olmadan bu commit'leri reddeder |
| Pull requests | Okuma ve yazma | Pull request'leri ve incelemelerini listelemek; incelemek ve yorum yapmak |
| Checks | Okuma | Pull request'in son commit'indeki kontrol çalıştırmaları |
| Commit statuses | Okuma | Diğer CI sistemlerinin pull request'e bildirdiği durumlar |
| Environments | Bir GitHub environment'ına değer göndereceksen okuma ve yazma | GitHub environment'ının secret'ları ve değişkenleri ([Ortamlar ve gizli değerler](41-environments-secrets.md)) |
| Secrets, Variables | Reponun tamamına değer göndereceksen okuma ve yazma | Reponun secret'ları ve değişkenleri |
| Administration | wizmoni GitHub environment'ı oluşturacak ya da koruma kurallarını değiştirecekse okuma ve yazma | Environment oluşturmak ve kurallarını kaydetmek |
| Dependabot alerts, Code scanning alerts, Secret scanning alerts | [Güvenlik taraması](31-security.md#neler-kontrol-edilir) okuyacaksa okuma | Reponun açık güvenlik uyarıları |
| Metadata | Okuma | GitHub kendisi ekler |

Classic token da `repo` kapsamıyla, workflow dosyası kaydetmek için ayrıca `workflow` kapsamıyla çalışır; ama hesabın bütün repolarına erişir.

Bir organizasyonun repoları için token:

- **Fine-grained:** token'ın **Resource owner** alanında organizasyonu seç. Organizasyon fine-grained token'lar için onay istiyorsa token ancak bir sahibi onayladıktan sonra çalışır.
- **SAML tek oturum açma (SSO) kullanan classic token:** token'ı **Configure SSO** altında organizasyon için yetkilendir. O zamana kadar GitHub organizasyonun repoları için 403 ya da 404 döner.

Onaylar, incelemeler ve yorumlar token'ın hesabı adına yapılır:

- **Onaylar:** hesabın, onay verdiği environment'ta onaylayıcı olarak tanımlı olması gerekir.
- **Yorumlar ve incelemeler:** her birinin sonunda *Sent from wizmoni by <adın>* satırı olur; GitHub'da okuyan kişi kimin gönderdiğini görür.

Token'a ne olur:

- **Kaydederken:** wizmoni token'ı önce GitHub'da doğrular. `AUTH_SECRET` ile şifreleyerek saklar ve bir daha göstermez.
- **Test et:** token'ı yeniden doğrular ve GitHub'ın hangi hesap olarak yanıt verdiğini söyler. Bağlantı satırı hesabı, kapsamları ve son kullanma tarihini gösterir; token'ın süresi 14 günden az kaldıysa uyarır.
- **Token'ı değiştir:** token'ı yenisiyle değiştirir; repolar ve bağlar olduğu gibi kalır.
- **Kaldır:** bağlantıyı, onunla eklenen repoları, bağlarını ve çalıştırma geçmişlerini birlikte kaldırır. Kaydedilmiş deploy'lar sunucuların grafiklerinde kalır; GitHub'da hiçbir şey değişmez.

### Repolar ve bağlar

**Repo ekle**, token'ın görebildiği repoları en son push edilenden başlayarak listeler. Listeyi daraltmak için yazabilirsin.

Repoyu ekledikten sonra, deploy ettiği her sunucu için bir kez **Sunucu bağla**'yı kullan:

| Alan | Anlamı |
|---|---|
| **Sunucu / servis** | Reponun deploy ettiği, bu projedeki sunucu ya da servis. Bir repo birçok sunucuyu deploy edebilir. |
| **Workflow** | Sunucuyu deploy eden workflow, örneğin `deploy.yml`. Aşağıdaki branch'te başarılı biten çalıştırmaları sunucunun deploy'u olur ve **Deploy** onu başlatır. Boş bırakırsan çalıştırmalar yalnızca izlenir, deploy olarak yazılmaz. |
| **Branch** | Sunucuyu deploy eden branch. Diğer branch'lerdeki çalıştırmalar görünür ama bu sunucunun deploy'u sayılmaz. Boşsa reponun varsayılan branch'idir; tag deseni girildiyse hiçbir branch değildir. |
| **Tag deseni** | `on: push: tags: ['v*']` gibi tag gönderilince başlayan bir workflow için: uyan bir tag'de başarıyla biten çalıştırma sunucunun deploy'udur ve **Deploy** uyan tag'leri sunar. `*` herhangi bir metne, `?` tek bir karaktere uyar. Hem branch hem desen verilirse ikisindeki çalıştırmalar da sayılır. |
| **GitHub environment** | Deploy işinin kullandığı environment, örneğin `production`. Hangi onayların bu sunucuya ait olduğunu bununla anlarsın. |
| **Kod yolları** | Monorepo'lar için: değişiklikleri bu sunucuya ulaşan klasörler, her satıra bir tane. Pull request sayfaları bir değişikliğin hangi sunuculara dokunduğunu bunlarla söyler. |
| **Workflow girdileri** | **Deploy**'un workflow girdileri için başlangıç değerleri. Her satıra bir `anahtar=değer` yaz. |

Kod yolu kuralları:

- `**` istediği kadar klasörle eşleşir.
- `*` tek bir klasörün içinde eşleşir.
- `!` ile başlayan satır dosyaları dışarıda bırakır.
- `services/api` gibi düz bir klasör adı altındaki her şeyi kapsar.
- Boş bırakmak bütün repo demektir.

Örneğin `services/api/**` ve `!services/api/**/*_test.go` birlikte "testleri hariç API servisi" anlamına gelir.

### Bir bağ sana ne kazandırır

Hiç bağı olmayan bir repo yalnızca izlenir: çalıştırmaları ve pull request'leri listelenir. Onu bir sunucuya bağlamak şunları ekler:

- **Sunucunun zaman çizelgesinde deploy'lar:** bağlı workflow'un bağlı branch ya da tag'deki her başarılı çalıştırması sunucunun bir deploy'u olur. Commit'i, yazarı ve pull request'iyle birlikte sunucunun zaman çizelgesinde ve grafiklerinde işaret olarak görünür.
- **wizmoni'den deploy:** **Deploy** workflow'u seçtiğin branch ya da tag'le başlatır; korumalı environment'ların onayları da buradan verilebilir.
- **Regresyon izleme:** her deploy'dan sonra wizmoni sunucunun gecikmesini, hata oranını, CPU'sunu, belleğini ve yeniden başlamalarını deploy'dan sonraki 30 dakikada, önceki 30 dakikayla karşılaştırır ve bir regresyon varsa işaretler.
- **Sunucularını söyleyen pull request'ler:** bir pull request, birleştirilince hangi sunuculara deploy edileceğini gösterir; kod yolları da bunu her sunucuya ulaşan dosyalara indirger.
- **Sunucuları bilen Claude:** bir pull request'in etki analizi, değişikliğin ulaştığı bağlı sunucuların canlı yükünü ve en yoğun endpoint'lerini okur.

## Pipeline'lar

**Pipeline'lar** sekmesi projenin CI/CD görünümüdür:

- **Kutucuklar:** son 7 günün çalıştırma sayısı, ortanca süreyle birlikte başarı oranı, deploy'lar ve başarısız deploy çalıştırmaları, onay bekleyen çalıştırmalar.
- **Onay bekleyenler:** zorunlu inceleyicisi olan bir GitHub environment kuralıyla bekletilen çalıştırmalar. **İncele** çalıştırmayı açar. **Onayla** ya da **Reddet** kararı, istersen bir yorumla birlikte, token'ın hesabının onay verebildiği her environment için gönderir.
- **Sunucular ve pipeline'ları:** her bağ, son deploy'u ve son çalıştırmasıyla. **Deploy**, bağın workflow'unu `workflow_dispatch` ile başlatır. Başlamadan önce branch'i seçer, girdileri doldurur ve onaylarsın. **Geri al**, şu ankinden önce çalışan sürümü yeniden deploy eder; bkz. [Geri almak](#geri-almak).
- **Pipeline başlat:** aynı panelde, yalnızca bir bağın deploy workflow'unu değil, bağlı bir reponun herhangi bir workflow'unu başlatır: testler, migration'lar, sürümler ya da `workflow_dispatch` tanımlayan başka her şey. Bkz. [wizmoni'den workflow başlatmak](#wizmoniden-workflow-başlatmak).
- **Regresyon izleme:** bkz. [Regresyon izleme](#regresyon-izleme).
- **Workflow çalıştırmaları:** **Tümü**, **Devam eden**, **Deploy'lar** ya da **Başarısız** ile, ayrıca repoya ve sunucuya göre süzebilirsin. Bir çalıştırmaya tıklarsan işlerini ve adımlarını görürsün. Orada **Çalıştırmayı iptal et** onu durdurur, **Başarısız işleri yeniden çalıştır** yalnızca başarısız işleri, **Yeniden çalıştır** ise bütün işleri yeniden çalıştırır.

### Canlı loglar

Bir çalıştırmanın sayfası işlerini ve adımlarını, her birinin o ana kadar sürdüğü zamanla gösterir; çalıştırma sürerken 4 saniyede bir yenilenir. **Logu gösterin** bir işin logunu sayfada açar; başarısız ve süren işler loglarını kendiliğinden açar.

Birden fazla işi olan bir çalıştırma ayrıca işlerinin canlı grafiği olan **Pipeline akışı**nı gösterir:

- **Sıra:** her sütun birlikte çalışabilen işleri tutar. wizmoni her işin `needs:` alanını çalıştırmanın commit'indeki workflow dosyasından okur; böylece bir iş beklediği işlerin sağında durur ve okla onlara bağlanır. Matrix işleri (`test (node 20)`) ve yeniden kullanılabilir workflow işleri (`deploy / migrate`) onları tanımlayan işin yerine konur. `needs:` kullanmayan bir çalıştırma işlerini başlama sırasıyla gösterir.
- **Durum:** bir kutunun rengi ve simgesi işin durumunu gösterir; süren iş nabız gibi atar ve ona giden oklar akar. Kutunun altındaki çubuk adımlarının ne kadarının bittiğini gösterir.
- Bir işin **üzerine gelince** ya da klavyeyle odaklanınca canlı adımları, süreleri, runner'ı ve beklediği işlerle bir kart açılır. Ona bağlı olmayan işler soluklaşır.
- Bir işe **tıklayınca** adımları ve canlı logu aşağıdaki listede açılır ve sayfa oraya kayar.

- **Adımlar:** log, işin adımlarına bölünür. Başarısız adımlar ve hata içeren adımlar açık, diğerleri kapalı gelir.
- **Canlı:** iş sürerken log 5 saniyede bir yeniden yüklenir. **Sona kaydır** açıkken görünüm en yeni satırda kalır.
- **Bir şey bulmak:** **Logda arayın** satırları süzer, **Yalnızca hata ve uyarılar** sorun olarak işaretlenen satırları bırakır, **GitHub'da açın** aynı logu orada açar.
- **Henüz yok ya da silinmiş:** GitHub bir işin logunu iş başladıktan biraz sonra yayımlar, reponun log saklama süresi bitince de siler. Sayfa hangisi olduğunu söyler.

Çok büyük loglar kırpılır. wizmoni bir işin logunun son 4 MB'ını okur. 4.000 satırdan uzun bir adımın ilk 1.000 ve son 3.000 satırı ile aradaki en fazla 200 hata ve uyarı kalır; kaç satırın dışarıda kaldığı yazılır. GitHub logu kısa ömürlü bir indirme adresiyle verir; wizmoni o adresi token'ını oraya göndermeden açar.

### Bir çalıştırmanın neden başarısız olduğunu Claude'a sormak

Başarısız olan, iptal edilen ya da başarısız bir işi olan çalıştırmada **Neden başarısız olduğunu Claude'a sorun** düğmesi çıkar. Claude şunları okur:

- çalıştırmanın kendisi: repo, workflow, numara, deneme, olay, branch, commit, başlatan ve sonuç;
- en fazla üç başarısız işin logu: başarısız adımın son satırları ve öncesindeki hatalar ve uyarılar;
- workflow dosyasının çalıştırmanın commit'indeki hali;
- aynı workflow'un son başarılı çalıştırmasından bu yana değişen dosyalar.

Cevapta şunlar olur:

- neden;
- bir kategori: kod, test, derleme, bağımlılık, yapılandırma, secret, yetki, altyapı, workflow, kararsız (flaky) ya da bilinmiyor;
- Claude'un ne kadar emin olduğu;
- bunu gösteren log satırları;
- sırasıyla düzeltmeler;
- yeniden çalıştırmanın geçme ihtimali.

Sorun workflow dosyasının kendisindeyse Claude düzeltilmiş dosyayı da yazar. **Düzeltmeyi inceleyip pull request açın**, onu [workflow editöründe](#workflowlar) mevcut dosyanın yanında açar; değişikliği orada kontrol edip pull request olarak gönderirsin.

**Claude ile konuşun**, Asistan sayfasında çalıştırmayı, loglarını ve son teşhisi zaten taşıyan bir konuşma açar; ardından soru sorabilirsin. Bu malzeme konuşma başladığında alınır; daha yeni bir çalıştırma için yeni bir konuşma başlat.

Model ve eforu düğmenin yanından ya da bütün proje için [Bu projede Claude](11-assistant.md#bu-projede-claude) altındaki **Pipeline hataları** satırından seçersin. Her teşhis saklanır: çalıştırmanın sayfası öncekileri listeler, **İçgörüler → Analizler** de onları *Pipeline çalıştırma teşhisi* olarak gösterir. Teşhis ve konuşma için çalıştırma (operate) yetkisi gerekir; izleyiciler yapılmış teşhisleri görür.

### Çalıştırmalar ne kadar taze

wizmoni her repoyu kendi aralığıyla GitHub'a sorar:

- bir çalıştırma sürerken 20 saniyede bir;
- diğer zamanlarda 2 dakikada bir;
- GitHub hata döndürürken 5 dakikada bir.

ETag kullanır; değişmeyen bir cevap GitHub'ın istek sınırından düşmez. Bir bağı kaydettiğinde wizmoni reponun son 30 çalıştırmasını yeniden okur ve bunların son 7 gündeki eşleşen başarılı olanlarını deploy olarak yazar; böylece sunucunun grafikleri son deploy'larını hemen gösterir.

### Bildirimler

Teslimat dört bildirim gönderir. Hangisinin hangi kanala gideceğini **Bildirimler** altında seçersin:

- *Onay bekleyen deploy* (uyarı)
- *Deploy pipeline'ı başarısız* (uyarı)
- *Deploy tamamlandı* (bilgi)
- *Deploy regresyonu* (uyarı)

### wizmoni'den workflow başlatmak

**Pipeline başlat** bağlı bir reponun herhangi bir workflow'unu, **Deploy** ise bir bağın kendi workflow'unu başlatır. İki durumda da workflow'da `workflow_dispatch` tanımlı olmalı. Girdiler isteğe bağlıdır:

```yaml
on:
  push:
    branches: [main]
  workflow_dispatch:
    inputs:
      image_tag:
        description: Deploy edilecek imaj
        required: false
jobs:
  deploy:
    runs-on: ubuntu-latest
    environment: production
    steps:
      - uses: actions/checkout@v4
      - run: ./deploy.sh "${{ inputs.image_tag }}"
```

`environment: production` satırı sayesinde, bu environment için zorunlu inceleyici tanımlıysa GitHub onay bekler. Çalıştırma o zaman **Onay bekleyenler** altında görünür.

Pencere şu sırayla çalışır:

1. **Repo ve workflow:** bir repo, ardından onun workflow dosyalarından birini seçersin. GitHub'da devre dışı bırakılmış bir workflow işaretlenir ve başlatılamaz.
2. **Ref:** bir branch ya da tag deseni olan bir bağ için desene uyan bir tag. Girdiler branch'ten branch'e değişebildiği için wizmoni workflow dosyasını o ref üzerinden okur. Oradaki dosyada `workflow_dispatch` yoksa pencere bunu söyler ve başlatmaz.
3. **Girdiler:** o dosyanın `inputs:` bölümünden oluşturulan bir form. `choice` girdisi seçeneklerinin listesi, `boolean` bir doğru/yanlış anahtarı, `environment` girdisi reponun environment'larının listesi, `number` ise sayı alanıdır. Zorunlu girdiler işaretlenir ve doldurulmadan başlatılamaz; diğerleri workflow'un varsayılanını gösterir ve değiştirmezsen hiçbir şey göndermez. Dosya YAML olarak okunamazsa pencere `anahtar=değer` satırlarına döner ve onları GitHub denetler.
4. **Onay:** workflow'u ve ref'i adıyla söyleyen onay kutusunu işaretler, **Başlat**'a basarsın.

wizmoni girdileri GitHub'ı çağırmadan önce sunucuda yeniden denetler. GitHub hangi çalıştırmayı başlattığını söylerse çalıştırma canlı logu ve pipeline grafiğiyle hemen açılır. Söylemezse wizmoni yeni çalıştırmayı workflow'un son çalıştırmaları arasında arar; görünene kadar **Devam eden** süzgeci onu birkaç saniye içinde gösterir.

Workflow başlatmak geliştirici rolü ister ve her başlatma girdileriyle birlikte denetim kaydına girer.

### Geri almak

**Sunucular ve pipeline'ları** panelinde bir bağdaki **Geri al**, şu ankinden önce çalışan sürümü yeniden deploy eder. wizmoni bağın deploy'larına en yeniden başlayarak bakar, şu an çalışanı alır ve ondan önceki, farklı bir commit'e ait en son başarılı deploy'u bulur. Pencere ikisini çalıştırma numaraları, commit'leri, yazarları ve zamanlarıyla gösterir; **Geri al** o önceki deploy çalıştırmasını GitHub'da yeniden çalıştırır: o zamanki commit, girdiler ve workflow dosyasıyla. Onayları ve koruma kuralları yeniden uygulanır. Yalnızca pencerenin gösterdiği ikiliyi geri alır: pencere açıkken başka bir deploy gelirse hiçbir şey çalışmaz ve pencere yeniden onaylaman için yeni ikiliyi gösterir.

- GitHub bir çalıştırmayı yalnızca başladıktan sonraki 30 gün içinde yeniden çalıştırır. Daha eski bir deploy için pencere bunu söyler; o zaman o sürümün tag'i ya da branch'i üzerinde **Deploy** ile workflow'u başlat.
- Önceki çalıştırma hâlâ sürüyorsa bitmesini bekle.
- Geri alma geliştirici rolü ister ve denetim kaydına girer.
- Regresyon izleme bir regresyonu doğruladığında bir flow kendiliğinden geri alabilir; bkz. [Flow'lar](08-flows.md#regresyona-yol-açan-deployu-geri-almak).

### Tag'le deploy edilen sürümler

Birçok production workflow'u bir branch ilerleyince değil, bir sürüm tag'i gönderilince başlar:

```yaml
on:
  push:
    tags: ['v*']
  workflow_dispatch:
```

GitHub böyle bir çalıştırmayı bir branch'in değil, tag'in adıyla (`v1.4.0`) kaydeder. Bu yüzden yalnızca branch'i olan bir bağ onu asla deploy saymaz. Bağa **Tag deseni** olarak `v*` yaz ve **Branch**'i boş bırak:

- uyan bir tag'de başarıyla biten her çalıştırma sunucunun deploy'u olur; grafiklerde işareti düşer ve [regresyon kontrolü](#regresyon-izleme) yapılır;
- **Deploy**, uyan tag'leri en yeni sürüm en üstte olacak şekilde branch'lerin üstünde listeler ve workflow'u seçtiğin tag'de başlatır; böylece `github.ref_name` push sonrasındaki gibi tam olarak tag olur;
- ne bağın branch'i ne de uyan bir tag olan bir branch seçersen çalıştırma yine başlar, ama wizmoni bunun sunucunun deploy'u olmayacağını söyler;
- birleştirilen bir pull request yalnızca tag'le deploy edilen bir sunucuyu deploy etmez: **Nereye iniyor** bölümündeki satırı bunu söyler, deploy bir sonraki tag'le gelir.

**Deploy** workflow'u var olan bir tag'de başlatır, tag oluşturmaz. Önce tag'i gönder (`git tag v1.4.1 && git push origin v1.4.1`); bu workflow'u zaten kendiliğinden başlatır. **Deploy**'u bir tag'i yeniden çalıştırmak için kullan.

## Workflow'lar

Bir repo kartındaki ya da **Sunucular ve pipeline'ları** panelindeki **Workflow'lar** düğmesi workflow editörünü açar. Orada yeni bir GitHub Actions workflow'u yazar ya da var olanı değiştirir, sonra GitHub'a gönderirsin.

1. **Başlangıç:** repoyu, sonra `.github/workflows` altındaki bir dosyayı ya da yeni bir dosyayı seç. Yeni bir dosya, deploy edeceği sunucuya göre hazırlanmış bir şablondan başlayabilir:
   - `gcloud` ve Workload Identity Federation ile bir Cloud Run servisi, worker pool'u ya da job'ı;
   - GitHub'ın saklanan bir anahtar olmadan üstlendiği bir AWS rolüyle bir ECS servisi ya da görev tanımı ya da bir Lambda işlevi;
   - saklanan bir gizli değer olmadan, federe girişle Azure Container Apps, bir Container Apps işi ya da App Service;
   - aynı girişlerle GKE, EKS ya da AKS, ya da kubeconfig ile erişilen herhangi bir Kubernetes kümesi;
   - SSH ile bir sunucuda Docker Compose ya da düz bir komut;
   - GitHub Container Registry'ye gönderilen bir konteyner imajı;
   - boş bir workflow.

   Her şablon verdiğin branch'e push'ta çalışır ve `workflow_dispatch` içerir; böylece **Deploy** onu başlatabilir.
2. **Düzenleme:** editör satırları numaralar, iki boşlukla girinti yapar ve Enter'a basınca girintiyi korur. **Değişiklikler**, düzenlemeni dosyanın açtığın andaki haliyle karşılaştırır. Dosya sen yazarken kontrol edilir:
   - **Kaydetmeyi durduran hatalar:** girintide sekme, en üst düzeyde `on:` ya da `jobs:` olmaması, `id-token: write` olmadan, saklanan bir anahtar kullanmayan Google Cloud, AWS ya da Azure girişi ve conflict işaretleri.
   - **Uyarılar:** `runs-on` olmaması, `workflow_dispatch` olmaması, yayımlanmış bir sürüme sabitlenmemiş action'lar ve `echo` ile yazdırılan secret'lar.
3. **Oluşturulması gereken secret ve değişkenler:** şablon ya da Claude'un taslağı dosyanın ihtiyaç duyduğu secret ve değişkenleri, onları oluşturacağın repo ayar sayfalarının bağlantılarıyla listeler. wizmoni bunların değerlerini asla görmez ve saklamaz.
4. **Claude yazsın:** workflow'un ne yapacağını anlat. Claude reponun en üst düzeydeki dosyalarını, mevcut workflow'larını ve seçilen sunucuyu okur; ihtiyaç duyduğu secret'lar ve kurulum adımlarıyla birlikte eksiksiz bir dosya yazar. Bir dosya açıkken bunun yerine bir değişiklik anlat: Claude dosyayı düzenler, önceki metin bir tık uzakta kalır. Model ve eforu düğmenin yanından ya da [Bu projede Claude](11-assistant.md#bu-projede-claude) altındaki **Workflow yazma** satırından seçersin.
5. **GitHub'a gönder:**
   - **Pull request**, varsayılan: hedef branch'ten `wizmoni/<ad>-<kimlik>` adlı yeni bir branch açılır, dosya oraya commit edilir ve inceleme için bir pull request açılır.
   - **Doğrudan commit:** dosya doğrudan branch'e commit edilir. Sen açtıktan sonra dosya varsayılan branch'te değiştiyse kayıt, o değişikliğin üzerine yazmak yerine durur.
   - **Bir sunucuya bağlayın:** bir sunucu seçiliyse kayıt, repoyu bu workflow'la o sunucuya da bağlar; böylece çalıştırmaları sunucunun deploy'ları sayılır.

Workflow göndermek için yapılandırma (configure) yetkisi gerekir; token'da da **Workflows** izni olmalıdır (classic token'da `workflow` kapsamı). Bu izin yoksa GitHub commit'i reddeder ve sayfa bunu söyler. Branch koruması her zamanki gibi geçerlidir: korumalı bir branch değişikliği yalnızca pull request ile alır.

## Pull request'ler

**Pull request'ler** sekmesi bağlı repoların pull request'lerini GitHub'dan canlı okuyarak listeler. **Açık** açık olanları gösterir. **Birleşen**, **Kapanan** ve **Tümü** geçmişe doğru her seferinde repo başına 30 tane gider; **Daha eski** ve **Daha yeni** sayfaları çevirir. Her satırda şunlar var:

- başlık ve yazar;
- branch'ler;
- hedef branch'ten deploy eden sunucular;
- Claude'un son analizinin riski (analiz eski bir commit için yapıldıysa `*` ile işaretlenir);
- son güncelleme zamanı, eskiler için birleştirilme ya da kapanma zamanı.

Üzerinde çalışmak için bir pull request'i aç. Birleştirilmiş ya da kapalı bir pull request salt okunur açılır.

### Pull request sayfası

| Bölüm | Ne görür, ne yaparsın |
|---|---|
| **Birleştirmeye hazırlık** | Son commit'teki kontroller (Actions çalıştırmaları ve commit durumları), her inceleyicinin son incelemesi ve inceleme istenen kişiler. Birleştirmeyi neyin engellediğini de listeler: taslak olması, birleştirme çakışması, başarısız kontroller, süren kontroller, istenen değişiklikler, branch koruması ya da hedef branch'in gerisinde kalmak. |
| **Nereye iniyor** | Her bağlı sunucu, değişen bir dosyanın kod yolları üzerinden ona ulaşıp ulaşmadığı ve birleştirmenin onu deploy edip etmediği |
| **Etki analizi** | Claude'un, değişikliğin çalışan sisteme ne yaptığına dair analizi (aşağıya bak) |
| **İncelemeniz** | Satır yorumların, sayfanın altındaki bir çubukta sayılan bekleyen bir incelemede durur. Oradaki **İncelemeyi bitir** ya da sekmelerin yanındaki **İncele**, onu yorum, onay ya da değişiklik isteği olarak gönderir (*İnceleme ve yorum* bölümüne bak). |
| **Birleştir** | Birleştirme yöntemi, bir onay kutusu ve birleştirmenin kendisi |
| **Birleşme sonrası** | Birleştirme commit'inin başlattığı çalıştırmalar, yaptıkları deploy'lar ve her deploy'un regresyon kontrolü. Değişikliğin ulaştığı sunucular için **Deploy** düğmeleri de burada. |
| **Konuşma** | Açıklama, incelemeler ve yorumlar, bir de yeni yorum kutusu |
| **Değişen dosyalar** | Her dosyanın diff'i, bir dosya ağacı, her dosyanın ulaştığı sunucuların etiketleri ve inceleme konuşmaları olan bir sekme. Bir satıra yorum yazmak için satır numarasına ya da satırın yanındaki **+**'ya tıkla. |
| **Kod incelemesi** | Claude'un değişikliği doğruluk açısından incelediği sekme (*Claude'un kod incelemesi* bölümüne bak) |

İzleyiciler her şeyi görebilir. Geliştiriciler ve üstü yorum yapabilir, inceleyebilir, analiz edebilir ve birleştirebilir. Her yorum, inceleme ve birleştirme denetim kaydına yazılır.

### Claude'un etki analizi

**Claude ile analiz et**, Claude'a şunları gönderir:

- **Pull request:** başlığı, açıklaması, branch'leri ve büyüklüğü.
- **Diff'ler:** sunuculara ulaşan dosyalar önce gelir. Her dosyadan en fazla 60.000 karakter, hepsinden toplam yaklaşık 400.000 karakter gönderilir; daha küçük pencereli bir modele wizmoni daha azını gönderir. Dışarıda kalan dosyalar adıyla listelenir; böylece Claude neyi görmediğini bilir.
- **Bağlı sunucular:** branch'leri, workflow'ları, environment'ları ve kod yolları; değişikliğin hangilerine ulaştığı ve hangilerinin birleşince deploy edildiği.
- **İzlenen uç noktalar:** [İzler](28-traces.md)'den son 30 dakikanın en yoğun 60 işlemi; dakikadaki çağrı sayısı, p95 ve hata oranıyla.
- **Anlık yük:** değişikliğin ulaştığı sunucuların izlenen metriklerinin son bir saatlik ortalamaları.
- **Canlı bağlam:** diğer analizlerdeki gibi projenin canlı bağlamı.

Analiz kod stilini değil, çalışan sisteme etkisini değerlendirir. Cevabı şu bölümlerden oluşur:

| Bölüm | Ne söyler |
|---|---|
| **Özet ve risk** | Değişikliğin çalışma anında ne yaptığı ve nereye indiği; genel risk ve bu riske karar verdiren kanıt |
| **Sunucular** | Değişikliğin ulaştığı her sunucuya etkisi. Yalnızca bu projenin sunucuları tutulur. |
| **Uç noktalar** | Yeni, değişen, kaldırılan, farklı davranan ya da daha pahalıya mal olan route'lar, RPC metotları, kuyruk konuları veya job'lar |
| **Olası yavaşlamalar** | Dosyası ve kanıtıyla somut riskler: döngü içinde sorgu, indeksi olmayan bir filtre, büyüyen yük, sık kullanılan bir yolda yeni senkron çağrı, kaybolan önbellek gibi |
| **Kırılan ya da değişen davranış** | Çağıranların fark edeceği sözleşme değişiklikleri ve hangi çağıranlar olduğu |
| **Deploy adımları** | Yeni ortam değişkenleri, migration'lar ve sıraları, geri alma kaygıları |
| **Birleştirmeden önce kontrol edin** | Değişikliğin güvenli olduğunu gösterecek testler ya da ölçümler |
| **Deploy sonrası izleyin** | İlk saatte bakılacak sinyaller ve normalin neye benzediği |
| **İnceleme taslağı** | Önerilen karar, inceleme metni ve en fazla 10 satır içi yorum. Diff dışındaki satırlara yazılan yorumlar çıkarılır. |

Analiz, **Ayarlar → Asistan**'da seçili motorla çalışır: API anahtarı, ajan üzerinden kendi makinen ya da Claude Code. Her analiz **İçgörüler → Analizler** altında *Pull request etkisi* olarak saklanır. Yeni commit'ler gelince sayfa, analizin eski bir commit için yapıldığını belirtir; onları da kapsaması için **Yeniden analiz et**'e bas.

**İncelememde kullan**, taslağı bekleyen incelemene koyar ve inceleme penceresini açar:

- önerilen karar inceleme türü olur;
- metin özet olur;
- satır içi yorumlar bekleyen satır yorumları olur ve önceki bir taslağın yorumlarının yerini alır.

Penceredeki düğmeye basana kadar hiçbir şey gönderilmez; önce istediğini değiştir. İncelemenin son satırında *drafted with Claude* yazar.

### İnceleme ve yorum

Pull request sayfasında üç sekme var: **Genel bakış** (birleştirmeye hazırlık, nereye indiği, etki analizi, birleştirme ve konuşma), **Değişen dosyalar** ve **Kod incelemesi**. Adres açık sekmeyi tutar; kopyaladığın bağlantı aynı görünümü açar.

**Satırlara yorum.** **Değişen dosyalar**'da:

- Bir satır numarasına ya da satırın yanında beliren **+**'ya tıkla; yorum kutusu hemen o satırın altında açılır. Eklenen ve değişmeyen satırlarda yorum yeni sürüme, silinen bir satırda eski sürüme yazılır.
- Birkaç satıra birden yorum için ilk satıra tıkla, sonra son satıra Shift ile tıkla. İkisi de aynı hunk'ta olmalı.
- **Yaz** ve **Önizleme**, metinle Markdown görünümü arasında geçiş yapar. Ctrl+Enter (Mac'te ⌘+Enter) yorumu incelemene ekler; Esc boş kutuyu kapatır.
- **Tek yorum ekle**, yorumu hemen GitHub'a gönderir. **İncelemeye başla**, ardından **İncelemeye ekle** ise onu incelemenin bekleyen bir yorumu olarak tutar. Bekleyen yorum satırının altında durur; incelemeyi gönderene kadar düzenleyebilir ya da silebilirsin.

**İncelemeyi göndermek.**

- Bekleyen yorumlar ve özet, sen gönderene kadar bu tarayıcıda saklanır. Sayfa yenilense de kaybolmazlar; ama sen göndermeden GitHub'a hiçbir şey gitmez ve başka kimse onları görmez.
- Bekleyen bir inceleme varken sayfanın altındaki çubuk yorumlarını sayar. Oradaki **İncelemeyi bitir** ya da sekmelerin yanındaki **İncele** diyaloğu açar. Orada **Yorum**, **Onayla** ya da **Değişiklik iste**'yi seçer, özeti yazar, satır yorumlarını gözden geçirir (birine tıklayınca diff'te gösterilir, istersen silersin) ve gönderirsin. **Değişiklik iste** için özet gerekir; satır yorumu olmayan bir yorum için de. **İncelemeyi sil**, bekleyen incelemeyi bu tarayıcıdan siler.
- GitHub satır yorumlarını yalnızca güncel diff'teki satırlarda kabul eder. İncelemeye başladıktan sonra yeni commit'ler geldiyse diyalog bunu söyler; satırı diff'ten çıkmış yorumlar gönderilirken çıkarılır ve sonuç kaç tane olduğunu belirtir.
- GitHub bir hesabın kendi pull request'ini onaylamasına izin vermez; reddederse GitHub'ın gerekçesi gösterilir.
- wizmoni'den gönderilen her yorum ve inceleme seni adınla anan bir satırla biter. Claude'un metnini kullanan bir incelemede ayrıca *drafted with Claude* yazar.

**Konuşmalar.** Pull request'te zaten olan inceleme yorumları satırlarının altında konuşma olarak görünür. **Yanıtla** konuşmaya cevap yazar. GitHub bağlı hesaba izin veriyorsa **Konuşmayı çözüldü yap** ve **Konuşmayı yeniden aç** görünür. Çözülmüş konuşmalar katlanır. Artık diff'te olmayan satırlara yazılmış eskimiş konuşmalar dosyalarının en üstünde listelenir.

**Yolunu bulmak.**

- Soldaki dosya ağacı her dosyanın durumunu, açık yorumlarını ve onu görüp görmediğini gösterir; bir dosyaya tıklayınca oraya gidersin. Telefonda ağacı **Dosyalar** düğmesi açar.
- **Tümü**, **Görülmemiş** ve **Yorumlu** dosyaları süzer; yanlarındaki kutu yola göre süzer.
- **Görüldü** dosyayı katlar ve diff'ini bu tarayıcıda hatırlar. Dosya sonradan değişirse yeniden açılır ve *Görüldükten sonra değişti* diye işaretlenir.
- Kilit dosyaları, küçültülmüş ya da derlenmiş dosyalar ve snapshot'lar gibi üretilmiş dosyalar katlı başlar; 400'den fazla satırı değişen diff'ler de öyle. **Diff'i göster** onları açar. Uzun bir diff, tamamını isteyene kadar ilk 600 satırını gösterir.
- Araç çubuğundaki oklar ya da n ve p, açık konuşmalar, bekleyen yorumlar ve Claude'un sorunları arasında gezinir. j ve k sonraki ve önceki dosyaya geçer; v en üstteki dosyayı görüldü olarak işaretler. Tuşlar bir metin kutusu odakta değilken çalışır.

**Konuşma.** Genel bakış sekmesindeki **Konuşma** bölümünün altındaki kutu pull request'e düz bir yorum ekler; düğmesi **Yorum yap**'tır. Orada listelenen bir inceleme yorumu kendi satırına bağlanır.

#### Claude'un kod incelemesi

**Kod incelemesi** sekmesindeki **Claude ile incele**, değişikliği doğruluk açısından denetler. Düğmenin yanında başka bir model seçmezsen **Proje ayarları → Claude**'da *Pull request etki analizi* için seçilen model ve efor kullanılır. Claude şunları okur:

- **Pull request:** başlığı, açıklaması, branch'leri ve büyüklüğü.
- **Branch'ler:** hedef branch'in şu an nerede olduğu, bu branch'in ondan nereden ayrıldığı, hedef branch'in o zamandan beri kaç commit kazandığı ve bu commit'lerin hangi dosyaları değiştirdiği.
- **Diff:** eski ve yeni satır numaralarıyla her değişen dosya. Üretilmiş dosyaların yalnızca adı geçer.
- **Yeni sürümün tamamı:** en fazla 15 değişen dosya için.
- **Hedef branch'teki sürüm:** branch ayrıldıktan sonra hedef branch'in de değiştirdiği en fazla 6 değişen dosya için.
- **Kaldırılanı hâlâ kim kullanıyor:** değişiklik bir fonksiyonu, sınıfı, tipi ya da sabiti siliyorsa GitHub kod araması bu adı hâlâ kullanan başka dosyaları arar ve her kullanımın çevresindeki satırlar gönderilir. GitHub kod araması varsayılan branch'i tarar.

Cevap değişikliğin boyutuyla orantılıdır; küçük ve temiz bir değişiklik kısa bir inceleme alır. Şu bölümlerden oluşur:

| Bölüm | Ne söyler |
|---|---|
| **Özet** | Pull request'in ne yaptığı ve neden, birkaç sade cümleyle |
| **Neler değişti** | Değişikliğin her parçası, dosyaları, neyin değiştiği ve ne işe yaradığı |
| **Sorunlar** | Yalnızca derlemeyi kıran ya da hata üreten şeyler: derlenmeyen kod, artık uymayan bir çağrı, olağan bir yolda çalışma hatası, veri kaybı, başarısız olan bir migration, bir güvenlik açığı ya da bir çağıranı kıran değişiklik. Her biri satırı, koddan kanıtı ve bir düzeltmeyle gelir. |
| **Kontrol edilmeye değer** | Bir şeyi kırdığı bilinmeyen ama bakmaya değer en fazla 8 nokta: bir davranış değişikliği ya da testi olmayan riskli bir yol gibi |

Stil, adlandırma ve biçim asla bildirilmez.

- Değişen bir satırdaki sorun, **Değişen dosyalar**'da o satırda bir işaret olarak da görünür.
- **İnceleme yorumu olarak ekle**, bir sorunu ya da kontrol edilecek noktayı kendi satırında bekleyen bir yoruma çevirir; göndermeden önce düzenleyebilirsin. **Tüm sorunları incelememe ekle** bunu her sorun için yapar. Değişen bir satırda olmayan bir sorun satır yorumu olamaz; onu özette belirt.
- **İnceleme özeti olarak kullan**, özeti, değişiklikleri, sorunları ve kontrol edilecek noktaları bekleyen incelemenin özetine yazar.
- İncelemeyi gönderene kadar hiçbir şey gönderilmez.
- Yeni commit'ler gelince inceleme eski bir commit için yapılmış diye işaretlenir ve işaretleri diff'ten kalkar; **Yeniden incele** yeni commit'leri de kapsar. Bir deneme bitemezse wizmoni daha düşük eforla ya da daha kısa bir bağlamla kendiliğinden yeniden dener ve bunu belirtir.

İnceleme **Ayarlar → Asistan**'da seçili motorla çalışır. Her inceleme **İçgörüler → Analizler** altında *Pull request kod incelemesi* olarak saklanır. İzleyiciler incelemeleri okuyabilir; geliştiriciler ve üstü başlatabilir.

### Birleştirme

- **Yöntem:** **Squash ile birleştir**, **Birleştirme commit'i oluştur** ya da **Rebase ile birleştir**.
- **Birleştirilemeyenler:** taslak, kapalı ya da çakışan bir pull request.
- **Diğer engeller:** başarısız ya da süren kontroller, istenen değişiklikler, branch koruması ya da hedef branch'in gerisinde kalmak. Bunlara rağmen birleştirmek için ayrıca bir kutuyu işaretlemen gerekir; GitHub yine de reddedebilir. O zaman sayfa GitHub'ın gerekçesini gösterir.
- **Son commit:** birleştirme, gördüğün son commit'i belirterek yapılır. Bu arada biri push ettiyse GitHub birleştirmeyi reddeder; önce yeni commit'i incelersin.
- **Deploy'lar:** onaylamadan önce sayfa, deploy workflow'ları başlayacak sunucuları adıyla söyler; çünkü birleştirme onların deploy branch'ine iner. Birleşmeden sonra **Birleşme sonrası** bölümü çalıştırmaları, deploy'ları ve regresyon kontrollerini izler.

### Conflict çözmek

Bir pull request hedef branch'iyle çakıştığında **Birleştir** panelinde **Conflict'leri burada çözün** düğmesi çıkar. Sayfa, pull request branch'inde `git merge <hedef>` komutunun yapacağını yapar; ama conflict işaretlerini dosyalarda bırakmak yerine her kararı sana gösterir:

- **Neyi karşılaştırır:** iki branch'in ortak atası, pull request tarafı ve hedef taraf. Yalnızca bir tarafın değiştirdiği dosyalar olduğu gibi alınır, iki tarafın farklı yerlerini değiştirdiği dosyalar kendiliğinden birleşir. Geriye kalanlar senin çakışmalarındır.
- **Adım adım:** her çakışma pull request'in satırlarını ve hedefin satırlarını, çevresindeki değişmeyen satırlarla birlikte yan yana gösterir. **Bunu tutun** bir tarafı alır. **İkisini de tutun** iki tarafı da senin seçtiğin sırayla koyar. **Kendim yazayım** iki tarafı elle birleştirmen için bir editör açar. **Ortak atayı gösterin** satırların iki değişiklikten önceki halini gösterir.
- **Dosyanın tamamı:** istersen dosya, Git'in `<<<<<<<`, `=======` ve `>>>>>>>` işaretleriyle aynı editörde açılır. İşaret kalmayana kadar kayıt beklemede kalır.
- **Claude çözsün:** Claude her çakışmayı ortak ata, iki taraf, çevresindeki birkaç satır ve pull request açıklamasıyla görür. Her çakışma için gerekçesi ve ne kadar emin olduğuyla bir çözüm önerir. Sen **Öneriyi uygulayın** ya da **Tüm önerileri açık çakışmalara uygulayın** düğmesine basmadan hiçbir şey uygulanmaz; sonrasında da her seçimi değiştirebilirsin. Model ve eforu düğmenin yanından ya da [Bu projede Claude](11-assistant.md#bu-projede-claude) altındaki **Birleştirme çakışmaları** satırından seçersin.
- **Kaydetmek:** **Birleştirmeyi pull request'e commit edin**, pull request branch'ine ebeveynleri pull request'in son commit'i ve hedefin son commit'i olan tek bir merge commit'i gönderir. Force push yapılmaz, hedef branch'e dokunulmaz ve kontroller yeni commit'te yeniden çalışır. Sen çalışırken branch'lerden biri ilerlediyse GitHub commit'i reddeder ve sayfa yenilemeni ister.

Conflict çözmek için çalıştırma (operate) yetkisi, token'da da **Contents: okuma ve yazma** izni gerekir. Bazı durumlar kendi makinende Git'e ya da GitHub'ın kendi editörüne kalır; sayfa bu dosyaları adıyla söyler:

- bir fork'tan gelen pull request, çünkü token fork'a yazamaz;
- branch'lerden birinde 300 ya da daha fazla değişen dosya, ya da iki tarafta da değişen 40'tan fazla dosya;
- ikili (binary) dosyalar, 400 KB'tan büyük dosyalar, submodule'ler ve sembolik bağlantılar;
- bir tarafta yeniden adlandırılmış ya da bir tarafta silinip diğerinde değiştirilmiş dosya.

## Regresyon izleme

wizmoni bir sunucudaki her deploy'u izler; deploy GitHub'dan, deploy API'sinden, platformdan ya da elle gelmiş olabilir. Varsayılan ayarlarla:

1. **Isınma:** önbellekler, bağlantılar ve yeni instance'lar ısınırken deploy'dan sonraki ilk 10 dakikayı atlar.
2. **Karşılaştırma:** sonraki 30 dakikayı deploy öncesi 30 dakikayla her metriğin medyanı üzerinden karşılaştırır; böylece birkaç aykırı değer sonucu belirlemez.
3. **Doğrulama:** kötüleşmiş görünen bir metrik 30 dakika sonra yeniden ölçülür; regresyon yalnızca hâlâ sürüyorsa bildirilir.

İlk sonuç deploy'dan 40 dakika, doğrulanmış bir regresyon 70 dakika sonra gelir. 6 saate kadar eski deploy'lar kontrol edilir.

Bir metrik ancak şunların hepsi doğruysa regresyon sayılır:

- aşağıdaki tablodaki iki payı da aşarak kötü yöne gider: oransal değişim ve mutlak değişim;
- deploy sonrasındaki değer, deploy öncesindeki olağan dalgalanmanın dışındadır: öncesindeki değerlerin %90'ından yüksektir, düşmesi kötü olan bir metrikte ise %90'ından düşüktür;
- pencerenin ikinci yarısında da kötüdür; böylece yeni sürüm ısınırken geçen bir sıçrama sayılmaz;
- gecikme, CPU, bellek ve worker birikimi için: trafik deploy'un iki yanında %50'den fazla değişmemiştir. Bu metrikler yükü izler; trafik ikiye katlandığında yavaşlayan bir p95 koddan çok trafiği anlatır. Hata oranları, yeniden başlatmalar ve sağlık kontrolleri her zaman karşılaştırılır.

| Metrik | Ne zaman regresyon |
|---|---|
| API p95 gecikmesi | %25 ve en az 20 ms artarsa |
| API p99 gecikmesi | %30 ve en az 40 ms artarsa |
| API ortalama gecikmesi | %25 ve en az 10 ms artarsa |
| API hata oranı (5xx) | %50 ve en az 0,5 puan artarsa |
| API 4xx oranı | %50 ve en az 2 puan artarsa |
| API trafiği | %60 ve saniyede en az 1 istek düşerse |
| Sağlık ya da uç nokta kontrolü: ayakta olma | %2 ve en az 0,02 düşerse |
| Sağlık ya da uç nokta kontrolü: gecikme ve p95 | %30 ve en az 50 ms artarsa |
| CPU (platform ya da sunucu) | %30 ve en az 10 puan artarsa |
| Bellek (platform ya da sunucu) | %25 ve en az 10 puan artarsa |
| Yeniden başlatmalar | %50 ve en az 0,5 artarsa |
| Worker birikimi | %50 ve en az 100 mesaj artarsa |
| Worker ack hızı | %50 ve saniyede en az 1 düşerse |
| PostgreSQL ya da Redis gecikmesi | %50 ve en az 5 ms artarsa |

Deploy'un iki yanında da en az beş veri noktası gerekir; daha azı olan metrikler dışarıda kalır.

Bir kontrol şu durumlardan biriyle biter:

| Durum | Anlamı |
|---|---|
| **Temiz** | İzlenen hiçbir metrikte regresyon yok |
| **Doğrulanıyor** | Bazı metrikler kötüleşmiş göründü; gösterilen zamanda yeniden ölçülür |
| **Regresyon** | Doğrulama penceresinde de kötüydüler. *Deploy regresyonu* bildirimi şimdi gönderilir |
| **Toparlandı** | Önce kötü göründüler ama doğrulama penceresinde yeniden sınırların içindeydiler. Bildirim gönderilmez |
| **Belirsiz** | Trafik, gecikme ve kaynakları adil yargılamaya izin vermeyecek kadar değişti; hata oranları ve sağlık kontrolleri temizdi |
| **Veri yok** | Hiçbir metriğin iki yanda da yeterli noktası yoktu |
| **Yeni deploy geldi** | Kontrol bitmeden sunucuya başka bir deploy geldi; onun yerine o kontrol edilir |

Bir kontrolü açınca her metriğin deploy öncesi ve sonrası değerlerini, doğrulama değerini ve sayılmayan metriklerin notunu görürsün: *Trafik değişti*, *Olağan dalgalanma*, *Yalnızca ısınma* ya da *Normale döndü*. Kontrol ayrıca karşılaştırdığı pencereleri ve trafiğin ne kadar değiştiğini de söyler.

*Deploy regresyonu* bildirimi Pipeline'lar sekmesindeki kontrole bağlanır. Pull request sayfası da birleştirmenin yaptığı deploy'ların kontrollerini gösterir.

### Ayarlar

Regresyon izleme panelindeki **Ayarlar**, izlemeyi projenin tüm sunucuları için belirler. Yöneticiler değiştirir; diğerleri okuyabilir.

- **Deploy'ları regresyon için izle:** izlemeyi proje için kapatır ve açar.
- **Isınma:** deploy'dan sonra atlanan 0 ile 60 dakika. JVM ya da büyük bir önbellek gibi uzun ısınan servislerde artır.
- **Karşılaştırma penceresi:** deploy'un her iki yanında 10 ile 120 dakika. Uzun pencere kısa dalgalanmaları gizler ama daha geç bildirir.
- **Doğrulama gecikmesi:** şüpheli bir regresyonun yeniden ölçülmesinden önceki 0 ile 120 dakika. 0, doğrulamadan hemen bildirir.
- **Trafik toleransı:** gecikme ve kaynaklar artık yargılanmadan önce trafiğin ne kadar değişebileceği, %10 ile %500.
- **İzlenen metrikler:** her metriği kapat ya da oransal ve mutlak paylarını değiştir.

**Varsayılanlara dön** yukarıdaki değerleri geri getirir. Her kontrol kullandığı ısınmayı ve pencereyi kaydeder; ayarları değiştirmek önceki kontrolleri yeniden yazmaz.

### Bir regresyon karşısında

Regresyonu bir hüküm değil, bakılacak bir sinyal olarak gör. Planlı bir migration ya da kullanıcı davranışındaki ani bir değişim de regresyon gibi görünebilir. Sorun koddaysa sunucunun bağındaki **Geri al** önceki sürümü deploy eder; bkz. [Geri almak](#geri-almak). Birini beklemeden geri almak için tetikleyicisi *Deploy regresyonunda*, eylemi *Regresyona yol açan deploy* seçili *Deploy'u geri al* olan bir flow kur; bkz. [Flow'lar](08-flows.md#regresyona-yol-açan-deployu-geri-almak). Kaydettiği kararlar doğru görünene kadar kuru çalıştırmada bırak.

## Sürüm akışları

**Flow** sekmesi, birden çok depo ve sunucuya yayılan bir sürümü tek bir çalıştırma olarak yayına alır. Akış, sırasını sizin belirlediğiniz adımlardan oluşur:

| Adım | Ne yapar | Ne zaman geçer |
|---|---|---|
| Deploy | Bağlı bir deponun deploy workflow'unu, verdiğiniz dal veya etiketle başlatır | pipeline başarıyla biter |
| Test | Projenin test senaryolarından birini çalıştırır | test çalıştırması geçer |
| Kontrol | Bir kaynağı izler: ya deploy'unun regresyon izlemesini ya da yeni kritik bulgu açılmadığını | izleme temiz biter ya da verdiğiniz süre kritik bulgu olmadan geçer |
| Onay | Bir kişinin onaylamasını veya reddetmesini bekler | geliştirici rolündeki biri onaylar |
| Bekleme | Verdiğiniz dakika kadar bekler | süre dolar |

Her adım, **şunlardan sonra çalışır** listesinde hangi adımları beklediğini tutar. Birbirine bağlı olmayan adımlar, akışın **aynı anda adım** sınırına kadar aynı anda çalışır. Düzenleyicideki grafik sonucu gösterir: her aşama bir sütun, her adımdan onu bekleyen adımlara bir ok.

wizmoni mevcut pipeline'ları başlatır ve izler; deploy komutunu hiçbir zaman kendisi çalıştırmaz. Geri alma, bir deploy'daki **Geri al** düğmesiyle aynı yeniden çalıştırmayı kullanır.

### Akışı görüntülemek

Bir akışı görmek için Flow sekmesinin sağındaki listeden seçin: grafiği (ya da deploy ettiği sunucuların topolojisi), adımları ve çalıştırmaları görünür. Grafikte ya da adım listesinde bir adıma tıklamak ayrıntısını açar: neyi deploy ettiği, test ettiği ya da izlediği, beklediği adımlar ve kendisini bekleyen adımlar, başarısız olursa akışı durdurup durdurmadığı ve süre sınırı. **Önceki** ve **Sonraki** adımlar arasında gezer, **Bu adımı düzenle** düzenleyiciyi o adımda açar.

### Akış tasarlamak

**Teslimat → Flow → Yeni akış**'ı açın. Adım listesinin üstündeki düğmelerle adım ekleyin. Her adım; türü, aşaması, hedefi ve hangi adımlardan sonra çalıştığıyla tek bir satırdır. Değiştirmek için satıra ya da grafikteki kutusuna tıklayın; adım kendi penceresinde açılır, hangi adımlardan sonra çalışacağını da orada işaretlersiniz. Bir adımdaki değişiklikler pencereyi kapattığınızda korunur ve akışla birlikte kaydedilir. Her adım için ayrıca şunları seçebilirsiniz:

- **Başarısız olursa**: akışı durdur (varsayılan) ya da devam et; başarısızlığı sürümü durdurmaması gereken isteğe bağlı bir adım için;
- **Süre sınırı**: daha uzun süren adım başarısız olur.

**Hata olursa başarıyla tamamlanmış deploy'ları geri al**, akışı durduran adımdan önce biten her deploy adımını geri alır.

Adımları elle kurmak yerine sürümü Claude'a anlatabilirsiniz, örneğin *"önce veritabanı migration'ı, sonra iki API'yi paralel deploy et, checkout testini çalıştır, onay bekle, ardından web uygulaması"*. Claude yalnızca bu projenin deploy hedeflerini, test senaryolarını ve bağımlılıklarını kullanır. Gerçek bir şeye bağlayamadığı adımları çıkarır ve listeler. Sayfada adımlar varken Claude baştan başlamaz, mevcut akışı değiştirir. Sonucu kontrol edip kaydedin.

### Çalıştırmadan önce kontroller

Düzenlerken ve her çalıştırmadan önce wizmoni akışı kontrol eder:

- **Çalıştırmayı engeller**: artık var olmayan bir deploy hedefi, senaryo veya kaynak; deploy workflow'u olmayan bir bağlantı; etiketi yazılmamış bir etiket deploy'u.
- **Onay ister**: kullandığı bir şeyden önce yayına çıkan servis (topolojideki ilişkilerden), aynı depodan aynı anda iki deploy, aynı kaynağın iki kez deploy edilmesi, açık olayı, kritik bulgusu veya son bir günde regresyonu olan hedef, depoda zaten çalışan bir pipeline.
- **Not düşer**: ardından hiçbir şeyin kontrol etmediği deploy.

### Neler çıkıyor ve Claude kırılma analizi

Çalıştırma penceresi, seçtiğiniz her deploy için neyin çıktığını listeler: şu an çalışan sürüm (wizmoni'nin gördüğü son deploy'dan) ve yayına çıkacak sürüm, aralarındaki commit'ler ve değiştirdikleri dosyalar. Genellikle dikkat isteyen dosyalar işaretlenir: **Migration**, **API sözleşmesi** (OpenAPI, protobuf, GraphQL), **Yapılandırma**, **Bağımlılıklar**, **Altyapı** ve **Pipeline**. Karşılaştırma için GitHub veya GitLab gerekir; wizmoni üzerinden hiç deploy edilmemiş ya da sürümü zaten çalışan bir servis bunu belirtir.

**Claude ile analiz et**, bu değişiklikleri diff'leriyle, akışın adımlarıyla ve topolojideki servisler arası bağımlılıklarla birlikte Claude'a gönderir; Claude aralarında neyin kırılabileceğine bakar: bir servisin kaldırdığı ama başka bir servisin hâlâ okuduğu bir sütun, çağıranlarından önce çıkan bir sözleşme değişikliği, önce çalışması gereken bir migration, kodla birlikte değişmesi gereken yapılandırma. Bir kararla (**Güvenli görünüyor**, **Dikkatli çıkın** veya **Riskli**), ilgili adımlarıyla her riskle, sıra önerisiyle ve öncesinde/sonrasında kontrol edilecek şeylerle yanıt verir. Riskli kararın, çalıştırma başlamadan önce onaylanması gerekir. Analiz, projenin Claude ayarlarında sürüm akışları için seçilen modeli kullanır ve projenin analizleriyle birlikte saklanır.

### Çalıştırma ve kısmi sürümler

**Çalıştır**, adımları listeleyen bir pencere açar. **Kısmi sürüm** için adımların işaretini kaldırın: atlanırlar ve sonraki adımlar onlarsız devam eder. Pencere, tam olarak seçtiğiniz adımların kontrollerini gösterir; uyarı varsa okuduğunuzu onaylayın.

Çalıştırma görünümü canlı güncellenir. Grafik her adımı durumuna göre renklendirir, çalışan adıma giden oklar hareket eder, alttaki liste her deploy'u pipeline'ına, her testi çalıştırmasına bağlar. Onay adımları geliştiricilere **Onayla** ve **Reddet** gösterir; bir onay beklerken wizmoni bildirim gönderir. **Çalıştırmayı iptal et** bitmemiş adımları durdurur ve isterseniz o anda çalışan deploy pipeline'larını da durdurur. Tamamlanmış deploy'lar iptal ile geri alınmaz. İptal anında gönderilmekte olan bir deploy başlatılmaz; yine de çıkmış olan durdurulur ve denetim kaydına yazılır. Bir adım çalıştırmayı durdurduğunda hâlâ bekleyen onaylar ve süren beklemeler de kapanır, böylece çalıştırma hemen biter.

Çalıştırma bitince wizmoni bunu denetim kaydına yazar ve bir deploy'da olduğu gibi projeye bildirim gönderir.

### Topoloji görünümü ve hata teşhisi

**Adımlar | Topoloji**, bir akışı ya da çalıştırmayı adım grafiği ile topoloji görünümü arasında değiştirir: sürümün dokunduğu her servis için bir kart; her servisin orada kayıtlı bir konumu varsa projenin topoloji haritasındaki gibi, yoksa bağımlılığa göre yerleştirilir ve oklar hangi servisin hangisini kullandığını gösterir. Her kart o servisteki adımları gösterir ve en acil olanın rengini alır; böylece süren bir sürüm servis servis izlenebilir. Gezinmek için sürükleyin, yakınlaştırmak için Ctrl veya ⌘ ile tekerleği ya da düğmeleri kullanın, adımını açmak için bir karta tıklayın.

Bir çalıştırma başarısız olduğunda, çalıştırmadaki **Neden başarısız oldu?** Claude'dan başarısız her adımın kanıtını okumasını ister: deploy pipeline'ının başarısız iş logları ve son yeşil çalıştırmadan bu yana değişenler, test çalıştırmasının sonucu, regresyon kontrolü ve çalıştırma sırasında açılan bulgular. Sürümü durduran adımı, hatanın türünü ve nedenini, sırasıyla ne yapılacağını, akışı yeniden çalıştırmanın güvenli olup olmadığını ve bazı servisler zaten çıktıysa neyin geri alınacağını yanıtlar.

### Zamanlanmış deploy'lar

Flow sekmesindeki **Zamanlamalar** paneli sürümleri kendiliğinden çalıştırır; örneğin trafiğin düşük olduğu her gece. Bir zamanlama iki şeyden birini çalıştırır:

- **Bir sürüm akışı**: tamamını ya da yalnızca işaretli bıraktığınız adımları (kısmi sürüm);
- **Bir proje sürümü**: deploy edilecek servisleri işaretlersiniz, wizmoni bunları topolojideki bağımlılıklara göre sıralar; bir servisin kullandığı şey önce çıkar, geri kalanlar paralel gider. **Bir sonraki çıkmadan önce her servisi regresyona karşı izle** açıksa, ona bağlı servisler çıkmadan önce her deploy'un ardından bir regresyon kontrolü gelir. Düzenleyici, kaydetmeden önce sırayı ve kontrolleri gösterir.

Zaman için bir saat diliminde cron ifadesiyle **Tekrarla**'yı (hazır seçenekler: her gece 02:00, hafta içi 22:00, Pazar 03:00 ve her saat) ya da bir tarih ve saatte **Bir kez**'i seçin. Düzenleyici sonraki çalışmaları listeler. Saatler değiştiğinde, geri alınırken tekrar eden bir saat bir kez çalışır; ileri alınırken atlanan bir saat de değişimden hemen sonra çalışır. Hâlâ çalışan bir akış ikinci kez başlatılmaz: bu sırada tetiklenen bir zamanlama atlandı olarak kaydedilir.

Zamanlanmış bir çalıştırma, onaylayacak kimse olmadığı için kontrollerin uyarılarını kendiliğinden kabul eder; ancak şu durumlarda çalışmaz ve size bildirilir:

- bir kontrol engelliyorsa, örneğin artık var olmayan bir deploy hedefi;
- **Deploy ettiği bir serviste açık olay varsa çalıştırmayı atla** açıksa ve böyle bir olay varsa;
- zamanlamanın önceki çalıştırması hâlâ sürüyorsa;
- bir saatten fazla geç başlayacaksa, örneğin wizmoni o saatte durdurulmuş olduğu için.

Bir kez çalışan zamanlama tetiklendikten sonra kendini kapatır. Her zamanlama sonraki çalışmasını ve son çalışmasının sonucunu, o çalıştırmaya bağlantıyla gösterir. Claude'a bir sürümü içinde zaman geçen bir şekilde anlattığınızda, örneğin *"her gece İstanbul saatiyle 2'de"*, Claude zamanlamayı da önerir; akışı kaydetmek, işaretini kaldırmadıkça zamanlamayı da oluşturur.

### Asistanda ve Slack'te sürümler

Asistan projenin sürüm akışlarını bilir: adımlarını, başarısız adımları ve nedenleriyle son çalıştırmaları, başarısız bir çalıştırmanın Claude teşhisini ve bir sonraki çalışma zamanıyla deploy zamanlamalarını. Bu gece neyin çıkacağını, dünkü sürümün neden başarısız olduğunu ya da hangi akışların bir servise dokunduğunu sorun. [Botlar](38-bots.md) projenin **Sürüm akışları** bilgisini okuyabiliyorsa aynı soruları yanıtlar.

## Güvenlik

- **Değişiklik yalnızca commit olarak:** wizmoni secret'lara ve environment kurallarına asla dokunmaz. Dosya yalnızca biri bir workflow'u kaydettiğinde ya da bir conflict çözümünü commit ettiğinde yazar; o da sıradan bir commit olarak: varsayılan olarak pull request'li yeni bir branch'te, asla force push olmadan; branch bu arada ilerlediyse GitHub reddeder.
- **Yazma yalnızca düğmeyle ya da kurduğun bir flow'la:** wizmoni GitHub'a yalnızca biri pipeline başlatma, deploy, geri alma, onay, red, iptal, yeniden çalıştırma, yorum, inceleme, birleştirme, GitHub'a gönderme ya da birleştirmeyi commit etme düğmelerinden birine bastığında ya da bir yöneticinin kurup kuru çalıştırmadan çıkardığı bir flow bir pipeline başlattığında veya bir deploy'u geri aldığında yazar. Kendi başına yalnızca çalıştırmaları, logları ve pull request'leri okur.
- **GitHub'ın kuralları geçerli:** branch koruması, zorunlu inceleyiciler ve environment kuralları eskisi gibi çalışır; wizmoni bunları aşamaz.
- **İzlenebilir:** her yazma işlemi kullanıcının adıyla denetim kaydına girer. GitHub'daki her yorum ve incelemenin sonunda *Sent from wizmoni by <ad>* satırı olur.
- **Token:** diskte şifreli durur. `AUTH_SECRET` değişirse token okunamaz hale gelir; token'ı değiştir.
- **Roller:**
  - İzleyiciler yalnızca okur.
  - Geliştiriciler ayrıca workflow başlatır, deploy eder, geri alır, onaylar, inceler, analiz eder, birleştirir, conflict çözer ve başarısız çalıştırmaları Claude'a sorar.
  - Yöneticiler ayrıca bağlantıları, repoları ve bağları yönetir, workflow'ları GitHub'a gönderir ve regresyon izleme ayarlarını değiştirir.

## Sınırlar

- Pipeline'lar, deploy'lar ve geri almalar GitLab CI, Google Cloud Build ve Argo CD ile de çalışır; [CI/CD sağlayıcıları](36-ci-cd-providers.md) bölümüne bak. Pull request'ler, workflow düzenleyicisi ve çakışma çözümü yalnızca GitHub'da var.
- wizmoni webhook almak yerine GitHub'a düzenli olarak sorar; yeni bir çalıştırma 20 saniye ile 2 dakika içinde görünür.
- **Açık** her reponun en son güncellenen 50 açık pull request'ini gösterir. **Birleşen**, **Kapanan** ve **Tümü** her sayfada repo başına 30 tane okur.
- Workflow editörü 200 KB'a kadar dosya alır. Conflict çözümü 400 KB'a kadar dosyaları okur ve Claude'a bir seferde yaklaşık 300.000 karaktere kadar çakışma gönderir; dışarıda kalan dosyaları sayfa adıyla söyler.
- Bir pull request sayfası en fazla 300 değişen dosyayı, her türden en fazla 100 inceleme ve yorumu okur.
- Claude yalnızca kendisine gönderileni görür. Büyük pull request'ler yukarıdaki sınıra göre kırpılır; dışarıda kalan bir dosya önemli olabilecekse analiz bunu söyler.

## Örnek

1. **Bağ.** `acme/shop` monorepo'su iki sunucuyu deploy ediyor:
   - **api-prod:** `services/api/**`, workflow `deploy.yml`, branch `main`, environment `production`
   - **worker-prod:** `services/worker/**`, aynı workflow, branch `release`
2. **Bir pull request.** `main`'e açılan bir pull request `services/api/handlers/pay.go` dosyasını değiştiriyor. Sayfası *api-prod*'a ulaştığını ve birleşince onu deploy edeceğini, *worker-prod*'a ise dokunmadığını gösteriyor.
3. **Analiz.** **Claude ile analiz et** *orta* risk döndürüyor:
   - `POST /pay` artık dolandırıcılık servisini senkron çağırıyor.
   - Uç noktanın p95'i bugün 180 ms ve bu çağrı yaklaşık 100 ms ekliyor.
   - Claude birleştirmeden önce bir zaman aşımı ve `POST /pay` için yük testi öneriyor.
   - İnceleme taslağı, yeni çağrıya satır içi yorumla birlikte değişiklik istiyor.
4. **İnceleme.** **İncelememde kullan** inceleme penceresini taslakla açıyor. Özeti kısaltıp **Değişiklik iste**'yi gönderiyorsun.
5. **Birleştirme.** Yazar zaman aşımı ve test ekliyor. Yeniden analiz ediyorsun, *düşük* çıkıyor; onaylayıp **Squash ile birleştir**'e basıyorsun.
6. **Deploy.** *Deploy* workflow'u `main` üzerinde çalışıyor ve `production` onayını bekliyor. **Onay bekleyenler** altından onaylıyorsun; *api-prod*'a bir deploy işareti düşüyor.
7. **Kontrol.** 40 dakika sonra **Birleşme sonrası** regresyon kontrolünü gösteriyor:
   - *Temiz*: p95 %8 arttı, aralıkta;
   - ya da *Doğrulanıyor*: aynı trafikte p95 %70 arttı. 30 dakika sonra ya yalnızca ısınma olduğu için *Toparlandı*, ya da kötü yöne giden metrik ve gönderilen bildirimle *Regresyon* oluyor.
8. **Geri alma.** *Regresyon* durumunda *api-prod*'daki **Geri al** önceki deploy çalıştırmasını yeniden çalıştırıyor. *Regresyona yol açan deploy*'u geri alan bir *Deploy regresyonunda* flow'u varsa bu, kimse düğmeye basmadan oluyor ve flow'un çalıştırması nedenini kaydediyor.

<!-- foot -->
← Önceki: [Durum sayfası ve mobil nöbet](33-status-page-oncall.md) · [Dokümantasyon](README.md) · Sonraki: [Job çalıştırmaları: bulut job'ları ve Kubernetes CronJob'ları](35-executions.md) →
<!-- /foot -->

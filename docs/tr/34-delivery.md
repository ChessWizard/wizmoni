<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/34-delivery.md)
<!-- /nav -->

# Teslimat: GitHub, pipeline'lar, pull request'ler ve deploy'lar

**İşletim → Teslimat**, bir değişikliği pull request'inden çalıştığı sunuculara kadar izler. GitHub'ı bağlar, her repoyu deploy ettiği sunuculara bağlar ve bütün yolu tek bir yerden yönetirsin.

Burada yapabileceklerin:

- her CI/CD çalıştırmasını görmek ve loglarını canlı izlemek;
- bir çalıştırmanın neden başarısız olduğunu Claude'a sormak ve düzeltmesini pull request'e çevirmek;
- GitHub Actions workflow'larını şablonlarla ya da Claude'la yazmak ve değiştirmek;
- deploy başlatmak;
- onay bekleyen deploy'ları onaylamak;
- kapananlar ve birleştirilenler dahil pull request'leri Claude'un etki analiziyle inceleyip birleştirmek;
- birleştirme çakışmalarını adım adım çözmek ya da çözümü Claude'a önermek;
- her deploy'u regresyona karşı izlemek.

wizmoni kendisi hiçbir şeyi derlemez ya da deploy etmez. Zaten var olan GitHub Actions workflow'larını başlatır; secret'lar ve deploy yetkileri GitHub'da kalır.

## Parçalar nasıl birleşir

| Parça | Nedir |
|---|---|
| **Bağlantı** | GitHub'da doğrulanan ve şifreli saklanan bir GitHub token'ı |
| **Repo** | Token'ın görebildiği, projeye eklenmiş bir repo |
| **Bağ** | Bir repo ile bir sunucunun eşleşmesi. Sunucuyu hangi workflow'un, hangi branch'ten ve hangi GitHub environment ile deploy ettiğini söyler. Monorepo'larda hangi klasörlerin sunucuya ulaştığını da söyler. |
| **Çalıştırma** | Bir GitHub Actions workflow çalıştırması; GitHub'dan 20 saniye ile 2 dakika arasında bir okunur |
| **Deploy** | Bir bağın workflow'unun, bağın branch'inde başarılı biten ve pull request için başlamamış bir çalıştırması. wizmoni bunu sunucuya *GitHub Actions* kaynaklı bir deploy işareti olarak yazar. |
| **Regresyon kontrolü** | Deploy'dan 32 dakika sonra wizmoni sunucunun deploy sonrası metriklerini öncesiyle karşılaştırır |

Bir değişiklik şu yolu izler; Teslimat her adımı gösterir:

1. pull request
2. inceleme
3. birleştirme
4. deploy branch'inde workflow çalıştırması
5. deploy işareti
6. regresyon kontrolü

Deploy işareti, diğer kaynaklardan gelen işaretler gibi sunucunun grafiklerinde de görünür.

## GitHub'ı bağlamak

**Teslimat → Repolar → GitHub bağla**'yı aç; bunu yalnızca yöneticiler yapabilir. Bağlantıya tanıyacağın bir ad ver (örneğin token'ın sahibi olan organizasyon ya da ekip) ve token'ı yapıştır.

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
- **Sunucular ve pipeline'ları:** her bağ, son deploy'u ve son çalıştırmasıyla. **Deploy**, bağın workflow'unu `workflow_dispatch` ile başlatır. Başlamadan önce branch'i seçer, girdileri düzenler ve onaylarsın.
- **Regresyon izleme:** bkz. [Regresyon izleme](#regresyon-izleme).
- **Workflow çalıştırmaları:** **Tümü**, **Devam eden**, **Deploy'lar** ya da **Başarısız** ile, ayrıca repoya ve sunucuya göre süzebilirsin. Bir çalıştırmaya tıklarsan işlerini ve adımlarını görürsün. Orada **Çalıştırmayı iptal et** onu durdurur, **Başarısız işleri yeniden çalıştır** yalnızca başarısız işleri, **Yeniden çalıştır** ise bütün işleri yeniden çalıştırır.

### Canlı loglar

Bir çalıştırmanın sayfası işlerini ve adımlarını, her birinin o ana kadar sürdüğü zamanla gösterir; çalıştırma sürerken 4 saniyede bir yenilenir. **Logu gösterin** bir işin logunu sayfada açar; başarısız ve süren işler loglarını kendiliğinden açar.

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

### wizmoni'den deploy başlatmak

**Deploy**'un bir workflow'u başlatabilmesi için workflow'da `workflow_dispatch` tanımlı olmalı. Girdiler isteğe bağlıdır:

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

### Tag'le deploy edilen sürümler

Birçok production workflow'u bir branch ilerleyince değil, bir sürüm tag'i gönderilince başlar:

```yaml
on:
  push:
    tags: ['v*']
  workflow_dispatch:
```

GitHub böyle bir çalıştırmayı bir branch'in değil, tag'in adıyla (`v1.4.0`) kaydeder. Bu yüzden yalnızca branch'i olan bir bağ onu asla deploy saymaz. Bağa **Tag deseni** olarak `v*` yaz ve **Branch**'i boş bırak:

- uyan bir tag'de başarıyla biten her çalıştırma sunucunun deploy'u olur; grafiklerde işareti düşer, 32 dakika sonra regresyon kontrolü yapılır;
- **Deploy**, uyan tag'leri en yeni sürüm en üstte olacak şekilde branch'lerin üstünde listeler ve workflow'u seçtiğin tag'de başlatır; böylece `github.ref_name` push sonrasındaki gibi tam olarak tag olur;
- ne bağın branch'i ne de uyan bir tag olan bir branch seçersen çalıştırma yine başlar, ama wizmoni bunun sunucunun deploy'u olmayacağını söyler;
- birleştirilen bir pull request yalnızca tag'le deploy edilen bir sunucuyu deploy etmez: **Nereye iniyor** bölümündeki satırı bunu söyler, deploy bir sonraki tag'le gelir.

**Deploy** workflow'u var olan bir tag'de başlatır, tag oluşturmaz. Önce tag'i gönder (`git tag v1.4.1 && git push origin v1.4.1`); bu workflow'u zaten kendiliğinden başlatır. **Deploy**'u bir tag'i yeniden çalıştırmak için kullan.

## Workflow'lar

Bir repo kartındaki ya da **Sunucular ve pipeline'ları** panelindeki **Workflow'lar** düğmesi workflow editörünü açar. Orada yeni bir GitHub Actions workflow'u yazar ya da var olanı değiştirir, sonra GitHub'a gönderirsin.

1. **Başlangıç:** repoyu, sonra `.github/workflows` altındaki bir dosyayı ya da yeni bir dosyayı seç. Yeni bir dosya, deploy edeceği sunucuya göre hazırlanmış bir şablondan başlayabilir:
   - `gcloud` ve Workload Identity Federation ile bir Cloud Run servisi, worker pool'u ya da job'ı;
   - GKE ya da kubeconfig ile erişilen herhangi bir Kubernetes kümesi;
   - SSH ile bir sunucuda Docker Compose ya da düz bir komut;
   - GitHub Container Registry'ye gönderilen bir konteyner imajı;
   - boş bir workflow.

   Her şablon verdiğin branch'e push'ta çalışır ve `workflow_dispatch` içerir; böylece **Deploy** onu başlatabilir.
2. **Düzenleme:** editör satırları numaralar, iki boşlukla girinti yapar ve Enter'a basınca girintiyi korur. **Değişiklikler**, düzenlemeni dosyanın açtığın andaki haliyle karşılaştırır. Dosya sen yazarken kontrol edilir:
   - **Kaydetmeyi durduran hatalar:** girintide sekme, en üst düzeyde `on:` ya da `jobs:` olmaması, `id-token: write` olmadan Workload Identity ile Google Cloud girişi ve conflict işaretleri.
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
| **İncelemeniz** | Satır içi yorumlarla birlikte Yorum, Onayla ya da Değişiklik iste |
| **Birleştir** | Birleştirme yöntemi, bir onay kutusu ve birleştirmenin kendisi |
| **Birleşme sonrası** | Birleştirme commit'inin başlattığı çalıştırmalar, yaptıkları deploy'lar ve her deploy'un regresyon kontrolü. Değişikliğin ulaştığı sunucular için **Deploy** düğmeleri de burada. |
| **Konuşma** | Açıklama, incelemeler ve yorumlar, bir de yeni yorum kutusu |
| **Değişen dosyalar** | Her dosyanın diff'i ve ulaştığı sunucuların etiketleri. Satır içi yorum başlatmak için yeni taraftaki bir satır numarasına tıkla. |

İzleyiciler her şeyi görebilir. Operatörler ve üstü yorum yapabilir, inceleyebilir, analiz edebilir ve birleştirebilir. Her yorum, inceleme ve birleştirme denetim kaydına yazılır.

### Claude'un etki analizi

**Claude ile analiz et**, Claude'a şunları gönderir:

- **Pull request:** başlığı, açıklaması, branch'leri ve büyüklüğü.
- **Diff'ler:** sunuculara ulaşan dosyalar önce gelir. Her dosyadan en fazla 12.000 karakter, hepsinden toplam yaklaşık 120.000 karakter gönderilir. Dışarıda kalan dosyalar adıyla listelenir; böylece Claude neyi görmediğini bilir.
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

**İncelememde kullan**, inceleme formunu taslakla doldurur:

- önerilen karar inceleme türü olur;
- metin ve satır içi yorumlar kopyalanır.

Düğmeye basana kadar hiçbir şey gönderilmez; önce istediğini değiştir. İncelemenin son satırında *drafted with Claude* yazar.

### İnceleme ve yorum

- **Yorum** geri bildirim bırakır, **Onayla** birleştirmeyi onaylar. **Değişiklik iste**, branch koruması inceleme istiyorsa birleştirmeyi engeller. GitHub bir hesabın kendi pull request'ini onaylamasına izin vermez; reddederse GitHub'ın gerekçesi gösterilir.
- **Satır içi yorum**, bir dosyanın yeni sürümündeki tek bir satıra yazılır. GitHub bunu yalnızca diff'te görünen satırlarda kabul eder. Form diğer satırlar için uyarır ve gönderirken onları çıkarır.
- **Konuşma** bölümünün altındaki kutu pull request'e düz bir yorum ekler; düğmesi **Yorum yap**'tır.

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

wizmoni bir sunucudaki her deploy'u izler; deploy GitHub'dan, deploy API'sinden, platformdan ya da elle gelmiş olabilir:

1. Yeni sürümün oturması için 2 dakika bekler.
2. Sonraki 30 dakikayı deploy öncesi 30 dakikayla karşılaştırır.
3. Kontrol deploy'dan 32 dakika sonra çalışır. 6 saate kadar eski deploy'lar kontrol edilir.

Bir metrik, ancak aşağıdaki iki payı birden aşarak kötü yöne giderse regresyon sayılır:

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
| **Temiz** | İzlenen hiçbir metrik iki payı birden aşarak kötü yöne gitmedi |
| **Regresyon** | En az biri gitti |
| **Veri yok** | Hiçbir metriğin iki yanda da yeterli noktası yoktu |
| **Yeni deploy geldi** | 32 dakika içinde sunucuya başka bir deploy geldi; onun yerine o kontrol edilir |

Regresyon, değişen metriklerle birlikte *Deploy regresyonu* bildirimini gönderir. Bildirimin bağlantısı kontrolü Pipeline'lar sekmesinde, her metriğin öncesi ve sonrasıyla açar. Pull request sayfası da birleştirmenin yaptığı deploy'ların kontrollerini gösterir.

Regresyonu bir hüküm değil, bakılacak bir sinyal olarak gör. Mesai bitiminde düşen trafik ya da planlı bir migration da regresyon gibi görünebilir.

## Güvenlik

- **Değişiklik yalnızca commit olarak:** wizmoni secret'lara ve environment kurallarına asla dokunmaz. Dosya yalnızca biri bir workflow'u kaydettiğinde ya da bir conflict çözümünü commit ettiğinde yazar; o da sıradan bir commit olarak: varsayılan olarak pull request'li yeni bir branch'te, asla force push olmadan; branch bu arada ilerlediyse GitHub reddeder.
- **Yazma yalnızca düğmeyle:** wizmoni GitHub'a yalnızca biri deploy, onay, red, iptal, yeniden çalıştırma, yorum, inceleme, birleştirme, GitHub'a gönderme ya da birleştirmeyi commit etme düğmelerinden birine bastığında yazar. Kendi başına yalnızca çalıştırmaları, logları ve pull request'leri okur.
- **GitHub'ın kuralları geçerli:** branch koruması, zorunlu inceleyiciler ve environment kuralları eskisi gibi çalışır; wizmoni bunları aşamaz.
- **İzlenebilir:** her yazma işlemi kullanıcının adıyla denetim kaydına girer. GitHub'daki her yorum ve incelemenin sonunda *Sent from wizmoni by <ad>* satırı olur.
- **Token:** diskte şifreli durur. `AUTH_SECRET` değişirse token okunamaz hale gelir; token'ı değiştir.
- **Roller:**
  - İzleyiciler yalnızca okur.
  - Operatörler ayrıca deploy eder, onaylar, inceler, analiz eder, birleştirir, conflict çözer ve başarısız çalıştırmaları Claude'a sorar.
  - Yöneticiler ayrıca bağlantıları, repoları ve bağları yönetir, workflow'ları GitHub'a gönderir.

## Sınırlar

- Şimdilik yalnızca GitHub destekleniyor. Sağlayıcı katmanı GitLab ve Azure DevOps için hazır.
- wizmoni webhook almak yerine GitHub'a düzenli olarak sorar; yeni bir çalıştırma 20 saniye ile 2 dakika içinde görünür.
- **Açık** her reponun en son güncellenen 50 açık pull request'ini gösterir. **Birleşen**, **Kapanan** ve **Tümü** her sayfada repo başına 30 tane okur.
- Workflow editörü 200 KB'a kadar dosya alır. Conflict çözümü 400 KB'a kadar dosyaları okur ve Claude'a bir seferde yaklaşık 120.000 karaktere kadar çakışma gönderir; dışarıda kalan dosyaları sayfa adıyla söyler.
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
4. **İnceleme.** **İncelememde kullan** formu dolduruyor. Metni kısaltıp **Değişiklik iste**'yi gönderiyorsun.
5. **Birleştirme.** Yazar zaman aşımı ve test ekliyor. Yeniden analiz ediyorsun, *düşük* çıkıyor; onaylayıp **Squash ile birleştir**'e basıyorsun.
6. **Deploy.** *Deploy* workflow'u `main` üzerinde çalışıyor ve `production` onayını bekliyor. **Onay bekleyenler** altından onaylıyorsun; *api-prod*'a bir deploy işareti düşüyor.
7. **Kontrol.** 32 dakika sonra **Birleşme sonrası** regresyon kontrolünü gösteriyor:
   - *Temiz*: p95 %8 arttı, aralıkta;
   - ya da *Regresyon*: kötü yöne giden metrikle birlikte; bildirim gitmiş, geri alıp almamaya karar vermen gerekiyor.

<!-- foot -->
← Önceki: [Durum sayfası ve mobil nöbet](33-status-page-oncall.md) · [Dokümantasyon](README.md) · Sonraki: [Job çalıştırmaları: Cloud Run job'ları ve Kubernetes CronJob'ları](35-executions.md) →
<!-- /foot -->

<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/49-sdk.md)
<!-- /nav -->

# Konsolda SDK

Yan menüdeki **SDK**, wizmoni'nin özelliklerinin konsoldan çıkıp kendi ürününüzün parçası olduğu yerdir. Dışarıdan kullanabildiğiniz her özelliğin kendi bölümü vardır; ilki **Botlar**. Bir bölüm seçin, onu örnek bir sayfada, telefonda ya da kanalda deneyin ya da ne istediğinizi Claude'a anlatın ve kullandığınız teknoloji için, adresiniz ve anahtarlarınız içinde yazılı hazır dosyaları alın. [`@wizmoni/sdk`](https://github.com/ChessWizard/wizmoni-sdk) paketinin yayınlanan her sürümü burada kendi koduyla açılır; gördüğünüz, elinize geçecek olandır.

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/sdk-tr-dark.gif"><img alt="Claude’a yazılan bir istek, örnek sayfanın yanında sohbet, hazır kod ve içinde sohbet olan Acme mağazası" src="../assets/sdk-tr.gif"></picture>

Kayıtlarda uydurma bir mağaza olan **Acme** görünür. Claude'un oradaki cevapları kayıt için yazılmış örneklerdir.

## Nasıl düzenlenmiştir

| Sayfa | Orada ne bulursunuz |
|---|---|
| **Genel bakış** | Parçalarıyla birlikte tüm bölümler, ne istediğinizi anlattığınız kutu ve kayıtlı kurulumlarınız |
| **Botlar** gibi her bölümün kendi sayfası | Gruplara ayrılmış parçaları, kod alabileceğiniz teknolojiler ve kurulumunuzda nelerin eksik olduğunu söyleyen **Gerçek kullanıma hazır mı?** listesi |
| **Sürümler** | Açmak, denetlemek ve karşılaştırmak için yayınlanan sürümler |

Bir bölümde ne olduğu, açtığınız SDK sürümünden gelir: her sürüm bölümlerini, parçalarını, ayarlarını, metinlerini ve çağrılarını kendisi anlatır. Yeni bir sürüm yeni bir bölüm getirdiğinde o bölüm, yeni bir wizmoni gerekmeden burada kendi sayfasıyla görünür.

Bazı şeyler her bölümde aynıdır: üstteki sürüm, [Claude](#claudea-anlatmak), [kod](#kodu-almak), [kayıtlı kurulumlar](#kayıtlı-kurulumlar) ve anahtarlar. Yalnızca bir bölüme ait olan, örneğin seçtiğiniz bot, o bölümde sorulur.

## Sıfırdan sitenize

İlk bölüm olan **Botlar** ile yol şöyledir:

1. **SDK → Botlar** sayfasını açın ve **Sitenizde sohbet** parçasını seçin. Üstte sürüm ve bot durur; botlarınızdan birini seçene kadar uydurma bir mağaza cevap verir.
2. Sohbeti örnek sayfanın yanında ayarlayın ya da **Claude** sekmesini açıp nasıl görünüp davranacağını anlatın.
3. Deneyin: yazın, telefonda açın, bağlantıyı koparın.
4. **Kodu al** düğmesine basın, kullandığınız teknolojiyi seçin ve adımları izleyin. **Bağlantı** sekmesinde, pencereden çıkmadan sitenize izin verir ve anahtarları oluşturursunuz.

Sitenizden gelen ilk ziyaret **Bağlantı** sekmesinde kendiliğinden görünür.

## Botlar

Botlarınız kendi sitenizde, kendi yazılımınızda ve insanların zaten olduğu her yerde.

| Grup | Parça | Orada ne yaparsınız |
|---|---|---|
| Sayfalarınızda | **Sitenizde sohbet** | Hazır sohbeti biçimlendirirsiniz: on iki tema, altı yerleşim, sayfada istediğiniz yer, kendi logonuz, tüm renkler, metinler ve davranışlar |
| | **Kendi tasarımınız** | Sohbeti kendiniz çizersiniz; kodunun yanında çalışan üç tasarımdan biriyle başlarsınız |
| | **Giriş yapmış kişiler** | Yazanın kim olduğunu sunucunuz bildirir, bot da kişiyi tanır |
| İnsanların kullandığı kanallarda | **WhatsApp**, **Slack bildirimleri ve talepler**, **Google Meet** | Kodunuzdan gönderir, paylaşır, toplantıya katılırsınız; karşı tarafa ne ulaştığını görürsünüz |
| Kendi yazılımınızda | **Sunucunuzdan sorun** | Bir bota soru sorar, cevabı tek seferde ya da kelime kelime alırsınız |
| | **Konuşmalar** | Okur, cevaplar, devreder, saklar ve silersiniz |
| | **Olaylar** | Olan biteni olduğu anda dinlersiniz |

### Sohbeti ayarlamak

Solda ayarlar, sağda örnek sayfa durur ve her değişiklik hemen görünür: sohbetin içindeki bir şeyi değiştirdiğinizde sohbet açılır, düğmesini ya da davetini değiştirdiğinizde kapanır.

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/sdk-look-tr-dark.gif"><img alt="Üç tema, telefonda ve Arapça sohbet, kopan bağlantı geri gelene kadar bekleyen bir mesaj" src="../assets/sdk-look-tr.gif"></picture>

- **Çevresindeki sayfa** bir mağaza, yardım sayfası, web uygulaması, boş sayfa ya da kendi sitenizin bir resmi olabilir; açık ya da koyu, sohbetin bildiği her dilde, bilgisayarda, tablette ya da telefonda.
- **Sohbeti şu hâliyle göster** onu bir duruma getirir: yeni açılmış, konuşurken, ekibinizle ya da kapalı.
- **Ya şöyle olursa …** kendiniz kolayca yaratamayacağınız durumları oynatır: ekibiniz cevap yazar, bağlantı kopar, sıradaki mesaj reddedilir, sayfa yenilenir, biri giriş ya da çıkış yapar.
- **Olup bitenler** kodunuzun dinleyebileceği olayları ve SDK'nin gönderdiği istekleri, gidenle gelenle birlikte listeler.
- **Ayar, renk ya da metin arayın** kutusu her şeyde arar. Değiştirdikleriniz işaretlenir ve koda yalnızca onlar yazılır. Her adım geri alınabilir.
- **Renkler** açık ve koyu temada ayrı olabilir. **Kendi içeriğiniz**, sitenizin HTML'ini sohbetin üst ya da alt bölümüne, boş hâline ya da onu açan düğmeye koyar; **CSS için adlar** tek bir parça için kural başlatır. **Gösterilmesin**, başlık, menü ya da saatler gibi gerekmeyen parçaları çıkarır.
- **Nerede ve ne zaman görünür**, sohbeti bazı sayfalarla (`/help/*`, ya da biri dışında hepsi için `!/checkout`), telefonla ya da bilgisayarla sınırlar ve onu sekme başına bir kez kendiliğinden açabilir.
- **Bota kaydet** görünümü koda değil bota kaydeder. Botu gösteren her sayfa bunu yeni kod gerekmeden alır.

#### Sayfada istediğiniz yer

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/sdk-place-tr-dark.gif"><img alt="Küçük sayfadaki nokta sürüklenir, düğme önizlemede yerleştirilir, ziyaretçi düğmeyi ve pencereyi taşır" src="../assets/sdk-place-tr.gif"></picture>

Sohbet bir köşede durabilir, başka her yerde de. **Yerleşim** altında nerede başlayacağına ve ziyaretçinin onunla ne yapabileceğine siz karar verirsiniz:

- **Kendine ait bir yer**: küçük sayfadaki noktayı sürükleyin, iki sayıyı yazın ya da **Önizlemede yerleştir** deyip düğmenin kendisini sürükleyin. Yer, pencerenin payı olarak saklanır; bu yüzden her ekrana uyar.
- **Ziyaretçi istediği yere sürükleyebilsin**: fareyle, parmakla ya da Alt ve ok tuşlarıyla; düğmeyi, pencereyi ya da ikisini birden.
- **Bırakınca düğmenin gideceği yer**: orada kalır, bir kenara ya da bir köşeye gider.
- **Seçtiği yer ne kadar geçerli olsun**: her ziyarette, bu sekmede ya da sayfa değişene dek. Sohbetin menüsündeki **Eski yerine koy** bunu geri alır.
- **Ziyaretçi pencerenin boyutunu değiştirebilsin**: boştaki köşesinden çekerek.

Telefonda açık sohbet ekranı kaplar; orada yalnızca düğme taşınabilir.

#### Kendi logonuz

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/sdk-logo-tr-dark.gif"><img alt="Hareketli bir lamba logo olarak yüklenir, düğme büyür ve halka yayar, lamba cevapların yanında da görünür" src="../assets/sdk-logo-tr.gif"></picture>

**Logo ve düğme** altında bir resim yükleyin ya da adresini yazın. Düğmede, başlıkta ve her cevabın yanında yüzün yerine geçer.

- PNG, JPG, WebP, AVIF ve SVG kullanabilirsiniz; hareket edenleri de: GIF ya da başka bir hareketli resim, MP4 ya da WebM olarak kısa bir film. Cihazında daha az hareket isteyen kişi onu durgun görür.
- **Cevap verirkenki logo**, bot düşünürken ve yazarken başka bir resim gösterir; **Düğme için ayrı resim** düğmeye kendi resmini verir.
- **Biçimi** yuvarlak, köşesi yumuşak, kare ya da yalnızca resmin kendisi olabilir. Düğmenin boyutu ayrıca ayarlanır, yazısı olabilir; süzülebilir, halka yayabilir, zıplayabilir ya da sallanabilir.
- Classic ve Minimal gibi düğmesinde simge olan temalar bu simgeyi korur. Orada logonuzu görmek için **Sohbeti açan düğme** altında **Logonuz**'u seçin.
- Yüklenen resimler wizmoni'de durur ve API sunucusundan gelir; siteniz ona ulaşabilmelidir. Biri en çok 15 MB olabilir, ama 1 MB'ın altında kalmaya çalışın: ziyaretçi, düğmeyi görmeden önce onu indirir. Kullanılmakta olan bir resim silinemez.

### Sunucunuzdan çağrılar

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/sdk-server-tr-dark.gif"><img alt="WhatsApp ile bir telefona giden mesaj, Slack’te açılan bir talep ve bunun Python, Go ve C# kodu" src="../assets/sdk-server-tr.gif"></picture>

Her çağrının, içi örnekle dolu bir formu vardır. **Çalıştır** onu sayfanın içindeki uydurma bir wizmoni'ye gönderir: tarayıcınızdan dışarı hiçbir şey çıkmaz ve karşı tarafa ne ulaştığını, örneğin telefondaki mesajı ya da Slack'teki talebi görürsünüz. Telefon, [akışları denerken](42-whatsapp-flows.md#telefon-ekranında) gördüğünüzün aynısıdır: büyük ya da küçük, iPhone ya da Android, açık ya da koyu; seçiminiz iki yerde de geçerlidir. Yanında tam olarak bu çağrının Node.js, cURL, Python, PHP, Go, C#, Java ve Ruby kodu durur. **Örnek alabilecekleriniz** altında eksiksiz örnekler vardır.

### Gerçek botunuzu denemek

Botlarınızdan biri seçiliyken sohbeti ya da bir çağrıyı **Simülasyon** yerine **Gerçek bot** ile çalıştırabilirsiniz:

- Sohbet, botunuzla [API sunucusu](15-docker.md#api-sunucusu) üzerinden konuşur. Konuşmalar her zamanki gibi saklanır, cevaplar token harcar.
- Yalnızca okuyan bir çağrı hemen çalışır. Bir şeyi değiştiren ya da kişilere ulaşan çağrı önce onay ister ve denetim günlüğüne yazılır. Botunuzun cevabı, örneğin durduğu yerde görünür.
- Gereken anahtarları wizmoni kendisi oluşturur. Size ve bu bota aittirler, sizin yetkinizden fazlasını yapamazlar ve iki saat sonra biterler. **Ayarlar → API** onları **Simülatör** işaretiyle listeler.

### İncelemek için gerçek bir mağaza

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/sdk-acme-tr-dark.gif"><img alt="Giriş yapmış bir müşteri siparişini sorar ve bir insan ister, ekip mağazanın ekip ekranından cevaplar, wizmoni konuşmayı gösterir" src="../assets/sdk-acme-tr.gif"></picture>

**Acme**, içinde SDK olan küçük bir lamba mağazasıdır; açmanız, okumanız ve içinden kopyalamanız için yapılmıştır. Sohbeti kimin giriş yaptığını ve siparişinin nerede olduğunu bilir, yardım sayfasında sohbet sayfanın içindedir; ekip ekranı müşterilere cevap verir, WhatsApp'a ve Slack'e yazar, talep açar ve olan biteni izler. [SDK'nin deposunun](https://github.com/ChessWizard/wizmoni-sdk/tree/main/examples/acme) bir parçasıdır ve yalnızca Node.js 22.18 ya da yenisini ister.

1. SDK klasöründe `npm install` ve `npm run acme -- tr` çalıştırıp `http://localhost:4330` adresini açın. Mağaza, içindeki uydurma botla kendi başına çalışır; `-- tr` olmadan İngilizce açılır.
2. Arkasına gerçek bir bot koymak için, veritabanı ve API sunucusu kendi bilgisayarınızda olan bir wizmoni'nin klasöründe şunu çalıştırın:

   ```bash
   npm run demo:acme -- ../wizmoni-sdk --language tr
   ```

   Bu komut **Acme** projesini ve bilgi bankası, görünümü ve web sohbetiyle **Lumi** botunu açar, iki anahtar oluşturur ve onları mağazanın `.env` dosyasına yazar. Sonra mağazayı yeniden başlatın.

wizmoni'yi imajından çalıştırıyorsanız web sohbeti olan bir botu ve iki anahtarı kendiniz oluşturun, `examples/acme/.env.example` dosyasını da `.env` adıyla doldurun.

## Claude'a anlatmak

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/sdk-claude-tr-dark.gif"><img alt="Claude logo olarak bir lamba çizer, düğmeyi sağ kenara koyar, sonra pencereyi sadeleştirir" src="../assets/sdk-claude-tr.gif"></picture>

Başlamak için genel bakıştaki **Ne istediğinizi anlatın** kutusu yeter: Claude uygun bölümü ve parçayı açar, ayarlar ve adını verdiğiniz teknolojiyi seçer. Bir parçanın içinde **Claude** sekmesi, var olanın üzerinden devam eder:

- **Sitenizde sohbet** parçasında ayarları, renkleri ve metinleri değiştirir, sohbeti istediğiniz yere koyar, logo çizer ya da eklediğiniz resmi logo yapar.
- **Kendi tasarımınız** parçasında tasarımı ve stillerini yazar; yanda hemen çalışırlar.
- Sunucu parçalarında SDK çağrılarıyla eksiksiz bir program yazar ve nasıl çalıştırılacağını söyler.

Marka kılavuzunuzu, sitenizin bir resmini ya da kodunu ekleyin; Claude bunları örnek alır. Değiştirdikleri listelenir ve geri alınabilir; açık sürümde karşılığı olmayan bir şey istendiğinde bunu söyler. Anahtarlarınız, okuduklarının arasında hiçbir zaman yer almaz.

## Kodu almak

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/sdk-code-tr-dark.gif"><img alt="HTML, Next.js, Angular, WordPress ve React için kod; ardından dosyalar, bağlantı ve Claude Code metni" src="../assets/sdk-code-tr.gif"></picture>

**Kodu al**, projenizin ihtiyaç duyduğu her şeyi tek pencerede açar:

| Sekme | İçinde ne var |
|---|---|
| **Adımlar** | Sırasıyla yapılacaklar; npm, pnpm, yarn ya da bun komutuyla |
| **Dosyalar** | Okuyabileceğiniz, kopyalayabileceğiniz ya da indirebileceğiniz eksiksiz dosyalar |
| **Bağlantı** | Neyin hazır, neyin eksik olduğu: API sunucusu, bot, web sohbeti, anahtarlar ve siteniz. Değiştirme izniniz olanları burada değiştirirsiniz |
| **Claude Code için** | Projenizdeki Claude Code'a ya da başka bir kodlama aracına vereceğiniz, işin tamamını anlatan metin |

**Tümünü indir (ZIP)** dosyaları projenizdeki yollarıyla, adımları da bir okubeni dosyası olarak içerir.

| Nereye | Hangilerinin kodu var |
|---|---|
| Sayfaya ya da uygulamaya | HTML, JavaScript, TypeScript, React, Next.js, Vue.js, Nuxt, Svelte, Angular, Astro, eklenti olarak WordPress, Google Tag Manager ve web görünümü üzerinden mobil uygulamalar |
| Sunucuya | Node.js, cURL, Python, PHP, Go, C#, Java, Ruby |
| Giriş yapanı bildirmek için | Next.js, Nuxt, SvelteKit, Astro, Express, Hono, FastAPI, Laravel, Go, ASP.NET Core, Spring Boot, Ruby on Rails, WordPress |

- **… sürümünde kal** seçeneği, siz kodu değiştirene kadar sitenizi o sürümde tutar. Seçmezseniz CDN'den gelen script hep en yenisidir.
- **Script nereden yüklensin** sorusu, derleme adımı olmayan sayfalar içindir: npm'in CDN'i ya da kendi sitenizdeki bir dosya.
- **Giriş yapan kişiyi bildiren** seçimi, sunucunuza sohbete kimin yazdığını söyleyen bir adres ekler.
- Burada oluşturulan bir **gizli anahtar** yalnızca bir kez, anahtar dosyasında gösterilir. Claude Code metninde ve kayıtlı kurulumlarda hiçbir zaman yer almaz.

Kendi tasarımınızı WordPress, Google Tag Manager ve mobil uygulamalar dışında ilk satırdaki her yere koyabilirsiniz.

## Kayıtlı kurulumlar

**Kayıtlı kurulumlar**, çalışmanızı SDK'yi açabilen herkes için bir adla saklar: ayarları, kodu, botu ve hangi teknoloji için alındığını. Kurulumlarda anahtar saklanmaz; kodunda gizli anahtar bulunan bir kurulum reddedilir.

## Sürümler

| Sürüm | Nereden gelir |
|---|---|
| **Yayınlanan** | npm'den. Açtığınızda tarayıcınız sürümün üç dosyasını npm'in CDN'inden okur, yaklaşık 530 kB, ve önbelleğinde tutar |
| **wizmoni ile gelen** | Her wizmoni sürümü bir SDK sürümünü yanında getirir; bunların hepsi internet olmadan da çalışır |

Kaç sürüm olursa olsun bunların hiçbiri sunucunuzda saklanmaz.

- **Denetle**, bir sürümün vaat ettiğini gerçekten yaptığını gösterir ([Bir sürümü denetlemek](#bir-sürümü-denetlemek)).
- **İki sürümü karşılaştırın**, birinin eklediğini, değiştirdiğini ve kaldırdığını bir sitenin ya da sunucunun fark edeceği kadarıyla listeler ve bir şeyi bozabilecek olanları işaretler.

İki sonuç da, örneğin sürüm notları için, indirilebilir.

### Bir sürümü denetlemek

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/sdk-check-tr-dark.gif"><img alt="Bir sürüm adım adım denetlenir: bölümleri duyurulur, bir imleç sohbeti açıp kapatır, sonuç bütün denetimlerin geçtiğini söyler" src="../assets/sdk-check-tr.gif"></picture>

Sürüm, vaat ettiği her şeyi ziyaretçinin göreceği sayfanın üzerinde adım adım yapar: tüm temalar, yerleşimler ve diller, sürükleme, logo, gönderme, akış, dosyalar, kopan bağlantı, klavye, kontrast ve sunucunun her çağrısı. Her bölüm neyle ilgili olduğunu söyleyerek başlar, bir imleç nereye basıldığını gösterir, yandaki liste geçenlerle dolar.

- Hızı **Yavaş**, **Normal** ve **Hızlı** belirler; normal hızda yaklaşık beş dakika sürer. **Duraklat** ile istediğiniz yerde durup yakından bakabilirsiniz.
- **Sonucu hemen göster**, kalanını saniyeler içinde yapar. Denetimler aynıdır, yalnızca izlemesi atlanır.
- Sonunda bir bölümün yanındaki **▶**, o bölümü yeniden gösterir.
- Sürüm ortada cevap vermeyi bırakırsa sonuç nereye kadar gelindiğini söyler; **Kalanları denetle** oradan sürdürür.

## Gereken izinler

| Şunun için | Şu gerekir |
|---|---|
| Her şeyi denemek ve kodu almak | **SDK**, görüntüleme |
| Kurulum kaydetmek, Claude'u kullanmak | **SDK**, işlem yapma |
| **Botlar** bölümünde kendi botlarınızı seçmek | **Botlar**, görüntüleme |
| Gerçek botla konuşmak ve gerçek çağrı göndermek | SDK altında **Simülatörde gerçek bot**, Botlar altında **Gerçek test** |
| Web sohbetini açmak ya da görünümü bota kaydetmek | Botlar altında **Kanallar** |
| Anahtar oluşturmak ve sitelere izin vermek | Botlar altında **API anahtarları** |

Varsayılan olarak sahipler ve yöneticiler hepsine sahiptir. Geliştiriciler SDK'de işlem yapar, izleyiciler görüntüler; ikisi de botlarınızı görmez. Editörler ve destek SDK'yi görmez. Her izin tek başına ayarlanabilir ([Tek tek yetkiler](12-settings-security.md#tek-tek-yetkiler)).

## Nasıl korunur

- Bir sürüm kapalı bir çerçevede çalışır. İstek gönderemez, ne konsolu ne de oturumunuzu görür; yalnızca adını verdiğiniz resimleri, yazı tiplerini ve stilleri yükler. Gerçek bir botla konsol yalnızca bu sohbetin isteklerini API sunucunuza iletir, başka bir şey iletmez.
- Yayınlanan dosyalar, CDN'in onlar için listelediği sağlama değeriyle karşılaştırılır.
- Tarayıcınız sürümler için `data.jsdelivr.com` ve `cdn.jsdelivr.net` adreslerine, onlar cevap vermezse `unpkg.com` adresine sorar; çerez göndermeden ve yalnızca SDK açıkken.

## Bir şey çalışmadığında

| Gördüğünüz | Yapılacak |
|---|---|
| *Yayınlanan sürümlerin listesi okunamadı* | Tarayıcınız `data.jsdelivr.com` adresine ulaşamıyor; bir güvenlik duvarı ya da reklam engelleyici araya girmiş olabilir. wizmoni ile gelen sürüm onsuz da çalışır |
| *… sürümü bu wizmoni'den yeni* | wizmoni'yi güncelleyin |
| *API çalışmıyor* | API sunucusunu başlatın ([Başlarken](47-api-sdk.md#başlarken)) |
| Yüklediğiniz bir resim sitenizde görünmüyor | Sayfa onu API sunucusunun adresinden yükler. Sitenizde Content-Security-Policy varsa bu adrese `img-src` altında, bir film için `media-src` altında izin verin |
| Düğme koyduğunuz yerde değil | Biri onu bu tarayıcıda sürüklemiş; onun seçtiği yer önce gelir. Sohbetin menüsündeki **Eski yerine koy** bunu geri alır |
| *Bu bot yalnızca giriş yapanlara cevap verir* | Önce **Ya şöyle olursa … → Ziyaretçi giriş yapsın** seçeneğini kullanın |
| Gerçek bot sohbette cevap vermiyor | Tarayıcınızın API sunucusuna ulaşması gerekir. **Ayarlar → API → Adresi dene** bunu söyler |

<!-- foot -->
← Önceki: [Google Cloud, AWS ve Azure](48-clouds.md) · [Dokümantasyon](README.md)
<!-- /foot -->

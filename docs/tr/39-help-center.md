<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/39-help-center.md)
<!-- /nav -->

# Yardım merkezi

Her projenin **yardım merkezleri** olabilir: ürünün kılavuzunu, sıkça sorulan soruları, bilinen sorunları çözümleriyle ve hata kodlarını her biri için ne yapılacağıyla birlikte barındıran, kendine ait herkese açık siteler. Bir proje her biri tek bir amaca yönelik birden fazla yardım merkezi çalıştırabilir; örneğin biri müşteriler, biri API'nizi kullanan ekipler için. Her biri panelden küçük bir CMS gibi yazılır ve yayımlanır, aynı anda birden fazla dilde sunulabilir, kendi adres düzeniyle kendi alan adlarında çalışabilir; Claude onu kurabilir, sayfalarını yazıp çevirebilir ve destek botları müşterilere buradan cevap verir. Amaç, destek ekibinin aksi halde elle cevaplayacağı her şeydir; iç dokümantasyon için değildir.

## Projenin yardım merkezleri

Projenin menüsünden **Yardım merkezi**'ni açtığınızda projenin yardım merkezleri kart olarak görünür: başlık, amaç, diller, kaç sayfanın yayında olduğu, alan adları ve herkese açık olup olmadığı. **Yeni yardım merkezi** bir tane oluşturur: **Boş başla** (bir başlık, bir adres ve varsayılan dil yeterlidir) ya da **Claude ile kur** ([Claude ile oluşturmak](#claude-ile-oluşturmak)). Kartın menüsü herkese açık siteyi açar, yardım merkezini yukarı ya da aşağı taşır, **Çoğalt**ır ya da siler. Çoğaltmak ayarları, sözlüğü, bölümleri, sayfaları ve çevirileri yeni bir başlık ve adresle kopyalar; kopya kapalı başlar, içindeki her sayfa taslaktır ve alan adı yoktur. Bir projenin en fazla 20 yardım merkezi olabilir. Sıra destek botları için önemlidir: iki yardım merkezinde aynı adreste bir sayfa varsa bot önce ilk sıradakini okur.

Her yardım merkezi **İçerik**, **Diller**, **Alan adları ve yönlendirme**, **Claude ile oluştur** ve **Ayarlar** sekmeleriyle açılır. **Ayarlar**'daki **Amaç** yardım merkezinin kimin için olduğunu söyler; kartında görünür, Claude yazarken kullanır, destek botları da bir soru için doğru yardım merkezini seçmekte bunu görür.

Yardım merkezi kapalı başlar; sayfalar hazır olduğunda **Ayarlar**'dan açın. O zamana kadar ekip sayfaları yazabilir, yayımlayabilir ve önizleyebilir, ama ziyaretçiler ve destek botları hiçbir şey görmez.

Sayfa yazmak, çevirmek ve sözlük projede işletme (operate) yetkisi ister; yardım merkezi oluşturmak, çoğaltmak, sıralamak ve silmek, ayarları, alan adları ve adres düzeni yapılandırma (configure) yetkisi ister.

## Bölümler ve sayfalar

Sayfalar Başlarken, Mesaj gönderme, Sorunlar, Faturalama gibi **bölümlerde** toplanır; her bölümün bir başlığı, kısa bir açıklaması ve bir simgesi vardır, bölümler ve sayfalar yukarı ve aşağı taşınabilir. Bir sayfa bölümsüz de kalabilir. Her sayfanın bir türü vardır:

| Tür | Ne için |
|---|---|
| Kılavuz | Bir işin adım adım nasıl yapılacağı |
| SSS | Müşterilerin sık sorduğu sorular ve cevapları |
| Sorun giderme | Bir belirti, ardından olasılık sırasıyla nedenleri ve çözümleri |
| Hata kodları | Hata kodları; anlamı, nedeni ve ne yapılacağı |

Bir sayfanın ayrıca bir adresi (bağlantısının son kısmı), başlığın altında ve arama sonuçlarında görünen tek satırlık bir özeti ve etiketleri vardır: hata kodları gibi, insanların arayabileceği kelimeler. **Özel alan adlarındaki adres** isteğe bağlı olarak sayfaya `rehber/kurulum` gibi farklı, daha derin bir adres verir ([Alan adları ve yönlendirme](#alan-adları-ve-yönlendirme)).

**Yeni sayfa** ilk sürümü Claude'a da yazdırabilir: **İlk sürümü Claude yazsın**'ı işaretleyin, sayfayı anlatın ve **Şu dillere de çevir** altında hemen çevrilmesi gereken dilleri seçin. Sayfa ve çevirileri taslak olarak kaydedilir.

## Sayfa yazmak

Düzenleyici sayfanın kaynağını canlı önizlemenin yanında gösterir; **Yaz** ve **Önizleme** yalnızca bir tarafı gösterir. Sayfalar birkaç bileşen eklenmiş Markdown'dır ve **Bileşen ekle** çubuğu bunları sizin yerinize ekler:

| Bileşen | Yazılışı |
|---|---|
| Bilgi kutuları | `:::note`, `:::tip`, `:::info`, `:::warning` ya da `:::danger`, aynı satırda isteğe bağlı bir başlık, `:::` ile kapanır |
| Adımlar | `:::steps`, ardından her adım bir `### Adım başlığı` satırı ve metni, `:::` ile kapanır |
| Soru | `:::faq Soru?`, cevap, ardından `:::`; katlanmış gösterilir |
| Sekmeler | `:::tabs`, ardından her biri içeriğiyle `@tab Ad` satırları, `:::` ile kapanır |
| Kartlar | `:::cards`, ardından `- [Başlık](sayfa-adresi) — kısa bir açıklama` satırları, `:::` ile kapanır |
| Hata kodu | `:::error KOD Kısa anlamı`, ardından anlamı, nedenleri ve ne yapılacağı, `:::` ile kapanır |

Başlıklar (`##`, `###`), listeler, tablolar, kopyalama düğmeli kod blokları, alıntılar, görseller (`![metin](https://…)`) ve bağlantılar Markdown'daki gibi çalışır. `[metin](sayfa-adresi)` ya da `[metin](sayfa-adresi#baslik)` yardım merkezinin başka bir sayfasına bağlanır; **Sayfaya bağlantı…** bir tane ekler, önizleme de hiçbir sayfanın sahip olmadığı bir adrese giden bağlantıyı işaretler. Bağlantılar yardım merkezinin adres düzenine uyar; böylece her alan adında ve her dilde çalışmaya devam eder. Hata blokları kendi çapalarını alır, böylece bir bağlantı tek bir kodu gösterebilir; bu bloklar sayfanın içindekiler listesinde de görünür.

**Taslağı kaydet** (ya da Cmd/Ctrl+S) yayındaki sayfaya dokunmadan değişikliklerinizi saklar. **Yayımla** o anki sürümü herkese açar; bundan sonra sayfa, siz **Değişiklikleri yayımla**'ya basana kadar **Yayımlanmamış değişiklik** gösterir, **Yayından kaldır** ise taslağı koruyarak sayfayı siteden çeker. Sayfa listesindeki **Tümünü yayımla** içeriği olan her taslağı ve yayımlanmamış değişikliği olan her sayfayı tek seferde yayımlar. Yayındaki bir sayfanın adresini değiştirmek eski adrese giden bağlantıları bozar; bunun için **Alan adları ve yönlendirme**'de bir yönlendirme ekleyin.

## Diller

Yardım merkezi aynı anda birden fazla dilde sunulabilir. **Ayarlar → Diller**'de bir **Varsayılan dil** ve **Diğer diller** seçin: Türkçe, İngilizce, Almanca, Fransızca, İspanyolca, İtalyanca, Portekizce, Felemenkçe, Rusça ve Arapça. Sayfalar önce varsayılan dilde yazılır ve site bu dilde açılır. Aynı panelde her diğer dil için sitenin başlığını, açıklamasını, üst menü bağlantılarının etiketlerini ve iletişim düğmesinin metnini yazarsınız; boş bıraktıklarınızda varsayılan dildeki metin görünür. Bölümlerin başlık ve açıklamaları da bölümü düzenlerken **Diğer dillerde** altında her dil için ayrı yazılır.

**Her çevirinin durumu.** Her sayfanın her dilde dört durumdan biri vardır:

| Durum | Anlamı |
|---|---|
| Eksik | Bu dilde henüz metin yok |
| Taslak | Yazılmış ama bu dilde yayımlanmamış |
| Yayında | Bu dilde yayında ve varsayılan dilin güncel metninden yapılmış |
| Güncel değil | Varsayılan dildeki sayfa, bu çeviri yazıldıktan ya da en son kontrol edildikten sonra değişti |

Varsayılan dildeki sayfanın başlığı, özeti, etiketleri ya da metni değiştiği anda çeviri, yayında olsun olmasın, güncel değil olarak işaretlenir; güncel olmayan bir çeviri siz yerine yenisini koyana kadar yayında kalır. Değişiklik yeni bir çeviri gerektirmiyorsa, örneğin bir yazım hatası düzeltmesiyse, **Güncel olarak işaretle** durumu temizler. Her dilin site metinleri ve bölüm adları da aynı şekilde güncel değil olarak işaretlenir.

**Bir sayfayı çevirmek.** Düzenleyicinin üstündeki dil sekmeleri her dilin durumunu gösterir. Bir dilin sekmesinde sayfayı o dilde yazarsınız; varsayılan dilin metninden başlamak için **… metni kopyala**'yı, çeviriyi Claude'a yaptırmak için **Claude ile çevir**'i kullanın; **… sayfayı yanında göster** varsayılan dildeki sayfayı düzenleyicinin yanına koyar, böylece ikisini paragraf paragraf karşılaştırabilirsiniz. İkisi de metni düzenleyiciye getirir; siz kaydedip yayımlayana kadar hiçbir şey değişmez. Bölüm, tür ve adres varsayılan dilde belirlenir; **… adresi** altında bir dilin sayfa için `/de/erste-schritte` gibi kendi adresi olabilir, boş bırakılırsa sayfanın kendi adresi kullanılır. Başlık, özet, etiketler ve metin her dilde ayrıdır. Her dil ayrı kaydedilir, yayımlanır ve yayından kaldırılır; **Bu çeviriyi sil** yalnızca o dilin metnini siler.

**Diller sekmesi** her sayfayı her dile karşı bir durum tablosu olarak gösterir; ilk satır site metinleridir. Tabloyu duruma (eksik, güncel değil, taslak) ya da dile göre süzün, hücreleri, satırları ya da sütunları seçin ve seçime toplu işlem uygulayın: **Taslakları yayımla** seçili taslakları yayımlar, **Güncel olarak işaretle** güncel değil durumlarını temizler. Bir hücreye basmak o dilin düzenleyicisini açar.

**Toplu çeviri.** Diller sekmesindeki **Claude ile çevir** tüm yardım merkezini, bir bölümü ya da seçili hücreleri seçilen dillere çevirir: yalnızca eksik çevirileri, yalnızca güncel olmayanları ya da ikisini birden; isterseniz yardım merkezinin başlığını, açıklamasını, bağlantı adlarını ve bölüm adlarını da. Aynı anda üç çeviri yapılır ve ilerleme dil dil gösterilir; durdurabilirsiniz, biten çeviriler kalır. **Çevirileri hemen yayımla**'yı seçmediğiniz sürece çeviriler gözden geçirmeniz için taslak olarak kaydedilir. Her çeviri ayrı bir Claude çalıştırmasıdır ve **Analizler** altında listelenir.

**Sözlük.** Diller sekmesindeki sözlük, ifadeleri sayfalar ve diller arasında tutarlı tutar. Varsayılan dildeki bir **Terim** her dilde karşılığını ve isteğe bağlı bir **Claude için not** alır; **Asla çevrilmesin** her dilde olduğu gibi yazılan ürün adlarını ve diğer sözcükleri listeler. Claude her çeviride sözlüğe uyar; çeviriyi elle yazan da sözlüğe buradan bakabilir.

**Okurlar ne görür.** Sitenin üst köşesindeki dil seçici okuru aynı sayfanın diğer dildeki adresine götürür; sitenin düğmeleri ve etiketleri de o dilde görünür. Bir sayfa o dilde henüz yayımlanmadıysa site onu varsayılan dilde, bu dilde henüz olmadığını söyleyen kısa bir notla gösterir. Arama her dilde o dildeki sayfaları, çevrilmemiş sayfaların da varsayılan dildeki metnini arar. Arapça sayfalar sağdan sola gösterilir. Arama motorlarına her dilin adresi `hreflang` ile bildirilir.

**Adresler.** Varsayılan adres düzeninde varsayılan dil önek almaz; diğer diller kodlarıyla başlar:

| | Varsayılan dil | Diğer bir dil (ör. İngilizce) |
|---|---|---|
| Ana sayfa | `/help/<adres>` | `/help/<adres>/en` |
| Sayfa | `/help/<adres>/<sayfa>` | `/help/<adres>/en/<sayfa>` |
| Arama | `/help/<adres>/search` | `/help/<adres>/en/search` |

Varsayılan dilin koduyla açılan bir adres (ör. `/help/<adres>/tr/<sayfa>`) kalıcı olarak öneksiz adrese yönlenir; sunulmayan bir dilin adresi bulunamadı döner. Düzen değiştirilebilir; kendi alan adında aynı adresler `/help/<adres>` olmadan çalışır (bkz. [Alan adları ve yönlendirme](#alan-adları-ve-yönlendirme)). Bu yüzden arama adresi ve dil kodları (`en`, `de`, `ar` gibi) sayfa adresi olamaz.

**Varsayılan dili değiştirmek.** Diğer dillerden birini varsayılan yapıp kaydettiğinizde sayfaların o dildeki sürümleri varsayılan olur, önceki varsayılan dildeki metinler çeviri olarak saklanır ve o dil diğer dillere eklenir; hiçbir içerik kaybolmaz. O dilde sürümü olmayan sayfalar siz çevirene kadar mevcut metinleriyle kalır. Bir dili diğer dillerden çıkarmak onu siteden gizler, çevirilerini silmez.

## Herkese açık site

Sitede bloklardan oluşan bir ana sayfa (varsayılan olarak bir arama kutusu ve kart olarak bölümler, bkz. [Tasarım stüdyosu](#tasarım-stüdyosu)); bölüm menüsü, sayfanın içindekiler listesi, önceki ve sonraki sayfalar ve bir iletişim kutusuyla sayfa görünümü; bir de arama sayfası vardır. Sayfalar adreste bölümlerinin altında duruyorsa her bölümün sayfalarını listeleyen kendi sayfası da olur. Arama, yayımlanmış her sayfanın başlığını, özetini, etiketlerini, hata kodlarını ve metnini kapsar; büyük-küçük harfe ve Türkçe karakterlere takılmaz (`iletim` `İLETİM`'i bulur) ve eşleşen kelimeleri vurgular. Tasarımı birini sabitlemediyse site ziyaretçinin açık ya da koyu tema tercihine uyar ve telefonda da çalışır.

**Ayarlar**'da:

- **Amaç** yardım merkezinin kimin için olduğunu söyler ([Projenin yardım merkezleri](#projenin-yardım-merkezleri)).
- **Diller** varsayılan dili ve diğer dilleri seçer; sitenin düğmeleri ve etiketleri her dilde o dilde görünür. Bkz. [Diller](#diller).
- **Vurgu rengi**, **Tasarım** sekmesinde bir tasarım kaydedilene kadar bağlantıları, düğmeleri ve vurguları renklendirir; sonrasında tasarımın paleti kullanılır.
- **Üst menü ve iletişim** üst menüye ürününüz ya da durum sayfanız gibi en fazla dört bağlantı ve üst menüde ve her sayfanın sonunda görünen bir iletişim düğmesi ekler.
- **Arama motorlarından yardım merkezini dizine eklememelerini iste** varsayılan olarak kapalıdır; böylece yayımlanan sayfalar arama motorlarından bulunabilir. Yardım merkezini arama sonuçlarının dışında tutmak için açın. Arama sonucu sayfaları hiçbir zaman dizine eklenmez.

## Tasarım stüdyosu

**Tasarım** sekmesi (yardım merkezini yapılandırabilenler için) herkese açık sitenin renklerin ötesinde nasıl göründüğünü belirler: sayfanın her parçasının görünümü, ana sayfanın blokları ve sıraları. **Kaydet**'e basmadan hiçbir şey siteye yansımaz; o zamana kadar site kayıtlı tasarımı kullanır ve bir etiket kaydedilmemiş değişiklikler olduğunu söyler. Hiç tasarlanmamış bir yardım merkezi, vurgu rengiyle **Klasik** tema gibi görünür.

Stüdyo üç sütundan oluşur (dar ekranlarda alt alta):

- Solda **temalar, bileşenler ve bloklar**. **Temalar** hazır görünümlerdir: Klasik (varsayılan), Sade, Gece yarısı, Samimi, Kurumsal ve Dokümantasyon. Birini seçmek renkleri, yazı tiplerini ve bileşen görünümlerini değiştirir; **Tema değiştirirken ana sayfa bloklarımı koru** bloklarınızı ve metinlerini korur, aksi halde temanın kendi blokları gelir. Özel CSS her zaman korunur. **Bileşenler** her parçanın seçeneklerini küçük bir çizimle gösterir: üst bar, giriş alanı, arama kutusu, bölümler, sayfa listeleri, makale sayfası, bilgi kutuları, butonlar ve alt bilgi. **Ana sayfa blokları** ana sayfayı yukarıdan aşağıya listeler: bir bloğu taşımak için sürükleyin ya da tutamağına odaklanıp ok tuşlarını kullanın (yukarı ve aşağı düğmeleri de aynı işi yapar); gözle gizleyin, çöp kutusuyla kaldırın, **Blok ekle** ile yenilerini ekleyin: giriş alanı, arama, bölümler, popüler makaleler, son güncellenenler, soru ve cevaplar, duyuru, metin, bağlantılar ve iletişim. Bir ana sayfada en fazla 30 blok olabilir.
- Ortada **önizleme**, taslağınızla ana sayfayı ya da bir makaleyi yardım merkezinin gerçek bölüm ve sayfalarıyla, taslaklar dahil gösterir (henüz metni olan sayfa yoksa örnek bir makale). Açık ve koyu, masaüstü, tablet ve telefon genişlikleri ve yardım merkezinin dilleri arasında geçiş yapabilirsiniz. Önizlemedeki bağlantılar bir şey yapmaz; düzenlemek için bir bloğa tıklayın.
- Sağda **denetçi** seçili olanı düzenler: renk modu (açık, koyu ya da okuyucuya geçiş düğmesi sunan otomatik), açık ve koyu paletler renk renk, yazı tipleri, yazı boyutu, köşeler, boşluklar, gölgeler ve makale genişliği; yapışkan üst bar, bölüm sütun sayısı ya da makalenin içindekiler listesi gibi bir bileşenin seçenekleri; ya da bir bloğun yardım merkezinin her dilindeki başlığı ve metni, kaç sayfa gösterdiği, sayfaların hangi bölümden geldiği, rengi ve bağlantıları. Boş bırakılan blok başlığı her dilin hazır ifadesini kullanır. Kod düğmesi **Özel CSS**'i açar; bu yalnızca bu yardım sitesine uygulanır, kaydederken `@import`, betikler ve `https` dışındaki adresler çıkarılır.

**Geri al** ve **Yinele** (metin alanları dışında Ctrl/⌘+Z ve Shift+Ctrl/⌘+Z) sayfa açıldığından beri yapılan değişiklikler arasında gezinir, **Vazgeç** kayıtlı tasarıma döner, **Varsayılana dön** kayıtlı tasarımı siler ve site Klasik temaya geri döner.

**Claude ile tasarla** bir anlatım alır, örneğin *bir banka için sakin ve güven veren, lacivert ve altın renkleri, tırnaklı başlıklar, en üstte yeni mobil uygulama hakkında bir duyuru*, ve eksiksiz bir tasarım önerir: paletler, yazı tipleri, bileşen görünümleri, yardım merkezinin dillerinde metinleriyle bloklar ve gerekirse biraz CSS. Mevcut taslaktan ya da sıfırdan başlayabilir. Öneri önce önizlemede görünür; **Taslağa uygula** onu taslağa koyar, orada değiştirilebilir ve yine kaydedilmesi gerekir; **Öneriyi at** onu bırakır. Yardım merkezinin Claude ayarlarını kullanır ([Claude ile oluşturmak](#claude-ile-oluşturmak)) ve her çalışma projenin analizleri arasında görünür.

Kaydetme, tema uygulama, sıfırlama ve Claude'a sorma denetim kaydına yazılır. Bir yardım merkezini çoğaltmak tasarımını da kopyalar.

## Alan adları ve yönlendirme

Her yardım merkezi konsol adresinde, `/help/<adres>` yolunda cevap verir. **Alan adları ve yönlendirme** sekmesinde kendi alan adlarını ve kendi adres düzenini de alabilir.

### Özel alan adı

Yardım merkezi, durum sayfasında olduğu gibi `yardim.ornek.com` gibi kendi alan adlarında sunulabilir: alan adının DNS kaydını wizmoni'nin önündeki sunucuya yönlendirin, ters vekil sunucuda (reverse proxy) TLS sertifikasıyla ve `Host` başlığını koruyarak sunun, **Alan adı ekle**'yi seçin ve **Kontrol et**'e basın. Kontrol, alan adının bu wizmoni'ye ulaştığını kanıtlar ve onu **Doğrulandı** olarak işaretler. Bir yardım merkezinin en fazla 10 alan adı olabilir; ilk eklenen **Birincil**dir, **Birincil yap** bunu değiştirir. wizmoni'nin verdiği bağlantılar, yani konsoldaki site adresi, botların bağlantıları ve arama motorları için `canonical` ve `hreflang` adresleri, birincil doğrulanmış alan adını; henüz doğrulanmış alan adı yoksa konsol adresini kullanır. Yardım merkezi açıkken bir alan adı eklendiği anda cevap vermeye başlar, böylece kontrol edilebilir.

Kendi alan adında yardım merkezi kökten cevap verir (`/`, `/<sayfa>`, `/search`); diğer diller kodlarıyla başlar (`/en`, `/en/<sayfa>`, `/en/search`) ve konsoldan hiçbir şey sunulmaz. Bir alan adı yalnızca tek bir durum sayfasına, paylaşılmış panoya ya da yardım merkezine ait olabilir ve hiçbir zaman konsolun kendi adresi olamaz. DNS ve ters vekil adımları için [Durum sayfası](33-status-page-oncall.md)'na bakın.

### Adres düzeni

**Adreste diller** dillerin nasıl görüneceğini seçer:

| Seçenek | Örnek |
|---|---|
| Diğer dillere önek | `/kurulum`, `/de/kurulum` |
| Her dile önek | `/tr/kurulum`, `/de/kurulum`; dilsiz bir adres varsayılan dile yönlenir |
| Her dile bir alan adı | `yardim.ornek.com/kurulum`, `hilfe.ornek.com/kurulum`; her alan adına bir **Alan adının dili** verilir |

Her dile bir alan adı seçildiğinde bir dile bağlı alan adı o dili öneksiz sunar ve başka bir dile giden bağlantılar o dilin alan adına gider; kendi alan adı olmayan bir dil diğer alan adlarında önek kullanır.

**Adreste sayfalar** **Düz** (`/kurulum`) ya da **Bölümü altında** (`/baslarken/kurulum`; `/baslarken` bölümün sayfalarını listeler) seçeneklerinden birini seçer. Bir sayfanın **Özel alan adlarındaki adres**i ikisinin de yerine geçer ve `rehber/ayarlar/kurulum` gibi birkaç parçalı olabilir; bir dilin kendi adresi de o dil için bunun yerine geçer. **Arama adresi** `/search` adresini örneğin `/ara` olarak değiştirir. **Temel yol** yardım merkezini ortak bir alan adında `/docs` gibi bir klasör altında sunar.

Konsol adresi de aynı düzene uyar; yalnızca temel yol ve dile göre alan adları orada kullanılmaz. Sekme birincil alan adındaki örnek adresleri gösterir ve iki sayfanın aynı adreste olması ya da bir sayfanın arama adresinde durması gibi çakışan adresler için uyarır.

**Yönlendirmeler** eski adresleri yenilerine gönderir; örneğin başka bir dokümantasyon sitesinden taşındıktan sonra. **Nereden** temel yoldan sonraki bir yoldur, **Nereye** yardım merkezinde bir yol ya da tam bir `https://` adresidir; **Kalıcı** tarayıcılara ve arama motorlarına taşınmanın kalıcı olduğunu söyler, aksi halde yönlendirme geçicidir. Yönlendirmeler özel alan adlarında ve konsol adresinde çalışır.

## Claude ile oluşturmak

**Claude ile kur** (**Yeni yardım merkezi**'nden ya da mevcut bir yardım merkezinin **Claude ile oluştur** sekmesindeki **Kurulumu yeniden düzenle**'den) verdiklerinizden bütün bir yardım merkezi tasarlar: nasıl olması gerektiğini anlatın ve mevcut dokümantasyon, destek notları, sık gelen talepler ya da bir hata kodu tablosu gibi kaynak metinleri yapıştırın. Claude başlığı, adresi, amacı, dilleri, adres düzenini, adını verdiyseniz alan adlarını ve her birinin ilk taslağı ve adresiyle birlikte bölümleri ve sayfaları önerir. Öneride her şey hâlâ düzenlenebilir, işareti kaldırılan parçalar dışarıda bırakılır. Yeni bir yardım merkezi kapalı olarak ve her sayfası taslak halinde oluşturulur; mevcut birinde ayarlar güncellenir, yeni sayfalar taslak olarak eklenir ve hiçbir mevcut sayfanın yerine yazılmaz. Başka bir yerde kullanılan bir alan adı atlanır ve listelenir.

**Claude ile oluştur** sekmesindeki **Sayfa ekle** yalnızca sayfaları planlar: Claude varsayılan dilde bölümler ve sayfalar önerir, her birinin ilk taslağıyla; istemediklerinizin işaretini kaldırın ve kalanları taslak olarak **ekleyin**. Yardım merkezinde zaten sayfalar varsa Claude yalnızca eksik olanları önerir.

Düzenleyicide **Claude ile yaz** açık sayfayı talimatlarınızdan yazar (**Sayfayı yaz**) ya da mevcut içeriği iyileştirir (**Sayfayı iyileştir**); sonuç sayfanın yanında gösterilir ve ancak **Düzenleyicide kullan**'ı seçtiğinizde, yine taslak olarak düzenleyiciye geçer. Bir dilin sekmesindeyken Claude o dilde yazar; **Claude ile çevir** de varsayılan dildeki sayfayı sözlüğe uyarak o dile çevirir.

Claude yalnızca isteğinizi, yapıştırdığınız kaynak metni ve yardım merkezinin kendi başlıklarını, amacını ve sözlüğünü alır: kaynaklar, metrikler, loglar ya da başka proje verileri gönderilmez. Claude'a yalnızca verilen bilgileri kullanması, eksik bilgileri `[doldurulacak: günlük gönderim limiti]` gibi görünür bir yer tutucuyla işaretlemesi ve iç ayrıntıları dışarıda bırakması söylenir; yine de her sayfayı yayımlamadan önce okuyun. Model ve efor Claude ayarlarındaki **Yardım merkezi yazımı** sürecinden gelir ve her çalıştırma **Analizler** altında listelenir.

## Destek botları

Bir bota **Erişim** sekmesinde **Yardım merkezi** bilgisini verin; bot projenin açık olan her yardım merkezinin yayımlanmış sayfalarında arama yapabilir, ihtiyaç duyduklarını okuyabilir, sonra bunlardan cevap verir, adımlarını ve önerilerini izler ve sayfanın adresini paylaşır. Projede birden fazla yardım merkezi varsa bot her birinin amacını görür, her sonuç kendi yardım merkezinin adını taşır ve bot bir sayfayı `<yardım merkezi>/<sayfa>` biçiminde açabilir. Yalnızca yayımlamayı seçtiğiniz içeriği barındırdığı için müşteri botları da okuyabilir; hazır erişim düzeylerinin hepsi yardım merkezini içerir. Bot sayfaları soranın dilinde okur: o dilde yayımlanmış bir sürüm varsa onu, yoksa varsayılan dildeki sayfayı kullanır; cevabı botun dil ayarına göre verir. Verdiği adresler yardım merkezinin birincil doğrulanmış alan adını ve adres düzenini kullanır. Taslaklar, yayımlanmamış değişiklikler ve kapalı yardım merkezleri hiçbir zaman bota sunulmaz. Bkz. [Botlar](38-bots.md#erişim-projeler-ve-botun-okuyabildikleri).

<!-- foot -->
← Önceki: [Botlar](38-bots.md) · [Dokümantasyon](README.md) · Sonraki: [Anlamsal arama](40-semantic-search.md) →
<!-- /foot -->

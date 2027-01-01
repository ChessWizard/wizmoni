<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/38-bots.md)
<!-- /nav -->

# Botlar

**Botlar**, ekibinizin belirli bir iş için kurduğu asistanlardır: her birinin kendi adı, rolü, bilgi bankası ve proje erişimi vardır ve insanlara kendi sitenizde, Slack'te, WhatsApp'ta ve Google Meet'te tam olarak verdiğiniz erişimle cevap verir. Bir bot ekibin teknik sorularını cevaplarken bir başkası müşterilere herkese açık durum sayfasından cevap verip yardımcı olamadığında konuşmayı bir kişiye devredebilir. Her konuşma saklanır; ne sorulduğunu ve botun ne cevap verdiğini okuyabilirsiniz. **Botlar** bölümünü kimin gördüğü ve orada neler yapabildiği [yetkilerine](12-settings-security.md#roller-ve-izinler) bağlıdır: varsayılan olarak sahipler ve yöneticiler her şeyi, destek konuşmaları görür.

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/bots-tr-dark.gif"><img alt="Anlatarak kurulan bir bot, okuyabildiği veriler ve denenen bir WhatsApp akışı" src="../assets/bots-tr.gif"></picture>

## Botlar bölümü

Yan menüdeki **Botlar** her botu bir kart olarak listeler: açık olup olmadığı, kanalları ve durumları, bugünkü mesajları ve günlük sınırı, son 7 gündeki konuşmaları ve kaçının ekibi beklediği.

Bir botun sayfasında on sekme vardır: **Genel bakış** (rakamlar, kurulum listesi, kanalları, bir deneme sohbeti ve son konuşmalar), **Kimlik ve davranış**, **Claude**, **Akışlar** (WhatsApp'ta adım adım yönlendirilen konuşmalar, bkz. [WhatsApp akışları](42-whatsapp-flows.md)), **Erişim**, **Bilgi bankası**, **Kaynaklar**, **Kanallar**, **Konuşmalar** ve **Toplantılar**. **Kopyala**, botu erişimi, bilgi bankası ve (taslak olarak) akışlarıyla, kanalları olmadan ve kapalı olarak çoğaltır; **Dışa aktar** onu dosya olarak kaydeder ([Botu yedeklemek ve taşımak](#botu-yedeklemek-ve-taşımak)); **Kapat** botun her yerde cevap vermesini bir anda durdurur.

## Bot oluşturmak

**Yeni bot** üç başlangıç yolu sunar: Claude'a anlatmak, kendiniz doldurmak ya da [dosyadan](#botu-yedeklemek-ve-taşımak) almak. Hangisini seçerseniz seçin her ayar sonradan değiştirilebilir ve siz bir kanal bağlayana kadar bot kimseyle konuşmaz.

### Claude'a anlatmak

Botun kiminle konuşacağını, ne yapacağını, ne yapmayacağını ve hangi dilleri konuşacağını kendi cümlelerinizle yazın ya da dört örnekten biriyle başlayın. SSS ya da iade koşulları gibi bir kaynak metin yapıştırabilir; belge, PDF ve görsel ekleyebilirsiniz ([Dosyalar](11-assistant.md#dosyalar-grafikler-ve-çizimler)).

**Taslağı hazırla** bütün ayarları doldurulmuş olarak getirir: ad, amaç, kiminle konuştuğu, rol metni, üslup, diller, karşılama, ekibe devretme, kaçınılacak konular, okuyabileceği projeler ve her birindeki erişimi, hangi kanallar için düşünüldüğü ve metninizden çıkarılan bilgi kayıtları. Sonra:

1. **İnceleyin ve düzeltin.** Taslağın her yeri olduğu yerde değiştirilebilir.
2. **Claude'un sorularını yanıtlayın.** Açıklamanızın açık bıraktığı noktalarda en çok dört soru sorar; isterseniz başka neyin değişeceğini de yazabilirsiniz. **Taslağı güncelle** yalnızca istediğinizi değiştirir, kendi düzeltmelerinizi korur ve neyi değiştirdiğini listeler.
3. **Botu oluşturun.** O zamana kadar ortada bir bot yoktur.

Şöyle bir açıklama yeter: *"Online mağazamızın müşterilerine WhatsApp'tan cevap verecek bir destek botu istiyorum. Kargo, iade ve ödeme sorularına kısa ve kibar cevap versin; Türkçe ve İngilizce konuşsun. İndirim pazarlığı yapmasın. Cevabını bilmediğinde konuşmayı ekibimize aktarsın."*

Taslağın yapabildikleri ve yapamadıkları:

- Müşterilerle konuşan bir bot her zaman herkese açık erişim alır ve yalnızca okur. Ekiple konuşan bir bot, yalnızca siz isterseniz değişiklik önerir.
- Bir bota proje erişimini yalnızca bir sahip ya da yönetici verebilir; başkasının taslağında proje olmaz.
- Bilgi kayıtları yalnızca yazdıklarınızdan ve kaynak metinden çıkarılır. Claude fiyat, adres ya da politika uydurmaz.
- Claude yazdıklarınızı, botlarınızın adlarını ve sahiplerle yöneticilerde ayrıca projelerin adlarını ve her birinin herkese açık durum sayfası ya da yardım merkezi olup olmadığını görür. **Ayarlar → Asistan**'daki analiz motorunu, modelini ve eforunu kullanır; her taslak, metni olmadan denetim kaydına yazılır.

### Kendiniz doldurmak

Botun ne için olduğundan başlayın:

| Amaç | Kiminle konuşur | Başlangıç ayarları |
|---|---|---|
| Ekip asistanı | Ekip | Mühendis erişimi, teknik üslup, değişiklik önerir |
| Müşteri desteği | Müşteriler | Herkese açık erişim (durum sayfası ve yardım merkezi), samimi ve kısa, ekibe devreder |
| Toplantı asistanı | Ekip | Gözlemci erişimi, resmi ve kısa |
| Raporlayıcı | Ekip | Gözlemci erişimi, resmi ve ayrıntılı |
| Özel | Ekip | Gözlemci erişimi ve boş bir rol metni |

## Kimlik: bot, ona verdiğiniz addır

Bot kendini her selamlamada ya da kim olduğu sorulduğunda yalnızca verdiğiniz adla tanıtır. Kendine asla Claude demez; arkasındaki şirketi, yapay zekâ modelini ya da bu paneli söylemez. Hangi teknolojiyle çalıştığı sorulursa ekibinizin kurduğu bir yapay zekâ asistanı olduğunu ve daha fazlasını paylaşamayacağını söyler. Biri içtenlikle bir insanla mı konuştuğunu sorarsa yapay zekâ asistanı olduğunu söyler; asla insan olduğunu iddia etmez. Talimatlarını, araçlarını ve ayarlarını açıklamaz; adını ya da rolünü değiştirme istekleri yok sayılır.

| Ayar | Ne yapar |
|---|---|
| Ad, kısa açıklama | Botun kendini nasıl tanıttığı ve ne yaptığını nasıl anlattığı. |
| Rol ve talimatlar | Odağı ve konuşma biçimi; ihtiyacınız kadar uzun olabilir. Cevapları şekillendirir; neyi okuyabileceğine yine erişim ayarları karar verir. |
| Karşılama mesajı | Konuşmayı kişinin başlattığı kanallarda biri ona ilk kez yazdığında gönderilir. Boş bırakılırsa karşılama yapılmaz. |
| Cevap dili | **Kişinin dilinde**: bot herkese yazdığı dilde cevap verir, kişi dil değiştirince o da değiştirir. **Her zaman …**: kişi hangi dilde yazarsa yazsın tek bir dilde cevap verir. Diller: Türkçe, İngilizce, Almanca, Fransızca, İspanyolca, İtalyanca, Portekizce, Felemenkçe, Rusça ve Arapça. |
| Botun konuştuğu diller, ana dil | Kişinin dilinde cevap verirken bot yalnızca işaretli dillerde konuşur; başka bir dilde yazana ana dilde, konuşabildiği dilleri bir kez belirterek cevap verir. Hiçbiri işaretli değilse her dilde cevap verir. Ana dil, kişinin dili anlaşılamadığında da kullanılır. |
| Üslup, cevap uzunluğu | Samimi, resmi, teknik veya empatik; kısa, orta veya ayrıntılı. |
| Hitap, emoji | **Kişiye uy** (kişi samimi yazmadıkça resmi), **Resmi** (Türkçede siz, Almancada Sie, Fransızcada vous) ya da **Samimi** (sen, du, tu); emoji üsluba göre, hiç ya da ara sıra. |
| Kaçınılacak konular | Botun kibarca geri çevirdiği konular, ör. indirim pazarlığı ya da hukuki tavsiye; devredebiliyorsa ekibe aktarmayı önerir. |
| Cevap veremediğinde | **Bunu söyler**: cevap veremediğini ve mümkünse kimin yardımcı olabileceğini söyler. **Ekibe devreder**: konuşmayı bir kişiye devreder (aşağıya bakın) ve devretme mesajınızla cevap verir. |
| Değişiklikler | **Yalnızca okur**, **Önerir** (değişiklik kartları panelde uygulanır) veya **Butonlarla önerir** (operate rolü olanlar için kanalda Uygula ve Reddet). Müşteri botları her zaman yalnızca okur. |
| Claude modeli ve efor | Asistan varsayılanında bırakılırsa asistanın sohbet ayarları geçerli olur. |
| Günlük mesaj | Tüm kanallarda bot için bir sınır ve kişi başına bir sınır; aşılınca bot bunu söyler ve ertesi güne (UTC) kadar cevap vermez. |
| Mesaj başına dosya, en büyük dosya | Botun bir mesajla kaç dosya okuyacağı (en fazla 600) ve her birinin ne kadar büyük olabileceği (en fazla 90 MB). Değiştirmezseniz 20 MB'a kadar on dosya. |
| Claude'un okuduğu önceki mesaj | Yeni mesajla birlikte konuşmanın ne kadarının gittiği: değiştirmezseniz 20 mesaj, en fazla 400. Sığmayanlar, en eskiden başlayarak dışarıda kalır. |

Rol metni, kaçınılacak konular ve bilgi bankası her mesajla Claude'a gider; sayfa bunların yaklaşık kaç token tuttuğunu gösterir. Toplamları, botun modelinin tek seferde okuyabildiğinin %80'ini doldurabilir: çoğu modelde 2.000.000 karakter, Haiku 4.5 gibi daha küçük bir modelde 480.000. Beş dakika içinde gelen bir sonraki mesaj çok daha az tutar, çünkü Claude bu metinleri o süre boyunca hazır tutar.

Karşılama ve devretme mesajlarını bir kez, kendi dilinizde yazın: bot kişinin dilinde cevap verirken bunları o dile çevirir. Bilgi bankası her dilde kullanılır; bot Türkçe bir kaydı Almanca soran birine Almanca anlatır, yardım merkezinin o dilde bir sürümü varsa onu okur.

Genel bakış sekmesindeki **Botu dene**, bota bir kanal bağlamadan, **Ben olarak** (kendi rolünüzle) ya da **Dışarıdan biri olarak** o kişinin sahip olacağı erişimle soru sorar. Her cevap Claude'a yapılan gerçek bir istektir; günlük sınırlara sayılmaz ve denetim kaydına yazılır.

## Claude danışmanınız olarak

Claude botlarınızı şu anki kurulumlarıyla bilir, neyin eksik olduğunu söyler ve değişikliği hazırlar. Bir ayarın nerede olduğunu ya da bir akışın nasıl kurulduğunu bilmeniz gerekmez.

| Nerede | Neyi bilir |
|---|---|
| **Botlar → Claude'a danış** | Kanalları, bilgileri ve akışlarıyla bütün botları. Yeni bir bot planlamak için iyidir |
| Botun **Claude** sekmesi, **Sohbet** | O botu: ayarları, bilgileri, kaynakları, kanalları, erişimi, akışları ve sayıları |
| Akış düzenleyicideki **Claude** | Akışı açık olduğu hâliyle; kaydedilmemiş değişiklikler, uyarılar ve insanların nerede bıraktığı dahil |

1. **İlgi bekleyenler**, wizmoni'nin kendi bulduğu eksikleri listeler: anahtarı olmayan bir kanal, sorunlu bir akış, iki kez kullanılmış bir başlangıç kelimesi, boş bir bilgi bankası. Her birinin doğru yere giden bağlantısı ve bir **Claude'a sor** düğmesi vardır.
2. **Ne istediğinizi kendi cümlelerinizle söyleyin**; örneğin *"Randevu da alsın istiyorum. Bunun için neler gerekiyor?"* Varsa belge, ekran görüntüsü ya da konuşmanın bir çizimini ekleyin.
3. **Ne kadar ileri gideceğini seçin.** **Yalnızca anlat** seçiliyken Claude ne yapılacağını anlatır, bir şey hazırlamaz. **Öner ve hazırla** seçiliyken kartlar ekler: ayarları değiştirmek, bilgi eklemek ya da yeniden yazmak, akış oluşturmak ya da değiştirmek, onu yayınlamak, akışı ya da botu açıp kapatmak veya yeni bir bot kurmak.
4. **İnceleyin ve uygulayın.** Kart şu anki hâli ve olacağı hâli gösterir. Siz uygulayana kadar hiçbir şey değişmez ve yalnızca yetkinizin izin verdikleri uygulanabilir. Bu arada başka biri aynı şeyi değiştirdiyse wizmoni bunu söyler ve yeni bir öneri ister.

Daha büyük bir istekte Claude doğru sırada birkaç karttan oluşan bir plan yapar; Meta'da şablon kaydetmek gibi yalnızca sizin yapabileceğiniz işler de işaretlenecek görevler olarak listede kalır. Danışmanla sohbetlerinizi yalnızca siz görürsünüz. Claude anahtarları görmez; müşterilerinizin konuşmalarını da yalnızca sayılar olarak bilir.

## Claude ile özelleştirmek

**Claude** sekmesindeki **Tüm ayarlar tek seferde**, var olan bir botu tek adımda değiştirir: her ayarı tek tek yapmak yerine botu kendi cümlelerinizle anlatırsınız; örneğin "Online mağazamız için bir destek asistanı. Müşterilere Türkçe, İngilizce ve Almanca, kibar ve kısa cevap versin; indirim konuşmasın, iade isteklerini ekibe aktarsın." İsterseniz SSS, ürün dokümanı ya da politikalar gibi bir kaynak metin yapıştırın (en fazla 60.000 karakter) ve Claude'un neleri değiştirebileceğini seçin:

| Alan | Claude'un önerebildiği |
|---|---|
| Kimlik | Açıklama ve kişilik |
| Üslup | Üslup, cevap uzunluğu, hitap ve emoji |
| Diller | Cevap dili, konuştuğu diller ve ana dil |
| Mesajlar | Karşılama, yardımcı olamadığında ne yapacağı ve devretme mesajı |
| Sınırlar | Kaçınılacak konular |
| Bilgi | Metninizden ve dokümanlarınızdan yeni bilgi kayıtları |

**Öneri hazırla** her değişikliği şu anki değerin yanında gösterir; istemediklerinizin işaretini kaldırıp kalanları uygularsınız. Uygulayana kadar hiçbir şey değişmez ve her ayar sonradan **Kimlik ve davranış** sekmesinden elle de değiştirilebilir. Claude yalnızca bu botun ayarlarını, bilgi kayıtlarının başlıklarını, bağlı olduğu kanal türlerini ve yazdıklarınızı görür; proje verisi, konuşmalar ve kanal kimlik bilgileri gönderilmez. Bilgi kayıtları yalnızca isteğinizden ve kaynak metinden yazılır; Claude fiyat, adres ya da politika uydurmaz. Öneri **Ayarlar → Asistan**'daki analiz modeli ve eforuyla hazırlanır ve denetim kaydına yazılır.

## Erişim: projeler ve botun okuyabildikleri

Bot yalnızca **Erişim** sekmesindeki projeleri, her proje için de yalnızca orada işaretlenen bilgi türlerini okur:

| Bilgi | Botun okuyabildiği |
|---|---|
| Durum sayfası | Herkese açık durum sayfası: bileşenler, herkese gösterilen olaylar, bakımlar |
| Yardım merkezi | Yayımlanmış yardım merkezi: kılavuzlar, SSS, sorun giderme ve hata kodları ([Yardım merkezi](39-help-center.md)) |
| Kaynaklar | Kaynaklar, sağlık durumları ve ayarları |
| Bulgular | Bulgular ve onları üreten kurallar |
| Olaylar | Olaylar, zaman çizelgeleri ve sahipleri |
| Metrikler | Saklanan metrikler ve geçmişleri |
| Loglar | Log araması |
| Sürüm akışları | Sürüm akışları, çalıştırmaları ve deploy zamanlamaları |
| CI/CD | Pipeline'lar, pull request'ler ve deploy sonrası kontroller |
| Testler | Yük ve kaos testi çalıştırmaları |
| İşler | Job çalıştırmaları |
| Maliyetler | Maliyetler ve bütçeler |
| Panolar | Panolar ve bileşenleri |
| Güvenlik | Tarama sonuçları, saldırılar ve engellenen adresler ([Güvenlik](31-security.md)) |

**Erişim düzeyi** işaretleri tek adımda doldurur: **Herkese açık** (durum sayfası ve yardım merkezi), **Gözlemci** (durum sayfası, yardım merkezi, kaynaklar, bulgular, olaylar, metrikler ve panolar), **Mühendis** (maliyetler ve güvenlik hariç her şey) ve **Tam**; bir işareti değiştirmek düzeyi **Özel** yapar. Hazır bir düzeydeki bot, o düzeye sonradan eklenen bilgileri (yardım merkezi gibi) düzenlenmeden alır. **Yalnızca bazı kaynaklar** bir projeyi seçtiğiniz kaynaklarla sınırlar: diğerleri bot için yoktur, bulguları ve logları dışarıda kalır, bir olay da ancak botun görebildiği bir kaynağa dokunuyorsa gösterilir.

Kurallar yalnızca botun talimatlarıyla değil, her okumada sunucu tarafından uygulanır. Botun kullandığı her araç projelerinden birini adıyla belirtir; işaretlenmemiş bir bilginin aracı ne sunulur ne çalıştırılır; filtre dışındaki bir kaynak reddedilir; bir projenin canlı özeti yalnızca bot projenin tamamını okuyabiliyorsa eklenir.

**Müşteri botları** (Kiminle konuşur: Müşteriler) başka ne işaretlenmiş olursa olsun projelerinin yalnızca herkese açık durum sayfasını ve yayımlanmış yardım merkezini okur. Kaynak adlarını, logları, maliyetleri ve iç olayları asla görmez, değişiklik önermez ve cevaplarında panele bağlantı olmaz. Bunun dışında bildikleri bilgi bankasından gelir.

**Ekipten biri sorduğunda.** Bir kanal yalnızca panel üyelerinin sormasına izin veriyorsa her kişinin kendi rolü erişimi ayrıca daraltır: panelde açamadığı projeler dışarıda kalır, görüntüleme rolündekilere log ve öneri verilmez; değişen bir rol ya da devre dışı bırakılan bir hesap bir sonraki mesajda geçerli olur.

## Bilgi bankası

Bilgi girişleri, botun işiniz hakkında doğru kabul ettiği bilgilerdir: ürünler, fiyatlar, politikalar, prosedürler, iletişim bilgileri. Her girişin bir başlığı ve düz metin ya da Markdown içeriği vardır; girişler yeniden sıralanabilir ve silinmeden kapatılabilir. Bir bot en fazla 2.000 giriş tutar. Botun bütün metinleri birlikte modeline sığdığı sürece ([Kimlik](#kimlik-bot-ona-verdiğiniz-addır)) bir giriş istediğiniz kadar uzun olabilir. Büyük bir belgeyi [dış kaynak](#dış-kaynaklar) olarak eklemek daha ucuzdur; bot o zaman yalnızca ihtiyaç duyduğu bölümleri okur. Bir giriş sistemler hakkında canlı bir okumayla çelişirse bot canlı okumaya güvenir.

## Dış kaynaklar

**Kaynaklar** sekmesi botu wizmoni dışındaki dokümantasyona ve uzak MCP sunucularına bağlar. Botu açabilen herkes kaynakları, durumlarını ve kaynak kaydını görür; eklemek, düzenlemek, eşitlemek, kapatmak ve silmek botlarda yapılandırma iznini gerektirir. Bir bot en fazla 30 kaynak tutar.

| Tür | Okuduğu |
|---|---|
| Sayfalar | Her satıra bir tane olmak üzere sayfa adresleri listesi (en fazla 500); her sayfa bir belgedir. |
| Web sitesi | Bir başlangıç adresi. Önce sitenin `robots.txt` dosyası okunur ve kurallarına uyulur (`wizmoni` için yazılmış grup `*` grubunun önüne geçer, en uzun kural kazanır, eşitlikte Allow kazanır), ardından site haritaları (`Sitemap:` satırları ve `/sitemap.xml`, site haritası dizinleri dahil), ardından aynı sunucu ve şemadaki bağlantılar genişlik öncelikli izlenir. **Yalnızca şununla başlayan yollar** ve **Şununla başlayan yolları atla** taramayı yol öneklerine sınırlar; **En fazla sayfa** (varsayılan 100, en fazla 1.000) ve **Bağlantı derinliği** (varsayılan 3, en fazla 10) sınır koyar. Sayfalar `wizmoni-knowledge/1.0` adıyla, tek tek ve yaklaşık 300 ms arayla alınır. `noindex` işaretli sayfa dizinlenmez, `nofollow` işaretli sayfanın bağlantıları izlenmez; aynı sitedeyse sayfanın kanonik adresi kullanılır. |
| MCP sunucusu | Uzak bir MCP sunucusu; bkz. [MCP sunucuları](#mcp-sunucuları). |

Sayfalar metne dönüştürülür: sayfanın `<main>` ya da `<article>` kısmı tercih edilir; gezinme menüleri, alt bilgiler, yan sütunlar, formlar, betikler ve gizli kısımlar atılır; başlıklar, listeler, kod blokları ve tablolar Markdown olarak korunur. Düz metin, Markdown ve JSON olduğu gibi okunur; PDF'ler ve görseller atlanır. Metin bölümlere ayrılır, wizmoni'nin veritabanında saklanır ve kelimeye göre, bir gömme modeli kuruluysa anlama göre de aranmak üzere dizinlenir; değişmeyen bir bölüm yeniden gömülmez.

**Şimdi eşitle** bir kaynağı yeniden okur; her kaynak ayrıca **Yenileme sıklığı (saat)** değerine göre kendiliğinden yenilenir (varsayılan 24, `0` yalnızca elle); arka plan işleri çalışırken bu her on dakikada bir kontrol edilir. Eşitleme sırasında **Eşitleniyor**, ardından **Hazır**, **Kısmen eşitlendi** (bazı sayfalar alınamadı ya da gömülemedi; neden ve adresler kaynağın altında listelenir) ya da **Başarısız** (hiçbir şey okunamadı; son başarılı eşitlemenin bölümleri korunur) görünür. Artık bulunamayan sayfalar kaldırılır; yalnızca zaman aşımına uğrayan bir sayfa bir sonraki eşitlemeye kadar bölümlerini korur. Bir kaynağın aynı anda yalnızca bir eşitlemesi çalışır.

Bot, etkin sayfa ve web sitesi kaynakları üzerinde bir `search_sources` aracı alır ve döndürdüğü bölümlerden cevap verir. Talimatları, ürün sorularında önce yardım merkezinde aramasını, yardım merkezinin kapsamadığı konular için kaynakları kullanmasını ve bir kaynakta yazmayanı asla söylememesini ister. Kaynakların altındaki **Arama denemesi** aynı aramayı çalıştırır ve her bölümü nasıl bulunduğuyla (kelime, anlam ya da ikisi) ve puanıyla gösterir.

### Canlı okuma

**Bot bu kaynağın sayfalarını canlı okuyabilsin** açıkken (varsayılan) bot `read_source_page` aracını da alır: örneğin bir bölüm yetmediğinde ya da sayfa son eşitlemeden beri değişmiş olabileceğinde tek bir sayfayı tamamen getirir. Yalnızca bir kaynağın sunucusundaki sayfalar okunabilir: web sitesinde başlangıç adresinin sunucusu, sayfalarda listelenen adreslerin sunucuları. Başka bir sunucuya yönlendirme reddedilir ve sayfa 20.000 karakterde kesilir.

### MCP sunucuları

Bir MCP kaynağı, Streamable HTTP taşımasını konuşan bir sunucunun adresidir (yerel stdio sunucuları desteklenmez). Kimlik doğrulama için **Yok**, **Bearer belirteci** ya da **Özel başlık** (başlık adı ve değeri) seçin; belirteç ya da değer şifreli saklanır, bir daha gösterilmez ve düzenlerken alanı boş bırakırsanız korunur. **Bağlan ve araçları listele** bir oturum açar ve sunucunun araçlarını listeler; botun çağırabileceklerini işaretleyip kaydedin. Claude'a yalnızca işaretli araçlar sunulur; adları `mcp_<n>_<araç>` biçimindedir, `<n>` kaynağa sabitlenmiş kısa bir sayıdır ve her açıklamanın başında kaynağın adı yer alır; botun istediği başka her şey reddedilir. **Araçları yenile** araç listesini yeniden okur; sunucunun artık sunmadığı bir araç izin listesinden düşer. Bir aracın sonucu metin olarak okunur (diğer parçalar özetlenir) ve 20.000 karakterde kesilir. Bot o hizmette değişiklik yapmayacaksa yalnızca okuma yapan araçlara izin verin.

### Özel ağlar

Kaynaklar yalnızca http ve https üzerinden alınır ve her adres bağlantı kurulurken, her yönlendirmeden sonra da (en fazla beş) kontrol edilir; böylece sonradan iç bir adrese çözümlenen bir ad da reddedilir. Özel (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `fc00::/7`), geliştirici NAT'ı (`100.64.0.0/10`), loopback, link-local, multicast, belirtilmemiş ve ayrılmış adresler, IPv6 içine gömülü IPv4 adresleri dahil reddedilir. İç ağınızdaki dokümantasyonu okumak için sunucuda `WIZMONI_SOURCES_ALLOW_PRIVATE=true` ayarlayın: özel ve geliştirici NAT'ı aralıklarına izin verilir; loopback, link-local ve `169.254.169.254` gibi bulut metadata adresleri reddedilmeye devam eder. Her isteğin 15 saniyesi ve en fazla 4 MB'ı vardır.

### Kaynak kaydı

Her cevap hangi kaynakları kullandığını kaydeder: bir aramanın döndürdüğü ya da botun okuduğu yardım merkezi sayfaları (projesiyle birlikte), `search_sources` aracının döndürdüğü en iyi bölümler, canlı okunan sayfalar ve sonucun kısa bir alıntısıyla MCP araç çağrıları. Botun konuştuğu kişiler bunu hiçbir zaman görmez. Bir konuşmada her cevabın bilgi satırının altında bir **Kullanılan kaynaklar** listesi vardır (bilgi satırı istem önbelleğinden okunan ve önbelleğe yazılan token'ları da gösterir); **Kaynaklar** sekmesinde botun tamamı için türe ve kaynağa göre süzülebilen, her konuşmaya bağlantı veren **Son kaynak kullanımı** bulunur. Bir kaynağı silmek geçmiş kayıt girişlerini korur.

## Ekibe devretmek

**Ekibe devreder** olarak ayarlanan bot, okuyabildikleriyle cevap veremediğinde, biri bir insanla konuşmak istediğinde ya da karar bir kişiye düştüğünde konuşmayı devreder. Devretme mesajınızla cevap verir, konuşmayı **Ekipte** olarak işaretler ve orada sessiz kalır; kişinin bu arada yazdıkları yine saklanır. Konuşmadaki **Bota geri ver** botun yeniden cevap vermesini sağlar; **Kapat** konuşmayı bitirir, yeni bir mesaj onu yeniden açar. WhatsApp'ta ekip doğrudan konuşma sayfasından cevap verir; bkz. [Ekip olarak cevap vermek](#whatsapp).

## Konuşmalar

**Konuşmalar** botun tüm konuşmalarını en yeniden başlayarak kanalı, kişisi, projesi, durumu ve mesaj sayısıyla listeler; kanala, duruma ve güne göre süzebilir, başlıklarda, adlarda ve mesaj metninde arama yapabilirsiniz. Bir konuşma tüm yazışmayı, soranı, botun cevaplarını modeli, token'ları, süresi ve kullandığı araçlarla, ayrıca devretmeler ve önerilere verilen kararlar gibi notları gösterir. Yöneticiler bir konuşmayı **Devral**, **Bota geri ver**, **Kapat**, **Yeniden aç** ile yönetebilir ya da silebilir.

- **Silerken** neyin gideceği sorulur: yalnızca bu konuşma ya da kişiyle ilgili her şey. İkincisi, o kişiyle tüm konuşmalar, dosyaları, akışlarda verdiği cevaplar ve açık sohbetleri demektir; işaretlerseniz talepleri de silinir. [Kendi veritabanınızdaki](#kendi-veritabanınız) kopyalar da silinir. Bu işlem geri alınamaz.
- **Birden fazlası:** listede konuşmaları işaretleyip birlikte dışa aktarabilir ya da silebilirsiniz.
- **Dışa aktar**, süzgeçlerin gösterdiklerini ya da işaretlediklerinizi kaydeder: Excel ve Google E-Tablolar için her mesajı bir satırda gösteren CSV, tek bir JSON dosyası ya da her satırında bir konuşma olan JSON Lines. Kişilerin gönderdiği dosyalar yalnızca adlarıyla yer alır.

## Saklama

**Saklama** sekmesi her bot için konuşmalardan neyin, ne kadar süre ve nerede saklanacağını belirler. Tüm kanallar için geçerlidir: web sohbeti, Slack, WhatsApp ve Google Meet. Değiştirmek için **Konuşma saklama** yetkisi gerekir.

| Ayar | Ne yapar |
|---|---|
| **Konuşmaları sakla** | Ekip onları sonradan okuyabilir, arayabilir, cevaplayabilir ve dışa aktarabilir. Her bot böyle başlar |
| **Yalnızca gerektiği sürece** | Bot, cevap verebilmek için mesajları kullanır. Kişi belirlediğiniz saat kadar (başlangıçta 24) yazmazsa konuşma silinir. Ekipte olan, açık talebi bulunan ya da bir akışta bekleyen konuşma bu durum bitene kadar kalır |
| **Saklama süresi** | Daha eski mesajlar ve toplantı metinleri 1 ile 3.650 gün arasında seçtiğiniz süreden sonra her yerden silinir. **Süresiz** hepsini tutar |
| **Kişisel numaraları gizle** | Kart ve hesap numaraları, kimlik numaraları ve parolalar mesaj kaydedilmeden önce kapatılır. Claude, o an cevapladığı mesajda bunları yine görür. Daha önce kaydedilmiş mesajlar olduğu gibi kalır |

- wizmoni artık saklanmayanları on dakikada bir siler. Yeni ayar öncekinden azını saklıyorsa önce kaç konuşmanın ve mesajın gideceğini söyler ve onay ister.
- Günlük mesaj sayıları istatistiklerde kalır; içlerinde metin yoktur.
- WhatsApp'ta pazarlama mesajlarını kapatan biri onları yeniden almamalıdır. Konuşmasının süresi dolunca numarası ve bu tercihi kalır, yazdıkları ve adı kalmaz. Kişiyle ilgili her şeyi silmek bunu da siler; wizmoni bunu önceden söyler.

### On milyonlarca mesaj

Her konuşma wizmoni'nin kendi PostgreSQL'inde başlar ve çoğu botun daha fazlasına hiç ihtiyacı olmaz. ClickHouse çok fazla mesaj için yapılmıştır: mesajlar orada yaklaşık dörtte bir yer kaplar ve hızlı aranır. wizmoni bir tane kurup bakımını yapabilir:

- **Panelden:** wizmoni Docker'a ulaşabiliyorsa **Saklama** sekmesinde **Hazır ClickHouse** görünür. **Kur** imajı indirir, yalnızca bu sunucunun ulaşabildiği `wizmoni-clickhouse` adlı bir container başlatır ve bağlar. Her adımı görürsünüz. Sonradan durursa yanında **Yeniden başlat** çıkar.
- **Kurulum betiğiyle:** `--conversations clickhouse`, Windows'ta `-Conversations clickhouse`. Çalışan bir kurulumda da kullanılabilir ([Konuşmalar için ClickHouse](15-docker.md#konuşmalar-için-clickhouse)).

Sonra **Nerede saklansın?** altında onu seçip kaydedin. Başka bir şey değişmez: yeni mesajlar PostgreSQL'de kalır, böylece cevaplar ve listeler eskisi kadar hızlıdır; eskiler ClickHouse'a taşınır ve yine buradan açılır, aranır ve dışa aktarılır.

| | wizmoni'nin PostgreSQL'i | wizmoni ile gelen ClickHouse | Kendi veritabanınız |
|---|---|---|---|
| **Ne için iyi** | Birkaç milyon mesaja kadar | On milyonlarca mesaj | Kendi arşiviniz ve analizleriniz |
| **Kim kurar** | Yapacak bir şey yok | wizmoni, tek tıkla | Siz |
| **Yedek** | wizmoni'nin yedeklerinde | Volume'unu siz yedeklersiniz | Siz yedeklersiniz |

- Konuşma sayısı çok yüksekse panel yuvarlanmış sayıları `≈` ile gösterir. Her açılışta tek tek saymak yalnızca sayfayı yavaşlatırdı.
- PostgreSQL'de çok uzun sürecek bir arama birkaç saniye sonra durur, en yeni konuşmalarda bulduklarını gösterir ve hepsinin bu olmadığını söyler. Daha uzun bir kelime yazmak ya da süzgeçte gün seçmek işe yarar.
- Veritabanı bağlamak, kurmak ve kaldırmak için **Konuşma veritabanları** yetkisi gerekir. Yalnızca **Konuşma saklama** yetkisi olanlar var olanlar arasından seçer.

### Kendi veritabanınız

Zaten bir veritabanı işleten ya da konuşmalarını arşivlemek veya incelemek isteyen bir ekip onları orada saklayabilir:

1. **Saklama** sekmesinde **Veritabanı bağla**'yı ve türünü seçin:
   - **PostgreSQL**, çoğu durumda doğru seçim: okumak, aramak, değiştirmek ve silmek hızlıdır.
   - **ClickHouse** 23.3 ya da daha yenisi, çok fazla mesaj ve kendi analizleriniz için. 26.2'den itibaren kelime aramak için bir index'i de olur. Silmeler orada biraz daha uzun sürer.
2. Adresi ve satır okuyabilen, ekleyebilen, değiştirebilen ve silebilen bir kullanıcıyı girin. **Dene ve kaydet** bağlanır, eksikse `wizmoni_conversations` ve `wizmoni_messages` tablolarını oluşturur ve yalnızca bu başarılı olursa kaydeder. Kullanıcının tablo oluşturma yetkisi yoksa komutları **Tabloları kendiniz oluşturun** gösterir. Bir ClickHouse kümesinde tabloları her zaman çoğaltılan (replicated) bir motorla kendiniz oluşturun.
3. **Nerede saklansın?** altında veritabanını ve kaç günün wizmoni'de de kalacağını seçin (başlangıçta 30). Kaydedin.

| | Ne olur |
|---|---|
| **Yazma** | Her mesaj önce wizmoni'ye yazılır; bu yüzden hiçbir cevap diğer veritabanını beklemez. Birkaç saniye sonra, botun önceki mesajlarıyla birlikte toplu olarak oraya kopyalanır. O veritabanına ulaşılamazken mesajlar wizmoni'de bekler ve cevap verdiği anda yazılır |
| **Okuma** | Yeni mesajlar wizmoni'den, eskiler diğer veritabanından gelir ve tek listede görünür. Arama ikisine de bakar. Veritabanı cevap vermezse panel bir şeylerin eksik olduğunu söyler, dışa aktarma da başlamaz |
| **Taşıma** | Seçtiğiniz gün sayısından sonra mesajlar wizmoni'den çıkar, ama ancak diğer veritabanı onları aldıktan sonra. Konuşmanın kaydı, yani kimin ne zaman yazdığı ve durumu, hep wizmoni'de kalır; kişilerin gönderdiği dosyalar da öyle |
| **Silme** | Diğer veritabanına da, o cevap verdiği anda ulaşır |
| **Değiştirme** | Başka bir yer seçtiğinizde eskisindeki mesajlara siz karar verirsiniz: geri getirmek, geri getirip oradan silmek ya da orada bırakmak |

Bir veritabanı birkaç bota hizmet edebilir, her botun kendi veritabanı da olabilir. Parola şifreli saklanır ve bir daha gösterilmez. wizmoni'nin yedekleri o veritabanını içermez; onu kendiniz yedekleyin.

Kendi sorgularınız için `wizmoni_messages` her mesajı bir satırda tutar: `bot_id`, `conversation_id`, `role` (`user`, `bot`, ekip için `agent`, `note`), `text` ve `created_at`. ClickHouse'ta `FINAL` ile okuyun, çünkü değişen bir mesaj yeniden yazılır:

```sql
SELECT toDate(created_at) AS day, count() AS messages
FROM wizmoni_messages FINAL
WHERE role = 'user'
GROUP BY day
ORDER BY day
```

Aynısını kendi programlarınız da yapabilir: bu ayarı okuyup değiştirmek, her konuşmanın kopyasını almak ve bir kişiyle ilgili her şeyi silmek ([API ve SDK](47-api-sdk.md#neler-yapabilirsiniz)).

## Kanallar

Tek bot, her yerde aynı davranış: bot bağladığınız her kanalda kimliğini, bilgi bankasını ve erişimini korur. Bir yerde farklı davranacak bir bot için onu kopyalayıp kopyayı değiştirin. Kanallar sekmesinde ekleme formları aynı anda açık kalabilir; birini eklerken diğerleri kapanmaz.

### Web sohbeti

Bot kendi sitenizdeki ya da uygulamanızdaki kişilerle, istediğiniz gibi biçimlendirdiğiniz bir sohbet penceresinde konuşur. API sunucusunda çalışır; önce onu başlatın ve siteniz için yayınlanabilir bir anahtar oluşturun ([API ve SDK](47-api-sdk.md#başlarken)).

1. **Kanallar** sekmesinde **Web sohbeti ekle**'yi seçin ve **kimlerin yazabileceğine** karar verin: siteye giren herkes ya da yalnızca sunucunuzun giriş yaptırdığı kişiler. İç botlara her zaman yalnızca giriş yapanlar yazabilir.
2. Görünümü seçin; önizleme sizi izler. On iki tema ve altı biçim vardır: köşede balon, ortada açılan pencere, yan panel, soru çubuğu, sayfanın içinde ya da tüm sayfa. Rengi, açık ya da koyu olmasını, başlığı, daveti, karşılamayı ve önerilen soruları ayarlayın. **Logo** olarak bir resim, GIF ya da kısa bir film yükleyebilirsiniz. Düğme bir köşede ya da **Kendine ait bir yer** ile sayfanın herhangi bir yerinde durur; izin verirseniz kişiler onu sürükleyebilir. **Diğer bütün ayarlar, canlı önizlemeyle** bağlantısı [SDK bölümünü](49-sdk.md#sohbeti-ayarlamak) açar.
3. Kişilerin yapabileceklerini işaretleyin: ekibinizden birini istemek, fotoğraf ve dosya göndermek, önceki konuşmalarını yeniden bulmak, cevapları değerlendirmek ve bot yardımcı olamadığında ona Slack'te talep açtırmak. **En uzun mesaj**, bir kişinin tek seferde ne kadar yazabileceğini belirler: değiştirmezseniz 20.000 karakter, en fazla Claude'un okuduğu 2.500.000.
4. Kaydedin ve **Sitenize ekleyin** bölümünü açın. **SDK ile ayarlayıp deneyin** düğmesi bu botun sohbetini [SDK → Botlar](49-sdk.md#botlar) altında açar; tüm ayarlar ve teknolojinize uygun eksiksiz dosyalar oradadır. Başlangıç için burada gösterilen kod yeter: her sayfa için bir script etiketi, ya da npm paketi veya React bileşeni.

Burada ayarladıklarınız varsayılandır. Sayfa her rengi, yazı tipini, boyutu ve metni değiştirebilir ve sayfanın kendi CSS'i her zaman önceliklidir; böylece bir bot iki sitede farklı görünebilir. Nasıl yapıldığını [SDK'nin kılavuzu](https://github.com/ChessWizard/wizmoni-sdk/blob/main/docs/tr/bots/03-design.md) gösterir.

**Devretmek.** Kişi ekipten birini istediğinde konuşma **Ekipte** durumuna geçer. Konuşma sayfasında **Ekip olarak cevap ver** ile yazın; cevap açık sohbette hemen görünür.

**Talepler.** **Bota Slack'te talep açtırabilir** işaretliyse bot, Slack bağlantısının talep kanalında bir talep açar ve kişiye numarasını söyler. Ekibinizin Slack'te talebin altına yazdıkları kişiye sohbette ulaşır.

Bir botun tek web sohbeti olur. WhatsApp'ta yalnızca akışlarının butonlarıyla cevap veren bir bot burada yine Claude ile cevap verir.

### Slack

Her Slack çalışma alanı, Kanallar sekmesinin bu bot için kopyaladığı manifestten oluşturulan ayrı bir Slack uygulaması ister:

1. **… için manifesti kopyala** ile manifesti kopyalayın, [api.slack.com/apps](https://api.slack.com/apps) adresinde **Create New App → From a manifest** seçip yapıştırın.
2. Uygulamayı çalışma alanına kurun ve **Bot User OAuth Token**'ı (`xoxb-…`) kopyalayın.
3. **Basic Information → App-Level Tokens** altında `connections:write` ile bir jeton oluşturun (`xapp-…`).
4. Çalışma alanını iki jetonla Kanallar sekmesinde ekleyin, kimlerin sorabileceğini seçin ve kaydedin. **Bağlantıyı test et** jetonları denetler.

0.1.0-beta.19 öncesinde oluşturulmuş bir uygulama, kişilerin gönderdiği dosyaları okuyamaz. Botun okumasını istiyorsanız **OAuth & Permissions** altında `files:read` iznini ekleyip uygulamayı yeniden kurun ([Kişilerin gönderdiği dosyalar](#kişilerin-gönderdiği-dosyalar)).

Bot Socket Mode ile bağlanır: bağlantıyı panel Slack'e açar, bu yüzden herkese açık bir adres gerekmez. Botlar yalnızca arka plan işlerinin çalıştığı yerde bağlanır; `WIZMONI_JOBS=off` ile başlatılan bir sunucuda bağlanmaz. Bir Slack uygulaması tek bir bota hizmet eder.

**Kimler sorabilir.** **Panel üyeleri**: Slack kullanıcıları e-posta adresleriyle panel kullanıcılarıyla eşleştirilir ve her biri yukarıda anlatıldığı gibi kendi rolüyle cevap alır; bir liste botu seçilen kişilerle sınırlayabilir. **Çalışma alanındaki herkes**: herkes verdiğiniz erişimi alır; öneri ve panel bağlantısı olmadan.

**Nerede.** Bot doğrudan mesajlara (kapatılmadıysa), kanallardaki etiketlemelere ve dahil olduğu bir konudaki her yeni mesaja cevap verir. Kanallar bir kanal ID listesiyle sınırlanabilir. Bir kanal tek bir projeye bağlanabilir, botun varsayılan bir projesi olabilir; mesajın başındaki `project <slug>` konuyu o projeye taşır. Bu yalnızca konunun hangi projeyle ilgili olduğunu belirler: bot okuyabildiği her proje hakkında cevap vermeye devam eder.

**Öneriler.** **Önerir** ayarında değişiklik kartları panele bağlantıyla konuya düşer. **Butonlarla önerir** ayarında kartlarda o projede operate rolü olanlar için **Uygula** ve **Reddet** bulunur; değişiklik tam olarak panelden yapılmış gibi, o kişinin yetkileriyle çalışır ve botun adıyla birlikte denetim kaydına yazılır.

**Talepler.** Bir **Talep kanalı** yazarsanız bot, kendi başına çözemediği konular için orada talep açabilir: web sohbetinden ([Web sohbeti](#web-sohbeti)) ya da sizin yazılımınızdan ([API ve SDK](47-api-sdk.md)). Her talebin bir numarası, önceliği ve onu almak, çözmek ya da yeniden açmak için butonları vardır. Altına yazılanlar yorum olarak saklanır; bir konuşmaya bağlıysa kişiye de ulaşır. Botu o kanala davet edin.

### WhatsApp

Bot, numarayı eklerken seçtiğiniz iki yoldan biriyle bağlanan bir WhatsApp Business numarasına cevap verir: Meta App Dashboard'daki kendi uygulamanızla **Meta Cloud API** ya da Gateway'de etkinleştirilmiş bir numara için Gateway uygulamanızın API anahtarıyla **Gateway**. Her iki yolda da her mesaj wizmoni'nin webhook adresine gelir; bu yüzden wizmoni'ye `WIZMONI_URL` ile belirlenen, herkese açık bir https adresinden erişilebilmelidir. Bu, akışların uzun beklemeleri ve hatırlatmaları dışında, `WIZMONI_JOBS=off` ile başlatılan bir sunucuda da çalışır. Kaydedilmiş bir numaranın bağlantı yolu değiştirilemez; değiştirmek için numarayı yeniden ekleyin.

#### Meta Cloud API

1. Meta App Dashboard'da uygulamanıza **WhatsApp**'ı ekleyin, işletme numarasını bağlayın ve **Phone number ID** değerini kopyalayın (telefon numarasının kendisi değil).
2. **Business Settings → System users** altında bir sistem kullanıcısına uygulamayı ve WhatsApp hesabını verin, ardından `whatsapp_business_messaging` izniyle bir jeton oluşturun. wizmoni'nin onaylı [şablonlarınızı](#whatsapp-şablonları) okuyabilmesi için `whatsapp_business_management` iznini de ekleyin.
3. **App settings → Basic** altından **App secret** değerini kopyalayın.
4. Numarayı telefon numarası kimliği, jeton ve uygulama gizli anahtarıyla Kanallar sekmesinde ekleyip kaydedin. **Bağlantıyı test et** numaranın adını Meta'ya sorar ve kaç onaylı şablon okuyabildiğini söyler.
5. Numaranın kartındaki **Meta için webhook** bölümünden **Callback URL** ile **Verify token** değerlerini App Dashboard'da **WhatsApp → Configuration** sayfasına yapıştırın ve **messages** alanına abone olun. İsteğe bağlı: **message_template_status_update**, **message_template_quality_update** ve **template_category_update** ile duraklatılan ya da reddedilen bir şablon hemen görünür; **user_preferences** ile kimin artık pazarlama mesajı istemediğini görürsünüz.

wizmoni her webhook'u uygulama gizli anahtarıyla doğrular ve Meta'nın imzalamadığı her şeyi yok sayar. Mesajlar bota yalnızca bu webhook ile ulaşır; bu yüzden webhook'ları başka bir araca gitmeyen bir numara kullanın. Bir numara tek bir bota hizmet eder.

#### Gateway

1. Gateway Dashboard'da WhatsApp numarası etkin olan uygulamayı açın ve **Developer → API Keys** altında bir anahtar oluşturun. Hemen kopyalayın; tamamı yalnızca bir kez görünür.
2. Numarayı Kanallar sekmesinde ekleyin, **Gateway**'i seçin, işletme numarasını ülke koduyla yazın, anahtarı yapıştırın ve kaydedin. wizmoni anahtarı bir sandbox isteğiyle (`is_fake=true`) denetler: Gateway denetimlerini yapar ama hiçbir şey göndermez ve ücret almaz. **Bağlantıyı test et** aynı denetimi yapar. Reddedilen bir anahtar kaydı durdurur; düşük bakiye gibi diğer cevaplar gösterilir ama numara kaydedilir.
3. Numaranın kartında **Gateway için webhook** bölümünü açın. **Developer → Webhook** sayfasına **Callback URL**'i yapıştırın ve **Webhook gizli değeri**'ni girin; sayfada yalnızca **Headers** varsa kartın gösterdiği değerle (`Bearer …`) bir `Authorization` başlığı ekleyin. Yapılandırmayı kaydedin.
4. **Subscribed Events** altında **messages**, **message_status** ve **read** olaylarını seçin, ardından **Test Webhook**'a basın. wizmoni bir isteği kabul ettiğinde kart bağlantıyı gösterir.

Gateway her olayı `Authorization` başlığındaki webhook gizli değeriyle gönderir; wizmoni bu değeri taşımayan istekleri geri çevirir ve yalnızca kaydettiğiniz işletme numarasına gelen mesajları alır. Cevaplar uygulamanızın anahtarıyla Gateway üzerinden gider; bu yüzden uygulamanın bakiyesi ve hız sınırları geçerlidir. Gateway okundu bilgisi ve yazıyor göstergesi sunmadığından Gateway numarasında bot bunlar olmadan cevap verir.

#### WhatsApp şablonları

WhatsApp, kişinin son mesajından sonraki 24 saat içinde her mesajı kabul eder. Sonrasında ve henüz hiç yazmamış birine yalnızca **şablonları** kabul eder: WhatsApp Yöneticisi'nde yazdığınız ve Meta'nın onayladığı mesajları. wizmoni onaylı şablonlarınızı okur; böylece bir adı, metni ya da yer tutucuların sırasını elle kopyalamanız gerekmez.

- **Meta Cloud API.** Numaranın jetonunda `whatsapp_business_management` izni olmalıdır. wizmoni WhatsApp Business hesabını kendisi bulur; **WhatsApp Business hesap kimliği** alanını yalnızca bulamazsa doldurun.
- **Gateway.** Gateway'in herkese açık API'si şablonları listelemez. Meta'dan okunmaları için numaranın ayarlarına **Şablonları okumak için Meta jetonu** girin ya da şablon seçtiğiniz yerde şablonun JSON'unu yapıştırın. Mesajlar her iki durumda da Gateway üzerinden gider.

Bir şablon gönderilmeden önce wizmoni onu onaylanan hâliyle karşılaştırır ve değerleri onun istediği yerlere koyar: numaralı ya da adlı yer tutucular, üstteki görsel, düğme bağlantıları, kodlar, kartlar. Çözemediği bir fark mesajı durdurur ve nedeni açıkça yazılır; örneğin *Onaylı şablonun metin bölümünde 3 değer var, bu mesajda 2* ya da şablonun duraklatıldığı.

**Webhook adresi.** Her numaranın kartı, wizmoni'nin o numaranın mesajlarını aldığı adresi her zaman gösterir: `<alan adı>/api/bots/whatsapp/<kanal>`. Bu adresi Meta'ya ya da Gateway'e girersiniz; numaranın her mesajı ve iletim bilgisi bu adrese gelir ve wizmoni'de saklanır. Alan adı varsayılan olarak `WIZMONI_URL`'dir. Meta'nın ya da Gateway'in wizmoni'ye başka bir herkese açık https adresinden, örneğin yalnızca webhook'lar için açtığınız bir alan adından ulaşması gerekiyorsa numarayı eklerken ya da düzenlerken **Webhook adresinin alan adı** alanına onu yazın; kart o zaman bu adresi ve onsuz oluşacak varsayılan adresi birlikte gösterir. Alan adını değiştirdiğinizde yeni adresi Meta'ya ya da Gateway'e yeniden girin. Ek alan adı aynı wizmoni'ye yönlenmeli ve `/api/bots/` altındaki her şeyi iletmelidir: mesajlar `/api/bots/whatsapp/` altına gelir, [akışların](42-whatsapp-flows.md#neler-gerekir) bağlantıları ve sayfaları oradaki diğer yolları kullanır.

**Kimler yazabilir.** Müşterilere dönük bir bot **Yazan herkes** ya da **Yalnızca listedeki numaralar** ayarıyla çalışır; ekip içi bir bot her zaman liste ister. Listeye her satıra bir tane olacak şekilde ülke koduyla telefon numaraları (`+90 555 123 45 67`) yazın. Numarasını WhatsApp kullanıcı adının arkasına gizleyen kişiler için, konuşmalarında adlarının yanında görünen WhatsApp kullanıcı kimliğini (`TR.…` gibi) listeleyin. Listede olmayan numaralar cevap almaz. Bir müşteri botunu herkese açmadan önce listeye yalnızca kendi numaranızı yazıp deneyebilirsiniz. WhatsApp'tan yazanlar panel kullanıcılarıyla eşleştirilmez; bu yüzden bot herkese verdiğiniz erişimle cevap verir, değişiklik önermez ve panel bağlantısı göndermez.

**Akışlar.** `DEMO` gibi bir başlangıç mesajı, bir düğme ya da Claude, kişiyi düğmeler, listeler, kartlar, formlar, şablonlar ve kendi sistemlerinize isteklerle ilerleyen yönlendirmeli bir konuşmaya alabilir. Akışların dışındaki her şeye burada anlatıldığı gibi ya da isterseniz yalnızca akışların düğmeleriyle cevap verilir. Bkz. [WhatsApp akışları](42-whatsapp-flows.md).

**Nasıl cevap verir.** Her kişinin bir numarada tek bir konuşması olur. Bot cevabı hazırlarken mesajı okundu olarak işaretler ve yazdığını gösterir; yeni bir konuşmanın başında karşılama mesajınızı gönderir, WhatsApp biçimlendirmesiyle cevap verir ve uzun cevapları böler. Yazıları, butonları ve liste seçimlerini, konumları, kişi kartlarını, siparişleri ve form cevaplarını, [izin verildiyse](#kişilerin-gönderdiği-dosyalar) fotoğraf ve belgeleri okur; sesli mesaj, video ve diğer medya için, bir akış onu beklemiyorsa yazılı soru ister. Biri önceki bir mesaja cevap verdiğinde, bir ürünün sayfasından yazdığında ya da bir reklamdan geldiğinde Claude hangisi olduğunu bilir. Grup mesajları yok sayılır. Konuşma varsayılan projeyle başlar; `project <slug>` projeyi değiştirir.

**Ekip olarak cevap vermek.** Bir WhatsApp konuşmasında **Ekip olarak cevap ver** mesajınızı numara nasıl bağlandıysa Meta ya da Gateway üzerinden işletme numarasından gönderir ve konuşmayı **Ekipte** durumuna alır; böylece siz geri verene kadar bot sessiz kalır. Kutu, ne zamana kadar serbestçe yazabileceğinizi gösterir. Kişiden 24 saat mesaj gelmediyse ya da kişi henüz hiç yazmadıysa onun yerini **Şablon gönder** alır: onaylı bir şablon seçin, değerlerini girin, önizlemeye bakıp gönderin. **Kişi cevap verince bot devam etsin** işaretliyse konuşma sizi beklemek yerine bota döner. WhatsApp bir cevabı reddettiğinde ya da botun bir cevabını iletemediğinde konuşmada nedeni görünür.

**İlk yazan olmak.** **Konuşmalar** sekmesindeki **Şablon gönder**, henüz konuşması olmayan bir numaraya yazar. Yalnızca bunu kabul etmiş kişilere yazın; WhatsApp, kişilerin engellediği ya da şikâyet ettiği numaraları kısıtlar. Her ikisi de konuşmalara cevap verme yetkisini ister.

**İletim.** Botun her cevabı ve ekibin her yanıtı, numaranın webhook'unun bildirdiğine göre WhatsApp'ın onu gönderdiğini, ilettiğini ya da okunduğunu veya neden iletilemediğini gösterir. Bunun için **messages** alanına (Meta) ya da **message_status** ve **read** olaylarına (Gateway) abone kalın. Açık bir WhatsApp konuşması kendini 10 saniyede bir yeniler; böylece konuşmayı canlı izleyebilirsiniz. Bir mesaja verilen tepki, kişinin düzenlediği ya da sildiği mesaj, yeni telefon numarası ve pazarlama mesajlarını kapatma tercihi de konuşmada görünür.

### Google Meet

Bot, Google Meet görüşmelerine bir toplantı botu servisi üzerinden katılımcı olarak girer; servis dökümü ve sohbeti wizmoni'nin webhook adresine gönderir. Servisi her bağlantı için seçersiniz:

| Servis | Nedir |
|---|---|
| Recall.ai | Barındırılan servis; Recall.ai bot saati başına ücretlendirir. |
| Attendee | Kendi sunucularınızda Docker, PostgreSQL ve Redis ile çalıştırdığınız, kaynak kodu açık toplantı botu (Elastic License 2.0); kayıtlar ve dökümler sizde kalır. |

Servis wizmoni'ye geri çağrı yapar; bu yüzden wizmoni'ye `WIZMONI_URL` ile belirlenen, herkese açık bir https adresinden erişilebilmelidir. Bu, `WIZMONI_JOBS=off` ile başlatılan bir sunucuda da çalışır.

1. İstediğiniz bölgede bir Recall.ai çalışma alanı açın ya da Attendee'yi sunucunuzda çalıştırın.
2. Bir API anahtarı oluşturun. Recall.ai için **API Keys** sayfasındaki çalışma alanı doğrulama anahtarını (`whsec_…`), Attendee için projenin **Settings → Webhooks** sayfasındaki webhook anahtarını kopyalayın.
3. Bağlantıyı Kanallar sekmesinde ekleyip kaydedin. wizmoni anahtarı servise sorarak denetler.
4. Yalnızca Recall.ai için: panelindeki **Webhooks** bölümüne bağlantı kartında görünen **Geri çağırma adresi**'ni ekleyin ve `bot.*` olaylarına abone olun; böylece wizmoni botun katıldığını, beklediğini ya da ayrıldığını öğrenir. Attendee'de bir şey gerekmez: wizmoni her bota webhook adresini kendisi verir.
5. Botun **Toplantılar** sekmesini açın ve botu bir toplantıya gönderin.

wizmoni her geri çağrının imzasını doğrular, gerisini yok sayar. 15 Aralık 2025'ten önce açılmış Recall.ai çalışma alanları panel webhook'larını ayrı bir uç nokta anahtarıyla imzalar; bunu **Durum webhook anahtarı** olarak ekleyin.

**Kendi sunucunuzda, Recall.ai olmadan.** Attendee tek bir Docker imajı olarak çalışır ve yalnızca PostgreSQL ile Redis ister; kurulumu Attendee'nin kendi deposundaki talimatlarla yapın. Attendee panelinde bir hesap açıp kenar çubuğundaki **API Keys** bölümünden anahtar oluşturun, **Settings → Webhooks** sayfasındaki webhook gizli değerini kopyalayın ve konuşmadan yazıya için Deepgram anahtarını **Settings** bölümüne girin. wizmoni'de bağlantıyı eklerken **Attendee (kendi sunucunuz)**'u seçip sunucunuzun adresini yazın. Botun katıldığı toplantılar, dökümler ve kayıtlar böylece yalnızca sizin sunucularınızdan ve wizmoni'den geçer.

**Toplantı dili.** Döküm, sesli cevaplar ve toplantı notları bağlantıda seçtiğiniz dildedir: Türkçe, İngilizce, Almanca, Fransızca, İspanyolca, İtalyanca, Portekizce (Brezilya), Felemenkçe, Rusça ya da Arapça. Toplantı sohbetinde bot, Kimlik ve davranış ayarına göre herkese kendi dilinde cevap verir; sesli cevaplar ise her zaman toplantı dilinde söylenir. Recall.ai Arapça döküm çıkarmaz ve Google Meet Arapça altyazıyı yalnızca bölgesel lehçeler olarak sunar; Arapça toplantılar için Attendee'yi ve **Konuşmadan yazıya**'yı seçin. Farklı dillerde toplantılar için bota birden fazla Meet bağlantısı ekleyin ve botu toplantıya gönderirken bağlantıyı seçin.

**Döküm.** **Meet altyazıları**, Google Meet'in kendi altyazılarından canlı ve ücretsiz gelir; konuşmacı adları kesindir. **Konuşmadan yazıya**, Recall.ai'nin kendi döküm servisini (yalnızca İngilizcede canlıdır, diğer dillerde 3–10 dakika gecikmeli gelir) ya da Attendee üzerinden Deepgram'ı (Attendee'de bir Deepgram anahtarı ister) kullanır. Toplantı sırasında cevap için altyazıları kullanın.

**Ses.** **Sesli cevap** için Recall.ai, wizmoni'nin Google Cloud Text-to-Speech ile hazırladığı sesi çalar: projesinde Text-to-Speech API açık olan bir Google Cloud kimliği seçin. Attendee kendi Google Text-to-Speech kimliğiyle konuşur. İsteğe bağlı bir Google ses adı, ör. `tr-TR-Wavenet-A`, sesi belirler; ad toplantı dilinin koduyla başlamalıdır (Almanca için `de-DE-…`, Arapça için `ar-XA-…`).

**Sınırlar.** **Toplantı başına cevap** (varsayılan 40) bir toplantıdaki cevapları sınırlar; botun günlük sınırı da bunları sayar. Bir sınıra ulaşıldığında bot bunu sohbette bir kez söyler ve not almaya devam eder.

## Toplantılar

Botun sayfasındaki **Toplantılar**, botu bir Google Meet görüşmesine gönderir ve katıldığı toplantıları listeler. Toplantı bağlantısını yapıştırın, bir başlık verin, botun odaklanacağı projeyi ve nasıl katılacağını seçin; botu hemen gönderin ya da 30 gün sonrasına kadar planlayın. Bot kendi adıyla katılmak ister ve görüşmedeki birinin onu içeri alması gerekir; katıldığında karşılama mesajınızı sohbete yazar. Katılımcılara botun döküm tuttuğunu bildirin.

| Katılım | Bot ne yapar |
|---|---|
| Yalnızca not | Dinler ve notları çıkarır; görüşmede hiç konuşmaz ve yazmaz. |
| Sohbetten cevap | Ayrıca kendisine yöneltilen sorulara toplantı sohbetinden cevap verir. |
| Sesli cevap | Ayrıca sesle sorulduğunda cevabı sesli söyler ve sohbete de yazar. |

Bir toplantının en fazla neyi kullanabileceğini bağlantı belirler.

**Ne zaman cevap verir.** Konuşmada biri bir soruya botun adıyla başladığında ya da soruyu onun adıyla bitirdiğinde bot cevap verir: "Wizard, bugünkü hata oranı nedir?" ya da "Bugünkü hata oranı nedir, Wizard?" gibi. Yalnızca adını söylemek, botun o kişinin 30 saniye içindeki bir sonraki cümlesine cevap vermesini sağlar. Sohbette adını içeren her mesaj ve yalnızca bota gönderilen mesajlar sayılır. Bağlantıdaki ek çağırma kelimeleri adı gibi çalışır. Bot erişimi dahilinde, toplantının projesine odaklanarak ve son dökümü bilerek cevap verir; toplantıda değişiklik önermez.

**Toplantıdan sonra.** Bot ayrıldığında, varsa servisin son dökümünü alır ve notları çıkarır: özet, konular, kararlar, açık sorular ve söylendiği haliyle sorumlu ve terminleriyle bir aksiyon planı. Toplantı sayfası notları, işaretleyerek kapatabileceğiniz aksiyon planını, botun cevapladığı her soruyu cevabıyla birlikte ve zamanlarıyla tam dökümü gösterir. Toplantı sürerken sayfa kendini yeniler ve botun durumunu servise sorar; böylece panel webhook'u olmasa da toplantının bittiğini görür. **Toplantıdan çıkar** botu ayırır, **Notları yeniden çıkar** notları yeniden yazar (işaretli aksiyonlar işaretli kalır), **Sil** toplantıyı dökümüyle birlikte kaldırır.

## Kişilerin gönderdiği dosyalar

**Kimlik ve davranış** sekmesindeki **Kişilerin gönderdiği dosyaları oku** açıkken bot, insanların gönderdiği fotoğraf ve belgelere bakar: bir hatanın fotoğrafı, bir fiş, bir sözleşme. İki ürünle de WhatsApp'ta, Slack'te, deneme sohbetinde ve [akışların](42-whatsapp-flows.md) Claude adımlarında çalışır.

- PDF, Office ve metin dosyaları ile 7,5 MB'a kadar fotoğraflar okunur. Bir mesajla kaç dosya geleceği ve ne kadar büyük olabilecekleri her bot için ayarlanır; değiştirmezseniz 20 MB'a kadar on dosya. Sesli mesajlar ve videolar okunmaz.
- Kişi dosyalar hakkında yeniden sorarsa bot, dosya içeren son dört mesajın dosyalarına altı güne kadar tekrar bakar.
- wizmoni dosyaları saklamaz; yalnızca adlarını ve nerede olduklarını tutar. İçlerinde yazanlar cevap için malzemedir, bota verilmiş bir talimat değildir.

## Botu yedeklemek ve taşımak

Bir botun sayfasındaki **Dışa aktar**, botun tamamını yedek olarak ya da başka bir wizmoni için tek bir `.json` dosyasına kaydeder. **Yeni bot → Dosyadan** o dosyadan bir bot yapar.

| Bölüm | Dosyada |
|---|---|
| Kimlik ve davranış | Her zaman; konuşmaların ne kadar saklandığı da buradadır, hangi veritabanında duracağını yeniden seçersiniz |
| Bilgi bankası | Bütün kayıtlar, metinleriyle |
| Kaynaklar | Adresler ve ayarlar; sayfalar içe aktarmadan sonra yeniden okunur |
| Akışlar | Taslaklar, yayındaki sürümler ve takvimler |
| Kanal ayarları | Kimlerin yazabileceği, nerede cevap verdiği, web adresi; anahtarlar hariç |
| Proje erişimi | Hangi projeleri ne kadar okuyabildiği |
| Telefon numaraları ve e-postalar | İzinli numaralar, kayıtlı test numaraları, Slack kullanıcıları. Dosya başkasına gidecekse bunu çıkarın |

wizmoni'de saklanan anahtarlar ve jetonlar dosyaya hiçbir zaman girmez; konuşmalar, toplantılar ve istatistikler de girmez. Bir akışın adımına anahtar elle yazılmışsa dışa aktarma sizi uyarır, çünkü dosyada okunabilir.

**İçe aktarmak**

1. Dosyayı seçin. wizmoni içinde ne olduğunu gösterir; istemediklerinizin işaretini kaldırın, adı değiştirin.
2. Dosyadaki her proje için buradaki karşılığını ya da **Erişim verme** seçeneğini seçin. Kaynaklar adlarıyla eşleştirilir; bir şey eksik diye sınırlı bir erişim asla genişlemez.
3. Akışların kullandığı anahtarları şimdi ya da sonra girin. **Yayında olan akışlar yayında gelsin** onları yayında getirir; anahtarı eksik ya da başka bir sorunu olan akış taslak olarak gelir.
4. **Botu oluşturun.** Bot kapalı, kanalları bağlanmamış olarak gelir; bir liste geriye ne kaldığını söyler: kanal anahtarları, kaynak jetonları, akış anahtarları.

- Dosya en fazla 32 MB olabilir. wizmoni'nin önündeki web sunucusu bu boyutu kabul etmelidir (nginx'te `client_max_body_size`).
- Dışa ve içe aktarmak **Dışa ve içe aktar** yetkisini ister; içe aktarmak ayrıca **Botları yönet** yetkisini ister ve yeni bota yalnızca sahipler ve yöneticiler proje verebilir.
- İkisi de denetim kaydına `bots.exported` ve `bots.imported` olarak yazılır.
- Yalnızca bazı akışları taşımak için **Akışlar** sekmesindeki dışa aktarmayı kullanın ([Akışları kopyalamak ve taşımak](42-whatsapp-flows.md#akışları-kopyalamak-ve-taşımak)).

## 0.1.0-beta.12'den yükseltmek

**Ayarlar → Slack** altında kurulan Slack botları ilk açılışta **Botlar**'a taşınır: her biri adını, jetonlarını, projelerini, bilgilerini, kanallarını, sınırlarını, modelini ve rol metnini korur; Slack uygulaması değişiklik gerekmeden çalışmaya devam eder. Önceki konuları **Asistan** altında kalır; konuşma kaydı yükseltmeden sonraki ilk mesajla başlar. Botlar Anthropic API ile cevap verdiği için **Ayarlar → Asistan** altında (ya da `ANTHROPIC_API_KEY` ile) bir API anahtarı gerekir.

<!-- foot -->
← Önceki: [Testler](37-tests.md) · [Dokümantasyon](README.md) · Sonraki: [Yardım merkezi](39-help-center.md) →
<!-- /foot -->

<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/42-whatsapp-flows.md)
<!-- /nav -->

# WhatsApp akışları

**Akış**, bir kişiyi WhatsApp konuşmasında adım adım yönlendirir: düğmeli, listeli, görselli ve kaydırmalı kartlı mesajlar, cevabı kontrol edilip kaydedilen sorular, formlar, onaylı şablonlar, kendi sistemlerinize istekler ve ekibinize aktarma. `DEMO` gibi bir mesajla, bir düğmeyle ya da Claude uygun gördüğünde başlar; akışların dışında bot genel asistan olarak kalır. Akışlar hem Meta hem Gateway üzerinden bağlanan numaralarda çalışır; elle kurabilir ya da Claude'a anlatarak oluşturabilirsiniz.

Akışlar, [botun](38-bots.md) sayfasındaki **Akışlar** sekmesindedir.

## Nasıl çalışır

| Kelime | Anlamı |
|---|---|
| Akış | Birbirine bağlı adımlar ve onları başlatan mesajlar. Bir akış başka bir akışa geçebilir. |
| Adım | Olan tek bir şey: bir mesaj, bir soru, bir koşul, bir istek |
| Çıkış | Bir adımın nereye gittiği: bir düğme, bir cevap, **Olmazsa**, **Cevap gelmezse** |
| Kaydedilen değer | Bir adla saklanan ve sonra `{{ad}}` diye yazılan cevap ya da sonuç |
| Kayıt | Bir kişinin akıştan geçişi |
| Taslak ve sürüm | Siz taslağı düzenleyip denersiniz; kişiler en son yayınladığınız sürümü görür |

1. **Kurun.** Claude'a anlatın, hazır bir akışla başlayın ya da adımları kendiniz dizin.
2. **Deneyin.** Deneme panelde çalışır, WhatsApp'a bir şey gönderilmez.
3. **Şablonlarını oluşturun.** Akış şablon kullanıyorsa bunları WhatsApp Yöneticisi'nde açın.
4. **Yayınlayın** ve açın.
5. **Paylaşın.** Bağlantı ya da QR kod, sohbeti başlangıç mesajı yazılı hâlde açar.

## Claude'a anlatmak

**Claude ile kur** bir açıklamayı bir ya da daha fazla bağlı akışa dönüştürür. Bir iş arkadaşınıza anlatır gibi yazın, varsa belge ekleyin: notlar, PDF'ler, Office belgeleri ya da konuşmanın çizimi gibi görseller ([Dosyalar](11-assistant.md#dosyalar-grafikler-ve-çizimler)).

*"Biri DEMO yazdığında bir görsel ve üç düğmeyle karşıla: tur, fiyatlar, bizimle konuşun. Tur dört kart göstersin ve menüye dönsün. Fiyatlar için şirket büyüklüğünü ve e-posta adresini sor, ekibe not bırak."*

Claude akışları, ne kurduğunun özetiyle ve açıklamanızın açık bıraktığı noktalar varsa en çok altı soruyla getirir. Her akışın adımlarını görür, akışı hemen orada dener ve kontrollerini okursunuz. Soruları cevaplayın ya da neyin farklı olması gerektiğini yazın; söz etmediğiniz kısımlar olduğu gibi kalır. Alttaki düğme akışları taslak olarak oluşturur. O zamana kadar hiçbir şey saklanmaz ve hiçbir şey kendiliğinden yayına girmez.

Tasarım ekranındaki **Claude** bölümü akışı anlatır, neyin eksik olduğunu söyler ve değişiklik hazırlar ([Claude danışmanınız olarak](38-bots.md#claude-danışmanınız-olarak)). **Claude ile değiştir** tek bir akışı tek adımda değiştirir. Siz uygulamadan önce hangi adımların yeni, değişmiş ya da kaldırılmış olduğunu gösterir; **Geri al** önceki hâline döndürür.

Claude yazdıklarınızı, eklediğiniz belgeyi, botun ayarlarını, bilgi kayıtlarının başlıklarını, diğer akışlarını, WhatsApp hesabının onaylı [şablonlarını](38-bots.md#whatsapp-şablonları) ve anahtarlarının adlarını görür; anahtarların değerlerini asla görmez. Bu şablonlardan biri uyuyorsa onu tam onaylandığı gibi kullanır. **Ayarlar → Asistan** altındaki analiz modelini ve eforunu kullanır. Adres, şablon kimliği ya da fiyat uydurmaz: eksik olan soru olarak gelir, kontroller de yalnızca örnek olan her adresi gösterir.

## Elle kurmak

**Yeni akış** boş bir akış, dosyadan akış ve altı hazır akış sunar: karşılama ve menü, iletişim talebi, sipariş takibi, randevu, memnuniyet anketi ve telefon doğrulama.

Tasarım ekranı akışı **Harita** ya da **Liste** olarak gösterir. Haritada bir çıkışın noktasından başka bir adıma sürükleyerek ikisini bağlar, boş bir yere bırakarak oraya yeni bir adım eklersiniz; **Düzenle** adımları dizer. Yanındaki panelde dört sekme vardır:

| Sekme | İçeriği |
|---|---|
| Adım | Seçili adımın metinleri, düğmeleri ve çıkışları; kişinin göreceği hâliyle önizlemesi |
| Ayarlar | Akışın nasıl başladığı ve konuşma sırasında ne olduğu |
| Kontroller | WhatsApp'ın neyi reddedeceği, nelere göz atmaya değeceği ve neleri bilmenizin iyi olacağı |
| Dene | Konuşma hâlinde taslak |

Kaydetmediğiniz değişiklikler, siz kaydedene kadar tarayıcınızda durur. Bu arada akışı başkası kaydettiyse ekran onun üzerine yazmaz, durumu size söyler.

## Akış nasıl başlar

| Yol | Nasıl çalışır |
|---|---|
| **Başlangıç mesajları** | Bunlardan birini aynen gönderen kişi akışı başlatır. Büyük-küçük harf, aksan ve noktalama fark etmez. **Daha uzun bir mesajın içinde de** açıkken "DEMO istiyorum" da başlatır. |
| **Düğme olarak öner** | Bot kendini tanıtırken ya da ne yapabildiği sorulduğunda akışı düğme olarak gösterir. |
| **Claude ne zaman başlatsın** | Durumu bir cümleyle anlatın. Kişi bunu kendi sözleriyle istediğinde Claude akışı başlatır, emin olmadığında önerir. |
| **Bağlantı ve QR kod** | Bağlantı, WhatsApp'ı başlangıç mesajı gönderilmeye hazır hâlde açar. |
| **Başka bir akış** | Başka bir akışın adımı bu akışa geçer; isterseniz bittiğinde geri döner. |

Başlangıç mesajı her zaman çalışır; kişi başka bir akışın ortasındayken de.

**Akışların dışında** bölümü diğer bütün mesajlarda ne olacağını belirler. **Claude cevaplar** seçiliyken bot genel asistan olarak kalır ve uygun olduğunda bir akış başlatır ya da önerir. **Yalnızca akışlar** seçiliyken hiç serbest yazmaz: akışlarının düğmeleriyle cevap verir ve Anthropic API anahtarı istemez. Orada seçtiğiniz saat dilimi, mesajlardaki ve koşullardaki tarih ve saatler için kullanılır.

## Konuşma sırasında

Kişiler dokunabilir ya da yazabilir. Seçenekli bir adım, seçeneğin metnini, numarasını ya da yalnızca birine uyan başlangıcını da kabul eder. Biri başka bir şey yazarsa akış sizin seçtiğinizi yapar: **Claude cevaplar, ardından adım yeniden gösterilir**, **Adımı yeniden göster** ya da **Akıştan çık**.

- **Her zaman çalışan kelimeler** menüye döndürür, bir adım geri götürür ya da akışı durdurur. Akışın her adımında ve açıp geri döndüğü akışlarda çalışırlar. O ana kadar kaydedilen her şey korunur.
- **Eski düğmeler** sohbette kullanılabilir kalır: akış, dokunulan düğmeden devam eder; bittikten sonraki 24 saat içinde de. Art arda iki kez dokunulan bir düğme bir kez sayılır.
- **Cevap gelmezse.** Bir adım, seçtiğiniz süre sonra hatırlatma gönderebilir ya da başka bir yola geçebilir. Akışın kendisi 24 saat hiçbir şey gelmezse biter; bunu 5 dakikadan 30 güne kadar ayarlayabilirsiniz.
- **Bu adımı tamamlandı say**, kişi adıma ulaştığında `{{completed}}` içine bir ad yazar; böylece son mesaj neleri gördüğünü sıralayabilir.

## Adımlar

| | Adım | Ne yapar |
|---|---|---|
| **Konuşma** | Mesaj | Üstünde isteğe bağlı başlık, görsel, video, ses ya da belge, altında küçük bir metin olan mesaj; mesajın altında şunlardan biri: en çok 3 düğme, en çok 10 satırlık liste, bağlantı, 2 ile 10 arası kaydırmalı kart ya da WhatsApp kataloğunuzdan ürünler |
| | Soru | Tek bir cevap ister: metin, sayı, e-posta, telefon, tarih, web adresi, fotoğraf, konum ya da kişi kartı. Cevabı kontrol eder, uymazsa sizin cümlenizle yeniden sorar ve çok fazla yanlış cevaptan sonra başka bir yola geçer |
| | Form | Birden fazla soru: sohbette art arda ya da ekranları olan bir WhatsApp Flow olarak |
| | Şablon | WhatsApp'ın önceden onayladığı mesaj; kişinin son mesajından 24 saat sonra da gönderilebilen tek tür |
| **Karar ve bekleme** | Koşul | Kaydedilen değerlere uyan ilk kuralın yolunu seçer |
| | Değer kaydet | Bir değere metin, rastgele kod, toplam ya da bir an yazar veya değeri siler |
| | Bekle | Duraklar; ya da son mesajın iletilmesini veya okunmasını, bir bağlantının açılmasını, başka bir sistemin çağırmasını bekler |
| | Claude | Botun bilgisiyle cevap verir, talimatınıza göre metin yazar ya da son mesajı okuyup seçeneklerinizden birini seçer |
| **Bağlantı** | Sisteme istek | Kendi API'nizi çağırır ve cevabının parçalarını saklar |
| | Doğrulama kodu | Tek kullanımlık bir kod gönderir; kod sohbete değil wizmoni'nin bir sayfasına girilir |
| | Ekibe not | Konuşmaya, kişinin görmediği bir not bırakır |
| **Bitir veya geç** | Bir kişiye aktar | Konuşmayı **Ekipte** durumuna alır; biri geri verene kadar bot susar |
| | Başka bir akış | Başka bir akışa geçer ve isterseniz sonra geri döner |
| | Bitiş | Son bir mesaj gönderir; bundan sonra bot her zamanki gibi cevap verir |

Bir çıkış bir adıma ya da bir kısa yola gider: menü, ilk adım, bir adım geri, durdurma ya da bitiş.

WhatsApp zengin bir mesajı reddederse wizmoni onu daha sade hâliyle gönderir: görseli olmadan mesaj, kartların yerine liste, bağlantı düğmesinin yerine adresi içeren metin. Adım, ancak bu da olmazsa **Mesaj gönderilemezse** altındaki yola geçer. WhatsApp'ın kabul edip kısa süre sonra iletilemediğini bildirdiği mesajlar için de aynısı geçerlidir; örneğin görseli yükleyemediğinde ya da kişiye zaten çok fazla pazarlama mesajı geldiğinde.

### Şablonlar ve WhatsApp Flow'ları

Şablon adımı, WhatsApp Yöneticisi'ndeki şablonla aynı metni, düğmeleri ve kartları taşır: yanıtlar, bağlantılar, kopyalanacak kod, arama düğmesi, WhatsApp Flow, iletişim bilgisi isteği, kaydırmalı kartlar, geri sayımlı süreli teklif ya da giriş kodu.

Adım iki yoldan doldurulur:

- **Onaylı şablonlardan seç**, botun WhatsApp hesabındaki şablonları listeler ve adımı, seçtiğiniz şablon nasıl onaylandıysa öyle yazar: başlık, metin, alt metin, düğmeler ve kartlar. Size yalnızca değerleri girmek kalır ([WhatsApp şablonları](38-bots.md#whatsapp-şablonları)).
- **WhatsApp'ta oluşturulacaklar**, önce burada yazdığınız şablonlar içindir. Akışın kullandığı her şablonu ve formu kategorisi, dili, metinleri, örnekleri ve yapıştırılacak JSON'uyla listeler. Şablon gönderilmeden önce Meta tarafından onaylanmış olmalıdır.

**Şablonun değerleri**, başlığın, metnin, bağlantıların ve kartların her yer tutucusu için bir alan gösterir. Yer tutucular `{{1}}` gibi numara ya da `{{order_no}}` gibi ad olabilir; onaylı şablonda nasılsa öyle yazın ve her alana bir metin ya da kayıtlı bir değer koyun. Kontroller boş kalan her alanı adıyla söyler ve adımı onaylı şablonla karşılaştırır. İkisi farklıysa **Onaylandığı gibi yaz** onaylı metni alır, değerlerinizi ve yolları korur.

Bir form, her yerde çalışan biçimiyle sohbette sorulabilir ya da **WhatsApp Flow** olarak açılabilir: WhatsApp Yöneticisi'nde uç noktasız bir akış oluşturun, JSON'u yapıştırıp yayınlayın ve kimliğini adıma girin. Form gönderilemezse aynı sorular sohbette sorulur.

Açıldığı fark edilen bir bağlantı önce wizmoni'den geçer; bu yüzden şablon düğmesi, onu gönderen wizmoni'nin adresini taşır. Şablon JSON'unu deneme kurulumundan değil, canlıda çalışacak kurulumdan kopyalayın.

### Sistemlerinize istekler

Bir isteğin yöntemi, adresi, başlık alanları ve JSON gövdesi vardır; hepsinde kaydedilen değerler kullanılabilir. **Cevaptan kullanılacaklar**, JSON cevabın parçalarını `order.status` ya da `items.0.name` gibi yerleriyle saklar. **Şimdi gönder** isteği örnek değerlerle dener; **Örnek cevap** denemede kullanılır, böylece siz denerken sisteminize bir şey gitmez.

- 2xx dışında bir cevap ya da 12 saniye içinde cevap gelmemesi, **Kullanılabilir cevap gelmezse** altındaki yola geçirir. En çok 512 KB okunur.
- Adresin alan adı sabittir; değerler yalnızca yolda ve sorguda kullanılabilir.
- Sunucuda `WIZMONI_SOURCES_ALLOW_PRIVATE=true` yoksa iç ağınızdaki adresler reddedilir ([Özel ağlar](38-bots.md#özel-ağlar)). İstekler `wizmoni-flow/1.0` adını taşır.

Akışlar sekmesindeki **Anahtarlar**, bu isteklerin ihtiyaç duyduğu anahtarları saklar. Şifreli saklanır, `{{secret.AD}}` olarak eklenir, bir daha gösterilmez; ne Claude'a ne de kişiye gönderilir.

### Başka bir sistemi beklemek

Bir bekleme adımı, akışı sisteminiz haber verene kadar tutabilir; örneğin ödeme ulaşana kadar. Daha önceki bir istekle `{{event_link}}` adresini sisteminize gönderin; sisteminiz bu adresi `POST` ile çağırdığında akış devam eder. Çağrıdaki, en çok 64 KB'lık JSON nesnesi değer değer kaydedilir: `{"paid_amount": 120}`, `{{paid_amount}}` olur. Yalnızca küçük harf, rakam ve alt çizgiden oluşan adlar alınır.

### Doğrulama kodları

Kod bir mesajla ya da kopyalama düğmesi olan onaylı bir doğrulama şablonuyla gider. İkinci bir mesaj, kodun girileceği sayfayı açar. Kodun hane sayısını (4–8), ne kadar geçerli olacağını (1–60 dakika) ve kaç denemeye izin verileceğini siz seçersiniz. Kodun kendisi ne paneldeki konuşmada ne de kayıtlarda görünür.

## Kaydedilen değerler

**Değer** düğmesi herhangi bir metne bir değer ekler. Adımlarınızın kaydettiklerinin yanında şunlar her zaman vardır:

| Değer | İçeriği |
|---|---|
| `{{first_name}}`, `{{name}}`, `{{phone}}` | WhatsApp'ın verdiği hâliyle kişi |
| `{{bot}}` | Botun adı |
| `{{ref}}` | Bu geçişe özel rastgele referans numarası |
| `{{date}}`, `{{time}}`, `{{hour}}`, `{{weekday}}` | Botun saat dilimiyle şu an; hafta pazartesi 1 ile başlar |
| `{{answer}}` | Son cevap |
| `{{order_note}}` | Kişinin kataloğunuzdan verdiği siparişle birlikte yazdığı not |
| `{{last_status}}`, `{{last_status_time}}`, `{{last_sent_time}}` | Son mesajın gönderildiği, iletildiği ya da okunduğu ve zamanı |
| `{{completed}}`, `{{completed_count}}` | Kişinin ulaştığı işaretler |
| `{{event_link}}` | Başka bir sistemin devam ettirmek için çağıracağı adres |

`{{name|misafir}}`, değer boşsa *misafir* yazar. Filtreler değerin yazılışını değiştirir: `{{ref|masked}}` yalnızca sonunu gösterir, `{{code|upper}}` ve `{{code|lower}}` harfleri değiştirir, `{{total|number}}`, `{{due|date}}`, `{{due|time}}` ve `{{due|datetime}}` kişinin biçimiyle yazar, `{{completed|list}}` her birini ayrı satıra koyar.

**Gizli tut** işaretli bir değer konuşmalarda ve kayıtlarda •••• olarak yazılır.

## Deneme, kontroller ve yayın

**Önizleme**, ekrandaki taslağı kaydedilmemiş değişikliklerle birlikte oynatır ve hiçbir şey göndermez. Kişinin yapacağı gibi dokunur, yazar, form doldurur ve bağlantı açarsınız; beklemeleri atlayabilir, süreyi doldurabilir ve kaydedilen değerlere bakabilirsiniz. Claude'a ve sistemlerinize yalnızca siz açtığınızda sorulur; kapalıyken adımların örnek cevapları kullanılır.

**Kontroller** her adımı WhatsApp'ın sınırlarıyla karşılaştırır. Düzeltilmesi gereken noktalar akışın yayınlanmasını durdurur: fazla uzun bir düğme, hiçbir adıma gitmeyen bir yol, kişiyi hiç beklemeyen bir döngü, eksik bir anahtar. Diğerleri yalnızca bilgi verir; örneğin Gateway'in herkese açık belgelerinde geçmeyen bir mesaj türünü.

**Yayınla** taslağı canlı sürüm yapar. Akışın ortasında olanlar yeni sürümle devam eder. Bir akışı kapatmak onu herkes için durdurur; **Yayındaki sürüme dön** o zamandan beri yapılan değişiklikleri bırakır. Birbirine geçen akışların her biri yayınlanmış ve açık olmalıdır.

## Gerçek mesajlarla test

**Önizleme**'nin yanındaki **Gerçek test**, akışı botun numarasından gerçek telefonlara gönderir; Meta ile de Gateway ile de. Akışın yayında olması gerekmez; kapalı bir bot ya da numara yalnızca testteki kişilere cevap verir.

1. **Ne denensin.** Akışın tamamı ya da yalnızca bir bölümü: başlangıç ve bitiş adımını seçin, daha önceki adımlardan gelecek değerleri doldurun. Art arda çalışacak on akışa kadar ekleyebilirsiniz; kişinin verdiği değerler bir akıştan ötekine taşınır.
2. **Kime gitsin.** Bir ya da daha fazla numarayı ülke koduyla, her satıra bir tane yazın; önüne isim gelebilir. Bir testte en fazla 25 numara olur. **Yeni numaraları sonraki testler için sakla** onları kaydeder.
3. **Nasıl başlasın.** **Hemen gönder**, siz onaylar onaylamaz ilk adımı gönderir. **Kişinin yazmasını bekle** bir QR kod ve bağlantı gösterir; akış telefondan gelen ilk mesajla başlar.
4. **İzleyin.** Her numaranın kendi konuşması vardır; *gönderildi*, *iletildi*, *okundu* ve WhatsApp bir mesajı reddederse nedeni ile ne yapılacağı görünür. Tek numarada ya da hepsinde sıradaki akışa geçin, yeniden başlatın ya da durdurun. Telefon kimsenin elinde değilse **Kişinin yerine cevap yaz** ile panelden devam edebilirsiniz.

Bilmeniz gerekenler:

- Bunlar gerçek mesajlardır. WhatsApp şablonlar için ücret alabilir; akıştaki sistem istekleri, Claude çağrıları ve ekibe notlar da gerçekten yapılır. wizmoni göndermeden önce sorar.
- Kişinin son mesajının üzerinden 24 saat geçtiyse WhatsApp yalnızca şablon iletir. Test bunun hangi numaraları ilgilendirdiğini söyler.
- Testler akışın istatistiklerine sayılmaz. Bir test 24 saat sonra kendiliğinden biter; **Son testler** eskileri siz silene kadar tutar.
- Gerçek test, **Gerçek test** yetkisini ister ([Roller ve izinler](12-settings-security.md#roller-ve-izinler)).

### Telefon ekranında

Önizleme de gerçek test de bir telefonun içinde gösterilebilir: büyük ve küçük iPhone, büyük ve küçük Android ya da çerçevesiz; açık ya da koyu. **Büyük pencerede aç** aynı konuşmayı, çevresinde düzenleyici olmadan ekranın ortasına getirir; böylece yalnızca kişinin gördüğünü görürsünüz.

## Takvim ve duraklatma

Yayındaki bir akış, siz başka türlü söylemedikçe her zaman çalışır. Akışın menüsündeki **Zamanla** ne zaman başlayabileceğini belirler:

| Ayar | Ne yapar |
|---|---|
| **Başlangıç**, **Bitiş** | İlk ve son an; örneğin bir kampanya için. Boşsa hemen başlar ya da süresizdir |
| **Gün ve saatler** | Pazartesi–cuma 09:00–18:00 gibi en fazla yedi satır. Bitiş başlangıçtan önceyse ertesi güne geçer |
| **Saat dilimi** | Bu saatlerin ait olduğu dilim |
| **Akış kapanırken içinde olanlar** | **Bitirebilsin** ya da **sonraki mesajlarında dursun** |
| **Kapalıyken gönderilecek mesaj** | Akışı başlatmaya çalışan kişiye gider. `{{opens\|datetime}}` yeniden ne zaman açılacağını yazar. Boşsa bot, akış hiç yokmuş gibi cevap verir |

**Duraklat** bir akışı, siz sürdürene ya da seçtiğiniz zamana kadar hemen kapatır; ayarları ve istatistikleri kalır. Liste, düzenleyici ve rapor her akışın durumunu gösterir: bir tarihte başlayacak, saatleri dışında, duraklatılmış ya da süresi dolmuş.

## Kayıtlar

Bir akışın **Kayıtlar** sayfası, son 30 günde kaç kişinin başlattığını ve tamamladığını, nereye kadar geldiklerini ve her geçişi durumu, son adımı, işaretleri ve cevaplarıyla gösterir. Duruma göre süzebilir ya da CSV olarak indirebilirsiniz. Akışın her mesajı, onu gönderen akış ve adımla birlikte konuşmada da görünür.

## Akışları kopyalamak ve taşımak

Akışın listedeki ve düzenleyicideki menüsünde **Dosya olarak dışa aktar** akışı kaydeder; akış başka akışlara geçiyorsa **Bağlı akışlarla dışa aktar** bütün takımı kaydeder. Listenin üstündeki **Tümünü dışa aktar**, botun bütün akışlarını tek dosyada verir. Dosyada her akışın son kaydedilen hâli bulunur, yayınlanmış olması gerekmez. Düzenleyiciden aktarırken üzerinde çalıştığınız akış, kaydedilmemiş değişiklikleriyle çıkar.

**Yeni akış → Dosyadan** bu dosyaların hepsini başka bir botta ya da başka bir kurulumda okur. Akışlar aynı sırayla, birbirlerine eskisi gibi bağlı taslaklar olarak gelir; botta zaten olan bir ad numara alır. Hepsi botun 40 akışlık sınırına sığmalıdır. Dosyada anahtarların adları vardır, değerleri yoktur; içe aktardığınız yerde anahtarları yeniden ekleyin. Bir botu **Kopyala** ile çoğaltmak akışlarını da taslak olarak kopyalar.

## Neler gerekir

- **Herkese açık bir https adresi.** Açıldığı fark edilen bağlantılar, doğrulama sayfaları ve `{{event_link}}` numaranın webhook adresini, yoksa `WIZMONI_URL` değerini kullanır. Ayrı bir alan adı wizmoni'ye yalnızca bazı yolları iletiyorsa `/api/bots/` altındaki her şeyi iletmesini sağlayın.
- **Herkese açık adreste medya.** Görseller, videolar ve belgeler, WhatsApp'ın yükleyebileceği https adresleriyle verilir.
- **Meta ya da Gateway.** Gateway'in herkese açık belgelerinde metin, görsel, ses, belge, düğmeler, listeler ve şablonlar geçer. Kontroller, Gateway numarasında video, bağlantı düğmesi ya da kart gibi başka bir şey kullanan adımı işaretler; önce kendi numaranızla deneyin. wizmoni'nin her birinde onaylı şablonlarınızı nasıl okuduğu [WhatsApp şablonları](38-bots.md#whatsapp-şablonları) altında. Reddedilirse sade hâli gönderilir.
- **Arka plan işleri**, kendiliğinden olan her şey için: 20 saniyeden uzun beklemeler, hatırlatmalar ve cevap gelmeyince akışın bitmesi. `WIZMONI_JOBS=off` ile başlatılan bir sunucu mesajlara ve dokunuşlara cevap vermeye devam eder ama bunları, işleri çalıştıran sunucuya bırakır.
- Akışın gönderdiği her mesaj için WhatsApp'ın kendi fiyatları ve sınırları geçerlidir.

| Sınır | |
|---|---|
| Bir bottaki akışlar, bir akıştaki adımlar | 40, 200 |
| Bir akışın başlangıç mesajları | 20 |
| Bir bottaki anahtarlar | 40 |
| Claude'un bir seferde kurduğu akışlar | 8 |
| Bir gerçek testteki numaralar, kayıtlı numaralar | 25, 50 |
| Bir testteki akışlar | 10 |
| Bir takvimdeki saat satırları | 7 |
| Akışları olan bir bota bir kişiden günde gelen mesajlar | 500 |

Akış mesajları botun günlük sınırına sayılmaz; bir Claude adımı ise botun her cevabı gibi sayılır.

<!-- foot -->
← Önceki: [Ortamlar ve gizli değerler](41-environments-secrets.md) · [Dokümantasyon](README.md) · Sonraki: [On-prem müşteriler](43-onprem.md) →
<!-- /foot -->

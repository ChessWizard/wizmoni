<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/32-dashboards-views-search.md)
<!-- /nav -->

# Panolar, kayıtlı görünümler ve arama

İhtiyacın olana daha hızlı ulaşmanın üç yolu var. **Gözlem → Panolar**, metriklerden, sağlıktan, olaylardan, deploy'lardan, güvenlikten, maliyetlerden ve kendi sorgularından kendi panolarını kurar; ister elle, ister ne görmek istediğini Claude'a anlatarak. Bunları paylaşabilir ve rapor olarak gönderebilirsin. **Kayıtlı görünüm**, bir sayfayı filtreleri ve sekmeleriyle hatırlar. **Arama** (⌘K ya da Ctrl K), açabildiğin projelerdeki her şeyi bulur ve sık kullanılan komutları çalıştırır.

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/dashboards-tr-dark.gif"><img alt="Claude'un tek cümleden kurduğu bir pano, ardından siparişleri ve sistem sağlığını gösteren hazır bir pano" src="../assets/dashboards-tr.gif"></picture>

## Panolar

Bir projenin panoları **Gözlem → Panolar** altında listelenir. Her kart panonun adını ve açıklamasını, kaç widget'ı olduğunu ve bunların türlerini, varsayılan zaman aralığını, panoyu kimin kurduğunu ve en son ne zaman değiştiğini gösterir.

### Pano oluşturmak

**Yeni pano** bir ad, isteğe bağlı bir açıklama ve **Başlangıç** seçimi ister:

- **Hazır pano** kaynak sağlığını, açık bulguları, süren olayları ve en fazla dört kaynağın her biri için bir metrik grafiğini içerir. Bu kaynaklar, cluster üyeleri sayılmadan, projenin adına göre ilk kaynaklarıdır. Türünün bir eşik değeri varsa her birine eşikli bir tek değer de eklenir: NATS için JetStream depolaması, Redis ve ClickHouse için bellek, PostgreSQL için bağlantılar, worker için kuyruk birikimi, API için hata oranı.
- **Boş pano** düzenleme modunda açılır; widget'ları kendin eklersin.
- **Claude'a anlatın**, ne görmek istediğini kendi cümlelerinle sorar. Claude panoyu kaynaklarına ve canlı metriklerine göre tasarlar; pano düzenleme modunda açılır, kaydetmeden önce kontrol edersin. Ad isteğe bağlıdır: boş bırakırsan adı Claude verir (bu ad kullanılıyorsa arkasına bir sayı gelir), özeti de açıklama olur. Bkz. [Claude ve panoların](#claude-ve-panoların).

Adlar proje içinde tekildir. **Çoğalt**, panoyu yerleşimiyle birlikte senin panon olarak kopyalar ve adını önce *Ad (kopya)*, sonra *Ad (kopya 2)* diye sürdürür.

### Widget'lar

**Widget ekle**, her türü nasıl göründüğünü anlatan küçük bir çizimle, beş grupta gösterir:

| Grup | Widget | Ne gösterir |
|---|---|---|
| Ölçümler | Metrik grafiği | Bir kaynağın en fazla dört serisi; alan, çizgi, yığın ya da çubuk olarak |
| | Tek değer | Tek bir serinin son, ortalama, en düşük ya da en yüksek değeri, eşiklerine göre renkli |
| | Gösterge | Aynı değer, başını ve sonunu senin belirlediğin ya da kendi kendine ayarlanan bir kadranda |
| | Sıralama | Aynı türden kaynakların bir metriğe göre karşılaştırması; örneğin en yoğun veritabanları |
| | Isı haritası | Bir metriğin ne zaman yükseldiği: haftanın gününe ve saatine göre ya da gün gün, son 7, 14, 28 ya da 90 gün için |
| Sağlık ve durum | Kaynak sağlığı | Kaç kaynağın çalıştığı, bozulduğu, kapalı olduğu ve her birinin durumu |
| | Durum geçmişi | Her kaynak ve kontrol için ne zaman çalıştığını, yavaşladığını, kısmen ya da tamamen kapalı olduğunu gösteren bir şerit |
| | Sentetik kontrol | Kontrolün durumu, son çalışması, 24 saatlik erişilebilirliği, gecikmesi ve son hatası |
| | SLO | Hedefe göre gerçekleşen oran ve hata bütçesinden ne kadar kaldığı; burn-rate alarmı çalarken bir uyarıyla |
| | Bulgular | Projenin ya da tek bir kaynağın açık bulguları, en yeniden başlayarak |
| Olaylar ve değişiklikler | Olaylar | Süren olaylar ya da en son olaylar; açık ve üstlenilmiş sayılarıyla |
| | Nöbet | Her çizelgede şu an kimin nöbetçi olduğu, ne zamana kadar ve sırada kimin olduğu |
| | Deploy'lar | Projenin ya da tek bir kaynağın son deploy'ları ve her birinden sonraki kontrolün bulduğu |
| | Pipeline'lar | Çalışan ve biten pipeline'lar; 7 günlük başarı oranı ve ortanca süreyle |
| Güvenlik ve maliyet | Güvenlik | Geçen ve kalan kontroller, süren saldırılar, engellenen adresler ve her günün başarısız kontrolleri |
| | Sertifikalar ve anahtarlar | 30, 60 ya da 90 gün içinde çalışmayı bırakacaklar, en yakından başlayarak |
| | Maliyetler | Zamana göre harcama; kaynağa, servise, bölgeye ya da başka bir gruba göre, önceki dönemle karşılaştırmalı |
| | Bütçe | Bu ayın harcaması bütçeye karşı ve ay sonu tahmini |
| Kendi içeriğin | Sorgu | Bir [Server Query Explorer](22-explorer.md) sorusunun cevabı, örneğin PostgreSQL ya da ClickHouse'ta salt okunur SQL; on bir [görünümden](#görünümler) biriyle |
| | Not | Markdown ile kendi metnin; örneğin ilk bakılacak yer ya da bir runbook bağlantısı |

Düzenleyicide solda ayarlar, sağda **canlı önizleme** vardır: widget'ın panoda görüneceği hâli, gerçek genişliği ve yüksekliğiyle, panonun zaman aralığındaki canlı veriyle. Yeni bir widget kendisine uyan bir kaynak ve metrikle açılır; böylece hemen bir şey görürsün. Her ayarın yanında ne işe yaradığını, hangi birimle yazıldığını ve hangi değeri ne zaman seçeceğini anlatan bir bilgi simgesi (ⓘ) vardır. Başlık isteğe bağlıdır; boş bırakırsan widget kaynağının adını alır. Bir pano en fazla 40 widget alır.

Metrik listesi, her metriğin neye ait olduğuna göre gruplanır: sunucu, bir akış, bir tüketici, bir ilişki, bir disk. Her metrik sade adını ve neyi ölçtüğünü anlatan bir satırı gösterir; filtre adlarda, açıklamalarda ve anahtarlarda arar.

#### Grafikler ve sayılar

- **Çizim**, metrik grafiğinin nasıl görüneceğini belirler: **Alan** her çizginin altını doldurur, **Çizgi** kesişen serileri ayrı tutar, **Yığın** onları üst üste toplar, **Çubuk** ise zaman adımı başına sayılar için uygundur. Bir grafik için birimi farklı metrikler seçersen, aynı ekseni paylaştıkları için bir uyarı görürsün.
- **Önceki dönemle karşılaştır**, bir önceki eşit süreyi kesikli çizgilerle çizer. Tek değerde, değerin ne kadar değiştiğini gösterir.
- **Uyarı çizgisi** ve **Kritik çizgi**, grafik boyunca bir çizgi çeker. Tek değerlerde ve göstergelerde eşikler sayıyı renklendirir; eşiğin üstünün mü altının mı kötü olduğunu sen söylersin. Eşikleri metriğin grafiğinde gösterilen kendi birimiyle yaz.
- **Grafiğin altında değer tablosu**, her serinin son, ortalama, en düşük ve en yüksek değerini listeler.
- Grafiğin üzerine gelince her serinin o andaki değeri görünür.

#### Durum geçmişi

Şeritte panonun zaman aralığının her parçası için bir işaret vardır: çalışıyor, yavaş, hatalı, kısmen kapalı ya da kapalı. wizmoni bunu zaten sakladığı üç şeyden çıkarır: ölçümler, kaydedilmiş *cevap vermiyor* sorunları ve bunların açtığı olaylar. Gri, o sırada hiçbir şeyin okunmadığı anlamına gelir; hiçbir zaman çalışıyor sayılmaz. Çalıştığı sürenin payı şeridin yanında yazar.

#### Listeler

Bulgular, olaylar, deploy'lar, pipeline'lar ile sertifikalar ve anahtarlar 3 ile 20 arasında satır gösterir ve kaç tane daha olduğunu söyler. İki ayar böyle bir widget'ı üzerinde çalışılabilen bir listeye çevirir: **Listenin üstünde arama kutusu** ve **Sabit satır sayısı yerine sayfa sayfa göster**. Bunlardan biri açıkken widget en fazla 100 kayıt okur. Kaynak sağlığının da bir arama kutusu vardır; projede çok kaynak varken işe yarar.

### Sorgu widget'ları

**Sorgu** widget'ı, [Server Query Explorer](22-explorer.md)'daki herhangi bir sorunun cevabını panoya koyar. Böylece pano, wizmoni'nin metriklerinin yanında kendi verini de gösterebilir: PostgreSQL'den saatlik sipariş sayısı, ClickHouse'tan başarısız işler, Redis'in en büyük anahtarları gibi.

- **Kaynak.** Bir kaynak ve bir soru seç, sonra parametrelerini doldur. PostgreSQL ve ClickHouse'ta **Salt okunur SQL** yazarken düzenleyici veritabanlarını, tabloları ve sütunları önerir; **Sorguyu çalıştır** cevabı widget'ı eklemeden önce gösterir. Explorer'ın sınırları burada da geçerlidir: yalnızca okuyan ifadeler, süre sınırı ve satır sınırı. Bir soru, explorer'da gerektirdiği rolü burada da ister; SQL için **operate** gerekir.
- **Zaman aralığı.** Bir parametredeki `{{from}}` ve `{{to}}`, panonun zaman aralığının başı ve sonu olur (Unix saniyesi). Örneğin PostgreSQL'de `WHERE created_at >= to_timestamp({{from}}) AND created_at < to_timestamp({{to}})`, ClickHouse'ta `WHERE timestamp >= toDateTime({{from}}) AND timestamp < toDateTime({{to}})`. Seçilen bir dönem için alınan rapor bunları o dönemle doldurur.
- **Sütunlar.** Sırayı sütunu sürükleyerek ya da oklarla değiştir, sütuna daha açıklayıcı bir ad ver ya da işaretini kaldırıp gizle. **Uzun değerleri tam göster**, uzun değerleri kesmek yerine satırları kaydırır. Bir satıra tıklamak, explorer'daki gibi bütün değerlerini tam olarak açar. Verdiğin adlar göstergelerde, etiketlerde ve raporlarda da kullanılır.
- **Yenileme.** **Yalnızca elle**, her dakika, 5 ya da 15 dakikada bir veya saatte bir. Cevap bir sonraki yenilemeye kadar saklanır; panoyu çok kişi açsa da sorgu yeniden çalışmaz. **Şimdi yeniden çalıştır** saklanan cevabı atlar. Explorer'ın denetim kaydına yazdığı veri okumaları burada da yazılır, ama her yenilemede yeni bir kayıt açılmaz.

#### Görünümler

**Gösterim**, cevabın nasıl görüneceğini belirler. Sorgu çalışınca wizmoni uygun sütunları seçer; bunları değiştirebilirsin.

| Görünüm | Ne gösterir | Ne ister |
|---|---|---|
| **Tablo** | Satırların kendisi; istersen [aranabilir, süzülebilir, sıralanabilir ve sayfalara bölünebilir](#tabloda-aramak-süzmek-ve-sayfa-çevirmek) | Özel bir şey istemez |
| **Sayı**, **Gösterge** | Tek bir sütunun ilk, son, toplam, ortalama, en küçük ya da en büyük değeri veya satır sayısı; birim ve eşiklerle | Sayısal bir sütun |
| **Kartlar** | Yan yana en fazla 12 değer: her sütun için ya da bir sütundaki her ad için bir tane | Sayısal sütunlar |
| **Çizgi**, **Alan** | Zamana göre değerler; istersen en fazla 8 seriye ayrılır. Alan bunları gölgeler ve ayrılan parçaları üst üste koyar | Bir zaman sütunu |
| **Çubuk** | Kategoriye göre değerler | Kategorileri içeren bir sütun |
| **Sıralama** | En büyük ya da en küçük 3 ile 50 değer, her biri kendi çubuğuyla | Adları içeren bir sütun |
| **Pasta** | Bir bütünün payları, en fazla 8 dilim; kalanı *Diğer* olur | Adları içeren bir sütun |
| **Huni** | Ziyaret, sepet, sipariş gibi en fazla 12 adım ve her birinde önceki adımdan devam edenlerin oranı | Her adım için sırayla bir satır |
| **Isı haritası** | Haftanın günü ve saat gibi iki sütuna göre bir değer, en fazla 60 × 30 hücre | Kenarlar için iki sütun |

`GROUP BY` ile gelen bir gün gibi saati olmayan bir tarih, saat dilimi ne olursa olsun her okuyan için aynı gün kalır.

#### Tabloda aramak, süzmek ve sayfa çevirmek

Tablo, satırları sorgunun döndürdüğü sırayla ve ilk 200 satırıyla gösterir. Panoyu açanların tabloyla neler yapabileceğini **Tablo araçları** altında sen belirlersin. Sen açana kadar hepsi kapalıdır:

- **Arama kutusu**, tablonun gösterdiği herhangi bir değerle satır bulur.
- **Filtrelenebilen sütunlar** (en fazla 8), her biri için tablonun üstüne bir filtre koyar. Filtrenin ne sunacağını sütunun değerleri belirler: az sayıda farklı değer varsa seçilecek bir liste, metnin bir parçası, en küçük ve en büyük sayı, zaman ve günler için başlangıç ve bitiş ya da evet ve hayır.
- **Başlığa tıklayarak sıralama** önce artan, sonra azalan sıraya geçer, sonra sorgunun kendi sırasına döner.
- **Sayfalara böl**: sayfada 10, 25, 50 ya da 100 satır. Böylece yalnızca ilk 200 satıra değil, hepsine ulaşılır.
- **Açılış sırası** ve **Tablo şu filtreyle açılır**, tablonun başladığı sırayı ve filtreleri belirler; örneğin yalnızca başarısız siparişler, en yeniler üstte. Bakanlar bunları yine değiştirebilir ya da tüm satırları gösterebilir.

Birinin araması, filtresi ya da sıralaması başkaları için hiçbir şeyi değiştirmez ve sayfayı kapatınca kaybolur. Araçlar paylaşılan panolarda da çalışır. Yalnızca sorgunun döndürdüğü satırlara bakarlar: sorgu satır sınırında durduysa tablo bunu söyler; sınırı artırabilir ya da SQL'i daraltabilirsin.

#### Birden çok kaynağı birleştirmek

Tek bir sorgu widget'ı aynı anda en fazla beş kaynağı okuyabilir: farklı veritabanları, farklı türler, hatta farklı kaynaklar; örneğin PostgreSQL'deki siparişler, ClickHouse'taki olaylar, Redis'teki bir sayaç ve NATS'taki bir stream. İlk kaynağın altındaki **Kaynak ekle** başka bir kaynak ve soru seçer; ilk kaynak `a`, sonrakiler `b`, `c` diye adlanır. Her kaynak senin yetkinle çalışır ve tek başına çalıştırmışsın gibi denetim kaydına yazılır; her biri cevabını kendi yenilemesine kadar saklar.

- **Satırları eşleştir**, kaynakları SQL'deki join gibi ilişkilendirir. Her kaynak için, değerleri bir satırı bir satıra bağlayan üstteki sütunu ve bu kaynağın sütununu seç; örneğin `id` ile `customer_id`, bir bölge ya da bir zaman. Kaynağın sütunları harfiyle gelir, örneğin `b.total`. **Yalnızca eşleşen satırlar** iki tarafta da bulunan satırları tutar; **Üstteki her satırı koru** üstteki satırları tutar ve eşleşme olmayan yerde kaynağın sütunlarını boş bırakır; **İkisinin de her satırını koru** hiçbir şeyle eşleşmeyen kaynak satırlarını da ekler. Değerler değer olarak karşılaştırılır: 5 sayısı `"5"` metniyle eşleşir, **Büyük/küçük harfe duyarlı metin** işaretlenmedikçe metinde büyük/küçük harf yok sayılır ve zamanlar dakikaya, 5 ya da 15 dakikaya, saate ya da güne yuvarlanabilir; böylece birkaç saniye arayla alınan ölçümler buluşur. Üçüncü bir kaynak, ikincinin getirdiği sütunlarla eşleşebilir (`b.sku`).
- **İlişkili görünüyor**, bir kaynağın henüz eşleşen sütunu yokken çalıştırmadan sonra çıkar: adları birbirine benzeyen ve değerleri en çok örtüşen sütun çiftlerini, ortak değer oranıyla gösterir. Birine tıklamak onu ayarlar.
- **Birden çok veritabanı tek grafikte.** Zaman sütunlarında **İkisinin de her satırını koru** ve bir yuvarlamayla eşleştir, sonra **Çizgi**, **Alan** ya da **Çubuk** görünümünde her kaynaktan serileri seç.
- **Alt alta ekle**, kaynakların satırlarını alt alta koyar; örneğin iki bölgedeki aynı tablo. Aynı adlı sütunlar hizalanır. Hizalamak için bir kaynağın sütunlarını **Bu kaynağın sütun adları** altında yeniden adlandır; `_source` satırın hangi kaynaktan geldiğini söyler.
- **Hesaplanan sütunlar**, kaynaklar birleştikten sonra her satırda hesaplanır: sütun adlarını süslü parantezle, `+ - * /` ve parantezle yaz, örneğin `{b.errors} / {requests} * 100`. Boş bir değer ya da sıfıra bölme hücreyi boş bırakır; bir formül kendinden önce tanımlanan hesaplanan sütunu kullanabilir.
- **Sınırlar.** Birleşik bir cevap en fazla 5.000 satır tutar; fazlası kesilir ve kesildiği belirtilir. Hata veren kaynak hatada adını söyler (*b kaynağı: …*); o düzelene kadar diğerleri de gösterilmez.

Claude da böyle bir widget planlayabilir; ama yalnızca tablolarını okuyabildiği PostgreSQL ve ClickHouse kaynakları arasında ve ancak her kaynak cevap verirse tutar.

### Panoyu düzenlemek

Pano 12 sütunlu bir ızgaradır. Bir widget 2 ile 12 sütun genişlikte ve 140 piksellik 1 ile 8 satır yükseklikte olur. Düzenleyici sık kullanılan boyutları tek tıkla (**1/4**, **1/3**, **1/2**, **2/3** ve **Tam**; **Kısa**, **Orta**, **Uzun** ve **Çok uzun**), aradakileri bir kaydırıcıyla sunar.

**Düzenle** yerleşim araçlarını açar:

- **Taşımak** için widget'ı başlığından sürükle. Onu nerede tutuyorsan oraya gider, boş bir yere de girer; oradaki widget'lar yer açar. Sürüklemeye devam edince eski yerlerine dönerler, yalnızca yolda olanlar oynar. Pencerenin üst ya da alt kenarına gelince sayfa kayar.
- **Boyutlandırmak** için sağ alt köşesinden sürükle. Boyut ızgaraya oturur.
- Sürüklerken **Esc** her şeyi eski yerine koyar.
- **Klavyeyle** başlığın solundaki tutamaca odaklan: ok tuşları widget'ı taşır, **Shift** + ok tuşları boyutlandırır. Ekran okuyucu yeni konumu okur.
- **Geri al** ve **Yinele** (⌘Z ve ⇧⌘Z ya da Ctrl Z ve Ctrl Y), ne yapmış olursan ol en fazla 100 adımı geri alır: taşıma, boyutlandırma, ekleme, kaldırma, değişen ayarlar ya da Claude'dan gelen bütün bir değişiklik grubu.
- Başlığın sağındaki düğmeler widget'ı düzenler, çoğaltır ve kaldırır.

Bir widget'ın üstündeki boşluklar kapanır; bu yüzden panoda hiç boş satır kalmaz. 860 piksele kadar genişlikteki ekranlarda widget'lar okunma sırasıyla tek sütunda dizilir; başlıktaki oklar bu sırayı değiştirir.

**Kaydet**, panoyu açan herkes için saklar. **Vazgeç** değişikliklerini atar. Kaydedilmemiş değişikliklerle sayfadan çıkmak istersen önce sorulur.

### Claude ve panoların

Sen ne istediğini söylersin, bunun pano için ne anlama geldiğini Claude çıkarır: neyin ekleneceğini, neyin değişeceğini, neyin taşınacağını ve neyin kaldırılacağını. Önceden seçmen gereken bir şey yoktur.

- **Claude ile düzenle**, değiştirebildiğin her panoda durur, düzenleme modunun dışında da. Örneğin: *birikim grafiği pano genişliğinde olsun, notu kaldır, sağ üstte API'nin hata oranı görünsün, sipariş tablosuna arama kutusu koy*.
- Boş bir panoda **Claude ile tasarla** ve pano oluştururken **Claude'a anlatın**, panonun ne için olduğunu sorar. Örneğin: *hangi NATS tüketicileri geride kalıyor, API'nin hata oranı ve gecikmesi, veritabanlarının bağlantısı tükeniyor mu*.

Beğendiğin bir panonun görseli ya da ihtiyacın olan sayıların listesi gibi dosyalar ekleyebilirsin. Kutunun altındaki örnekler kutuyu senin için doldurur.

#### Claude ne önerir

Hiçbir şey değişmeden önce her bir değişikliği görürsün:

- panonun yeni hâlini gösteren, yeni ve değişen widget'ların işaretli olduğu küçük bir harita;
- her widget'ı canlı veriyle çizilmiş olarak **Eklenecekler**;
- *Genişlik: 6 → 12* ya da *Kritik eşik: — → 500* gibi, her ayarı önceki ve sonraki hâliyle, varsa yeni SQL ya da metinle gösteren **Değişecekler**;
- **Kaldırılacaklar**;
- yeni bir ad, açıklama ya da açılış dönemi istediysen **Panonun kendisi**.

Her değişiklik, Claude'un onu neden yaptığını söyler ve istediğini dışarıda bırakabilirsin. **Değişiklikleri uygula**, kalanları tek adımda panoya koyar; bu yüzden tek bir **Geri al** hepsini geri alır. Pano düzenleme modunda kalır ve sen **Kaydet** diyene kadar hiçbir şey saklanmaz. **Yeniden sor** isteğe geri döner.

Claude yalnızca isteğinin konusu olan şeylere dokunur; gerisi yerinde kalır. Değişmesi gereken bir şey yoksa iş uydurmak yerine bunu söyler. İsteğin gerektirdiği ama wizmoni'nin ölçmediği şeyler uydurulmaz, listelenir.

Bu projede olmayan bir kaynağa, metriğe, SLO'ya, kontrole, bütçeye ya da çizelgeye veya rolünün kapsamadığı bir şeye işaret eden öneri dışarıda bırakılır; nedenlerini açıp okuyabilirsin. Uymayan tek bir ayar, widget kaybedilmeden atlanır. SQL sen görmeden önce denenir; sorgusu hata veren widget hatasıyla birlikte dışarıda kalır.

#### Claude ne okur

- projenin kaynaklarını, her birinin şu an kaydettiği metrik anahtarlarını ve her metriğin neyi ölçtüğünü;
- SQL çalıştırabiliyorsan en fazla altı PostgreSQL ve ClickHouse kaynağının tablolarını ve sütunlarını;
- projenin SLO'larını, sentetik kontrollerini, maliyet bütçelerini ve nöbet çizelgelerini;
- asistanın kullandığı canlı bağlamı: açık bulgular, ilişkiler, kapasite tahminleri, son akışlar ve yedekler;
- panodaki widget'ları ayarları ve yerleriyle, bir de eklediğin dosyaları.

Claude, **Ayarlar → Asistan**'ın senin başlattığın analizler için belirlediği motor, model ve eforla çalışır: Anthropic API, wizmoni sunucusundaki Claude Code ya da kendi makinendeki Claude (bkz. [Asistan](11-assistant.md)). Başlıklar, gerekçeler ve özet panelin dilinde gelir. Bir istek en fazla 16 widget ekler; metin, Claude'un kendi izin verdiği uzunlukta olabilir. Her istek metni, modeli, sonucu ve dışarıda kalanlarla birlikte **İçgörüler → Analizler** altında *Pano tasarımı* olarak saklanır.

### Zaman aralığı ve yenileme

Pano kendi varsayılan aralığıyla açılır: 15 dakika, 1, 6 ya da 24 saat, 7 ya da 30 gün. Düzenleme modunun dışında aralık seçici aralığı yalnızca senin için değiştirir ve adreste tutar (`?range=24h`); böylece bir bağlantı aynı aralıkla açılır. Düzenleme modunda seçtiğin aralık, kaydettiğinde panonun varsayılanı olur. Her widget 30 saniyede bir yenilenir; sorgu kendi yenilemesini izler.

**Özel**, en fazla 366 günlük herhangi bir başlangıç ve bitiş seçer: bugün, dün, bu ya da geçen hafta, bu ya da geçen ay, ya da tarihleri kendin yazarsın. Başlangıç ve bitiş tarayıcının saat dilimine göre okunur; geleceğe uzanan bir aralık şu anda biter. Aralık adreste kalır (`?startDate=2026-10-01T00:00&endDate=2026-11-30T23:59`), böylece bir bağlantı aynı dönemi açar. Özel aralık hiçbir zaman panonun varsayılanı olarak kaydedilmez. Bakanlar zaman aralığını değiştirebiliyorsa paylaşılan pano da özel aralık sunar.

Seçilen dönemin her widget'a etkisi:

| Widget'lar | Seçilen dönemde |
|---|---|
| Metrik grafiği, tek değer, gösterge, sıralama, durum geçmişi | O dönemin değerleri |
| Isı haritası | Dönemin sonuna kadarki 7 ile 90 günü |
| Bulgular, olaylar | Dönem içinde herhangi bir anda açık olanlar |
| Deploy'lar, pipeline'lar | O döneminkiler, 7 günlük rakamlar olmadan |
| Sentetik kontrol, SLO | Dönemin erişilebilirliği ve gerçekleşen oranı |
| Maliyetler | Widget'ta ayarlanan dönem yerine bu dönem |
| Bütçe | Dönemin bittiği ay |
| Güvenlik | Bugünün sayıları; grafik dönemi kapsar |
| Sorgu | `{{from}}` ve `{{to}}` bu dönemle dolar |
| Kaynak sağlığı, nöbet, sertifikalar ve anahtarlar | Her zaman şu an |

**Ayrıntılar** panonun adını ve açıklamasını değiştirir.

### Panoyu kim değiştirebilir

Projeyi açabilen herkes panolarını görür. Geliştiriciler pano oluşturur ve kendi kurdukları panoları değiştirip silebilir. Yöneticiler her panoyu değiştirip silebilir. Sorgu yazmak ve değiştirmek ayrı bir yetkidir (**Sorgu widget'ları**): bu yetkisi olmayan biri panoyu yine düzenleyip kaydedebilir, ama sorguları olduğu gibi kalır.

Bazı widget'lar konsolun kendi bölümünün gösterdiğini gösterir ve aynı yetkiyi ister: **Nöbet**, **Deploy'lar**, **Pipeline'lar**, **Güvenlik**, **Sertifikalar ve anahtarlar** ve **Maliyetler**. Bu yetkisi olmayan kişi bunu söyleyen bir satır görür; veri tarayıcısına hiç gitmez.

Bir widget yalnızca bu projenin kaynaklarını, SLO'larını, kontrollerini, bütçelerini ve çizelgelerini gösterebilir. wizmoni bunu pano kaydedilirken denetler; widget veri API'si de yalnızca panonun ait olduğu projeyi okur. Bir widget'ın kaynağı silinirse widget eski rakamlar göstermek yerine bunu söyler.

### Panoyu paylaşmak

**Paylaş**, panoya kendine ait bir bağlantı (`/d/<token>`) verir. Bu bağlantı panoyu konsolun menüleri olmadan, yalnızca okunur gösterir.

| Erişim | Bağlantıyı kim açabilir |
|---|---|
| **Kapalı** | Kimse; bağlantı açılmaz |
| **Şirket içi** | Bu konsola giriş yapmış herkes, proje dışında olsa da |
| **Şirket ağı** | Giriş yapmadan, listelediğin adreslerden gelen herkes (en fazla 32 adres ya da `10.0.0.0/8` gibi aralık). Duvar ekranları için uygundur. Ters proxy arkasında proxy, ziyaretçinin adresini `X-Real-IP` ya da `X-Forwarded-For` ile iletmelidir |
| **Herkese açık** | Bağlantıya sahip herkes. Arama motorlarından sayfayı dizine eklememeleri istenir |

- **Bağlantının süresi** süresiz ya da 1, 7, 30, 90 veya 365 gün olabilir.
- **Bakanlar zaman aralığını değiştirebilir** açık, **Bakanlar rapor indirebilir (PDF, Excel, CSV)** kapalı gelir; istersen değiştirirsin.
- Paylaşılan panodaki sorgu, nöbet, deploy, pipeline, güvenlik, sertifika ve maliyet widget'ları, paylaşımı oluşturan kişinin yetkileriyle okur. O hesap kapatılır, projeden çıkar ya da yetkisini kaybederse dururlar. Bakanlar, sorgunun ham hatası yerine sade bir mesaj görür.
- Bu widget'ların kimleri andığını düşün: nöbet widget'ı kişi adlarını, bir deploy da onu yapanı gösterir. Depolarına ve pipeline'larına giden bağlantılar paylaşılan panolarda yer almaz.
- **Şifre iste**, bağlantıyı açan herkesten, konsolda oturum açmış kişiler de dahil, yukarıdaki erişim kontrolünden sonra en az 8 karakterlik bir şifre ister. Şifre bir kez girildiğinde pano o tarayıcıda 12 saat açık kalır. Şifreyi değiştirmek ya da kapatıp yeniden açmak tüm açık oturumları kapatır; **Yeni bağlantı** şifreyi korur. Bir adresten 15 dakika içinde 10 hatalı şifre girilirse o adres 15 dakika dolana kadar bekler. Şifre yalnızca özet (hash) olarak saklanır.
- **Yeni bağlantı** eski bağlantıyı hemen geçersiz kılar.
- Bakanlar paylaşılan panonun üstünde ve şifre sayfasında kendi **dilini** ve **renk modunu** (açık, koyu ya da sistemin) seçer. Seçim, konsoldaki gibi kendi tarayıcılarında saklanır.
- Bakanlar zaman aralığını değiştirebiliyorsa, paylaşılan bağlantı konsoldaki gibi özel bir aralık taşıyabilir: `/d/<token>?startDate=2026-10-01T00:00&endDate=2026-11-30T23:59`; bakanın saat diliminde okunur, en fazla 366 gün. Widget'lar ve rapor indirmeleri bu aralığı izler. Bu izin yoksa tarihler yok sayılır ve pano kendi aralığını gösterir.
- **Özel alan adı**, **Şirket ağı** ve **Herkese açık** erişimde panoyu kendi alan adının kökünde sunar. Kurulumu durum sayfasının alan adıyla aynıdır (DNS, `Host` başlığını koruyan ters proxy, sonra **Kontrol et**); bkz. [Kendi alan adın](33-status-page-oncall.md#kendi-alan-adın). O alan adında yalnızca pano cevap verir.

### Raporlar

Panodaki **Raporlar** dört sekmeli bir pencere açar.

- **Dışa aktar** panoyu hemen indirir: **PDF** (grafikler, tablolar ve öne çıkan değerler, yazdırmaya hazır), **Excel** (bir özet sayfası ve her widget için filtrelenebilir bir sayfa) ya da **CSV (ZIP)** (ham veri, her widget için bir CSV dosyası). Excel ve CSV'de her tablo en fazla 5.000 satır taşır; PDF her tablonun ilk 40 satırını ve 8 sütununu gösterir.
- **Slack'e gönder**, projenin Slack kanallarından birine (bkz. [Bildirimler](10-notifications.md)) bir özet, seçtiğin biçimlerin indirme bağlantıları ve isteğe bağlı bir not gönderir. Bağlantılar 14 gün çalışır.
- **Zamanlanmış**, panoyu kendiliğinden gönderir: her gün, hafta içi, her hafta ya da her ay, seçtiğin saatte ve saat diliminde, bir Slack kanalına. Bir panoda en fazla 10 zamanlama olur. Zamanlama her zaman çalıştığı ana kadar uzanan bir aralığı kapsar (son 24 saat, son 7 gün gibi) ve onu en son kaydeden kişinin yetkileriyle çalışır.
- **Geçmiş**, raporları en yenisi önce, 30'ar 30'ar (**Daha fazla göster** eskilerini getirir) dönemleri ve gönderilip gönderilmedikleriyle listeler. Dosyaları 14 gün indirilebilir; kayıtlar 90 gün sonra silinir.

Rapor, widget'ı panonun çizdiği gibi çizer: aynı grafik biçimi, eşikler ve karşılaştırmayla; huniler ve ısı haritaları da dahil. Açılış filtreleri ya da sırası olan bir tablo rapora o hâliyle girer ve bu belirtilir.

#### Rapor dönemi

Rapor, panonun aralıklarından birini şimdiye kadar kapsar ya da **Tarih aralığı seç…** ile seçtiğin tarihleri:

- **Bugün**, **Dün**, **Bu hafta**, **Geçen hafta**, **Bu ay** ve **Geçen ay** tarihleri tek tıkla doldurur. Hafta pazartesi başlar.
- **Bitiş (dahil)** döneme dahildir: bitiş dakikası rapora girer; saat yazılmayan bir bitiş tarihi o günün tamamını kapsar.
- Tarihler, altlarında yazan saat diliminde okunur; yaz saati geçişleri hesaba katılır.
- Geleceğe uzanan bir dönem şu an biter. Bir dönem en fazla 366 gün olabilir.

Her widget dönemi [yukarıdaki tablodaki](#zaman-aralığı-ve-yenileme) gibi okur. Rapor, kâğıttaki bir sayfanın ihtiyaç duyduklarını ekler: bulgular ve olaylar ne zaman çözüldüklerini, sentetik kontrol ortalama ve en yüksek gecikmesini, durum geçmişi kesinti sayısını ve son kesintiyi taşır; şu anı gösteren her şey öyle işaretlenir. `{{from}}` ya da `{{to}}` kullanmayan bir sorgu rapor anındaki cevabını gösterir ve bunu söyler.

Grafikler seri başına en fazla 240 civarı noktayla çizilir ve dönemin başı için hâlâ saklanan en ince metrik verisinden okunur (ham değerler, dakikalık ya da saatlik özetler). Böylece bir yıllık rapor her ham değeri değil, özetleri okur. Saklanan veriden eski bir dönem değer göstermez.

Aynı dönem betikler için bir adresle de istenebilir:

```
/api/projects/<proje>/dashboards/<pano>/export?format=pdf&startDate=2026-11-01&endDate=2026-11-30&tz=Europe/Istanbul
```

`format` değeri `pdf`, `xlsx` ya da `csv` olur. `startDate` ve `endDate`, `YYYY-MM-DD` ya da `YYYY-MM-DDTHH:mm` alır; `tz` bunların okunduğu saat dilimidir. Tarihler verilmezse `range` (`24h`, `7d` gibi) panonun aralıklarından birini seçer. Hatalı bir dönem `400` ve nedeniyle döner. Dosya adı dönemi taşır, örneğin `siparisler-2026-11-01_2026-11-30.pdf`. Paylaşılan bir panonun dışa aktarımı tarihleri yalnızca bakanlar zaman aralığını değiştirebiliyorsa dikkate alır.

## Kayıtlı görünümler

Kayıtlı görünüm, bir proje sayfasının filtreleri, sekmeleri ve zaman aralığıyla şu anki hâlidir. Örneğin kritik bulgulara süzülmüş **İçgörüler**, **Olaylar**'ın **Nöbet** sekmesi ya da **Maliyetler → Bütçeler**.

### Kaydetmek ve açmak

Sayfayı aç, istediğin gibi ayarla, sonra **Kayıtlı görünümler** (üst çubuktaki yer imi) → **Bu görünümü kaydet**'i seç ya da ⌘K'ye basıp **Bu görünümü kaydet**'i seç. En fazla 60 karakterlik bir ad ver ve seçenekleri belirle:

| Seçenek | Etkisi | Gereken rol |
|---|---|---|
| **Bu projedeki herkesle paylaş** | Projeyi açabilen herkes görünümü **Projeyle paylaşılanlar** altında görür | Geliştirici |
| **Kenar çubuğuma sabitle** | Özel bir görünüm yalnızca senin kenar çubuğunda görünür | Herkes |
| **Herkesin kenar çubuğuna sabitle** | Paylaşılan bir görünüm herkesin kenar çubuğunda görünür | Yönetici |

Menü görünümleri **Bu sayfada**, **Sabitlenenler**, **Benimkiler** ve **Projeyle paylaşılanlar** diye gruplar. Sabitlenen görünümler kenar çubuğunda projenin bölümlerinin altında durur; bulunduğun görünüm vurgulanır.

### Görünümü değiştirmek

Bir görünümün yanındaki kalem simgesi onu yeniden adlandırır, seçeneklerini değiştirir ya da **Şu an bulunduğum sayfayla değiştir** ile bulunduğun sayfaya yönlendirir. Kendi görünümlerini değiştirip silebilirsin. Başkasının paylaştığı bir görünümü yalnızca yöneticiler değiştirip silebilir; başkalarının özel görünümleri sana hiç gösterilmez.

### Görünüm neyi saklar

Görünüm yalnızca sayfanın proje içindeki yolunu ve sorgu dizesini saklar. Parametreler sıralanır, boş olanlar atılır; böylece aynı filtreler her zaman aynı görünümü verir. Proje dışındaki sayfalar kaydedilemez; `..`, `//` ya da `#` parçası içeren yollar reddedilir. Herkes proje başına en fazla 200 görünüm tutabilir.

## Arama ve komutlar

Mac'te **⌘K**'ye, diğer sistemlerde **Ctrl K**'ye bas ya da üst çubuktaki **Ara…** düğmesine tıkla.

### Neleri bulur

Açabildiğin her projede arar. Kısıtlı bir projede ancak üyesiysen arar.

| Tür | Neye göre eşleşir |
|---|---|
| Projeler | Ad, adres ve açıklama |
| Kaynaklar | Ad ve tür |
| Panolar | Ad ve açıklama |
| Kayıtlı görünümler | Ad; senin görünümlerin ve paylaşılanlar |
| Olaylar | Numara ve başlık; açık olanlar ve son 30 günün olayları. 42 numaralı olaya gitmek için `#42` ya da `42` yaz |
| Bulgular | Açık bulgunun başlığı, kaynağı ve kuralı |
| SLO'lar, sentetik kontroller, runbook'lar, flow'lar | Ad |

### Sonuçlar nasıl sıralanır

Harfler büyük-küçük ayrımı olmadan eşleşir; Türkçe harfler ve aksanlar sadeleştirilir, böylece `isci` yazınca *İşçi kuyruğu* bulunur. Yazdığın her kelime eşleşmelidir. Tam eşleşme önekten, önek kelime başından, kelime başı kelime içinden, kelime içi de arada boşluk olsa bile sırayla gelen harflerden önce gelir.

Bulunduğun projenin sonuçları öne çıkarılır; kritik ve uyarı düzeyindeki ögeler de biraz daha az öne çıkarılır. Her tür en fazla 6 sonuç, liste en fazla 40 sonuç gösterir.

### Komutlar

Kutu boşken palet şunları listeler:

- açtığın son 8 şey; yalnızca bu tarayıcıda tutulur
- bulunduğun projenin sayfaları, nöbet çizelgeleri ve durum sayfası ayarları
- **Yeni pano** ve **Bu görünümü kaydet**
- projeler, konsol ayarları, hesabın ve nöbet görünümü
- renk modu, dil, kenar çubuğunu daraltmak ve başka bir projeye geçmek

Yazdıkça bunlar arama sonuçlarıyla birlikte süzülür. **↑** ve **↓** gezinir, **Enter** açar, **Esc** kapatır.

Palet `GET /api/search?q=<metin>&project=<proje id>` adresini okur; bu adres yalnızca oturum açmış kişi için yanıt verir.

## İzinler

| İzin | Burada |
|---|---|
| view | Panoları açmak, panonun zaman aralığını kendin için değiştirmek, rapor indirmek, özel görünümler kaydedip kendi kenar çubuğuna sabitlemek, aramak |
| operate | Pano oluşturmak ve çoğaltmak, sorgu widget'ları yazmak, panoları Claude ile kurmak ve değiştirmek, kendi panolarını değiştirip silmek, Slack'e rapor göndermek ve zamanlamak, görünümleri projeyle paylaşmak |
| configure | Herkesin panosunu değiştirip silmek, panoları paylaşmak, paylaşılan bir görünümü herkesin kenar çubuğuna sabitlemek, herkesin paylaştığı görünümü değiştirip silmek |

Şu işlemler denetim kaydına yazılır: `dashboard.created`, `dashboard.updated`, `dashboard.deleted`, `dashboard.exported`, `dashboard.reportSent`, `dashboard.reportScheduled`, `dashboard.reportScheduleUpdated`, `dashboard.reportUnscheduled`, `dashboard.shared`, `dashboard.shareRotated`, `dashboard.unshared`, `view.created`, `view.updated` ve `view.deleted`.

## Örnek

Ödeme ekibi sabah kontrolü için tek bir ekran ve olay sırasında daha az tıklama istiyor:

1. **Bir pano.** Bir geliştirici hazır panodan *Siparişlere genel bakış* panosunu oluşturur. Kaynak sağlığı widget'ını **Tam** genişliğe çeker, worker kuyruk birikimi için **Uyarı eşiği** 1.000 ve **Kritik eşik** 10.000 olan bir **Tek değer** ekler, runbook bağlantısını içeren bir not ekler ve kaydeder. Ekip panonun `?range=24h` ekli bağlantısını yer imlerine ekler. Bir hafta sonra **Claude ile düzenle**'ye *ORDERS ve EVENTS tüketicilerini ve onları ne yavaşlattığını ekle, birikim değerini en üste al* yazar. Claude bir sıra birikim değeri, iki hız grafiği ve birikim değerinin yeni yerini önerir. Grafiklerden birini dışarıda bırakır, kalanları uygulayıp kaydeder.
2. **Bir görünüm.** **İçgörüler**'de sipariş kaynaklarının kritik bulgularına süzer, sayfayı *Sipariş kritik* adıyla kaydeder, projeyle paylaşır; bir yönetici de görünümü herkesin kenar çubuğuna sabitler.
3. **Arama.** Bir sonraki olayda biri ⌘K'ye basar, `#118` yazar ve olaya gider. Sonra `redis` ile Redis kaynağını bulur; olay listesinde **Bu görünümü kaydet** ile postmortem için gereken filtreleri saklar.

<!-- foot -->
← Önceki: [Güvenlik](31-security.md) · [Dokümantasyon](README.md) · Sonraki: [Durum sayfası ve mobil nöbet](33-status-page-oncall.md) →
<!-- /foot -->

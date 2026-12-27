<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/32-dashboards-views-search.md)
<!-- /nav -->

# Panolar, kayıtlı görünümler ve arama

İhtiyacın olana daha hızlı ulaşmanın üç yolu var. **Gözlem → Panolar**, metriklerden, bulgulardan, olaylardan, SLO'lardan, kontrollerden, bütçelerden ve kendi sorgularından kendi panolarını kurar; bunları paylaşabilir ve rapor olarak gönderebilirsin. **Kayıtlı görünüm**, bir sayfayı filtreleri ve sekmeleriyle hatırlar. **Arama** (⌘K ya da Ctrl K), açabildiğin projelerdeki her şeyi bulur ve sık kullanılan komutları çalıştırır.

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/dashboards-tr-dark.gif"><img alt="Claude'un tek cümleden kurduğu bir pano, ardından siparişleri ve sistem sağlığını gösteren hazır bir pano" src="../assets/dashboards-tr.gif"></picture>

## Panolar

Bir projenin panoları **Gözlem → Panolar** altında listelenir. Her kart panonun adını ve açıklamasını, kaç widget'ı olduğunu ve bunların türlerini, varsayılan zaman aralığını, panoyu kimin kurduğunu ve en son ne zaman değiştiğini gösterir.

### Pano oluşturmak

**Yeni pano** bir ad, isteğe bağlı bir açıklama ve **Başlangıç** seçimi ister:

- **Hazır pano** kaynak sağlığını, açık bulguları, süren olayları ve en fazla dört kaynağın her biri için bir metrik grafiğini içerir. Bu kaynaklar, cluster üyeleri sayılmadan, projenin adına göre ilk kaynaklarıdır. Türünün bir eşik değeri varsa her birine eşikli bir tek değer de eklenir: NATS için JetStream depolaması, Redis ve ClickHouse için bellek, PostgreSQL için bağlantılar, worker için kuyruk birikimi, API için hata oranı.
- **Boş pano** düzenleme modunda açılır; widget'ları kendin eklersin.
- **Claude'a anlat**, ne görmek istediğini kendi cümlelerinle sorar. Claude panoyu kaynaklarına ve canlı metriklerine göre tasarlar; pano düzenleme modunda açılır, kaydetmeden önce kontrol edersin. Ad isteğe bağlıdır: boş bırakırsan adı Claude verir, özeti de açıklama olur. Bkz. [Panoyu Claude ile tasarlamak](#panoyu-claude-ile-tasarlamak).

Adlar proje içinde tekildir. **Çoğalt**, panoyu yerleşimiyle birlikte senin panon olarak kopyalar ve adını önce *Ad (kopya)*, sonra *Ad (kopya 2)* diye sürdürür.

### Widget'lar

| Widget | Ne gösterir | Ayarlar |
|---|---|---|
| Metrik grafiği | Bir kaynağın en fazla dört serisini panonun zaman aralığında | Kaynak, metrikler |
| Tek değer | Tek bir seriyi son, ortalama, en düşük ya da en yüksek değerine indirir ve eşiklere göre renklendirir | Kaynak, metrik, **Gösterilecek değer**, **Uyarı eşiği**, **Kritik eşik** ve değerin eşiğin üstünde mi altında mı kötü sayılacağı |
| Bulgular | En yeniden başlayarak açık bulgular ve kaç tane daha olduğu | Tüm proje ya da tek bir kaynak, önem, satır sayısı |
| Olaylar | Süren olaylar ya da en son olaylar; açık ve üstlenilmiş sayılarıyla | **Gösterilecekler**, satır sayısı |
| SLO | Hedefe göre gerçekleşen oran ve hata bütçesinden ne kadar kaldığı; burn-rate alarmı çalarken bir uyarıyla | SLO |
| Sentetik kontrol | Kontrolün durumu, son çalışması, 24 saatlik erişilebilirliği, gecikmesi ve son hatası | Kontrol |
| Kaynak sağlığı | Kaç kaynağın çalıştığı, bozulduğu, kapalı olduğu ve her birinin durumu | Kaynaklar; cluster'lar dışındaki tüm kaynaklar için hiçbirini işaretleme |
| Bütçe | Bu ayın harcaması bütçeye karşı ve ay sonu tahmini | Bütçe |
| Sorgu | Bir kaynakta [Server Query Explorer](22-explorer.md) sorusunun cevabı; örneğin PostgreSQL ya da ClickHouse'ta salt okunur SQL. Tablo, sayı ya da grafik olarak | Kaynak, soru ve parametreleri, görünüm, sütunlar, yenileme |
| Not | Markdown ile kendi metnin; örneğin ilk bakılacak yer ya da bir runbook bağlantısı | Metin |

Her widget'a bir başlık verebilirsin; boş bırakırsan kaynağının adını alır. Eşikler, metriğin grafiğinde gösterilen kendi birimiyle yazılır. Bir pano en fazla 40 widget alır.

**Widget ekle** önce her türü, nasıl göründüğünü anlatan küçük bir çizimle gösterir. Ardından düzenleyicide solda ayarlar, sağda **canlı önizleme** vardır: widget'ın panoda görüneceği hâli, gerçek genişliği ve yüksekliğiyle, panonun zaman aralığındaki canlı veriyle; sonucu eklemeden önce görürsün. Her ayarın yanında ne işe yaradığını, hangi birimle yazıldığını ve hangi değeri ne zaman seçeceğini anlatan bir bilgi simgesi (ⓘ) vardır.

Metrik listesi, her metriğin neye ait olduğuna göre gruplanır: sunucu, bir akış, bir tüketici, bir ilişki, bir disk. Her metrik sade adını ve neyi ölçtüğünü anlatan bir satırı gösterir; filtre adlarda, açıklamalarda ve anahtarlarda arar. Bir grafik için birimi farklı metrikler seçersen, aynı ekseni paylaştıkları için bir uyarı görürsün.

Grafikler widget'ın tamamını doldurur. Değer ekseni okunaklı adımlara yuvarlanır, her çizginin altı gölgelenir ve grafiğin üzerine gelince her serinin o andaki değeri görünür.

### Sorgu widget'ları

**Sorgu** widget'ı, [Server Query Explorer](22-explorer.md)'daki herhangi bir sorunun cevabını panoya koyar. Böylece pano, wizmoni'nin metriklerinin yanında kendi verini de gösterebilir: PostgreSQL'den saatlik sipariş sayısı, ClickHouse'tan başarısız işler, Redis'in en büyük anahtarları gibi.

- **Kaynak.** Bir kaynak ve bir soru seç, sonra parametrelerini doldur. PostgreSQL ve ClickHouse'ta **Salt okunur SQL** yazarken düzenleyici veritabanlarını, tabloları ve sütunları önerir; **Sorguyu çalıştır** cevabı widget'ı eklemeden önce gösterir. Explorer'ın sınırları burada da geçerlidir: yalnızca okuyan ifadeler, süre sınırı ve satır sınırı. Bir soru, explorer'da gerektirdiği rolü burada da ister; SQL için **operate** gerekir.
- **Zaman aralığı.** Bir parametredeki `{{from}}` ve `{{to}}`, panonun zaman aralığının başı ve sonu olur (Unix saniyesi). Örneğin PostgreSQL'de `WHERE created_at >= to_timestamp({{from}}) AND created_at < to_timestamp({{to}})`, ClickHouse'ta `WHERE timestamp >= toDateTime({{from}}) AND timestamp < toDateTime({{to}})`. Seçilen bir dönem için alınan rapor bunları o dönemle doldurur.
- **Görünüm.** **Tablo**; **Sayı**, yani tek bir sütunun ilk, son, toplam, ortalama, en düşük, en yüksek değeri ya da satır sayısı, birim ve eşiklerle; **Çizgi**, **Çubuk** ya da **Pasta**, bir etiket sütunundan, değer sütunlarından ve istersen değerleri serilere bölen bir sütundan. Pasta en fazla 8 dilim gösterir, kalanını *Diğer* olarak toplar.
- **Sütunlar.** Sırayı sütunu sürükleyerek ya da oklarla değiştir, sütuna daha açıklayıcı bir ad ver ya da işaretini kaldırıp gizle. **Uzun değerleri tam göster**, uzun değerleri kesmek yerine satırları kaydırır. Bir satıra tıklamak, explorer'daki gibi bütün değerlerini tam olarak açar.
- **Yenileme.** **Yalnızca elle**, her dakika, 5 ya da 15 dakikada bir veya saatte bir. Cevap bir sonraki yenilemeye kadar saklanır; panoyu çok kişi açsa da sorgu yeniden çalışmaz. **Şimdi yeniden çalıştır** saklanan cevabı atlar. Explorer'ın denetim kaydına yazdığı veri okumaları burada da yazılır, ama her yenilemede yeni bir kayıt açılmaz.

Panoyu Claude ile tasarlarken Claude sorgu widget'ları da ekleyebilir.

#### Birden çok kaynağı birleştirmek

Tek bir sorgu widget'ı aynı anda en fazla beş kaynağı okuyabilir — farklı veritabanları, farklı türler, hatta farklı kaynaklar: PostgreSQL'deki siparişler, ClickHouse'taki olaylar, Redis'teki bir sayaç, NATS'taki bir stream. İlk kaynağın altındaki **Kaynak ekle** başka bir kaynak ve soru seçer; ilk kaynak `a`, sonrakiler `b`, `c` diye adlanır. Her kaynak senin yetkinle çalışır ve tek başına çalıştırmışsın gibi denetim kaydına yazılır; her biri cevabını kendi yenilemesine kadar saklar.

- **Satırları eşleştir**, kaynakları SQL'deki join gibi ilişkilendirir. Her kaynak için, değerleri bir satırı bir satıra bağlayan üstteki sütunu ve bu kaynağın sütununu seç — `id` ile `customer_id`, bir bölge, bir zaman. Kaynağın sütunları harfiyle gelir, örneğin `b.total`. **Yalnızca eşleşen satırlar** iki tarafta da bulunan satırları tutar; **Üstteki her satırı koru** üstteki satırları tutar ve eşleşme olmayan yerde kaynağın sütunlarını boş bırakır; **İkisinin de her satırını koru** hiçbir şeyle eşleşmeyen kaynak satırlarını da ekler. Değerler değer olarak karşılaştırılır: 5 sayısı `"5"` metniyle eşleşir, **Büyük/küçük harfe duyarlı metin** işaretlenmedikçe metinde büyük/küçük harf yok sayılır ve zamanlar dakikaya, 5 ya da 15 dakikaya, saate ya da güne yuvarlanabilir; böylece birkaç saniye arayla alınan ölçümler buluşur. Üçüncü bir kaynak, ikincinin getirdiği sütunlarla eşleşebilir (`b.sku`).
- **İlişkili görünüyor**, bir kaynağın henüz eşleşen sütunu yokken çalıştırmadan sonra çıkar: adları birbirine benzeyen ve değerleri en çok örtüşen sütun çiftlerini, ortak değer oranıyla gösterir. Birine tıklamak onu ayarlar.
- **Birden çok veritabanı tek grafikte.** Zaman sütunlarında **İkisinin de her satırını koru** ve bir yuvarlamayla eşleştir, sonra **Çizgi** ya da **Çubuk** görünümünde her kaynaktan serileri seç.
- **Alt alta ekle**, kaynakların satırlarını alt alta koyar; örneğin iki bölgedeki aynı tablo. Aynı adlı sütunlar hizalanır — hizalamak için bir kaynağın sütunlarını **Bu kaynağın sütun adları** altında yeniden adlandır — ve `_source` satırın hangi kaynaktan geldiğini söyler.
- **Hesaplanan sütunlar**, kaynaklar birleştikten sonra her satırda hesaplanır: sütun adlarını süslü parantezle, `+ - * /` ve parantezle yaz, örneğin `{b.errors} / {requests} * 100`. Boş bir değer ya da sıfıra bölme hücreyi boş bırakır; bir formül kendinden önce tanımlanan hesaplanan sütunu kullanabilir.
- **Sınırlar.** Birleşik bir cevap en fazla 5.000 satır tutar; fazlası kesilir ve kesildiği belirtilir. Hata veren kaynak hatada adını söyler (*b kaynağı: …*); o düzelene kadar diğerleri de gösterilmez.

Claude bir pano tasarlarken böyle bir widget da planlayabilir; ama yalnızca tablolarını okuyabildiği PostgreSQL ve ClickHouse kaynakları arasında ve ancak her kaynak cevap verirse tutar.

### Panoyu düzenlemek

Pano 12 sütunlu bir ızgaradır. Bir widget **1/4**, **1/3**, **1/2**, **2/3** ya da **Tam** genişlikte, **Kısa**, **Orta** ya da **Uzun** (140 piksellik bir, iki ya da üç satır) yükseklikte olur. 860 piksele kadar genişlikteki ekranlarda widget'lar tek sütunda alt alta dizilir.

**Düzenle** yerleşim araçlarını açar:

- Bir widget'ı taşımak için başlığının solundaki tutamaçtan sürükle. Diğerleri sen ilerledikçe yer açar; pencerenin üst ya da alt kenarına gelince sayfa kayar.
- Boyutlandırmak için sağ alt köşesinden sürükle. Boyut en yakın genişliğe ve yüksekliğe oturur.
- Sürüklerken **Esc**, widget'ı eski yerine koyar.
- Klavyeyle tutamağa odaklan: ok tuşları widget'ı taşır, **Shift** + ok tuşları boyutlandırır. Ekran okuyucu yeni konumu okur.
- Başlığın sağındaki düğmeler widget'ı öne ya da arkaya taşır, düzenler, çoğaltır ve kaldırır. **Widget ekle**, widget türlerinin listesini açar.

**Kaydet**, yerleşimi panoyu açan herkes için saklar. **Vazgeç** değişikliklerini atar. Kaydedilmemiş değişikliklerle sayfadan çıkmak istersen önce sorulur.

### Panoyu Claude ile tasarlamak

**Claude ile tasarla** (düzenleme modunda ve boş bir panoda) ve **Claude'a anlat** (pano oluştururken), panonun ne için olduğunu söylemeni sağlar; örneğin *hangi NATS tüketicileri geride kalıyor, API'nin hata oranı ve gecikmesi, veritabanlarının bağlantısı tükeniyor mu*. Kutunun altındaki örnekler kutuyu senin için doldurur.

Claude'a şunlar gider:

- projenin kaynakları, her birinin şu an kaydettiği metrik anahtarları ve her metriğin neyi ölçtüğü;
- projenin SLO'ları, sentetik kontrolleri ve maliyet bütçeleri;
- asistanın kullandığı canlı bağlam: açık bulgular, ilişkiler, kapasite tahminleri, son akışlar ve yedekler;
- panoya ekliyorsan panoda zaten olan widget'lar.

Yanıt bir panodur: widget'lar, ayarları, boyutları ve sıraları; en çok şey anlatan rakamlar en üstte. Öneri, hiçbir şey değişmeden önce canlı veriyle ve gerçek yerleşimiyle çizilir; her widget'taki ⓘ, Claude'un onu neden seçtiğini söyler. İsteğin gerektirdiği ama wizmoni'nin ölçmediği şeyler uydurulmaz, panonun üstünde listelenir. Bu projede olmayan bir kaynağa, metriğe, SLO'ya, kontrole ya da bütçeye işaret eden öneri dışarıda bırakılır ve sayısı gösterilir. Süslü parantez biçiminde ya da farklı büyük-küçük harfle yazılmış anahtarlar ve kimliği yerine adıyla verilen kaynak, SLO, kontrol ve bütçeler, bir şey dışarıda bırakılmadan önce projede olanlarla eşleştirilir. Geriye hiçbir şey kalmazsa pencere her öneriyi nedeni ve ayrıntısıyla (bilinmeyen metrik anahtarları ya da başarısız bir sorgunun hatası gibi) listeler; aynı liste çağrıyla birlikte **İçgörüler → Analizler** altında da saklanır.

- **Panoya ekle**, her widget'ı korur ve isteğin için yalnızca eksik olanları ekler.
- **Panoyu değiştir**, tüm widget'ları tasarımla değiştirir.

İki durumda da pano düzenleme modunda kalır: istediğini taşı, boyutlandır ya da kaldır, sonra **Kaydet**. Kaydedene kadar hiçbir şey saklanmaz. **Yeniden sor** isteğe geri döner.

Claude, **Ayarlar → Asistan**'ın senin başlattığın analizler için belirlediği motor, model ve eforla çalışır: Anthropic API, wizmoni sunucusundaki Claude Code ya da kendi makinendeki Claude (bkz. [Asistan](11-assistant.md)). Ad, başlıklar, gerekçeler ve özet panelin dilinde gelir. Bir tasarım en fazla 16 widget önerir; bir istek en fazla 1.000 karakterdir. Her tasarım, istek, model ve sonuçla birlikte **İçgörüler → Analizler** altında *Pano tasarımı* olarak kaydedilir.

### Zaman aralığı ve yenileme

Pano kendi varsayılan aralığıyla açılır: 15 dakika, 1, 6 ya da 24 saat, 7 ya da 30 gün. Düzenleme modunun dışında aralık seçici aralığı yalnızca senin için değiştirir ve adreste tutar (`?range=24h`); böylece bir bağlantı aynı aralıkla açılır. Düzenleme modunda seçtiğin aralık, kaydettiğinde panonun varsayılanı olur.

**Özel**, en fazla 366 günlük herhangi bir başlangıç ve bitiş seçer: bugün, dün, bu ya da geçen hafta, bu ya da geçen ay, ya da tarihleri kendin yazarsın. Başlangıç ve bitiş tarayıcının saat dilimine göre okunur; geleceğe uzanan bir aralık şu anda biter. Metrik, istatistik ve sorgu widget'ları bu dönemi gösterir (sorgu onu `{{from}}` ve `{{to}}` ile okur); bulgular, olaylar, SLO'lar, kontroller, kaynaklar ve bütçeler her zaman şu anı gösterir. Aralık adreste kalır (`?startDate=2026-10-01T00:00&endDate=2026-11-30T23:59`), böylece bir bağlantı aynı dönemi açar. Özel aralık hiçbir zaman panonun varsayılanı olarak kaydedilmez. Bakanlar zaman aralığını değiştirebiliyorsa paylaşılan pano da özel aralık sunar. **Ayrıntılar** panonun adını ve açıklamasını değiştirir. Her widget 30 saniyede bir yenilenir.

### Panoyu kim değiştirebilir

Projeyi açabilen herkes panolarını görür. Geliştiriciler pano oluşturur ve kendi kurdukları panoları değiştirip silebilir. Yöneticiler her panoyu değiştirip silebilir.

Bir widget yalnızca bu projenin kaynaklarını, SLO'larını, kontrollerini ve bütçelerini gösterebilir. wizmoni bunu pano kaydedilirken denetler; widget veri API'si de yalnızca panonun ait olduğu projeyi okur. Bir widget'ın kaynağı silinirse widget eski rakamlar göstermek yerine bunu söyler.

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
- Paylaşılan panodaki sorgu widget'ları, paylaşımı oluşturan kişinin yetkileriyle çalışır; o hesap kapatılır ya da projeden çıkarsa durur. Bakanlar, sorgunun ham hatası yerine sade bir mesaj görür.
- **Şifre iste**, bağlantıyı açan herkesten, konsolda oturum açmış kişiler de dahil, yukarıdaki erişim kontrolünden sonra en az 8 karakterlik bir şifre ister. Şifre bir kez girildiğinde pano o tarayıcıda 12 saat açık kalır. Şifreyi değiştirmek ya da kapatıp yeniden açmak tüm açık oturumları kapatır; **Yeni bağlantı** şifreyi korur. Bir adresten 15 dakika içinde 10 hatalı şifre girilirse o adres 15 dakika dolana kadar bekler. Şifre yalnızca özet (hash) olarak saklanır.
- **Yeni bağlantı** eski bağlantıyı hemen geçersiz kılar.
- Bakanlar paylaşılan panonun üstünde ve şifre sayfasında kendi **dilini** ve **renk modunu** (açık, koyu ya da sistemin) seçer. Seçim, konsoldaki gibi kendi tarayıcılarında saklanır.
- Bakanlar zaman aralığını değiştirebiliyorsa, paylaşılan bağlantı konsoldaki gibi özel bir aralık taşıyabilir: `/d/<token>?startDate=2026-10-01T00:00&endDate=2026-11-30T23:59`; bakanın saat diliminde okunur, en fazla 366 gün. Metrik, istatistik ve sorgu widget'ları ile rapor indirmeleri bu aralığı izler. Bu izin yoksa tarihler yok sayılır ve pano kendi aralığını gösterir.
- **Özel alan adı**, **Şirket ağı** ve **Herkese açık** erişimde panoyu kendi alan adının kökünde sunar. Kurulumu durum sayfasının alan adıyla aynıdır (DNS, `Host` başlığını koruyan ters proxy, sonra **Kontrol et**); bkz. [Kendi alan adın](33-status-page-oncall.md#kendi-alan-adın). O alan adında yalnızca pano cevap verir.

### Raporlar

Panodaki **Raporlar** dört sekmeli bir pencere açar.

- **Dışa aktar** panoyu hemen indirir: **PDF** (grafikler, tablolar ve öne çıkan değerler, yazdırmaya hazır), **Excel** (bir özet sayfası ve her widget için filtrelenebilir bir sayfa) ya da **CSV (ZIP)** (ham veri, her widget için bir CSV dosyası). Excel ve CSV'de her tablo en fazla 5.000 satır taşır; PDF her tablonun ilk 40 satırını ve 8 sütununu gösterir.
- **Slack'e gönder**, projenin Slack kanallarından birine (bkz. [Bildirimler](10-notifications.md)) bir özet, seçtiğin biçimlerin indirme bağlantıları ve isteğe bağlı bir not gönderir. Bağlantılar 14 gün çalışır.
- **Zamanlanmış**, panoyu kendiliğinden gönderir: her gün, hafta içi, her hafta ya da her ay, seçtiğin saatte ve saat diliminde, bir Slack kanalına. Bir panoda en fazla 10 zamanlama olur. Zamanlama her zaman çalıştığı ana kadar uzanan bir aralığı kapsar (son 24 saat, son 7 gün gibi) ve onu en son kaydeden kişinin yetkileriyle çalışır.
- **Geçmiş**, raporları en yenisi önce, 30'ar 30'ar (**Daha fazla göster** eskilerini getirir) dönemleri ve gönderilip gönderilmedikleriyle listeler. Dosyaları 14 gün indirilebilir; kayıtlar 90 gün sonra silinir.

#### Rapor dönemi

Rapor, panonun aralıklarından birini şimdiye kadar kapsar ya da **Tarih aralığı seç…** ile seçtiğin tarihleri:

- **Bugün**, **Dün**, **Bu hafta**, **Geçen hafta**, **Bu ay** ve **Geçen ay** tarihleri tek tıkla doldurur. Hafta pazartesi başlar.
- **Bitiş (dahil)** döneme dahildir: bitiş dakikası rapora girer; saat yazılmayan bir bitiş tarihi o günün tamamını kapsar.
- Tarihler, altlarında yazan saat diliminde okunur; yaz saati geçişleri hesaba katılır.
- Geleceğe uzanan bir dönem şu an biter. Bir dönem en fazla 366 gün olabilir.

Her widget dönemi kendi biçiminde okur:

| Widget | Bir dönem için alınan raporda |
|---|---|
| Metrik grafiği, Tek değer | Dönemin içindeki değerler |
| Bulgular, Olaylar | Dönemin herhangi bir anında açık olanlar ve ne zaman çözüldükleri; olaylarda dönemde kaçının başladığı ve kaçının çözüldüğü de yazar |
| SLO | Dönem içindeki gerçekleşme ve dönem sonunda kalan hata bütçesi |
| Sentetik kontrol | Dönemdeki erişilebilirlik, ortalama ve en yüksek gecikme |
| Bütçe | Dönemin bittiği ay |
| Kaynak sağlığı | Şu anki durum; raporda öyle belirtilir |
| Sorgu | `{{from}}` ve `{{to}}` dönemle doldurulur; bunları kullanmayan bir sorgu rapor anındaki cevabını gösterir ve bu belirtilir |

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
| operate | Pano oluşturmak ve çoğaltmak, panoyu Claude ile tasarlamak, kendi panolarını değiştirip silmek, Slack'e rapor göndermek ve zamanlamak, görünümleri projeyle paylaşmak |
| configure | Herkesin panosunu değiştirip silmek, panoları paylaşmak, paylaşılan bir görünümü herkesin kenar çubuğuna sabitlemek, herkesin paylaştığı görünümü değiştirip silmek |

Şu işlemler denetim kaydına yazılır: `dashboard.created`, `dashboard.updated`, `dashboard.deleted`, `dashboard.exported`, `dashboard.reportSent`, `dashboard.reportScheduled`, `dashboard.reportScheduleUpdated`, `dashboard.reportUnscheduled`, `dashboard.shared`, `dashboard.shareRotated`, `dashboard.unshared`, `view.created`, `view.updated` ve `view.deleted`.

## Örnek

Ödeme ekibi sabah kontrolü için tek bir ekran ve olay sırasında daha az tıklama istiyor:

1. **Bir pano.** Bir geliştirici hazır panodan *Siparişlere genel bakış* panosunu oluşturur. Kaynak sağlığı widget'ını **Tam** genişliğe çeker, worker kuyruk birikimi için **Uyarı eşiği** 1.000 ve **Kritik eşik** 10.000 olan bir **Tek değer** ekler, runbook bağlantısını içeren bir not ekler ve kaydeder. Ekip panonun `?range=24h` ekli bağlantısını yer imlerine ekler. Sonra **Claude ile tasarla**'da *ORDERS ve EVENTS tüketicileri ve onları ne yavaşlatıyor* diye sorup **Panoya ekle**'yi seçince panonun altına bir sıra birikim değeri ve iki hız grafiği eklenir.
2. **Bir görünüm.** **İçgörüler**'de sipariş kaynaklarının kritik bulgularına süzer, sayfayı *Sipariş kritik* adıyla kaydeder, projeyle paylaşır; bir yönetici de görünümü herkesin kenar çubuğuna sabitler.
3. **Arama.** Bir sonraki olayda biri ⌘K'ye basar, `#118` yazar ve olaya gider. Sonra `redis` ile Redis kaynağını bulur; olay listesinde **Bu görünümü kaydet** ile postmortem için gereken filtreleri saklar.

<!-- foot -->
← Önceki: [Güvenlik](31-security.md) · [Dokümantasyon](README.md) · Sonraki: [Durum sayfası ve mobil nöbet](33-status-page-oncall.md) →
<!-- /foot -->

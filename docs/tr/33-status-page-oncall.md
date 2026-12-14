<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/33-status-page-oncall.md)
<!-- /nav -->

# Durum sayfası ve mobil nöbet

Herkese açık durum sayfası, müşterilerine hizmetlerinin ne durumda olduğunu oturum açmalarına gerek kalmadan anlatır. Sayfa, wizmoni'nin zaten izlediği kontrollerden, SLO'lardan ve kaynaklardan, bir de herkese açık olarak işaretlediğin olaylardan oluşur. `/oncall` adresindeki nöbet görünümü konsolun telefon ekranıdır: olaylar, alarmlar, susturmalar ve vardiyalar, üstlenme, çözme ve susturma bir dokunuş uzakta. Uygulama olarak da yüklenebilir.

## Herkese açık durum sayfası

Her proje `/status/<adres>` altında bir durum sayfası yayınlayabilir. Bağlantıya sahip herkes sayfayı açabilir. Bir base path altında adres `/wizmoni/status/<adres>` olur.

### Kurulum

**Proje ayarları → Durum sayfası**'nı aç (yalnızca yöneticiler):

| Alan | Ne yapar |
|---|---|
| **Durum sayfasını yayınla** | Sayfayı açar. Kapalıyken adres *bulunamadı* yanıtı verir. |
| **Adres** | Bağlantıdaki `<adres>`: küçük harf, rakam ve tire; 3 ile 48 karakter arası, konsolda tekil. İlk seferde projenin adresinden doldurulur. |
| **Sayfa başlığı**, **Açıklama** | Sayfanın başlığı ve altındaki satır; başlık tarayıcı sekmesinde de görünür |
| **Erişilebilirlik çubukları** | 30, 60 ya da 90 günlük günlük çubuklar |
| **Geçmiş olaylar** | Son 7, 14, 30, 60 ya da 90 günde çözülen olaylar |
| **Arama motorlarından sayfayı dizine eklememelerini iste** | Varsayılan olarak açıktır. Sayfaya, JSON'una ve akışına `noindex` ekler. |
| **Otomatik olayları göster** | Varsayılan olarak kapalıdır. Bkz. [Sayfadaki olaylar ve duyurular](#sayfadaki-olaylar-ve-duyurular). |
| **Özel alan adı**, **Görünüm ve tema** | Bkz. [Kendi alan adın](#kendi-alan-adın) ve [Görünüm ve tema](#görünüm-ve-tema) |

**Herkese açık adres**, bağlantının tamamını bir kopyalama düğmesiyle gösterir. `WIZMONI_URL` ayarlıysa bağlantı senin alan adını taşır. Ayarlı değilse bağlantı, konsolun çalıştığı adrese göre görelidir.

### Bileşenler

Bir sayfa en fazla 30 bileşen gösterir; yayınlamak için en az bir bileşen gerekir. Her bileşenin şunları vardır:

- **Herkese açık ad** ve ziyaretçilerin gördüğü isteğe bağlı kısa bir açıklama.
- Sayfayı bölümlere ayırmak için *API* ya da *Web sitesi* gibi bir **Grup**. Bazı bileşenlerin grubu varsa diğerleri *Diğer* altında görünür.
- **İzlediği**: bu projenin bir sentetik kontrolü, bir SLO'su ya da bir kaynağı. Başka projelerin kaynakları reddedilir.
- **Durumu canlı sinyallerden belirle** (varsayılan olarak açık). Durumunu yalnızca olaylar ve bakımlarla belirlemek istediğin bir bileşende bunu kapat.

Oklar bileşenlerin sırasını değiştirir; sayfadaki sıra da budur.

### Bir bileşenin durumu nasıl belirlenir

wizmoni her bileşenin durumunu şu sırayla belirler:

1. **Sayfadaki, bileşene dokunan bir olay.** Kritik bir olay **Büyük kesinti**, uyarı **Kısmi kesinti**, bilgi düzeyi **Düşük performans** demektir; olayın **etkisi** başka bir şey söylüyorsa o geçerlidir, duyuru ise hiçbir şeyi değiştirmez. Birden fazla olay varsa en kötüsü geçerlidir. Bir olayın kaynakları bileşenin kaynağını içeriyorsa (kaynağın kendisi, bir kontrolün ya da SLO'nun ait olduğu kaynak ve bir cluster'ın üyeleri) ya da bileşen durum sayfası ayarlarında o olay için seçildiyse olay bileşene dokunur.
2. Bileşeni ya da tüm projeyi kapsayan, **şu an süren herkese açık bir bakım penceresi**: **Bakımda**.
3. Bileşen canlı sinyalleri izliyorsa **canlı sinyaller**:
   - **Alarm eşiği** kadar art arda başarısız olan bir kontrol **Büyük kesinti**, daha az hata **Düşük performans** demektir.
   - Hata bütçesi tükenen bir SLO **Kısmi kesinti**, burn-rate alarmı çalan bir SLO **Düşük performans** demektir.
   - Kapalı bir kaynak **Büyük kesinti**, bozulmuş bir kaynak **Düşük performans** demektir.
4. Bunların hiçbiri yoksa bileşen **Çalışıyor** durumundadır. Henüz çalışmamış bir kontrol, kapatılmış bir kontrol ya da SLO ve henüz durumu olmayan bir kaynak da çalışıyor sayılır.

Üstteki şerit, tüm bileşenlerin ve hiçbir bileşene dokunmayan herkese açık olayların en kötü durumunu gösterir: *Tüm sistemler çalışıyor*, *Bazı sistemler her zamankinden yavaş*, *Bazı sistemlere kısmen erişilemiyor*, *Büyük bir kesinti yaşanıyor* ya da *Planlı bakım sürüyor*. Bir grubun başlığı, bileşenlerinin en kötü durumunu gösterir.

### Günlük çubuklar

Her bileşenin her UTC günü için bir çubuğu vardır. Çubuğun rengi iki şeyden kötü olanıdır:

- **Günün erişilebilirliğinin bir hedefe göre durumu.** Bir kontrolde hedef, `up` serisinin %99,9'udur. Bir SLO'da hedef SLO'nun kendi amacıdır; o günkü iyi olayların tüm olaylara oranıyla ölçülür. NATS sunucusu, API ya da endpoint için hedef, up serisinin %99,9'udur. Diğer kaynak türlerinin up serisi yoktur; onların günleri bir olay dokunmadıkça çalışıyor sayılır.

  | Günün erişilebilirliği | Durum |
  |---|---|
  | Hedefte ya da üstünde | Çalışıyor |
  | İzin verilen kesintinin 10 katı içinde (%99,9 hedef için %99,0) | Düşük performans |
  | 50 katı içinde (%99,9 hedef için %95,0) | Kısmi kesinti |
  | Daha düşük | Büyük kesinti |

- **O gün açık olan en kötü herkese açık olay.**

Verisi olmayan gün gridir (*Veri yok*). Bir çubuğun üzerine gelince tarih, erişilebilirlik ve o güne dokunan olay sayısı görünür. Telefonlarda sayfa son 30 günü gösterir. Her bileşenin yanındaki oran, verisi olan günlerin ortalama erişilebilirliğidir.

### Ziyaretçiler neyi görür, neyi asla görmez

Sayfada şunlar görünür:

- şerit
- duyurular
- süren herkese açık olaylar ve herkese açık güncellemeleri
- süren bakım
- bileşenler ve çubukları
- önümüzdeki 14 gün için planlanan bakımlar
- geçmiş olaylar
- bir dil seçici (İngilizce ya da Türkçe)

Sayfa dakikada bir ve sekme yeniden görünür olduğunda yenilenir.

Yalnızca bileşen adları, durumları ve erişilebilirlikleri, herkese açık olaylar ve herkese açık bakım pencereleri görünür. Herkese açık bir olay şunları gösterir:

- **Herkese açık başlık**; başlık yoksa *Hizmet kesintisi*
- durumu: İnceleniyor, Sebep bulundu, İzleniyor ya da Çözüldü; durum son herkese açık güncellemeden, o yoksa olayın kendi durumundan alınır
- başlangıç ve bitiş zamanı
- dokunduğu bileşenler
- **Durum sayfasında göster** işaretlenerek paylaşılan güncellemeler

Olay kimlikleri, içinden bir şey okunamayan kimliklerle değiştirilir. İç başlıklar, gizli güncellemeler, kaynak adları, sunucular, bulgular ve kişiler hiçbir zaman görünmez.

Bir olayı sayfaya koymak için onu **Olaylar** altında aç ve bir herkese açık başlıkla **Durum sayfası**'nı aç. Güncellemeleri **Durum sayfasında göster** işaretli paylaş. Bakımı duyurmak için bakım penceresinde **Durum sayfasında göster**'i işaretle ([Olaylar](26-incidents.md)).

### Akış ve JSON

| Adres | Ne döndürür |
|---|---|
| `/api/status/<adres>/feed` | Akış okuyucular için herkese açık olayların ve güncellemelerinin Atom akışı, okuyanın dilinde |
| `/api/status/<adres>` | Sayfanın gösterdiği verinin aynısı, JSON olarak; her kaynağa açık (CORS), kendi web siten ya da araçların için |

[Özel alan adında](#kendi-alan-adın) aynı veriler `/feed` ve `/status.json` adreslerindedir. JSON görünüm bilgilerini (tema, yerleşim, vurgu rengi) içermez.

Her konsol süreci, ziyaretçi sayısı ne olursa olsun bir sayfayı en fazla 30 saniyede bir oluşturur; ayarları kaydetmek sayfayı hemen günceller. JSON 30 saniye, akış 60 saniye önbellekte tutulabilir. Akıştaki bağlantılar, ayarlıysa `WIZMONI_URL`'yi kullanır.

### Görünüm ve tema

**Görünüm ve tema** paneli, herkese açık sayfanın nasıl görüneceğini belirler. Bunu yöneticiler sayfayı kurarken seçer; ziyaretçiler değiştiremez. Seçeneklerin altındaki canlı önizleme sen seçtikçe yeniden çizilir; bileşenlerini örnek geçmişle, örnek bir olay ve örnek bir duyuruyla gösterir. Canlı sayfa yalnızca kaydettiğinde değişir; görünümü istediğin zaman geri gelip değiştirebilirsin.

| Tema | Görünüşü |
|---|---|
| **Klasik** | Açık, sade ve tanıdık; varsayılan |
| **Gece yarısı** | Koyu lacivert |
| **Minimal** | Beyaz, çerçevesiz ve sakin; ince çubuklar |
| **Kurumsal** | Renkli başlık bandı ve keskin köşeler |
| **Yüksek kontrast** | Siyah beyaz, kalın çerçeve; en kolay okunan |
| **Terminal** | Sabit genişlikli yazı, siyah üstüne yeşil |

| Yerleşim | Gösterdiği |
|---|---|
| **Standart** | Bileşen başına bir satır, tam çalışma geçmişiyle |
| **Sıkışık liste** | Yalnızca ad, çalışma oranı ve durum; çok bileşen için iyi |
| **Kartlar** | Bileşen başına bir kart, son 30 günüyle |

**Vurgu rengi** (`#rrggbb`, isteğe bağlı) bağlantıları, duyuru rozetini, vurguları ve *Kurumsal* temanın başlık bandını boyar. Ziyaretçiler aynı şekilde okusun diye durum renkleri her temada yeşil, sarı, turuncu ve kırmızı kalır. Boş bırakırsan temanın kendi vurgu rengi kullanılır.

### Kendi alan adın

Durum sayfası `status.example.com` gibi kendi adresinde de yayınlanabilir; konsolun alan adı altında yayınlamak zorunda değilsin. Konsol adresi de çalışmaya devam eder.

1. **Özel alan adı** altına sunucu adını yaz (`https://` ve yol olmadan) ve kaydet. Bir alan adı yalnızca bir sayfaya ait olabilir; konsolun kendi sunucu adı (`WIZMONI_URL`) reddedilir.
2. **DNS.** Adı wizmoni'nin önündeki sunucuya ya da yük dengeleyiciye yönlendir: sunucu adına bir `CNAME` ya da bir `A`/`AAAA` kaydı.
3. **Ters proxy ve TLS.** Adı bir sertifikayla sun ve isteği wizmoni'ye ilet; `Host` başlığını koru (ya da `X-Forwarded-Host` ekle). wizmoni alan adını bu başlıktan tanır. Sertifikayı kendisi alan Caddy ile:

   ```caddy
   status.example.com {
   	reverse_proxy wizmoni:3200
   }
   ```

   `/wizmoni` gibi bir base path varsa `/wizmoni/*` isteklerini olduğu gibi ilet, geri kalan her şeyin önüne base path'i ekle:

   ```caddy
   status.example.com {
   	handle /wizmoni/* {
   		reverse_proxy wizmoni:3200
   	}
   	handle {
   		rewrite * /wizmoni{uri}
   		reverse_proxy wizmoni:3200
   	}
   }
   ```

   nginx'te `proxy_set_header Host $host;` başlığı korur.
4. **Kontrol et**'e bas. wizmoni adı çözümler ve bu ad üzerinden `https://<alan-adı>/.well-known/wizmoni-status` adresini ister; yanıt bu sayfanın doğrulama anahtarı olmalıdır. Sonuç neyin eksik olduğunu söyler: DNS kaydı, sertifika (yalnızca düz HTTP'de yanıt veriyorsa), yönlendirme (başka bir site yanıt veriyorsa) ya da sunucuya ulaşılamadığı.

Kendi alan adında sayfa `/` adresinde, akış `/feed` adresinde, JSON da `/status.json` adresinde yanıt verir. Diğer her yol *bulunamadı* döner; böylece alan adı konsolun ekranlarını ya da giriş sayfasını asla göstermez. Akıştaki bağlantılar ve sayfanın kanonik adresi alan adını kullanır. Alan adı değişiklikleri 30 saniye içinde tüm konsol süreçlerine ulaşır.

### Sayfadaki olaylar ve duyurular

**Proje ayarları → Durum sayfası**, **Durum sayfasındaki olaylar** ile başlar. Operatörler olay sırasında sayfayı, her olayı tek tek açmadan buradan yönetir:

- **Olay bildir** bir form açar: herkese açık başlık, **etki**, etkilenen bileşenler, ilk mesaj ve durumu (İnceleniyor, Sebep bulundu ya da İzleniyor). Konsolda bu başlıkla bir olay açar, olayı hemen sayfaya koyar ve mesajı ilk herkese açık güncelleme olarak yayınlar. **Nöbetçiye de çağrı gönder** projenin varsayılan eskalasyon politikasını başlatır; kapalıysa kimseye çağrı gitmez, ama olay yine de projenin bildirim kanallarında duyurulur.
- **Etki**, olayın önem düzeyinden bağımsız olarak bileşenlerine vereceği rengi belirler:

  | Etki | Sayfadaki etkisi |
  |---|---|
  | **Duyuru (etkisiz)** | **Duyurular** altında listelenir; renkler, çubuklar ve çalışma oranı değişmez. Sürümler, planlı değişiklikler ya da ürün haberleri için. Kimseye çağrı gitmez. |
  | **Düşük performans** | Sarı |
  | **Kısmi kesinti** | Turuncu |
  | **Büyük kesinti** | Kırmızı |
  | **Önem düzeyinden** | Kritik kırmızı, uyarı turuncu, bilgi sarı (yalnızca var olan bir olayı düzenlerken) |

- Projenin açık olaylarının hepsi; önem düzeyi, otomatik mi elle mi açıldığı ve sayfada olup olmadığıyla listelenir: **Sayfada**, **Sayfada (otomatik)**, **Gizli** ya da **Sayfada değil**.
- **Sayfadaki görünüm** olayı gösterir ya da gizler; herkese açık başlığını, etkisini ve ek bileşenlerini ayarlar. Olayın dokunduğu kaynakların bileşenleri her zaman dahildir; başka bileşenleri de işaretlersen olay onlarda da görünür.
- **Güncelleme yaz** isteğe bağlı yeni bir durumla bir mesaj yayınlar.
- **Çöz** olayı isteğe bağlı bir kapanış notuyla kapatır. Not, *Çözüldü* durumuyla son herkese açık güncelleme olur; olay da kendi sayfasından çözülmüş gibi tüm ekip için çözülür.
- **Geçmiş olaylar** süresi içinde çözülen olaylar aşağıda listelenir; onları da gizleyebilir ya da yeniden adlandırabilirsin.

**Otomatik olayları göster** (geçmiş panelinde), wizmoni'nin kendiliğinden açtığı olayların kimse yayınlamadan görünmesini sağlar: **Yalnızca kritik**, **Uyarı ve kritik**, **Tüm otomatik olaylar** ya da **Kapalı** (varsayılan). Böyle bir olay yalnızca sayfadaki bir bileşene dokunuyorsa görünür. Biri herkese açık bir başlık verene kadar başlıksız, durum ve bileşen adlarıyla görünür (örneğin *Kısmi kesinti · Messaging API*); listeden her an gizlenebilir. Gizlenen bir olay, önem düzeyi yükselse bile gizli kalır.

## Mobil nöbet görünümü

`/oncall` telefonlar için bir ekrandır. Üç yoldan açabilirsin:

- kullanıcı menüsü → **Nöbet görünümü**
- ⌘K → **Nöbet görünümü (mobil)**
- adresi yazarak

Oturum yoksa giriş sayfasına gider ve girişten sonra geri döner.

### Neler gösterir

Başlık nöbette olup olmadığını söyler: *18:00 zamanına kadar Primary için nöbettesiniz.* ya da kalan süreyle birlikte *Şu an nöbette değilsiniz · sonraki nöbet … sonra.* **Tümü** ve **Benimkiler** kapsamı değiştirir. **Benimkiler**, sorumlusu olduğun olayları ve şu an nöbette olduğun projelerdeki her şeyi tutar.

| Sekme | İçerik |
|---|---|
| **Olaylar** | Açabildiğin her projenin açık, üstlenilmiş ve izlenen olayları: önce açık olanlar, sonra öneme göre |
| **Alarmlar** | Açık ve üstlenilmiş kritik ve uyarı bulguları |
| **Susturmalar** | Şu an süren susturmalar; neyi kapsadıkları ve ne zaman bittikleri |
| **Vardiyalar** | Her çizelgede şu an kimin nöbette olduğu ve önümüzdeki 14 gün içindeki sıradaki nöbetin |

Her sekmenin rozeti içindekileri sayar; **Alarmlar**'da susturulmuş alarmlar sayılmaz.

Ekran 20 saniyede bir ve ona her döndüğünde yenilenir. Bağlantı yoksa son veriyi tutar ve bunu söyler.

### Telefondan müdahale

Bu işlemler, olayın projesinde operatör rolü gerektirir. Konsoldaki işlemlerin aynısıdır ve denetim kaydına aynı şekilde yazılır.

- **Olay:**
  - **Üstlen**.
  - **Çöz**; sorunu neyin çözdüğüne dair isteğe bağlı bir notla.
  - **Sustur**: 30 dakika, 1, 2, 4, 8 ya da 24 saat; isteğe bağlı bir sebeple. Susturma bitene kadar bildirimler durur, olay açık kalır.
  - **Aç**: olayı konsolda açar.
- **Alarm:** **Üstlen**, **Sustur** ya da İçgörüler altında **Aç**.
- **Susturma:** **Şimdi bitir** (önce sorar; bildirimler hemen yeniden başlar).

### Uygulama olarak yüklemek

Konsol bir web uygulaması manifesti sunar, böylece telefonlar nöbet görünümünü yükleyebilir:

| Cihaz | Nasıl |
|---|---|
| iPhone ve iPad | `/oncall`'u Safari'de aç → **Paylaş** → **Ana Ekrana Ekle** |
| Android | `/oncall`'u Chrome'da aç → menü → **Uygulamayı yükle** ya da **Ana ekrana ekle** |
| Masaüstünde Chrome ya da Edge | Adres çubuğunun sağındaki yükleme simgesi |

Uygulama `localhost` dışında HTTPS ister. Kendi penceresinde `/oncall` ile açılır. Android'de ve masaüstünde uygulamanın kısayol menüsü **On call** ve **Console** seçeneklerini sunar. Adı ve açıklaması konsolun markasını izler.

Küçük bir service worker yalnızca bir çevrimdışı sayfa ve simgeleri tutar. Ağ yokken uygulamayı açınca bu sayfa bir **Tekrar dene** düğmesiyle görünür. API yanıtları ve olay verileri telefonda hiçbir zaman önbelleğe alınmaz; nöbet verisi `Cache-Control: no-store` ile gönderilir.

## Giriş yapıp geri dönmek

Konsolda bir sayfayı oturumun yokken açtığında (bir mesajdaki bağlantı, bir yer imi, nöbet uygulaması), wizmoni önce giriş yapmanı ister, sonra seni filtreleri ve sekmeleriyle o sayfaya geri gönderir; örneğin `/login?next=/p/payments/incidents/12`. Bu, parolayla da tek oturum açmayla da çalışır; tek oturum açma, sayfayı girişin sürebileceği on dakika boyunca imzalı giriş çerezinde tutar. wizmoni `next` değerini yalnızca konsolun içinde bir yolsa izler. Değer şu koşulları sağlamalıdır:

- tek bir `/` ile başlamalı
- ters eğik çizgi ve kontrol karakteri içermemeli
- `/login` ya da `/api` adresini göstermemeli
- en fazla 300 karakter uzunluğunda olmalı

Bunlara uymayan her şey ana sayfaya çıkar. Bu yüzden `/login?next=https://evil.example` gibi bir bağlantı, giriş yapan kişiyi başka bir yere gönderemez. Tek oturum açma başarısız olursa giriş sayfası nedenini söyler; oradan giriş yaparsan ana sayfa açılır.

## İzinler

| İzin | Burada |
|---|---|
| yok | Yayınlanmış bir durum sayfasını, JSON'unu ve akışını açmak |
| view | Açabildiğin her projenin nöbet görünümü |
| operate | Nöbet görünümünden olayları ve alarmları üstlenmek, çözmek, susturmak ve susturmaları bitirmek |
| operate | **Durum sayfasındaki olaylar** bölümünden olay bildirmek, göstermek, gizlemek, güncellemek ve çözmek |
| configure | Durum sayfası ayarları, görünümü, alan adı ve alan adı kontrolü |

Durum sayfasını kaydetmek denetim kaydına `statusPage.saved` yazar; durum sayfasından olay bildirmek ve çözmek `statusPage.incidentReported` ve `statusPage.incidentResolved` yazar, olayın zaman çizelgesi de sayfadaki görünümünün her değişikliğini kaydeder. Nöbet görünümündeki işlemler, konsoldakilerle aynı olayları yazar.

## Örnek

Mesajlaşma ekibi müşterileri için bir durum sayfası yayınlıyor ve nöbet görünümünü telefonlarında taşıyor:

1. **Sayfa.** Bir yönetici **Proje ayarları → Durum sayfası**'nı açar ve sayfaya `acme` adresinde *Acme Messaging durumu* adını verir. Her ikisi de *API* grubunda olan *Messaging API* (API'nin sentetik kontrolünü izler) ve *Webhook'lar* (webhook SLO'sunu izler) bileşenlerini ekler ve sayfayı yayınlar. `WIZMONI_URL=https://ops.example.com` ile sayfa `https://ops.example.com/status/acme` adresindedir; web sitesinin alt bilgisi buraya bağlanır.
2. **Bir olay.** Gece API kontrolü art arda üç kez başarısız olur ve *Messaging API* sayfada kendiliğinden kırmızıya döner. Nöbetteki mühendisin telefonu olayı gösterir. Mühendis **Üstlen**'e, sonra *failover sürüyor* sebebiyle 1 saatlik **Sustur**'a dokunur.
3. **Müşterilere haber vermek.** Konsoldan olayda *Mesaj iletiminde gecikme* herkese açık başlığıyla **Durum sayfası**'nı açar ve **Durum sayfasında göster** işaretli olarak *Yedek bölgeye geçiyoruz* güncellemesini paylaşır. İlan edilen bir olay canlı sinyallerden önce gelir; bu yüzden *Messaging API* artık **Kısmi kesinti** gösterir, yani ekibin bu uyarı düzeyindeki olay için ilan ettiği etkiyi. Atom akışını izleyen müşteriler güncellemeyi akış okuyucularında görür.
4. **Kapanış.** Toparlanmadan sonra *failover tamamlandı* notuyla **Çöz**'e dokunur. Olay **Geçmiş olaylar**'a geçer; o günün çubuğu rengini korur.

<!-- foot -->
← Önceki: [Panolar, kayıtlı görünümler ve arama](32-dashboards-views-search.md) · [Dokümantasyon](README.md) · Sonraki: [Teslimat: GitHub, pipeline'lar, pull request'ler ve deploy'lar](34-delivery.md) →
<!-- /foot -->

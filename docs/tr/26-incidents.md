<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/26-incidents.md)
<!-- /nav -->

# Olaylar

Birbiriyle ilişkili bulgular tek bir olayda toplanır: sahibi, zaman çizelgesi, runbook'ları, nöbet çizelgeleri ve eskalasyon politikalarıyla çağrısı ve bir postmortem'i olur; susturmalar ve bakım pencereleri bilinen gürültüyü sessiz tutar.

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/incidents-tr-dark.gif"><img alt="Çözümüyle bir bulgu, üstlenilen bir olay ve üç kat trafik senaryosu" src="../assets/incidents-tr.gif"></picture>

## Neden olaylar

Redis'in belleği dolduğunda arkasındaki API hata vermeye başlar, gecikmesi artar ve onu kullanan worker'lar geride kalır. Bunların her biri ayrı bir bulgudur; olaylar olmasaydı her biri kendi mesajını gönderir, birini ayrı ayrı uyandırırdı. Olay hepsini toplar: tek mesaj, tek sahip, tek çağrı, tek zaman çizelgesi ve sonrasında tek postmortem. Yan çubuktaki **Olaylar** bunları listeler; yanındaki sayı birini bekleyen açık olayları (kırmızı) ya da açık olanların hepsi zaten üstlenildiyse üzerinde çalışılanları (gri) gösterir.

## Bulgular nasıl olaya dönüşür

Olaylara yalnızca doğrulanmış bulgular ulaşır: bir kuralın eşleşmesi bulguya dönüşmeden önce doğrulama süresi boyunca sürmelidir (bkz. [Doğrulama](06-findings-rules.md#doğrulama)); böylece tek bir kötü okuma asla olay açmaz ya da çağrı yapmaz. İzleme bulguları — "wizmoni … okuyamıyor", platform okumaları, okunamayan üyeler ve uç noktalar — bir şeyin bozulduğunu değil, wizmoni'nin onu gözden kaçırdığını söyler; tek başlarına duyurulurlar ve asla olay açmazlar. **Şu önemden itibaren olay aç** eşiğindeki (varsayılan Uyarı) ya da üstündeki bir bulgu bir olaya yönlendirilir; altındaki bulgu eskisi gibi tek başına duyurulur ve kimseyi çağırmaz. Bulgu, şu ikisi birlikte sağlanıyorsa hâlâ aktif olan bir olaya katılır:

- olayda **Şu süre içinde grupla** süresi içinde (varsayılan 30 dakika) bir hareket olmuştur ve
- olayın kaynaklarından biri bulgunun kaynağıdır ya da ona **İlişki derinliği** kadar adımla (varsayılan 2) bağlıdır. İlişkiler her seferinde tek yönde izlenir — kaynağın bağlı olduğu şeylere doğru aşağı ya da ona bağlı olanlara doğru yukarı — ve bir cluster üyeleriyle birlikte sayılır; bu yüzden bir NATS düğümündeki bulguyla o cluster'dan tüketen bir worker'daki bulgu ilişkilidir. Yalnızca ortak bir bağımlılığı paylaşan iki kaynak, örneğin aynı veritabanını kullanan iki servis, onun üzerinden ilişkili sayılmaz: bulguları ancak ortak bağımlılığın kendi bulgusu olduğunda gruplanır.

Tahminler — `forecast.limit` ve `*.forecast` kuralları — olanı değil olacak olanı söyler; bu yüzden canlı bulguların olayına asla katılmazlar ve canlı bulgular da bir tahminin olayına katılmaz.

Birden fazla olay uygunsa önce aynı kaynaktaki olay, sonra en son hareket gören olay seçilir. Tek bir kaynağa değil tek bir konuya ait bulgular (örneğin bir sertifika ya da bir sentetik kontrol) ne kadar zaman geçerse geçsin o konu için tek olayda kalır. **İlişki derinliği** 0 ise yalnızca aynı kaynaktaki bulgular gruplanır. Haritadaki değişiklikler (yeni bir ilişki, bir cluster'ın üyeleri) hemen geçerli olur.

Her olay bir **olası kök** gösterir: diğerlerinin bağlı olduğu üye; bu karar vermezse en önce görülen. Bir bağımlılık ancak bulgusu, ona bağlı olanın bulgusundan en fazla 5 dakika sonra çıktıysa neden sayılır; sonradan başlayan bir sorun zaten var olan bir sorunu açıklayamaz. **Aşağı akış** köke bağlı kaynakları listeler; kendi bulguları olmasa da etkiyi hissedebilirler. Otomatik bir olayın önemi en kötü aktif bulgusunu izler: onunla yükselir, daha ağır bulgular çözülüp diğerleri açık kaldığında yeniden düşer (zaman çizelgesi bunu yazar). Elle açılan bir olayın önemi yalnızca yükselir. Önemi elle seçmek onu kilitler; **Bulgulara göre** seçeneği kilidi açar ve önemi yeniden bulgulara bırakır.

## Bir olayın yaşamı

| Durum | Anlamı | Ne olur |
|---|---|---|
| Açık | Birini bekliyor | Eskalasyon politikası biri üstlenene kadar adımlarını çağırır |
| Üstlenildi | Biri ilgileniyor | Çağrı durur, olayın bulguları da onunla birlikte üstlenilir. **Bırak** olayı yeniden Açık yapar ve politika ilk adımından yeniden başlar |
| İzleniyor | Bütün bulgular temizlendi | Bir bulgu geri gelmezse **Şu süre sonra çöz** süresinin sonunda (varsayılan 30 dakika) kendiliğinden çözülür; geri gelen bulgu onu önceki durumuna döndürür |
| Çözüldü | Bitti | Kendiliğinden, bir kişi tarafından (hâlâ aktif olan bulgular olaydan çıkarılır ve zaman çizelgesine yazılır) ya da başka bir olaya birleştirilerek |

Olay çözüldükten sonra **Şu süre içinde yeniden aç** süresi içinde (varsayılan 30 dakika) geri gelen bulgu olayı yeniden açar; daha sonra gelirse yeni bir olay açar. Üstlenmek konsoldan ya da çağrıdaki bağlantıdan yapılır. Bağlantı 24 saat, tek kez ve oturum açmadan çalışır: önce **Üstlen** düğmesi olan bir sayfa açar, böylece bağlantıları kendiliğinden açan bir e-posta tarayıcısı hiçbir şeyi üstlenmiş olmaz. Bağlantılar için konsolun dışarıdan erişilen adresi `WIZMONI_URL` ile verilmelidir.

**Arşivle** (olaydaki **Diğer** altında) aktif bir olayı Aktif listesinden çıkarır ve çağrılarını durdurur: ya şu ankinden kötüleşene kadar ya da 1 saat, 24 saat veya 7 gün; hiçbir şey silinmez. Yeni bulgular arşivdeki bir olaya katılmaz. Zaten içinde olan ve önemini arşivlendiği önemin üstüne çıkaran bir bulgu onu geri getirir ve yeniden çağırır; süre dolunca yeniden aktif olur ve eskalasyonu baştan başlar. **Arşivden çıkar** onu elle geri getirir, çözmek de arşivi bitirir. Zaman çizelgesi her adımı kaydeder. Olay listesinde bir **Arşiv** sekmesi vardır; olaylar birlikte üstlenmek, çözmek, arşivlemek ya da arşivden çıkarmak için işaretlenebilir. Bir bulguyu arşivlemek, olayı için onun temizlenmesi sayılır: bir olayın bütün bulguları çözülmüş ya da arşivlenmişse olay İzleniyor durumuna geçer.

**Olay bildir**, kuralların henüz görmediği bir şey için elle olay açar: bir müşteri şikâyeti, bir sağlayıcı kesintisi, riskli bir değişiklik. Başlık, önem, özet, istersen etkilenen kaynaklar (açık kaldığı sürece bu kaynaklardaki bulgular olaya katılır) ve eskalasyon politikası seçilir. Elle bildirilen olay verdiğin önemi korur ve kendiliğinden çözülmez; bütün bulguları temizlendiğinde zaman çizelgesine yazılır ve olayı bir kişi kapatır.

## Olay sayfası

Sayfanın üstünde durum, önem, sahip, olayın ne zamandır sürdüğü ve eylemler bulunur: **Üstlen** ya da **Bırak**, **Çöz** (isteğe bağlı bir notla) ya da **Yeniden aç**, şimdi birini çağırmak için **Birini çağır**, **Sustur**, başka bir aktif olaya **Şununla birleştir…** ve **Başlık ve özeti düzenle**. Sayfada şunlar vardır:

- **Bulgular** — her üye kaynağı ve durumuyla. **Ayır**, olaya ait olmayan bir bulguyu olaydan çıkarır.
- **Etkilenen kaynaklar** — olası kök ve aşağı akışı.
- **Değişiklikler** — olayın kaynaklarındaki ve proje genelindeki deploy'lar, olay başlamadan iki saat öncesinden bitene kadar; başlangıçtan önce ve sonra olanlar işaretlidir. Başlangıçtan 30 dakika önce ile 2 dakika sonrası arasındakiler **şüpheli** olarak işaretlenir: ilk bakılacak yer. Deploy'ların nereden geldiği için bkz. [Güvenilirlik](27-reliability.md).
- **Zaman çizelgesi** — olan her şey, en yeni ya da en eski önce: katılan ve temizlenen bulgular, durum ve önem değişiklikleri, kimin nasıl çağrıldığı (ya da neden çağrılamadığı: nöbette kimse yok, kanal kapalı, kişiye ulaşacak yol yok), runbook adımları, akış çalıştırmaları, notlar, güncellemeler, susturmalar ve postmortem. **Not ekle** buraya yazar.
- **Müdahale** — eskalasyon politikası ve sıradaki çağrıları, bir de politika seçici: **Proje varsayılanı** (varsayılan politika, kendi önem eşiğindeki ve üstündeki olaylar için), adıyla herhangi bir politika (önem ne olursa olsun çalışır) ya da **Eskalasyon yok**.
- **Runbook'lar** — bu olayın bulgularına uyan runbook'lar, en belirgin olan önce; adımları kim yaptıysa onun adıyla işaretlenir.
- **Güncelleme paylaş** — olayın kanallarına giden kısa bir durum satırı (İnceleniyor, Sebep bulundu, İzleniyor, Çözüldü); herkese açık işaretlenirse durum sayfasında da görünür.
- **Durum sayfası** — olayın herkese açık durum sayfasında bir **Herkese açık başlık** ile görünüp görünmeyeceği. Müşteriler yalnızca bu başlığı, herkese açık güncellemeleri ve zamanları görür. Sayfanın nasıl kurulduğu ve neleri gösterdiği: [Durum sayfası ve mobil nöbet](33-status-page-oncall.md).
- **Postmortem** — aşağıda.

**Olaylar** sayfasının üstündeki kutucuklar açık, üstlenilmiş ve izlenen olayların sayısını; son 30 gün için ortalama üstlenme süresini (MTTA) ve ortalama çözme süresini (MTTR) gösterir. Süzgeç aktif, çözülen ya da tüm olayları gösterir.

## Runbook'lar

Runbook, bilinen bir sorunun adım listesidir. Olayın bulgularından biri runbook'un koyduğu her süzgece uyuyorsa runbook o olaya uyar: **Kapsadığı kurallar** (kural anahtarları ya da `redis.*` gibi desenler), **Kaynak türleri**, **Belirli kaynaklar** ve **Şu önemden itibaren**. Boş süzgeç her şeye uyar. **Bir kuraldan başlat**, bir kuralın önerdiği düzeltmeleri adımlara kopyalar; bir olaydaki **Runbook olarak kaydet** aynısını olayın ana bulgusu için yapar. Her adımın bir başlığı, isteğe bağlı Markdown ayrıntısı ve bir eylemi vardır:

| Eylem | Ne yapar |
|---|---|
| Kontrol adımı | Elle işaretlenir |
| Bağlantı aç | Bir pano, bir log sorgusu ya da bir doküman |
| Çalıştırılacak komut | Kopyalama düğmesiyle gösterilir; wizmoni onu hiçbir zaman çalıştırmaz |
| Akış çalıştır | Tek tık akışı çalıştırır (akışın dry-run ayarı geçerlidir); sonuç zaman çizelgesine yazılır |
| Claude'a sor | Olayın ana bulgusu için bir analiz başlatır ve onu açar |

İşaretler, kimin yaptığıyla birlikte zaman çizelgesine yazılır; bir sonraki kişi işin nerede kaldığını görür. Runbook'lar uydukları bulgunun sayfasında da görünür.

## Susturmalar ve bakım pencereleri

**Susturma**, bittiği ana kadar uyduğu şeyler için mesajları ve çağrıları durdurur; bulgular yine kaydedilir ve gösterilir. Bir bulguyu ya da olayı kendi sayfasından bir süre ve bir sebeple susturabilir ya da **Susturma ve bakım** sekmesinden şu süzgeçlerle susturma ekleyebilirsin: kaynaklar, kural desenleri, kapsadığı en yüksek önem, konu (içerdiği metin ya da `*` içeren bir desen) ve bir olay. Hiç süzgeci olmayan susturma kabul edilmez. Susturma bittiğinde hâlâ aktif olanlar o anda duyurulur.

**Bakım penceresi** aynı işi bir zaman planıyla yapar: iki zaman arasında **bir kez**, ya da bir cron ifadesiyle (`0 3 * * 0` her pazar 03:00 demektir) belirli bir saat diliminde belirli dakikalar boyunca **yinelenen**; kaydetmeden önce sıradaki pencereler gösterilir. Seçtiğin kaynakları (bir cluster'ı üyeleriyle) ya da tüm projeyi kapsar. **Pencere bittiğinde hâlâ sorunlu olanları duyur**, pencere sırasındaki bulguların sonradan duyurulup duyurulmayacağını belirler; **Durum sayfasında göster** pencereyi orada listeler. **Şimdi bitir**, süren bir pencereyi erken kapatır.

Bir kaynakta bir deploy'dan sonra — wizmoni'nin fark ettiği yeni bir revizyon ya da imaj, CI'ının bildirdiği bir deploy ya da birinin eklediği bir not — orada ilk kez görülen bulgular duyurulmadan önce **Deploy toleransı** kadar (varsayılan 10 dakika) bekler; böylece bir yayının kısa sarsıntıları kimseyi çağırmaz. Deploy'dan önce zaten açık olan bulgular bekletilmez ve tolerans bittiğinde hâlâ süren bir sorun her zamanki gibi duyurulur. 0 toleransı kapatır.

Bekletilen bir bulgu neden sessiz olduğunu gösterir: susturuldu, bakım penceresi ya da deploy toleransı.

## Nöbet ve eskalasyon

**Nöbet çizelgesi** kişileri vardiyalarla döndürür: sırasıyla kişiler, gün olarak vardiya uzunluğu, devir saati, rotasyonun başladığı gün ve saat dilimi. Devirler yaz saati değişikliklerinde de aynı yerel saatte kalır. **Değişiklik**, bir süre için rotasyon yerine başka birini nöbetçi yapar: nöbet takası, izin ve hastalık için. İki değişiklik çakışırsa en son eklenen geçerlidir. Çizelge şu an kimin nöbette olduğunu, ne zamana kadar olduğunu ve sıradaki vardiyaları gösterir.

**Eskalasyon politikası**, biri üstlenene kadar kimin ne zaman çağrılacağını söyler. Her adım beklemesini yapar (ilki 0 olabilir), sonra hedeflerini çağırır:

- **kişi** — konsolun e-posta sunucusu üzerinden (Ayarlar → E-posta), kendi dilinde;
- **çizelge** — o an kim nöbetteyse;
- **kanal** — örneğin PagerDuty ya da Opsgenie; arama ve SMS'i onlar yapar.

**Tüm politikayı tekrarla**, kimse üstlenmezse tur ekler; turlar arasında en az beş dakika olur. Bir politika projenin **Varsayılan** politikası olabilir; **Şu önemden itibaren** eşiğindeki ve üstündeki yeni olaylar için kullanılır ve yalnızca bir politika varsayılan olabilir. Olayı üstlenmek, susturmak ya da çözmek çağrıyı durdurur; aynı adımda iki yoldan (doğrudan ve bir çizelge üzerinden) ulaşılan kişi bir kez çağrılır. Bir politikayı silmek onun çağrılarını durdurur; olayları, eskalasyon onlar için yeniden başladığında (örneğin biri olayı bıraktığında ya da yeniden açtığında) proje varsayılanını alır.

Olaydaki **Birini çağır**, politikanın dışında, kişileri, çizelgeleri ya da kanalları hemen çağırır; zaman çizelgesi kime nasıl ulaşıldığını kaydeder.

Telefonda `/oncall` adresindeki nöbet görünümü vardiyalarını, açık olayları, alarmları ve susturmaları gösterir; tek dokunuşla üstlenir, çözer ve susturur. Bkz. [Durum sayfası ve mobil nöbet](33-status-page-oncall.md).

## Mesajlar

**Mesajlar** (Proje ayarları → Olaylar) kanallara neyin gideceğini seçer:

- **Olay başına bir** (varsayılan) — olayın açılması, kötüleşmesi, yeniden açılması, üstlenilmesi ve çözülmesi, bir de kişilerin paylaştığı güncellemeler. Olaya katılan bulgular zaman çizelgesinde kalır.
- **Bulgu başına bir** — her bulgu eskisi gibi, ait olduğu olayla birlikte duyurulur. Çağrı yine olayı izler.

Olay mesajları olay numarasını, durumu, sahibi, kökü, aktif bulguları ve olay açıkken bir **Üstlen** düğmesini taşır. Olaylardan önce bulgu mesajlarını alan bir kanal, onlara karşılık gelen olay mesajlarını da alır. PagerDuty ve Opsgenie her olay için tek uyarı tutar; uyarı olayla birlikte üstlenilir ve çözülür. Kanal türleri için [Bildirimler ve kanallar](10-notifications.md) bölümüne bak.

## Postmortem'ler

Bir olay çözüldüğünde **Otomatik postmortem** öyle diyorsa postmortem taslağı yazılır (varsayılan olarak kritik olaylar için; her olay için ya da kapalı da seçilebilir). Claude onu olayın zaman çizelgesinden, bulgularından ve güncellemelerinden yazar: özet, etki, tespit, tetikleyici, kök neden, çözüm, zaman çizelgesi, katkıda bulunan etkenler, iyi ve kötü gidenler, aksiyon maddeleri ve dersler; en üstte önem, başlangıç, bitiş ve süreyi veren bir başlık. Taslak, günlük otomatik analiz sınırından düşer; Anthropic anahtarı yoksa ya da sınır dolduysa onun yerine zaman çizelgesinden doldurulmuş bir şablon yazılır. **Claude ile taslak yaz** ve **Şablondan başla** her zaman, seçtiğin dilde çalışır; **Düzenle** Markdown'u açar, **Kesinleştir** postmortem'i son haline getirir. Taslaklar analizlerle birlikte listelenir.

## Ayarlar

Proje ayarları → **Olaylar**:

| Ayar | Varsayılan | Anlamı |
|---|---|---|
| Bulguları olaylarda topla | Açık | Kapalıysa her bulgu tek başına duyurulur; susturmalar ve bakım pencereleri yine geçerlidir |
| Şu önemden itibaren olay aç | Uyarı | Bunun altındaki bulgular olay açmaz ve kimseyi çağırmaz |
| Şu süre içinde grupla | 30 dk | İlişkili bir bulgunun katılabilmesi için olaydaki hareketin ne kadar yeni olması gerektiği |
| İlişki derinliği | 2 adım | İki kaynağın ilişkiler ve cluster'lar boyunca ne kadar uzakta olup hâlâ ilişkili sayılacağı |
| Mesajlar | Olay başına bir | Bkz. [Mesajlar](#mesajlar) |
| Şu süre sonra çöz | 30 dk | Olayın çözülmeden önce İzleniyor'da beklediği süre; 0 hemen çözer |
| Şu süre içinde yeniden aç | 30 dk | Bu kadar kısa sürede geri gelen bulgu olayı yeniden açar |
| Deploy toleransı | 10 dk | Bir kaynakta deploy'dan hemen sonra ilk kez görülen bulguların ne kadar bekleyeceği |
| Otomatik postmortem | Kritik olaylar | Kapalı, kritik olaylar ya da her olay |

## Kim ne yapabilir

İzleyiciler olayları, çizelgeleri ve politikaları görür. Geliştiriciler olayları üstlenir, çözer, yeniden açar, birleştirir, birini çağırır, susturur, güncelleme paylaşır, runbook adımlarını işaretler, nöbet değişikliği ekler, bir bakım penceresini bitirir ve postmortem yazar. Yöneticiler ve sahipler bunlara ek olarak runbook'ları, bakım pencerelerini, çizelgeleri, eskalasyon politikalarını ve olay ayarlarını oluşturur ve değiştirir. Bu değişiklikler ve olay bildirme, çözme, yeniden açma, birleştirme ve susturma denetim kaydına yazılır; bir olayda yapılan her şey, kimin yaptığıyla birlikte olayın zaman çizelgesindedir.

<!-- foot -->
← Önceki: [PostgreSQL'i izlemek](25-postgres.md) · [Dokümantasyon](README.md) · Sonraki: [Güvenilirlik](27-reliability.md) →
<!-- /foot -->

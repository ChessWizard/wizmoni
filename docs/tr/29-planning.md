<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/29-planning.md)
<!-- /nav -->

# Planlama

**İşletim → Planlama** bir kesintiden önce sorulan soruları yanıtlar: bugünkü büyümeyle bir sınıra ne zaman ulaşılır, günde 50 milyon mesaj gibi bir hedef neye ihtiyaç duyar ve sistemin bir parçası gittiğinde ne durur. Her yanıt wizmoni'nin ölçtüğü değerlerden başlar; hiçbiri kulaktan dolma bir kural değildir. Bir instance'ın gerçekte ne kadar taşıdığı ve sistemin bir parçanın kaybından sağ çıkıp çıkmadığı [Testler](37-tests.md) altında, yük testleri ve kaos deneyleriyle ölçülür.

## Üç sekme

| Sekme | Soru | Neyden hesaplanır |
|---|---|---|
| Tahmin | Her metrik sınırına ne zaman ulaşır? | Metrik başına 28 günlük saatlik geçmiş |
| Ya olursa | Daha fazla yük neye ihtiyaç duyar, o yük ne zaman gelir? | Sistem modeli; bir büyüme çarpanı, bir hedef hız ya da bir günlük hacim |
| Bağımlılıklar | Bu çökerse ne durur? | Topoloji, ilişki başına bildirdiğin hata davranışı ve son kaos çalıştırması |

Açık sekme adreste tutulur (`?tab=forecast`); bir bağlantı aynı görünümü açar. Eski **İçgörüler → Kapasite** adresi **Planlama → Ya olursa**'yı açar. Yük testleri ve kaos deneyleri **Testler**'e taşındı; `?tab=loadtests`, `?tab=chaos` ve tek tek testlerin ve çalıştırmaların adresleri onları orada açar.

## Tahmin

wizmoni her saat aşağıdaki her metriğin son 28 günlük saatlik geçmişini okur ve bir eğilimle tekrar eden bir deseni oturtur: 14 günlük geçmişten itibaren haftalık, 2 günden itibaren günlük desen, daha önce desen yok. Bir metriğin tahmin edilmesi için en az 12 saatlik nokta, yaklaşık yarım gün gerekir; o zamana kadar sayfa onu hâlâ geçmiş toplanıyor diye listeler.

| Tür | Tahmin edilen metrikler (sınır) |
|---|---|
| NATS sunucusu | JetStream depolaması (sunucunun JetStream sınırı), saklanan bayt, yayın hızı |
| Cluster | JetStream depolaması (cluster'ın sınırı), gelen yük |
| Redis | bellek (`maxmemory`), istemci bağlantıları (%100), saniyedeki komut |
| PostgreSQL | bağlantılar (%100), işlem kimliği wraparound'u (%100), yönetilen veritabanının ya da makinesinin depolama alanı (%100), veritabanı boyutu, saniyedeki işlem |
| ClickHouse | bellek (%100), saklanan bayt, saniyede eklenen satır |
| API | istek hızı (modellenen kapasite), eşzamanlılık (%100), CPU ve bellek (%100) |
| Worker | geliş hızı (modellenen kapasite), birikim, CPU ve bellek (%100) |
| Makine | disk, bellek ve işlemci (%100) |
| Endpoint | gecikme |

Boyutlar her saatin ortalamasını; hızlar, yüzdeler ve sayımlar her saatin en yoğun okumasını kullanır, çünkü kapasite zirvede tükenir. Sınır sabit bir tavandır (%100), kaynağın kendi bildirdiği bir sınırdır (JetStream depolaması, `maxmemory`) ya da API'ler ve worker'lar için sistem modelinin verdiği kapasitedir. Sınırı olmayan bir metrik de tahmin edilir; böylece büyümesi görünür.

**Güven** bir tekrar oynatmadan gelir: wizmoni geçmişin ilk beşte dördüne oturtur, son beşte birini tahmin eder ve karşılaştırır. *Yüksek* için 14 günlük geçmiş ve en fazla %10 hata, *orta* için 3 gün ve en fazla %25 hata gerekir; gerisi *düşük*tür.

Tablo her metrik için şimdiki değeri, sınırını ve sınırın nereden geldiğini, haftalık büyümeyi, deseni, güveni, hedef kullanıma (**Ayarlar → Genel** altında, varsayılan %70) ulaşma tarihini, sınıra ulaşma tarihini ve en erken tarihi gösterir. Grafik için bir satırı aç: düz çizgi ölçülen geçmiş, kesikli çizgi beklenen yol, gölgeli bant değerin zamanın yaklaşık %80'inde kaldığı aralıktır; sınırda ve hedefte birer çizgi vardır. *En erken* tarih, bandın üst kenarının sınırı kestiği yerdir. Tahmin 30 gün ileriye uzanır; daha sonraki bir kesişme eğilim boyunca bir yıla kadar uzatılır ve bir dışdeğerleme olarak işaretlenir.

| Durum | Anlamı |
|---|---|
| Kritik | sınırda ya da kritik pencerede (varsayılan 3 gün) ona ulaşacağı öngörülüyor |
| Yakında | uyarı penceresinde (varsayılan 14 gün) ona ulaşacağı öngörülüyor |
| Sorun yok | daha sonra ya da hiç ulaşmıyor, veya güven düşük |
| Sınır yok | metriğin sınırı yok; yalnızca büyümesi gösterilir |

### Tahmin uyarıları

**Ulaşılacağı öngörülen sınırlar için bulgu aç** açıkken (varsayılan), saatlik kontrol uyarı penceresindeki her metrik için bir **Sınıra ulaşılacağı öngörülüyor** bulgusu açar — uyarı olarak, kritik pencerede kritik olarak — ve metriğin nerede durduğunu, sınırına kaç günde ulaştığını ve ne hızla büyüdüğünü söyler. Tahmin pencerenin dışına çıktığında bulgu kendiliğinden kapanır; örneğin sınırı yükselttiğinde ya da tek seferlik bir doldurma eğilime ağırlık yapmayı bıraktığında. Düşük güvenli bir tahmin önceden asla uyarmaz; böyle bir metrik sınırını zaten geçmişse ya da sınır, bir worker'ın *alt sınır* örnek başı hızından (hiç doymamış, yani gerçek kapasitesi daha yüksek bir worker) hesaplanan kapasitesiyse bulgu yalnızca bilgi amaçlıdır: olay açmaz, kimseyi çağırmaz ve durum sayfasını hiç boyamaz. İki pencere de 1 ile 90 gün arasındadır ve kritik pencere uyarı penceresinden uzun olamaz; uyarıları kapatmak açık tahmin bulgularını kapatır. Bu ayarları değiştirmek yönetici rolü ister ve denetim kaydına yazılır.

### Claude'un tahmin değerlendirmesi

Tahmin bir formüldür: kendisine verilen geçmişi uzatır. Açtığında varsayılan olarak 12 saatte bir (bkz. [Zamanlanmış Claude analizleri](11-assistant.md#zamanlanmış-claude-analizleri)) Claude onu bir formülün görmedikleriyle — son 30 günün olayları ve deploy'ları ile projenin geçmiş özetiyle — gözden geçirir ve sekmenin sonuna **Claude'un tahmin değerlendirmesi**ni yazar. Adını verdiği her metrik için beklediği tarihi, bunun hesaplanan tarihle uyuşup uyuşmadığını, daha önce mi daha sonra mı beklediğini ya da olası görmediğini ve ne kadar emin olduğunu söyler. Bu not metriğin satırında, olduğu gibi kalan hesaplanan tarihlerin altında; gerekçesiyle birlikte de grafiğinin ayrıntılarında durur. Değerlendirme, Claude'un yaptığı varsayımları, önerdiği aksiyonları ve izlenecekleri; ne zaman oluşturulduğu ve okuduğu veri penceresiyle birlikte ekler. **Şimdi çalıştır** (geliştirici ve üstü) onu hemen çalıştırır; her çalışma **İçgörüler → Analizler**'de saklanır. Tablonun altındaki **Veri kaynakları**, değerlerin ne zaman *Ölçülen* olduğunu, *Hesaplanan tahmin*in ne zaman yapıldığını ve *Claude değerlendirmesi*nin ne zaman oluşturulduğunu söyler.

## Ya olursa

Eskiden **İçgörüler → Kapasite** altında olan yük senaryoları burada. Neyin büyüdüğünü (tüm sistem ya da bir servis ve beslediği her şey) ve ne kadar büyüdüğünü seç:

- **Çarpan** — ×1,5'ten ×10'a ya da herhangi bir sayı.
- **Hedef hız** — tek bir servis için saniyede bir hız; bugünkünün çarpanına çevrilir.
- **Günlük hacim** — tek bir servis için `50M`, `2.5 million`, `50,000,000`, `2,5 milyon`, `750 bin`, `1.5k` ya da `2 milyar` gibi günlük bir hacim.

Günlük hacim en yoğun saatin hızına çevrilir: hacim ÷ 86.400 × **zirve çarpanı**. Zirve çarpanı servisin son 7 gününden ölçülür (en yoğun saatin günlük ortalamaya bölümü) ve yerine elle yazılabilir; ölçülecek bir hafta olana kadar 1,5 varsayılır. Bunun bugünkü hıza oranı, simülasyonun uyguladığı çarpandır; senaryo ardından her boyut için o yükteki değeri, sınırı ve aksiyonu [Kapasite ve sistem analizi](07-capacity.md) bölümünde anlatıldığı gibi söyler.

Sonuçların üstündeki **büyüme takvimi** buna tarih koyar:

| Kutucuk | Ne söyler |
|---|---|
| Bugün, günlük | son günlerin ortalama günlük hacmi ve zirve çarpanı |
| Haftalık büyüme | günlük hacmin haftada ne kadar değiştiği; tam günler üzerinden oturtulur (7 tam gün gerekir) |
| Hedefe ulaşma | o büyümeyle günlük hacmin hedefine ne zaman ulaştığı |
| İlk sınır | ilk kaynağın doyduğu günlük hacim ve o büyümeyle buna ne zaman gelindiği |

Tarihler son haftaların büyümesinin düz bir çizgide sürdüğünü varsayar. Bunları günlük ve haftalık desenleri de gören Tahmin sekmesiyle karşılaştır.

### Claude'un ya olursa değerlendirmesi

Açtığında varsayılan olarak 24 saatte bir Claude tüm sistemi ×1,5, ×2, ×3 ve ×5'te ve her giriş noktasının büyümesini, son 30 günün olayları ve deploy'ları ile geçmiş özetiyle birlikte gözden geçirir ve sekmenin sonuna **Claude'un ya olursa değerlendirmesi**ni yazar: önce hangi sınıra ve ne zaman ulaşılmasını beklediğini, hesaplanan tarihlerin ona doğru görünüp görünmediğini, yaptığı varsayımları ve değişikliklerin sırasını. Bu çarpanlardan birinde tüm sistem için çalıştırılan bir senaryo, o adım için Claude'un notunu sonuçların altında gösterir; bir giriş noktasının büyüme takvimi de Claude'un o giriş noktası hakkındaki notunu gösterir. Çalıştırdığın senaryo her zaman son ölçümlerden o anda hesaplanır; Claude'un değerlendirmesi ne zaman ve hangi veri penceresinden oluşturulduğunu söyler, böylece daha eski bir okuma bugünün sanılmaz. **Şimdi çalıştır** (geliştirici ve üstü) onu hemen çalıştırır; her çalışma **İçgörüler → Analizler**'de saklanır.

## Yük testleri

Yük testleri artık **Testler → Yük testleri** altında: bir k6 özetini içe aktarmak, bir veri alım token'ıyla CI'dan göndermek ve analizi okumak [Testler → Yük testleri](37-tests.md#yük-testleri) bölümünde anlatılıyor.

## Kaos deneyleri

Kaos deneyleri artık aynı güvenlik modeli, form ve kararlarla **Testler → Kaos** altında: bkz. [Testler → Kaos deneyleri](37-tests.md#kaos-deneyleri). Bir kaos çalıştırması etkinken her Planlama sekmesi yine **Şimdi durdur** düğmeli bir şerit gösterir.

## Bağımlılıklar

Sekme her kaynak için *bu çökerse ne olur?* sorusunu yanıtlar. Doğrudan ya da bir yol boyunca daha ileride duran ya da zarar gören kaynakları, ilgili trafikle birlikte listeler. Her doğrudan bağımlı için kaynak yokken nasıl davrandığını bir notla bildirirsin:

| Davranış | Anlamı |
|---|---|
| Hata verir | çalışmayı bırakır |
| Kısıtlı çalışır | daha azıyla çalışmayı sürdürür, örneğin önbellekten sunar |
| Kuyruğa alır, sonra yetişir | iş bekler ve sonradan yapılır |
| Etkilenmez | fark etmez |
| Bilinmiyor | henüz bildirilmedi |

*Hata verir* ve *Bilinmiyor* **sert** bağımlılık sayılır. Kaynaklar riske göre sıralanır: sert bağımlılıklar iki kat sayılır, tek hata noktası olmak daha fazlasını ekler. Her satır o kaynaktaki son kaos çalıştırmasını gösterir; kanıt onun kararıdır, hatasını enjekte edemeyen çalıştırmalar sayılmaz. **Deney planla** **Testler → Kaos**'u kaynak hedef seçili olarak açar. Kutucuklar bildirilen davranışları, sert bağımlılıkları, tek hata noktalarını ve geçen bir kaos çalıştırmasıyla kanıtlanan kaynakları sayar. Davranış bildirmek yönetici rolü ister ve denetim kaydına yazılır.

## Roller ve denetim

| Aksiyon | Rol |
|---|---|
| Her sekmeyi okumak | İzleyici |
| Claude'un tahmin ya da ya olursa değerlendirmesini hemen çalıştırmak | Geliştirici |
| Tahmin uyarı ayarları; bağımlılık davranışı bildirmek | Yönetici |

Denetim kaydı tahmin ayarlarını ve bildirilen bağımlılık davranışlarını yazar. Yük testleri ve kaos deneyleri [Testler](37-tests.md#roller-ve-denetim) bölümünde anlatıldığı gibi denetlenir.

## Örnek

Bir Redis'in belleği haftada yaklaşık %11 büyüyor. Tahmin *Yakında* der: şu an `maxmemory`'nin %90'ı, sınır yaklaşık 7 gün sonra, en erken 6 gün sonra, yüksek güvenle; ve bir uyarı bulgusu açılır. Bu arada hedef günde 50 milyon webhook: edge API ile sınırlanan ve ölçülmüş zirve çarpanı 1,5 olan ya olursa senaryosu bunu en yoğun saatte saniyede 868 isteğe, bugünkünün ×2,9'una çevirir. Webhook worker'larının 6'lık tavana karşı 9 instance istediğini söyler ve takvim o hacmi bugünkü büyümeyle 14 hafta sonraya koyar. Worker'ların kapasitesinin bir yük testiyle nasıl ölçüldüğü ve dayanıklılıklarının bir kaos çalıştırmasıyla nasıl kanıtlandığı [Testler örneğinde](37-tests.md#örnek) anlatılıyor.

<!-- foot -->
← Önceki: [İzler](28-traces.md) · [Dokümantasyon](README.md) · Sonraki: [Maliyetler](30-costs.md) →
<!-- /foot -->

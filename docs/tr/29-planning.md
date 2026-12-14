<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/29-planning.md)
<!-- /nav -->

# Planlama

**İşletim → Planlama** bir kesintiden önce sorulan soruları yanıtlar: bugünkü büyümeyle bir sınıra ne zaman ulaşılır, günde 50 milyon mesaj gibi bir hedef neye ihtiyaç duyar, bir instance gerçekte ne kadar taşır ve sistemin bir parçası gittiğinde sistem sandığımız gibi davranır mı. Her yanıt wizmoni'nin ölçtüğü değerlerden başlar; hiçbiri kulaktan dolma bir kural değildir.

## Beş sekme

| Sekme | Soru | Neyden hesaplanır |
|---|---|---|
| Tahmin | Her metrik sınırına ne zaman ulaşır? | Metrik başına 28 günlük saatlik geçmiş |
| Ya olursa | Daha fazla yük neye ihtiyaç duyar, o yük ne zaman gelir? | Sistem modeli; bir büyüme çarpanı, bir hedef hız ya da bir günlük hacim |
| Yük testleri | Bir instance ne kadar taşır? | k6 özetleri ve test penceresi için wizmoni'nin kendi metrikleri |
| Kaos | Sistem bir parçanın kaybından sağ çıkar mı? | Bir servisin ölçeğini küçülten ya da elle uygulanan bir hatayı temel çizgiye göre değerlendiren deneyler |
| Bağımlılıklar | Bu çökerse ne durur? | Topoloji, ilişki başına bildirdiğin hata davranışı ve son kaos çalıştırması |

Açık sekme adreste tutulur (`?tab=forecast`); bir bağlantı aynı görünümü açar. Eski **İçgörüler → Kapasite** adresi **Planlama → Ya olursa**'yı açar.

## Tahmin

wizmoni her saat aşağıdaki her metriğin son 28 günlük saatlik geçmişini okur ve bir eğilimle tekrar eden bir deseni oturtur: 14 günlük geçmişten itibaren haftalık, 2 günden itibaren günlük desen, daha önce desen yok. Bir metriğin tahmin edilmesi için en az 12 saatlik nokta, yaklaşık yarım gün gerekir; o zamana kadar sayfa onu hâlâ geçmiş toplanıyor diye listeler.

| Tür | Tahmin edilen metrikler (sınır) |
|---|---|
| NATS sunucusu | JetStream depolaması (sunucunun JetStream sınırı), saklanan bayt, yayın hızı |
| Cluster | JetStream depolaması (cluster'ın sınırı), gelen yük |
| Redis | bellek (`maxmemory`), istemci bağlantıları (%100), saniyedeki komut |
| PostgreSQL | bağlantılar (%100), işlem kimliği wraparound'u (%100), veritabanı boyutu, saniyedeki işlem |
| ClickHouse | bellek (%100), saklanan bayt, saniyede eklenen satır |
| API | istek hızı (modellenen kapasite), eşzamanlılık (%100), CPU ve bellek (%100) |
| Worker | geliş hızı (modellenen kapasite), birikim, CPU ve bellek (%100) |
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

**Ulaşılacağı öngörülen sınırlar için bulgu aç** açıkken (varsayılan), saatlik kontrol uyarı penceresindeki her metrik için bir **Sınıra ulaşılacağı öngörülüyor** bulgusu açar — uyarı olarak, kritik pencerede kritik olarak — ve metriğin nerede durduğunu, sınırına kaç günde ulaştığını ve ne hızla büyüdüğünü söyler. Tahmin pencerenin dışına çıktığında bulgu kendiliğinden kapanır; örneğin sınırı yükselttiğinde ya da tek seferlik bir doldurma eğilime ağırlık yapmayı bıraktığında. Düşük güvenli bir tahmin asla uyarmaz. İki pencere de 1 ile 90 gün arasındadır ve kritik pencere uyarı penceresinden uzun olamaz; uyarıları kapatmak açık tahmin bulgularını kapatır. Bu ayarları değiştirmek yönetici rolü ister ve denetim kaydına yazılır.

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

## Yük testleri

Bir k6 çalıştırması istemcilerinin gördüğünü söyler; wizmoni aynı dakikalarda servisin ne yaptığını ekler ve böylece bir yük testi instance başına ölçülmüş bir kapasiteye dönüşür.

### Özeti içe aktarmak

**k6 özetini içe aktar** (operatör rolü) k6'nın yazdığı üç biçimin herhangi birinde, en fazla 2 MB'lık bir dosyayı ya da yapıştırılmış JSON'u alır: `k6 run --summary-export=summary.json` dosyası, `handleSummary()` fonksiyonunun aldığı `data` nesnesi ya da yeni k6 sürümlerinin makine tarafından okunabilir özeti. Teste bir ad ver ve **Test edilen kaynak**ı, yükün ulaştığı API'yi ya da worker'ı bağla. wizmoni test penceresini özetten yerleştirir: taşıdığı bitiş zamanı ya da içe aktarma zamanı eksi testin süresi. Testten sonra içe aktarıyorsan başlangıcı ve bitişi kendin gir. Instance sayısını yalnızca wizmoni onu ölçmüyorsa (platformu olmayan bir API ya da worker) gir.

### CI'dan

**Proje ayarları → Veri alımı** altında **Yük testleri (k6)** kapsamlı bir veri alım token'ı oluştur, bir CI gizli değerinde sakla ve testten sonra özeti gönder. **Yük testleri** sekmesi komutu konsolunun adresi ve kaynağınla gösterir:

```bash
k6 run --summary-export=summary.json load.js
curl -sS -X POST "https://wizmoni.example.com/api/ingest/loadtests?resource=orders-api&name=nightly-load" \
  -H "Authorization: Bearer $WIZMONI_INGEST_TOKEN" \
  -H "Content-Type: application/json" \
  --data-binary @summary.json
```

| Sorgu parametresi | Anlamı |
|---|---|
| `resource` | kaynağın adı ya da kimliği; testi bağlamadan saklamak için verme |
| `name` | testin adı; verilmezse `k6 <tarih ve saat>` |
| `instances` | wizmoni ölçmüyorsa instance sayısı |
| `startedAt`, `endedAt` | test az önce bitmediyse pencere; ISO zamanı ya da epoch saniye veya milisaniye |

Yanıt `201`'dir: testin konsoldaki adresi, penceresi, istek hızı, servisin doyup doymadığı ve neden, instance başına kapasite ve bunun ölçülmüş mü yoksa alt sınır mı olduğu. `401` token'ın eksik, iptal edilmiş, süresi dolmuş ya da kapsamsız olduğunu; `404` bilinmeyen bir kaynağı; `400` k6 özeti olmayan bir gövdeyi, API ya da worker olmayan bir kaynağı veya kullanılamaz bir pencereyi; `413` 2 MB'ı aşan bir gövdeyi anlatır. Bir test en fazla 24 saat sürebilir ve gelecekte bitemez.

### Analiz ne söyler

Test penceresi için wizmoni bağlanan kaynağın kendi metriklerini okur: karşılanan hız, instance'lar, gecikme ve hatalar, worker'da ayrıca birikim. Bu işaretlerden biri tetiklendiyse servis **doymuştur**:

| İşaret | Ne zaman tetiklenir |
|---|---|
| Eşikler aşıldı | bir k6 eşiği başarısız oldu |
| İstemci tarafı hatalar | k6, kaynağın hata sınırından (varsayılan %1) fazla başarısız istek gördü |
| Gecikme yükseldi | k6'nın gördüğü p95 kaynağın gecikme sınırını aştı ya da sunucunun testin son üçte birindeki gecikmesi ilk üçte birin en az iki katı |
| Sunucu hataları | sunucunun hata payı hata sınırını aştı |
| Birikim büyüdü | bir worker'ın birikimi işlediğinin %2'sinden (en az 50 mesaj) fazla büyüdü |

Zirve hız, sunucunun art arda üç okuma boyunca sürdürdüğü en yüksek hızdır; o zirvede çalışan instance sayısına bölünür. Servis doyduysa bu instance başına **ölçülen kapasite**dir. Doymadıysa servis daha fazlasını alabilirdi ve değer yalnızca bir **alt sınır**dır: daha ağır bir test çalıştır. Pencere için sunucu metriği yoksa onun yerine istemcinin istek hızı kullanılır.

**Kapasiteye uygula** (yönetici rolü) değeri yuvarlayarak kaynağın **instance başına kapasite** ayarına yazar; bu ayar artık worker formlarının yanında API formlarında da var. Bundan sonra ya olursa simülasyonu, kapasite kuralları ve tahmin sınırları bir kestirim yerine ölçülen sayıyı kullanır. **Yeniden analiz et** sunucu metriklerini yeniden okur, örneğin geç gelen toplamalardan sonra; bir testi silmek uygulanmış bir kapasiteyi olduğu gibi bırakır.

## Kaos deneyleri

Bir kaos deneyi bir hipotez söyler — *bir worker giderse birikim 10.000'in altında kalır ve 5 dakikada erir* — bir hata uygular, metrikleri izler ve bir karar verir. Önce staging'de çalıştır.

### Güvenlik modeli

- **Varsayılan olarak kapalı.** Bir yönetici deneyleri proje bazında, projenin slug'ını yazarak açar; sekme ardından ne zamandan beri açık olduğunu söyler. Bir çalıştırma etkinken kapatılamaz.
- Proje başına **aynı anda tek çalıştırma**; başlatmak hedefin adını yazmanı ister.
- **Uygulanmadan önce kaydedilir.** Çalıştırma platforma dokunulmadan önce yazılır. Platform değişikliği reddederse çalıştırma hemen *Hata enjekte edilemedi* olarak biter ve hiçbir şey test edilmemiştir.
- **Yeniden denemeli otomatik geri alma.** Hata bittiğinde — süresi dolduğunda, bir koruma sınırı aşıldığında, biri **Şimdi durdur**'a bastığında ya da hedef silindiğinde — wizmoni önceki instance sayısını geri yükler; başarılı olana kadar 15 sn, 30 sn, 1 dk sonra ve en fazla 10 dakikada bir yeniden dener.
- **Yapamadığında alarm.** Üç başarısız denemeden sonra kritik bir **Kaos geri alması başarısız** bulgusu açılır ve her kritik bulgu gibi bildirilir. Sayıyı platformda kendin geri ayarla ve çalıştırmada **Elle geri döndürdüm**'e bas: yeniden denemeler durur ve bulgu kapanır.
- **Koruma sınırları** her 10 saniyede okunur; ilk aşım hatayı hemen bitirir ve geri alır.
- **Sessiz uyarılar** seçildiyse etkilenen kaynakların yeni bulgularını toparlanma penceresi bitene kadar bekletir; o zaman hâlâ açık olanlar duyurulur. Geri alma alarmı asla bekletilmez.

### Bir deney yazmak

| Alan | Anlamı |
|---|---|
| Hedef | hatanın vurduğu kaynak |
| Hipotez | beklediğin şey, kendi sözlerinle |
| Hata | **Ölçeği küçült**: Cloud Run (elle ölçekleme), Kubernetes ya da Docker Compose üzerindeki bir API ya da worker şimdikinden az, N instance ile çalışır; ya da **Elle hata**: kendin uyguladığın adımlar ve nasıl geri alınacağı |
| Hata süresi | 1 ile 60 dakika |
| Toparlanma penceresi | hatadan sonra metriklerin dönmesi gereken 1 ile 120 dakika (varsayılan 15) |
| Hata sırasında beklentiler | hata sırasında geçerli kalması gereken koşullar, örneğin `api.error_pct ≤ 1`; bozulan bir beklenti çalıştırmayı durdurmadan başarısız yapar |
| Koruma sınırları | hatayı hemen durduran koşullar, örneğin `worker.backlog ≤ 50000` |
| Sessiz uyarılar | çalıştırma süresince etkilenen kaynakların yeni uyarılarını beklet |

Koşullar projedeki herhangi bir kaynağın herhangi bir metrik anahtarını `≤` ya da `≥` ve bir sayıyla adlandırır; form kaynağın bildirdiği anahtarları önerir.

### Bir çalıştırma ve kararı

Bir çalıştırma hata açıkken *Hata etkin*, toparlanma penceresinde *Toparlanıyor*, değerlendirildikten sonra *Tamamlandı* durumundadır. wizmoni üç evreyi karşılaştırır: başlangıçtan önceki 15 dakikanın **temel çizgisi**, **hata** ve **toparlanma** penceresi. Hedefin anahtar metriklerini, etki alanındaki her kaynağınkileri (bkz. [Kapasite ve sistem analizi](07-capacity.md)) ve bir koşulda adı geçen her metriği, en fazla 60 seri izler. Bir seri hata sırasında temel çizgi bandından çıkarsa **etkilenmiştir** — bant üç standart sapmanın, temel çizginin %10'unun ve serinin en büyük okumasının %2'sinin en büyüğüdür — ve banda geri dönen iki okumanın ilkinde **toparlanmıştır**. Çalıştırma sayfası izlenen her seriyi başlangıç, hatanın sonu ve toparlanma işaretleriyle çizer.

| Karar | Ne zaman |
|---|---|
| Geçti | her beklenti tuttu ve etkilenen her seri pencere içinde toparlandı |
| Başarısız | bir beklenti bozuldu ya da bir şey zamanında toparlanmadı |
| Durduruldu | bir koruma sınırı aşıldı, çalıştırma durduruldu, hedef silindi ya da hata enjekte edilemedi |
| Sonuçsuz | bir beklentiyi ya da toparlanmayı değerlendirmeye yetecek veri yok |

Toparlanmadaki bir çalıştırma her şey toparlanır toparlanmaz ya da pencerenin sonunda değerlendirilir; **Şimdi bitir ve değerlendir** onu eldekiyle değerlendirir. Bir çalıştırma etkinken her Planlama sekmesi **Şimdi durdur** düğmeli bir şerit gösterir.

## Bağımlılıklar

Sekme her kaynak için *bu çökerse ne olur?* sorusunu yanıtlar. Doğrudan ya da bir yol boyunca daha ileride duran ya da zarar gören kaynakları, ilgili trafikle birlikte listeler. Her doğrudan bağımlı için kaynak yokken nasıl davrandığını bir notla bildirirsin:

| Davranış | Anlamı |
|---|---|
| Hata verir | çalışmayı bırakır |
| Kısıtlı çalışır | daha azıyla çalışmayı sürdürür, örneğin önbellekten sunar |
| Kuyruğa alır, sonra yetişir | iş bekler ve sonradan yapılır |
| Etkilenmez | fark etmez |
| Bilinmiyor | henüz bildirilmedi |

*Hata verir* ve *Bilinmiyor* **sert** bağımlılık sayılır. Kaynaklar riske göre sıralanır: sert bağımlılıklar iki kat sayılır, tek hata noktası olmak daha fazlasını ekler. Her satır o kaynaktaki son kaos çalıştırmasını gösterir; kanıt onun kararıdır, hatasını enjekte edemeyen çalıştırmalar sayılmaz. **Deney planla** Kaos sekmesini kaynak hedef seçili olarak açar. Kutucuklar bildirilen davranışları, sert bağımlılıkları, tek hata noktalarını ve geçen bir kaos çalıştırmasıyla kanıtlanan kaynakları sayar. Davranış bildirmek yönetici rolü ister ve denetim kaydına yazılır.

## Roller ve denetim

| Aksiyon | Rol |
|---|---|
| Her sekmeyi okumak | İzleyici |
| Bir yük testini içe aktarmak ya da yeniden analiz etmek; bir kaos çalıştırmasını durdurmak ya da hemen değerlendirmek | Operatör |
| Tahmin uyarı ayarları; bir yük testini uygulamak ya da silmek; kaosu açıp kapatmak; deney yazmak, silmek ve başlatmak; elle geri döndürmeyi onaylamak; bağımlılık davranışı bildirmek | Yönetici |

Denetim kaydı tahmin ayarlarını, içe aktarılan (gönderen token'la birlikte), uygulanan ve silinen yük testlerini, kaosun açılıp kapanmasını, oluşturulan, güncellenen ve silinen deneyleri ve her çalıştırmanın başlangıcını, başlayamamasını, bitişini, geri alınmasını, elle geri döndürülmesini ve kararını yazar.

## Örnek

Bir Redis'in belleği haftada yaklaşık %11 büyüyor. Tahmin *Yakında* der: şu an `maxmemory`'nin %90'ı, sınır yaklaşık 7 gün sonra, en erken 6 gün sonra, yüksek güvenle; ve bir uyarı bulgusu açılır. Bu arada hedef günde 50 milyon webhook: edge API ile sınırlanan ve ölçülmüş zirve çarpanı 1,5 olan ya olursa senaryosu bunu en yoğun saatte saniyede 868 isteğe, bugünkünün ×2,9'una çevirir. Webhook worker'larının 6'lık tavana karşı 9 instance istediğini söyler ve takvim o hacmi bugünkü büyümeyle 14 hafta sonraya koyar. CI'dan iki worker instance'ına karşı çalıştırılan bir k6 testi saniyede 230 mesajda doyar (birikim büyüdü): instance başına ölçülen 115, worker'a uygulanır. Bir kaos çalıştırması `worker.backlog ≤ 50000` koruma sınırıyla worker'ları 5 dakikalığına 3'ten 1'e indirir: birikim 8.000'de zirve yapar ve geri almadan 4 dakika sonra erir; hipotez geçer ve bağımlılık görünümü worker'ları kanıtlanmış gösterir.

<!-- foot -->
← Önceki: [İzler](28-traces.md) · [Dokümantasyon](README.md) · Sonraki: [Maliyetler](30-costs.md) →
<!-- /foot -->

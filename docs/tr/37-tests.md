<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/37-tests.md)
<!-- /nav -->

# Testler

**Testler** wizmoni'nin kaynakların hakkında bildiklerini kod yazmadan kurduğun denetimlere çevirir: duman ve API regresyonu denetimleri, bir OpenAPI belgesine göre sözleşme denetimleri, yük, ani yük, dayanıklılık ve stres profilleri, NATS, Redis, PostgreSQL ve ClickHouse'a karşı protokol denetimleri ve kaos deneyleri. Salt okunur testler mevcut sistemde çalışır; yazan ya da yük bindiren testler varsayılan olarak bir sandbox'ta, kendi makinende Docker'da başlatılan bir kopyada çalışır; her çalıştırma canlı izlenir.

## Sekmeler

| Sekme | Ne gösterir |
|---|---|
| Genel bakış | Son 14 günün çalıştırmaları sonuca göre, şu an çalışanlar, son çalıştırmalar, zamanlanmış senaryolar ve deploy regresyon izlemeye bir bağlantı |
| Senaryolar | Senaryo öneren bir kaynak taraması ve kayıtlı senaryolar; türü, riski, çalıştığı yer, zamanlaması ve son sonucuyla |
| Çalıştırmalar | Her çalıştırma, en yenisi önce; sonucu, adımları ve süresiyle |
| Yük testleri | k6 özetleri ve senaryoların yük çalıştırmaları; her biri wizmoni'nin aynı dakikalara dair analiziyle |
| Kaos | Sistemin bir parçasını devreden çıkaran ve temel çizgiye göre değerlendirilen deneyler |

Açık sekme adreste tutulur (`?tab=scenarios`). Yük testleri ve kaos deneyleri önceden **Planlama** altındaydı; tek tek testlerin ve çalıştırmaların adresleri dahil eski adresleri aynı sayfaları burada açar. **Deploy regresyon izleme** kartı **Teslimat → Pipeline'lar**'a götürür; orada her deploy'dan önce ve sonra hata oranı ve gecikme karşılaştırılır (bkz. [Teslimat](34-delivery.md)).

## Senaryolar

Bir senaryo; adımlardan, her yanıta uygulanan denetimlerden ve altında çalıştığı sınırlardan oluşur. Onu bir öneriden ya da boş bir formdan kur, kod yazmadan düzenle, kaydet, sonra hemen ya da bir zamanlamayla çalıştır.

### Kaynak taramasından öneriler

**Bir kaynağı tara** altında bir kaynak seç ve **Tara**'ya bas. wizmoni elindekini okur — kaynağın sağlık denetimini, aynı adresteki uç noktaları ve denetimleri, ölçtüğü gecikmeyi ve hata oranını, API `/openapi.json` ya da `/v3/api-docs` gibi alışılmış bir yolda sunuyorsa bir OpenAPI belgesini — ve şunları önerir:

| Öneri | Ne zaman | Adımlar |
|---|---|---|
| Duman | Kaynağın bir sağlık denetimi ya da bilinen uç noktaları var | Sağlık denetimi ve en fazla beş önemli uç nokta; her biri beklenen durumuyla ve ölçülmüşse bir gecikme sınırıyla |
| API regresyonu | Bunların bazıları GET istekleri | Aynı GET istekleri, bir temel çizgiyle karşılaştırılarak |
| Sözleşme | API bir OpenAPI belgesi sunuyor | Parametrelerinin örneği olan en fazla 20 GET işlemi; her biri belgeye göre denetlenir |
| Yük, ani yük, dayanıklılık ve stres | En az bir adım var | İlk adım; eşikleri ölçülen gecikmeden ve hata oranından gelen bir profil altında |
| Protokol | Kaynak NATS, Redis, PostgreSQL ya da ClickHouse | Bağlanma, bir gidiş-dönüş ve salt okunur denetimler |

**Senaryoyu ekle** bir öneriyi olduğu gibi kaydeder ve açar; **Yeni senaryo** herhangi bir türde boş bir senaryo başlatır. Bir öneri varsayılan koruma sınırlarıyla başlar; riskliyse çalışacağı yer sandbox'tır.

### Türler

| Tür | Neyi denetler | Risk |
|---|---|---|
| Duman | Sağlık denetimi ve önemli uç noktalar beklenen durumla, zamanında yanıt verir | Salt okunur |
| API regresyonu | Yanıtlar hâlâ kayıtlı bir temel çizgiyle örtüşür: durum, seçilen başlıklar, JSON yapısı ve seçilen değerler | Salt okunur |
| Sözleşme | Yanıtlar API'nin sunduğu OpenAPI belgesine uyar | Salt okunur |
| Protokol | NATS, Redis, PostgreSQL ya da ClickHouse yanıt verir: bağlanma, gidiş-dönüş, salt okunur sorgular, sunucu sürümü | Salt okunur |
| Yük | Bir rampadan sonra sabit bir hız: beklenen trafikte gecikme ve hatalar | Yük |
| Ani yük | Normal hızın üstüne ani bir patlama, sonra yeniden normal | Yük |
| Dayanıklılık | Uzun süre tutulan orta bir hız; sızıntıları ve yavaş kaymayı yakalamak için | Yük |
| Stres | Basamak basamak yükselen bir hız; servisin nerede bozulmaya başladığını bulmak için | Yük |
| Kaos | Sistem bir parçanın kaybından sağ çıkar (bkz. [Kaos deneyleri](#kaos-deneyleri)) | Kesintili |

Veriyi değiştiren bir adım — GET, HEAD ya da OPTIONS dışında bir HTTP yöntemi ya da bir protokol **Yaz** adımı — her senaryoyu **Yazar** yapar.

### Adımlar

Bir **HTTP adımının** bir yöntemi, bir adresi, başlıkları, bir gövdesi ve denetimleri vardır. Adres `http://`, `https://` ya da senaryonun **Temel adres**'i olan `{{base}}` ile başlar. Adım çalışırken üç yer tutucu doldurulur:

| Yer tutucu | Neye dönüşür |
|---|---|
| `{{base}}` | Mevcut sistemde temel adres; sandbox'ta servisin sandbox kopyası |
| `{{run}}` | Çalıştırmaya özgü bir değer; çakışmaması gereken test verisi için |
| `{{secret.NAME}}` | Mevcut sistemde senaryonun `NAME` gizli değeri; sandbox'ta `sandbox.env` içindeki `NAME` değeri |

**Kaynağın kimlik bilgilerini gönder** kaynakta ayarlı başlıkları, token'ı ya da istemci sertifikasını ekler; ama yalnızca adım kaynağın kendi adresini çağırdığında: aynı şema, aynı host ve aynı port. Başka bir yere giden adım bunların hiçbirini almaz; böylece bir senaryo bir kaynağın kimlik bilgilerini başka bir host'a taşıyamaz. Bir OpenAPI belgesi de aynı koşullarla okunur.

Bir **protokol adımı** senaryonun kaynağına karşı tek bir denetim çalıştırır. Mevcut sistemde **Yaz** dışındaki her denetim yalnızca okur:

| Denetim | NATS | Redis | PostgreSQL | ClickHouse |
|---|---|---|---|---|
| Bağlan | Bağlanır ve sunucu bilgisini okur | `PING` | `SELECT 1` | `SELECT 1` |
| Gidiş-dönüş | Sunucuya bir ping | `PING` | `SELECT 1` | `SELECT 1` |
| Yayınla ve al | Bir test konusuna yayınlar (varsayılan `_wizmoni.test.{{run}}`) ve geri gelmesini bekler; mesajı bir akış saklayacaksa reddedilir | — | — | — |
| Salt okunur sorgu | — | `GET`, `EXISTS`, `TTL` ya da `DBSIZE` gibi bir okuma komutu | Tek bir `SELECT`, `WITH`, `SHOW` ya da `EXPLAIN` ifadesi, en fazla 100 satır | Tek bir `SELECT`, `WITH`, `SHOW` ya da `EXPLAIN` ifadesi |
| Sunucu sürümü | Sunucu bilgisinden | `INFO server` | `SHOW server_version` | `SELECT version()` |
| Yaz | Test konusuna yayınlar | 60 saniye sonra silinen bir test anahtarı yazar (varsayılan `_wizmoni:test:{{run}}`) | Senin ifadeni çalıştırır | Yalnızca sandbox'ta |

Sandbox'ta aynı denetimler kopyaya karşı çalışır: bir Redis sorgusu herhangi bir komut olabilir; PostgreSQL ve ClickHouse sorguları konteynerin içinde `psql` ve `clickhouse-client` ile çalışır.

### Denetimler

Her adımın yanıtına uygulanan denetimleri vardır; hiç denetimi olmayan bir adım 200 ile 399 arasında bir durum bekler.

| Denetim | Nerede | Örnek |
|---|---|---|
| Durum | HTTP | `200`'e eşit, bir aralık `200-299`, bir liste `200, 204` ya da bir sınıf `2xx` |
| Gecikme | HTTP ve protokol | `800` ms'nin altında |
| Gövde | HTTP ve protokol | `"status":"ok"` içerir ya da bir düzenli ifadeyle eşleşir |
| JSON değeri | HTTP | `$.items[0].state` `open`'a eşit; `$.total` var |
| Başlık | HTTP | `content-type` `json` içerir |
| Sayı | Protokol | bir sorgunun döndürdüğü satır ya da öğe sayısı `0`'ın üstünde |

Bir denetim eşittir, eşit değildir, içerir, içermez, eşleşir, altında ya da üstünde karşılaştırmalarından birini yapar ya da bir değerin var olup olmadığına bakar. Başarısız bir denetim bulduğunu gösterir; yalnızca gövdeler ve sorgu yanıtları hariç: bunlar denetlenir ama asla saklanmaz, yerlerinde *saklanmadı* yazar. **İlk başarısız adımda dur** bir hatadan sonra kalan adımları atlar; aksi halde her adım çalışır. **Adım başına zaman aşımı** (varsayılan 10 saniye) her isteği sınırlar.

### Temel çizgiyle karşılaştırmak

Bir adımdaki **Temel çizgiyle karşılaştır**, denetimlerinden geçen ilk yanıtı kaydeder: durumu, listelediğin başlıkları (varsayılan `content-type`), JSON yapısını — her alanın değerini değil türünü — ve listelediğin yollardaki değerleri. Sonraki çalıştırmalar bu temel çizgiyle karşılaştırılır:

| Fark | Gösterimi | Adımı başarısız yapar mı |
|---|---|---|
| Başka bir durum | Durum | Evet |
| Listelenen bir başlık değişti (`content-type` medya türüne göre) | Başlık | Evet |
| Bir alan kayboldu | Eksik | Evet |
| Bir alanın türü değişti | Tür değişti | Evet; kimlik, zaman ya da token gibi adlandırılmış bir alanda null ile bir değer arasındaki geçiş hariç |
| Yeni bir alan | Eklendi | Hayır |
| Listelenen bir değer değişti | Değer değişti | Evet |

Değişken kısımlar bir çalıştırmayı başarısız yapmaz: yapı değerleri değil türleri karşılaştırır; `date`, `etag`, `set-cookie` ya da `x-request-id` gibi başlıklar hiç karşılaştırılmaz; değerler yalnızca seçtiğin yollarda karşılaştırılır. **Yok sayılacak yollar** daha fazlasını dışarıda bırakır: `*` bir düzeyle (`$.*.updatedAt`), `**` her derinlikle (`$.**.traceId`), `[]` dizinin her öğesiyle (`$.items[].id`) eşleşir.

Sonradan eklediğin bir yol, geçen bir sonraki yanıttan doldurulur. Değişiklik bilerek yapıldıysa bir çalıştırmadaki **Temel çizgi olarak kabul et** onun yanıtlarını temel çizgi yapar; **Temel çizgiyi temizle** bir sonraki çalıştırmanın yenisini kaydetmesini sağlar. Durdurulan bir çalıştırma temel çizgiyi asla değiştirmez.

### OpenAPI belgesine göre denetlemek

**OpenAPI belgesine göre denetle** belgenin adresini ve bir işlemi, yöntemiyle ve belgede yazıldığı biçimdeki yoluyla (`/orders/{id}`) belirtir. Yanıtın durumu o işlem için bildirilmiş olmalıdır — tam olarak, `2XX` gibi bir aralık olarak ya da `default` olarak — ve bir JSON yanıtı bildirilen şemaya uymalıdır: türler, zorunlu alanlar, izin verilen değerler ve sabitler, metin uzunlukları ve kalıpları, sayı sınırları, `additionalProperties: false`, `allOf`, `anyOf` ve `oneOf`; `$ref` izlenerek. OpenAPI 3 ve Swagger 2'nin ikisi de okunur; belge her çalıştırmada bir kez alınır. Sandbox'ta ajan her yanıtın kendisini değil yapısını geri gönderir; bu yüzden orada yalnızca türler ve zorunlu alanlar denetlenir.

### Yük profilleri

Yük, ani yük, dayanıklılık ve stres bir HTTP adımını, **Yük altındaki adım**'ı, bir profilin altına koyar. Önce her adım bir kez çalışır; çalıştırma başarısız bir adımda durmadıysa ardından yük gelir.

| Tür | Profil | Bir öneri şununla başlar |
|---|---|---|
| Yük | Sıfırdan **Saniyedeki istek**'e bir rampa, sonra süre boyunca o hız | Saniyede 10, 10 saniyelik rampa, 60 saniye |
| Ani yük | Normal hız, **Ani yük hızı**'nda bir patlama, sonra yeniden normal hız | Saniyede 10 ve 20 saniyelik 100'lük bir patlama, toplam 2 dakika |
| Dayanıklılık | Bir rampa, sonra uzun süre orta bir hız | 30 saniyelik rampadan sonra 30 dakika boyunca saniyede 10 |
| Stres | Her **Adım süresi**'nde **Adım başına artış** kadar, **En yüksek hız**'a kadar | Her 30 saniyede 20 fazla, 200'e kadar |

**Aynı anda en fazla istek** (varsayılan 20) eşzamanlılığı sınırlar: o kadar istek yanıt beklerken bir sonraki gönderilmez ve günlük bunu sayar. Bir istek hata verdiğinde, zaman aşımına uğradığında ya da adımın beklemediği bir durumla yanıt verdiğinde başarısız sayılır. 95. yüzdelik ve hata oranı belirlediğin eşiklerin altında kalırsa çalıştırma geçer (hatalar için varsayılan %1; boş bırakılan alan sınır koymaz). Bir stres çalıştırması servisin **bozulmaya başladığı yeri** de söyler: hataların ya da 95. yüzdeliğin bir eşiği aştığı ilk beş saniyedeki en yüksek hız.

Mevcut sistemdeki bir yük çalıştırması **Yük testleri** altına da *wizmoni senaryosu* olarak kaydedilir ve wizmoni o dakikalar için kaynağın kendi metriklerini bir k6 özetinde yaptığı gibi analiz eder (bkz. [Analiz ne söyler](#analiz-ne-söyler)); çalıştırmadaki **Yük testi kaydını aç** oraya götürür. Sandbox çalıştırmaları oraya kaydedilmez: bir sandbox'ta gerçek servisin metriklerinden hiçbiri yoktur.

### Gizli değerler

Bir test hesabının token'ı gibi görünmemesi gereken değerler **Gizli değerler** altına girer ve adımlarda `{{secret.NAME}}` olarak kullanılır. Şifrelenirler, bir daha gösterilmezler (alanı boş bırakmak kayıtlı değeri korur) ve asla bir sandbox'a gönderilmezler: orada `{{secret.NAME}}` makinendeki `sandbox.env` dosyasından okunur.

## Bir test nerede çalışır

### Risk düzeyleri

| Risk | Senaryolar | Mevcut sistemde | Sandbox'ta |
|---|---|---|---|
| Salt okunur | Yazan adımı olmayan duman, API regresyonu, sözleşme ve protokol | Hemen çalışır; elle ya da zamanlamayla | Çalışır |
| Yazar | Yazan bir adımı olan her senaryo | Yönetici rolü, adın yazılması, koruma sınırları; asla zamanlamayla değil | Çalışır; varsayılan yer |
| Yük | Yük, ani yük, dayanıklılık ve stres | Yönetici rolü, adın yazılması, kesin tavanlar içinde koruma sınırları; asla zamanlamayla değil | Çalışır; varsayılan yer |
| Kesintili | Kaos deneyleri | Kendi güvenlik modelleri (bkz. [Kaos deneyleri](#kaos-deneyleri)) | — |

Düzenleyicideki **Çalıştırılacak yer** senaryonun olağan yerini belirler; çalıştırma penceresi tek bir çalıştırma için ötekini seçebilir.

### Mevcut sistemde

wizmoni istekleri gönderir ve protokol denetimlerini kendisi, çalıştığı yerden, kaynaklarında ayarlı adreslere karşı çalıştırır. **Çalıştır** salt okunur bir senaryoyu hemen başlatır. Riskli bir senaryo bir pencere açar: ne yaptığını ve hangi koruma sınırlarıyla çalıştığını söyler, yönetici rolü ister ve kaynağın adını (kaynağı yoksa senaryonun adını) yazmanı ister. Koruma sınırları mevcut sistemin kesin tavanlarını aşamaz:

| Koruma sınırı | Varsayılan | Mevcut sistemde kesin tavan |
|---|---|---|
| En yüksek hız | Saniyede 50 istek | 200 |
| En uzun süre | 10 dakika | 15 dakika |
| Bu hata oranının üstünde dur | %5 | %20 |
| Bu 95. yüzdeliğin üstünde dur | 3.000 ms | 30.000 ms |

Yük profili en yüksek hıza ve en uzun süreye kırpılır. Son 10 saniyede en az 20 istek birikince wizmoni her saniye bunların hata oranını ve 95. yüzdeliğini koruma sınırlarıyla karşılaştırır ve ilk aşımda çalıştırmayı durdurur: *Durduruldu: çok fazla hata* ya da *Durduruldu: çok yavaş*. **Durdur** her çalıştırmayı hemen bitirir. wizmoni mevcut sistemdeki bir çalıştırma sırasında yeniden başlarsa çalıştırma *Kesildi* olarak biter; hiçbir şey kendiliğinden yeniden yük göndermeye başlamaz.

### Makinendeki bir sandbox'ta

Sandbox, test edilen servisin ve kullandığı veri depolarının, eşleştirilmiş ajanın tarafından kendi bilgisayarında Docker'da başlatılan bir kopyasıdır (bkz. [Makineni eşleştirmek](11-assistant.md#makineni-eşleştirmek)). Orada bozulan, üretimde değil senin makinende bozulur. Bir çalıştırmayı başlatan kişinin — bir zamanlamada, zamanlamayı açan kişinin — çevrimiçi, eşleştirilmiş bir makinesi olmalıdır.

**Kaynaktan oluştur** sandbox tanımını wizmoni'nin bildiklerinden, hiçbir gizli değer olmadan taslak olarak çıkarır:

- **Test edilen servis** — çalışan revizyonun imajı (Cloud Run ya da Kubernetes), yoksa wizmoni'nin gördüğü konteynerin, o da yoksa kaydedilen son deploy'un imajı; argümanları, konteyner portları ve bellek sınırıyla birlikte; Cloud Run'da `PORT` ayarlanır. Ortam değişkenleri yalnızca adlarıyla gelir: her biri, değerini makinende tuttuğun bir yer tutucudur.
- **Bağımlılıklar** — kaynağın ilişkili olduğu her NATS, Redis, PostgreSQL ya da ClickHouse; resmi imajından (`nats`, `redis`, `postgres`, `clickhouse/clickhouse-server`), wizmoni'nin ölçtüğü sürümde ya da sürüm bilinmiyorsa bir notla `latest` etiketinde. Gerçeğinde JetStream varsa NATS JetStream ile başlar.
- NATS, Redis, PostgreSQL ya da ClickHouse kaynağında kopya o veri deposunun kendisidir.

Tanımın altındaki notlar wizmoni'nin neyi varsaymak zorunda kaldığını söyler. Her alan değiştirilebilir: imaj, konteyner portları, bellek (128 MB ile 16 GB arası), bir servisin hazır olduğunu söyleyen port ve HTTP yolu, argümanlar ve değişkenler. Bir sandbox'ta en fazla 6 servis olur ve servisler birbirine adlarıyla ulaşır; böylece `REDIS_URL` gibi bir değişken `redis://orders-cache:6379` olabilir. Yazdığın bir değer senaryoyla birlikte saklanır; gizli olan her şey için **Değer makinemde**'yi işaretle ve makinenden hiç çıkmayan `~/.wizmoni-agent/sandbox.env` dosyasına bir `NAME=value` satırı ekle. Eksik değerler boş bırakılır ve çalıştırma günlüğü hangileri olduğunu yazar. Tanımın parmak izi (**Tanım**) düzenleyicide ve ajanın terminalinde görünür; böylece makinenin, senin gördüğün tanımı çalıştırdığından emin olabilirsin.

**Makinemi denetle** bir sandbox'ın şu an çalışıp çalışamayacağını ve çalışamıyorsa neyin eksik olduğunu söyler:

| İleti | Ne yapmalı |
|---|---|
| Eşleştirilmiş makine yok | **Ayarlar → Makinelerim**'den bir tane eşleştir |
| Ajan çevrim dışı | Başlat: `node ~/.wizmoni-agent/wizmoni-agent.mjs run --sandbox` |
| Ajan çok eski | Sandbox çalıştırmaları ajanın 1.2.0 ya da sonraki sürümünü ister: `node ~/.wizmoni-agent/wizmoni-agent.mjs update` |
| Sandbox çalıştırmaları kapalı | O makinede izin ver: `node ~/.wizmoni-agent/wizmoni-agent.mjs sandbox on`; çalışan ajan bunu 30 saniye içinde fark eder |
| Docker yanıt vermiyor | Docker'ı başlat ve kullanıcının `docker` çalıştırabildiğinden emin ol |
| Sandbox yok ya da geçerli değil | Düzenleyicide oluştur ya da düzelt |

Ardından bir sandbox çalıştırması şöyle ilerler:

1. wizmoni ajanına tanımı, adımları ve yük profilini gönderir. Ajan bunları yeniden denetler, sınırların dışındaki her şeyi reddeder ve parmak izini ve imajları terminaline yazar.
2. Kendine ait bir ağ (`wizmoni-sbx-…`) kurar ve önce bağımlılıkları, sonra test edilen servisi başlatır; yalnızca tanımın adını verdiği ve makinede henüz olmayan imajları çeker. Her konteyner `wizmoni.sandbox` etiketini, bellek sınırını, 1.024 süreçlik bir sınırı ve yeni ayrıcalık almama kuralını taşır; portlarını yalnızca `127.0.0.1` üzerinde yayınlar.
3. Her servisin hazır olması için en fazla üç dakika bekler, adımları ve yükü `127.0.0.1`'e karşı çalıştırır ve her sonucu olur olmaz wizmoni'ye akıtır.
4. Çalıştırma bittiğinde — tamamlandığında, başarısız olduğunda, wizmoni'den durdurulduğunda ya da süresi aşıldığında — ajan konteynerleri birimleriyle, ağı ve yazdığı dosyaları kaldırır. `sandbox clean` çöken bir çalıştırmadan kalan her şeyi kaldırır; ajan başlarken de aynısını yapar.

Bir makine aynı anda bir sandbox çalıştırır; Claude isteklerinin yanında. Sandbox'ta bir profil saniyede 2.000 isteğe ve bir saate kadar çıkabilir; bir çalıştırma en fazla 105 dakika sürer.

## Bir çalıştırmayı izlemek

Bir çalıştırmanın sayfası çalıştırma sürerken dolar: her adım durumu, süresi, yanıt durumu ve denetimleriyle — denetimleri, temel çizgiden farkları ve sözleşme sorunları için bir adımı aç — günlük, bir sandbox'ın servisleri yayınlanan portlarıyla ve bir yük çalıştırması için istekler, hatalar ve gecikme saniye saniye, koruma sınırları çizilmiş olarak. **Durdur** çalıştırmayı bitirir; **Yeniden çalıştır** senaryoyu yeniden başlatır; **Temel çizgi olarak kabul et** çalıştırmanın yanıtlarını temel çizgi yapar.

| Sonuç | Ne zaman |
|---|---|
| Geçti | Her adım geçti ve bir yük çalıştırmasında eşikler tuttu |
| Başarısız | Bir adım başarısız oldu ya da yük bir eşiği aştı |
| Durduruldu | Elle ya da bir koruma sınırıyla durduruldu |
| Sonuçsuz | Hiçbir şey değerlendirilemedi: sandbox hiç hazır olmadı, ajan bitirmedi, wizmoni yeniden başladı ya da hiçbir istek yanıtlanmadı |

## Zamanlamalar

**Zamanlama** beş alanlı bir cron ifadesi (dakika, saat, ayın günü, ay, haftanın günü) ve bir saat dilimi alır; **Bu zamanlamayla çalıştır** onu açar. Salt okunur senaryolar mevcut sistemde zamanlamayla çalışabilir; her senaryo, zamanlamayı açan kişinin makinesinde bir sandbox'ta zamanlamayla çalışabilir. Mevcut sistemdeki riskli bir senaryo asla zamanlanmaz. Zamanlanmış bir çalıştırma başlatma biçimi olarak *Zamanlanmış* gösterir; o kişinin hiçbir makinesi o anda sandbox çalıştıramıyorsa çalıştırma atlanır ve bir sonraki zamanında başlar.

**Testler** bildirimlerini alan kanallar zamanlamalardan haberdar olur: zamanlanmış bir çalıştırma geçen bir çalıştırmadan sonra (ya da ilk çalıştırmasında) başarısız olursa ilk başarısız adımı adıyla *Zamanlanmış test başarısız* gelir ve zamanlanmış bir çalıştırma yeniden geçene kadar tekrar gelmez; bir çalıştırma başlayamazsa (sandbox için makine yok, temel adres yok) ya da bir şey değerlendiremeden biterse her neden için bir kez *Zamanlanmış test çalışmadı* gelir. Bir önceki hâlâ sürdüğü için atlanan çalıştırma duyurulmaz; o çalıştırmanın kendi sonucu duyurulur. Bkz. [Bildirimler](10-notifications.md).

## Yük testleri

Bir k6 çalıştırması istemcilerinin gördüğünü söyler; wizmoni aynı dakikalarda servisin ne yaptığını ekler ve böylece bir yük testi instance başına ölçülmüş bir kapasiteye dönüşür. Mevcut sistemde çalışan bir senaryonun yük çalıştırması da buraya düşer (bkz. [Yük profilleri](#yük-profilleri)).

### Özeti içe aktarmak

**k6 özetini içe aktar** (geliştirici rolü) k6'nın yazdığı üç biçimin herhangi birinde, en fazla 2 MB'lık bir dosyayı ya da yapıştırılmış JSON'u alır: `k6 run --summary-export=summary.json` dosyası, `handleSummary()` fonksiyonunun aldığı `data` nesnesi ya da yeni k6 sürümlerinin makine tarafından okunabilir özeti. Teste bir ad ver ve **Test edilen kaynak**ı, yükün ulaştığı API'yi ya da worker'ı bağla. wizmoni test penceresini özetten yerleştirir: taşıdığı bitiş zamanı ya da içe aktarma zamanı eksi testin süresi. Testten sonra içe aktarıyorsan başlangıcı ve bitişi kendin gir. Instance sayısını yalnızca wizmoni onu ölçmüyorsa (platformu olmayan bir API ya da worker) gir.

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

Bir kaos deneyi bir hipotez söyler — *bir worker giderse birikim 10.000'in altında kalır ve 5 dakikada erir* — bir hata uygular, metrikleri izler ve bir karar verir. Önce staging'de çalıştır. **Planlama → Bağımlılıklar**'daki **Deney planla** bu sekmeyi kaynak hedef seçili olarak açar.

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
| Hata | **Ölçeği küçült**: instance sayısı sabit olan bir API ya da worker şimdikinden az, N instance ile çalışır — elle ölçeklenen Cloud Run, otomatik ölçeklemesi olmayan ECS, App Service, Kubernetes ya da Docker Compose üzerinde; ya da **Elle hata**: kendin uyguladığın adımlar ve nasıl geri alınacağı |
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

Toparlanmadaki bir çalıştırma her şey toparlanır toparlanmaz ya da pencerenin sonunda değerlendirilir; **Şimdi bitir ve değerlendir** onu eldekiyle değerlendirir. Bir çalıştırma etkinken Testler'in diğer sekmeleri ve her Planlama sekmesi **Şimdi durdur** düğmeli bir şerit gösterir.

## Ne saklanır

- **Senaryolar** — adımlar, denetimler, sınırlar, sandbox tanımı ve zamanlama; `AUTH_SECRET` ile şifrelenmiş gizli değerler; durumları, listelenen başlıkları, JSON yapılarını ve listelenen değerleri tutan, asla bir yanıtın tamamını tutmayan temel çizgi.
- **Çalıştırmalar** — plan; her adımın durumu, süresi, yanıt durumu, denetimleri, farkları ve sözleşme sorunları; günlüğün son 400 satırı; en fazla iki saat boyunca saniyede bir yük noktası ve özet. Gövdeler ve sorgu yanıtları denetlenir ve asla saklanmaz. Tamamlanan çalıştırmalar 90 gün sonra silinir; yük testi kayıtları sen silene kadar kalır.
- **Makinende** — `sandbox.env` orada kalır; bir sandbox'ın konteynerleri, ağı ve dosyaları her çalıştırmadan sonra kaldırılır. Geriye yalnızca sonuçlar gelir.

## Roller ve denetim

| Aksiyon | Rol |
|---|---|
| Her sekmeyi, senaryoyu ve çalıştırmayı okumak | İzleyici |
| Bir kaynağı taramak; senaryo oluşturmak, değiştirmek, zamanlamak ve silmek; salt okunur bir senaryoyu ya da herhangi bir senaryoyu sandbox'ta çalıştırmak; bir çalıştırmayı durdurmak; bir temel çizgiyi kabul etmek ya da temizlemek; bir yük testini içe aktarmak ya da yeniden analiz etmek; bir kaos çalıştırmasını durdurmak ya da hemen değerlendirmek | Geliştirici |
| Mevcut sistemde yazan ya da yük bindiren bir senaryoyu çalıştırmak; bir yük testini uygulamak ya da silmek; kaosu açıp kapatmak; deney yazmak, silmek ve başlatmak; elle geri döndürmeyi onaylamak | Yönetici |

Denetim kaydı oluşturulan, değiştirilen, silinen ve zamanlanan senaryoları, elle başlatılan her çalıştırmayı çalıştığı yerle birlikte, elle durdurulan çalıştırmaları, kabul edilen ve temizlenen temel çizgileri; ayrıca içe aktarılan (gönderen token'la birlikte), uygulanan ve silinen yük testlerini, kaosun açılıp kapanmasını, oluşturulan, güncellenen ve silinen deneyleri ve her kaos çalıştırmasının başlangıcını, başlayamamasını, bitişini, geri alınmasını, elle geri döndürülmesini ve kararını yazar.

## Örnek

`orders-api`, `https://orders.example.com` arkasında Cloud Run'da çalışıyor; `/healthz` üzerinde bir sağlık denetimi, `/openapi.json` adresinde bir OpenAPI belgesi ve `orders-cache` Redis'ine bir ilişkisi var. Taramak bir duman senaryosu (sağlık denetimi ve `GET /orders?limit=1`), aynı iki isteğin API regresyonunu, 12 GET işlemli bir sözleşme senaryosunu ve dört yük profilini önerir. Regresyon senaryosu mevcut sistemde saatte bir çalışır ve temel çizgisini ilk çalıştırmada kaydeder. Bir hafta sonra bir deploy sipariş listesindeki `total` alanının adını `amount` yapar: bir sonraki çalıştırma *Eksik* `$.items[].total` ve *Eklendi* `$.items[].amount` ile başarısız olur ve sözleşme senaryosu `$.items[0].total` alanının zorunlu olduğu hâlde eksik olduğunu bildirir. Değişiklik bilerek yapıldığı için geliştirici belgeyi günceller ve yeni yanıtları temel çizgi olarak kabul eder.

Bir satış kampanyasından önce stres önerisi bir geliştiricinin dizüstü bilgisayarında bir sandbox'ta çalışır. Ajan `redis:7.2`'yi ve çalışan revizyonun imajını kendilerine ait bir ağda başlatır, `/healthz`'yi bekler, her 30 saniyede saniyede 20 istek ekler ve hataların saniyede 140 istekte %1'i aştığını bildirir, sonra iki konteyneri de kaldırır. Aynı profil mevcut sistemde çalışsaydı yönetici rolü ve servisin adının yazılmasını isterdi; saniyede 200 istekte, 15 dakikanın sonunda ya da koruma sınırlarının ilk aşımında dururdu.

Arkasındaki worker'ların yük testleri ve kaos deneyleri gerisini anlatır. CI'dan iki worker instance'ına karşı çalıştırılan bir k6 testi saniyede 230 mesajda doyar (birikim büyüdü): instance başına ölçülen 115, worker'a uygulanır. Bir kaos çalıştırması `worker.backlog ≤ 50000` koruma sınırıyla worker'ları 5 dakikalığına 3'ten 1'e indirir: birikim 8.000'de zirve yapar ve geri almadan 4 dakika sonra erir; hipotez geçer ve **Planlama → Bağımlılıklar** worker'ları kanıtlanmış gösterir.

<!-- foot -->
← Önceki: [CI/CD sağlayıcıları: GitLab CI, Cloud Build ve Argo CD](36-ci-cd-providers.md) · [Dokümantasyon](README.md) · Sonraki: [Botlar](38-bots.md) →
<!-- /foot -->

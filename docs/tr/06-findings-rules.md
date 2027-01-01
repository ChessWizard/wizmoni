<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/06-findings-rules.md)
<!-- /nav -->

# Bulgular ve kurallar

Kurallar her toplamadan sonra çalışır. Buldukları, kanıtı ve düzeltmesiyle bir bulguya dönüşür.

## Bir bulgunun yaşamı

1. Bir kural bir konu için bir eşleşme bildirir — sunucu, bir stream, bir consumer, bir ilişki.
2. Eşleşme doğrulanana kadar bir **aday**dır (bkz. [Doğrulama](#doğrulama)). Aday saklanmaz, duyurulmaz ve olay açamaz; bir kez görülüp geri gelmeyen bir eşleşme iz bırakmaz.
3. Doğrulanınca eşleşmenin parmak izi (kaynak, kural, konu) bir bulgu açar ya da açık olanı günceller: önem derecesini, parametrelerini, kanıtını, tekrar sayısını ve son görülme zamanını. Daha yüksek bir önem derecesi, kendisi de doğrulanınca onu **ağırlaştırır**.
4. Art arda üç temiz toplama ve kuralın doğrulama süresi boyunca eşleşme olmaması onu **çözer**. Çözülmüş bir bulgu geri gelirse aynı bulgu yeniden açılır ve dönüş sayılır (**N kez geri geldi**); kendiliğinden düzeldikten sonraki 30 dakika içinde geri gelmesi, öncekinden kötü değilse sessizdir, diğer her dönüş yeniden duyurulur.
5. Geliştirici rolündeki herkes bir bulguyu **onaylayabilir**, **çözebilir**, **arşivleyebilir** ya da **yeniden açabilir** (bkz. [Çözmek, arşivlemek, yeniden açmak](#çözmek-arşivlemek-yeniden-açmak)). Hiçbir şey silinmez.

Açılma ve ağırlaşma, her önem düzeyi için bir kez gelen kutusuna ve eşleşen kanallara bildirilir; duyurulmuş bir bulgu çözüldüğünde yeniden bildirilir; bilgi seviyesindeki bulgular sessiz kalır. Projenin olay eşiğindeki ya da üstündeki bir bulgu, katıldığı [olay](26-incidents.md) üzerinden duyurulur; bulgunun sayfası o olayı, bekletiliyorsa neden sessiz olduğunu (susturuldu, bakım penceresi ya da deploy toleransı), ona uyan runbook'ları ve **Sustur** düğmesini gösterir. Her bulgu kategorisini, ilk ve son görülmesini, tekrar sayısını, kanıtı ve numaralı düzeltmeleri gösterir ve analiz için Claude'a gönderilebilir; analiz o kaynaktaki o kuralın kayıtlı çözümü olarak saklanır. Etkin bulgular önem derecesine, sonra açıldıkları zamana göre; çözülenler çözüldükleri zamana göre otuzar otuzar listelenir. Bir bulgu açık ve değişmeden kaldıkça sayıları ve son görülmesi en fazla 30 saniyede bir yazılır; önem derecesindeki bir değişiklik hemen yazılır.

Bir bulguda **Claude'a sor** (geliştirici ve üstü) Claude'a o bulguyu, gösterildiği yerde; kanıtı, kaynağı ve projenin güncel durumuyla sorar. Yanıt bulgunun düğmelerinin altında açılır ve Claude yazdıkça dolar; bulguyu seçilen dilde yanıtlayan kayıtlı bir çözüm varsa Claude çağrısı yapmadan hemen yanıtlar, başka birinin zaten başlattığı bir soru ise ikinci kez sorulmaz, ona katılınır. Yanıt bulguyla birlikte bir konuşma olarak kalır: **Ek soru sor** onu sürdürür, **Yeniden sor** son verilerle yeni bir analiz başlatır, **Analizler'de aç** aynı konuşmayı **İçgörüler → Analizler**'de gösterir (bkz. [Bir bulgu hakkında Claude'a sormak](11-assistant.md#bir-bulgu-hakkında-claudea-sormak)).

**İncele** altında her bulgu kendisini açıklayanı açar:

- **O anın logları** — kaynağın loglarını bulgunun ilk görülmesinden 10 dakika öncesinden son görülmesinden (ya da çözülmesinden) 5 dakika sonrasına kadar açar: uyarı ya da kritik bir bulgu için uyarılar ve hatalar, bilgi seviyesindeki için her şey. Bir üyeyle ilgili cluster bulgusu o üyenin loglarını açar.
- **Explorer'da aç** — bulgunun konusunu gösteren [Explorer](22-explorer.md) sorusunu parametreleri doldurulmuş olarak açar: stream ya da consumer, başarısız ya da uzun ClickHouse sorguları, part'lar ya da replikalar, pod'lar, revizyonlar. Yalnızca kaynak o soruyu yanıtlayabiliyorsa sunulur.
- Orada düzeltilen bulgular için **Sertifikalar**, **Revizyonlar**, **Yedekler** ya da **cluster** sayfası.

Liste, etkin bulguların önem derecesine ve kategoriye göre sayılarıyla açılır.

### Doğrulama

Her kuralın okuma (**Okuma**) ve dakika (**Dakika**) cinsinden bir doğrulama süresi vardır; Kurallar sekmesinde **Açmadan önce doğrula** altında görünür ve değiştirilebilir. Süregelen bir durum o kadar okuma boyunca üst üste ve o kadar süre görülmelidir; tekrarlayan bir durum (yeniden başlamalar, reddedilen insert'ler, bellek yetersizliği hataları) o dakikalar içinde o kadar kez görülmelidir. Varsayılanlar kuralın ailesine göre belirlenir:

| Aile | Kurallar | Varsayılan |
|---|---|---|
| Süregelen durum | çökme, hazır olmama, lidersizlik, salt okunur replika, bozuk replikasyon | 1 dakika boyunca 3 okuma |
| İzleme boşluğu | "wizmoni … okuyamıyor", platform okumaları, okunamayan üyeler ve uç noktalar | 5 dakika boyunca 3 okuma |
| Tekrarlayan olaylar | yeniden başlamalar, bellek yetersizliği, reddedilen komutlar ya da insert'ler | 30 dakika içinde 2 kez |
| Aralıklı gecikme | yavaş sağlık kontrolü, yavaş uç nokta | 10 dakika içinde 3 kez |
| Diğerleri | zaten bir pencereye ya da eğilime bakan eşikler | ilk okuma |

İlişkili kurallar tek bir adayı paylaşır; önce zaman aşımına uğrayıp sonra bağlantıyı reddeden bir sunucu yine üç kötü okumadan sonra doğrulanır. Tek bir yavaş örnek, süre içinde ısınan bir deploy ya da süre bitmeden toparlanan bir yeniden başlama bulgu açmaz. İkinci bir sinyalin olduğu yerde kural onu da ister:

- **API çöktü**, sağlık kontrolünün art arda kontrollerinde API tarafında (bağlantı reddi, yanıt yok, sunucu hatası) başarısız olmasını *ve* aynı okumalarda hiç başarılı trafik olmamasını ister. API arada yanıt vermeye devam ederken zaman aşımına uğrayan bir sağlık kontrolü **Sağlık kontrolü yavaş** (bir gecikme uyarısı); wizmoni tarafındaki bir hata ya da API hizmet verirken başarısız olan bir sağlık kontrolü **Sağlık kontrolü başarısız** (bir izleme bulgusu) olur.
- **Sunucu çöktü** (`nats.down`, `redis.down`, `clickhouse.down`, `postgres.down`), sunucu tarafında bir hata ister: bağlantı reddi, yanıt yok, sunucu hatası ya da başarısız bir `/healthz`. wizmoni tarafındaki bir hata — ad çözümlenmiyor, ağ ya da TLS hata veriyor, giriş reddediliyor — bunun yerine wizmoni'nin aldığı hatayla **wizmoni … okuyamıyor** bulgusunu açar.
- **Cluster üyesi çöktü**, üyenin süresi boyunca okunamamasını *ve* diğer üyelerin onu artık peer olarak görmemesini ya da üyenin kendisinin bağlantıları reddetmesini ister. Aksi halde **wizmoni bir cluster üyesini okuyamıyor** olur. **Çoğunluk kaybı** yalnızca çöktüğü doğrulanan üyeleri sayar.
- En az üç kaynak aynı anda ağ hatasıyla başarısız olduğunda ve bunlar wizmoni'nin son iki dakikada okuduklarının en az yarısı olduğunda sorun büyük olasılıkla wizmoni'nin kendi ağı ya da DNS'idir: bu hataların her biri, kaç kaynağın başarısız olduğunu söyleyen bilgi seviyesinde bir "okuyamıyor" bulgusuna dönüşür ve hiçbiri kesinti gibi okunmaz.

- Müşteri sunucusundaki bir kaynak ([uzaktan erişim](44-remote-access.md)), sunucu bağlı değilken ya da müşteri okunmasına izin vermiyorken çökmüş değil, bilinmiyor sayılır. Bu bulguların hiçbirini açmaz; projeye 15 dakika sonra tek bir bildirim gelir.

İzleme bulguları (**İzleme** kategorisi) wizmoni'nin bir şeyi gözden kaçırdığını söyler, bozulduğunu değil. Uyarı seviyesindeyken diğer bulgular gibi duyurulurlar ama asla olay açmazlar.

### Çözmek, arşivlemek, yeniden açmak

- **Çöz**, bir bulguyu isteğe bağlı bir notla hemen kapatır. Kendiliğinden düzelen bir bulguyla aynı çözüldü bildirimini gönderir, kimin çözdüğünü söyler ve onu **Çözülenler**'e taşır. Durum geri gelirse bulgu yeniden açılır, dönüş sayılır ve yeniden duyurulur.
- **Arşivle**, durum sürerken bir bulguyu açık listeden gizler: ya şu ankinden **kötüleşene kadar** ya da **1 saat**, **24 saat** veya **7 gün**. Arşivdeki bulgu tekrarlarını sessizce saymaya devam eder. Her ağırlaşma gibi doğrulanan daha kötü bir önem derecesi onu geri getirir ve duyurur; süre dolunca son 10 dakikada görüldüyse geri gelir, görülmediyse sessizce çözülür.
- **Yeniden aç**, çözülmüş ya da arşivlenmiş bir bulguyu açık listeye geri koyar; **Arşivden çıkar** arşivdeki bir bulgu için aynısını yapar.

Listede **Açık**, **Çözülenler** ve **Arşiv** sekmeleri vardır. Bulguları birlikte onaylamak, çözmek, arşivlemek ya da yeniden açmak için işaretle ya da **Bu sayfadakilerin tümünü seç**.

**Tahminler.** `*.forecast` kuralları bir ölçümün yakın geçmişine düz bir çizgi oturtur ve mevcut hızla sınırına ne zaman ulaşacağını söyler. Okumalar en az 30 dakikayı kapsamadıkça, çizgi okumaları iyi açıklamadıkça (0,6 ya da daha iyi uyum) ve sınır uyarı ufkunun içinde olmadıkça sessiz kalırlar; böylece tek bir ani artış bulgu açmaz. Bulgu hızı, kalan saati ve okunduğu pencereyi söyler.

**Cluster'lar.** Stream ve consumer kuralları bir [cluster](21-clusters.md)'da, her liderden okuduğu veri üzerinde bir kez çalışır; üyeleri sunucunun kendisiyle ilgili kuralları tutar (düşme, CPU, depolama, yeniden başlama, sürüm, TLS). Cluster geneli kurallar — düşen üyeler, quorum, liderler, replikalar, sürümler, yük — cluster'da çalışır.

## Kurallar

| Kural | Kontrol eder | Varsayılanlar |
|---|---|---|
| `nats.down` | Sunucunun bağlantıyı reddetmesi, yanıt vermemesi ya da `/healthz`'in başarısız olması, doğrulanmış | 3 okuma, 1 dk |
| `nats.unreadable` | wizmoni'nin sunucuyu kendi tarafındaki bir nedenle (ad, ağ, TLS, kimlik bilgileri) okuyamaması | izleme; 3 okuma, 5 dk |
| `nats.jetstream.off` | JetStream'in açık olmaması | — |
| `nats.storage.usage` | Kullanılan JetStream depolamasının `max_storage`'a oranı | uyarı %70, kritik %85 |
| `nats.storage.projection` | Öngörülen stream boyutlarının `max_storage`'a oranı | uyarı 0,8, kritik 1,0 |
| `nats.storage.forecast` | Son toplamaların hızıyla JetStream depolamasının `max_storage`'a ne zaman ulaşacağı | uyarı 24 sa önce, kritik 6 sa; en az 30 dk'ya yayılan 120 toplama, uyum 0,6 |
| `nats.store.volatile` | `/tmp` altındaki `store_dir` | — |
| `nats.slow_consumers` | Yavaş consumer sayacındaki artış | 30 toplama boyunca |
| `nats.version.min` | En düşük sürümün altındaki sunucu sürümü | 2.11.0 |
| `nats.monitor.public` | Herkese açık adresteki izleme uç noktası | — |
| `nats.client.plaintext` | TLS'siz herkese açık sunucu | — |
| `stream.no_byte_limit` | `max_bytes` ya da `max_msgs` olmayan stream | öngörüsü depolamanın %25'i olunca uyarı |
| `stream.dlq.activity` | Dead-letter stream'indeki mesajlar | — |
| `consumer.saturated` | `max_ack_pending`'e yakın ack bekleyenler | 2 toplama boyunca %90 |
| `consumer.backlog.growing` | Son toplamalarda büyüyen backlog | 6'nın 4'ünde, en az 100; 10.000'de kritik |
| `consumer.unbound` | Backlog'u olup abonesi olmayan push consumer | — |
| `consumer.redelivery` | İş kaybettiren yeniden teslim: yeniden denemeler teslimlerin gerçek bir payı, birçok mesaj uzun süredir yeniden denenmeyi bekliyor ya da hiçbir şey onları sınırlamıyor (kritik) | en az 30 teslimli 12 toplamada 1,5×; 12 toplama boyunca 10 mesaj |
| `consumer.retrying` | Consumer yetişirken max_deliver içinde yeniden denemeler; bilgi düzeyi, kanallara gönderilmez | — |
| `consumer.stalled` | Teslim edilmemiş mesajlar bekliyor (ya da max_ack_pending'in tüm yerleri dolu) ve sunucu pencere boyunca yeniden deneme dahil hiçbir şey teslim etmedi; bunu son teslim zamanı da doğruluyor. Worker'ların her şeyi mi tuttuğunu, kimsenin mi çekmediğini, yoksa hiçbir şeyin mi teslim edilmediğini söyler | 5 dk sonra uyarı, 15 dk sonra kritik |
| `nats.cpu.high` | Kullanılabilir çekirdek başına sunucu CPU'sunun penceredeki her toplamada yüksek olması | uyarı %75, kritik %90, 6 toplama |
| `nats.jetstream.api_errors` | JetStream'in API isteklerine süregelen şekilde hatayla yanıt vermesi | 6 toplamada dakikada 1 |
| `nats.restarted` | Sunucunun son toplamadan beri yeniden başlaması | — |
| `nats.cluster.ungrouped` | Cluster route'ları bildiren ama burada bir cluster'ın üyesi olmayan sunucu | — |
| `stream.near_limit` | Stream'in bayt ya da mesaj sayısının kendi `max_bytes` / `max_msgs` değerine oranı; discard `new` ise kritik | uyarı %80, kritik %95 |
| `stream.no_consumers` | Hiçbir consumer'ın okumadığı bir stream'e mesaj gelmesi | 6 toplama |
| `stream.memory_storage` | Yalnızca bellekte tutulan stream | — |
| `consumer.max_deliver.unlimited` | Sınırsız `max_deliver` kullanan explicit-ack consumer'lar; sunucu başına tek bulgu | — |
| `consumer.expiry_risk` | Boşalma süresinin stream'in `max_age` değerine oranı: en eski mesajlar okunmadan silinir | yarısında uyarı, aşınca kritik |
| `consumer.drain.slow` | Boşalan ama yavaş boşalan bir backlog | uyarı 15 dk, kritik 60 dk, en az 100 |
| `worker.capacity.short` | Mevcut ya da en çok sayının üzerindeki gereken instance | — |
| `worker.no_instances` | Backlog varken sıfır instance | — |
| `worker.cpu_throttled` | Arka plan consumer'ında Cloud Run CPU kısıtlaması | — |
| `worker.output.silent` | Girdi olup üretilen stream'e çıktı olmaması; dead-letter stream'leri hariç | 6 toplama, en az 20 mesaj girdi |
| `worker.platform.unreachable` | wizmoni'nin worker'ın platformunu okuyamaması; worker'ın kendisi hakkında bir şey söylemez | izleme; 3 okuma, 5 dk |
| `worker.memory.high` | Belleğin penceredeki her toplamada sınırına yakın olması | uyarı %85, kritik %95, 3 toplama |
| `worker.cpu.high` | CPU'nun penceredeki her toplamada sınırına yakın olması | uyarı %85, kritik %95, 6 toplama |
| `worker.restarts` | Instance'ların yeniden başlaması | 30 toplamada 1, 5'te kritik |
| `worker.at_max` | İş beklerken platformun en çok instance sınırında olmak | — |
| `worker.not_ready` | Platformun revision'ı ya da replica'ları hazır değil bildirmesi | 2 toplama |
| `worker.job_failed` | Bir job'un son biten çalıştırmasının başarısız olması; sonraki başarılı olunca kapanır | — |
| `worker.relation.missing` | NATS'ta artık olmayan bir consumer ya da stream'e ilişki | — |
| `worker.overprovisioned` | Ölçülen trafiğin gerektirdiğinden çok daha fazla instance (bilgi amaçlı) | 30 toplamadaki tepenin 3 katı |
| `api.down` | API'nin sağlık kontrolünün, başarılı trafik yokken art arda API tarafında başarısız olması | 2 kontrol, doğrulanmış |
| `api.health.slow` | Sağlık kontrolünün zaman aşımına yakın yanıt vermesi ya da API arada yanıt verirken ara ara zaman aşımına uğraması | zaman aşımının %80'i; 10 dk içinde 3 kez |
| `api.health.failing` | Sağlık kontrolünün API trafiğe hizmet verirken, wizmoni tarafında ya da beklenmeyen bir yanıtla başarısız olması | izleme |
| `api.errors.high` | Penceredeki 5xx payının API'nin hata hedefine oranı | 10 toplama, en az 20 istek ve 5 başarısız istek; en az 100 istekte hedefin 5 katında kritik; açıldıktan sonra hedefin 0,8 katının altına inene kadar sürer |
| `api.client_errors.high` | 4xx yanıtlarının payının yüksek olması; durum sayfasında hiç görünmez | %25, 10 toplama, en az 100 istek; açıldıktan sonra %20'nin altına inene kadar sürer |
| `api.latency.high` | 95. yüzdeliğin pencere boyunca API'nin gecikme hedefinin üstünde olması | 10 toplama, en az 100 istek; en az 200 istekte hedefin 2 katında kritik; açıldıktan sonra hedefin 0,8 katının altına inene kadar sürer |
| `api.mean_latency.high` | Azure Container Apps ve App Service gibi yalnızca ortalama gecikmeyi ölçen platformlar için aynısı | 10 toplama, en az 100 istek; en az 200 istekte hedefin 2 katında kritik |
| `api.traffic.stopped` | Trafikli bir dönemden sonra hiç istek gelmemesi | saniyede en az 0,05 istekli 40 toplamanın ardından 20 sessiz toplama |
| `api.concurrency.high` | Instance başına aynı anda işlenen isteğin eşzamanlılık sınırına yakın olması; instance üst sınırında kritik | %80, 6 toplama |
| `api.cpu_throttled` | NATS ile de çalışan bir API'ye Cloud Run'da CPU'nun yalnızca istek sırasında verilmesi | — |
| `api.platform.unreachable` | wizmoni'nin API'nin platformunu okuyamaması; API'nin hizmet verip vermediği hakkında bir şey söylemez | izleme; 3 okuma, 5 dk |
| `api.not_ready` | Platformun revision'ı ya da replica'ları hazır değil bildirmesi | 2 toplama |
| `api.memory.high` | Belleğin penceredeki her toplamada sınırına yakın olması | uyarı %85, kritik %95, 3 toplama |
| `api.cpu.high` | CPU'nun penceredeki her toplamada sınırına yakın olması | uyarı %85, kritik %95, 6 toplama |
| `api.restarts` | Instance'ların yeniden başlaması | 30 toplamada 1, 5'te kritik |
| `api.relation.missing` | NATS'ta artık olmayan bir consumer ya da stream'e ilişki | — |
| `api.cert_expiring` | Sağlık kontrolü adresinin TLS sertifikasının süresinin dolmak üzere olması | uyarı 21 gün, kritik 5 |
| `endpoint.down` | Endpoint'in reddetmesi, sunucu hatası vermesi, beklenmedik yanıt vermesi ya da TLS'de başarısız olması; zaman aşımları yalnızca penceredeki hiçbir kontrol başarılı olmadıysa | 2 kontrol, doğrulanmış |
| `endpoint.slow` | Endpoint'in yavaş eşiğinden uzun süren ya da penceredeki diğerleri başarılıyken zaman aşımına uğrayan kontroller | 10 dk içinde 3 kez |
| `endpoint.unreadable` | Kontrolün adrese ulaşmadan (ad, ağ) başarısız olması | izleme |
| `endpoint.cert_expiring` | Süresi dolmak üzere olan TLS sertifikası | uyarı 21 gün, kritik 5 |
| `redis.down` | Redis'in bağlantıyı reddetmesi, yanıt vermemesi ya da hazır olmaması, doğrulanmış | 3 okuma, 1 dk |
| `redis.unreadable` | wizmoni'nin Redis'i, reddedilen giriş dahil, kendi tarafındaki bir nedenle okuyamaması | izleme |
| `redis.direct.unreachable` | Doğrudan bağlantı başarısız olduğu için yönetilen bir Redis'in yalnızca sağlayıcıdan okunması | bilgi |
| `redis.memory.high` | Penceredeki her toplamada belleğin `maxmemory`'ye yakın olması; politika tasarım gereği tahliye ediyorsa (`allkeys-*`) atlanır | uyarı %80, kritik %95, 3 toplama |
| `redis.memory.forecast` | Mevcut hızla kullanılan belleğin `maxmemory`'ye ne zaman ulaşacağı; yalnızca politika her anahtarı silmiyorsa | uyarı 24 sa önce, kritik 6 sa, yukarıdaki gibi |
| `redis.maxmemory.unset` | `maxmemory` yok: Redis makine dolana kadar büyür | — |
| `redis.system_memory.high` | Yönetilen bir düğümün belleğinin makinesine oranı; sağlayıcı yük devri için bunu izler | uyarı %80, kritik %90 |
| `redis.evictions` | Bellek baskısıyla anahtarların tahliye edilmesi | süreklilik |
| `redis.oom` | OOM ile reddedilen komutlar | herhangi biri |
| `redis.hit_ratio.low` | Yeterli trafikte önbellek isabet oranının eşiğin altında olması | %80 |
| `redis.fragmentation` | Parçalanmanın ya da swap'ın bellek israf etmesi | oran 1,5 / swap |
| `redis.clients.high` | İstemcilerin `maxclients`'e yaklaşması | %80 |
| `redis.rejected_connections` | İstemci sınırında reddedilen bağlantılar | herhangi biri |
| `redis.replication.link_down` | Bir kopyanın birincile bağlantısının kopması | — |
| `redis.replication.lag` | Bir kopyanın geride kalması | süreklilik |
| `redis.persistence.failed` | Son RDB ya da AOF yazımının başarısız olması | — |
| `redis.latency.high` | wizmoni'den gidiş-dönüşün hedeften yavaş olması; müşteri sunucusundaki bir Redis için değerlendirilmez, çünkü ajandan geçen yol da süreye dahildir | uyarı 20 ms, kritik 100 ms |
| `redis.commands.slow` | p99'u 10 ms'yi aşan ve çağrıların gerçek bir payını alan bir komut | p99 10 ms, çağrıların %5'i |
| `redis.cpu.high` | Ana iş parçacığının çoğu zaman meşgul olması | süreklilik |
| `redis.restarted` | Sunucunun yeniden başlaması | — |
| `redis.policy.no_ttl` | Anahtarların TTL'i yokken `volatile-*` politikası: hiçbir şey tahliye edilemez | — |
| `redis.errors` | Hata yanıtlarının artması | süreklilik |
| `redis.slowlog.growing` | Yavaş günlüğün büyümesi | bilgi |
| `redis.version.min` | 7.0'dan eski bir sürüm | bilgi |
| `redis.instance.state` | Yönetilen bir örneğin READY olmaması (güncelleme, bakım, onarım) | — |
| `redis.maintenance.upcoming` | Planlı bakımın yaklaşması | bildirim 7 gün, uyarı 1 gün |
| `redis.ha.none` | Devralacak replikası olmayan yönetilen örnek: Memorystore ya da Azure'un Basic katmanı, tek düğümlü bir ElastiCache grubu | bilgi |
| `redis.auth.off` | AUTH istenmemesi | — |
| `redis.transit.plaintext` | Trafiğin aktarımda şifrelenmemesi | — |
| `clickhouse.down` | HTTP arayüzünün bağlantıyı reddetmesi, yanıt vermemesi ya da sunucu hatası vermesi, doğrulanmış | 3 okuma, 1 dk |
| `clickhouse.unreadable` | wizmoni'nin ClickHouse'u, reddedilen giriş dahil, kendi tarafındaki bir nedenle okuyamaması | izleme |
| `clickhouse.restarted` | Çalışma süresinin iki okuma arasında azalması | — |
| `clickhouse.disk.usage` | Bir diskin kullanılan alanı | uyarı %80, kritik %90 |
| `clickhouse.disk.forecast` | Mevcut hızla bir diskin boş alanının ne zaman biteceği | uyarı 24 sa önce, kritik 6 sa, yukarıdaki gibi |
| `clickhouse.memory.high` | İzlenen belleğin `max_server_memory_usage`'a oranı | uyarı %80, kritik %90, 3 toplama |
| `clickhouse.parts.too_many` | Bir partition'daki en fazla part sayısının `parts_to_delay_insert`'e oranı | %50, 3 toplama |
| `clickhouse.inserts.delayed` | Sunucunun insert'leri yavaşlatması | — |
| `clickhouse.inserts.rejected` | `parts_to_throw_insert` aşılınca insert'lerin reddedilmesi | — |
| `clickhouse.replica.readonly` | Replike tabloların salt okunur hâle gelmesi | — |
| `clickhouse.replica.delay` | En büyük replika gecikmesi | uyarı 5 dk, kritik 30 dk, 3 toplama |
| `clickhouse.replication.queue` | Uzun kalan bir replikasyon kuyruğu | 100 kayıt, 20 toplama |
| `clickhouse.keeper.session` | Keeper ya da ZooKeeper oturumunun kaybı | — |
| `clickhouse.mutations.stuck` | Başarısız olan ya da uzun süredir çalışan bir mutation | 1 saat |
| `clickhouse.queries.failing` | wizmoni'nin kendi sorguları hariç başarısız sorgu payı | %5, dakikada en az 10, 3 toplama |
| `clickhouse.queries.long` | Uzun süredir çalışan bir sorgu | 10 dk, 2 toplama |
| `clickhouse.connections.high` | Bağlantıların `max_connections`'a oranı | %80, 3 toplama |
| `clickhouse.merges.saturated` | Arka plan merge havuzunun sürekli dolu olması | %90, 20 toplama |
| `clickhouse.distributed.pending` | Distributed tabloların henüz göndermediği dosyalar; bozuk dosya varsa kritik | 1.000 dosya, 10 toplama |
| `postgres.down` | Sunucunun bağlantıyı reddetmesi, yanıt vermemesi, açılıyor olması ya da bağlantılarının dolması, doğrulanmış | 3 okuma, 1 dk |
| `postgres.unreadable` | wizmoni'nin PostgreSQL'i, reddedilen giriş dahil, kendi tarafındaki bir nedenle okuyamaması | izleme |
| `postgres.restarted` | İki okuma arasında uptime'ın düşmesi | — |
| `postgres.connections.high` | Kullanılabilir bağlantılara göre oturumlar | uyarı %80, kritik %95, 3 toplama |
| `postgres.queries.long` | En uzun süren sorgu | 5 dk, 2 toplama |
| `postgres.transactions.idle` | Transaction içinde en uzun boşta bekleyen oturum | uyarı 5 dk, kritik 1 sa |
| `postgres.locks.waiting` | Kilit bekleyen oturumlar | 3 oturum, 3 toplama |
| `postgres.deadlocks` | Son toplamadan beri deadlock'lar | herhangi biri |
| `postgres.cache.low` | Bloklar diskten okunurken önbellek isabeti | uyarı %95 altı, kritik %90 altı, 6 toplama |
| `postgres.wraparound` | Sınıra göre transaction ID yaşı | uyarı %25, kritik %50 |
| `postgres.replication.lag` | Saniye ya da bayt cinsinden standby gecikmesi | uyarı 60 sn ya da 1 GB, kritik 10 dk |
| `postgres.replication.broken` | Akış almayan bir standby ya da WAL receiver | — |
| `postgres.slots.retaining` | WAL tutan pasif ya da kayıp slot | uyarı 5 GB, kritik 20 GB ya da kayıp |
| `postgres.rollbacks.high` | Geri alınan transaction payı | 1 tx/sn ve üzerinde %10 |
| `postgres.temp.high` | Saniyede yazılan geçici dosya | 20 MB/sn |
| `postgres.tables.bloat` | Büyük bir tablodaki ölü satırlar | %20 ve 100.000 satır |
| `postgres.managed.backups_off` | Otomatik yedeği olmayan yönetilen veritabanı | 3 okuma, 1 dk |
| `postgres.managed.open_to_all` | Genel adresi olan ve ağ kuralı her adresi içeri alan yönetilen veritabanı | kritik; 3 okuma, 1 dk |
| `postgres.managed.maintenance` | Bulutun veritabanı için planladığı çalışma | bildirim 7 gün, uyarı 1 gün |
| `nats.not_ready`, `redis.not_ready`, `clickhouse.not_ready`, `postgres.not_ready` | Sunucu ne yanıt verirse versin, çalıştığı container'ın, pod'un, makinenin ya da yönetilen servisin sorun bildirmesi | kritik; 2 toplama |
| `nats.restarts`, `redis.restarts`, `clickhouse.restarts`, `postgres.restarts` | O container'ın ya da pod'un yeniden başlamalarının artması | 30 toplamada 2, 5'te kritik |
| `nats.host_memory.high`, `redis.host_memory.high`, `clickhouse.host_memory.high`, `postgres.host_memory.high` | Sayfa önbelleği hariç, container'ın ya da pod'un sınırına göre bellek | uyarı %85, kritik %95, 5 toplama |
| `nats.host_disk.high`, `redis.host_disk.high`, `clickhouse.host_disk.high`, `postgres.host_disk.high` | Sunucunun bulunduğu makinenin ya da yönetilen veritabanının depolama alanı, bulutunun ölçtüğü hâliyle | uyarı %80, kritik %92, 3 toplama |
| `machine.down` | Makinedeki ajan bağlıyken makinenin okunamaması, doğrulanmış | 3 okuma, 1 dk |
| `machine.unreadable` | wizmoni'nin makineyi bağlantı ve izinler dışında bir nedenle okuyamaması | izleme |
| `machine.cloud.state` | Bulutun makinenin durduğunu ya da sağlık denetimlerinden geçmediğini bildirmesi | kritik; 3 okuma, 1 dk |
| `machine.disk.full` | Ürün dosyalarının ya da Docker verilerinin durduğu diskin kullanılan alanı ya da inode'ları | uyarı %85, kritik %95 |
| `machine.memory.high` | Kullanılan bellek ve en çok kullanan container | uyarı %90, kritik %96, 5 toplama; 10 dakika içinde 3 kez doğrulanır |
| `machine.cpu.high` | İşlemci kullanımı ve en yoğun container | %90, 10 toplama; 10 dakika içinde 3 kez doğrulanır |
| `machine.container.down` | Çalışması gerekirken duran, sürekli yeniden başlayan ya da sağlık kontrolünden geçemeyen bir container. Burada worker ya da API olarak izlenen container'ın kendi bulgusu vardır; onun için yalnızca geçilemeyen sağlık kontrolü sayılır | 3 okuma, 1 dk |
| `machine.container.restarting` | Burada worker ya da API olarak izlenmeyen bir container'ın yeniden başlama sayısının artması | 30 toplamada 3 |
| `cluster.member.down` | Süresi boyunca okunamayan ve diğer üyelerin artık görmediği ya da bağlantıyı reddeden bir üye | 3 okuma, 1 dk |
| `cluster.member.unreadable` | wizmoni'nin okuyamadığı ama durduğunu gösteren bir şey olmayan bir üye | izleme; 3 okuma, 5 dk |
| `cluster.quorum.lost` | Ayaktaki üyelerin quorum'dan az olması; yalnızca çöktüğü doğrulanan üyeler sayılır | 3 okuma, 1 dk |
| `cluster.unreadable` | Cluster'ın hiçbir üyesinin okunamaması | izleme |
| `cluster.leaderless` | NATS meta lideri ya da Redis primary'si olmaması | 2 toplama |
| `cluster.split_brain` | Aynı anda iki Redis primary'si | kritik |
| `cluster.stream.leaderless` | Lideri olmayan replike bir stream | — |
| `cluster.replica.behind` | Çevrim dışı ya da güncel olmayan bir stream replikası | 6 toplama; 5 dk gecikme |
| `cluster.peer.unmonitored` | Cluster'ın bildirdiği ama burada üye olmayan peer'lar | — |
| `cluster.version.mixed` | Üyelerin uzun süre farklı sürümlerde kalması | 30 toplama |
| `cluster.leaders.unbalanced` | Stream ve consumer'ların çoğunun liderliğinin tek bir üyede olması | %70, en az 6 |
| `cluster.load.skewed` | Üç ya da daha fazla üye ayaktayken istemci yükünün çoğunu tek bir üyenin alması | %80, saniyede en az 50 mesaj, 10 toplama |
| `cluster.relations.members` | Cluster yerine hâlâ bir üyede biten ilişkiler | — |
| `cert.expiry` | Bir TLS adresinin sunduğu sertifikanın bitiş tarihi | uyarı 21 gün, kritik 7 |
| `cert.invalid` | Kaynağa verilen güvene göre doğrulanmayan bir sertifika | — |
| `cert.handshake` | El sıkışmasının tamamlanmadığı bir TLS adresi | — |
| `cert.weak` | 1.2'den eski TLS, 2048 bitten kısa RSA, 256 bitten kısa EC anahtarları | — |
| `backup.unprotected` | Bir şey tutan, stratejisi olan ama etkin politikası olmayan veri deposu (bilgi) | — |
| `backup.failing` | Etkin bir politikanın art arda başarısız çalışmaları | uyarı 2, kritik 3 |

Diğer kurallar izledikleri şeyle birlikte anlatılır: [web sunucuları ve web uygulamaları](45-web.md#bulgular), [ZITADEL](46-zitadel.md#bulgular), [ürün grupları](03-projects-resources.md#ürün-grubu-ayarları) ve [güvenlik](31-security.md#taramalar). Bir güvenlik taraması, geçemeyen her kontrol ve kaynak için bir bulgu açar; sonraki bir tarama geçince onu kapatır.

## Proje bazında kurallar

**İçgörüler → Kurallar** her kuralı ne kontrol ettiğiyle listeler. Bir kural proje için kapatılabilir ve parametreleri değiştirilebilir; **Sıfırla** varsayılanlara döner. Değişiklikler bir sonraki toplamadan itibaren geçerlidir.

<!-- foot -->
← Önceki: [Worker'lar, API'ler, endpoint'ler ve ilişkiler](05-workers-relations.md) · [Dokümantasyon](README.md) · Sonraki: [Kapasite ve sistem analizi](07-capacity.md) →
<!-- /foot -->

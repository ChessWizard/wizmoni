<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/21-clusters.md)
<!-- /nav -->

# Cluster'lar

Bir cluster, aynı türden kaynakları — üç NATS sunucusu, replikalarıyla bir Redis primary'si, ClickHouse replikaları — tek bir kaynakta toplar. İlişkiler cluster'a bağlanır; böylece replike bir stream bir kez sayılır, sunucuların kendi aralarındaki konuşma gerçek yükten ayrı tutulur ve bulgular ait oldukları yerde açılır.

PostgreSQL'i ve proxy'siyle ZITADEL gibi, bir ürünün farklı parçalarını bir arada tutmak için bunun yerine [ürün grubu](03-projects-resources.md#ürün-grubu-ayarları) kullan.

## Oluşturmak

**Cluster** türünde bir kaynak ekle, üyelerinin ne olduğunu seç (NATS, Redis ya da ClickHouse) ve sayfasından üyeleri belirle. Bir kaynak en fazla bir cluster'a ait olabilir ve yalnızca seçilen türdeki kaynaklar katılabilir. Üyeler kendi ayarlarını, toplamalarını ve geçmişlerini korur; cluster'ın kendi bağlantısı yoktur, her şeyi üyeleri üzerinden okur.

| Ayar | Anlamı |
|---|---|
| Üye türü | NATS, Redis ya da ClickHouse. Cluster'ın hangi görünümleri, kuralları, Explorer sorularını ve yedekleri alacağını belirler. |
| Quorum | Cluster'ın sağlıklı sayılması için kaç üyenin yanıt vermesi gerektiği. Boşsa: NATS için çoğunluk (3'te 2), diğerleri için bir üye. |
| Not | Sayfada ve haritada görünen serbest metin. |

## Bir NATS cluster'ı nasıl okunur

Her toplama, yakın zamanda yanıt veren üyeleri (kendi aralıklarının üç katı içinde, en az 30 saniye) birleştirir:

- **Her stream ve consumer bir kez, liderinden.** Her üye tuttuğu replike stream'leri listeler; wizmoni liderin kopyasını alır. Lider yanıt vermezse sağlıklı bir üyeden en ileri kopyayı (en yüksek sequence) alır, bunun liderin kopyası olmadığını söyler ve lideri yine de adıyla gösterir. Lider geri geldiğinde yeniden ondan okur.
- **Aboneler ve instance'lar tüm üyelerden.** `nats-1`'e bağlı bir worker ile `nats-3`'e bağlı bir diğeri aynı consumer'ın iki instance'ıdır: üyelerin bağlantı listeleri sayılmadan önce birleştirilir.
- **Gerçek yük, iç konuşmadan ayrı.** Bir cluster'daki sunucular birbirleriyle route'lar (ve gateway'ler ve leaf node'lar) üzerinden konuşur: heartbeat'ler, RAFT trafiği, ilgi (interest) güncellemeleri. wizmoni bu bağlantıların sayaçlarını okur ve çıkarır; böylece cluster'ın *giriş* ve *çıkış* hızları istemcilerin gönderip aldığı mesajlardır. Boşta duran üç node'lu bir cluster saniyedeki birkaç mesajını yük olarak değil, iç konuşma olarak gösterir.
- **Gerçek mesajlar, bağlantı trafiğinden ayrı.** İstemcilerin gönderdikleri de ack'leri, pull isteklerini ve heartbeat'leri içerir; bu yüzden bir NATS cluster'ının üstteki sayıları **yayınlanan** (stream'lerin sıra numaraları, her stream bir kez, liderinden) ve **işlenen**dir (consumer'ların onayladıkları). Yanlarında üst üste iki küçük kart durur: *istemci trafiği* (bağlantılardaki her şey, gelen ve giden) ve *üyeler arası* trafik (kopyalama, RAFT ve yönlendirme); ikincisi hiçbir zaman yük sayılmaz.

Cluster sayfası üyeleri rolleri, sürümleri, istemci ve iç hızları, bağlantıları, CPU'ları ve her birinin liderlik ettiği stream ve consumer sayısıyla; sağlığı (ayakta olan üyeler, quorum, meta lider, cluster'ın bildirip wizmoni'nin izlemediği peer'lar, karışık sürümler); ve birleştirilmiş stream ve consumer'ları her birinin hangi üyeden okunduğuyla gösterir. JetStream'li bir NATS cluster'ında üye tablosu her üyenin Yayımlanan ve İşlenen değerlerini de gösterir: lideri olduğu stream'lere yazılan ve lideri olduğu consumer'larda onaylanan mesajlar. İstemci herhangi bir üyeye gönderebilir ama mesajı yalnızca stream lideri yazar; bu yüzden bu sütunların toplamı cluster'ın Yayımlanan ve İşlenen değerlerine eşittir. İstemci girişi ise ack, pull ve heartbeat'leri de taşır.

### Dışarıdan gelen mesajlar

Yayınlanan her stream'i bir kez sayar; ama dışarıdan gelen tek bir mesaj çoğu zaman birkaç stream'e düşer: bir servis onu geldiği stream'den okur ve yeniden yayınlar — bir iş stream'ine, bir arşive, bir yeniden deneme stream'ine. Yayınlanan bu yazmaların her birini sayar; bu yüzden gerçekten gelenden yüksektir. Gerçek sayıyı görmek için dışarıdan gelen mesajların girdiği stream'leri işaretle: Stream'ler tablosu her stream'in **Yazılan/sn** değerini gösterir ve **Giriş** sütununda bir **İşaretle** düğmesi vardır (cluster'ı yapılandırabilenler için). Üstteki **Dışarıdan gelen** kartı işaretli stream'lerin yazılma hızlarını toplar; Yayınlanan ve işlenen grafiği de bunu `cluster.entry_rate` olarak yanlarında çizer; bu metriği bir dashboard'a ya da tahmine de koyabilirsin. İşaretlemek yalnızca sayıların nasıl okunduğunu değiştirir, stream'lerin kendisini değil; her değişiklik denetim kaydına yazılır. Bir stream işaretlenene kadar kart boş kalır ve nereden işaretleneceğini söyler.

Redis ve ClickHouse cluster'ları aynı mantıkla birleşir: Redis primary'leri, bağlantı durumu ve gecikmesiyle replikaları ve üyeler genelinde işlemleri, belleği ve anahtarları gösterir; ClickHouse üyeler genelinde sorguları ve eklenen satırları, en büyük replika gecikmesini, salt okunur replikaları ve Keeper bağlantısını kaybeden üyeleri gösterir.

## wizmoni'nin okuyamadığı üye, çöken üye değildir

Güncel okuması olmayan bir üye önce **gecikmiş** sayılır: son okuması kendi aralığının üç katından (en az 30 saniye) eskidir ama daha önce yanıt veriyordu. wizmoni sonra cluster'ın geri kalanına onu sorar:

- **NATS**: yanıt veren üyeler onu JetStream meta grubunun çevrimiçi ve son bir dakikada etkin bir peer'ı olarak listeliyorsa, bu toplamada okunan bir stream ya da consumer lideri onu replikaları arasında aynı şekilde listeliyorsa ya da yanıt veren üyeler onu meta lider olarak gösteriyorsa üye hâlâ görülüyordur. JetStream yoksa böyle bir görüş olmadığından yalnızca üyenin kendi hatası karar verir.
- **Redis**: primary onu bağlı olarak listeledikçe bir replika hâlâ görülür; replikaları ona olan bağlantılarını ayakta bildirdikçe bir primary hâlâ görülür.

| wizmoni ne görüyor | Cluster ne diyor | Sonuç |
|---|---|---|
| Güncel okuma | — | ayakta |
| Güncel okuma yok | Diğer üyeler onu hâlâ görüyor | **wizmoni bir cluster üyesini okuyamıyor** (bilgi); *Ayaktaki üyeler*de ve çoğunlukta ayakta sayılmaya devam eder, cluster ayakta kalır |
| Güncel okuma yok, hata wizmoni tarafında (ad, ağ, TLS, giriş) | İki yönde de bilgi yok | İzleme süresinden sonra **wizmoni bir cluster üyesini okuyamıyor** (uyarı) |
| Güncel okuma yok | Diğer üyeler onu artık görmüyor | **Cluster üyesi çöktü** |
| Üye bağlantıyı reddediyor, yanıt vermiyor ya da kendi tarafında hata veriyor | İki yönde de bilgi yok | **Cluster üyesi çöktü** |

**Çoğunluk kaybı** yalnızca çöktüğü doğrulanan üyeleri düşer; böylece yalnızca wizmoni'nin gözden kaçırdığı bir üye cluster'ı çoğunluğunu kaybetmiş gibi gösteremez. JetStream'li NATS'te cluster'ın ayrıca bir meta lidere, Redis'te bir primary'ye ya da ona bağlı replikalara ihtiyacı vardır. İki bulgu da diğerleri gibi doğrulanır (bkz. [Doğrulama](06-findings-rules.md#doğrulama)): iki üyenin tek bir kötü okuması bulgu açmaz.

wizmoni yeniden başladıktan sonra bir cluster, ancak her üyesi yeniden okunduğunda ya da en geç iki dakika sonra okunur. Aksi halde cluster üyelerinden önce okunup henüz okunmamış üyeleri eksik sayabilirdi.

## İlişkiler cluster'a aittir

Tüketir ve üretir ilişkilerini bir üyeye değil cluster'a çiz: cluster her stream'i liderinden okur, bu yüzden bir servis hangi üyeye bağlanırsa bağlansın sayıları doğrudur. Zaten üyelere bağlı olan ilişkiler cluster sayfasındaki **N ilişkiyi cluster'a taşı** ile taşınabilir. Taşınan bir ilişki kimliğini, dolayısıyla geçmişini korur; cluster'da zaten var olan bir ilişkinin tekrarı olacak bir ilişki yerinde kalır; üyelerin açık stream ve consumer bulguları da onunla birlikte taşınır. Bir ilişki hâlâ bir üyeye bağlı olduğu sürece **İlişkiler tek tek üyelere bağlı** bulgusu hangileri olduğunu söyler.

## Bulgular doğru yerde

| Bulgular | Nerede açılır |
|---|---|
| Stream'ler ve consumer'lar (backlog, durma, yeniden teslim, doygunluk…) | Yalnızca cluster'da, liderden okunan görünümden: stream ya da consumer başına üç değil bir bulgu |
| Sunucunun kendisi: düşme, yeniden başlama, CPU, bellek, disk ve depolama ile tahminleri, yavaş consumer'lar, sürüm, TLS | Her üyede, kendisi için |
| Üye düştü, üye okunamıyor, cluster okunamıyor, quorum kaybı, lider yok, lideri olmayan replike bir stream, split brain, geride kalan replikalar, izlenmeyen peer'lar, karışık sürümler, dengesiz liderlik, dengesiz yük, üyelere bağlı ilişkiler | Cluster'da |
| Yedekler | NATS için cluster'da (stream'leri bir kez yedeklenir); Redis ve ClickHouse için her üyede |

## Haritada

Bir cluster, üyeleri içinde küçük etiketler (pill) olarak duran tek bir çerçeveli kutudur; her üye kendi durumunu gösterir, böylece bir grup grup olarak okunur. İlişkiler kutuya çizilir, hâlâ bir üyeye bağlı olanlar da, çünkü replike bir stream tek bir stream'dir; yukarıdaki bulgu bunları taşımanı söyler. Cluster route'ları bildiren ama burada hiçbir cluster'a ait olmayan bir NATS sunucusu **Cluster'daki sunucu tek başına izleniyor** bulgusunu alır.

## Bir cluster'da Explorer ve loglar

[Server Query Explorer](22-explorer.md) bir cluster'ın sorularını üyeleri üzerinden sorar: veriyle ilgili sorular (stream'ler, consumer'lar, mesajlar) bir kez, yanıt veren herhangi bir üye üzerinden; bir sunucuyla ilgili sorular (bağlantılar, route'lar, bellek) seçilen bir üyede ya da hepsinde, üyeyi adlandıran bir sütunla birleştirilerek. [Logs Explorer](23-logs.md) üyelerin loglarını birleştirir ve tek bir üyeye daraltabilir.

<!-- foot -->
← Önceki: [ClickHouse'u izlemek](20-clickhouse.md) · [Dokümantasyon](README.md) · Sonraki: [Server Query Explorer](22-explorer.md) →
<!-- /foot -->

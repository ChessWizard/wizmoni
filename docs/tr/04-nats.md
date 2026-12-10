<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/04-nats.md)
<!-- /nav -->

# NATS'ı izlemek

Bir NATS kaynağı dört izleme uç noktası üzerinden okunur ve oranlara, kuyruklara ve öngörülere dönüştürülür.

## Ne okunur

| Uç nokta | Ne için |
|---|---|
| `/varz` | Sürüm, çalışma süresi, CPU, bellek, bağlantılar, mesaj ve bayt sayaçları, yavaş consumer'lar, JetStream sınırları ve kullanımı |
| `/jsz?streams=true&consumers=true&config=true` | Her stream ve consumer, yapılandırması ve durumuyla |
| `/connz?subs=1` | Bağlantılar; adları, adresleri, trafikleri, bekleyen baytları ve abonelikleriyle |
| `/healthz?js-enabled-only=true` | Sunucunun kendini sağlıklı bildirip bildirmediği |

NATS'ın izleme portunun kendine ait bir kimlik doğrulaması yoktur: onu özel ağda tut ya da yalnızca kimlik isteyen ve TLS konuşan bir ters vekil üzerinden yayınla; wizmoni basic, bearer ya da başlık kimlik doğrulaması gönderir ve özel bir CA'ya güvenebilir (aşağıda Erişim'e bak). İzleme adresi herkese açıksa wizmoni bir bulgu oluşturur.

## Ne hesaplanır

- İki toplama arasındaki sayaç farklarından **oranlar**: giren ve çıkan mesaj ve baytlar, stream başına yayın oranı, consumer teslim ve işleme oranı. Sunucu yeniden başlarsa sayaçlar sıfırlanır; ardından gelen ilk toplamada oran olmaz.
- **Consumer geliş ve işleme oranı.** Tüm stream'i okuyan bir consumer için geliş, stream'in yayın oranıdır; işleme ise gelişten backlog büyümesinin çıkarılmasıdır — ikisi de kesin sayaçlardır. Filtreli bir consumer için işleme, ack-pending kümesinden çıkanlardır: teslimler, eksi ack-pending'i büyütenler, eksi yeniden teslimler (teslim edilen stream sırasının ötesindeki teslimler ve yeni yeniden teslim işaretlenen mesajlar). Yalnızca ack floor'a bakmak, tek bir mesaj gecikmeli yeniden denemeyi beklerken sıfır okur; çünkü floor yalnızca en eski onaylanmamış mesaj sonuçlandığında ilerler. wizmoni bu durumu bunun yerine *baş tutulu* olarak işaretler.
- **Backlog**, bekleyenler artı ack bekleyenlerdir. **Doluluk**, ack bekleyenlerin `max_ack_pending`'e oranıdır. **Boşalma süresi**, backlog'un küçülme hızına bölünmesidir; kuyruğunda bekleyen olmayan consumer'da gösterilmez, büyüyende *boşalmıyor* yazar.
- **Teslim çoğaltması**, ack başına teslimdir: 1'in üzeri yeniden teslim demektir.
- Push consumer'ın **instance'ları**, teslim subject'ine abone olan bağlantılardır. Pull consumer'ın istemcileri subject'ten ayırt edilemez; bunun yerine worker'ının bağlantılarını adlandır.
- Stream başına **öngörülen depolama**, yayın oranı × ortalama mesaj boyutu × `max_age`'dir ve `max_bytes` ile sınırlanır; toplamı JetStream'in `max_storage` değeriyle karşılaştırılır.

## NATS ekranı

- Temel değerler: **yayınlanan** (stream'lerin sakladığı mesajlar, her stream'in sıra numarasından) ve **işlenen** (consumer'ların onayladığı mesajlar, yeniden denemeler hariç), backlog, CPU, bellek, bağlantılar, yavaş consumer'lar ve güvenlik (kimlik doğrulama, TLS, herkese açık izleme). JetStream yoksa ilk ikisinin yerinde istemci trafiği görünür.
- **Gerçek iş ve bağlantı trafiği.** Sunucunun mesaj sayaçları bir bağlantıdaki her şeyi sayar: worker'ın her mesaj için gönderdiği onayı (ack), boşta bekleyen worker'ın sürekli gönderdiği pull isteklerini ve sunucunun boşta heartbeat'lerini. Onaylayan tek consumer'ı olan bir stream, mesajlarının yaklaşık iki katını istemci trafiği olarak gösterir. Bu trafik yanlarındaki üst üste iki küçük kartta (*istemci trafiği*, gelen ve giden; ve *sunucular arası*, cluster'daki kopyalama, RAFT ve yönlendirme) ve *Bağlantı trafiği* grafiğinde görünmeye devam eder, ama üstteki sayılar JetStream'in kendi sayaçlarından gelir. CPU ile bellek ve bağlantılar ile yavaş consumer'lar da aynı şekilde çift kart olarak durur. İki consumer'ın okuduğu bir stream *İşlenen*'de iki kez sayılır, çünkü ikisi de her mesajı işler.
- **Akış hattı**: yayıncılar → stream'ler → consumer'lar → aboneler; hızları ölçülen oranları izleyen hareketli noktalarla. Doymuş consumer'lar nabız gibi atar, abonesiz olanlar kırmızıya döner.
- **JetStream**: kullanılan depolama, sınır, öngörü, depolama dizini ve API hataları.
- **Stream'ler**: mesajlar, boyut, ortalama boyut, oran, eğilim, sınırlar ve öngörü. **Subject'ler** bir stream'deki subject'leri listeler; **Göz at** son mesajları gösterir (yalnızca ekranda, asla saklanmaz).
- **Consumer'lar**: kuyruk (bekleyen ve ack bekleyen), doluluk, oranlar, büyüme, boşalma süresi, yeniden teslimler ve instance'lar.
- **Geçmiş**: 15 dakikadan 7 güne kadar throughput, bayt, depolama, backlog, CPU, bellek, her stream ve her consumer için grafikler.
- **Bağlantılar**: en yoğun bağlantılar; gidiş-dönüş süreleri, oranları, bekleyen baytları ve hizmet ettikleri consumer'larla.

## Erişim: kimlik doğrulama ve TLS

Kaynakta ayrı ayrı ayarlanan iki bağlantı vardır:

| Bağlantı | Ne için | Kimlik doğrulama | TLS |
|---|---|---|---|
| İzleme (HTTP) | Her toplama | Yok, basic, bearer ya da adlandırılmış başlık; 8222'nin önündeki bir vekil için | Özel CA, istemci sertifikası (mTLS), sunucu adı, doğrulamayı atla |
| İstemci (NATS protokolü) | Subject'ler, göz atma, stream yedekleri | Yok, token, kullanıcı ve şifre, NKey seed'i, `.creds` dosyası (JWT ve seed) | Özel CA, istemci sertifikası (mTLS), doğrulamayı atla |

İstemci bağlantısını başka hiçbir şey kullanmaz. Stream yedeklerinde `nats` CLI aynı ayarları ortam değişkenlerinden alır (`NATS_TOKEN`, `NATS_USER`/`NATS_PASSWORD`, `NATS_NKEY`, `NATS_CREDS`, `NATS_CA`, `NATS_CERT`, `NATS_KEY`); anahtar dosyaları yalnızca o komut için özel geçici dosyalara yazılır ve ardından silinir. Sunucuya yalnızca bir SOCKS vekiliyle erişilebiliyorsa wizmoni sunucusunda `NATS_SOCKS_PROXY` ayarla.

Hangi yöntemin hangi ortama uyduğu — bir VPC'deki özel adres, on-prem'de bir vekilin arkasındaki sunucu, bir NATS kümesinin operatörle yönetilen hesapları — [Bulut ve şirket içi](18-environments.md) sayfasında.

<!-- foot -->
← Önceki: [Projeler ve kaynaklar](03-projects-resources.md) · [Dokümantasyon](README.md) · Sonraki: [Worker'lar, API'ler, endpoint'ler ve ilişkiler](05-workers-relations.md) →
<!-- /foot -->

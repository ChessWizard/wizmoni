<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/28-traces.md)
<!-- /nav -->

# İzler

wizmoni OpenTelemetry izlerini OTLP/HTTP üzerinden alır, önemli izleri bütün olarak saklar, her isteği servis başına istek, hata ve gecikme serilerine çevirir ve her izi, çalıştığı kaynağa bağlı bir şelale olarak gösterir.

## Neden izler

Bir bulgu API'nin hata oranının arttığını söyler; bir iz hangi isteğin, hangi serviste, hangi çağrıdan sonra ve hangi mesajla başarısız olduğunu söyler. wizmoni'nin kendine ait bir ajana ihtiyacı yoktur: her OpenTelemetry SDK'sı ya da Collector bir adres ve bir token ile ona iz gönderir. Yan menüdeki **Gözlem → İzler** son yedi günde span gönderen servisleri, saklanan izler üzerinde bir aramayı ve her iz için tüm span'leri bir zaman çizelgesinde gösterir.

## İz göndermek

1. **Proje ayarları → Veri alımı** altında **İzler (OTLP)** kapsamıyla **Token oluştur**. Ona kimin gönderdiğini söyleyen bir ad (`orders-api production`) ve bir son kullanma süresi ver. Token `wzi_` ile başlar ve bir kez gösterilir: servisin gizli değer deposuna kopyala.
2. Servisin dışa aktarıcısını wizmoni'ye yönelt. **İzler** sayfası ve **Veri alımı** sekmesi konsolunun tam adresini gösterir; bir OpenTelemetry SDK'sıyla şu ortam değişkenleri yeter:

```bash
OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=https://wizmoni.example.com/api/otlp/v1/traces
OTEL_EXPORTER_OTLP_TRACES_PROTOCOL=http/protobuf
OTEL_EXPORTER_OTLP_TRACES_HEADERS=Authorization=Bearer%20wzi_...
OTEL_SERVICE_NAME=orders-api
```

`Bearer`'dan sonraki boşluk `%20` olarak yazılır; OpenTelemetry belirtimi bu değişkendeki başlık değerleri için bunu ister. Go'nun `otlptracehttp` dışa aktarıcısı dahil çoğu OpenTelemetry SDK'sı bu değişkenleri kendiliğinden okur.

3. Ya da span'lerini zaten alan bir OpenTelemetry Collector varsa wizmoni'yi bir dışa aktarıcı daha olarak ekle:

```yaml
exporters:
  otlphttp/wizmoni:
    traces_endpoint: https://wizmoni.example.com/api/otlp/v1/traces
    headers:
      Authorization: "Bearer ${env:WIZMONI_INGEST_TOKEN}"
    compression: gzip
service:
  pipelines:
    traces:
      receivers: [otlp]
      processors: [batch]
      exporters: [otlphttp/wizmoni]
```

Collector, yalnızca gRPC üzerinden OTLP konuşan servislerden göndermenin ve hassas öznitelikleri ağından çıkmadan silmenin de yoludur: wizmoni span özniteliklerini geldikleri gibi saklar.

Alıcı; protobuf (`application/x-protobuf`) ya da JSON (`application/json`) gövdeli, sıkıştırmasız ya da gzip veya deflate ile sıkıştırılmış OTLP/HTTP kabul eder. Bir OTLP alıcısı gibi cevap verir; böylece SDK'lar ve Collector'lar kendi başlarına yeniden dener ve geri çekilir:

| Cevap | Anlamı |
|---|---|
| 200 | Kabul edildi |
| 400 | Gövde geçerli bir OTLP iz gönderimi değil ya da açılamadı |
| 401 | Token yok ya da iptal edilmiş, süresi dolmuş veya traces kapsamı olmayan bir token |
| 403 | Token'ın projesinde iz alımı kapalı |
| 413 | Gövde 8 MB'tan büyük (ya da açıldığında 48 MB'tan büyük); dışa aktarıcının toplu gönderim boyutunu düşür |
| 415 | Ne protobuf ne JSON |
| 503 | Span'ler şu an saklanamadı; cevap 10 saniye sonra yeniden denemeyi ister |

## Ne saklanır

Yoğun bir servisin her span'ini saklamak pahalıdır ve nadiren işe yarar; bu yüzden wizmoni açmak isteyeceğin izleri saklar, kalanları sayar:

- Başarısız bir span'i (`ERROR` durumu) ya da **Yavaş sınırından** (varsayılan 1000 ms) yavaş bir span'i olan iz, aynı gönderimde gelen tüm span'leriyle saklanır.
- Diğer her iz **Normal izlerden saklanan** oranında (varsayılan %10) saklanır. Seçim iz kimliğinden yapılır; böylece aynı izi gören her servis aynı seçimi yapar ve bir iz bütün olarak saklanır ya da atılır.
- Saklama süresinden eski ya da bir saatten fazla ileri tarihli span'ler (çoğu zaman yanlış bir saat) saklanmaz; yine de sayılır.

Aynı izin başka bir gönderimde, örneğin başka bir servis tarafından gönderilen span'leri, o gönderimde de hata ya da yavaş span varsa veya iz kimliği örnekleme düşüyorsa saklanır. Bu senin için önemliyse bir Collector'ın kuyruk örneklemesi (tail sampling) bütün izleri tek gönderimde yollayabilir.

Span'ler **Span saklama süresi** kadar gün (varsayılan 7, en fazla 90) `wizmoni_metrics.spans` içinde, günde bir bölümle (partition) saklanır. Saatlik temizlik, her projenin saklama süresini geçmiş bir günü bütün olarak düşürür ve daha kısa süre saklayan projelerin eski span'lerini siler; böylece tablo şişmez.

## İstekler, hatalar ve gecikme

Her giriş span'i (bir sunucu ya da tüketici span'i veya üst span'i olmayan bir span) servisinin bir isteği olarak **örneklemeden önce** sayılır; böylece %1 örneklemede bile sayılar eksiksizdir. wizmoni her dakika, servis başına istekleri, başarısız istekleri, yavaş sınırından yavaş istekleri ve p50, p95 ve p99 gecikmeyi (dakika başına en fazla 20.000 süreden) kaydeder. Bunlar **Ayarlar → Veri** altındaki metrik saklama süresine uyan sıradan metrik serileridir ve bir **İzlenen istekler** SLO'su onları okur (bkz. [Güvenilirlik](27-reliability.md)). Bellekte sayılır ve geç gelen span'lere yer bırakmak için her dakika bittikten bir iki dakika sonra yazılır; wizmoni'nin yeniden başlaması en fazla o birkaç dakikanın sayılarını kaybettirir, saklanmış span'leri asla.

## İzler sayfası

**İzler**'in üstünde her servis için bir kart vardır: son bir saatte dakika başına istek, başarısız olanların payı, p95 gecikme, küçük bir grafik ve servisin çalıştığı kaynak. Altında **İz ara** saklanan izlerde arar:

| Alan | Şunu içeren izleri bulur |
|---|---|
| **Servis** | O servisten bir span |
| **İşlem şunu içerir** | Adı metni içeren bir span |
| **Şundan yavaş (ms)** | En az o kadar yavaş bir span |
| **Öznitelik** | `anahtar=değer` biçiminde bir span ya da kaynak özniteliği; örneğin `http.status_code=500` ya da `messaging.destination=messages.inbound`; sayılar ve `true`/`false` türlü değerle de eşleşir |
| **İz kimliği** | O kimlik, büyük küçük harf fark etmez |
| **Yalnızca hatalılar** | Başarısız bir span |
| **Son** | 15 dakikadan 7 güne |

Eşleşen en yeni 50 iz; kök servisi ve işlemi, başlangıcı, süresi, span sayısı, servisleri ve span'lerinden birinin başarısız olup olmadığıyla listelenir. Birini açmak **şelaleyi** gösterir: her span ortak bir zaman çizelgesinde, üst span'inin altına girintili, başarısızlar kırmızı. Bir span'e tıklamak özniteliklerini, olaylarını (bir istisnanın türü, mesajı ve yığını) span başlangıcından uzaklıklarıyla, kaynak özniteliklerini ve durumunu gösterir. 2000'den fazla span'i olan bir iz ilk 2000'ini gösterir.

## Servisler ve kaynaklar

`service.name` değeri projedeki bir kaynağın adına eşit olan servis o kaynağa kendiliğinden bağlanır. Diğerleri için **Proje ayarları → Veri alımı** altındaki **Servisler ve kaynaklar** bir servisi bir kaynağa bağlar. Bağlı bir servis kaynağını kartında ve izlerinde, ona giden bir bağlantıyla gösterir.

## İz ayarları

**Proje ayarları → Veri alımı** iz ayarlarını ve token'ları tutar:

| Ayar | Varsayılan | Ne yapar |
|---|---|---|
| Bu proje için iz kabul et | Açık | Kapalıyken yeni span'ler 403 ile reddedilir; saklananlar kalır |
| Normal izlerden saklanan (%) | 10 | Hatası ya da yavaş span'i olmayan izlerin örneklemi |
| Yavaş sınırı (ms) | 1000 | En az bu kadar süren giriş span'leri yavaştır: her zaman saklanır, yavaş sayılır, gecikme SLO'larında kullanılır |
| Span saklama süresi (gün) | 7 | 1 ile 90 gün |
| Servisler ve kaynaklar | — | Adı bir kaynak adı olmayan servisler için bağlantılar |

## Veri alım token'ları

Bir veri alım token'ı, bir servisin ya da bir pipeline'ın tek bir projeye veri göndermesine izin verir, başka hiçbir şeye değil: hiçbir şey okuyamaz, oturum açamaz. Her token'ın kapsamları (**İzler (OTLP)**, **Deploy bildirimleri**, **Yük testleri (k6)**; bkz. [Planlama](29-planning.md#cidan)), isteğe bağlı 30, 90, 180 ya da 365 günlük son kullanma süresi ve bir adı vardır. wizmoni token'ın yalnızca `AUTH_SECRET` ile anahtarlanmış bir HMAC'ini ve listede tanımak için ilk karakterlerini saklar; liste her token'ın en son ne zaman kullanıldığını gösterir ve süresi dolmadan iki hafta önce uyarır. **İptal et** token'ı o andan itibaren reddeder. Her gönderen için bir token oluştur ki her biri tek başına iptal edilebilsin. Token oluşturmak ve iptal etmek yönetici rolü ister ve token'ın kendisi olmadan denetim kaydına yazılır.

<!-- foot -->
← Önceki: [Güvenilirlik](27-reliability.md) · [Dokümantasyon](README.md) · Sonraki: [Planlama](29-planning.md) →
<!-- /foot -->

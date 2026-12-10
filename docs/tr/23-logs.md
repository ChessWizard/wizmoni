<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/23-logs.md)
<!-- /nav -->

# Logs Explorer

Logs Explorer bir kaynağın loglarını çalıştığı yerden okur ve en yeniden başlayarak gösterir; her platform için tek bir sorgu dili vardır. Kaynağın içinden (**Loglar** sekmesi), Insights'taki bir bulgudan (**O anın logları**) ve asistanın yazdığı bağlantılardan girilir.

## Satırlar nereden gelir

| Nerede çalışıyor | Kaynak |
|---|---|
| Compute Engine, Cloud Run (servisler ve worker pool'lar), Memorystore | Cloud Logging; aynı sorgunun Google Cloud konsolundaki bağlantısıyla |
| Kubernetes | Workload'un her pod'unun logları (tanımlıysa tek bir container) ve yeniden başlayan bir container'ın bir önceki çalışması |
| Docker | Container'ın standart çıktısı ve hata çıktısı ya da bir compose servisinin container'ları |
| Altyapısı bilinmeyen ClickHouse | Sunucunun kendi `system.text_log` tablosu |
| `logging_collector` açık PostgreSQL | Sunucunun SQL üzerinden okunan kendi log dosyaları (`jsonlog` ya da `stderr`); toplayıcı kapalıysa yukarıdaki altyapı logları ([PostgreSQL'i izlemek](25-postgres.md#loglar)) |
| Bir cluster | Her üyenin logları, birleştirilmiş; kaynak alanı üyeyi adlandırır |

Cloud Logging'i okumak, proje kimlik bilgisinde `roles/logging.viewer` ister; Kubernetes ve Docker kaynağın platform bağlantısını kullanır.

## Sorgu

| Alan | Anlamı |
|---|---|
| Pencere | Son 15 dakikadan 7 güne kadar ya da bir başlangıç–bitiş aralığı |
| Seviye | Gösterilen en düşük seviye: hepsi, info, uyarılar, hatalar |
| Metin | Bunu içeren satırlar, büyük/küçük harf fark etmeksizin |
| Kaynak | Tek bir container, pod ya da cluster üyesi |
| Satır | En yeniden başlayarak en fazla 1.000; daha fazlası eşleştiğinde sayfa bunu söyler |

Seviyeler platformda varsa platformdan (Cloud Logging severity, ClickHouse seviyeleri), yoksa satırın kendisinden gelir: NATS `[WRN]`, Redis `#`, ClickHouse `<Error>`, JSON `"level"` alanları ve `ERROR` gibi baştaki kelimeler. Bir sorgu bir bağlantıdır (`…/logs?from=…&to=…&level=warn&q=timeout`); aynı satırlar her yerden yeniden açılır.

## Kim okuyabilir

Log okumak **operate** rolünü ister ve her okuma penceresi, seviyesi, metni ve kaynağıyla denetim kaydına yazılır — asistan senin için okuduğunda da. Satırlar gösterilir ve bırakılır; wizmoni log saklamaz.

<!-- foot -->
← Önceki: [Server Query Explorer](22-explorer.md) · [Dokümantasyon](README.md) · Sonraki: [Revizyonlar, trafik ve sertifikalar](24-revisions-certificates.md) →
<!-- /foot -->

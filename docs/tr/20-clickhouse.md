<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/20-clickhouse.md)
<!-- /nav -->

# ClickHouse'u izlemek

Bir ClickHouse kaynağı HTTP arayüzü üzerinden sistem tablolarından okunur. Her toplama iki okumayı hızlara çevirir ve wizmoni'nin kendi sorgularını dışarıda bırakır; böylece sayılar senin iş yükündür.

## Ayarlar

| Ayar | Anlamı |
|---|---|
| HTTP adresi | `http://host:8123` ya da TLS ile `https://host:8443` |
| Kullanıcı ve parola | Salt okunur bir kullanıcı yeterlidir: `GRANT SELECT ON system.*` ve keşfetmek istediğin veritabanlarında `SELECT`. Parola şifreli saklanır. |
| Varsayılan veritabanı | Bir ifade veritabanı belirtmediğinde Explorer'ın SQL'inin çalıştığı yer |
| TLS | Özel bir CA için güven ve sunucu istemcileri kontrol ediyorsa bir istemci sertifikası |
| Cluster adı | Sunucu bir ClickHouse cluster'ının parçasıysa `remote_servers` içindeki adı; Explorer'ın Cluster'lar sorusu o zaman yalnızca bu cluster'ın sunucularını gösterir |
| Nerede çalışıyor | Google Cloud, AWS ya da Azure'da bir sanal makine, ECS, Container Apps, Kubernetes, Docker ya da tanımsız: logları, platform sorularını, disk snapshot'larını ve tanım yedeklerini belirler ([her birinin verdikleri](48-clouds.md#veritabanları-önbellekler-ve-makineler)) |

Explorer'ın SQL konsolu, profili zaten salt okunur olan bir kullanıcıyla da çalışır: böyle bir kullanıcının değiştiremeyeceği ayarları o zaman göndermez.

## Sayfa ne gösterir

- **Yük** — SELECT ve INSERT olarak ayrılmış saniyedeki sorgular, başarısız sorgular ve ortalama sorgu süresi, eklenen ve okunan satırlar ve byte'lar.
- **Şu an** — en uzunu ve tuttukları bellekle çalışan sorgular; TCP, HTTP ve sunucular arası bağlantılar.
- **Sunucu** — sürüm, çalışma süresi, saat dilimi, CPU çekirdekleri ve kullanımı, sunucunun sınırına göre bellek, işletim sisteminin boş belleği ve sunucunun resident belleği.
- **Arka plan işleri** — çalışan merge'ler ve mutation'lar, en eskisiyle bekleyen mutation'lar, kullanılan merge havuzu ve bir partition'daki en fazla part sayısı ile insert'lerin yavaşladığı ve reddedildiği seviyeler.
- **Replikasyon** — replike tablolar, en büyük gecikme ve kuyruk; salt okunur replikalar ve kaybedilen Keeper oturumu için bir uyarı.
- **Diskler ve depolama** — her diskin boş alanı, saklanan satırlar ve byte'lar, motorları ve part'larıyla en büyük tablolar.
- **Distributed insert'ler** — gönderilmeyi bekleyen ve bozuk dosyalar.
- **Hatalar** — sunucu başladığından beri hatalar, dakikadaki yeni hatalar, başarısız mutation'lar.

## Bulgular

ClickHouse'un kendi kuralları vardır: sunucu düştü ya da yeniden başladı, disk doluyor ve **disk mevcut hızla bitiyor**, yüksek bellek, çok fazla part, geciktirilen ya da reddedilen insert'ler, salt okunur replikalar, replika gecikmesi ve replikasyon kuyruğu, kaybedilen Keeper oturumu, takılan mutation'lar, başarısız sorgular, uzun süren sorgular, sınıra yaklaşan bağlantılar, doymuş merge'ler, biriken distributed gönderimler. Her bulgu Insights'tan ilgili Explorer sorusunu (part'lar, merge'ler, replikalar, başarısız sorgular) açar.

## Yedekler ve loglar

ClickHouse'a iki yedek stratejisi uyar: taşınabilir bir **dışa aktarım** (şema ve tablo başına bir Native dosyası, hedeflerine teslim edilir) ve sunucunun yapılandırılmış bir yedek diskine kendi **yerel yedeği**. Bkz. [Yedekler](09-backups.md). Altyapısı bilinmiyorsa [Logs Explorer](23-logs.md) sunucunun `system.text_log` tablosunu okur.

<!-- foot -->
← Önceki: [İmajları derlemek ve yayınlamak](19-images.md) · [Dokümantasyon](README.md) · Sonraki: [Cluster'lar](21-clusters.md) →
<!-- /foot -->

<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/45-web.md)
<!-- /nav -->

# Web sunucularını ve web uygulamalarını izlemek

Ziyaretçinin ilk karşılaştığı şeyi iki kaynak türü izler. **Web sunucusu / proxy**, öndeki sunucudur: nginx, NGINX Plus, Traefik, Caddy, HAProxy, Envoy, Apache ya da bir başkası. **Web uygulaması** ise sitenin kendisidir; Next.js, React, Vue, Nuxt, Angular, Svelte, Astro, Remix, Gatsby ya da düz dosyalarla yapılmış olabilir.

## Web sunucusu / proxy

### Sayılar nereden gelir

wizmoni üç kaynağı okuyabilir. Başlamak için biri yeter; ekran her sayının hangisinden geldiğini söyler.

| Kaynak | Ne verir | Ne ister |
|---|---|---|
| **Durum adresi** | İstekler, bağlantılar, arkasındaki sunucular, tuttuğu sertifikalar | wizmoni'nin erişebildiği bir adres |
| **Erişim logu** | Durum koduna göre istekler, hata oranı, yanıt süreleri, ziyaretçiler | Sunucunun çalıştığı Docker, Kubernetes, ECS servisi ya da Container App; **Çalıştığı yer** alanında seçilir. Satırlar Azure'un loguna yaklaşık beş dakika geç ulaşır, bu yüzden sayıları da o kadar eskidir; sayfa bunu belirtir |
| **Yayınladığı siteler** | Her adresin açılıp açılmadığı, hızı ve sertifikasının ne kadar süreceği | Hiçbir şey; wizmoni adresi bir ziyaretçi gibi açar |

Hiçbir kaynağın vermediği değer sıfır değil, boş görünür. Örneğin nginx'in durum sayfası ne durum kodlarını ne de yanıt sürelerini bilir; bunlar erişim logu okunabildiğinde gelir.

### Durum adresi

| Sunucu | Ne yazılır |
|---|---|
| nginx | `stub_status` adresi |
| NGINX Plus | API adresi; genelde `/api` ile biter. Zone'ları, upstream'leri ve cache'leri de verir |
| Traefik | Prometheus metriklerinin adresi. API'si de aynı adreste açıksa router'lar ve servisler de okunur |
| Caddy | Yönetim API'si, normalde 2019 portu. İstek sayıları için Caddyfile'da `metrics` açılır |
| HAProxy | İstatistik sayfası |
| Envoy | Yönetim adresi |
| Apache | `mod_status`'un `server-status` sayfası; istek sayılarını `ExtendedStatus On` verir |
| Başka bir sunucu | Varsa Prometheus metriklerinin adresi |

Bu adreslerin hiçbiri internete açık olmamalıdır. Yalnızca wizmoni'ye aç; örneğin nginx'te:

```nginx
server {
  listen 8080;
  allow 10.0.0.5;
  deny all;
  location = /stub_status { stub_status; }
}
```

Adres parola, token, başlık ya da kendine ait bir sertifika istiyorsa **Durum adresine erişim** altına yaz.

### Erişim logu

wizmoni, konteynerin son okumadan bu yana yazdığı satırları okur. Satırlar sayılır, saklanmaz. Yaygın `combined` biçimini, JSON logları ve Traefik, Caddy, HAProxy ve Envoy'un kendi biçimlerini anlar. Bir okumaya sığmayacak kadar çok satır varsa ekran bir bölümünü saydığını söyler.

nginx yanıt sürelerini kendiliğinden yazmaz. Satırın sonuna ekle:

```nginx
log_format timed '$remote_addr - $remote_user [$time_local] "$request" $status $body_bytes_sent '
                 '"$http_referer" "$http_user_agent" rt=$request_time';
access_log /dev/stdout timed;
```

Saldırılar da aynı satırlardan görülür: denenen açıklar, tarayıcılar, botlar ve istek yağmurları **Güvenlik** altında listelenir ([Güvenlik](31-security.md#saldırılar)).

### Ekran

| Bölüm | Ne gösterir |
|---|---|
| İstekler, hata oranı, gecikme, açık bağlantılar | Son seyirleriyle birlikte dört ana sayı |
| Siteler | Yazdığın her adres: açılıyor mu, yanıt süresi, sertifikasında kalan gün |
| Durum koduna göre yanıtlar | Kaç isteğin 2xx, 3xx, 4xx ve 5xx ile bittiği |
| Arkasındaki sunucular | Havuzlar ve sunucuları: ayakta mı, bağlantıları ve hataları |
| Rotalar | Sunucu bildiriyorsa giriş noktaları, router'lar ve servisler; istek ve hatalarıyla |
| Ayrıntılar | Sürüm, çalışma süresi, kabul edilen ve düşürülen bağlantılar, worker'lar, sertifikalar ve onu çağıranlar |

### Bulgular

| Kural | İzlediği | Varsayılan |
|---|---|---|
| `proxy.down` | Hiçbir sitenin açılmaması ya da bütün konteynerlerinin durması | Üst üste 3 kez |
| `proxy.site.down` | Diğerleri açılırken bir sitenin açılmaması | Üst üste 2 kez |
| `proxy.site.slow` | Gecikme hedefini aşan site | 5 toplama |
| `proxy.errors.high` | 5xx yanıtların hata hedefine göre oranı | %1 üstü uyarı, %5 üstü kritik |
| `proxy.client_errors.high` | 4xx yanıtların oranı | En az 200 istekte %40 |
| `proxy.latency.high` | 95. yüzdelik, gecikme hedefine göre | 2.000 ms üstü uyarı, üç katı kritik |
| `proxy.backends.down` | Arkasındaki sunuculardan kapalı olanlar | Herhangi biri |
| `proxy.connections.high` | Açık bağlantılar, sınıra göre | %80 uyarı, %95 kritik |
| `proxy.connections.dropped` | Hemen kapatmak zorunda kaldığı bağlantılar | Son 10 toplamanın 3'ü |
| `proxy.config.failed` | Yüklenirken reddedilen yapılandırma | — |
| `proxy.cert_expiring` | Tuttuğu ya da sunduğu sertifikalar | 21 gün uyarı, 5 gün kritik |
| `proxy.status.unreadable` | Okunamayan durum adresi | — |
| `proxy.restarts`, `proxy.memory.high`, `proxy.not_ready` | Konteyneri ya da pod'u | 2 yeniden başlatma; bellek sınırının %85'i ve %95'i |

Gecikme ve hata hedefleri kaynağın ayarlarında, diğer değerler **İçgörüler → Kurallar** altında değiştirilir.

### Sorgu Gezgini

| Soru | Yanıtı |
|---|---|
| Sunucu durumu | Durum adresinin söylediği her şey, tek tabloda |
| Arkasındaki sunucular | Her sunucunun durumu, bağlantıları ve hataları |
| Rotalar ve servisler | Neyin nereye gittiği; rota başına istek ve hatalar |
| Site kontrolü | Bütün siteleri o anda açar |
| Yapılandırma dosyaları | Yapılandırmanın sunucudaki hâli. Parolalar, token'lar ve anahtarlar gizlenir; yalnızca anahtar içeren dosyalar gösterilmez |

Yapılandırması yedeklenebilir de: Docker'da klasörün tamamı, Kubernetes'te bağlanan ConfigMap'ler, Caddy, Traefik ve Envoy'da yüklü olan yapılandırma ([Yedekler](09-backups.md)).

## Web uygulaması

Kullanıcıların açtığı adresi yaz. Adres yoksa, bir API'de olduğu gibi yalnızca platform ve sağlık kontrolü izlenir.

| Ayar | Anlamı |
|---|---|
| Sitenin adresi | Ana sayfa. Her zaman kontrol edilir |
| Ayrıca kontrol edilecek sayfalar | Satır başına bir tane, en çok 20 yol. Giriş yapmadan açılan sayfaları seç |
| Şundan sonrası yavaş | Bundan uzun süren sayfa bulgu açar (varsayılan 2.000 ms) |
| Framework | Sayfadan tanınır; yalnızca tahmin yanlışsa seç |
| Ana sayfanın yüklediği dosyaları kontrol et | Ağırlık, bozuk dosyalar, sıkıştırma ve herkese açık source map'ler; saatte bir ve her yeni derlemeden sonra |
| Ağırlık sınırı | Script ve stillerin ağ üzerinden gönderilen toplamı en çok ne kadar olabilir (varsayılan 1.500 KB) |
| Platform, sağlık kontrolü, NATS bağlantı adı | Bir [API](03-projects-resources.md#api-ayarları) ile aynı |

### Ekran

| Bölüm | Ne gösterir |
|---|---|
| Ana sayfa, açılan sayfalar, sayfa ağırlığı, güvenlik başlıkları | Dört ana sayı |
| Sayfalar | Her sayfanın durumu, süresi, boyutu, sıkıştırması ve önbelleği; yönlendiriyorsa nereye gittiği |
| Güvenlik başlıkları | Her başlık, neye karşı koruduğu ve tamam mı, zayıf mı, eksik mi olduğu |
| Script, stil ve görseller | Ağırlığın dağılımı; bozuk, sıkıştırılmamış ya da önbelleğe alınmayan dosyalar |
| Yayındaki derleme | Framework, derleme kimliği, production mı development mı olduğu, başlık, dil ve arama motorlarının listeleyip listeleyemeyeceği |
| Platform | Çalıştığı yerdeki instance'lar, işlemci, bellek, revizyon ve yeniden başlatmalar |

200 dönen bir sayfa, script'lerinden biri eksikse ziyaretçiye boş görünebilir. Dosyalar bu yüzden ayrıca kontrol edilir.

### Bulgular

| Kural | İzlediği | Varsayılan |
|---|---|---|
| `webapp.page.down` | Açılmayan sayfa; ana sayfaysa kritik | Üst üste 2 kez |
| `webapp.page.slow` | Belirlediğin sınırı aşan sayfa | 5 toplama |
| `webapp.assets.broken` | Sayfanın açılmayan dosyaları | Herhangi biri |
| `webapp.assets.heavy` | Sınırı aşan script ve stiller | Bilgi; sınırın iki katında uyarı |
| `webapp.assets.uncompressed` | Sıkıştırılmadan gönderilen metin dosyaları | 10 KB ve üstü |
| `webapp.headers.missing` | Eksik ya da zayıf güvenlik başlıkları | Bilgi |
| `webapp.source_maps.public` | Herkesin indirebildiği source map'ler | Herhangi biri |
| `webapp.development_build` | Yayında olan development derlemesi | — |

Platform bu sayıları bildiriyorsa API'lerin hata oranı, gecikme, bellek ve yeniden başlatma gibi kuralları burada da geçerlidir.

### Sorgu Gezgini

**Sayfa aç** bir sayfayı o anda yükler ve neyle yapıldığını söyler. **Sayfanın dosyaları** her script'i, stili ve görseli boyutu, sıkıştırması ve önbelleğiyle listeler. **Güvenlik başlıkları** her başlığı açıklar. **Sayfadaki bağlantılar** site içindeki bağlantıları izler ve hiçbir yere gitmeyenleri gösterir. Platformun yanıtlayabildiği konteyner ya da pod soruları da sunulur.

<!-- foot -->
← Önceki: [Uzaktan erişim](44-remote-access.md) · [Dokümantasyon](README.md) · Sonraki: [ZITADEL'i izlemek](46-zitadel.md) →
<!-- /foot -->

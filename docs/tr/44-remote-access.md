<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/44-remote-access.md)
<!-- /nav -->

# Uzaktan erişim

Müşteri izin verdiğinde onun sunucusunu da wizmoni'de kendi sunucularınız gibi görür ve yönetirsiniz: ölçümleri, logları, verileri, ayarları ve servisleriyle. Erişimi müşteri kendi sunucusunda açar; nelere ve ne zamana kadar izin verdiğini kendisi seçer, yapılan her şeyi okuyabilir ve erişimi istediği an kapatır.

Bunun için kurulumun erişimi **Bağlı** olmalı ve sunucu wizmoni'ye bağlanmış olmalıdır ([Sunucuları bağlama](43-onprem.md#sunucuları-bağlamak)). Müşteri erişimi açana kadar sunucusunda buradan hiçbir şey okunamaz ve değiştirilemez. Sayfa **İşletim → On-prem → Uzaktan erişim** altındadır.

Bu sayfadaki komutlar [sunuculardaki betiğe](43-onprem.md#sunuculardaki-betik) aittir. Betik burada `onprem.sh` adıyla geçer, sizinki başka bir ad taşıyabilir.

## Nasıl çalışır

Müşterinin sunucusunda küçük bir program çalışır: ajan. Bir konteynerin içindedir; sunucuda Docker yoksa ya da ürünün kendi systemd servisleri varsa ajan da bir systemd servisidir. wizmoni'ye HTTPS bağlantısını ajan açar ve istekleri bu bağlantıdan alır; bu yüzden müşteri hiçbir port açmaz. Ajan her isteği müşterinin izinlerine göre denetler, yanındaki veritabanına, servise, Docker'a ya da systemd'ye iletir ve sunucudaki bir kayda yazar.

1. **Erişimi müşteri açar.** Sunucuda tek bir komut çalıştırır, izinleri ve bitiş tarihini seçer:

   ```bash
   sudo sh onprem.sh access enable
   ```

2. **Kodu karşılaştırırsınız.** Sunucuda `K7QM-4XWT-92HD-RB6N` gibi bir kontrol kodu görünür. Müşteriden kodu size okumasını isteyin, örneğin telefonda, ve **Uzaktan erişim** sekmesinde onaylayın. O zamana kadar sunucu hiçbir şeye yanıt vermez. Kodlar farklıysa onaylamayın: sizinle sunucu arasına biri girmiş olabilir.
3. **Servisleri kaynak olarak eklersiniz.** Artık projenin diğer kaynakları gibi ölçümleri, logları, bulguları ve sorguları olur.

## Müşteri nelere izin verebilir

| İzin | Ne yapabilirsiniz | Bilinmesi gereken |
|---|---|---|
| `observe` | Servisleri, sunucunun işlemcisini, belleğini ve disklerini, veritabanı boyutlarını, bağlantıları, kilitleri ve istatistikleri görmek | Her zaman dahildir; geri alınırsa diğer izinler de geri alınır. Çalışan ve yavaş sorguların metni de buna girer; bu metinlerde değerler bulunabilir |
| `logs` | Ürünün servislerinin yazdıklarını okumak | Satırlar olduğu gibi iletilir |
| `config` | Ürünün önündeki web sunucusunun yapılandırmasını okumak; o kaynağın sayfası ve güvenlik kontrolleri bunu kullanır | Parolalar, anahtarlar ve token'lar daha müşterinin sunucusundayken çıkarılır. Eski bir betikle açılmış erişimde bu izin, müşteri verene kadar yoktur |
| `data` | PostgreSQL, ClickHouse, Redis ve NATS'e yalnızca okuyabilen sorular sormak | Hiçbir şey yazılamaz. Veritabanının kendi kullanıcılarını ve parolalarını tuttuğu tablolar kapalı kalır |
| `export` | Yedek ve veritabanı dökümü almak | Kopya, müşterinin sunucusundan dışarı çıkar |
| `operate` | Ürünün servislerini yeniden başlatmak, durdurmak ve başlatmak | Hiçbir şey oluşturulamaz ya da silinemez. Bir Docker stack'inin servisleri yalnızca yeniden başlatılabilir |
| `settings` | Ürünün ayarlarını değiştirmek | Değerler yazılabilir ama asla geri okunamaz |
| `commands` | Ürününüzle birlikte gelen komutları çalıştırmak | Yalnızca o komutlar ve yalnızca kabul ettikleri değerlerle |
| `assistant` | Diğer izinlerin kapsamındakileri Claude'a okutmak | Okudukları Anthropic'e gider. Claude yalnızca okur: yeniden başlatamaz, ayar değiştiremez, komut çalıştıramaz, kopya alamaz |

Müşteri tek tek servisleri de gizleyebilir. Gizli bir servis, başka neye izin verilmiş olursa olsun hiçbir yerde görünmez.

### Konsol

Daha fazlasını gerektiren bir sorunda müşteri konsolu belirli bir süre için, en çok sekiz saatliğine açabilir:

```bash
sudo sh onprem.sh access console 2h
```

Konsol açıkken **On-prem** alanında **Yapılandır** düzeyi olan biri, ürünün konteynerlerinin içinde her komutu çalıştırabilir. Veri değiştirmek ve konteynerin çalıştığı değerleri görmek de buna dahildir; bu yüzden sunucu, açmadan önce müşteriye bir kez daha sorar. Her komut hem sunucudaki kayda hem de wizmoni'nin denetim kaydına yazılır. Claude konsolu kullanamaz; systemd servislerinin de konsolu yoktur.

## Müşterinin sunucusunda

`sudo sh onprem.sh access` şu an nelere izin verildiğini ve bunun nasıl değiştirileceğini gösterir. Değişiklik birkaç saniye içinde geçerli olur.

| Komut | Ne yapar |
|---|---|
| `access` | Bağlantıyı, izinleri, bitiş tarihini ve kontrol kodunu gösterir |
| `access enable --allow observe,logs --until 90d` | Erişimi açar; seçenekler yazılmazsa sorar |
| `access allow data`, `access deny data` | Bir izin ekler ya da geri alır |
| `access until 2027-03-31` | Bitiş tarihini değiştirir. `30d` ve `never` de yazılabilir |
| `access hide orders-db`, `access show orders-db` | Bir servisi gizler ya da yeniden gösterir |
| `access console 2h`, `access console off` | Konsolu bir süreliğine açar ya da kapatır |
| `access pause`, `access resume` | Bağlantıyı keser; aynı izinlerle yeniden açar |
| `access disable` | Erişimi kapatır ve ajanı kaldırır |
| `access log 50` | Kaydın son 50 satırını gösterir |

Ajan, sunucuda zaten var olan HTTPS bağlantısını kullanır; arada bir proxy varsa o da onun üzerinden çıkar. Ayrıca şunlar gerekir:

| | Sunucuda ne gerekir |
|---|---|
| Ajan konteynerdeyse | Docker Hub'daki resmî `node` imajı. İndirilemezse ürününüzün, içinde Node.js 20 ya da daha yenisi olan bir imajı da olur; hangisi olacağını ürününüz belirtebilir ([Ürününüzü hazırlamak](#ürününüzü-hazırlamak)) |
| Ajan systemd servisiyse | Kurulu ya da ürünün klasöründe `access/node` dosyası olarak duran Node.js 20 veya daha yenisi |
| Ayarlar ve komutlar için | systemd ya da cron |

### Erişim kaydı

Kayıt, ürünün klasöründeki `.onprem/access/out/access.log` dosyasıdır. Ne zaman, kimin, hangi servise tam olarak ne sorduğunu ve neyin reddedildiğini gösterir.

- Kişilerin ve Claude'un sorduğu her şey tam olarak yazılır; tek bir ifade için sınır 8.000 karakterdir.
- wizmoni'nin kendiliğinden yaptığı okumalar saat başına sayılır. Ne sordukları günde bir kez yazılır.
- Kayıt son 100 MB'ı tutar. Bir günde 20 MB'tan fazlası yazılacaksa ajan ertesi güne (UTC) kadar hiçbir şeye yanıt vermez; böylece kimse eski satırları kayıttan taşıramaz.
- Erişim kapatılınca kayıt `.onprem/log/access-<tarih>.log` dosyasına taşınır ve orada iki yıl kalır.

Aynı kaydı siz de **Erişim kaydı** düğmesiyle görürsünüz. O anda sunucudan okunur, wizmoni'de saklanmaz.

## Müşterinin sunucusuyla çalışmak

**Kaynak olarak ekle**, sunucuda çalışanları listeler:

| Sunucudaki | wizmoni'de |
|---|---|
| Sunucunun kendisi | Makine: işlemcisi, belleği, diskleri ve ürünün servisleri |
| PostgreSQL, ClickHouse, Redis, NATS | O türde bir kaynak |
| nginx, Traefik, Caddy, HAProxy, Envoy, Apache | Web sunucusu / proxy; trafiği erişim logundan okunur |
| Next.js ya da React uygulaması gibi bir site | Web uygulaması |
| ZITADEL | ZITADEL sunucusu; bulunamazsa kullanıcıların giriş yaptığı adresi yazın |
| İsteklere yanıt veren bir servis | API |
| Diğer servisler | Worker |

wizmoni bunları imajından, ayarlarından, adından ve portlarından tanır, nedenini söyler ve eklemeden önce türü değiştirmenize izin verir ([Türü tanımak ve değiştirmek](03-projects-resources.md#türü-tanımak-ve-değiştirmek)). Yalnızca diğerlerini hazırlayan ya da kontrol eden konteynerler yardımcı olarak işaretlenir ve seçili gelmez. İmajları ve portları ajan bildirir. 0.1.0-beta.19 öncesinden kalan bir ajan bunları bildirmez; sunucudaki betik güncellenene kadar wizmoni adlara bakar.

Sunucunun sayfası her konteyneri ya da systemd servisini durumu, kendi sınırlarının yanında işlemci ve bellek kullanımı, portları, yeniden başlamaları ve neden durduğuyla listeler: çıkış kodu, belleğin yetmemesi ya da Docker'ın verdiği hata. **Uzaktan erişim** sekmesi bir servisin kaç kopyasının çalıştığını söyler; örneğin *3 kopyasından 2 tanesi çalışıyor*. Sınırlar, portlar ve nedenler ajanın 1.2.0 sürümünü gerektirir; daha eskisinde sekme bunu belirtir ve [sunucudaki betiğin](43-onprem.md#betiği-güncel-tutmak) değiştirilmesi gerekir.

Sayfaları, bulguları, sorguları, logları, kontrolleri ve yedekleri kendi kaynaklarınızdakiyle aynıdır. Farklı olanlar şunlardır:

- **Parola girilmez.** Veritabanlarına sunucudaki ajan bağlanır; wizmoni bunun hangi parolayla olduğunu hiç görmez.
- **Yeniden başlatırsınız ama ölçeklemezsiniz.** Kaç instance çalışacağı müşterinin sunucusunda belirlenir. Yeniden başlatma, durdurma ve başlatma **Uzaktan erişim** sekmesindedir.
- **İzin verilmeyen şey açıklanır.** Bir izin eksikse sayfa bunu söyler.
- **Yanıt süreleri ajandan geçen yolu da içerir.**
- **Bağlantının kopması kesinti sayılmaz.** Sunucu bağlı değilken kaynakları bilinen son durumlarıyla görünür ve durum sayfasında da "bilinmiyor" sayılır. Her kaynak için ayrı bulgu yerine, 15 dakika sonra tek bir bildirim gelir.

`export` izni varsa yedekleme her zamanki gibi çalışır; kopya sizin yedek hedefinize gider.

### Ayarlar

**İşletim → Ortamlar** altında bir ortama **Müşteri sunucusu** türünde bir hedef ekleyin ([Hedefler](41-environments-secrets.md#hedefler)). Gönderim şöyle ilerler:

1. wizmoni yalnızca değişen adları ve değerleri gönderir. Diğer değerleri okuyamaz; yalnızca adlarını ve bir değerin hâlâ kendi gönderdiği değer olup olmadığını öğrenir.
2. Sunucudaki betik; servislerin ortam değişkenleri, sınırları, dışarı açılan portları ve instance sayısı dışında bir şeyin değişmeyeceğini denetler. Bir imajı, komutu, klasörü ya da yetkiyi değiştirecek ayar reddedilir. Bu karşılaştırma yalnızca Docker Compose ile yapılabilir; diğer ürünlerde nelerin kapalı kalacağını [profilinizdeki](#ürününüzü-hazırlamak) `settings.fixed` belirler.
3. Eski ayarları saklar, yenilerini yazar ve değişen servisleri yeniden başlatır.
4. Bir servis üç dakika içinde sağlıklı olmazsa, bir dakika boyunca sağlıksız olduğunu bildirirse ya da ürünün sağlık adresi yanıt vermez olursa eski ayarlar kendiliğinden geri gelir.

### Komutlar

**Komut çalıştır**, ürününüzün komutlarını listeler, gereken değerleri sorar ve çıktıyı gösterir. Pencereyi kapatsanız da komut çalışmaya devam eder.

## Claude ne görür

`assistant` izni yoksa bu sunucunun kaynaklarıyla ilgili hiçbir şey Claude'a gönderilmez: bağlamında yer almazlar ve araçları onlara ulaşamaz. İzin varsa Claude, müşterinin izin verdiklerini hem sohbetlerde hem otomatik analizlerde okur; kayıtta istekleri **Yapay zekâ asistanı** olarak görünür.

## Sunucu nasıl korunur

- **Bağlantı.** Ajan ile wizmoni, HTTPS'in içinde bir de kendi anahtarlarıyla şifreleme yapar (Noise KK). Yolda HTTPS'i açan bir proxy içeriği ne okuyabilir ne değiştirebilir. Kontrol kodu tam olarak bu iki anahtara aittir.
- **Ajan kod kabul etmez.** Bağlantıdan gönderilen hiçbir şey ajanı değiştiremez. Sunucudaki betik ajanı yalnızca dosyasının özeti (hash) kendi bildiğiyle aynıysa başlatır. Betiğin kendisi de yalnızca imzalı bir sürümle ya da biri onu sunucuda yenilerse değişir.
- **Sunucuda çok az şey yapabilir.** Konteyneri salt okunurdur; yetkisi ve açık portu yoktur, en fazla 384 MB bellek kullanır. systemd servisi olarak da aynı sınırlarla çalışır: sunucunun dosyalarını yalnızca okuyabilir, ek yetkisi (capability) yoktur. Yalnızca kendi kaydını ve ayarlarla komutların görevlerini yazar.
- **Parolalar sunucuda kalır.** Ajan PostgreSQL'de yalnızca okuyabilen iki kullanıcı oluşturur: `onprem_access` ve `onprem_access_data`. Erişim duraklatıldığında, kapatıldığında ya da süresi dolduğunda bu kullanıcılar silinir. Diğer veritabanlarında servisin zaten var olan girişini kullanır ve yalnızca okuyan istekleri geçirir. wizmoni bu parolaların hiçbirini almaz.
- **Her ifade denetlenir**, hem de wizmoni'de değil ajanda: yalnızca okuyan ifadeler geçer; dosyalara ya da başka sunuculara ulaşan fonksiyonlar geçmez; Redis ve NATS'in yalnızca bilinen komutları, Docker'ın ve systemd'nin yalnızca ürüne ait servisleri kullanılabilir. Bunların yanıtlarında ortam değişkenlerinin değerleri ve komut satırları maskelenir. Bir konteynerin dosyalarından yalnızca bilinen web sunucularının yapılandırma klasörleri, `config` izniyle okunabilir; oradaki özel anahtarlar ve parola dosyaları hiç gönderilmez.
- **Ayarları ve komutları** sunucudaki betik uygular ve izni bir kez daha denetler. Yeni değerler onu diskte değil, sunucunun belleğinde (`/run`) bekler; sonrasında nerede saklanacakları ürününüze bağlıdır.

wizmoni, bağlantıdaki kendi anahtarını (şifreli olarak), servislerin adlarını ve nelere izin verildiğini saklar. Ölçümler diğer kaynaklardaki gibi saklanır; veriler, log satırları ve erişim kaydı saklanmaz.

### Neyin sözünü vermez

- Ajan, Docker'ın soketini ya da systemd'yi kullanmak zorundadır; bunları yöneten sunucuyu da yönetir. Kod kabul etmemesinin, kendi başına program başlatmamasının ve özetiyle denetlenmesinin nedeni budur.
- Kayıt sunucuda tutulduğu için ne yapıldığı kesindir. Kimin yaptığı ise wizmoni'nin bildirdiği addır.
- `assistant` izni Claude'u sunucunun kaynaklarından uzak tutar. Verileri okuyabilen bir kişinin onları başka yere kopyalamasını engelleyemez.
- Ürününüz kişisel verileri loglara yazıyorsa loglarda onlar da görünür.

## Ürününüzü hazırlamak

Erişim, hazırlık yapmadan da çalışır: betik [ürüne nelerin ait olduğunu](43-onprem.md#ürün-nasıl-çalışıyor) bilir; veritabanları imajlarından ya da systemd servislerinin adlarından tanınır. Sürümünüze koyacağınız `access/profile.json` dosyası ise servislere anlaşılır adlar verir; sağlık adreslerini, komutları ve ayar kurallarını ekler:

```json
{
  "services": [
    { "name": "orders-db", "title": "Sipariş veritabanı", "type": "postgres" },
    { "name": "cache", "title": "Önbellek", "type": "redis", "password": "${CACHE_PASSWORD}" },
    { "name": "orders-api", "title": "Sipariş API'si", "type": "app", "http": [{ "port": 8080, "paths": ["/health"] }] },
    { "name": "mailer", "hidden": true }
  ],
  "commands": [
    {
      "name": "reindex",
      "title": "Arama dizinini yeniden oluştur",
      "note": "Yaklaşık beş dakika sürer.",
      "run": "scripts/reindex.sh",
      "seconds": 900,
      "args": [{ "name": "customer", "pattern": "[0-9]{1,8}", "hint": "Müşteri numarası" }]
    }
  ],
  "settings": { "fixed": ["IMAGE_TAG"] },
  "imageOf": "orders-api"
}
```

| Alan | Anlamı |
|---|---|
| `services` | `name`, servisin **Uzaktan erişim** sekmesinde görünen adıdır: Compose dosyasındaki ya da stack'teki servis, konteyner veya `.service` eki olmadan systemd servisi. Başka bir `name` verirseniz servisin kendisini `container` alanına yazın. `type`: `postgres`, `clickhouse`, `redis`, `nats` ya da `app` |
| `port`, `monitor`, `host` | Alışılmışın dışındaki port, NATS'in izleme portu ve Docker'da çalışmayan bir servisin adresi |
| `http` | Bir `app` servisinin GET ile sorulabilecek portları ve adresleri. `*` ile biten adres, altındaki her şeyi kapsar. Servise `localhost` adıyla sorulur; `port` yanına yazılan `hostname` başka bir ad verir |
| `open` | Denetlenmeden geçirilen portlar; örneğin insanların zaten giriş yaptığı bir web sayfası için `[443]` |
| `hidden` | Müşteri neye izin verirse versin size gösterilmez |
| `data` | `false` yazılırsa servisin içeriği, müşteri neye izin verirse versin sunucuda kalır. Durumunu görürsünüz; içeriği okunmaz ve kopyalanmaz. Konsol bu kuralın dışındadır |
| `user`, `password`, `database`, `token` | Kendisi bulamadığında ajanın nasıl bağlanacağı. `${NAME}`, konteynerin ya da `from` alanında adı verilen servisin ortam değişkenlerinden alınır |
| `role` | `"given"` yazılırsa PostgreSQL'e verilen kullanıcıyla bağlanılır, yeni kullanıcı oluşturulmaz |
| `commands` | Sürümdeki bir betik, en fazla ne kadar çalışacağı ve her değerin tam olarak uyması gereken kalıp |
| `settings.fixed` | Yalnızca sunucuda değiştirilebilen ayarların adları |
| `settings.structural` | Ortam değişkenlerinden fazlasını değiştirebilecek ayarların adları; örneğin komut satırında verilen bir parola |
| `settings.compose` | Ürün Docker'da ama Compose olmadan çalışıyorsa `false`. Ayarlar o zaman karşılaştırma yapılmadan yazılır; değişmemesi gerekenleri `settings.fixed` ile belirtin |
| `settings.script`, `settings.restart` | Ayarlar `.env` dosyasında değilse kendi betikleriniz: ilki `read` ile ayarları yazdırır, `write` ile yeni metnin tamamını alır; ikincisi servisleri yeniden başlatır. `write` kabul etmezse yazdırdığı ilk satırı neden olarak görürsünüz |
| `image`, `imageOf` | Ajan için Node.js 20 ya da daha yenisini içeren bir imaj veya imajı kullanılacak servis. Böylece hiçbir şey indirilmesi gerekmez |

Adı yazılmayan servisler de müşterinin izin verdiği kadarıyla görünür.

Bir sürümle [betiğin yenisini](43-onprem.md#betiği-güncel-tutmak) gönderiyorsanız ona ait ajanı da yanına koyun. Betik yalnızca birlikte hazırlandığı ajanı kabul eder; böylece wizmoni'yi güncelleseniz bile ikisi her zaman birbirine uyar:

```bash
curl -fsSL https://updates.example.com/api/onprem/tool/server/onprem.sh --create-dirs -o deploy/onprem.sh
curl -fsSL https://updates.example.com/api/onprem/tool/onprem-access.mjs --create-dirs -o deploy/access/agent.mjs
```

Bu dosya yoksa sunucu ajanı wizmoni'den indirir.

## Kim ne yapabilir

| On-prem düzeyi | Uzaktan erişimde |
|---|---|
| Görüntüle | Servisleri, izin verilenleri ve erişim kaydını görür |
| İşlem yap | Servisleri yeniden başlatır, durdurur, başlatır ve komut çalıştırır; Kaynaklar alanında **Yapılandır** düzeyi de varsa kaynak ekler |
| Yapılandır | Kontrol kodunu onaylar, erişimi kapatır, konsolu kullanır |

Bir kaynakla yaptığınız işler kendi alanına bağlıdır ([Roller](12-settings-security.md#roller-ve-izinler)): ölçümler, loglar ve sorgular Kaynaklar'a, kopyalar Yedekler'e, ayarlar Ortamlar ile Gizli değerler'e. Sunucuyu değiştiren her şey denetim kaydına yazılır.

Erişimi siz de sonlandırabilirsiniz: **Erişimi kapat** bağlantıyı hemen keser, yenisini yalnızca müşteri açabilir. Eklediğiniz kaynaklar geçmişleriyle birlikte kalır.

## Bir şey ters giderse

| Ne görüyorsunuz | Ne yapmalı |
|---|---|
| **Onay bekliyor** | Kodu müşteriyle karşılaştırıp onaylayın |
| **Yanıt vermiyor** | Sunucuda `access`, ajanın neden bağlı olmadığını söyler; `access resume` onu yeniden başlatır |
| **Süresi doldu** | Müşteri `access until 90d` ile uzatır |
| *Reading the data is not allowed, only the state of the server.* | Müşteri `data` iznini vermemiş. `access allow data` ile verebilir |
| *Reading the configuration is not allowed on this server.* | Müşteri `config` iznini vermemiş. `access allow config` ile verebilir |
| *Only the environment, the limits and the ports of the services can be changed from outside.* | Ayar, Compose dosyasında başka bir yerde de kullanılıyor. Sunucuda değiştirin ya da ürününüzün `settings.structural` listesine yazın |
| *Bu ayarlar yalnızca müşterinin sunucusunda değiştirilebilir.* | Ürününüz onları `settings.fixed` ile sabitlemiş ya da üründen fazlasını etkilerler |
| *Servisler yeni ayarlarla sağlıklı çalışmadı, sunucu eski ayarlara geri döndü.* | Adı yanında yazan servise ve gönderdiğiniz değere bakın. Denemenin kaydı sunucuda, `.onprem/log` altındadır |
| *The product is not run by Docker Compose here, so this server cannot tell what a setting changes* | Ürününüzün profiline `"settings": { "compose": false }` ekleyin |
| *Sunucu ayarları uygularken yarıda kesildi.* | Sunucu o sırada kapanmış ya da yeniden başlamıştır. Karşılaştırıp bir daha gönderin; yeni değerler yazılmış olsa bile servisler bu kez onlarla başlatılır |
| *Ajan, bu betiğin tanıdığı ajan değil* | Sunucudaki betik, wizmoni'nizden eski. Oraya güncelini koyun ([Betiği güncel tutmak](43-onprem.md#betiği-güncel-tutmak)) |
| *Bu sunucuda Node.js 20 veya daha yenisi yok* | Kurun ya da programı ürünün klasörüne `access/node` olarak koyun |
| *bu sunucuda systemd yok* | Docker ve systemd yoksa uzaktan erişim açılamaz. Lisans ve sürümler yine çalışır |
| *olağan dışı çok istek geldiği için bugünlük doldu* | Neyin bu kadar çok istek gönderdiğine `access log` ile bakın. Yanıtlar ertesi gün sürer |
| *Burada systemd veya cron yok* | Bu sunucuda ayarlar ve komutlar çalışmaz; geri kalan her şey çalışır |

<!-- foot -->
← Önceki: [On-prem müşteriler](43-onprem.md) · [Dokümantasyon](README.md) · Sonraki: [Web sunucularını ve web uygulamalarını izlemek](45-web.md) →
<!-- /foot -->

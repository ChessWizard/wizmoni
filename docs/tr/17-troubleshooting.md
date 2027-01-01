<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/17-troubleshooting.md)
<!-- /nav -->

# Sorun giderme

## Bir NATS kaynağı kapalı görünüyor

**NATS sunucusu yanıt vermiyor** yalnızca sunucu tarafındaki, üç okumada doğrulanan hatalarda açılır: `ECONNREFUSED` (dinleyen yok: sunucuyu `-m <port>` ile başlat), zaman aşımı (sunucu ya da bir güvenlik duvarı düşürüyor) ya da başarısız bir `/healthz`. Yanlış bir host (`ENOTFOUND`) ya da bir TLS hatası bunun yerine **wizmoni NATS'i okuyamıyor** bulgusunu açar. wizmoni sunucusundan `curl http://<host>:8222/varz` ile kontrol et.

## "wizmoni … okuyamıyor"

Bu izleme bulguları bir şeyin durduğunu değil, wizmoni'nin onu gözden kaçırdığını söyler. Her biri nedeni söyler ve wizmoni'nin aldığı hatayı taşır; hiçbiri olay açmaz.

| Bulgu | Ne başarısız oldu | Neye bakılmalı |
|---|---|---|
| wizmoni NATS'i, Redis'i, ClickHouse'u ya da PostgreSQL'i okuyamıyor | Okuma wizmoni tarafında başarısız oldu: ad çözümlenmiyor, ağ ya da TLS hata veriyor ya da giriş reddediliyor | Adresi wizmoni'nin çalıştığı yerden aç; kaynaktaki kullanıcıyı, parolayı ve TLS ayarlarını kontrol et |
| wizmoni API'nin (ya da worker'ın) platformunu okuyamıyor | Platform okuması (Cloud Run Admin API, Kubernetes, Docker) başarısız oldu: `ENOTFOUND`, `ETIMEDOUT`, `run.services.get` gibi eksik bir izin | Kimlik bilgisi ve izinleri; servisin kendisi sorunsuz hizmet veriyor olabilir, bunu sağlık kontrolü ve trafiği söyler |
| Sağlık kontrolü başarısız | Sağlık kontrolü API trafiğe hizmet verirken, wizmoni tarafında ya da beklemediği bir yanıtla başarısız oluyor | API'deki sağlık adresi, yolu, başlıkları ve beklenen durum kodu |
| Sağlık kontrolü yavaş | Sağlık kontrolü zaman aşımına yakın yanıt veriyor ya da API arada yanıt verirken ara ara zaman aşımına uğruyor | API'nin kendi gecikmesi; yavaş bağımlılıkları bekleyen bir sağlık uç noktası; sağlık kontrolü zaman aşımı |
| wizmoni uç noktayı kontrol edemiyor | Kontrol adrese ulaşmadan (ad, ağ) başarısız oldu | wizmoni'nin çalıştığı yerden DNS ve ağ |
| wizmoni bir cluster üyesini okuyamıyor | Bir üyenin güncel okuması yok ama diğer üyeler onu hâlâ görüyor ya da durduğunu gösteren bir şey yok | Üyenin adresi, kimlik bilgileri ve TLS'i; çoğunlukta ayakta sayılmaya devam eder |
| wizmoni cluster'ı okuyamıyor | Hiçbir üye okunamadı | Üye listesi ve kimlik bilgileri |

Neden, birçok kaynağın aynı anda başarısız olduğunu söylüyorsa sorun büyük olasılıkla wizmoni'nin kendi ağı ya da DNS'idir: bulgular bilgi seviyesindedir ve kaynakların kendisi genellikle çalışır.

## Instance'lar bilinmiyor görünüyor

Bir pull consumer'ın istemcileri subject'lerden sayılamaz. Worker'ın **NATS bağlantı adını** (örneğin `order-worker-*`) NATS istemcilerinin bağlandığı `name` ile eşleşecek şekilde ayarla ya da platformunu bağla.

## Instance başına oran "alt sınır" diyor

Worker son toplamada meşgul değildi; hızı yapabileceği değil, gelen kadardı. Yoğun bir dönemi bekle, oranı yük testinden worker'da tanımla ya da gereken sayıyı bir üst sınır olarak oku.

## Bir yol altında nginx 404 dönüyor

wizmoni `/wizmoni` gibi bir yol altında çalışıyor ve bir ortam oluşturduktan ya da seçtikten sonra nginx'in kendi *404 Not Found* sayfası çıkıyor. 0.1.0-beta.20'den önceki sürümler orada yolu adrese yazmıyordu. Oluşturduğun ortam kaydedilmiştir: sürümü yükselt, o zamana kadar da **Ortamlar**'ı menüden yeniden aç ya da yolu adrese geri yaz (`https://ornek.com/wizmoni/p/...`).

Bir wizmoni sayfası güncellemeden sonra da nginx'in 404 sayfasıyla bitiyorsa nginx, yolun altındaki her şeyi iletmiyor ya da yolu atarak iletiyordur. `location` bloklarını [Bir yol altında, nginx arkasında](15-docker.md#bir-yol-altında-nginx-arkasında) bölümündekilerle karşılaştır: `proxy_pass http://127.0.0.1:3200;` portla biter, sonunda `/` yoktur.

## Bulgular sürekli açılıp çözülüyor

Bir değer bir eşiğin üzerinde gidip geliyor. **İçgörüler → Kurallar** altında kuralın parametrelerini proje için yükselt ya da düşür, kuralın doğrulamasını uzat (**Açmadan önce doğrula** altında **Okuma** ve **Dakika**) ya da kaynağın aralığını uzat. Sürekli geri gelen bir bulgu çoğaltılmaz, yeniden açılır: **N kez geri geldi** dönüşleri sayar. Bilinen bir durumdan hiçbir şey silmeden haberdar olmayı bırakmak için onu kötüleşene kadar ya da belirli bir süre **Arşivle**.

## Slack gönderimi başarısız

Kanal nedeni gösterir. `fetch failed: ENOTFOUND` ya da `ECONNREFUSED`, sunucunun Slack'e erişemediğini; `Slack answered 404`, webhook'un kaldırıldığını gösterir. Yalnızca `https` URL'leri kabul edilir.

## Claude Code motoru kullanılamıyor

Ayarlar nedeni gösterir. `spawn ENOEXEC` genellikle `PATH`'teki `claude`'un, native binary'si olmayan npm paketinin yer tutucusu olduğu anlamına gelir: Claude Code'u yeniden kur ya da `CLAUDE_BIN`'i çalışan bir `claude`'a ayarla. CLI, wizmoni'nin çalıştığı kullanıcı için oturum açmış olmalı; `claude auth status` bunu söyler ve açık değilse Ayarlar *oturum kapalı* der.

## Eşleştirilmiş bir makine çevrimdışı görünüyor

Ajan çalışmıyor ya da wizmoni'ye ulaşamıyor. `node ~/.wizmoni-agent/wizmoni-agent.mjs status` ne gördüğünü söyler. 401, makinenin kaldırıldığı anlamına gelir: yeniden eşleştir. 409, wizmoni'nin daha yeni bir protokol konuştuğu anlamına gelir: `update` çalıştır, sonra ajanı yeniden başlat.

## "Your machine did not pick up the request" hatası

Makine çevrimiçi görünüyordu ama 45 saniye içinde hiçbir işi almadı: ajan durmuş ya da kilidi ikinci bir kopya tutuyor. `run` ile yeniden başlat; `service` onu çalışır tutan bir tanım yazdırır.

## Makinemdeki Claude Code'un oturumu kapalı

Makine kartı ve `status` *oturum kapalı* der. O makinede `claude auth login` çalıştır. `status` giriş yaptığından farklı bir `claude` gösteriyorsa onu `use claude <yol>` ile sabitle.

## Bir SFTP hedefi başarısız

`Host key verification failed` — sunucu saklananlardan farklı bir anahtar gösteriyor: parmak izini karşılaştır (sunucuda `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`) ve anahtarları yalnızca gerçekten değiştiyse yeniden oku. `Permission denied (publickey)` — anahtarın açık yarısı kullanıcının `authorized_keys` dosyasında değil ya da saklanan anahtarın bir parolası var. Doğrulama hatası dosyanın adını ve bulunan boyutları söyler.

## Bir endpoint kapalı görünüyor ama tarayıcıda yanıt veriyor

Beklenen durumu (yönlendirmeler 3xx'tir), gövde metnini, tarayıcının güvenip wizmoni sunucusunun güvenmediği özel bir CA'yı ve tarayıcının kullandığı bir vekili karşılaştır. Formdaki **Bağlantıyı test et** tam nedeni gösterir.

## Kubernetes çağrıları başarısız

`403` eksik izni adlandırır; [Bulut ve şirket içi](18-environments.md) sayfasındaki rolle karşılaştır. Kullanımın boş olması `metrics-server`'ın kurulu olmadığı anlamına gelir. Küme dışında `kubectl create token` ile yapılan bir token'ın süresi dolar: yenisini yap ya da bir servis hesabı token secret'ı kullan.

## API anahtarı testi başarısız

Anahtarı ve Ayarlar'daki modelin o anahtar için mevcut olduğunu kontrol et. Test yalnızca modelin bilgilerini okur ve token harcamaz.

## Stream yedeği başarısız

`nats is not on PATH` — CLI'ı kur ya da `NATS_BIN`'i ayarla. NATS kaynağında istemci URL'inin olmaması ya da yanlış kimlik bilgileri de başarısız olmasına yol açar; çalışmanın logu gizli bilgileri maskelenmiş komutu gösterir.

## Bir PostgreSQL kaynağı az oturum ya da hiç sorgu göstermiyor

`pg_monitor` (ya da süper kullanıcı) olmadan sunucu diğer kullanıcıların sorgularını ve bazı istatistikleri gizler: `GRANT pg_monitor TO wizmoni;`; **Bağlantıyı test et** bunu doğrular. En pahalı sorgular için `pg_stat_statements` `shared_preload_libraries` içinde olmalı (yeniden başlatma ister) ve wizmoni'nin bağlandığı veritabanında `CREATE EXTENSION pg_stat_statements;` çalıştırılmalıdır. `no pg_hba.conf entry` hatası sunucunun wizmoni'nin adresini içeri almadığını; `SSL off` ya da `does not support SSL` SSL modunun sunucunun sunmadığı TLS'i istediğini gösterir.

## Bir PostgreSQL dökümü başarısız

`pg_dump is not installed` — wizmoni sunucusuna PostgreSQL istemcisini kur ya da `PG_DUMP_BIN`'i ayarla. `server version mismatch` — istemci sunucudan eski: `PG_DUMP_BIN` ve `PG_DUMPALL_BIN`'i sunucunun ana sürümünde ya da daha yeni bir istemciye ayarla; kuru çalıştırma iki sürümü de gösterir. `permission denied for table …` — kullanıcının döktüğü her tabloda `SELECT` yetkisi ya da `pg_read_all_data` gibi bir rolü olmalı. `could not obtain lock on relation` — başka bir oturum bir tabloda bir dakikadan uzun süre özel bir kilit tuttu; o bitince yeniden çalıştır.

## Google Cloud çağrıları başarısız

**Proje ayarları → Kimlik bilgileri → Test et**, bir token alınıp alınamadığını gösterir. Bir 403, eksik izni adlandırır: Cloud Run `run.services.get` ve `run.services.update` (ya da worker pool karşılıkları), metrikler `monitoring.timeSeries.list`, snapshot'lar Compute Engine disk ve snapshot izinleri, Cloud Storage hedefleri bucket üzerinde nesne oluşturma ve silme ister. Kullanıcı kimlik bilgileri ayrıca bir kota projesi ister.

## AWS çağrıları başarısız

wizmoni AWS'in kendi kodunu ve mesajını gösterir. Bağlantıdaki **Gereken yetkiler**, yapabildiği her şey için ilkeyi yazar ([Google Cloud, AWS ve Azure](48-clouds.md#bağlantının-ihtiyaç-duyduğu-yetkiler)).

| Ne görüyorsun | Ne demek | Ne yapmalı |
|---|---|---|
| `AccessDenied`, `AccessDeniedException`, `UnauthorizedOperation` | İlkede bir eylem eksik; mesaj onu adlandırır | Eylemi ilkeye ekle |
| `sts:AssumeRole` için `AccessDenied` | Rol, bağlantının kullanıcısına güvenmiyor ya da harici kimlik farklı | Rolün güven ilkesini düzelt |
| `InvalidClientTokenId`, `UnrecognizedClientException`, `AuthFailure`, `SignatureDoesNotMatch` | Erişim anahtarı yanlış, kapatılmış ya da silinmiş | Geçerli bir anahtar gir |
| `RequestExpired`, `RequestTimeTooSkewed` | wizmoni'nin çalıştığı makinenin saati yanlış | Saati ayarla, örneğin NTP ile |
| `No AWS credential was found here` | Makinenin rolü yok ya da EC2 üzerindeki bir container metadata servisine ulaşamıyor | Bir rol bağla. EC2 üzerindeki bir container için instance metadata servisinin hop limit değerini 2 yap |
| Kaynak var ama bulunamıyor | Başka bir bölgede ya da kümede | Kaynaktaki bölgeyi ve kümeyi düzelt |

## Azure çağrıları başarısız

| Ne görüyorsun | Ne demek | Ne yapmalı |
|---|---|---|
| `AuthorizationFailed` | Rolde bir eylem eksik; mesaj onu adlandırır | Uygulamaya ya da kimliğe **Gereken yetkiler**'in yazdığı rolü ver. Azure'un bunu uygulaması 10 dakikayı bulabilir |
| `AADSTS7000215` | İstemci gizli anahtarı yanlış | Anahtarın kimliğini değil *değerini* gir |
| `AADSTS7000222` | İstemci gizli anahtarının süresi dolmuş | Microsoft Entra ID'de yenisini oluştur ya da sertifika kullan |
| `AADSTS700016`, `AADSTS90002` | Uygulama ya da dizin bulunamadı | Uygulama kimliğini ve dizin (kiracı) kimliğini düzelt |
| `SubscriptionNotFound` ya da boş bir liste | Uygulamanın abonelikte rolü yok | Orada bir rol ata |
| `No Azure credential was found here` | Makinenin yönetilen kimliği yok | Bir tane aç ya da bir uygulama kullan |

## Saklanan gizli bilgiler okunamıyor

`AUTH_SECRET` değişmiş. Eski değeri geri getir ya da gizli bilgileri yeniden gir.

## Metrik geçmişi bir hata gösteriyor

**Ayarlar → Metrik geçmişi**, başarısız olan işi ve veritabanının verdiği nedeni gösterir. `permission denied for schema`, veritabanı kullanıcısının `wizmoni_metrics` şemasını ya da bölümlerini oluşturamadığı anlamına gelir; kullanıcıya veritabanında `CREATE` yetkisi ver. Sürekli başarısız olan bir özetleme, başarılı olana kadar ham kayıtları saklamadan alıkoyar ve ham katman büyür; nedeni düzelttiğinde özetleme kendiliğinden yetişir.

## Uzun bir grafik boş ya da geç başlıyor

Saatlik özetler ilk tamamlanan saatle, dakikalık özetler ilk toplamalardan birkaç dakika sonra başlar. O zamana kadar grafiğin en yeni kısmı daha ayrıntılı katmanlardan gelir; konsolun toplama yapmadığı zamanın geçmişi ise yoktur. Bir katmanın saklama süresi de gösterebileceği aralığı sınırlar.

## Geliştirme: sayfa sürekli yenileniyor

`next.config.ts` içinde `experimental.mcpServer: false` ayarını koru; bkz. [wizmoni üzerinde çalışmak](14-development.md).

## Geliştirme: kurallarda ya da flow'larda yapılan değişiklik etkisiz

Arka plan işleri başladıkları kodla çalışmaya devam eder. `npm run dev`'i yeniden başlat.

<!-- foot -->
← Önceki: [Veri nerede tutulur](16-data.md) · [Dokümantasyon](README.md) · Sonraki: [Bulut ve şirket içi](18-environments.md) →
<!-- /foot -->

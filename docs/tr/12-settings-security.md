<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/12-settings-security.md)
<!-- /nav -->

# Ayarlar, kişiler ve güvenlik

Kim neyi yapabilir, konsol çapındaki ayarlar neleri tutar ve gizli bilgiler, oturumlar ve eşleştirilmiş makineler nasıl korunur.

## Roller

| Rol | Yapabilir |
|---|---|
| İzleyici | Her ekranı okur |
| Operatör | Ayrıca bulguları onaylar, flow ve yedek çalıştırır, worker ölçekler, Claude'a sorar, logları ve Explorer'daki içerikleri (mesajlar, anahtarlar, SQL, sorgu metinleri) okur, trafik dağılımlarını ve rollout'ları değiştirir, sertifika yeniler |
| Yönetici | Ayrıca projeleri, kaynakları ve cluster'ları, ilişkileri (bir cluster'a taşımayı da), kaydedilen harita yerleşimini, kuralları, flow'ları, yedekleri, kanalları, kimlik bilgilerini, ayarları — ve kişileri değiştirir |
| Sahip | Yönetici gibidir; kaldırılamaz ve rolü düşürülemez |

Yöneticiler **Ayarlar → Kişiler** altında bir rol ve ilk şifreyle kişi ekler, kendi rollerine kadar rol verir (asla sahip değil), hesapları devre dışı bırakır (bu oturumlarını kapatır) ve yeni şifre belirler. Herkes kendi şifresini **Hesabım** altında değiştirebilir. Şifreler en az 10 karakterdir ve scrypt ile saklanır.

## Konsol ayarları

**Ayarlar** sekmelere ayrılmıştır; herkes rolünün izin verdiklerini görür.

- **Genel** — kapasite tahminlerinin hedeflediği kullanım (%70), bildirimlerin ne kadar tutulacağı ve **marka**: konsolun adı, açıklaması, logosu ve favicon'u; bilgisayarından sürükleyip bırakılır ya da seçilir (PNG, JPEG, WebP, SVG ya da ICO, en fazla 1 MB) ve başka bir yerden bağlanmak yerine wizmoni'nin veri klasöründe (container'da `/data`) saklanır; kenar çubuğunda, giriş sayfasında ve tarayıcı sekmesinde gösterilir.
- **Kişiler** (yöneticiler) — hesaplar ve rolleri ile **davetler**: bir yönetici adres, ad ve rol girer ve yedi gün boyunca bir kez çalışan, o hesabı kendi şifresiyle kurmaya yarayan bir bağlantı alır. Aynı adrese yeni bir davet eskisinin yerini alır; her biri geri çekilebilir. Hesaplar ilk şifreyle de oluşturulabilir, devre dışı bırakılabilir (oturumları biter) ya da yeni şifre verilebilir.
- **Claude asistanı** — her kapsamın (sohbet, isteğe bağlı analiz, otomatik analiz, periyodik inceleme) motoru, modeli ve eforu, arka plan kapsamlarının ne zaman çalıştığı, sunucu tarafı yedek model ve API anahtarı. Bkz. [Claude asistanı](11-assistant.md).
- **Makinelerim** — herkesin kendisi için Claude Code çalıştıran eşleşmiş bilgisayarları.
- **Veri** — her toplamanın, dakikalık ve saatlik özetlerin ne kadar tutulacağı ve metrik deposunun içeriği. Bkz. [Veri nerede tutulur](16-data.md).
- **Hesabım** — ad ve şifre ile **tema** (açık, koyu ya da sistemin) ve **dil**. Tema ve dil tarayıcıya aittir: yalnızca o tarayıcıda saklanır ve başka hiç kimse için bir şey değiştirmez.

## Gizli bilgiler

`AUTH_SECRET` oturum çerezlerini imzalar ve saklanan her gizli bilgiyi AES-256-GCM ile şifreler: NATS token'ları, şifreleri, NKey seed'leri ve `.creds` dosyaları, TLS özel anahtarları, Kubernetes token'ları, endpoint kimlik bilgileri, SFTP özel anahtarları ve yedek parolaları, Google Cloud anahtar dosyaları, Slack webhook URL'leri ve Anthropic API anahtarı. Gizli bilgiler tarayıcıya asla geri gönderilmez; formlar birinin saklı olduğunu gösterir ve alan boş bırakılırsa onu korur. `AUTH_SECRET`'ı veritabanıyla birlikte yedekle: o olmadan saklanan gizli bilgiler okunamaz.

## Eşleştirilmiş makineler

Eşleştirme kodu sekiz karakterdir, tek kullanımlıktır ve on dakika geçerlidir; makineye, wizmoni'nin yalnızca HMAC'ini sakladığı bir token kazandırır. Bir makine yalnızca kendi işlerini alıp yanıtlayabilir, `claude` dışında hiçbir şey çalıştırmaz, o komut satırını kendisi kurar ve düzgün biçimli bir soru olmayan isteği reddeder (bkz. [Claude asistanı](11-assistant.md)). Makine kartındaki **Kaldır** token'ı anında iptal eder. Bir makinedeki konuşma yalnızca o makinenin sahibi için devam eder.

## Oturumlar

Oturumlar HTTP-only bir çerezde 14 gün sürer. wizmoni'yi bir reverse proxy arkasında HTTPS üzerinden sun ve `WIZMONI_SECURE_COOKIES=true` yap.

## wizmoni nereye bağlanır

Yalnızca senin yapılandırdıklarına: NATS, Redis, ClickHouse ve PostgreSQL sunucularına, endpoint'lerine ve sertifikası için her TLS adresine, kimlik bilgilerinin Google Cloud API'lerine (Cloud Run, Cloud Monitoring, Cloud Logging, Compute Engine, Memorystore, Cloud Storage, OAuth token uç noktası ya da metadata sunucusu), Kubernetes API sunucularına, Docker engine'lerine, SFTP sunucularına, Slack webhook'larına ve flow webhook'larına ve API motoru kullanılıyorsa Anthropic'e. Eşleştirilmiş makineler wizmoni'ye bağlanır, asla tersi değil. Telemetri yok.

## Denetim

Değişiklikler ve aksiyonlar — girişler, projeler, kaynaklar, cluster üyeleri, ilişkiler ve bir cluster'a taşınmaları, harita yerleşimi, kurallar, flow'lar, flow aksiyonları, yedek hedefleri, politikalar (açılıp kapanmaları da) ve çalışmalar, kanallar, kimlik bilgileri, ayarlar, kişiler, ölçekleme, trafik dağılımları, rollout'lar ve sertifika yenilemeleri — kimin yaptığıyla birlikte denetim kaydına yazılır. İçerik okumaları da öyle: mesajları, anahtarları ya da SQL sonuçlarını gösteren Explorer soruları ve her log okuması, asistan biri adına log okuduğunda da.

<!-- foot -->
← Önceki: [Claude asistanı](11-assistant.md) · [Dokümantasyon](README.md) · Sonraki: [Kodun düzeni](13-architecture.md) →
<!-- /foot -->

<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/46-zitadel.md)
<!-- /nav -->

# ZITADEL'i izlemek

**ZITADEL** kaynağı, kullanıcılarının giriş yaptığı kimlik sunucusunu izler: ayakta mı, kim giriyor, kim giremiyor, ne değişti ve kim değiştirdi, politikaları ne kadar sıkı ve listeleri event'lerinin ne kadar gerisinde. Hem kendi sunucularındaki ZITADEL ile hem ZITADEL Cloud ile çalışır.

| | Kendi sunucuların | ZITADEL Cloud |
|---|---|---|
| Erişilebilirlik ve yanıt süresi | Var; hazır olma kontrolüyle birlikte | Var |
| Girişler, event'ler, kullanıcılar, politikalar | Token ile | Token ile |
| İstekler, gecikme, bellek, veritabanı havuzu | Süreç ölçümlerinden | Görülmez |
| Loglar, konteyner ya da pod, yeniden başlatmalar | Docker ya da Kubernetes'ten | Görülmez |
| Veritabanı | Kendi PostgreSQL kaynağı olarak, aynı [grupta](#zitadel-ve-veritabanı) | Görülmez |

## Ayarlar

| Ayar | Anlamı |
|---|---|
| Nerede çalışıyor | **Kendi sunucumuzda** ya da **ZITADEL Cloud** |
| ZITADEL adresi | Kullanıcıların giriş yaptığı adres. ZITADEL'de tanımlı dış alan adı olmalıdır |
| Servis hesabı token'ı | wizmoni event'leri, kullanıcıları ve politikaları bununla okur. Yoksa yalnızca erişilebilirlik izlenir |
| İç adres | wizmoni ZITADEL'e proxy üzerinden değil doğrudan ulaşıyorsa. Dış alan adı yine gönderilir |
| Süreç ölçümlerini oku | `/debug/metrics` adresini okur. Proxy bu adresi kapatıyorsa kapat |
| Çalıştığı yer | Docker, Kubernetes, ECS, Container Apps, bir sanal makine (Compute Engine, EC2 ya da Azure) ya da diğer; logların ve konteyner durumunun nereden geleceğini belirler |

### Token

1. ZITADEL konsolunda **Users → Service Accounts** bölümünü aç ve wizmoni için bir hesap oluştur.
2. Instance ayarlarında bu hesabı **IAM Owner Viewer** rolüyle üye olarak ekle. Bu rol yalnızca okuyabilir. Export API ile yedek almak için **IAM Owner** gerekir.
3. Hesabı aç, **Personal Access Tokens** bölümünden bitiş tarihi olan bir token oluştur.
4. Token'ı kaynağa yapıştır. ZITADEL onu yalnızca bir kez gösterir; wizmoni şifreli saklar.

**Bağlantıyı test et** ZITADEL'in yanıt verip vermediğini, ölçümlerin okunup okunmadığını ve token'ın hangi instance'a ve sürüme ait olduğunu söyler. Token bazı bölümleri okuyamıyorsa sayfa bunları adıyla yazar; o sayılar boş kalır.

## Ekran

| Bölüm | Ne gösterir |
|---|---|
| Yanıt süresi, girişler, başarısız girişler, kullanıcılar | Dört ana sayı. Girişler, altlarında yazan süre içinde sayılır |
| Az önce olanlar | Konularına göre son event'ler: girişler, hatalı parolalar ve ikinci adımlar, kilitlenen hesaplar; kullanıcı, rol, anahtar ve politika değişiklikleri |
| Güvenlik ayarları | Politikalarda neyin daha sıkı olabileceği ve nedeni |
| Projeksiyonlar | ZITADEL'in event'lerinden kurduğu her liste: ne kadar geride, ne kadar event işliyor, hangi event'ler başarısız |
| Veritabanı havuzu | Sınıra göre kullanılan bağlantılar ve bağlantı bekleyen istekler |
| Ayrıntılar | Instance, alan adları, sertifika, yöneticiler, istekler, hata oranı, işlemci, bellek ve çalışma süresi |

ZITADEL her değişikliği önce event olarak yazar, listelerini de bu event'lerden kurar. Bu yüzden geride kalan bir projeksiyon, kaydedilmiş yeni bir kullanıcının ya da rolün neden henüz görünmediğini açıklar.

**Güvenlik ayarları** şunlara dikkat çeker: ikinci adımın zorunlu olmaması, hiç kilitlenmeyen hesaplar, kısa parolalar, herkese açık kayıt, bir kullanıcının var olup olmadığını söyleyen giriş sayfası, eksik e-posta sunucusu, başkası adına işlem yapma ve sayısı fazla olan instance yöneticileri.

## Bulgular

| Kural | İzlediği | Varsayılan |
|---|---|---|
| `zitadel.down` | ZITADEL'in yanıt vermemesi | Üst üste 3 kez |
| `zitadel.ready.failing` | Çalıştığı hâlde hizmet veremediğini söylemesi | — |
| `zitadel.discovery.failing` | Uygulamaların ilk okuduğu giriş yapılandırması | — |
| `zitadel.logins.failing` | 15 dakika içindeki başarısız girişler | 20 ve tüm denemelerin en az yarısı; 200'den sonra kritik |
| `zitadel.roles.changed` | 30 dakika içinde değişen roller, anahtarlar ya da token'lar | Bilgi |
| `zitadel.policies.weak` | Daha sıkı olabilecek politikalar | Bilgi |
| `zitadel.projections.behind` | En yavaş projeksiyonun gecikmesi | 1 dk uyarı, 10 dk kritik, 3 okuma |
| `zitadel.projections.failed` | Bir projeksiyonun işleyemediği event'ler | Herhangi biri |
| `zitadel.errors.high` | Sunucu hatasıyla biten isteklerin oranı | En az 50 istekte %2 uyarı, %10 kritik |
| `zitadel.latency.high` | Yanıt süresi | 2 sn uyarı, 8 sn kritik |
| `zitadel.pool.exhausted` | Kullanılan veritabanı bağlantıları | %80 uyarı, %95 kritik |
| `zitadel.api.unreadable` | Reddedilen token | — |
| `zitadel.restarts`, `zitadel.memory.high`, `zitadel.not_ready` | Konteyneri ya da pod'u | 2 yeniden başlatma; bellek sınırının %85'i ve %95'i |

Denenen parolalar geldikleri adreslerle birlikte **Güvenlik** altında da görünür: tek hesapta çok sayıda deneme, tek adresten birçok hesabın denenmesi, çok sayıda hatadan sonra başaran bir giriş, tekrar tekrar istenen ikinci adım ve birinin kendine verdiği roller ([Güvenlik](31-security.md#saldırılar)).

## Sorgu Gezgini

| Grup | Sorular |
|---|---|
| Event'ler ve denetim | **Giriş kayıtları**, **Girişi başarısız kullanıcılar**, **Denetim kaydı**, **Event store**, **Nesnenin geçmişi**, **Türe göre event'ler**, **Projeksiyonlar**, **Başarısız event'ler** |
| Kullanıcılar ve erişim | **Kullanıcılar**, **Tek kullanıcı**, **Yöneticiler**, **Anahtarlar ve token'lar**, **Oturumlar**, **Organizasyonlar**, **Projeler**, yönlendirme adresleri ve riskli yanlarıyla **Uygulamalar**, **Kimlik sağlayıcıları** |
| Sunucu | **Instance**, **Güvenlik politikaları** |
| Performans | **Süreç ölçümleri** |

**Event store** şimdiye kadar olan her şeyi saklar. Bir zaman aralığı, konu, event türü, nesne ya da kullanıcı seç; her satır kendi nesnesinin bütün geçmişine götürür. **Denetim kaydı** yalnızca değişiklikleri ve kimin yaptığını gösterir.

Kişileri, anahtarları, event'leri ya da ayarları gösteren sorular, veri gösteren sorguları çalıştırma yetkisi ister ve her çalıştırma denetim kaydına yazılır. İstemci sırları, sağlayıcı sırları ve e-posta parolası hiçbir zaman gösterilmez.

## ZITADEL ve veritabanı

ZITADEL her şeyi bir PostgreSQL veritabanında tutar. O sunucuyu [PostgreSQL kaynağı](25-postgres.md) olarak ekle ve ikisini aynı [ürün grubuna](03-projects-resources.md#ürün-grubu-ayarları) koy; ZITADEL sayfasındaki **Grubu oluştur** bunu hazırlar. Gruba giriş uygulaması ve öndeki proxy de eklenebilir.

Böylece ürünü tek durumlu tek bir kart olarak görürsün. Gruptaki PostgreSQL, event store'u doğrudan veritabanından okuyan dört soru daha kazanır; bunlar ZITADEL kapalıyken de çalışır: **ZITADEL event'leri**, **Türe göre ZITADEL etkinliği**, **Projeksiyon konumları** ve **Başarısız event'ler**.

## Yedekler

| Yol | Neyi saklar | Ne zaman uygun |
|---|---|---|
| **ZITADEL dışa aktarımı** | Organizasyonlar, kullanıcılar, projeler, uygulamalar ve yetkiler; ZITADEL'in kendi API'siyle | ZITADEL Cloud'da ya da başka bir instance'a taşınırken |
| Veritabanında **PostgreSQL dökümü** | Event geçmişiyle birlikte her şey | Kendi sunucularında |
| **Ürün grubunun tamamı** | ZITADEL, veritabanı ve proxy'si tek set olarak | Kendi sunucularında |

Geri yüklenen veritabanı yalnızca instance'ın ana anahtarıyla (`ZITADEL_MASTERKEY`) okunabilir. wizmoni bu anahtarı hiç görmez; onu diğer anahtarlarını sakladığın yerde sakla ([Yedekler](09-backups.md)).

<!-- foot -->
← Önceki: [Web sunucularını ve web uygulamalarını izlemek](45-web.md) · [Dokümantasyon](README.md) · Sonraki: [API ve SDK](47-api-sdk.md) →
<!-- /foot -->

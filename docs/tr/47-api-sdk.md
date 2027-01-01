<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/47-api-sdk.md)
<!-- /nav -->

# API ve SDK

wizmoni'nin yapabildiklerini kendi yazılımlarınızdan kullanın. Dışarıya açılan ilk özellik botlardır: sitenizde bir sohbet gösterin, sunucunuzdan WhatsApp mesajı gönderip Slack'te talep açın ya da bir toplantının notlarını kendi sisteminize alın. SDK, yani [`@wizmoni/sdk`](https://github.com/ChessWizard/wizmoni-sdk), bunu Node.js, tarayıcı ve React için hazır sunar; başka bir dilden aynı API'yi doğrudan çağırırsınız.

| Parça | Ne yapar |
|---|---|
| Konsol | Botları, anahtarları ve sohbetin görünümünü ayarladığınız yer. Yazılımlarınız onunla hiç konuşmaz. |
| API sunucusu | 3201 portunda SDK'ye cevap veren ayrı bir program. Aynı imajın içindedir ve aynı veritabanını kullanır; yoğun bir site konsolu hiçbir zaman yavaşlatmaz, gerektiği kadar kopyasını çalıştırabilirsiniz. |
| SDK | Her özellik için aynı paket; her birinin içinde kendi bölümü vardır. Botlar için sunucunuza bir istemci, sayfalarınıza sohbet ve bir React bileşeni getirir; hepsinin tipleri hazırdır. |

## Başlarken

**1. API sunucusunu başlatın.** `compose.yaml` yanındaki `.env` dosyasında `WIZMONI_API=on` yazıp `docker compose up -d` çalıştırın. Birkaç saniye sonra **Ayarlar → API** ekranında **Çalışıyor** görünür; **Adresi dene** tarayıcınızın ona ulaşıp ulaşmadığını söyler. Adresler, proxy'ler ve birden çok kopya [Sunucuda çalıştırmak](15-docker.md#api-sunucusu) sayfasında anlatılır.

**2. Bir anahtar oluşturun**: **Ayarlar → API → Yeni anahtar**. Sayfa için yayınlanabilir, sunucu için gizli anahtar seçin.

**3. Kullanın.** En kısa yol konsolun **SDK** sayfasıdır: bir bölüm seçin, sitenizin sohbetini ayarlayın, her çağrıyı deneyin ve kullandığınız teknoloji için hazır dosyaları alın ([Konsolda SDK](49-sdk.md)). Elle yapmak için sunucunuzda SDK'yi kurup bota bir şey sorun:

```bash
npm install @wizmoni/sdk
```

```ts
import { Wizmoni } from '@wizmoni/sdk';

const wizmoni = new Wizmoni({
  apiUrl: 'https://wizmoni.ornek.com',
  secretKey: process.env.WIZMONI_SECRET_KEY,
});

const answer = await wizmoni.bot('<bot id>').ask('Teslimat ne kadar sürer?');
console.log(answer.text);
```

## Neler yapabilirsiniz

Bot her yerde aynı kimlik, bilgi ve erişimle cevap verir. Kodunuzun neler yapabildiği botun kanallarına bağlıdır:

| Nerede | Kodunuzdan |
|---|---|
| Her bot | Soru sorup cevabı bir kerede ya da kelime kelime almak; tüm konuşmaların kopyasını almak, bir kişiyle ilgili her şeyi silmek ve konuşmaların ne kadar saklanacağını ayarlamak |
| Web sohbeti | Hazır sohbeti, logonuzla ve sayfada istediğiniz yerde, ya da kendi tasarımınızı göstermek; sunucunuzun giriş yaptırdığı kişilere açmak; konuşmaları okumak, cevaplamak, devretmek ve kapatmak |
| WhatsApp | Metin, fotoğraf, belge, buton, liste, bağlantı ve şablon göndermek; nelerin iletildiğini ve okunduğunu görmek; kişinin cevap verdiği konuşmayı sürdürmek |
| Slack | Alanları ve bağlantıları olan bildirimler göndermek ve sonradan değiştirmek; öncelikli talepler açmak, kimin aldığını izlemek ve iki yönde yorumlaşmak |
| Google Meet | Botu bir görüşmeye hemen ya da belli bir saatte göndermek; dökümü, notları ve aksiyon maddelerini okumak |
| Hepsi | Olanları anında izlemek: mesajlar, devretmeler, silinenler, talepler, toplantılar |

[SDK'nin kılavuzu](https://github.com/ChessWizard/wizmoni-sdk/blob/main/README.tr.md) bunların her birini kodla gösterir.

## Anahtarlar

| | Gizli anahtar `wzsk_…` | Yayınlanabilir anahtar `wzpk_…` |
|---|---|---|
| Yeri | Yalnızca sunucunuz | Sohbeti gösteren sayfa |
| Ne açar | 15 izinden işaretledikleriniz | Yalnızca seçilen botların sohbeti |
| Ne sınırlar | İzinler, botlar, sunucularınızın adresleri, bitiş tarihi | Listelediğiniz siteler, botlar, bitiş tarihi |
| Yeniden gösterilir mi | Hayır; wizmoni yalnızca parmak izini saklar | Her zaman |

- **Her programa kendi anahtarını verin**, yalnızca gerekenlerle. **Yapabildikleri** bölümünde **WhatsApp** ya da **Slack ve talepler** gibi hazır setler vardır; **Tek tek seç** her izni gösterir.
- **Bir anahtar, onu oluşturan kişiden fazlasını yapamaz.** Konuşmaları okuyamayan biri, okuyabilen bir anahtar oluşturamaz.
- **Anahtarı değiştirmek için** ikinci bir anahtar oluşturun, programınızı ona geçirin, sonra ilkini iptal edin. İptal edilen anahtar birkaç saniye içinde reddedilir, onunla açılan sohbetler kapanır.
- **Siteler** tarayıcının gördüğü gibi yazılır: `https://magaza.ornek.com`, tüm alt alan adları için `https://*.ornek.com`, kendi bilgisayarınızda denemek için `http://localhost:*`.
- **Simülatör işaretli anahtarları** [SDK sayfası](49-sdk.md#gerçek-botunuzu-denemek), gerçek bir botu denemek için oluşturur. İki saat sonra kendiliğinden sona ererler.
- Anahtarı oluşturan kişi ayrılsa da anahtar çalışır. Anahtar oluşturmak, değiştirmek ve iptal etmek denetim kaydına yazılır.
- Anahtarları sahipler ve yöneticiler yönetir. Başkaları için **API anahtarları** yetkisi gerekir ([Tek tek yetkiler](12-settings-security.md#tek-tek-yetkiler)).

## Sitenizde giriş yapmış kişiler

Sayfayı yalnızca açan bir ziyaretçiyi bot tanımaz. Siteniz kişinin kim olduğunu biliyorsa bunu sunucunuz söyleyebilir: gizli anahtarıyla wizmoni'den bir **oturum** ister ve bunu sayfaya verir.

```ts
app.post('/api/wizmoni-session', async (request, response) => {
  const session = await wizmoni.bot('<bot id>').sessions.create({
    publishableKey: 'wzpk_…',
    user: { id: request.user.id, name: request.user.name, email: request.user.email },
    attributes: { plan: 'team', customer: 1042 },
  });
  response.json(session);
});
```

- Bot kişinin adını, e-posta adresini ve verdiğiniz bilgileri bilir; kişi de konuşmalarını her cihazda yeniden bulur.
- Bir oturum yalnızca bir kişinin bir botla sohbetini açar. Aksini söylemezseniz bir saat sürer (en fazla bir gün); SDK yenisini zamanında sunucunuzdan ister.
- Kişiyi yukarıdaki gibi kendi girişinizden alın, sayfanın gönderdiğinden asla almayın. Yoksa herkes başkasının konuşmalarını okuyabilir.
- Biri çıkış yaptığında ya da erişimini kaybettiğinde `sessions.revokeUser(id)` tüm sohbetlerini kapatır.

## API'yi doğrudan çağırmak

Adres `https://<alan adınız>/v1`. Her yol, girdisi ve cevaplarıyla OpenAPI 3.1 biçiminde `/v1/openapi.json` adresinde ve depoda [`docs/openapi.json`](../openapi.json) olarak anlatılır.

```bash
curl https://wizmoni.ornek.com/v1/bots/<bot id>/ask \
  -H "Authorization: Bearer $WIZMONI_SECRET_KEY" \
  -H "Content-Type: application/json" \
  -d '{"question": "Teslimat ne kadar sürer?"}'
```

- **Sorunlar** `{"error": {"type", "code", "message", "requestId"}}` olarak gelir. Kararınızı `code` değerine göre verin; listesi OpenAPI dosyasındadır.
- **Güvenle yeniden göndermek.** Bir şey gönderen ya da açan isteğe `Idempotency-Key` başlığıyla kendi belirlediğiniz bir değer verin. Bir gün içinde yinelenirse iş bir kez yapılır ve ilk cevap yeniden döner.
- **Listeler** `items` ve `next` ile döner; sonraki sayfa için `next` değerini `cursor` olarak gönderin.
- **Akışlar** server-sent events biçimindedir; bağlantı açık kalsın diye 15 saniyede bir yorum satırı gelir.

## Sınırlar

| Ne | Sınır |
|---|---|
| Bir gizli anahtarın istekleri | Dakikada 1.200 (`WIZMONI_API_RATE`); sorular için bunun onda biri |
| Bir adresten açılan yeni ziyaretçi sohbetleri | Dakikada 30, günde 500 |
| Bir kişinin sohbetteki mesajları | Dakikada 20 |
| Sohbette bir mesaj | Botun sahibi değiştirmediyse 20.000 karakter ve 20 MB'a kadar on dosya; en fazla 2.500.000 karakter ve 90 MB; fotoğraflar 7,5 MB'a kadar |
| Sunucunuzdan bir bota soru | 2.500.000 karakter ve 400 önceki mesaj; model hepsini tek seferde okuyamıyorsa en eskileri dışarıda kalır |
| Diğer istekler | 512 kB |
| Sohbet için yüklenen bir resim ya da film | 15 MB |
| Tüm konuşmaların aynı anda alınan kopyası | Her anahtar için 3 |
| Olaylar | 7 gün saklanır |
| Kullanımdaki anahtarlar | 200 |

Botun kendi sınırları (herkes için ve kişi başına günlük mesaj) burada da sayılır. Reddedilen bir istek, ne zaman yeniden deneneceğini `Retry-After` ile söyler; SDK bekleyip kendisi yineler.

## Nasıl korunur

- Gizli anahtarlar ve oturumlar yalnızca parmak izi olarak saklanır. Tarayıcıdan gelen bir gizli anahtar reddedilir; böylece sayfadaki bir hata hemen anlaşılır.
- Sohbet yalnızca anahtarının sitelerindeki sayfalara cevap verir. Bir program yine de sayfanızmış gibi davranabilir; bu yüzden ziyaretçiler bot için tanınmayan kişilerdir, sayıları sınırlıdır ve hesap bilgileri bir oturumun arkasında olmalıdır.
- Müşteri botları yalnızca herkese açık durum sayfasını, yayınlanmış yardım merkezini ve verdiğiniz bilgileri okur ([Erişim](38-bots.md#erişim-projeler-ve-botun-okuyabildikleri)). İç botlar tanınmayan ziyaretçilere hiç açılmaz.
- Sayfa, bota kişinin bulunduğu adresi `?` sonrası olmadan söyler. Bir konuşmayı konsoldan ya da `conversations.delete` ile, bir kişiyle ilgili her şeyi `contacts.delete` ile silebilirsiniz. Konuşmaların ne kadar saklandığı botun ayarıdır ([Saklama](38-bots.md#saklama)).
- Sohbet için yüklediğiniz resimler, örneğin logo, `/v1/pictures/` altından gelir ve adresini bilen herkese açıktır; çünkü sayfa onları anahtarsız yükler. Adres tahmin edilemez ve böyle bir dosyanın içindeki hiçbir şey çalışamaz.
- Her istek yolu, cevap kodu ve süresiyle loglanır; içeriği ve anahtarı asla yazılmaz.

## Bir şey çalışmıyorsa

| Gördüğünüz | Yapılacak |
|---|---|
| Ayarlar'da **Çalışmıyor** | `WIZMONI_API=on` yazıp container'ı yeniden başlatın; duruyorsa nedenini `docker compose logs wizmoni` söyler |
| *AUTH_SECRET değeri farklı* | API sunucusuna konsolla aynı `AUTH_SECRET` değerini verin, yoksa hiçbir anahtarı tanımaz |
| Sohbet görünmüyor | Tarayıcının konsolunu açın: SDK, API'nin ne cevap verdiğini oraya yazar |
| `origin_not_allowed` | Sayfanın tam adresini şeması ve portuyla anahtarın **Siteler** listesine ekleyin |
| `secret_key_in_browser` | Bir sayfada gizli anahtar var. Onu iptal edin, sayfada yayınlanabilir anahtar kullanın |
| `sign_in_required` | Bu bota yalnızca giriş yapanlar yazabilir; sunucunuzdan bir oturum açın |
| `channel_not_ready` | Botun böyle bir kanalı yok ya da kanal kapalı |
| `whatsapp_window_closed` | Kişi en son 24 saatten uzun süre önce yazdı ya da hiç yazmadı; bir şablon gönderin |
| Eski mesajları okurken `unavailable` | Bu mesajlar botun kendi veritabanında ve o cevap vermiyor. Durumu **Saklama** sekmesindedir |
| `room_not_allowed` | Slack kanalını botun kanallarına ekleyin ve botu o kanala davet edin |

<!-- foot -->
← Önceki: [ZITADEL'i izlemek](46-zitadel.md) · [Dokümantasyon](README.md) · Sonraki: [Google Cloud, AWS ve Azure](48-clouds.md) →
<!-- /foot -->

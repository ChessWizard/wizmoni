<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/10-notifications.md)
<!-- /nav -->

# Bildirimler ve kanallar

wizmoni'nin söylediği her şey projenin gelen kutusuna düşer; Slack'e, kendi webhook'larına, PagerDuty'ye, Opsgenie'ye ve e-postaya da gidebilir; ne yapılması gerektiği mesajın içine yazılır.

## Gelen kutusu

Üst çubuktaki zil okunmamış sayısını ve son bildirimleri gösterir; **Bildirimler** hepsini en yeniden başlayarak otuzar otuzar listeler: **Daha fazla göster** bir sonraki sayfayı son sayfanın bittiği yerden yükler; liste ne kadar büyürse büyüsün hızlı kalır. Her satır türünü, önemini, zamanını, iletildiği kanalları ve varsa aksiyon planını gösterir. **Claude ile analiz et** bulguyu analize hazır açar; **Analizi aç** gönderilen planı açar.

| Grup | Tür | Ne zaman |
|---|---|---|
| Bulgular | Bulgu açıldı | Bir kural ilk kez tetiklenir; aynı sorun 30 dakika içinde geri gelirse yeniden duyurulmaz |
| | Bulgu yükseldi | Açık bir bulgunun önemi artar |
| | Bulgu çözüldü | Duyurulmuş bir bulgu düzelir; duyurulduğu önem düzeyinde gönderilir, böylece uyarıyı alan kanal çözüldüğünü de alır |
| Olaylar | Olay açıldı / kötüleşti / yeniden açıldı | Bulgular bir olay açar, onu daha ciddi hale getirir ya da olay çözüldükten sonra geri gelir (bkz. [Olaylar](26-incidents.md)) |
| | Olay üstlenildi / çözüldü | Biri olayı üstlenir; olay kendiliğinden ya da elle çözülür, ne kadar sürdüğüyle birlikte |
| | Olay güncellemesi | Biri olay için bir durum güncellemesi paylaşır |
| | Postmortem hazır | Claude, çözülen bir olayın postmortem taslağını yazdı |
| Claude analizleri | Aksiyon planı hazır | Claude, açılan bir bulgu için adımları yazdı (otomatik analiz) |
| | Periyodik inceleme | Proje incelemesi seçilen riske ulaşır |
| Güvenlik | Olası ihlal | Bir saldırının amacına ulaştığını düşündüren işaretler; örneğin çok sayıda hatalı denemeden sonra gelen bir giriş (bkz. [Güvenlik](31-security.md)) |
| | Saldırı | Bir saldırı fark edilir ya da bilinen bir saldırı büyür; güvenlik ayarlarında seçilen önemden itibaren |
| | Tarama sonucu | Bir güvenlik taraması tamamlanır ya da başarısız olur; hangi sonuçların bildirileceğini tarama planı belirler |
| | Güvenlik bulgusu | Bir tarama ya da canlı izleme, daha önce bilinmeyen bir zayıf nokta bulur |
| | Engelleme çalışmıyor / yeniden çalışıyor | Bir proxy, güvenlik duvarı ya da liste görevini yapamaz; engellenen adresler oradan girebilir. Üst üste üçüncü hatadan sonra ve düzeldiğinde bir kez daha bildirilir (bkz. [Bir engeli izlemek](31-security.md#bir-engeli-izlemek)) |
| Yedekler | Yedek başarısız / gecikti / başarılı | Bir çalışma biter ya da iki aralık boyunca hiçbiri başarılı olmaz; *Yedeği olmayan veri* ve *Yedekler üst üste başarısız* bulgu olarak gelir |
| Akışlar | Akış başarısız / uygulandı / deneme | Bir akış başarısız olur, eylemini çalıştırır ya da deneme modunda karar verir |
| Testler | Zamanlanmış test başarısız / çalışmadı | Zamanlanmış bir test geçtikten sonra ya da ilk çalıştırmasında başarısız olur ve yeniden geçene kadar tekrar duyurulmaz; ya da zamanlanmış bir çalıştırma başlayamaz veya bir şey değerlendiremeden biter, her neden için bir kez (bkz. [Testler](37-tests.md#zamanlamalar)) |
| wizmoni'den yapılan değişiklikler | Trafik dağılımı değişti / Rollout işlemi / Sertifika yenileme istendi | Biri wizmoni'den trafiği sürümler arasında taşır, bir sürümü yayınlar ya da eskisine döner, bir servisi yeniden başlatır, duraklatır ya da sürdürür veya bir cert-manager sertifikasını yeniler; bilgi seviyesindedir, kimin yaptığını söyler ve sayfaya bağlanır |
| Ortamlar ve gizli değerler | Gizli değer değişikliği onay bekliyor | Biri korumalı bir ortamın değerlerini değiştirmek ya da göndermek ister (bkz. [Ortamlar ve gizli değerler](41-environments-secrets.md#onaylar)) |
| | Değerler wizmoni dışında değişti | Saatlik kontrol, bir hedefte wizmoni'nin gönderdiğinden farklı değerler bulur; production için uyarı, diğerleri için bilgi seviyesindedir |
| On-prem kurulumlar | Lisans ya da güncelleme hakkı bitiyor / bitti | Lisansın ya da güncelleme hakkının bitişinden 60, 30 ve 7 gün önce, bittiğinde de bir kez (bkz. [On-prem müşteriler](43-onprem.md)) |
| | Müşteri için yeni sürüm | Bir sürüm, daha eskisini çalıştıran bir kuruluma açılır; güvenlik güncellemesi uyarı seviyesindedir |
| | Müşteri bakım penceresini yanıtladı | Müşteri planladığın pencereyi onaylar ya da reddeder |
| | Yükseltme tamamlandı / başarısız oldu ya da geri alındı | Sunucular sonucu bildirir ya da planlanan pencere hiçbir sunucu başlamadan geçer |
| | Müşteri sunucusundan bilgi gelmiyor | Bağlı bir sunucu bir gündür hiçbir şey göndermemiştir; bir kez bildirilir |
| | Müşteri sunucusunun donanımı değişti | Bir sunucu başka bir makine kimliği bildirir |
| | Uzaktan erişim onay bekliyor | Müşteri bir sunucuda [uzaktan erişimi](44-remote-access.md) açmıştır ve kontrol kodunun karşılaştırılması gerekir; uyarı seviyesindedir |
| | Uzaktan erişim değişti | Müşteri izinleri artırır ya da azaltır, erişimi duraklatır, sürdürür ya da kapatır veya süresi dolar |
| | Erişim ajanı bağlı değil | Uzaktan erişimi açık bir sunucu 15 dakikadır bağlı değildir; her kaynağı için ayrı bulgu yerine bir kez bildirilir |
| — | Çağrı | Bir eskalasyon adımı ya da bir kişi bu kanalı çağırır; süzgeçleri ne olursa olsun yalnızca çağrılan kanallara gider |
| — | Test | Biri test gönderir; her zaman iletilir |

Bir bulgu her önem düzeyi için bir kez duyurulur: kritiğe yükselen bir uyarı yeniden duyurulur, uyarıya inip yeniden kritik olan bir bulgu duyurulmaz. Olaylar açık ve mesajlar olay başına birken (varsayılan), bir olaya katılan bulgu tek başına değil olay üzerinden duyurulur; olay eşiğinin altındaki bulgular yine bulgu olarak duyurulur. *Bulgu açıldı*, *yükseldi* ya da *çözüldü* alan bir kanal karşılık gelen olay mesajlarını da alır; böylece olaylardan önce kurulmuş kanallar aynı sorunları duymaya devam eder. Bildirimler varsayılan olarak 30 gün tutulur (Ayarlar → Veri).

## Kanallar

**Kanal ekle** kanal penceresini açar: **tür**, bir ad, mesajlarının **dili**, aldığı **en düşük önem** ve aldığı **türler**: ya tüm türler (ileriki sürümlerde eklenecekler dahil) ya da yalnızca işaretlenenler; türler yukarıdaki gibi gruplanır ve her birinin altında ne zaman gönderildiği yazar. Her anahtar, adres ve başlık değeri şifreli saklanır ve tarayıcıya geri gönderilmez; tek istisna Slack adresidir, kanalları değiştirebilenler onu kopyalama düğmesiyle açık görür. Düzenlerken bir sırrı boş bırakmak kayıtlı olanı korur.

| Tür | Gerekenler | Ne yapar |
|---|---|---|
| Slack | Bir incoming webhook URL'i (Slack: Apps → Incoming Webhooks → Add to a channel), yalnızca `https` | Mesajı alanları, planı ve düğmeleriyle gönderir |
| Webhook | Bir `http` ya da `https` adresi; isteğe bağlı bir imza anahtarı ve `Authorization` gibi en fazla 10 ek başlık | Bir JSON olayı POST eder (aşağıda); 2xx yanıt iletildi sayılır |
| PagerDuty | Bir servisin 32 karakterlik entegrasyon anahtarı (Service → Integrations → Events API v2) | Her olay için tek uyarıyı açar, üstlenir ve çözer; aramaları ve kendi eskalasyonunu PagerDuty yapar |
| Opsgenie | Bir API entegrasyon anahtarı (Teams → Integrations → API) ve bölge, US ya da EU | Her olay için tek uyarıyı oluşturur, üstlenir ve kapatır; yönlendirmeyi ve aramaları Opsgenie yapar |
| E-posta | En fazla 20 alıcı | Her bildirimi konsolun e-posta sunucusu üzerinden (Ayarlar → E-posta) e-posta olarak gönderir |

PagerDuty ve Opsgenie yalnızca bir uyarıyı açan, üstlenen ya da çözen mesajları alır: bulguların açılması, kötüleşmesi ve çözülmesi; olayların açılması, kötüleşmesi, yeniden açılması, üstlenilmesi ve çözülmesi; çağrılar; engellemenin durması ve yeniden çalışması; başarısız ve geciken yedekler; başarısız akışlar; testler. Uyarı anahtarı olaydır (`wizmoni-incident-<id>`), olayı yoksa bulgudur, engelleme durduğunda ise o yerdir; böylece aynı soruna ait her mesaj aynı uyarıyı günceller. Uyarıyı PagerDuty ya da Opsgenie'de üstlenmek veya çözmek olayı wizmoni'de üstlenmez: bunu wizmoni'de (ya da mesajdaki bağlantıyla) yap, uyarı onu izler.

Slack, webhook, PagerDuty ya da Opsgenie'ye bir gönderim ağ hatası, zaman aşımı, 429 ya da 5xx ile başarısız olursa bir saniye sonra aynı `x-wizmoni-delivery` ile bir kez daha denenir; yine başarısız olan kanalın son gönderimlerinde görünür.

Herhangi bir şeyi değiştirmek için kanala ya da **Ayrıntılar**'a tıkla; aynı pencere açılır. Pencere son gönderimleri hatalarıyla listeler, yalnızca o kanala test gönderir (kaydettikten sonra) ve kanalı siler. **Kapat**, kanalı ayarlarını kaybetmeden duraklatır; kapalı bir kanal çağrılmaz da. Paneldeki şimşek düğmesi tüm kanallara aynı anda test gönderir.

### Webhook olayı

```json
{
  "version": 1,
  "id": "bildirim kimliği",
  "kind": "incident.opened",
  "severity": "CRIT",
  "at": "2026-12-13T03:00:05.000Z",
  "project": { "name": "Payments", "slug": "payments" },
  "resource": "redis-primary",
  "incidentId": "…",
  "findingId": "…",
  "title": "Olay #7: Redis belleği doldu",
  "body": "…",
  "facts": [{ "label": "Olay", "value": "#7 · Açık" }],
  "sections": [{ "heading": "Ne yapmalı", "lines": ["…"], "numbered": true }],
  "link": "https://wizmoni.example.com/p/payments/incidents/7",
  "actionLink": "https://wizmoni.example.com/ack/…"
}
```

Her istek `x-wizmoni-event` (tür), `x-wizmoni-delivery` (bildirim kimliği; tekrar gelen isteği tanımak için) ve `x-wizmoni-timestamp` (Unix saniyesi) başlıklarını taşır. İmza anahtarı varsa `x-wizmoni-signature: sha256=<hex>` da gelir: `timestamp + "." + gövde` metninin anahtarla HMAC-SHA256'sı. İmzayı gövdeyi ayrıştırmadan önce ham gövde üzerinde doğrula ve eski zaman damgalarını reddet:

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

function verify(secret, headers, rawBody) {
  const timestamp = headers['x-wizmoni-timestamp'];
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const expected = `sha256=${createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex')}`;
  const given = String(headers['x-wizmoni-signature'] ?? '');
  return given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}
```

Penceredeki **Kayıtlı anahtarı kaldır** imzalamayı kapatır.

## Bir mesaj neye benzer

| Bölüm | İçerik |
|---|---|
| Başlık | Önemin emojisi (çözüldüğünde onay işareti, üstlenildiğinde gözler) ve başlık |
| Bağlam satırı | Önem, ne olduğu ve proje |
| Gövde | Sayılarıyla mesaj: hangi tüketici, kaç mesaj bekliyor, ne zamandan beri; bir çağrıda kimin hangi adımda çağrıldığı |
| Alanlar | Önem, proje ve ortam, kaynak ve türü, kaynağın içinde nerede, kategori, ne zamandan beri açık, politika ya da akış, zaman; bir olay için numarası ve durumu, sahibi, olası kökü, aktif bulguları ve süresi |
| Ne anlama geliyor | Bir bulgu için kuralın açıklaması |
| Değerlendirme | Plan eklendiğinde Claude'un özeti ve risk |
| Aksiyon planı | Aciliyetleriyle numaralı adımlar; Claude yazdı ya da kayıtlı bir çözümden alındı, kimin yazdığıyla |
| Sonrasında izle | Adımlar uygulandıktan sonra izlenecek değerler |
| Ne yapmalı | Plan yoksa kuralın numaralı düzeltmeleri; başarısız bir yedek ya da akış için ilk adımlar |
| Düğmeler | **wizmoni'de aç**; olay açıkken **Üstlen**, olayı olmayan açık bir bulgu için **Claude ile analiz et**; `WIZMONI_URL` okuyanın açabileceği bir adresse |

Kayıtlı çözümü olan bir bulgu, o anın değerleriyle doldurulmuş planı mesajın içinde getirir; Claude çağrılmaz. Kayıtlı çözümü olmayan bir bulgu kuralın düzeltmeleriyle gelir ve otomatik analiz açıksa Claude yanıtladığında ardından bir **Aksiyon planı hazır** mesajı gelir. Kayıtlı çözümler için [Claude asistanı](11-assistant.md) bölümüne bak.

Kişilere giden çağrılar her kişinin kendi dilinde, kanal mesajları kanalın dilinde yazılır. Telefondaki bildirim afişi tek satırlık bir özet gösterir. Başarısız bir kanal diğerlerini ya da gelen kutusunu asla durdurmaz.

<!-- foot -->
← Önceki: [Yedekler](09-backups.md) · [Dokümantasyon](README.md) · Sonraki: [Claude asistanı](11-assistant.md) →
<!-- /foot -->

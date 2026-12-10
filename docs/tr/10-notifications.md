<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/10-notifications.md)
<!-- /nav -->

# Bildirimler ve Slack

wizmoni'nin söylediği her şey projenin gelen kutusuna düşer ve Slack kanallarına da gidebilir; ne yapılması gerektiği mesajın içine yazılır.

## Gelen kutusu

Üst çubuktaki zil okunmamış sayısını ve son bildirimleri gösterir; **Bildirimler** hepsini en yeniden başlayarak otuzar otuzar listeler: **Daha fazla göster** bir sonraki sayfayı son sayfanın bittiği yerden yükler; liste ne kadar büyürse büyüsün hızlı kalır. Her satır türünü, önemini, zamanını, iletildiği kanalları ve varsa aksiyon planını gösterir. **Claude ile analiz et** bulguyu analize hazır açar; **Analizi aç** gönderilen planı açar.

| Grup | Tür | Ne zaman |
|---|---|---|
| Bulgular | Bulgu açıldı | Bir kural ilk kez tetiklenir; aynı sorun 30 dakika içinde geri gelirse yeniden duyurulmaz |
| | Bulgu yükseldi | Açık bir bulgunun önemi artar |
| | Bulgu çözüldü | Duyurulmuş bir bulgu düzelir; duyurulduğu önem düzeyinde gönderilir, böylece uyarıyı alan kanal çözüldüğünü de alır |
| Claude analizleri | Aksiyon planı hazır | Claude, açılan bir bulgu için adımları yazdı (otomatik analiz) |
| | Periyodik inceleme | Proje incelemesi seçilen riske ulaşır |
| Yedekler | Yedek başarısız / gecikti / başarılı | Bir çalışma biter ya da iki aralık boyunca hiçbiri başarılı olmaz; *Yedeği olmayan veri* ve *Yedekler üst üste başarısız* bulgu olarak gelir |
| Akışlar | Akış başarısız / uygulandı / deneme | Bir akış başarısız olur, eylemini çalıştırır ya da deneme modunda karar verir |
| wizmoni'den yapılan değişiklikler | Trafik dağılımı değişti / Rollout işlemi / Sertifika yenileme istendi | Biri wizmoni'den bir Cloud Run dağılımını değiştirir, bir Kubernetes rollout'unu yeniden başlatır, duraklatır, sürdürür ya da geri alır veya bir cert-manager sertifikasını yeniler; bilgi seviyesindedir, kimin yaptığını söyler ve sayfaya bağlanır |
| — | Test | Biri test gönderir; her zaman iletilir |

Bir bulgu her önem düzeyi için bir kez duyurulur: kritiğe yükselen bir uyarı yeniden duyurulur, uyarıya inip yeniden kritik olan bir bulgu duyurulmaz. Bildirimler varsayılan olarak 30 gün tutulur (Ayarlar → Veri).

## Slack kanalları

**Ekle** kanal penceresini açar: bir ad, bir Slack **incoming webhook URL'i** (Slack: Apps → Incoming Webhooks → Add to a channel), mesajlarının **dili**, aldığı **en düşük önem** ve aldığı **türler**: ya tüm türler (ileriki sürümlerde eklenecekler dahil) ya da yalnızca işaretlenenler; türler yukarıdaki gibi gruplanır ve her birinin altında ne zaman gönderildiği yazar. Yalnızca `https` adresler kabul edilir; adres şifreli saklanır ve kanalları değiştirebilenlere kopyalama düğmesiyle açık gösterilir.

Herhangi bir şeyi değiştirmek için kanala ya da **Ayrıntılar**'a tıkla; aynı pencere açılır. Pencere son gönderimleri hatalarıyla listeler, yalnızca o kanala test gönderir (kaydettikten sonra) ve kanalı siler. **Kapat**, kanalı ayarlarını kaybetmeden duraklatır. Paneldeki şimşek düğmesi tüm kanallara aynı anda test gönderir.

## Bir mesaj neye benzer

| Bölüm | İçerik |
|---|---|
| Başlık | Önemin emojisi (çözüldüğünde onay işareti) ve başlık |
| Bağlam satırı | Önem, ne olduğu ve proje |
| Gövde | Sayılarıyla mesaj: hangi tüketici, kaç mesaj bekliyor, ne zamandan beri |
| Alanlar | Önem, proje ve ortam, kaynak ve türü, kaynağın içinde nerede, kategori, ne zamandan beri açık, politika ya da akış, zaman |
| Ne anlama geliyor | Bir bulgu için kuralın açıklaması |
| Değerlendirme | Plan eklendiğinde Claude'un özeti ve risk |
| Aksiyon planı | Aciliyetleriyle numaralı adımlar; Claude yazdı ya da kayıtlı bir çözümden alındı, kimin yazdığıyla |
| Sonrasında izle | Adımlar uygulandıktan sonra izlenecek değerler |
| Ne yapmalı | Plan yoksa kuralın numaralı düzeltmeleri; başarısız bir yedek ya da akış için ilk adımlar |
| Düğmeler | **wizmoni'de aç** ve açık bir bulgu için **Claude ile analiz et**; `WIZMONI_URL` Slack'in açabileceği bir adresse |

Kayıtlı çözümü olan bir bulgu, o anın değerleriyle doldurulmuş planı mesajın içinde getirir; Claude çağrılmaz. Kayıtlı çözümü olmayan bir bulgu kuralın düzeltmeleriyle gelir ve otomatik analiz açıksa Claude yanıtladığında ardından bir **Aksiyon planı hazır** mesajı gelir. Kayıtlı çözümler için [Claude asistanı](11-assistant.md) bölümüne bak.

Telefondaki bildirim afişi tek satırlık bir özet gösterir. Başarısız bir kanal diğerlerini ya da gelen kutusunu asla durdurmaz.

<!-- foot -->
← Önceki: [Yedekler](09-backups.md) · [Dokümantasyon](README.md) · Sonraki: [Claude asistanı](11-assistant.md) →
<!-- /foot -->

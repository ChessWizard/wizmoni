<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/39-help-center.md)
<!-- /nav -->

# Yardım merkezi

Her projenin bir **yardım merkezi** olabilir: ürünün kılavuzunu, sıkça sorulan soruları, bilinen sorunları çözümleriyle ve hata kodlarını her biri için ne yapılacağıyla birlikte barındıran, kendine ait herkese açık bir site. Panelden küçük bir CMS gibi yazılır ve yayımlanır, aynı anda birden fazla dilde sunulabilir, kendi alan adında çalışabilir, sayfalarını Claude planlayıp yazabilir ve destek botları müşterilere buradan cevap verir. Amaç, destek ekibinin aksi halde elle cevaplayacağı her şeydir; iç dokümantasyon ya da geliştirici dokümanı için değildir.

## Yardım merkezini oluşturmak

Projenin menüsünden **Yardım merkezi**'ni açıp **Yardım merkezini oluştur**'u seçin: bir başlık, bir adres ve varsayılan dil yeterlidir. Diğer dilleri sonra **Ayarlar → Diller**'den eklersiniz ([Diller](#diller)). Yardım merkezi kapalı başlar; sayfalar hazır olduğunda **Ayarlar**'dan açın. O zamana kadar ekip sayfaları yazabilir, yayımlayabilir ve önizleyebilir, ama ziyaretçiler ve destek botları hiçbir şey görmez.

Sayfa yazmak projede işletme (operate) yetkisi ister; ayarlar, alan adı ve yardım merkezini silmek yapılandırma (configure) yetkisi ister.

## Bölümler ve sayfalar

Sayfalar Başlarken, Mesaj gönderme, Sorunlar, Faturalama gibi **bölümlerde** toplanır; her bölümün bir başlığı, kısa bir açıklaması ve bir simgesi vardır, bölümler ve sayfalar yukarı ve aşağı taşınabilir. Bir sayfa bölümsüz de kalabilir. Her sayfanın bir türü vardır:

| Tür | Ne için |
|---|---|
| Kılavuz | Bir işin adım adım nasıl yapılacağı |
| SSS | Müşterilerin sık sorduğu sorular ve cevapları |
| Sorun giderme | Bir belirti, ardından olasılık sırasıyla nedenleri ve çözümleri |
| Hata kodları | Hata kodları; anlamı, nedeni ve ne yapılacağı |

Bir sayfanın ayrıca bir adresi (bağlantısının son kısmı), başlığın altında ve arama sonuçlarında görünen tek satırlık bir özeti ve etiketleri vardır: hata kodları gibi, insanların arayabileceği kelimeler.

## Sayfa yazmak

Düzenleyici sayfanın kaynağını canlı önizlemenin yanında gösterir; **Yaz** ve **Önizleme** yalnızca bir tarafı gösterir. Sayfalar birkaç bileşen eklenmiş Markdown'dır ve **Bileşen ekle** çubuğu bunları sizin yerinize ekler:

| Bileşen | Yazılışı |
|---|---|
| Bilgi kutuları | `:::note`, `:::tip`, `:::info`, `:::warning` ya da `:::danger`, aynı satırda isteğe bağlı bir başlık, `:::` ile kapanır |
| Adımlar | `:::steps`, ardından her adım bir `### Adım başlığı` satırı ve metni, `:::` ile kapanır |
| Soru | `:::faq Soru?`, cevap, ardından `:::`; katlanmış gösterilir |
| Sekmeler | `:::tabs`, ardından her biri içeriğiyle `@tab Ad` satırları, `:::` ile kapanır |
| Kartlar | `:::cards`, ardından `- [Başlık](sayfa-adresi) — kısa bir açıklama` satırları, `:::` ile kapanır |
| Hata kodu | `:::error KOD Kısa anlamı`, ardından anlamı, nedenleri ve ne yapılacağı, `:::` ile kapanır |

Başlıklar (`##`, `###`), listeler, tablolar, kopyalama düğmeli kod blokları, alıntılar, görseller (`![metin](https://…)`) ve bağlantılar Markdown'daki gibi çalışır. `[metin](sayfa-adresi)` ya da `[metin](sayfa-adresi#baslik)` yardım merkezinin başka bir sayfasına bağlanır; **Sayfaya bağlantı…** bir tane ekler, önizleme de hiçbir sayfanın sahip olmadığı bir adrese giden bağlantıyı işaretler. Hata blokları kendi çapalarını alır, böylece bir bağlantı tek bir kodu gösterebilir; bu bloklar sayfanın içindekiler listesinde de görünür.

**Taslağı kaydet** (ya da Cmd/Ctrl+S) yayındaki sayfaya dokunmadan değişikliklerinizi saklar. **Yayımla** o anki sürümü herkese açar; bundan sonra sayfa, siz **Değişiklikleri yayımla**'ya basana kadar **Yayımlanmamış değişiklik** gösterir, **Yayından kaldır** ise taslağı koruyarak sayfayı siteden çeker. Sayfa listesindeki **Tümünü yayımla** içeriği olan her taslağı ve yayımlanmamış değişikliği olan her sayfayı tek seferde yayımlar. Yayındaki bir sayfanın adresini değiştirmek eski adrese giden bağlantıları bozar.

## Diller

Yardım merkezi aynı anda birden fazla dilde sunulabilir. **Ayarlar → Diller**'de bir **Varsayılan dil** ve **Diğer diller** seçin: Türkçe, İngilizce, Almanca, Fransızca, İspanyolca, İtalyanca, Portekizce, Felemenkçe, Rusça ve Arapça. Sayfalar önce varsayılan dilde yazılır ve site bu dilde açılır. Aynı panelde her diğer dil için sitenin başlığını, açıklamasını, üst menü bağlantılarının etiketlerini ve iletişim düğmesinin metnini yazarsınız; boş bıraktıklarınızda varsayılan dildeki metin görünür. Bölümlerin başlık ve açıklamaları da bölümü düzenlerken **Diğer dillerde** altında her dil için ayrı yazılır.

**Bir sayfayı çevirmek.** Düzenleyicinin üstündeki dil sekmeleri her dilin durumunu gösterir: **Yayında**, **Yayımlanmamış değişiklik**, **Taslak** ya da **Çevrilmedi**. Bir dilin sekmesinde sayfayı o dilde yazarsınız; varsayılan dilin metninden başlamak için **… metni kopyala**'yı, çeviriyi Claude'a yaptırmak için **Claude ile çevir**'i kullanın. İkisi de metni düzenleyiciye getirir; siz kaydedip yayımlayana kadar hiçbir şey değişmez. Adres, bölüm ve tür her dilde aynıdır ve varsayılan dilde değiştirilir; başlık, özet, etiketler ve metin her dilde ayrıdır. Her dil ayrı kaydedilir, yayımlanır ve yayından kaldırılır; **Bu çeviriyi sil** yalnızca o dilin metnini siler. Sayfa listesinde her sayfanın yanındaki dil işaretleri hangi dillerin yayında, değişmiş, taslak ya da eksik olduğunu gösterir; birine basmak o dilin düzenleyicisini açar. **Tümünü yayımla** çevirileri de yayımlar.

**Okurlar ne görür.** Sitenin üst köşesindeki dil seçici okuru aynı sayfanın diğer dildeki adresine götürür; sitenin düğmeleri ve etiketleri de o dilde görünür. Bir sayfa o dilde henüz yayımlanmadıysa site onu varsayılan dilde, bu dilde henüz olmadığını söyleyen kısa bir notla gösterir. Arama her dilde o dildeki sayfaları, çevrilmemiş sayfaların da varsayılan dildeki metnini arar. Arapça sayfalar sağdan sola gösterilir. Arama motorlarına her dilin adresi `hreflang` ile bildirilir.

**Adresler.** Varsayılan dil önek almaz; diğer diller kodlarıyla başlar:

| | Varsayılan dil | Diğer bir dil (ör. İngilizce) |
|---|---|---|
| Ana sayfa | `/help/<adres>` | `/help/<adres>/en` |
| Sayfa | `/help/<adres>/<sayfa>` | `/help/<adres>/en/<sayfa>` |
| Arama | `/help/<adres>/search` | `/help/<adres>/en/search` |

Varsayılan dilin koduyla açılan bir adres (ör. `/help/<adres>/tr/<sayfa>`) kalıcı olarak öneksiz adrese yönlenir; sunulmayan bir dilin adresi bulunamadı döner. Kendi alan adında aynı adresler `/help/<adres>` olmadan çalışır (bkz. [Özel alan adı](#özel-alan-adı)). Bu yüzden `search` ve dil kodları (`en`, `de`, `ar` gibi) sayfa adresi olamaz.

**Varsayılan dili değiştirmek.** Diğer dillerden birini varsayılan yapıp kaydettiğinizde sayfaların o dildeki sürümleri varsayılan olur, önceki varsayılan dildeki metinler çeviri olarak saklanır ve o dil diğer dillere eklenir; hiçbir içerik kaybolmaz. O dilde sürümü olmayan sayfalar siz çevirene kadar mevcut metinleriyle kalır. Bir dili diğer dillerden çıkarmak onu siteden gizler, çevirilerini silmez.

## Herkese açık site

Sitede arama kutulu ve bölümleri kart olarak gösteren bir ana sayfa; bölüm menüsü, sayfanın içindekiler listesi, önceki ve sonraki sayfalar ve bir iletişim kutusuyla sayfa görünümü; bir de arama sayfası vardır. Arama, yayımlanmış her sayfanın başlığını, özetini, etiketlerini, hata kodlarını ve metnini kapsar; büyük-küçük harfe ve Türkçe karakterlere takılmaz (`iletim` `İLETİM`'i bulur) ve eşleşen kelimeleri vurgular. Site ziyaretçinin açık ya da koyu tema tercihine uyar ve telefonda da çalışır.

**Ayarlar**'da:

- **Diller** varsayılan dili ve diğer dilleri seçer; sitenin düğmeleri ve etiketleri her dilde o dilde görünür. Bkz. [Diller](#diller).
- **Vurgu rengi** bağlantıları, düğmeleri ve vurguları renklendirir.
- **Üst menü ve iletişim** üst menüye ürününüz ya da durum sayfanız gibi en fazla dört bağlantı ve üst menüde ve her sayfanın sonunda görünen bir iletişim düğmesi ekler.
- **Arama motorlarından yardım merkezini dizine eklememelerini iste** varsayılan olarak kapalıdır; böylece yayımlanan sayfalar arama motorlarından bulunabilir. Yardım merkezini arama sonuçlarının dışında tutmak için açın. Arama sonucu sayfaları hiçbir zaman dizine eklenmez.

### Özel alan adı

Yardım merkezi, durum sayfasında olduğu gibi `yardim.ornek.com` gibi kendi alan adında sunulabilir: alan adının DNS kaydını wizmoni'nin önündeki sunucuya yönlendirin, ters vekil sunucuda (reverse proxy) TLS sertifikasıyla ve `Host` başlığını koruyarak sunun, **Özel alan adı**'na yazın, kaydedin ve **Kontrol et**'e basın. Kendi alan adında yardım merkezi kökten cevap verir (`/`, `/<sayfa>`, `/search`); diğer diller kodlarıyla başlar (`/en`, `/en/<sayfa>`, `/en/search`) ve konsoldan hiçbir şey sunulmaz. Bir alan adı yalnızca tek bir durum sayfasına, paylaşılmış panoya ya da yardım merkezine ait olabilir ve hiçbir zaman konsolun kendi adresi olamaz. DNS ve ters vekil adımları için [Durum sayfası](33-status-page-oncall.md)'na bakın.

## Claude ile oluşturmak

**Claude ile oluştur** yardım merkezini verdiklerinizden planlar: neleri kapsaması gerektiğini anlatın, mevcut dokümantasyon, destek notları, sık gelen talepler ya da bir hata kodu tablosu gibi kaynak metinleri yapıştırın. Claude varsayılan dilde bölümler ve sayfalar önerir, her birinin ilk taslağıyla; istemediklerinizin işaretini kaldırın ve kalanları taslak olarak **ekleyin**. Yardım merkezinde zaten sayfalar varsa Claude yalnızca eksik olanları önerir ve hiçbir sayfanın yerine yazmaz.

Düzenleyicide **Claude ile yaz** açık sayfayı talimatlarınızdan yazar (**Sayfayı yaz**) ya da mevcut içeriği iyileştirir (**Sayfayı iyileştir**); sonuç sayfanın yanında gösterilir ve ancak **Düzenleyicide kullan**'ı seçtiğinizde, yine taslak olarak düzenleyiciye geçer. Bir dilin sekmesindeyken Claude o dilde yazar; **Claude ile çevir** de varsayılan dildeki sayfayı o dile çevirir.

Claude yalnızca isteğinizi, yapıştırdığınız kaynak metni ve yardım merkezinin kendi başlıklarını alır: kaynaklar, metrikler, loglar ya da başka proje verileri gönderilmez. Claude'a yalnızca verilen bilgileri kullanması, eksik bilgileri `[doldurulacak: günlük gönderim limiti]` gibi görünür bir yer tutucuyla işaretlemesi ve iç ayrıntıları dışarıda bırakması söylenir; yine de her sayfayı yayımlamadan önce okuyun. Model ve efor Claude ayarlarındaki **Yardım merkezi yazımı** sürecinden gelir ve her çalıştırma **Analizler** altında listelenir.

## Destek botları

Bir bota **Erişim** sekmesinde **Yardım merkezi** bilgisini verin; bot yayımlanmış sayfalarda arama yapabilir, ihtiyaç duyduklarını okuyabilir, sonra bunlardan cevap verir, adımlarını ve önerilerini izler ve sayfanın adresini paylaşır. Yalnızca yayımlamayı seçtiğiniz içeriği barındırdığı için müşteri botları da okuyabilir; hazır erişim düzeylerinin hepsi yardım merkezini içerir. Bot sayfaları soranın dilinde okur: o dilde yayımlanmış bir sürüm varsa onu, yoksa varsayılan dildeki sayfayı kullanır; cevabı botun dil ayarına göre verir. Taslaklar, yayımlanmamış değişiklikler ve kapalı bir yardım merkezi hiçbir zaman bota sunulmaz. Bkz. [Botlar](38-bots.md#erişim-projeler-ve-botun-okuyabildikleri).

<!-- foot -->
← Önceki: [Botlar](38-bots.md) · [Dokümantasyon](README.md)
<!-- /foot -->

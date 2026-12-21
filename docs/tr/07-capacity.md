<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/07-capacity.md)
<!-- /nav -->

# Kapasite ve sistem analizi

wizmoni projeyi tek bir çizge olarak okur: her kaynak taşıdığı yük ve taşıyabileceği en fazla yükle, her ilişki boyunca akan iş miktarıyla. İki ekran bu çizgeyle çalışır: **İçgörüler → Sistem analizi** parçaların bugün birlikte nasıl davrandığını söyler, **Planlama → Ya olursa** onları daha fazla yük altında projekte eder. [Planlama](29-planning.md) ayrıca sınırlara ne zaman ulaşılacağını tahmin eder; [Testler](37-tests.md) kapasiteyi yük testleriyle ölçer ve dayanıklılığı kaos deneyleriyle kanıtlar. İkisi de sayı uydurmaz: her değer ölçülmüştür, her projeksiyon ölçülmüş bir değerin bir çarpanla çarpımıdır.

## İkisinin arkasındaki model

Her kaynak türü bir adaptörle aynı sözlüğe çevrilir; böylece analizler teknolojiye bağlı olmaz:

| Tür | Saniyedeki iş | Kapasite | Bildirdiği boyutlar |
|---|---|---|---|
| Worker | tüketicilerine gelen | instance başı hız × instance, şimdi ve instance tavanında | tüketici başına bir |
| API | istekler | instance × eşzamanlılık ÷ ortalama gecikme, şimdi ve tavanda | eşzamanlı istekler |
| NATS | gelen mesajlar | — | her stream'in sakladığı bayt, JetStream depolaması, CPU |
| Redis | komutlar | komutlar ÷ ana iş parçacığının CPU payı | bellek, ana iş parçacığı CPU'su, istemci bağlantıları |
| Endpoint | — | — | yalnızca gecikme; başkasının servisi |

Yeni bir kaynak türü yalnızca kendi adaptörünü ister (`src/core/system/adapters.ts`); analizler ve ekranlar onu kendiliğinden kullanır.

## Sistem analizi

**İçgörüler → Sistem analizi** üstünde bir soru seç:

- **Akış dengesi** — her hub'daki her stream için: kim yazıyor, kim okuyor, her okuyan yetişiyor mu. Bir tüketici, birikimi gürültüden hızlı büyüyorsa ya da şimdi işleyebileceğinden fazlası geliyorsa *geride kalıyor*, hedef kullanımın üstündeyse ya da instance tavanına yakınsa *payı az*, değilse *yetişiyor* sayılır. Panel ayrıca akışın, en yavaş tüketicisi en büyük boyutunda geride kalmadan taşıyabileceği en fazla hızı verir.
- **Uçtan uca yol** — bir servisten çıkan işin izlediği her yol: hub'lara, tüketicilerinden geçerek, çağırdıkları ya da kullandıkları kaynaklara. Her adım hızını ve en büyük boyutunda bugünkü akışın kaç katını kaldırabileceğini gösterir; en az payı olan adım darboğazdır. Gecikme, ölçülen servis gecikmeleri ile mesajın her birikimde beklediği süreyi toplar.
- **Etki alanı** — bir kaynak çökerse ne durur. Çöken bir hub'a yazanlar yayınlayamaz, tüketicileri aç kalır ve açlık o tüketicilerin beslediklerine yayılır. Çöken bir servisi ya da depoyu çağıranlar listelenir ama izlenmez: yeniden deneyebilir ya da kısıtlı çalışabilirler.
- **Tek hata noktaları** — yedeği olmayan kaynaklar (tek NATS kopyası, kopyasız Redis, tek instance'la sınırlı servis), kaç kaynağın onlara bağımlı olduğuna göre sıralanır.

**Bulgular ve öneriler**, hesaplamanın bulduklarını düz cümlelerle listeler. **Claude ile yorumla**, hesaplanan sonucu adlar ve yuvarlanmış sayılarla, proje bağlamıyla birlikte gönderir; Claude değerlendirmeyi ve öncelik sıralı aksiyonları yazar. O çağrının modelini ve eforunu düğmenin yanında seç; analiz **İçgörüler → Analizler** altında saklanır. Çağrı başarısız olursa panel nedenini sade bir dille söyler ve **Yeniden dene** onu aynı yerde tekrarlar.

Sayfanın sonundaki **Claude'un sistem değerlendirmesi**, Claude'un tüm analizi kendi okumasıdır; biri düğmeye bastığında değil, açtığında belirli aralıklarla yapılır (varsayılan olarak 24 saatte bir, bkz. [Zamanlanmış Claude analizleri](11-assistant.md#zamanlanmış-claude-analizleri)). Claude akışları, her giriş noktasından çıkan yolları ve tek hata noktalarını toplanan geçmişle ve son 30 günün olayları ve deploy'larıyla birlikte gözden geçirir ve her biri için beklentisini söyler: bir risk, bir sınırın yaklaştığını görüyorsa bir tarih, ne kadar emin olduğu ve dayandığı varsayımlar. Bir akış hakkındaki notu o akışın satırında görünür. Panel değerlendirmenin ne zaman, hangi modelle, hangi veri penceresinden oluşturulduğunu, bir sonrakinin ne zaman geleceğini ve günün zamanlanmış çağrılarından kaçının kullanıldığını gösterir; **Şimdi çalıştır** (geliştirici ve üstü) hemen bir tane çalıştırır. Sayfadaki her değer zamanıyla birlikte *Ölçülen*, *Hesaplanan tahmin* ya da *Claude değerlendirmesi* olarak işaretlenir; böylece formülden gelen bir sayı Claude'un okumasıyla, Claude'unki de formülle karıştırılmaz.

## Yük senaryoları

**Planlama → Ya olursa** bir senaryo çalıştırır (eski **İçgörüler → Kapasite** adresi oraya yönlendirir):

- **Ne büyüyor** — tüm sistem ya da bir servis ve beslediği her şey. Bir servisle sınırlandığında yalnızca o servisin başlattığı akışlar ölçeklenir; geri kalanı ölçüldüğü gibi kalır.
- **Ne kadar** — bir çarpan (×1,5'ten ×10'a ya da herhangi bir sayı) ya da tek bir servis için bir hedef hız veya `50M` gibi bir günlük hacim. İkisi de bugünkü hızın bir çarpanına çevrilir; günlük hacim son haftada ölçülen zirve çarpanıyla en yoğun saatin hızına dönüşür ve bir büyüme takvimi o hacmin ve ilk sınırın ne zaman geleceğini tarihler ([Planlama](29-planning.md#ya-olursa)).
- **Hedef kullanım** — bir sınırın kullanmayı kabul ettiğin payı; geri kalanı sıçramalara kalır.

Tablo her boyut için şimdiki değeri, senaryodaki değeri, sınırı ve aksiyonu gösterir: N instance çalıştır, instance tavanını N yap, bir boyuta büyüt ya da bir ayarı yükselt. **İlk kırılan**, ölçülmüş bir sınıra ilk ulaşan kaynağı ve hangi çarpanda ulaştığını söyler.

| Sonuç | Anlamı |
|---|---|
| Yeterli | hedef kullanımın altında kalır |
| Hedefin üstünde | sınırın altında, hedefin üstünde |
| Yükselt | sınıra ulaşılır; yükseltilebilir |
| Tavanın üstünde | tavanın izin verdiğinden fazla instance gerekir |
| Doğrula | daha fazla instance gerekiyor görünür ama instance başı hız hiç birikmeyen bir kuyrukta ölçüldü; ihtiyaç bir üst sınırdır |
| Ölçülmedi | projeksiyonun ihtiyaç duyduğu bir değer eksik |

## Doğru okumak

- Hızlar son toplamalardan gelir. Senaryoyu sakin değil yoğun bir saatte çalıştır.
- *Alt sınır* işaretli instance başı hız, hiç doymamış bir worker'dan gelir. Bunun hesabına kapasite almadan önce onu bir yük testiyle ölç ve sonucu uygula ([Testler → Yük testleri](37-tests.md#yük-testleri)) ya da bir kuyruğun bir kez birikmesine izin ver.
- Yaş sınırı olan bir stream bayt hızı × yaş kadar saklar; olmayan şu an tuttuğu kadar. Redis belleğinin trafikle büyüdüğü varsayılır; anahtar uzayı sabit bir önbellek daha az büyür.

## Örnek

Bir API iki stream'e yazar; her birini bir worker okur. Akış dengesi, sipariş tüketicisinin saniyede 5 mesaj *geride kaldığını*, olay tüketicisinin ise yetiştiğini gösterir. API'den çıkan yol, darboğaz olarak bugünkü akışın ×1,7'sinde sipariş worker'ını adlandırır. API için ×2'lik bir senaryo şunu söyler: sipariş worker'ı 10'luk tavana karşı 18 instance ister (*tavanın üstünde*), sipariş stream'i bayt sınırının altında kalır, JetStream depolamasında yer vardır. Claude ile yorumla bunu değişikliklerin sırasına ve izlenecek değerlere çevirir.

<!-- foot -->
← Önceki: [Bulgular ve kurallar](06-findings-rules.md) · [Dokümantasyon](README.md) · Sonraki: [Flow'lar ve otomatik ölçekleme](08-flows.md) →
<!-- /foot -->

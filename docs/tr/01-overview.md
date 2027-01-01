<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/01-overview.md)
<!-- /nav -->

# Genel bakış

wizmoni, bir sistemin üzerinde çalıştığı kaynakları izlemek ve yönetmek için kendi sunucunda çalışan bir konsoldur: metriklerini toplar, gördüğünü açıklar, ölçümlere göre kurallar ve flow'larla aksiyon alır ve istediğin an Claude'a sistem hakkında soru sorup aldığın yanıtla harekete geçmeni sağlar.

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/monitoring-tr-dark.gif"><img alt="wizmoni'de Acme Mağaza: genel bakış, canlı harita, bir NATS sunucusu ve bir PostgreSQL veritabanı" src="../assets/monitoring-tr.gif"></picture>

Tek bir teknolojiye göre değil, kaynaklara göre kurulmuştur. Her kaynağın bir türü, her türün bir rolü vardır: mesaj taşıyan bir **hub** (NATS sunucusu), bir **servis** (Google Cloud, AWS, Azure, Kubernetes ya da Docker üzerinde bir worker, API, web uygulaması, web sunucusu ya da proxy veya ZITADEL), bir **depo** (kendi kurduğun ya da bir bulutun yönettiği Redis, ClickHouse ya da PostgreSQL), bir **endpoint** (herhangi bir HTTP ya da TCP adresi) ya da bir **ana makine** (buluttaki bir sanal makine veya ürününü çalıştıran müşteri sunucusu). Bir **cluster** aynı türden sunucuları — üç NATS sunucusu, Redis ya da ClickHouse replikaları — tek bir kaynakta toplar; böylece birlikte tuttukları bir kez sayılır ([Cluster'lar](21-clusters.md)); bir **ürün grubu** ise veritabanıyla ZITADEL gibi, bir ürünün farklı parçalarını bir arada tutar ([Ürün grubu ayarları](03-projects-resources.md#ürün-grubu-ayarları)). Harita, ilişkiler, kurallar, kapasite modeli ve Claude'un bağlamı rolden türer; bu yüzden her türde aynı çalışır ve yeni bir teknolojiyi desteklemek yeni bir ürün değil, yeni bir tür eklemek demektir (bkz. [wizmoni üzerinde çalışmak](14-development.md)). Kaynaklar bulut projelerinde, veri merkezlerinde ya da ikisinde birden durur ve sağlayıcılar üzerinden erişilir: [Google Cloud, AWS, Azure](48-clouds.md), Docker ve Kubernetes. Bir kaynağın nerede çalıştığı kaynağın kendisinde tanımlanır; böylece Docker'daki bir ClickHouse ya da bir sanal makinedeki Redis, altyapısının verebildiği logları, platform sorularını, revizyonları ve yedekleri alır ve hiçbir şey NATS'ın varlığına bağlı değildir.

Aynı ekrandan beş soruyu yanıtlar:

- **Şu an ne oluyor?** Her kaynağın canlı metrikleri (throughput, gecikme, hata oranı, backlog'lar, bellek, bağlantılar, instance'lar) ve geçmişi; kaynakların birbirini nasıl beslediğini ve çağırdığını gösteren hareketli bir harita. Panolar, seçtiğin metrikleri, bulguları, olayları, SLO'ları, kontrolleri ve bütçeleri tek ekranda toplar ([Panolar, kayıtlı görünümler ve arama](32-dashboards-views-search.md)).
- **Neye dikkat etmeli, neden?** Kurallar her toplamadan sonra çalışır ve kanıtı ve somut düzeltme adımlarıyla bulgular üretir; sistem analizi darboğazları, tek hata noktalarını ve daha fazla yük altında ilk neyin bozulacağını bulur; [Planlama](29-planning.md) bugünkü büyümeyle her sınıra ne zaman ulaşılacağını ve günde 50 milyon mesaj gibi bir hedefin neye ihtiyaç duyduğunu söyler; [Testler](37-tests.md) davranışı kodsuz senaryolarla sınar, kapasiteyi ve dayanıklılığı yük testleri ve kaos deneyleriyle kanıtlar; [Maliyetler](30-costs.md) paranın nereye gittiğini gösterir, aylık bütçe tükenmeden uyarır, 1.000 mesajın kaça mal olduğunu söyler ve boşta diskleri, kullanılmayan IP'leri, durdurulmuş VM'leri ve gereğinden büyük servisleri listeler; [Güvenlik](31-security.md) her kaynağı zayıf noktalar için tarar, loglardaki saldırıları bulur, internete açık yönetim portlarını ve eskimiş ya da süresi dolmak üzere olan anahtarları, sertifikaları ve token'ları listeler.
- **Sırada ne yapılmalı?** Flow'lar ölçümlere göre harekete geçer: bir servisi ölçekler ya da boyutlandırır, bildirir, webhook çağırır ya da yedek alır; bir zamanlamayla, bir bulguyla, bir saldırıyla ya da dışarıdan tetiklenir, dry run ve bekleme süresiyle. Aynı aksiyonlar her kaynakta, neyin değişeceğini söyleyen bir onayın arkasında, bir tık uzaktadır.
- **Sunucu ne diyor?** [Server Query Explorer](22-explorer.md) bir kaynağa, türünün ve altyapısının yanıtlayabildiklerini sorar — NATS stream'leri ve mesajları, Redis anahtarları, salt okunur ClickHouse ve PostgreSQL SQL'i, PostgreSQL oturumları ve kilitleri, bir bulut servisinin revizyonları, görevleri ve olayları, Kubernetes pod'ları, Docker container'ları; her satır eksiksiz açılır — ve [Logs Explorer](23-logs.md) loglarını Cloud Logging'den, CloudWatch'tan, Azure Monitor'dan, Kubernetes'ten, Docker'dan ya da ClickHouse ve PostgreSQL'in kendisinden okur.
- **Claude ne diyor?** Claude'a istediğin an, bir proje konuşmasından ya da herhangi bir bulgu, kaynak ya da analizden sor; her soru en güncel ölçümleri taşır; Claude bir kaynağın loglarını kendisi okuyabilir ve doğru logları ya da Explorer sorusunu açan düğmelerle yanıt verir. Yanıtları öncelik sırasına konmuş aksiyonlar olarak gelir ve wizmoni'nin yapabileceği aksiyonlar işaretlenir; böylece yanıttan aynı ekranda aksiyona geçersin. Soruya görsel, PDF ve belge ekleyebilir; karşılığında dosya, grafik ve diyagram alabilirsin. Claude yeni bulguları kendiliğinden analiz edebilir ve projeyi düzenli olarak gözden geçirebilir.

## Parçalar

| Parça | Nedir |
|---|---|
| Proje | Yönettiğin tek bir sistem; örneğin *Ödemeler*. Aşağıdaki her şey bir projeye aittir. |
| Kaynak | wizmoni'nin izlediği ve üzerinde aksiyon alabildiği şey: bir NATS sunucusu, bir worker, bir API, bir web uygulaması, bir web sunucusu, bir ZITADEL, bir Redis, bir ClickHouse, bir PostgreSQL, bir endpoint, bir makine, sunuculardan oluşan bir cluster ya da bir ürün grubu. Her biri kendi aralığında toplanır. |
| İlişki | Kaynakların birbirine nasıl bağlı olduğu: bir servisin neyden tükettiği ya da neye yayın yaptığı, hangi depoyu kullandığı, hangi endpoint'i çağırdığı ya da yalnızca birinin diğerine bağımlı olduğu. İlişkiler ortak metrikleri (kullanım, gereken instance, boşalma süresi) ve bir arızanın etkisini verir. |
| Bulgu | Bir kuralın bulduğu şey: önem derecesi, kanıt, nasıl düzeltileceği. Kendiliğinden açılır, ağırlaşır ve çözülür. |
| Flow | Tetikleyici → isteğe bağlı koşul → aksiyon; dry run ve bekleme süresiyle. Otomatik ölçekleme bir flow'dur. |
| Yedek | Bir kaynağın tuttuğunu — NATS stream'leri, bir Redis snapshot'ı, ClickHouse tabloları, PostgreSQL veritabanları, bir platform tanımı — yedekleyen ya da disklerinin snapshot'ını alan, bir hedefe yazan politika. |
| Bildirim | wizmoni'nin sana söylediği her şeyin gelen kutusu; istersen Slack'e, e-postaya ve diğer kanallara da gönderilir. |
| Asistan | Proje başına Claude: konuşmalar, bulgu ve kaynak analizleri, gözden geçirmeler ve kayıtlı çözümler; hepsi canlı ölçümlere dayanır. |

## Veri nasıl akar

1. Bir toplayıcı kaynağı türünün tanımladığı biçimde okur: NATS izleme uç noktalarını; bir worker'ın platformunu (bir bulut servisi, Kubernetes, Docker) ve NATS'ın onun consumer'ları hakkında bildirdiklerini; bir API'nin platformunu, bulutun metriklerinden istek sayılarını ve gecikmesini ve sağlık kontrolünü; Redis'i `INFO` ya da bulutunun API'leri üzerinden; ClickHouse'u sistem tabloları üzerinden; PostgreSQL'i istatistik görünümleri üzerinden; ya da bir endpoint'in adresini. Bir cluster, üyelerinin son okumalarını birleştirir: her stream liderinden, bağlantılar her üyeden; sunucuların kendi aralarındaki konuşma istemci yükünden ayrı tutulur.
2. Sayaçlar oranlara ve yüzdeliklere dönüşür; consumer'lar geliş, işleme, backlog büyümesi, doluluk ve boşalma tahmini kazanır.
3. Sonuç bir metrik kaydına (toplama başına bir satır) düzleştirilir ve canlı ekranlar için bellekte tutulur.
4. Kurallar sonucu ve son kayıtları değerlendirir; bulgular açılır, güncellenir ya da çözülür.
5. Bulgular bildirimleri ve flow'ları besler; flow'lar ölçekleyebilir, bildirebilir, webhook çağırabilir ya da yedek alabilir.

## wizmoni'nin yapmadıkları

- Rastgele metrikler için bir zaman serisi veritabanı değildir: her kaynak türünün tanımladığını toplar ve o geçmişi katmanlar halinde tutar: her toplama, dakikalık özetler ve saatlik özetler; bir sınır koymadıkça hepsi süresiz saklanır. Bkz. [Veri nerede tutulur](16-data.md).
- Mesaj gövdelerini, stream içeriklerini, anahtarları, sorgu sonuçlarını ya da log satırlarını asla veritabanına kopyalamaz. Explorer ve Logs Explorer onları yalnızca ekranda gösterir; içerik okumak denetim kaydına yazılır.
- Senin yapılandırmadığın hiçbir yere bir şey göndermez: telemetri yok, analitik yok.

## Ekranlar

**Gözlem** — Genel bakış · Panolar · Kaynaklar (her biri teknolojisinin logosuyla NATS, Redis, ClickHouse, PostgreSQL, worker, API, web uygulaması, web sunucusu, ZITADEL, endpoint, cluster ve ürün grubu ayrıntısı; uygun olduğu yerde kaynak başına Sorgu Gezgini, Loglar, Revizyonlar ve trafik, Sertifikalar, Yedekler ve Güvenlik sekmeleri) · Topoloji · İçgörüler (bulgular, sistem analizi, Claude analizleri ve kayıtlı çözümler, kurallar) · Güvenilirlik (SLO'lar, sentetik kontroller, log sayaçları, deploy'lar) · İzler. **Müdahale** — Olaylar (nöbet çizelgeleri, eskalasyon politikaları, runbook'lar, susturmalar ve bakım pencereleriyle) · Bildirimler · Asistan. **İşletim** — Teslimat (pipeline'lar, pull request'ler, repolar) · Ortamlar (değerler, hedefler, depo ve anahtarlar, onaylar, gönderimler) · Planlama (tahmin, ya olursa, bağımlılıklar) · Maliyetler (genel bakış, bütçeler, birim maliyet, tasarruf, fatura ve fiyatlar; kaynak başına bir Maliyet sekmesi) · Flow'lar · Yedekler · On-prem (lisans, sunucular, yükseltmeler, [uzaktan erişim](44-remote-access.md)). **Kalite** — Testler (genel bakış, senaryolar, çalıştırmalar, yük testleri, kaos). **Yönetim** — Güvenlik (açık portlar, anahtarlar ve sertifikalar, proje erişimi) · Proje ayarları (genel, sağlayıcılar ve bağlantılar, olaylar, veri alımı, durum sayfası, Claude, tehlikeli bölge) · Konsol ayarları (genel ve marka, [görünüm](12-settings-security.md#temalar), kişiler ve davetler, roller ve izinler, güvenlik: tek oturum açma ve denetim kaydı dışa aktarımı, asistan, makineler, veri, e-posta, hesabım).

**Her yerde** — ⌘K ya da Ctrl K ile arama ve komutlar; üst çubukta kayıtlı görünümler, sabitlenenleri kenar çubuğunda ([Panolar, kayıtlı görünümler ve arama](32-dashboards-views-search.md)). **Konsolun dışında** — her projenin `/status/<adres>` altındaki herkese açık durum sayfası ve telefonlar için `/oncall` adresindeki, uygulama olarak yüklenebilen nöbet görünümü ([Durum sayfası ve mobil nöbet](33-status-page-oncall.md)).

[Kurulum ve çalıştırma](02-install.md) ile devam et.

<!-- foot -->
[Dokümantasyon](README.md) · Sonraki: [Kurulum ve çalıştırma](02-install.md) →
<!-- /foot -->

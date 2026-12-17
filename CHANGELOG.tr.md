# Değişiklikler

Her sürümün getirdikleri, en yenisi önce. Her sürümün imajı Docker Hub'da [`chesswizard07/wizmoni`](https://hub.docker.com/r/chesswizard07/wizmoni) olarak durur; `sh install.sh --version <sürüm>` ile yükseltilir ([Sunucuda çalıştırmak](docs/tr/15-docker.md#güncellemeler)).

[English](CHANGELOG.md)

## 0.1.0-beta.11

### Yeni

- **Asistan wizmoni'nin kendisiyle çalışıyor** — Claude açık olayları, durum sayfasında nasıl göründüklerini ve sayfanın bileşenlerini görür; API motoruyla bulguları, olayları, kuralları, durum sayfasını ve kaynak ayarlarını kendi başına okur. Değişiklikleri yanıtının altında kartlar olarak önerir — bir olayı üstlenmek ya da çözmek, durum sayfasından gizlemek ya da etkisini belirlemek, bulguları arşivlemek, bir kuralı ayarlamak, durum sayfasını ya da bir kaynağın ayarlarını değiştirmek — bunlar yalnızca biri **Uygula**'ya tıkladığında, o kişinin yetkileriyle çalışır ve denetim kaydına yazılır ([wizmoni'nin kendisiyle çalışmak](docs/tr/11-assistant.md#wizmoninin-kendisiyle-çalışmak)).

### Düzeltildi

- **Durum sayfası artık kullanıcıların hiç yaşamadığı bir kesintiyi göstermiyor.** Otomatik bir olay bir bileşeni yalnızca o bileşenin kendi kaynaklarındaki bulgularıyla boyar: erişilebilirlik bulguları önem derecesiyle, performans bulguları en fazla düşük performans olarak. Kapasite tahminleri, istemci hataları (4xx) ve diğer iç bulgular sayfaya hiç yansımaz; böylece bir worker'daki tahmin ya da anahtarsız istek atan bir izleme aracı API bileşenini kırmızıya çeviremez ([Sayfadaki olaylar ve duyurular](docs/tr/33-status-page-oncall.md#sayfadaki-olaylar-ve-duyurular)).
- **Otomatik bir olayın önemi yeniden düşer**: daha ağır bulguları çözülüp hafifleri açık kaldığında, olay kapanana kadar en yüksek önemde kalmaz ([Olaylar](docs/tr/26-incidents.md)).
- **Tahminden kritik alarm yok** — alt sınır hızından hesaplanan bir worker kapasitesine karşı yapılan ya da sınırı zaten geçmiş düşük güvenli bir tahmin yalnızca bilgi amaçlıdır: olay açmaz, kimseyi çağırmaz ([Tahmin uyarıları](docs/tr/29-planning.md#tahmin-uyarıları)).
- **Eşikte açılıp kapanma bitti** — açıldıktan sonra `api.client_errors.high` pay %20'nin altına inene, `api.latency.high` ve `api.errors.high` ise hedefin 0,8 katının altına inene kadar açık kalır; böylece eşik çevresinde gezinen bir değer aynı bulguyu bir gecede onlarca kez açıp kapatmaz. Kanıtları artık okunduğu andaki oranların yanında pencerenin istek ve eşleşen sayılarını da verir; yüksek bir payın yanında sıfırlar görünmez ([API kuralları](docs/tr/06-findings-rules.md)).
- **Olaylar yalnızca gerçekten ilişkili olanları gruplar** — bulgular bir olaya bağımlılıklar boyunca katılır (kaynağın kullandığına doğru aşağı, onu kullananlara doğru yukarı), yalnızca aynı veritabanını paylaşan iki servis arasında değil; tahminler canlı bulguların olaylarına artık katılmaz; bir bağımlılık da ancak sorunu açıklayacağı sorundan önce ya da en fazla 5 dakika sonra başladıysa olası kök sayılır. Bir olay artık çözülmeden önce İzleniyor'da 30 dakika bekler (önceden 10); böylece kısa sürede geri dönen bir bulgu olayı çözüp yeniden açmaz ([Olaylar](docs/tr/26-incidents.md)).
- **Sakin saatler artık yüzde alarmı üretmiyor** — `api.latency.high` penceresinde 100 istek bekler (kritik için 200), `api.client_errors.high` 100 istek, `api.errors.high` ise 5 başarısız istek (kritik için 100 istek); böylece gece birkaç yavaş ya da reddedilen istek bulguları açıp kapatmaz ([API kuralları](docs/tr/06-findings-rules.md)).

### Yükseltme notları

- Bir veritabanı migration'ı (`20261226090000_assistant_actions`), konteyner açılırken uygulanır. Asistanın önerileri için bir tablo ekler, veriyi değiştirmez.
- API kurallarının yeni istek alt sınırları ve kapanma eşikleri, bu kuralları hiç değiştirmemiş projelere uygulanır; kendi parametrelerini kaydetmiş bir proje onları korur ve yeni parametreleri varsayılan değerleriyle alır. **Şu süre sonra çöz** için de aynısı geçerli: olay ayarlarını kaydetmiş projeler kendi değerini korur.

## 0.1.0-beta.10

### Yeni

- **Paylaşılan panolar için şifre** — paylaşılan bir pano açılmadan önce şifre isteyebilir. Pano o tarayıcıda 12 saat açık kalır, şifreyi değiştirmek tüm açık oturumları kapatır ve bir adresten gelen art arda hatalı denemeler yavaşlatılır ([Panoyu paylaşmak](docs/tr/32-dashboards-views-search.md#panoyu-paylaşmak)).
- **Paylaşılan panolarda dil ve tema** — paylaşılan panoya ve şifre sayfasına bakanlar dili ve açık, koyu ya da sistem temasını kendileri seçer.
- **Paylaşılan panolarda özel aralık** — bakanlar zaman aralığını değiştirebiliyorsa paylaşılan pano özel başlangıç ve bitiş tarihini de sunar; `?startDate=…&endDate=…` içeren bir bağlantı o dönemi açar. Paylaşılan panodan indirilen raporlar da bu aralığı izler.

### Yükseltme notları

- Bir veritabanı migration'ı (`20261225090000_dashboard_share_password`); konteyner başlarken uygulanır. Bir sütun ekler, veriyi değiştirmez.

## 0.1.0-beta.9

### Düzeltmeler

- ClickHouse kullanıcısının ayar profili belleği wizmoni'nin sınırından düşük tuttuğunda, gezginde ClickHouse SQL'i, sorgu widget'ları ve Claude pano planlayıcısı `Code: 452 … max_memory_usage shouldn't be greater than …` hatasıyla başarısız oluyordu. wizmoni artık sorguyu sunucunun sınırıyla yeniden çalıştırır ve bu sınırı hatırlar.

### Yükseltme notları

- Veritabanı migration'ı yok.

## 0.1.0-beta.8

### Yeni

- **Panoda özel zaman aralığı** — 15 dakikadan 30 güne kadar olan aralıkların yanında pano, en fazla 366 günlük herhangi bir başlangıç ve bitişi gösterebilir; bugün, dün, bu ya da geçen hafta ve bu ya da geçen ay için hızlı seçimler vardır. Metrik, istatistik ve sorgu widget'ları bu aralığı izler ve aralık bağlantıda kalır ([Panolar](docs/tr/32-dashboards-views-search.md#zaman-aralığı-ve-yenileme)).

### Düzeltmeler

- Claude ile pano planlamak ve Claude'un diğer uzun işleri (pipeline teşhisi, pull request incelemesi ve etkisi, workflow taslakları, çakışma önerileri), Claude proxy'nin sınırından uzun sürdüğünde nginx ya da Cloudflare arkasında `504 Gateway Timeout` ile başarısız oluyordu. İş artık sunucuda sürer ve tarayıcı yanıtı kısa turlarla alır; asistanın akışı her 15 saniyede bir canlılık satırı gönderir.

### Yükseltme notları

- Veritabanı migration'ı yok. nginx ya da Cloudflare arkasında hiçbir zaman aşımını yükseltmek gerekmez: asistanın akışı dışında hiçbir istek yaklaşık 20 saniyeden uzun açık kalmaz.

## 0.1.0-beta.7

### Yeni

- **Yüke uyan SLO sınırları** — *SLO sınırını ayarla* flow aksiyonu, bir eşik SLO'sunun sınırını bir metriğin yakın ortalamasından (örneğin bir consumer'ın ack hızı) bir taban ile tavan arasında belirler; veri yoksa güvenli bir değere düşer. Ölçülmüş dakikalar kararlarını korur ([Flow'lar](docs/tr/08-flows.md#slo-sınırını-yüke-göre-ayarlamak)).
- **Deploy ile tetiklenen flow'lar** — bir flow, seçilen sunuculara bir deploy geldiğinde başlayabilir ve `{{deploy.version}}`, `{{deploy.revision}}`, `{{deploy.image}}` ve `{{deploy.resource}}` değerlerini bir pipeline'ın girdilerine ya da bir bildirime aktarabilir; örneğin bir staging sürümünü production'a yükseltmek için ([Flow'lar](docs/tr/08-flows.md#tetikleyiciler)).
- **Kapı olarak SLO hata bütçesi** — bir flow'un koşulu, bir SLO'nun hata bütçesinden belirli bir payın kalmasını isteyebilir; böylece SLO yanarken deploy'lar ve diğer değişiklikler bekler.
- **Aramalı açılır listeler** — uygulamadaki tüm açılır listeler tek bir tasarımı paylaşır: ekran boyunca değil alanının yanında açılır, sekiz ve üstü seçenekli listelerde arama kutusu vardır ve klavyeyle kullanılır.

### İyileştirmeler

- **Tüm branch'ler ve tag'ler** — branch ve tag listeleri GitHub ve GitLab'dan yalnızca ilk yüzü değil tüm sayfaları okur; varsayılan branch en üsttedir.
- **Claude ile pano oluşturma** — Claude'un adını verdiği metrik ve kaynakları daha esnek eşleştirir; tüm öneriler elenirse hata vermek yerine nedenlerini gösterir ([Panolar](docs/tr/32-dashboards-views-search.md)).
- **NATS TLS sunucu adı** — bir NATS kaynağının istemci TLS'indeki sunucu adı artık yalnızca sertifika kontrolünde değil her istemci bağlantısında da kullanılır; böylece sertifikada geçmeyen bir iç host adı da çalışır.

### Düzeltmeler

- Bir NATS, Redis ya da ClickHouse cluster'ı, wizmoni bir üyeyi geç okuduğunda (çoğunlukla wizmoni yeniden başladıktan hemen sonra) üyeleri eksik gösterebiliyor (örneğin 3'ten 1'i ayakta) ve degraded oluyordu. Diğer üyelerin hâlâ gördüğü bir üye artık ayakta sayılır; yeniden başlamadan sonra cluster, üyeleri yeniden okunduktan sonra okunur.
- **Deploy** ve **Pipeline çalıştır** pencerelerindeki onay, branch, tag, workflow ya da repo değiştirildikten sonra da işaretli kalıyordu.
- **Geri al**, pencere açıkken başka bir deploy gelirse pencerenin gösterdiğinden farklı bir sürüme dönebiliyordu; artık yalnızca gösterilen ikiliyi geri alır ya da yeniden onay ister.

### Yükseltme notları

- Veritabanı migration'ı yok.
- Bir NATS kaynağının adresi sertifikasında geçmeyen bir adsa, **İstemci TLS → Sunucu adı** alanına sertifikada geçen bir ad yazın; `cert.invalid` bulgusu bir sonraki sertifika kontrolünde kapanır.

## 0.1.0-beta.6

### Yeni

- **GitLab CI, Cloud Build ve Argo CD** — GitHub'ın yanına bağlanır; pipeline'ları, deploy'ları, onayları ve geri almaları aynı ekranlarda izlenir; token'larının son kullanma tarihi Güvenlik altında görünür ([CI/CD sağlayıcıları](docs/tr/36-ci-cd-providers.md)).
- **Her workflow'u başlatmak** — test, migration ve release workflow'ları da wizmoni'den, workflow'un girdilerinden üretilen tipli bir formla başlar; çalıştırma canlı iş grafiği ve loguyla kendiliğinden açılır, bir işin üzerine gelince adımları çalıştıkça görünür ([Pipeline'lar](docs/tr/34-delivery.md#pipelinelar)).
- **Tek tıkla geri alma** — neyin değişeceğini gördükten sonra bir önceki sağlıklı deploy'a dön; flow'lar zamanlanmış deploy yapabilir ve regresyon onaylanınca geri alabilir ([Flow'lar](docs/tr/08-flows.md)).
- **Testler** — kodsuz senaryolar ve zamanlamaları, yük testleri ve kaos deneyleri için yeni bir bölüm; riskli testler agent üzerinden kendi makinendeki bir Docker kopyasında çalışır, başarısız olan ya da başlayamayan zamanlanmış test her çalıştırmada değil bir kez bildirir ([Testler](docs/tr/37-tests.md)).
- **Sertifikalar** — yönet, yenile ve süre uyarılarının ne zaman geleceğini seç (varsayılan 30, 14, 7 ve 1 gün kala ya da sertifika başına) ([Sertifikalar](docs/tr/31-security.md#sertifikalar)).
- **Çözmek ve arşivlemek** — bulgular ve olaylar Sentry'deki gibi çözülebilir, bir süreliğine ya da kötüleşene kadar arşivlenebilir ve yeniden açılabilir; hiçbir şey silinmez.
- **Pull request incelemesi** — satır yorumları, değişiklikle orantılı bir Claude incelemesi ve bu incelemeden üretilen PR yorumları.
- **Periyodik Claude analizleri** — sistem analizi, tahmin ve ya-olursa incelemeleri senin belirlediğin aralıkla, her biri ölçülmüş veriye dayanarak ([Asistan](docs/tr/11-assistant.md)).

### İyileştirildi

- **Daha az yanlış alarm** — bir bulgu ancak yeterli sayıda okuma ve yeterli süre sonunda açılır, inip çıkan bir kural hiç onaylanmaz. Tek seferlik sağlık kontrolü zaman aşımları, tek örnekten okunan NATS üye düştü ya da quorum kaybı, TLS EOF satırları ve yanlış IP SAN hatası artık uyarı üretmez.
- **Regresyon izleme** — bir regresyon önce *şüpheli* olur, ancak onay penceresi boyunca sürerse *regresyon* sayılır; pencereleri ve metrikleri sen seçersin ([Regresyon izleme](docs/tr/34-delivery.md#regresyon-izleme)).
- **Durum sayfası** — erişilebilirlik yalnızca ölçülen süreyi sayar (bir API için istek başarısından), ölçülmeyen süre taralı görünür ve bir bileşen ancak 10 dakika süren bir sorunda yavaş ya da düşük performanslı olur ([Durum sayfası](docs/tr/33-status-page-oncall.md#sayfadaki-olaylar-ve-duyurular)).
- **wizmoni'nin bir platformu okuyamaması** — artık "platforma ulaşılamıyor" olayı açmaz; beş dakikada üç okuma isteyen bir izleme bulgusudur.
- **Asistan konuşmaları** — kaydırdıkça yüklenir, aranabilir ve yeni bir konuşma görünür kalır.
- **Bir bulguda Claude** — **Claude'a sor** cevabı bulgunun üzerinde verir ve ilerlemesi izlenebilir.
- **Telefon ve tabletler** — uzun listeler sayfalanır, tablolar kendi içinde kayar ve sayfalar dar ekranlara sığar.

### Düzeltildi

- Analizler `400 too many union parameters` hatasıyla başarısız oluyordu; tüm cevap şemaları artık API'nin sınırları içinde.
- Ölçümde boşluk olan günlerde durum sayfası erişilebilirliği çok düşük (örneğin %41) gösterebiliyordu.
- Periyodik analiz ayarları, kısıtlı projeleri üyesi olmayan yöneticilere gösteriyordu.

### Yükseltme notları

- Açılışta yedi veritabanı migration'ı kendiliğinden çalışır; önce yedek al.
- Periyodik Claude analizleri artık kapalı başlar, çünkü her çalışma API anahtarına faturalanır; istediklerini Ayarlar → Asistan'dan aç.
- Sandbox test çalıştırmaları agent 1.2.0 ister: eşleşmiş her agent'ta `update` çalıştır.

## 0.1.0-beta.5

### Yeni

- **Sorgu widget'ları** — Query Explorer'daki herhangi bir sorunun cevabını, PostgreSQL ve ClickHouse'ta salt okunur SQL dahil, panoya tablo, sayı ya da çizgi, çubuk veya pasta grafik olarak koy. SQL düzenleyici veritabanlarını, tabloları ve sütunları önerir; sütunlar sıralanabilir, yeniden adlandırılabilir ve gizlenebilir; uzun değerler tam açılır; `{{from}}` ve `{{to}}` panonun zaman aralığını izler; Claude da panoları bunlarla tasarlayabilir ([Panolar](docs/tr/32-dashboards-views-search.md#sorgu-widgetları)).
- **Pano paylaşımı** — şirket içine, listelenen ofis ya da VPN adreslerine veya herkese açık, yalnızca okunur bir bağlantı; süre sınırı, yeni bağlantı düğmesi ve isteğe bağlı özel alan adıyla ([Panoyu paylaşmak](docs/tr/32-dashboards-views-search.md#panoyu-paylaşmak)).
- **Raporlar** — panoyu PDF, Excel ya da CSV olarak indir, indirme bağlantılarıyla bir Slack kanalına gönder, her gün, hafta içi, her hafta ya da her ay zamanla ve gönderilen raporların geçmişini gör ([Raporlar](docs/tr/32-dashboards-views-search.md#raporlar)).
- **Rapor dönemleri** — bir rapor 366 güne kadar istenen tarihleri kapsayabilir; Bugün, Dün, Bu hafta, Geçen hafta, Bu ay ve Geçen ay tek tıkla seçilir; dışa aktarma adresi `startDate` ve `endDate` alır ([Rapor dönemi](docs/tr/32-dashboards-views-search.md#rapor-dönemi)).

### İyileşen

- **Pull request etki analizi** — okunması daha kolay, sekmeli bir pencere; Claude'un cevabı sığmadığında ya da bozuk geldiğinde analiz artık başarısız olmaz: daha düşük efor ya da daha kısa girdiyle üç kereye kadar yeniden dener.
- **Kurulum betiği** — şeması iki kez yazılmış (`https://https://…`) ya da şemasız bir `--url` örnekle reddedilir, `--domain` yalnızca alan adı alır; şeması iki kez yazılmış bir `WIZMONI_URL` bağlantılarda da düzeltilir.

### Düzeltilen

- Uygulama içi bildirimlerde olay bildirimleri olayın numarası ve başlığı yerine `{number}` ve `{title}` gösteriyordu; eski bildirimler de artık doğru görünür.

### Yükseltme notları

- İki veritabanı migration'ı açılışta kendiliğinden çalışır; önce yedek al.

## 0.1.0-beta.4

### Yeni

- **Olaylar ve nöbet** — ilişkili bulgular sahibi, zaman çizelgesi, runbook'ları ve postmortem'i olan tek bir olaya dönüşür; nöbet çizelgeleri, eskalasyon politikaları, susturmalar ve bakım pencereleri.
- **Daha fazla bildirim kanalı** — Slack'in yanında webhook, PagerDuty, Opsgenie ve e-posta.
- **Güvenilirlik** — hata bütçeli ve burn-rate alarmlı SLO'lar, sentetik kontroller, log sayaçları ve grafiklerde deploy zaman çizelgesi.
- **İzler** — OTLP/HTTP ile OpenTelemetry, servis başına istek, hata ve gecikme serileri, her iz için şelale görünümü.
- **Planlama** — tahminler, what-if yük hedefleri, yük testleri ve kaos çalıştırmaları; hepsi ölçülmüş değerlerden.
- **Maliyetler** — kaynak başına günlük, haftalık ve aylık maliyet, bütçeler, 1.000 mesaj başına maliyet ve kullanılmadan ödenenler; Google Cloud faturasından ya da girilen fiyatlardan.
- **Güvenlik** — açık yönetim portları, anahtar, sertifika ve token'ların yaşı ve bitiş tarihi, proje rolleri, tek oturum açma (Google Workspace, OpenID Connect) ve denetim kaydı dışa aktarımı.
- **Panolar, kayıtlı görünümler ve arama** — kendi panolarınız, filtreleriyle kaydedilen sayfalar ve komutlu ⌘K araması.
- **Durum sayfası ve mobil nöbet** — temalı, yerleşimli ve özel alan adlı herkese açık durum sayfası; telefona kurulabilen `/oncall` görünümü.
- **Teslimat** — canlı iş loglarıyla GitHub pipeline'ları, wizmoni'den deploy ve onaylar, tag deploy'ları, her deploy'dan sonra 30 dakikalık regresyon izleme; inceleme, birleştirme, geçmiş ve Claude etki analiziyle pull request'ler.
- **CI/CD'de Claude** — Claude başarısız bir çalıştırmayı loglarından açıklar ve düzeltme önerir; workflow stüdyosu workflow dosyalarını yazar, denetler ve pull request olarak kaydeder; conflict çözücü çakışan pull request'leri adım adım birleştirir, istenirse Claude önerir.
- **Süreç başına Claude** — her proje her süreç için (sohbet, analizler, teslimat ve diğerleri) Claude modelini ve eforunu seçer.
- **İş çalıştırmaları** — Cloud Run job'ları ve Kubernetes CronJob'ları Çalıştırmalar sekmesi kazanır: çalıştırmalar, görevler, loglar, şimdi çalıştırma, durdurma ve duraklatma.

### İyileşen

- **Yükleme** — sekme geçişleri, kenar menü geçişleri ve her sayfa, eski sayfada donmak yerine tıklandığı anda skeleton ve ince bir ilerleme çubuğu gösterir.
- **Şifre alanları** — her şifre ve secret alanında değeri gösterip gizleyen bir göz düğmesi var.

### Yükseltme notları

- On dört veritabanı migration'ı açılışta kendiliğinden çalışır; önce yedek alın.
- Teslimat bir GitHub token'ı ister: Contents, Workflows, Actions ve Pull requests (okuma ve yazma) ile Metadata izinli fine-grained ya da `repo` ve `workflow` kapsamlı classic ([Teslimat](docs/tr/34-delivery.md)).
- Maliyetlerde gerçek harcama için BigQuery'de Cloud Billing ayrıntılı dışa aktarımı gerekir ([Maliyetler](docs/tr/30-costs.md)).

## 0.1.0-beta.3

### Yeni

- **PostgreSQL kaynakları** — transaction'lar, önbellek isabeti, bağlantılar, kilitler, wraparound, replikasyon ve slot'lar, en ağır tablolar ve sorgular; 15 kural; sürümü, rolü, TLS'i ve `pg_monitor` yetkisini bildiren bir bağlantı testi.
- **ClickHouse kaynakları** — sorgular, insert'ler, part'lar, merge'ler, replikasyon, diskler ve bellek, kendi kurallarıyla.
- **Cluster'lar** — NATS, Redis ya da ClickHouse sunucuları tek bir kaynakta: quorum, lider, split brain ve replika kuralları, yük bir kez sayılır.
- **Server Query Explorer** — her kaynağa türünün ve altyapısının yanıtlayabildiklerini sor; ClickHouse ve PostgreSQL için salt okunur SQL dahil.
- **Explorer'da satır detayı** — her satır eksiksiz açılır, her değer kopyalanır ve satır kendi detayına götürür (bir oturum, bir sorgu, bir ayar).
- **Logs Explorer** — Cloud Logging, Kubernetes, Docker, ClickHouse ve PostgreSQL logları tek bir sorgu diliyle, cluster üyeleri arasında birleştirilmiş.
- **Revizyonlar ve trafik** — bir servisin yayındaki revizyonları ve trafik dağılımı; değişiklikler aynı ekrandan, önce denetlenerek.
- **Sertifikalar** — bir kaynağın her TLS adresi bitiş tarihi, zinciri ve gücüyle; bunlar için kurallar.
- **Her veri deposu için yedek** — NATS stream'leri ve disk snapshot'larının yanında Redis RDB kopyaları, Memorystore dışa aktarımları, ClickHouse dışa aktarımları ve yerel yedekleri, PostgreSQL dökümleri ve platform tanımları.
- **Tahminler** — NATS depolamasının ve Redis belleğinin mevcut hızla ne zaman biteceği.
- **Düzenlenebilir harita** — topoloji haritasındaki kartları taşı; konumlar proje başına saklanır.

### İyileştirmeler

- **Yedekleme politikaları** — kaynak listesi yedeklenecek bir şeyi olan her kaynağı türe göre gruplu gösterir; ipuçları seçilen stratejiye göre değişir.
- **Kaynak kartları ve genel bakış** — ClickHouse, PostgreSQL ve cluster kartları kendi değerlerini gösterir.
- **Asistan** — ClickHouse, PostgreSQL ve cluster'ları tanır; yanıtlayabildiği Explorer ve Logs sorularına bağlantı verir.
- **İmaj** — PostgreSQL 17 istemcisini (`pg_dump`, `pg_dumpall`) taşır.

### Yükseltme notları

- Bir veritabanı migration'ı açılışta kendiliğinden çalışır.
- İsteğe bağlı: `PG_DUMP_BIN` ve `PG_DUMPALL_BIN`, 17'den yeni sunucular için daha yeni bir PostgreSQL istemcisini gösterir.

## 0.1.0-beta.2

### Yeni

- **Bir yol altında çalışmak** — `WIZMONI_BASE_PATH` (kurulumda `--base-path`, `--bind`, `--url`) konsolu başka uygulamalarla paylaşılan bir nginx arkasında `/wizmoni` gibi bir yolda çalıştırır; açılışta ayarlanır, yeniden derleme gerekmez.

### İyileştirmeler

- **Kurulum rehberleri** — Docker Hub'dan Debian ya da Ubuntu, Windows ve macOS'ta adım adım.

## 0.1.0-beta.1

### Yeni

- **İlk açık imaj** — `linux/amd64` ve `linux/arm64`, içinde kendi PostgreSQL'i, Linux, macOS ve Windows için kurulum betikleri.
- **Kaynaklar** — NATS sunucuları, Cloud Run, Kubernetes ya da Docker üzerindeki worker'lar ve API'ler, Redis (kendi kurduğun ya da Memorystore) ve HTTP/TCP endpoint'leri.
- **Bulgular, sistem analizi ve kapasite** — kanıt ve düzeltmeli kurallar, akış dengesi, etki alanı ve yük senaryoları.
- **Flow'lar, yedekler ve bildirimler** — metriklerden aksiyon, NATS stream yedekleri ve disk snapshot'ları, gelen kutusu ve Slack.
- **Claude** — sisteme dair soruları en güncel ölçümlerle Anthropic API ya da Claude Code üzerinden sor.

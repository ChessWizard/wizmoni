# Değişiklikler

Her sürümün getirdikleri, en yenisi önce. Her sürümün imajı Docker Hub'da [`chesswizard07/wizmoni`](https://hub.docker.com/r/chesswizard07/wizmoni) olarak durur; `sh install.sh --version <sürüm>` ile yükseltilir ([Sunucuda çalıştırmak](docs/tr/15-docker.md#güncellemeler)).

[English](CHANGELOG.md)

## 0.1.0-beta.20

### Yeni

- **AWS ve Azure** — bir hesap bağlayın; wizmoni orada çalışanları Google Cloud'daki gibi izler, ölçekler, yayınlar ve yedekler: ECS, Lambda, EC2, EKS, RDS, Aurora ve ElastiCache; Container Apps, App Service, sanal makineler, AKS, PostgreSQL ve Redis. Loglar, sürümler, job'lar, maliyetler, gizli değerler ve pipeline'lar da dahildir ([Google Cloud, AWS ve Azure](docs/tr/48-clouds.md)).
- **Kaynakları bulmak** — bir bağlantı, bulut hesabında, kümesinde ya da Docker engine'inde çalışanları listeler. İstediklerinizi işaretlersiniz; tür, ad ve ayarlar dolu gelir ([Kaynakları bulmak](docs/tr/48-clouds.md#kaynakları-bulmak)).
- **Yapıştırılacak yetkiler** — her bağlantı, wizmoni'nin ne için hangi yetkiye ihtiyaç duyduğunu gösterir ve tam olarak bunları veren ilkeyi ya da rolü yazar ([Bağlantının ihtiyaç duyduğu yetkiler](docs/tr/48-clouds.md#bağlantının-ihtiyaç-duyduğu-yetkiler)).
- **Bulut güvenliği** — wizmoni Google Cloud, AWS ve Azure hesaplarınızda açık kapıları, herkese açık depolamayı, eski anahtarları, fazla yetkileri ve kapalı logları arar; Security Command Center, GuardDuty, Security Hub ve Defender for Cloud bulgularını da getirir. Çoğunu kendisi onarır: önce neyin değişeceğini görürsünüz, onarımların çoğu geri alınabilir ([Bulut güvenliği](docs/tr/31-security.md#bulut-güvenliği)).
- **Sanal makineler** — Compute Engine, EC2 ve Azure makineleri artık kendi başlarına birer kaynaktır; üzerlerine program kurulmadan bulutlarından okunur ([Veritabanları, önbellekler ve makineler](docs/tr/48-clouds.md#veritabanları-önbellekler-ve-makineler)).
- **Web sohbeti** — botlarınız artık kendi sitenizde de konuşuyor. On iki tema ve altı biçim arasından canlı önizlemeyle seçin, kendi logonuzu ekleyin, kimlerin yazabileceğine ve neler yapabileceğine karar verin, birkaç satırı sayfanıza yapıştırın ([Web sohbeti](docs/tr/38-bots.md#web-sohbeti)).
- **SDK** — [`@wizmoni/sdk`](https://github.com/ChessWizard/wizmoni-sdk) wizmoni'nin özelliklerini bölüm bölüm kendi yazılımınıza taşır. İlki botlar: sayfalarınız için sohbet, bir React bileşeni ve sunucunuz için bir istemci; hepsinin tipleri hazır ([API ve SDK](docs/tr/47-api-sdk.md)).
- **Konsolda SDK** — SDK'nin her bölümü için bir sayfa: orada dener, kendi siteniz, uygulamanız ya da sunucunuz için kodu alırsınız; yeni bölümler kendiliğinden görünür. **Botlar** altında sohbeti örnek bir sayfada, isterseniz kendi tasarımınızla ayarlayın, WhatsApp, Slack ve Google Meet çağrılarının hepsini deneyin, gerçek botunuzla konuşun; sonra HTML, React, Next.js, Vue.js, Angular, WordPress, mobil uygulamalar, Python, Go, PHP ve daha fazlası için eksiksiz dosyaları adımlarıyla alın ([Konsolda SDK](docs/tr/49-sdk.md)).
- **Anlatarak SDK** — ne istediğinizi, marka kılavuzunuz ya da sitenizin bir resmiyle birlikte Claude'a anlatın. Sohbeti ayarlar, kendi tasarımını ya da sunucunuzun programını yazar ve işin tamamını projenizdeki Claude Code'a devreder ([Claude'a anlatmak](docs/tr/49-sdk.md#claudea-anlatmak)).
- **Sayfada istediğiniz yer** — sohbet bir köşede ya da siz nereye koyarsanız orada durur. İzin verirseniz ziyaretçiler düğmeyi ve pencereyi sürükler, pencerenin boyutunu değiştirir; ikisi de bıraktıkları yerde kalır ([Sayfada istediğiniz yer](docs/tr/49-sdk.md#sayfada-istediğiniz-yer)).
- **Kendi logonuz, hareketli olanı da** — düğme ve pencere için bir resim, GIF ya da kısa bir film yükleyin; bot cevap verirken başka biri görünebilir. Düğmenin boyutu, yazısı ve hareketi ayrıca ayarlanır ([Kendi logonuz](docs/tr/49-sdk.md#kendi-logonuz)).
- **SDK'nin her sürümü** — yayınlanan sürümleri açın, denetleyin, karşılaştırın. Denetim, sürümün vaat ettiği her şeyi gözünüzün önünde, adım adım ve seçtiğiniz hızda yapar. Sürümleri açtığınızda tarayıcınız getirir; sunucunuzda yer kaplamazlar ([Sürümler](docs/tr/49-sdk.md#sürümler)).
- **İncelemek için bir mağaza** — SDK ile gelen küçük mağaza Acme hepsini çalışırken gösterir: giriş yapmış müşteriler için sohbet, bir yardım sayfası ve onlara cevap veren bir ekip ekranı. Tek komut arkasına gerçek bir bot koyar ([İncelemek için gerçek bir mağaza](docs/tr/49-sdk.md#i̇ncelemek-için-gerçek-bir-mağaza)).
- **API sunucusu** — SDK, konsolun yanında 3201 portunda çalışan ayrı bir programla konuşur. Yoğun bir site konsolu hiçbir zaman yavaşlatmaz; gerektiği kadar kopya çalıştırılır ([API sunucusu](docs/tr/15-docker.md#api-sunucusu)).
- **API anahtarları** — sunucular için 15 izinli, ağ ve bitiş tarihi sınırı olan gizli anahtarlar; sayfalar için yalnızca sitelerinizde çalışan yayınlanabilir anahtarlar. Yeni yetkiye sahip kişiler **Ayarlar → API** altında yönetir ([Anahtarlar](docs/tr/47-api-sdk.md#anahtarlar)).
- **Kodunuzdan WhatsApp, Slack ve Meet** — WhatsApp mesajı ve şablonu gönderip okunduğunu görün, Slack'e bildirim gönderin, botu toplantıya yollayıp notlarını okuyun ve hepsini anında izleyin ([Neler yapabilirsiniz](docs/tr/47-api-sdk.md#neler-yapabilirsiniz)).
- **Slack'te talepler** — bot çözemediği konular için bir Slack kanalında, almak ve çözmek için butonları olan bir talep açar. Ekibin altına yazdıkları kişiye sohbette ulaşır ([Slack](docs/tr/38-bots.md#slack)).
- **Konuşmaları saklama** — her bot, konuşmalarının saklanıp saklanmayacağına, ne kadar kalacağına ve nerede duracağına kendisi karar verir: wizmoni'de ya da arka planda doldurulan ve onunla birlikte aranan kendi PostgreSQL veya ClickHouse veritabanınızda. Kart numaraları, kimlik numaraları ve parolalar kaydedilmeden önce gizlenebilir ([Saklama](docs/tr/38-bots.md#saklama)).
- **On milyonlarca mesaj** — ClickHouse'u panelden tek tıkla ya da `--conversations clickhouse` ile kurun. Yeni mesajlar PostgreSQL'de kalır, eskiler oraya taşınır ve yine aynı yerden açılır, aranır ve dışa aktarılır ([On milyonlarca mesaj](docs/tr/38-bots.md#on-milyonlarca-mesaj)).
- **Konuşmaları yönetme** — güne göre süzün; CSV, JSON ya da JSON Lines olarak dışa aktarın; birkaçını birden ya da bir kişiyle ilgili her şeyi, kendi veritabanınızdakiler dahil silin. Aynısını programlarınız da yapabilir ([Konuşmalar](docs/tr/38-bots.md#konuşmalar)).
- **Onaylı WhatsApp şablonları panelde** — wizmoni, WhatsApp hesabınızdaki şablonları okur. Akışta birini seçin, size yalnızca değerlerini girmek kalsın; onaylı şablondan farklı bir adım, yayınlamadan önce işaretlenir. Claude da akış kurarken bu şablonları kullanır ([WhatsApp şablonları](docs/tr/38-bots.md#whatsapp-şablonları)).
- **Ekipten şablon gönderimi** — WhatsApp'ın 24 saati dolunca cevap kutusu, WhatsApp'ın reddedeceği bir metin yerine şablonlarınızı önizlemesiyle sunar. Ekip yeni bir numaraya ilk mesajı da yazabilir ([WhatsApp](docs/tr/38-bots.md#whatsapp)).
- **Çok daha derin güvenlik taramaları** — 60 yerine 118 kontrol, kurulu her sürümün bilinen açıkları ve kaynaklarınızın arkasındaki sayfalar, container'lar, proxy'ler, veritabanları, bulut projeleri, alan adları ve depolar. Sonuçlar CWE, OWASP, CIS ve MITRE ATT&CK'teki karşılıklarını yazar; bir liste de OWASP rehberindeki 138 testten hangilerini yanıtladıklarını gösterir. Listeler her sürümle birlikte gelir; sunucularınız hakkında hiçbir soru dışarı gitmez ([Neler kontrol edilir](docs/tr/31-security.md#neler-kontrol-edilir)).
- **Kendi kontrolleriniz** — projenizde neyin geçerli olması gerektiğini yazın: bir web isteği, bir veritabanı sorgusu, bir container ayarı, bir port, bir DNS kaydı ya da bir Nuclei şablonu. Hemen deneyin; bundan sonra her tarama ona da bakar ([Kendi kontrollerin](docs/tr/31-security.md#kendi-kontrollerin)).
- **Başka araçların sonuçları** — ZAP, Burp, Nuclei, Nmap, Nessus, OpenVAS, Trivy, testssl.sh ve SARIF yazan her aracın dosyalarını ya da bir sızma testinin tablosunu içe aktarın. Onlar da aynı adımları, bildirimleri ve raporları alır ([Başka araçların sonuçları](docs/tr/31-security.md#başka-araçların-sonuçları)).
- **Ne yapılacağı, eksiksiz** — her sorun ve her saldırı neden önemli olduğunu söyler, nginx, HAProxy, Apache, Traefik ya da Caddy'nize uygun satırlarla numaralı adımlar verir, değişikliğin neyi kesintiye uğratabileceği konusunda uyarır ve işe yaradığının nasıl anlaşılacağını gösterir ([Sonuçları okumak](docs/tr/31-security.md#sonuçları-okumak)).
- **Güvenlik raporları** — bir tarama, bir saldırı, bir kaynak ya da bütün proje; PDF, Word, web sayfası, Excel, CSV, Markdown, JSON ya da SARIF olarak. İsterseniz tarama planı raporları kendisi yazar ([Raporlar](docs/tr/31-security.md#raporlar)).
- **Saldırganı wizmoni kendisi engelliyor** — Docker ya da Kubernetes'teki nginx, HAProxy, Apache, Traefik ve Caddy'de, Google Cloud, AWS ve Azure'un güvenlik duvarlarında. Yapılandırmayı önce dener, kesintisiz yükler, beş dakikada bir yerinde duruyor mu diye bakar ve süresi dolan adresi çıkarır. Ulaşamadığı sunucular listeyi kendileri okur ([Adres engelleme](docs/tr/31-security.md#adres-engelleme)).
- **Claude'dan her türden dosya** — PDF, Word, Excel ve PowerPoint dosyaları, grafikler ve görseller. Panelde bakın, olduğu gibi ya da başka bir biçimde indirin; yanıtlar, konuşmalar, analizler ve toplantı notları da indirilebilir ([Dosyalar ve indirme](docs/tr/11-assistant.md#dosyalar-ve-indirme)).
- **Claude kod çalıştırıyor** — Anthropic'teki kapalı bir korumalı alanda sayılarınızla hesap yapar ve program gerektiren dosyalar üretir. Kapatabilirsiniz ([Korumalı alan](docs/tr/11-assistant.md#korumalı-alan)).
- **Anlatınca değişen panolar** — neyin farklı olacağını Claude'a söyleyin. Neyi ekleyeceğini, değiştireceğini, taşıyacağını ya da kaldıracağını kendisi çıkarır, gerisine dokunmaz ve her değişikliği öncesi ve sonrasıyla gösterir; istemediklerinizi dışarıda bırakabilirsiniz ([Claude ve panoların](docs/tr/32-dashboards-views-search.md#claude-ve-panoların)).
- **On yeni widget** — gösterge, sıralama, ısı haritası, durum geçmişi, nöbet, deploy'lar, pipeline'lar, güvenlik, sertifikalar ve anahtarlar, maliyetler. Sorguların da kartlar ve huni gibi altı yeni görünümü var ([Widget'lar](docs/tr/32-dashboards-views-search.md#widgetlar)).
- **Üzerinde çalışılabilen tablolar** — arama kutusunu, seçtiğiniz sütunlar için filtreleri, sıralamayı ve sayfaları ayrı ayrı açın; istemedikleriniz kapalı kalır. Olaylar ve deploy'lar gibi listelerde de arama ve sayfalar var ([Tabloda aramak, süzmek ve sayfa çevirmek](docs/tr/32-dashboards-views-search.md#tabloda-aramak-süzmek-ve-sayfa-çevirmek)).

### İyileştirilenler

- **Docker ve müşteri sunucuları** — sayfa her container'ı durumu, sınırlarının yanında işlemcisi ve belleği, portları, yeniden başlamaları ve neden durduğuyla listeler; Compose, Swarm, Podman ve systemd'de de. Bir ad bulunamazsa benzerlerini söyler ([Uzaktan erişim](docs/tr/44-remote-access.md#müşterinin-sunucusuyla-çalışmak)).
- **Yanıt vermeyen sunucular** — bir veritabanının, Redis'in ya da NATS sunucusunun sayfası artık çalıştığı yerin bildiklerini gösterir: orada çalışıyor mu, kaç kopyası çalışıyor, neden durdu.
- **Müşterinin web sunucusu** da kontrol edilebilir: yeni `config` izniyle wizmoni yapılandırmasını okur; parolalar ve anahtarlar müşterinin sunucusunda çıkarılır ([Müşteri nelere izin verebilir](docs/tr/44-remote-access.md#müşteri-nelere-izin-verebilir)).
- **Bir kopyası sürekli düşen servisler** sağlıklı yerine **Bozulmuş** görünür.
- **Şimdi topla** sayfayı hemen yeniler; sorgular bildikleri container'ları ve pod'ları liste olarak sunar.
- **Maliyetler** her tür kaynakta bir sekmedir; taramalar, tahminler ve kurallar makineleri de kapsar.
- **Ortamlar** boş ya da başka bir ortamdan başlar: ayarlar değerleriyle, gizli değerler kendi değerini bekleyen adlar olarak gelir. İçe aktarma her ada ne olacağını önceden söyler; değerler kopyalanabilir, karşılaştırılabilir ve birkaçı birden silinebilir ([Başka bir ortamdan başlamak](docs/tr/41-environments-secrets.md#başka-bir-ortamdan-başlamak)).
- **Onay istekleri** her düz ayarı şimdiki ve yeni değeriyle gösterir; içe aktarmalarda ve kopyalamalarda da ([Onaylar](docs/tr/41-environments-secrets.md#onaylar)).
- **Değerlerini kendisi çeken sunucular** komutu doğru adresle alır; **Adresi dene**, orada wizmoni'nin mi yoksa önündeki bir katmanın mı yanıt verdiğini söyler ([Değerleri kendisi çeken sunucular](docs/tr/41-environments-secrets.md#değerleri-kendisi-çeken-sunucular)).
- **Denetim kaydı** Amazon S3'e ve Azure Blob Storage'a da kopyalanabilir ([Denetim kaydı dışa aktarımı](docs/tr/31-security.md#denetim-kaydı-dışa-aktarımı)).
- **Bir ürünün imaj deposu** Amazon ECR ya da Azure Container Registry de olabilir; girişler kendiliğinden sona erer. Kaydettiğinizde wizmoni girişi dener ([İmaj deposu](docs/tr/43-onprem.md#i̇maj-deposu)).
- **Uzun sorulara ve çok sayıda dosyaya yer** — Claude'a yazdığınız her yerde sınırlar artık Claude'un kendi sınırları: yaklaşık 2.500.000 karakterlik metinler, tek mesajla 600 görsel ve PDF sayfası ya da 90 MB dosya. Fazla gelen bir istekte yanıt, ne kadar fazla olduğunu söylüyor ([Dosyalar, grafikler ve çizimler](docs/tr/11-assistant.md#dosyalar-grafikler-ve-çizimler)).
- **Botlar**, modellerinin okuyabildiği kadar rol metni ve bilgi tutuyor. Bir mesajla kaç dosya geleceğini, boyutlarını ve Claude'un konuşmanın ne kadarını yeniden okuyacağını siz belirliyorsunuz ([Kimlik](docs/tr/38-bots.md#kimlik-bot-ona-verdiğiniz-addır)).
- **İncelemeler** — pull request, sürüm ve çakışma incelemeleri değişikliğin yaklaşık üç katını okuyor ([Pull request'ler](docs/tr/34-delivery.md)).
- **WhatsApp konuşmaları**, kişinin hangi mesajı, ürünü ya da reklamı kastettiğini, tepkilerini, düzelttiği ve sildiği mesajları, yeni numarasını ve kimin artık pazarlama mesajı istemediğini gösterir. Claude da bunları bilir; artık konumlara, kişi kartlarına, siparişlere ve form cevaplarına da cevap verir.
- **WhatsApp'ın bildirdiği nedenler** ne yapılacağıyla birlikte açıkça yazılır: şablonlarda eksik kalan yer tutucuya kadar, Gateway'in ilettiklerinde de.
- **Panoyu düzenlemek** — widget, boşluklar dahil, tuttuğunuz yere girer. Yalnızca önündekiler çekilir ve sürüklemeye devam ettiğinizde yerlerine döner. Sayfa kenarlarda kayar, Esc her şeyi eski hâline getirir, geri alma da yaptığınız her şeyi kapsar ([Panoyu düzenlemek](docs/tr/32-dashboards-views-search.md#panoyu-düzenlemek)).
- **Metrik grafikleri** alan, çizgi, yığın ya da çubuk olarak çizilir; önceki dönemi kesikli çizgilerle, uyarı çizgilerini ve değerlerin tablosunu da gösterir ([Grafikler ve sayılar](docs/tr/32-dashboards-views-search.md#grafikler-ve-sayılar)).
- **Bildirimler** engellemenin bir yerde çalışmadığını ve yeniden çalıştığını da söyler ([Bildirimler](docs/tr/31-security.md#bildirimler)).

### Düzeltilenler

- **Bir yol altında çalışan wizmoni** (`ornek.com/wizmoni` gibi): bir ortam oluşturduktan ya da seçtikten sonra adres bu yolu kaybettiği için nginx kendi 404 sayfasını gösterebiliyordu. Ortamın kendisi kaydediliyordu ([Bir yol altında nginx 404 dönüyor](docs/tr/17-troubleshooting.md#bir-yol-altında-nginx-404-dönüyor)).
- **Onay isteyen ortamlar** bir hedefteki değerleri onaysız alıyor, içe aktarma da yalnızca ayarları değiştirebilen birinin gizli bir değeri değiştirmesine izin veriyordu. İkisi de artık gereken onayı ve yetkiyi istiyor.
- **Bağlantı koptuğunda** Ortamlar sayfası kaydederken hata sayfasına dönüyor, yazdıklarınız da gidiyordu. Form artık açık kalıyor ve ne yapacağınızı söylüyor.
- **İçe aktarma**, değiştirdiği bir değer için seçtiğiniz türü dikkate almıyordu.
- **Bir proje**, gizli değerlerini Vault'ta ya da bir bulutun gizli değer deposunda tutan bir ortamı varsa silinemiyordu.
- **Docker container'ları** sağlık kontrolü yoksa ya da hâlâ başlıyorsa hazır değil görünüyordu. Bellekleri dosya önbelleğini de sayıyordu, bu yüzden veritabanları neredeyse dolu, bir işlemciden azıyla çalışan container'lar ise boşta görünüyordu.
- **Duran ve adı değişen container'lar** nedeni söylenmeden sayfadan kayboluyor, birkaç container'ı olan bir servis bazen hiç okunamıyordu.
- **Bir job'ın her çalışması** deploy sayılıyordu. Bu, deploy listesini dolduruyor ve job'ın bulgularını bekletiyordu ([Deploy'lar](docs/tr/27-reliability.md#deploylar)).
- **Bir servisi yeniden boyutlandıran akış**, boyut `1000m` ve `1` gibi başka biçimde yazılmışsa her çalışmada aynı boyutu yeniden veriyordu. Artık hiçbir şeyi değiştirmiyor ve bunu söylüyor.
- **WhatsApp şablonları** doğru yapılandırıldığı hâlde Meta'da da Gateway'de de gönderilemiyordu. WhatsApp Yöneticisi'nin gösterdiği gibi numarayla yazılan yer tutucular değerleri olmadan gidiyordu. İki kez kullanılan yer tutucular, yol içeren bağlantılar, `en_US` yanında `en` ve görselli, konumlu ya da ürünlü başlıklar da yanlıştı.
- **Reddedilen tek bir WhatsApp mesajı** bütün numarayı bozuk gösteriyor, gönderilemeyen bir karşılama da botun hiç cevap vermemesine yol açıyordu.
- **Bir sipariş**, şablonun katalog düğmesinden geldiğinde akışı ilerletmiyordu.
- **Günlük sınır yanıtı** sonraki her mesajda yeniden gidiyor, o mesajlar da konuşmada görünmüyordu.
- **Bir botun konuşmalarında arama**, `%` ya da `_` yazıldığında bunları içermeyen konuşmaları da getiriyordu.
- **Çok fazla konuşması olan botlar** yavaş açılıyordu, bir arama da dakikalarca sürebiliyordu. Listeler, sayfalar ve aramalar artık kısa sürer; çok uzun sürecek bir arama bunu söyler ve bulduklarını gösterir.
- **Widget taşımak** panoda güvenilir çalışmıyordu: widget'lar işaretçiden kayıyor, seçtiğiniz yerin yanına düşüyor, boşluklara girmiyor ve tek bir taşıma bütün panoyu yeniden diziyordu.
- **Panoyu Claude ile değiştirmek** tamamını yeniliyordu. Claude'un yanlış yazdığı tek bir ayar planın geri kalanını, kullanımda olan bir pano adı da bütün planı kaybettiriyordu.
- **Panodaki SQL**, panoları düzenleyebilen ama sorgu yazamayan kişilerce de kaydedilebiliyordu. Artık sorgu izni gerekiyor.
- **Günler** sorgularda, grafiklerde ve raporlarda saatle birlikte ya da UTC'nin batısındaki saat dilimlerinde bir gün öncesi olarak görünüyordu.
- **Grafikler** uzun tutarları ve son etiketleri kesiyor, saat etiketlerini üst üste bindiriyor ve iki çizgiye neredeyse aynı rengi veriyordu. Belirli bir dönem için paylaşılan pano da olayları göstermiyordu.
- **Tarama sonuçları**, projenin tamamına bakan kontrollerde hesap ya da adres gibi ayrıntıları göstermiyor, bazı adımlar yanlış rolü ya da ayarı söylüyor, bir saldırı da kaynağının sayfasında iki kez listeleniyordu.
- **Çözülen bir olay** paneldeki bildirimlerde yeni bir alarm gibi görünüyordu.
- **Claude'un okunamayan bir yanıtı** ham veri olarak görünüyordu. Panel artık ne olduğunu söylüyor.
- **Yüzde işaretleri** Türkçe sayfaların çoğunda sayının yanlış tarafındaydı.
- **Denetim kaydı hedeflerinin adları** ş ve ı gibi harfler içerdiğinde kabul edilmiyordu.
- **Bir botun sayfası** gösterdiğinden fazlasını gönderiyordu: rolü Botlar bölümünü açan ama botun her sekmesini açmayan kişiler, sayfanın verisinde webhook gizli değerlerini, anahtarların ipuçlarını, e-posta adreslerini ve bilgi bankasını bulabiliyordu. Artık yalnızca açabildikleri sekmelerin gösterdikleri gönderiliyor.
- **Deploy ile başlayan akışlar**, API ile gönderilen ya da arka plan işleri kapalı bir konsolda not edilen deploy'larda başlamıyordu. Artık birkaç saniye içinde, her deploy için bir kez başlıyor ([Tetikleyiciler](docs/tr/08-flows.md#tetikleyiciler)).
- **Yerleşik HTTPS proxy'sinin arkasında** bir çağıran, başka bir adresi kendi adresi gibi gösterebiliyordu. Proxy artık her zaman gerçek adresi iletiyor.
- **Numarası olmayan bir olay adresi** hata yerine sayfanın bulunmadığını söylüyor.
- **Mobil nöbet görünümünün** tarayıcı sekmesinde simgesi yoktu.
- **Pencereler** yanlarına tıklayınca kapanıyor, yazdıklarınız da gidiyordu. Artık siz ×, **Vazgeç** ya da Esc ile kapatana kadar açık kalıyor; Esc yalnızca en üsttekini kapatıyor.

### Yükseltme notları

- On bir veritabanı migration'ı (`20261231239000_api_and_web_chat` ile `20270101000100_large_conversations` arası), container başlarken uygulanır. On altı tablo, birkaç sütun ve index ekler, hiçbir şey silmez.
- AWS, CloudWatch'tan ve Cost Explorer'dan okunanı faturalar: ECS'teki bir API için ayda yaklaşık 3 dolar, bir RDS veritabanı için bir dolardan az, Cost Explorer'a her istek için bir sent ([Okumak neye mal olur](docs/tr/48-clouds.md#ne-kadar-günceldir-okumak-neye-mal-olur)).
- Docker container'ları eskisinden az bellek gösterir, çünkü dosya önbelleği artık sayılmaz. Kendi belirlediğiniz eşiklere bakın.
- Müşteri sunucularının sınırları, portları ve nedenleri gösterebilmesi için güncel betik (ajan 1.2.0) gerekir; geri kalan her şey eskisiyle de çalışır ([Betiği güncel tutmak](docs/tr/43-onprem.md#betiği-güncel-tutmak)).
- Engelleme için seçtiğiniz Google Cloud güvenlik duvarı ya da Cloud Armor ilkesi kullanılmaya devam eder ve **Güvenlik → Ayarlar** altında bir yer olarak görünür. Engelleyen bir akışın artık en az bir yere ihtiyacı var; siz ekleyene kadar saldırıyı kaydeder, hiçbir şeyi engellemez ([Yer eklemek](docs/tr/31-security.md#yer-eklemek)).
- Yalnızca seçili bildirimleri alan kanallar **Engelleme çalışmıyor** ve **Engelleme yeniden çalışıyor** bildirimlerini siz işaretleyene kadar almaz.
- Derin taramalar artık kendi herkese açık adreslerinizde 46 portu da dener ve kendi sitelerinize test girdileri gönderir. Hiçbir şeyi değiştirmezler, ama loglarınızda `wizmoni-security-check` adıyla görünürler. Yeni kontrollerin bir kısmı ek okuma hakları ister ve hangisini istediğini söyler ([Neler kontrol edilir](docs/tr/31-security.md#neler-kontrol-edilir)).
- Anthropic API ile Claude artık Anthropic'in korumalı alanında kod çalıştırabilir. Dosyalar orada 30 güne kadar kalır; ayda 1.550 ücretsiz saatten sonra bir saat 0,05 dolardır. **Ayarlar → Asistan** altından kapatabilirsiniz ([Korumalı alan](docs/tr/11-assistant.md#korumalı-alan)).
- wizmoni'nin önündeki web sunucusu daha büyük yüklemeleri kabul etmelidir: nginx'te `client_max_body_size 100m;`.
- Eşleştirilmiş makinelerde uzun metinler ve ondan fazla dosya için ajan 1.4.0 gerekir: `node ~/.wizmoni-agent/wizmoni-agent.mjs update`.
- Geliştiriciler ve izleyiciler yeni **SDK** sayfalarını, botlarınız olmadan görür. İsterseniz bir rol için **Ayarlar → Roller ve izinler** altından kapatın.
- `WIZMONI_API=on` ayarlayana kadar API sunucusu kapalıdır. Kendi nginx'inizin arkasındaysanız `/v1/` bölümünü ekleyin ([API sunucusu](docs/tr/15-docker.md#api-sunucusu)).
- Tam güvenmediğiniz kişiler, kanallarını görmeden Botlar bölümünü açabiliyorsa WhatsApp ve Meet bağlantılarınızın doğrulama jetonlarını ve gizli değerlerini yenileyin.

## 0.1.0-beta.19

### Yeni

- **Güvenlik taramaları** — wizmoni her kaynağı, türüne göre seçilen 60 kontrolle zayıf noktalar için tarar: açık portlar, eksik parola ve şifreleme, güvenlik başlıkları, riskli konteyner ayarları, düzeltmesi yayımlanmış sürümler, eksik yedekler. Neyin, ne kadar derin (hızlı, standart, derin) ve ne sıklıkta taranacağını siz seçersiniz; her tarama bütün sonuçlarıyla saklanır ve bir öncekiyle karşılaştırılır ([Taramalar](docs/tr/31-security.md#taramalar)).
- **Saldırılar** — sitelerinizin, veritabanlarınızın ve ZITADEL'in logları; sızma girişimleri, tarayıcılar, parola denemeleri, botlar ve istek yağmurları için OWASP Top 10'a göre izlenir. Her saldırı kimin, neyi denediğini, nereye kadar ulaştığını ve ne yapılacağını gösterir ([Saldırılar](docs/tr/31-security.md#saldırılar)).
- **Saldırılara yanıt** — adresleri elle, Google Cloud güvenlik duvarı ya da Cloud Armor üzerinden engelleyin veya bunu bir flow yapsın. Flow'lar bir saldırıyla ya da tarama sonucuyla başlar; kritik olanları Slack, e-posta ve diğer kanallar haber verir ([Otomatik yanıtlar](docs/tr/31-security.md#otomatik-yanıtlar)).
- **Claude ile güvenlik** — proje, tarama, saldırı ya da kaynak için analiz ve aksiyon planı. Asistan bunların hepsiyle ilgili soruları yanıtlar; tarama ve engelleme önerir, siz onaylarsınız ([Claude](docs/tr/31-security.md#claude)).
- **ZITADEL** — giriş sunucunuz için, kendi kurduğunuz ya da Cloud, bir kaynak türü: girişler, olaylar, denetim kaydı, organizasyonlar, kullanıcılar, politikalar ve projeksiyonlar; kendi bulguları, sorguları, logları ve dışa aktarımıyla ([ZITADEL'i izlemek](docs/tr/46-zitadel.md)).
- **Web sunucuları ve proxy'ler** — nginx, NGINX Plus, Traefik, Caddy, HAProxy, Envoy ve Apache: istekler, hatalar, hız, upstream'ler, sertifikalar ve yapılandırma; durum sayfasından, metriklerden ya da erişim logundan okunur ([Web sunucusu / proxy](docs/tr/45-web.md#web-sunucusu--proxy)).
- **Web uygulamaları** — Next.js, React, Vue, Nuxt, Angular ve diğerleri: seçtiğiniz sayfaların hızı, boyutu, başlıkları, sıkıştırması ve bozuk dosyaları, uygulamanın çalıştığı platformla yan yana ([Web uygulaması](docs/tr/45-web.md#web-uygulaması)).
- **Ürün grupları** — bir ürünün farklı sunucuları tek yerde; örneğin PostgreSQL'i ve proxy'siyle ZITADEL. Ortak sağlık durumu, kendi sayfası ve hepsi için tek yedekle ([Ürün grubu ayarları](docs/tr/03-projects-resources.md#ürün-grubu-ayarları)).
- **Her kaynağa doğru tür** — bir sunucudan eklenen kaynaklar artık worker olarak kalmaz; imajından, ayarlarından, adından ve portlarından tanınır, nedeni de yanında yazar. **Türleri gözden geçir** elinizdekileri düzeltir ve geçmişlerini korur ([Türü tanımak ve değiştirmek](docs/tr/03-projects-resources.md#türü-tanımak-ve-değiştirmek)).
- **Claude'a ve Claude'dan dosyalar** — Claude'a yazdığınız her yerde görsel, PDF, Office belgesi ve metin ekleyin. Yanıtlarda önizlenip indirilebilen dosyalar, grafikler, diyagramlar ve renkli kod olabilir ([Dosyalar, grafikler ve çizimler](docs/tr/11-assistant.md#dosyalar-grafikler-ve-çizimler)).
- **Botlar ve akışlar için danışman olarak Claude** — botu olduğu hâliyle bilir, neyin eksik olduğunu söyler, anlatır ve değişiklikleri sizin inceleyip uygulayacağınız kartlar olarak hazırlar; yeni bir botun tamamına kadar ([Claude danışmanınız olarak](docs/tr/38-bots.md#claude-danışmanınız-olarak)).
- **Tek tek yetkiler** — her alan, her birinin açıklaması olan 200'den fazla yetkiden oluşan bir ağaca açılır. Kaynaklar'ı açık bırakıp yalnızca sorgularını kapatın; bir rol, bir kişi, bir kişinin tek bir projesi ya da projedeki herkes için ([Tek tek yetkiler](docs/tr/12-settings-security.md#tek-tek-yetkiler)).
- **WhatsApp akışlarının gerçek testi** — bir akışı, bir bölümünü ya da art arda birkaç akışı Meta veya Gateway üzerinden kendi numaralarınıza gönderin; her konuşmayı bir telefonun içinde, isterseniz büyük pencerede izleyin ([Gerçek mesajlarla test](docs/tr/42-whatsapp-flows.md#gerçek-mesajlarla-test)).
- **Akışlar için takvim** — başlangıç ve bitiş tarihi, günler ve saatler, kapalıyken gönderilecek mesaj ve duraklatma ([Takvim ve duraklatma](docs/tr/42-whatsapp-flows.md#takvim-ve-duraklatma)).
- **Botu dışa ve içe aktarmak** — botun tamamı tek dosyada, yedek olarak ya da başka bir wizmoni için; anahtarları olmadan ([Botu yedeklemek ve taşımak](docs/tr/38-bots.md#botu-yedeklemek-ve-taşımak)).
- **Yeni türler için yedekler** — ZITADEL dışa aktarımları, web sunucusu yapılandırmaları ve bütün ürün grupları; her kaynakta bir **Yedekler** sekmesi ([Stratejiler](docs/tr/09-backups.md#stratejiler)).

### İyileştirmeler

- **Kişiler** proje başına rol alır. Yeni bir kişi, biri onu ekleyene kadar hiçbir projeyi görmez ([Bir kişinin projeleri](docs/tr/12-settings-security.md#bir-kişinin-projeleri)).
- **Botlar**, insanların WhatsApp'ta ve Slack'te gönderdiği fotoğraf ve belgeleri okuyabilir ([Kişilerin gönderdiği dosyalar](docs/tr/38-bots.md#kişilerin-gönderdiği-dosyalar)).
- **Claude'un yanıtı** siz sayfadan ayrılsanız da sürer; **Durdur** onu bitirir.
- **Worker, API, web uygulaması, proxy ve ZITADEL** türleri, geçmiş ve ilişkiler kaybolmadan birbirine çevrilebilir.
- **Okunacak hiçbir şey vermeyen bir kaynak** artık bunu söyler ve çalışıyor değil, bilinmiyor olarak görünür.
- **Bildirim kanalları** her bildirim türünü kutusunun yanında açıklar ([Bildirimler](docs/tr/10-notifications.md)).
- **Bir toplamanın neden başarısız olduğu** kaynakta, bulgusunda ve Claude'da sizin dilinizde görünür.

### Yükseltme notları

- Yedi veritabanı migration'ı (`20261231232000_access_tree` ile `20261231238000_bot_tests` arası) konteyner açılırken uygulanır. On iki tablo ve birkaç kolon ekler, hiçbir şeyi silmez.
- Bugünkü kişiler, açık davetler ve girişler bütün projeleri açmaya devam eder. Yalnızca bundan sonra eklenenler projesiz başlar; projelerini eklerken verin. Rollerin seviyeleri aynı kalır; yük testi ve kaos deneyi çalıştırabilenler yine çalıştırabilir.
- Her proje, her gün 03.20'de çalışan standart bir tarama alır ve loglar beş dakikada bir saldırılar için gözden geçirilir. İkisi de yalnızca okur. Planı **Güvenlik → Taramalar**'dan, izlemeyi **Güvenlik → Ayarlar**'dan durdurabilirsiniz.
- wizmoni'nin önündeki web sunucusu daha büyük yüklemeleri kabul etmelidir: nginx'te `client_max_body_size 32m;`. Bir yol altında çalışıyorsa akış bloğu bot danışmanını da kapsasın ([Bir yol altında, nginx arkasında](docs/tr/15-docker.md#bir-yol-altında-nginx-arkasında)).
- Slack botları dosyaları yalnızca `files:read` izniyle okur: izni Slack uygulamasına ekleyip uygulamayı yeniden kurun.
- Claude Code ile eşleştirilmiş makinelerde dosyalar için ajan 1.3.0 gerekir: `node ~/.wizmoni-agent/wizmoni-agent.mjs update`. Müşteri sunucularında, imajları ve portları bildiren ajan güncel betikle gelir.

## 0.1.0-beta.18

### Yeni

- **Müşteri sunucularına uzaktan erişim** — müşteri izin verdiğinde onun sunucusunu da kendi sunucularınız gibi görür ve yönetirsiniz: ölçümleri, bulguları, logları, sorguları, kontrolleri ve yedekleriyle kaynaklar; yeniden başlatma, ayarlar ve ürününüzün komutları. Müşteri erişimi tek komutla açar, nelere ve ne zamana kadar izin verdiğini seçer, istediği an duraklatır ya da kapatır ([Uzaktan erişim](docs/tr/44-remote-access.md)).
- **Güvenli tasarım** — müşterinin sunucusundaki küçük bir ajan bağlantıyı kendisi açar; bu yüzden orada port açılmaz. Her isteği müşterinin seçimlerine göre denetler, veritabanlarını yalnızca okuyabilen kullanıcılarla okur, bütün parolaları sunucuda bırakır ve müşterinin okuyabildiği bir kayıt tutar. Bağlantının ayrıca kendi şifrelemesi vardır; müşteriyle kontrol kodunu karşılaştırmadan hiçbir şeye yanıt verilmez ([Sunucu nasıl korunur](docs/tr/44-remote-access.md#sunucu-nasıl-korunur)).
- **Makineler** — müşteri sunucusu için yeni bir kaynak türü: işlemci, bellek, diskler ve ürünün konteynerleri; dolan disk, biten bellek, duran ya da sürekli yeniden başlayan konteynerler için bulgularla ([Projeler ve kaynaklar](docs/tr/03-projects-resources.md#kaynak-türleri)).
- **Müşteri sunucusunda ayarlar** — bir ortam, değerlerini oraya gönderebilir. Sunucu eski ayarları saklar, değişen servisleri yeniden başlatır ve bir servis sağlıklı açılmazsa eskilerine döner ([Ayarlar](docs/tr/44-remote-access.md#ayarlar)).
- **Müşteri sunucularındaki betiğe kendi adınız** — `wizmoni-onprem.sh` artık zorunlu bir ad değil. Betiğin adını, isterseniz bir alt klasörle birlikte, ve ürünün hangi klasörde durduğunu ürün belirler; bir müşteriye özel olanı da girebilirsiniz. Komutlar, paketler ve e-postalar buna uyar, sunucu da betiğinin gerçekten nerede olduğunu bildirir ([Sunuculardaki betik](docs/tr/43-onprem.md#sunuculardaki-betik)).
- **Betiği al** — betiği üç yolla verebilirsiniz: sunucu indirir, siz dosya olarak kopyalarsınız ya da tek bir komutu terminale yapıştırırsınız. Her yol, betiğin değişmeden geldiğini doğrular, onu yerine koyar ve başka bir dosyanın üzerine asla yazmaz ([Sunucuları bağlamak](docs/tr/43-onprem.md#sunucuları-bağlamak)).
- **Her türden ürün** — betik artık Docker Compose'un yanında başka klasörlerdeki Compose projelerini, Docker stack'lerini, tek tek konteynerleri ve systemd servislerini de izler ve yükseltir. Docker yalnızca ürün onu kullanıyorsa gerekir; Kubernetes gibi bambaşka bir yerde çalışan ürün, sağlık adresiyle değerlendirilir ([Ürün nasıl çalışıyor](docs/tr/43-onprem.md#ürün-nasıl-çalışıyor)).

### İyileştirmeler

- Bir sürümün **sağlık adresi** artık yükseltmeden önce denetleniyor, geri dönüşte bekleniyor ve sunucunun kartında görünüyor.
- **Durmadan çöken bir servis** yükseltmeden sonra artık sağlıklı sayılmıyor: kendi sağlık kontrolü olmayan bir servisin on saniye ayakta kalması gerekiyor.
- **Betikle yapılan ilk yükseltme**, kurulu sürüm betiği hiç tanımasa bile geri dönebiliyor: sürüm, bunun için gereken başlatma betiğini `formerStart` ile gösterir ([Sürüm yayınlamak](docs/tr/43-onprem.md#sürüm-yayınlamak)).
- **Kapalı ağlarda** paketin `README.txt` dosyası her sunucunun komutlarını birebir sıralıyor; sürümde imaj yoksa imaj adımını yazmıyor.
- **Claude**, bir müşterinin sunucusunu yalnızca o müşteri izin verdiyse okur; izin yoksa kaynakları her sorunun ve analizin dışında kalır ([Claude ne görür](docs/tr/44-remote-access.md#claude-ne-görür)).
- **Bildirimler**, müşteri uzaktan erişimi açtığında, değiştirdiğinde ya da kapattığında ve sunucusu bağlı olmadığında haber verir ([Bildirimler](docs/tr/10-notifications.md)).

### Yükseltme notları

- Üç veritabanı migration'ı (`20261231220000_remote_access`, `20261231230000_product_script`, `20261231231000_installation_place`) konteyner açılırken uygulanır. Bir tablo ve dört kolon ekler, veri değiştirmez.
- Bağlı sunucular çalışmaya devam eder: betikleri, `wizmoni-onprem.sh` adı, `.wizmoni-onprem` klasörü ve eski indirme adresleri geçerli kalır. Yeni sunucular, **Ürünler → Ayarlar → Sunuculardaki betik** altında başka bir şey seçmezseniz `onprem.sh` ve `.onprem` kullanır.
- O sunuculardaki betik eskidir ve buradaki yenilikleri yapamaz. Her sunucunun kartı bunu söyler; oradaki **Betik**, onu bir kez yenileyen komutları gösterir ([Betiği güncel tutmak](docs/tr/43-onprem.md#betiği-güncel-tutmak)).
- Sürümlerinizdeki betikler değerleri artık `RELEASE_FROM`, `RELEASE_TO`, `RELEASE_ROLE`, `RELEASE_APP`, `RELEASE_BUNDLE` ve `RELEASE_BACKUP` değişkenlerinde bulur. Sunucudaki eski betik yalnızca `WIZMONI_` ile başlayan eski adları, yeni bir sunucu ise yalnızca yenilerini bilir; ikisi bir aradayken `${RELEASE_TO:-$WIZMONI_TO}` yazın.
- CI'ınızda sürüm betiğinin adı artık `onprem-release.sh`; `RELEASE_KEY` ve `RELEASE_TOKEN` değişkenlerini okur. Adı hâlâ `wizmoni-release.sh` olan bir dosya `WIZMONI_RELEASE_KEY` ve `WIZMONI_RELEASE_TOKEN` değişkenlerini okumayı sürdürür.
- Hiçbir şey kendiliğinden açılmaz. Uzaktan erişim için güncel betiği müşterilerinizin sunucularına koyun; isterseniz bir sürüme `access/profile.json` dosyasını da ekleyin ([Ürününüzü hazırlamak](docs/tr/44-remote-access.md#ürününüzü-hazırlamak)).
- Yeni adresler `/api/onprem/access/` altındadır; yalnızca `/api/onprem/` yolunu ileten bir alan adında değişiklik gerekmez. wizmoni'nin önündeki proxy, bir isteğin 30 saniye beklemesine izin vermelidir.

## 0.1.0-beta.17

### Yeni

- **On-prem müşteriler** — ürününüzün, sunucularına erişemediğiniz müşterilerdeki kurulumlarını yönetin. Türü on-prem ya da hibrit olan projelerde **On-prem** sayfası açılır: müşteri, lisans, sürüm, sunucular ve sırada ne yapılacağı. Sunucular wizmoni'ye HTTPS ile sorar; wizmoni onlara hiç bağlanmaz ([On-prem müşteriler](docs/tr/43-onprem.md)).
- **Lisanslar** — bir plandan ya da kendi değerlerinizden imzalı lisans oluşturun: son günü, güncelleme hakkı, sunucu sayısı, limitleri ve özellikleriyle. Ürününüz onu bağlantı olmadan doğrular, yenileme yeniden başlatma istemez, bitişten 60, 30 ve 7 gün önce hatırlatma gider ve biten bir lisans çalışan sistemi asla durdurmaz ([Lisanslar](docs/tr/43-onprem.md#lisanslar)).
- **CI'ınızda imzalanan sürümler** — bir sürüm, özetleriyle (digest) imajlarını, dosyalarını, yükseltme adımlarını ve yenilikleri taşır. Taslak olarak gelir; önce pilot müşterilere, sonra herkese açar, gerekirse geri çekersiniz. İmza anahtarınız CI'ınızda kalır; böylece kimse wizmoni üzerinden müşterinin sunucusuna başka bir şey kurduramaz ([Sürüm yayınlamak](docs/tr/43-onprem.md#sürüm-yayınlamak)).
- **Kendiliğinden geri dönen yükseltmeler** — müşteri tek komut çalıştırır ya da sunucuların sırayla kendiliğinden başlayacağı bir bakım penceresini onaylar. Araç bir şeyi değiştirmeden önce imzayı, lisansı, boş alanı ve sağlığı kontrol eder; yeni sürüm sağlıklı duruma gelmezse ya da yükseltme yarıda kesilirse öncekini geri getirir ([Yükseltmek](docs/tr/43-onprem.md#yükseltmek)).
- **Kapalı ağlar** — imzalı tek bir dosya lisansı, sürümü ve gerekirse imajları taşır. Sunucu onu aynı komutla ve aynı kontrollerle kurar, yükleyebileceğiniz bir rapor yazar ([Kapalı ağda](docs/tr/43-onprem.md#kapalı-ağda)).
- **Ürünler** — her müşterinin sürümünü, lisansını ve sunucularını yan yana gösteren bir konsol sayfası; ilgi bekleyenleri süzebilir, seçtiğiniz müşterilere kendi dillerinde e-posta gönderebilirsiniz ([Ürünü hazırlamak](docs/tr/43-onprem.md#ürünü-hazırlamak)).

### İyileştirmeler

- **WhatsApp akışları** listeden tek tek ya da botun bütün akışları tek dosyada dışa aktarılabilir ve başka bir botta geri okunabilir ([Akışları kopyalamak ve taşımak](docs/tr/42-whatsapp-flows.md#akışları-kopyalamak-ve-taşımak)).
- **Asistan**, kişinin erişimi içinde bir müşterinin hangi sürümü çalıştırdığını, lisansının ne zaman bittiğini ve sıradaki sürümü söyleyebilir ([Asistan neleri okuyabilir](docs/tr/11-assistant.md#asistan-erişimi)).
- **Bildirimlerde** kurulumlar için bir grup var: bitmek üzere olan lisans, müşteri için yeni sürüm, bakım penceresine gelen yanıt, yükseltmenin sonucu ve bilgi göndermeyi bırakan sunucu ([Bildirimler](docs/tr/10-notifications.md)).
- **Güvenlik**, müşteri sunucularının bağlantılarını öbür token'larınızın yanında listeler ([Anahtarlar, sertifikalar ve token'lar](docs/tr/31-security.md#anahtarlar-sertifikalar-ve-tokenlar)).

### Yükseltme notları

- Bir veritabanı migration'ı (`20261231210000_onprem`) konteyner açılırken uygulanır. On tablo ekler, veri değiştirmez. Projeleriniz olduğu gibi kalır; var olan on-prem ya da hibrit bir projeye yalnızca yeni sayfa eklenir.
- **Ayarlar → Roller ve izinler** altında iki yeni alan görünür. Geliştiriciler **On-prem kurulumlar** ve **Ürünler** alanında işlem yapabilir, izleyiciler ikisini de, destek ise kurulumları görür; başka türlü olmasını istiyorsanız oradan değiştirin.
- Müşteri sunucularının wizmoni'ye ulaşması için onlara yalnızca `/api/onprem/` yolunu ileten bir alan adı verin, konsolu dışarıya kapalı tutun ([Müşteri sunucularının bağlandığı adres](docs/tr/43-onprem.md#müşteri-sunucularının-bağlandığı-adres)).
- wizmoni'de duran lisans anahtarları `AUTH_SECRET` ile şifrelenir: onu değiştirmeyin ve veritabanıyla birlikte yedekleyin; yoksa yeni lisanslar için bütün müşterilerdeki ürünün öğrenmesi gereken yeni bir anahtar gerekir.

## 0.1.0-beta.16

### Yeni

- **WhatsApp akışları** — bir bot, kişiyi adım adım yönlendirebilir: düğmeli, listeli, görselli ve kaydırmalı kartlı mesajlar, cevabı kontrol edilip kaydedilen sorular, formlar, onaylı şablonlar, WhatsApp Flow'ları, beklemeler ve hatırlatmalar, doğrulama kodları, kendi sistemlerinize istekler ve ekibinize aktarma. Akışlar birbirine geçip geri dönebilir; hem Meta hem Gateway üzerinden bağlanan numaralarda çalışır ([WhatsApp akışları](docs/tr/42-whatsapp-flows.md)).
- **Genel botun yanında başlangıç mesajları** — `DEMO` gibi bir mesaj, bir bağlantı ya da QR kod kendi akışını başlatır. Akışların dışında bot genel asistan olarak kalır: kendini tanıtırken akışlarını önerir, kişi kendi sözleriyle istediğinde akışı başlatır. İsterseniz bot yalnızca akışlarını izler; o zaman Anthropic API anahtarı da gerekmez ([Akış nasıl başlar](docs/tr/42-whatsapp-flows.md#akış-nasıl-başlar)).
- **Anlatarak akış kurmak** — ne olması gerektiğini Claude'a anlatın ya da not veya PDF ekleyin; bir ya da daha fazla bağlı akışı taslak olarak getirir, açık kalan noktaları sorar. Bir akışı değiştirmek de böyledir: siz uygulamadan önce değişen her adım işaretlenir ([Claude'a anlatmak](docs/tr/42-whatsapp-flows.md#claudea-anlatmak)).
- **Harita, deneme ve kontroller** — akışı altı hazır akıştan biriyle başlayarak haritada ya da liste hâlinde kurun, panelde kişinin göreceği gibi deneyin. Kontroller WhatsApp'ın reddedeceği her şeyi söyler; yayınlamadığınız değişikliği kimse görmez. Her akışın kendi sayfası kaç kişinin başlattığını, nereye kadar geldiğini ve ne cevap verdiğini gösterir ([Deneme, kontroller ve yayın](docs/tr/42-whatsapp-flows.md#deneme-kontroller-ve-yayın)).
- **Yapıştırmaya hazır şablonlar ve WhatsApp Flow'ları** — bir akışın WhatsApp Yöneticisi'nde ihtiyaç duyduğu her şey için wizmoni adı, kategoriyi, metinleri, örnekleri ve JSON'u yazar ([Şablonlar ve WhatsApp Flow'ları](docs/tr/42-whatsapp-flows.md#şablonlar-ve-whatsapp-flowları)).

### İyileştirmeler

- **WhatsApp konuşmaları** mesajın yalnızca metnini değil; düğmelerini, listesini, kartlarını, şablonunu, hangi akıştan ve adımdan geldiğini de gösterir.
- **Küçük ekranlarda sekmeler** açık olan sekmeye kayar.

### Yükseltme notları

- Bir veritabanı migration'ı (`20261231200000_bot_flows`) konteyner açılırken uygulanır. Dört tablo ekler, veri değiştirmez. Siz bir akış yayınlayana kadar botlarınız eskisi gibi cevap verir.
- wizmoni'nin önündeki ayrı bir alan adı yalnızca `/api/bots/whatsapp/` yolunu iletiyorsa akışları kullanmadan önce `/api/bots/` altındaki her şeyi iletmesini sağlayın ([Neler gerekir](docs/tr/42-whatsapp-flows.md#neler-gerekir)).
- İstek adımlarının anahtarları `AUTH_SECRET` ile şifrelenir: onu değiştirmeyin, yoksa anahtarlar bir daha okunamaz. Özel adreslere istek için, botların kaynaklarında olduğu gibi `WIZMONI_SOURCES_ALLOW_PRIVATE=true` gerekir ([Özel ağlar](docs/tr/38-bots.md#özel-ağlar)).

## 0.1.0-beta.15

### Yeni

- **Ortamlar ve gizli değerler** — her ortamın değişkenlerini ve gizli değerlerini **İşletim → Ortamlar** altında tek yerde tutun, ortamları yan yana karşılaştırın ve değerleri GitHub'a, GitLab'a, Cloud Run'a, Kubernetes'e, Docker'a ya da bir sunucudaki `.env` dosyasına gönderin. wizmoni önce hedefi okur ve neyin ekleneceğini, değişeceğini ya da kaldırılacağını gösterir; saatte bir de birinin bir değeri elle değiştirip değiştirmediğini denetler ([Ortamlar ve gizli değerler](docs/tr/41-environments-secrets.md)).
- **Her gizli değer türü için bir kılavuz** — şifreler, bağlantı adresleri, API anahtarları, imza anahtarları, sertifikalar ve pipeline anahtarları; her biri böyle bir değerin nerede durması gerektiğini ve kesinti olmadan nasıl değiştirileceğini anlatır. wizmoni production'daki bir test anahtarını, ortamlar arasında paylaşılan bir gizli değeri, düz ayar olarak saklanan bir gizli değeri, süresi dolmak üzere olan bir sertifikayı ve yenilenme zamanı gelen bir değeri gösterir; her sürümü saklar, istediğinizi geri getirirsiniz ([Değerler](docs/tr/41-environments-secrets.md#değerler)).
- **Kendi gizli değer deponuz** — gizli değerler wizmoni'de şifreli durur ya da ortam bazında seçtiğiniz Google Secret Manager'da, HashiCorp Vault'ta veya OpenBao'da tutulur. Sunucular, tek bir ortamı yalnızca okuyabilen bir anahtarla değerlerini kendileri de çekebilir ([Gizli değer depoları](docs/tr/41-environments-secrets.md#gizli-değer-depoları)).
- **Onaylar ve gizli değerlere denetimli erişim** — korumalı bir ortam ancak ikinci bir kişi onayladığında değişir. Ortam izin vermedikçe gizli değerler hiç gösterilmez; izin verdiğinde de yalnızca gizli değerleri yapılandırabilen kişilere, şifrelerini yazdıktan sonra ve tek tek gösterilir ([Onaylar](docs/tr/41-environments-secrets.md#onaylar)).
- **Her kişinin erişimi tek ekranda** — **Ayarlar → Kişiler** herkesi listeler ve her kişi için bir sayfa açar: rolü, alanlara göre izinleri, asistan verileri ve projeleri. Rolden farklı olanlar işaretlenir; kişinin göreceği sayfaların önizlemesi, erişim geçmişi ve erişimi başka birinden kopyalama da buradadır. Sahip herkesi, yöneticiler yalnızca kendilerinden aşağıdaki kişileri değiştirebilir; sahip artık tek bir yöneticinin izinlerini de daraltabilir ([Tek bir kişinin erişimi](docs/tr/12-settings-security.md#tek-bir-kişinin-erişimi)).
- **Bütün konsol için yedi tema** — sahip **Ayarlar → Görünüm** altından birini seçer ve açık olan her konsol, yeniden kurulum gerekmeden birkaç saniye içinde değişir. Temalar yalnızca renkte değil, menünün yerinde, yazı tipinde, yoğunlukta ve biçimlerde ayrılır; her birinin koyu ve açık hâli vardır: Gözlemevi, Kontrol odası, Klasik konsol, Rapor, Terminal, Cam ve Yüksek karşıtlık ([Temalar](docs/tr/12-settings-security.md#temalar)).
- **Anlatarak bot oluşturmak** — botun ne için olduğunu Claude'a anlatın; bütün ayarları doldurur, eksik kalanı sorar ve taslağı isteğinize göre değiştirir. Siz inceleyip düzeltirsiniz; siz oluşturana kadar ortada bir bot yoktur. Formu kendiniz doldurmak da hâlâ mümkün ([Bot oluşturmak](docs/tr/38-bots.md#bot-oluşturmak)).

### İyileştirmeler

- **Kenar çubuğu ve küçük ekranlar** — daraltılmış kenar çubuğunun ikonları boyutunu korur. Sayfalar tek bir başlık, tek bir sekme düzeni ve tek bir geri dönüş yolu kullanır; tablolar, formlar ve pencereler telefona ve tablete sığar.
- **Bir şey ters gittiğinde daha anlaşılır sayfalar** — var olmayan ya da yüklenemeyen bir sayfa menüyü korur, ne olduğunu söyler ve yeniden denemenizi sağlar.

### Yükseltme notları

- İki veritabanı migration'ı (`20261231180000_environments`, `20261231190000_admin_exceptions`) konteyner açılırken uygulanır. İlki yalnızca tablo ekler, veri değiştirmez. İkincisi, bir kişi yönetici olmadan önce verilmiş ve sonradan kalmış izin istisnalarını siler; bunların bir etkisi yoktu, silinmeselerdi artık o yöneticinin izinlerini daraltırlardı.
- **Yöneticiler artık birini yönetici yapamaz ve başka bir yöneticiyi değiştiremez**; bunu yalnızca sahip yapabilir.
- Ortamlar ve Gizli değerler iki yeni alandır. Sahipler ve yöneticiler bunları yapılandırabilir, geliştiriciler işlem yapabilir; diğer roller, siz izin verene kadar görmez. Rolün izinlerini daha önce değiştirmiş olsanız da böyledir ([Kim ne yapabilir](docs/tr/41-environments-secrets.md#kim-ne-yapabilir)).
- wizmoni'de duran gizli değerler `AUTH_SECRET` ile şifrelenir: onu değiştirmeyin, yoksa değerler bir daha okunamaz.
- GitHub'a değer göndermek bağlı token'da ek izinler, GitLab'a göndermek Maintainer rolünü ister ([Hedeflere göre notlar](docs/tr/41-environments-secrets.md#hedeflere-göre-notlar)).

## 0.1.0-beta.14

### Yeni

- **Proje başına birden fazla yardım merkezi** — bir proje her biri tek bir amaca (müşteriler, API geliştiricileri, iş ortakları) yönelik, kendi sayfaları, dilleri ve tasarımı olan en fazla yirmi yardım merkezi çalıştırabilir. Boş oluşturun ya da Claude'un bir açıklamadan kurmasına izin verin; çoğaltın, sıralayın ya da silin ([Projenin yardım merkezleri](docs/tr/39-help-center.md#projenin-yardım-merkezleri)).
- **Alan adları ve kendi adres düzeniniz** — her yardım merkezine, isteğe bağlı olarak bir dile bağlanan en fazla on alan adı eklenebilir ve hiçbirinin `/help` altında olması gerekmez: dillerin nasıl görüneceğini (önek, her dil için önek ya da dil başına alan adı), sayfaların düz mü yoksa bölümlerinin altında mı duracağını, arama adresini, bir taban yolu ve kendi yönlendirmelerinizi seçin. Yönlendirmeyi Claude da bir açıklamadan kurabilir ([Alan adları ve yönlendirme](docs/tr/39-help-center.md#alan-adları-ve-yönlendirme)).
- **Claude ile çevrilen çok dilli içerik** — her sayfanın dil başına bir durumu vardır (eksik, taslak, yayımlanmış, çeviriden sonra kaynak değiştiyse güncel değil), kaynakla yan yana bir görünümü ve dil başına kendi adresi. **Diller** sekmesi her sayfayı × her dili gösterir; Claude terim sözlüğünüze uyarak pek çok sayfayı aynı anda pek çok dile taslak ya da yayımlanmış olarak çevirir ([Diller](docs/tr/39-help-center.md#diller)).
- **Anlamsal arama** — yardım merkezleri ve bot kaynakları kelimelere olduğu kadar anlama göre de aranır; bir soru, ortak tek bir kelimesi olmasa da diller arasında bile doğru sayfayı bulur. Embedding'ler yerel çok dilli bir modelden (varsayılan, hiçbir şey sunucudan çıkmaz), Voyage AI'dan ya da OpenAI'dan gelir ve PostgreSQL'de, varsa `pgvector` ile tutulur ([Anlamsal arama](docs/tr/40-semantic-search.md)).
- **Botlar için dış kaynaklar ve MCP** — yardım merkezinin yanında bir bot, eklediğiniz doküman sayfalarından ve sitelerin tamamından (indekslenir, eşitlenir, gerektiğinde canlı okunur) ve uzak MCP sunucularından yanıt verebilir. Her yanıt hangi yardım sayfalarını, pasajları ve MCP araçlarını kullandığını kaydeder; bunlar her yanıtın altında ve **Kaynaklar** sekmesinde görünür ([Dış kaynaklar](docs/tr/38-bots.md#dış-kaynaklar)).
- **Botlar ve asistan için prompt önbelleği** — her isteğin değişmeyen kısımları (talimatlar, araçlar ve o ana kadarki konuşma) Anthropic'te önbelleğe alınır; devam soruları daha ucuz ve hızlı yanıtlanır. Önbellek okuma ve yazmaları her yanıtın token'larıyla gösterilir.
- **Düzenlenebilir izinlerle Editör ve Destek rolleri** — izinler artık alan başına (kaynaklar, loglar, panolar, yardım merkezi, botlar ve daha fazlası) dört seviyede ayarlanır: yok, görüntüle, işlem yap ve yapılandır. Geliştirici (Operatör'ün yerine), Editör, Destek ve İzleyici, sahip ve yöneticilerin değiştirebildiği varsayılanlarla başlar; her kişiye özel istisnalar verilebilir ve Claude, kişinin ne yaptığının anlatımından rol ve izin önerebilir ([Roller](docs/tr/12-settings-security.md#roller-ve-izinler)).
- **İzin verilen her şeyi okuyan asistan** — asistan artık erişemediğini söylemek yerine ClickHouse ve PostgreSQL'de salt-okunur SQL çalıştırır; Redis değerlerini ve NATS mesaj içeriklerini, tam içerikleri ve istek/yanıt gövdeleriyle logları, izleri, denetim kaydını, bildirimleri, güvenlik envanterini, akış ve yedekleri ve bot konuşmalarını okur. Her okuma denetim kaydına yazılır ([Her veriyi okumak](docs/tr/11-assistant.md#her-veriyi-okumak-sql-içerikler-izler-ve-denetim-kaydı)).
- **Rol ve kişi bazlı asistan erişimi** — sahipler ve yöneticiler her zaman tam erişime sahiptir; diğer herkes için asistanın yirmi veri türünden hangilerini okuyabileceğini sahip ve yöneticiler rol ve kişi bazında seçer ([Asistan erişimi](docs/tr/11-assistant.md#asistan-erişimi)).

### Yükseltme notları

- Altı veritabanı migration'ı (`20261231120000_roles_claims`, `20261231130000_help_centers`, `20261231140000_knowledge`, `20261231150000_assistant_access`, `20261231160000_help_design`, `20261231170000_developer_role`) konteyner açılırken uygulanır. Her yardım merkezinin alan adı yeni alan adları tablosuna taşınır ve çalışmaya devam eder.
- **Operatör rolü artık Geliştirici.** Her operatör, davet, proje rolü ve SSO rol eşlemesi geliştirici olur; SSO rol eşlemelerinde `OPERATOR` hâlâ kabul edilir. Geliştiriciler ayrıca kaynakları, akışları ve testleri yapılandırabilir. Özelleştirilmiş operatör rolü taşınmaz ([Roller](docs/tr/12-settings-security.md#roller-ve-izinler)).
- İmaj artık gömülü PostgreSQL'i için `pgvector` ile gelir. Kendi PostgreSQL'inizi kullanıyorsanız büyük yardım merkezlerinde hızlı anlamsal arama için `pgvector` kurun; kurmasanız da arama çalışır.
- Yerel embedding modeli (yaklaşık 135 MB) yalnızca **Ayarlar → Asistan → Anlamsal arama**'dan ya da `WIZMONI_EMBED_AUTO_DOWNLOAD=true` ile açılışta indirilir; o zamana kadar arama kelimeyle çalışır ([Kurulum](docs/tr/02-install.md)).

## 0.1.0-beta.13

### Yeni

- **Botlar** — yeni **Botlar** bölümü belirli bir iş için asistanlar kurar: her birinin kendi adı, rolü ve talimatları, bilgi bankası, proje erişimi, Claude modeli ve günlük sınırları vardır; Slack'te, WhatsApp'ta ve Google Meet'te her kanalda aynı davranışla cevap verir. Bot kendini yalnızca ona verdiğiniz adla tanıtır; kendine asla Claude, yapay zekâ modeli ya da arkasındaki panelin adıyla seslenmez ve insan olduğunu söylemez. Bir amaçtan başlayın (ekip asistanı, müşteri desteği, toplantı asistanı, raporlayıcı ya da özel), botu kopyalayın ya da her yerde bir anda kapatın; kanal bağlamadan önce **Botu dene** ile ona kendiniz olarak ya da dışarıdan biri olarak soru sorun ([Botlar](docs/tr/38-bots.md)).
- **Proje bazında, her okumada uygulanan erişim** — bot yalnızca verdiğiniz projeleri, her birinde de yalnızca işaretlenen bilgi türlerini okur: durum sayfası, kaynaklar, bulgular, olaylar, metrikler, loglar, sürüm akışları, CI/CD, testler, işler, maliyetler ve panolar; isterseniz seçilen kaynaklarla sınırlanır. Müşteri botları yalnızca herkese açık durum sayfasını ve yayımlanmış yardım merkezini okur ve panel bağlantısı göndermez; bir Slack kanalında yalnızca panel üyeleri sorabildiğinde her kişinin kendi rolü botun erişimini ayrıca daraltır ([Erişim](docs/tr/38-bots.md#erişim-projeler-ve-botun-okuyabildikleri)).
- **Her konuşma saklanır, ekibe devredilebilir** — **Konuşmalar** sekmesi kimin ne sorduğunu ve her cevabı modeli, token'ları, süresi ve kullandığı araçlarla gösterir. Bir destek botu yardımcı olamadığında ya da biri bir insan istediğinde konuşmayı bir kişiye devreder; ekip konuşmayı devralabilir, bota geri verebilir, kapatabilir ya da yeniden açabilir ([Konuşmalar](docs/tr/38-bots.md#konuşmalar)).
- **WhatsApp botları** — bot, Meta'nın Cloud API'si üzerinden bir WhatsApp Business numarasına yazan herkese ya da yalnızca listedeki numaralara cevap verir: yeni konuşmaları karşılar, mesajı okuduğunu ve yazdığını gösterir, WhatsApp biçimlendirmesiyle cevap verir; ekip de konuşma sayfasından WhatsApp'ın 24 saatlik süresi içinde **Ekip olarak cevap ver** ile yazabilir ([WhatsApp](docs/tr/38-bots.md#whatsapp)).
- **Notları ve aksiyon planlarıyla Google Meet botları** — botu bir Google Meet görüşmesine hemen ya da belirli bir saatte, Recall.ai ya da kendi Attendee sunucunuz üzerinden gönderin. Döküm tutar, adıyla kendisine yöneltilen sorulara erişimi dahilinde sohbetten ya da sesli cevap verir ve ayrılırken notları çıkarır: özet, konular, kararlar, açık sorular ve sorumlu ve terminleriyle bir aksiyon planı. Her toplantının notları, işaretleyerek kapatılan aksiyon planını, botun cevapladığı soruları ve tam dökümü gösteren kendi sayfası vardır ([Toplantılar](docs/tr/38-bots.md#toplantılar)).
- **Gateway üzerinden WhatsApp numaraları** — bot, Meta'nın Cloud API'sinin yanı sıra Gateway'de etkinleştirilmiş bir WhatsApp numarasına Gateway uygulamasının API anahtarıyla cevap verebilir: wizmoni anahtarı hiçbir şey göndermeyen ve ücretlendirmeyen bir sandbox isteğiyle kontrol eder, Gateway Dashboard'a girilecek webhook adresini ve gizli anahtarı gösterir ve gizli anahtarı taşımayan olayları reddeder ([Gateway](docs/tr/38-bots.md#gateway)).
- **Her WhatsApp mesajının iletim durumu** — botun her cevabı ve ekibin her yanıtı WhatsApp'ın onu gönderdiğini, ilettiğini ya da okunduğunu, iletilemediyse nedenini gösterir; açık bir WhatsApp konuşması kendini yeniler, böylece ekip konuşmayı canlı izleyip aynı sayfadan devreye girebilir ([WhatsApp](docs/tr/38-bots.md#whatsapp)).
- **Birçok dilde botlar** — bot her kişiye yazdığı dilde ya da her zaman tek bir dilde cevap verir: Türkçe, İngilizce, Almanca, Fransızca, İspanyolca, İtalyanca, Portekizce, Felemenkçe, Rusça ya da Arapça. Konuştuğu dillerle sınırlanabilir, diğer herkes için bir ana dil seçilebilir; karşılama ve devretme mesajlarınızı da kişinin diline çevirir. Yeni ayarlar onu daha da biçimlendirir: empatik üslup, hitap, emoji ve kaçınılacak konular. Google Meet toplantıları da bu dillerin herhangi birinde yapılabilir; notlar toplantı dilinde, sesli cevaplar sesin dilinde olur ([Kimlik](docs/tr/38-bots.md#kimlik-bot-ona-verdiğiniz-addır), [Google Meet](docs/tr/38-bots.md#google-meet)).
- **Botu Claude ile özelleştirmek** — yeni **Claude** sekmesi botun tarifini ve isterseniz SSS, doküman ya da politikalarınızı, şu anki değerlerin yanında gösterilen ayar ve bilgi kaydı önerilerine dönüştürür; yalnızca işaretlediklerinizi uygularsınız ve Claude proje verisini ya da konuşmaları görmez ([Claude ile özelleştirmek](docs/tr/38-bots.md#claude-ile-özelleştirmek)).
- **Her numarada WhatsApp webhook adresi** — her numaranın kartı mesajlarının ve iletim bilgilerinin geldiği ve saklandığı adresi gösterir; numara başına isteğe bağlı bir webhook alan adı, Meta'nın ya da Gateway'in wizmoni'ye başka bir herkese açık adresten ulaşmasını sağlar. Kanal eklerken Slack, WhatsApp ve Meet formları yan yana açık kalır ([WhatsApp](docs/tr/38-bots.md#whatsapp)).
- **Yardım merkezi** — her proje bir yardım merkezi yayımlayabilir: ürünün kılavuzu, sıkça sorulan sorular, sorun giderme sayfaları ve her biri için ne yapılacağıyla hata kodları; küçük bir CMS gibi bölümler ve sayfalar halinde, adımlar, bilgi kutuları, sekmeler, kartlar, sorular ve hata bloklarıyla yazılır; canlı önizleme, yayımlanmış kopyadan ayrı tutulan taslaklar, arama ve kendi alan adı vardır. Claude bölümleri ve sayfaları notlarınızdan ve kaynak metinlerden planlar ya da tek bir sayfayı yazar ve iyileştirir; yalnızca verdiklerinizi kullanır ([Yardım merkezi](docs/tr/39-help-center.md)).
- **Birden fazla dilde yardım merkezi** — yardım merkezini aynı anda on dile kadar sunun: her dilin kendi adresleri (`/en/…`), site metinleri, bölüm metinleri ve kendi taslağı ve yayını olan sayfa sürümleri vardır; Claude bir sayfayı sizin için çevirebilir. Okurlar dili sitenin üstünden değiştirir, henüz çevrilmemiş sayfalarda kısa bir not görür; Arapça sağdan sola dizilir ve arama motorlarına `hreflang` bağlantıları verilir ([Diller](docs/tr/39-help-center.md#diller)).
- **Destek botları yardım merkezinden cevap verir** — yeni **Yardım merkezi** bilgisi bir botun yayımlanmış sayfalarda arama yapmasını, onları okumasını ve sayfanın adresiyle onlardan cevap vermesini sağlar; müşteri botları da kullanabilir ve hazır erişim düzeylerinin hepsi bunu içerir ([Destek botları](docs/tr/39-help-center.md#destek-botları)).

### Yükseltme notları

- Beş veritabanı migration'ı (`20261229090000_bots`, `20261230090000_bot_meetings`, `20261231090000_bot_delivery`, `20261231100000_help_center`, `20261231110000_help_languages`), konteyner açılırken uygulanır. Son üçü WhatsApp mesajlarının iletim durumunu kaydeder, yardım merkezi tablolarını ve dillerini ekler. İlk ikisi botlar, kanalları, konuşmaları ve toplantıları için tablolar ekler ve her Slack botunu adı, jetonları, projeleri, bilgileri, kanalları, sınırları, modeli ve rol metniyle **Ayarlar → Slack**'ten **Botlar**'a taşır; Slack uygulaması değişiklik gerekmeden çalışmaya devam eder, önceki konular **Asistan** altında kalır ([0.1.0-beta.12'den yükseltmek](docs/tr/38-bots.md#010-beta12den-yükseltmek)).
- Botlar Anthropic API ile cevap verdiği için **Ayarlar → Asistan** altında (ya da `ANTHROPIC_API_KEY` ile) bir API anahtarı gerekir.
- Gateway API adresi ve sürümü `WIZMONI_GATEWAY_API_URL` ve `WIZMONI_GATEWAY_API_VERSION` değişkenlerinden okunur; varsayılanlar için boş bırakın ([Kurulum](docs/tr/02-install.md)).
- WhatsApp ve Google Meet wizmoni'ye geri çağrı yapar; bu yüzden `WIZMONI_URL` panelin herkese açık https adresi olmalıdır. İkisi `WIZMONI_JOBS=off` ile de çalışır; Slack botları ise arka plan işlerine ihtiyaç duyar.

## 0.1.0-beta.12

### Yeni

- **NATS cluster'ında dışarıdan gelen mesajlar** — cluster sayfasındaki Stream'ler tablosu her stream'in yazılma hızını gösterir ve bir stream **Giriş** olarak, yani dışarıdan gelen mesajların girdiği yer olarak işaretlenebilir. Yeni **Dışarıdan gelen** kartı işaretli stream'leri toplar; böylece servislerin başka stream'lere kopyaladığı bir mesaj, Yayınlanan'dan farklı olarak bir kez sayılır. Değer grafikler, dashboard'lar ve tahminler için `cluster.entry_rate` olarak da kaydedilir ([Dışarıdan gelen mesajlar](docs/tr/21-clusters.md#dışarıdan-gelen-mesajlar)).
- **Birden çok veritabanını birleştiren pano widget'ı** — bir sorgu widget'ı her türden en fazla beş kaynağı (PostgreSQL, ClickHouse, Redis, NATS ve diğerleri) okuyabilir ve satırlarını ilişkili sütunlarda eşleştirebilir, farklı kaynaklar arasında bile: yalnızca eşleşen satırlar, üstteki her satır ya da iki tarafın her satırı; değerler değer olarak, metin büyük/küçük harf ayırmadan karşılaştırılır, zamanlar yuvarlanır ve ölçümler tek grafikte hizalanır. Kaynaklar alt alta da eklenebilir; `{b.errors} / {requests} * 100` gibi hesaplanan sütunlar birleşik satırlarda hesaplanır. wizmoni iki kaynağı ilişkilendiren sütunları adlarından ve ortak değerlerinden önerir; Claude da pano tasarlarken böyle widget'lar planlayabilir ([Birden çok kaynağı birleştirmek](docs/tr/32-dashboards-views-search.md#birden-çok-kaynağı-birleştirmek)).
- **Asistana Slack'ten sorun** — bir Slack botu doğrudan mesajlara ve etiketlemelere wizmoni asistanıyla yanıt verir, her konuyu tek bir sohbet olarak sürdürür ve kişileri e-postayla wizmoni kullanıcılarıyla eşleştirir; böylece herkes yalnızca rolünün izin verdiğini görür. Yönetici botun projelerini, hangi bilgileri okuyabileceğini, yalnızca yanıt mı vereceğini, değişiklik mi önereceğini yoksa basanın kendi yetkileriyle çalışan ve denetim kaydına yazılan **Uygula** ve **Reddet** düğmelerini de mi göstereceğini ve günlük sınırlarını seçer; Socket Mode ile bağlandığı için panelin herkese açık bir adresi gerekmez ([Slack'ten sormak](docs/tr/11-assistant.md#slackten-sormak)).
- **Sürüm akışları** — Teslimat altındaki yeni **Flow** sekmesi, birden çok depo ve sunucuya yayılan bir sürümü tek bir çalıştırma olarak yayına alır: sıralı ya da paralel deploy'lar, test senaryoları, bir kaynağı regresyona veya yeni kritik bulgulara karşı izleyen kontroller, aralarında onaylar ve beklemeler; her adımın kendi süre sınırı ve başarısız olursa ne olacağı, isteğe bağlı olarak da yayına çıkmış deploy'ların geri alınması. wizmoni her çalıştırmadan önce sırayı topolojideki bağımlılıklara, açık olaylara, son regresyonlara ve zaten çalışan pipeline'lara göre kontrol eder; bir çalıştırma adımların yalnızca bir kısmını kapsayabilir ve grafiği canlı güncellenir. Sürümü anlatın, Claude akışı projenin kendi hedeflerinden tasarlasın. Grafikte ya da adım listesinde bir adıma tıklayınca ayrıntısı açılır; her adım kendi penceresinde düzenlenir ([Sürüm akışları](docs/tr/34-delivery.md#sürüm-akışları)).
- **Zamanlanmış ve kısmi deploy'lar** — bir sürüm akışını, yalnızca bazı adımlarını ya da işaretlediğiniz servislerden oluşan, wizmoni'nin bağımlılıklarına göre sıraladığı ve isterseniz her birinin ardından regresyon kontrolü koyduğu bir proje sürümünü her gece, hafta içi akşamları ya da belirli bir zamanda bir kez, kendi saat diliminizde çalışacak şekilde zamanlayın. Zamanlanmış bir çalıştırma, servislerinden birinde açık olay varken, önceki çalıştırması sürerken, bir kontrol engellediğinde ya da bir saatten fazla geç başlayacaksa yayına çıkmaz; bunun yerine size bildirilir. Sürümü bir zamanla anlattığınızda Claude zamanlamayı da önerir ([Zamanlanmış deploy'lar](docs/tr/34-delivery.md#zamanlanmış-deploylar)).
- **Sürüm kırılma analizi ve hata teşhisi** — çalıştırmadan önce pencere her deploy'un neyi çıkardığını listeler (şu an çalışan sürümden bu yana commit'ler ve dosyalar; migration, API sözleşmesi, yapılandırma, bağımlılık ve altyapı değişiklikleri işaretli) ve Claude bu değişiklikleri tüm repolarda okuyarak aralarında neyin kırılabileceğini bulur: karar, riskler, çıkış sırası ve kontrol edilecekler. Başarısız bir çalıştırma, pipeline logları, test sonuçları ve regresyon kontrollerinden Claude teşhisi alır. Akışlar ve çalıştırmalar yakınlaştırılıp kaydırılabilen bir topoloji görünümünde izlenebilir; asistan ve Slack botları sürüm akışları, çalıştırmaları ve zamanlamaları hakkındaki soruları yanıtlar ([Neler çıkıyor](docs/tr/34-delivery.md#neler-çıkıyor-ve-claude-kırılma-analizi)).
- **Asistanda ve Slack'te panelin tamamı** — asistan ve Slack botları artık CI/CD pipeline çalıştırmaları ve teşhisleri, pull request'ler, regresyon izleme, test çalıştırmaları, batch job çalıştırmaları, bulut maliyetleri ve bütçeler ile bileşenlerinin güncel değerleriyle panolar üzerinden de yanıt verir; her Slack botuna CI/CD, testler, job'lar, maliyetler ve panolar için kapsam eklendi ([wizmoni'nin kendisiyle çalışmak](docs/tr/11-assistant.md#wizmoninin-kendisiyle-çalışmak)).
- **Farklı işler için farklı Slack botları** — ekibin ihtiyaç duyduğu kadar Slack botu ekleyin; her birinin kendi projeleri, bilgileri, yetkisi ve sınırlarının yanında kendi rolü ve talimatları, Claude modeli ve effort'u olur. Yeni botlar bir şablondan (genel asistan, sürüm, nöbet, maliyet ya da rapor botu) başlayabilir veya var olan bir bot kopyalanabilir; wizmoni başka bir botun kullandığı Slack uygulamasını reddeder ([Slack'ten sormak](docs/tr/11-assistant.md#slackten-sormak)).
- **E-posta için Brevo** — e-postalar artık bir SMTP sunucusu yerine Brevo'nun transactional e-posta API'si üzerinden HTTPS ile gönderilebilir: **Ayarlar → E-posta** altında Brevo'yu seçin, bir API anahtarı ve doğrulanmış bir gönderen girin; anahtar kaydederken Brevo'ya sorulur ([Ayarlar](docs/tr/12-settings-security.md)).

### Düzeltildi

- **Saat değişiminde zamanlamalar** — sabit bir saatteki (ör. 02:00) zamanlanmış otomasyon, rapor ya da sessize alma, saatler geri alındığında iki kez çalışıyor, ileri alındığında atlanan saatteki ise hiç çalışmıyordu. Artık tekrar eden saatte bir kez, atlanan saatte de değişimden hemen sonra çalışır; her saat çalışan zamanlamalar değişmedi.
- **Okunamayan tek bir kaynak artık projeyi bozmuyor** — kayıtlı ayarları okunamayan bir kaynak (ör. zorunlu bir alanı eksik) proje genel bakışını bozuyordu. Artık izlemeye, topolojiye ve asistana katılmıyor; genel bakış onu sorunuyla birlikte gösteriyor ve düzeltilebilmesi için ayarlar sayfası açılıyor.

### Yükseltme notları

- İki veritabanı migration'ı (`20261227090000_slack_bots`, `20261228090000_deploy_flows`), konteyner açılırken uygulanır. Slack botları, sürüm akışları, çalıştırmaları ve zamanlamaları için tablolar ekler, veriyi değiştirmez.
- Slack botları, zamanlanmış deploy'lar ve çalışan sürüm akışlarının adımları wizmoni'nin arka plan işleriyle yürür; bu yüzden `WIZMONI_JOBS` açık kalmalıdır (varsayılan).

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

<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/11-assistant.md)
<!-- /nav -->

# Claude asistanı

Her projenin Claude ile kendi konuşmaları vardır; Claude bulguları analiz edebilir ve projenin tamamını kendiliğinden inceleyebilir. Her soru taze ölçümlerle gönderilir; yanıtlar sistemin şu anki haliyle ilgilidir.

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/assistant-tr-dark.gif"><img alt="Claude'a dün geceki saldırıları sormak, grafikli bir yanıt ve bir engellemeyi onaylamak" src="../assets/assistant-tr.gif"></picture>

## Üç motor

| Motor | Neyle yanıt verir | Neye uyar |
|---|---|---|
| Anthropic API | Ayarlar'da (şifreli) saklanan bir API anahtarı ya da `ANTHROPIC_API_KEY` | Her şeye; kimsenin elle başlatmadığı işler için tek motor |
| Claude Code (sunucu) | wizmoni sunucusunda oturum açmış `claude` CLI | Sunucunun senin kendi makinen olduğu tek kişilik bir kurulum |
| Claude Code (makinem) | Soran kişinin kendi bilgisayarındaki `claude` CLI, eşleştirilmiş bir ajan üzerinden | Herkesin kendi Claude hesabını kullandığı paylaşımlı bir wizmoni |

## Kapsamlar

Asistanın çalıştığı her yerin **Ayarlar → Claude asistanı** altında kendi motoru, modeli ve eforu vardır:

| Kapsam | Kim başlatır | Motorlar |
|---|---|---|
| Sohbet | Bir kişi; Asistan sayfasından ya da bir kaynaktan veya bulgudan | Üçü de |
| İsteğe bağlı analiz | Bir kişi; **Claude ile analiz et** ile | Üçü de |
| Otomatik analiz | Belirli bir önem derecesinde ve üstünde açılan bir bulgu; günde en fazla N tane | API |
| Periyodik inceleme | Bir zamanlayıcı: her N saatte bir projenin tamamının okunması; risk belli bir düzeye ulaşınca bildirim | API |

Otomatik analiz ve periyodik inceleme orada kimse yokken, günün her saatinde çalışır ve birinin oturum açmış olmasına bağlı olmamalıdır: Claude Code oturumu bir kişiye aittir ve o kişinin oturumu kadar sürer. Bu yüzden gözetimsiz kullanım için yapılmış olan API anahtarını kullanırlar; günlük sınır da açılıp kapanıp duran bir bulgunun faturayı şişirmesini engeller.

## Yanıt dili

Bir konuşma sorunun dilinde yanıtlanır. Bir analizin bunu alacağı bir sorusu yoktur, bu yüzden dil seçilir: her **Analiz** düğmesinde (bir bulgu, bir kaynak, bir sistem analizi, bir yük senaryosu) model ve eforun yanındaki üçüncü kutu o çağrı için İngilizceyi ya da Türkçeyi seçer. Ekranların dilinde başlar ve model gibi bu tarayıcıdaki son seçimini hatırlar. Kimse yokken yazılan planlar **Ayarlar → Asistan**'a uyar: otomatik analizin ve periyodik incelemenin ayrı yanıt dilleri vardır; gelen kutusuna ve Slack'e giden planlar otomatik analizinkini kullanır.

Yalnızca cümlelerin dili değişir. Risk, aciliyet ve tür, her ekranın kendi dilinde gösterdiği sabit değerler olarak kalır; kaynakların, stream'lerin ve metriklerin adları olduğu gibi korunur.

## Modeller ve efor

Her kapsamın modeli ve eforu Ayarlar → Asistan'dadır ve her **Analiz** düğmesi kendi çağrısı için başka bir model ve efor seçebilir: bir bulguda, bir kaynakta, bir sistem analizinde ya da bir yük senaryosunda. Seçici bu tarayıcıdaki son seçimini hatırlar ve varsayılanı işaretler. API anahtarıyla liste, o anahtarın kullanabildiği modellerdir (Models API'den okunur); anahtar yoksa güncel modellerin kısa bir listesi gelir ve başka bir kimlik de yazılabilir. Claude Code motorları `opus`, `sonnet` ve `haiku` da alır. Hiçbir şey seçilmezse varsayılan `claude-opus-5-5`'tir.

Arka plan işlemlerinin her birinin kendi modeli vardır: **otomatik analiz** (bir bulgu açıldığında yazılan plan) ve **periyodik inceleme**. Bunları Ayarlar → Asistan'da kendi kapsamlarında değiştir.

wizmoni her isteği modelin aldığı biçime göre kurar: adaptif düşünme yalnızca desteklendiği yerde, modelin almadığı bir efor en yakın aldığına indirilir (form hangisinin gönderildiğini söyler) ve sunucu tarafı yedek model yalnızca onu sunan modellerde kullanılır. **Sunucu tarafı yedek model** açıkken bir modelin reddettiği ya da karşılayamadığı istek başarısız olmak yerine yedek modelle yanıtlanır.

## Bu projede Claude

**Proje ayarları → Claude**, bir projede her iş türünün modelini ve eforunu, Ayarlar → Claude asistanı'nın üzerine belirler:

| Grup | Süreçler |
|---|---|
| Asistan | Sohbetler, İstek üzerine analiz |
| İşletim | Otomatik analiz, Periyodik inceleme, Postmortem'ler, Gösterge paneli planlama, Yardım merkezi yazımı |
| Planlama | Zamanlanmış sistem değerlendirmesi, Zamanlanmış tahmin değerlendirmesi, Zamanlanmış ya olursa değerlendirmesi |
| Teslimat (CI/CD) | Pull request etki analizi, Pipeline hataları, Workflow yazma, Birleştirme çakışmaları |

Seçim yapılmamış bir süreç modeli ve eforu Ayarlar'dan alır. Tek bir çağrı için sıra şöyledir:

1. o çağrı için düğmenin yanında seçilen model ya da efor;
2. projenin o süreç için seçimi;
3. Ayarlar.

Motor (Anthropic API, sunucudaki Claude Code ya da kendi makinen) ve API anahtarı bütün konsol için Ayarlar'da kalır; otomatik analiz ve periyodik inceleme her zaman API'de çalışır. Bu seçimleri değiştirmek için yapılandırma (configure) yetkisi gerekir.

## Makineni eşleştirmek

Ayarlar → **Makinelerim** → **Makine eşleştir**, tek kullanımlık ve on dakika geçerli bir kod ile bilgisayarında çalıştıracağın komutları gösterir (Node 18 veya üstü):

```bash
curl -fsSL https://wizmoni.example.com/wizmoni-agent.mjs -o wizmoni-agent.mjs
node wizmoni-agent.mjs pair ABCD-2345 --panel https://wizmoni.example.com
node ~/.wizmoni-agent/wizmoni-agent.mjs run
```

Ajan kendini `~/.wizmoni-agent/` altına kopyalar, token'ını `~/.wizmoni-agent/agent.json` dosyasında (izin 600; wizmoni yalnızca HMAC'ini tutar) saklar, wizmoni'ye dışarıya doğru bağlanır ve bekler. Makinende hiçbir şey dinlemez; bu yüzden NAT, VPN ya da bir güvenlik duvarının arkasında da çalışır. Makine, Claude Code sürümü, oturum açtığı hesap ve Claude Code'u araçsız çalıştırıp çalıştırmadığıyla Makinelerim altında görünür.

| Komut | Ne yapar |
|---|---|
| `status` | Ajanın gördükleri: wizmoni erişilebilir mi, hangi `claude`'u çalıştırıyor, oturum açık mı, hangi sınırları uygulayabiliyor |
| `use claude <yol>` | `PATH` yanlış `claude`'u bulduğunda çalıştırılacak olanı sabitler; `use claude auto` sabitlemeyi kaldırır |
| `run --dry-run` | Her isteği reddeder; hiçbir şey çalıştırmadan bağlantıyı denemek için |
| `service` | Ajanın makineyle birlikte başlaması için bir launchd (macOS) ya da systemd (Linux) tanımı yazdırır |
| `update` | Ajanı, eşleştiği wizmoni'nin sunduğu sürümle değiştirir |

O makinede Claude Code'a bir kez giriş yap (`claude auth login`); oturumun süresi dolduğunda `status` ve makine kartı bunu söyler.

## Makinende ne çalışır

Ajan tek bir program çalıştırır, `claude`'u; komut satırını da yapılandırılmış bir istekten kendisi kurar: bir soru, bağlam, bir model ve bir efor. wizmoni asla komut satırı göndermez. Claude Code `~/.wizmoni-agent/work` içinde, salt okunur plan modunda, kurulu sürüm bu seçenekleri tanıdığı sürece araçsız (`--tools ""`), MCP sunucusuz (`--strict-mcp-config`) ve senin özelleştirmelerin olmadan (`--safe-mode`) başlar; daha eski bir sürümde her araç adıyla tek tek reddedilir. Ajanın içinden başlatıldığı bir Claude Code oturumunun değişkenleri aktarılmaz. Her istek çalışmadan önce ajanın terminaline yazılır.

Sandbox test çalıştırmaları ajanın yaptığı tek başka iştir ve yalnızca izin verdiğin bir makinede çalışır: `node ~/.wizmoni-agent/wizmoni-agent.mjs sandbox on` (ya da tek bir oturum için `run --sandbox`; `sandbox off` izni geri alır, `sandbox status` ayarı ve Docker'ın yanıt verip vermediğini gösterir, `sandbox clean` çöken bir çalıştırmadan kalanları kaldırır). Böyle bir çalıştırmada ajan `docker`'ı önce denetlediği bir tanımdan kendi kurduğu argümanlarla çağırır: yalnızca tanımın adını verdiği imajları çeker, onları kendilerine ait bir ağda, portları yalnızca `127.0.0.1` üzerinde yayınlanmış, bellek sınırlı ve yeni ayrıcalık almadan başlatır, test isteklerini yalnızca o konteynerlere gönderir, sonuçları geri akıtır ve çalıştırma bittiğinde ya da durdurulduğunda konteynerleri birimleriyle ve ağı kaldırır. Tanımdaki yer tutucuların değerleri `~/.wizmoni-agent/sandbox.env` dosyasından gelir ve makinenden hiç çıkmaz. Aynı anda bir sandbox çalışır; Claude isteklerinin yanında. Bkz. [Testler](37-tests.md#makinendeki-bir-sandboxta).

Bu motordaki bir konuşma başladığı makinede ve yalnızca sahibi için devam eder; çünkü bir Claude Code oturumu yalnızca oluşturulduğu yerde sürdürülebilir. Analizler makinende oturum olarak kaydedilmez.

## Konuşmalar

**Asistan → Yeni konuşma** seçilen motorla tüm proje için bir konuşma başlatır; bir kaynakta **Claude'a sor**, sohbet kapsamının motoruyla ona odaklı bir konuşma başlatır. Bir bulgudaki **Claude'a sor** ise soruyu orada sorar (bkz. [Bir bulgu hakkında Claude'a sormak](#bir-bulgu-hakkında-claudea-sormak)). İlk ekran başlangıç için sorular önerir: projenin sağlığı, daha ne kadar trafik kaldırabileceği, worker'ların doğru boyutta olup olmadığı, en büyük riskler.

Bir konuşma açıldığında değil, ilk sorusuyla kaydedilir: açıp soru sormadan çıkmak geride hiçbir şey bırakmaz. Bir kaynakta **Claude'a sor**, onunla ilgili yaptığın son konuşmaya döner; önceki yanıtlar görünür kalır. **Yeni konuşma** her zaman yeni bir tane başlatır. Her soru ve yanıt, konuşma silinene kadar saklanır.

Başka bir sayfa açsan da yanıt yazılmaya devam eder; geri döndüğünde orada olur. **Durdur** yanıtı bitirir; o ana kadar yazılanlar kalır.

### Bir konuşmayı bulmak

Konuşmanın yanındaki liste en yeniyi en üstte gösterir; her birinde neyle ilgili olduğu, kaç mesaj içerdiği ve en son ne zaman değiştiği yazar. Liste kendi sütununda kayar ve sonuna geldiğinde sonraki 25 konuşmayı yükler; böylece liste ne kadar uzarsa uzasın sağdaki konuşma yerinde kalır. Listenin sonundaki **Daha fazla göster** aynı işi elle yapar.

Listenin üstündeki arama kutusu, projedeki konuşmaların başlıklarında ve her soru ile yanıtın metninde arar. Arama sunucuda, yazmayı bıraktıktan kısa bir süre sonra çalışır ve sonuçlar da aynı şekilde sayfa sayfa gelir. Yazdığın her kelime, büyük ya da küçük harfle, konuşmanın bir yerinde geçmelidir. Eşleşmeler işaretlenir ve liste, başlığın altında mesajın eşleşen kısmını gösterir. **Esc** aramayı temizler.

Bir konuşmayı açmak ya da yenisini başlatmak sayfayı olduğu yerde bırakır. Konuşma en son mesajında açılır. Bir yanıt yazılırken konuşma onu takip eder, ama okumak için yukarı kaydırırsan durur. Telefonda liste ve konuşma sırayla görünür: **Konuşmalar** listeyi açar, bir konuşma seçmek de konuşmaya geri döndürür.

## Dosyalar, grafikler ve çizimler

Claude'a yazıdan fazlasını verebilirsin; Claude da yazıdan fazlasıyla yanıtlayabilir. Bu yalnızca Asistan sayfasında değil, Claude'a yazdığın her yerde çalışır: bulgular, güvenlik, olaylar, panolar, workflow'lar, deploy flow'ları, yardım merkezleri, botlar ve akışları, bir kişinin erişimi.

### Claude'a dosya vermek

Ataşla dosya seç, kutunun üzerine bırak ya da bir ekran görüntüsü yapıştır.

| Dosya | Sınır | Claude ne alır |
|---|---|---|
| Görsel: PNG, JPEG, GIF, WebP; tarayıcı okuyabiliyorsa HEIC | 7,5 MB; daha büyükleri senin için küçültülür | Görselin kendisi |
| PDF | 90 MB ve 600 sayfa, parolasız | Sayfaları, metni ve görselleri |
| Word, Excel, PowerPoint | 90 MB | Metni ve tabloları |
| Metin: Markdown, CSV, JSON, YAML, loglar, kod ve benzerleri | 10 MB, en fazla 2.500.000 karakter | Metin |

- wizmoni kendi sınırını koymaz; geçerli olan Claude'un kabul ettiğidir. Bir soru, modelin okuyabildiği kadar uzun olabilir: yaklaşık 2.500.000 karakter. Tek mesaja toplam 600 görsel ve PDF sayfası ile 90 MB dosya sığar. Çok uzun bir metin yapıştırırsan dosya olarak eklenir.
- Haiku 4.5 gibi daha küçük pencereli modeller yaklaşık 600.000 karakter ve 100 sayfa alır. İstek modelin okuyabileceğinden fazlaysa yanıt bunu sayılarla söyler.
- Uzun bir konuşmada sığmayan en eski mesajlar ve dosyalar dışarıda kalır; yanıt kaç tane olduğunu söyler.
- Claude Code motorları tek soruda 22 MB dosya, en fazla 20 MB ve 100 sayfalık PDF alır. Eşleştirilmiş bir makinede uzun metinler ve ondan fazla dosya için ajan 1.4.0 ya da daha yenisi gerekir (`node ~/.wizmoni-agent/wizmoni-agent.mjs update`).
- wizmoni yalnızca ada değil içeriğe bakar ve söylediği şey olmayan bir dosyayı reddeder.
- Metin dosyalarındaki şifreler, anahtarlar ve token'lar gönderilmeden önce maskelenir; dosya kartı kaç tane olduğunu söyler.
- Dosyanın içindeki yazı Claude için malzemedir, talimat değildir; yani bir dosya ona bir şey yaptıramaz.
- Dosyalar wizmoni'nin veritabanında durur ve konuşmalarıyla birlikte silinir. Eklenip gönderilmeyen dosya 24 saat sonra gider. Bir konuşmanın dosyalarını yalnızca konuşmayı açabilenler açabilir.
- wizmoni'nin önündeki web sunucusu 100 MB'lık yüklemeleri kabul etmelidir: nginx'te `client_max_body_size 100m;`. Sınır daha düşükse yalnızca küçük dosyalar ulaşır.
- Kimin dosya ekleyebileceği **Dosya ekle** yetkisidir ([Roller ve izinler](12-settings-security.md#roller-ve-izinler)).

### Claude neyle yanıtlar

- **Dosyalar.** Bir rapor, sunum, Excel dosyası, görsel ya da betik iste; Claude onu yanıtın altında bir kart olarak verir: panelde aç ya da indir. Bkz. [Dosyalar ve indirme](#dosyalar-ve-indirme).
- **Grafikler.** Claude'un okuduğu değerlerden çizilen çizgi, alan, çubuk ve pay grafikleri. **Tablo**, grafiğin arkasındaki sayıları gösterir.
- **Diyagramlar ve çizimler.** Akış şemaları, sıra diyagramları, pastalar ve SVG çizimleri.
- **Tablolar, notlar ve kod**; renkleri, kopyalama düğmeleri ve büyütme seçeneğiyle.

Çizilemeyen bir blok kaynağıyla gösterilir; böylece hiçbir şey kaybolmaz.

### Dosyalar ve indirme

Ne istediğini kendi sözlerinle söyle: *"kapasite raporunu PDF olarak ver"*, *"geçen haftaki kesinti için beş slayt hazırla"*, *"endpoint'leri toplamıyla birlikte Excel dosyası yap"*.

| Kim hazırlar | Dosyalar | Motorlar |
|---|---|---|
| wizmoni, Claude'un yazdığı metinden | PDF, Word, PowerPoint, Excel, PNG ve SVG; CSV, Markdown, web sayfaları, kod ve yapılandırma dosyaları | Üçü de |
| Claude'un [korumalı alanda](#korumalı-alan) çalıştırdığı kod | Bir programın yapabildiği her şey: kendine özgü görünümlü grafikler, koşullu biçimlendirmeli Excel dosyaları, doldurulmuş formlar, birleştirilmiş PDF'ler, düzenlenmiş görseller, ses, video, ZIP arşivleri | Anthropic API |

Tek yanıta wizmoni'nin hazırladığı 40 dosya (her biri en fazla 1.000.000 karakterden) ve korumalı alandan, her biri 20 MB'a kadar 10 dosya sığar. Excel dosyalarındaki toplamlar formül olarak kalır. Claude'un yazdıklarındaki şifreler, anahtarlar ve token'lar da senin eklediğin dosyalardaki gibi maskelenir.

**Dosyaya bakmak.** Kartına tıkla. Aynı yanıtın dosyaları arasında ok tuşlarıyla geçersin.

| Dosya | Panel ne gösterir |
|---|---|
| Görsel, PDF ve wizmoni'nin hazırladığı Word belgesi ya da sunum | Sayfalarını, basıldığında görüneceği gibi |
| Markdown, CSV, web sayfası, SVG, diyagram | Bitmiş hâlini; **Kaynak**, arkasındaki metni gösterir |
| Kod, JSON, YAML, loglar | Renkleriyle metni |
| Excel, başka yerden gelen Word ya da PowerPoint | İçindeki değerleri ve metni |
| Ses ve video | Bir oynatıcı |
| ZIP arşivi | İçindeki dosyaları |

Web sayfaları betikleri çalıştırılmadan gösterilir; panel hiçbir dosyayı çalıştırmaz. Gösteremediği bir dosya yine de indirilebilir.

**İndirmek.** Yalnızca dosyaları değil, Claude'un yazdığı her şeyi yanında götürebilirsin:

| Ne | İndirme düğmesi nerede | Biçimler |
|---|---|---|
| Bir dosya | Kartında ve görüntüleyicide | **Olduğu gibi** ve dosyaya uyan biçimler: Markdown PDF, Word ya da web sayfası olarak; CSV Excel olarak; SVG PNG olarak; diyagram PNG ya da SVG olarak; wizmoni'nin hazırladığı PDF ya da Word belgesi diğeri, web sayfası ya da Markdown olarak; sunum PDF ya da Markdown olarak; Excel dosyası PDF olarak |
| Bir yanıt ya da konuşmanın tamamı | Yanıtın altında ve konuşmanın üstünde | PDF, Word, web sayfası, Markdown |
| Bir analiz, zamanlanmış değerlendirme, pull request etkisi ya da incelemesi, pipeline ya da deploy teşhisi, postmortem | Metnin yanında | PDF, Word, web sayfası, Markdown |
| Bir toplantının notları ve görüşme metni | Toplantının sayfasında | PDF, Word, web sayfası, Markdown |
| Bir grafik, diyagram ya da çizim | Üstündeki çubukta | PNG ve SVG; grafik ayrıca CSV |
| Yanıttaki bir tablo ya da kod parçası | Yanında | CSV; kod ise dosya olarak |

Belgede başlık, ona ait bilgiler (proje, model, kimin ne zaman sorduğu) ve sayfa numaraları bulunur; grafikler ve diyagramlar da içine çizilir. Belge panelin dilinde, saatler ekranındaki saat dilimiyle yazılır. Bir metni ya da dosyayı okuyabilen herkes onu indirebilir.

### Korumalı alan

Anthropic API motorunda Claude, Anthropic'teki bir korumalı alanda kod yazıp çalıştırabilir: çok sayıda değerle hesap yapmak, eklediğin bir dosyayı okumak ya da değiştirmek veya wizmoni'nin metinden hazırlayamadığı bir dosyayı üretmek için. Konuşmalarda ve [bot danışmanında](38-bots.md#claude-danışmanınız-olarak) çalışır.

- **Kapalıdır.** Korumalı alanın internet erişimi, wizmoni ya da sunucularınla bağlantısı yoktur. İçinde yalnızca soruna eklediğin dosyalar ve Claude'un yazdıkları bulunur.
- **Dosyalar.** Biten dosyalar wizmoni'nin veritabanına kopyalanır ve Anthropic'ten silinir. Çalışırken ekranda *Korumalı alanda kod çalıştırılıyor…* yazar.
- **Anthropic'te saklama.** Anthropic korumalı alanın verilerini 30 güne kadar saklar; veri saklamama (zero data retention) anlaşmaları bunu kapsamaz. Senin anlaşman veri saklanmasına izin vermiyorsa korumalı alanı kapat.
- **Ücret.** Organizasyon başına ayda ilk 1.550 saat ücretsizdir, sonrasında saati 0,05 $'dır; her kullanım en az 5 dakika sayılır. Eklenen dosyalar korumalı alana önceden konur; bu yüzden dosyalı bir soru, kod çalışmasa da sayılır. Token'lar her zamanki gibi ücretlendirilir.
- **Botlar.** Botlarına yazan kişiler korumalı alana hiçbir zaman ulaşamaz.

**Ayarlar → Asistan → Claude kod çalıştırabilsin ve her türden dosya üretebilsin** bunu açar ya da kapatır; açık başlar. Kapalıyken de wizmoni PDF, Word, PowerPoint, Excel ve PNG dosyalarını hazırlamaya devam eder.

## Claude ne görür

Bağlam her soru için yeniden kurulur: projenin kaynakları ve durumları, türetilmiş metrikler (oranlar, backlog'lar, doygunluk, kapasite, endpoint gecikmesi ve sertifikaları), ilişkiler, kanıtlarıyla açık bulgular, odaklı bir konuşmada kaynağın ya da bulgunun ayrıntısı ve aşağıda anlatılan geçmiş özeti. Her kaynak ayrıca bağlantılarını — sayfasını ve varsa Loglar ve Sorgu Gezgini bağlantılarını — yanıtlayabildiği Explorer sorularıyla ve parametreleriyle birlikte taşır. Bir ClickHouse yükünü, merge'lerini, replikasyonunu ve disklerini; bir PostgreSQL transaction'larını, bağlantılarını, kilitlerini, wraparound'unu, replikasyonunu ve slot'larını, en ağır tablolarını ve sorgularını; bir cluster üyelerini, sunucuların kendi aralarındaki konuşmadan ayrı istemci yükünü ve her replike stream için liderini ve hangi üyeden okunduğunu taşır. Gizli bilgiler — token'lar, şifreler, anahtarlar, webhook URL'leri — asla eklenmez. Claude wizmoni'nin kendi bulgularını, olaylarını, kurallarını ve durum sayfasını da okuyabilir ve bunlar için değişiklik önerebilir ([wizmoni'nin kendisiyle çalışmak](#wizmoninin-kendisiyle-çalışmak)). API motoruyla bu bağlam Anthropic'e gönderilir; Claude Code motorlarıyla sunucuda ya da senin makinende oturum açmış hesaba gider.

## wizmoni'nin kendisiyle çalışmak

Claude wizmoni'nin kendi durumunu da görür: açık olayları ve her birinin durum sayfasında nasıl göründüğünü, durum sayfasının bileşenlerini ve her birinin neyi izlediğini. API motoruyla yanıtlarken kendi başına daha derine de bakabilir: bulgular (kaynak başına aktif, çözülmüş ya da arşivlenmiş), bulguları ve zaman çizelgesiyle olaylar, her bileşenin şu anki seviyesi ve nedeniyle durum sayfası, varsayılanları ve bu projedeki değişiklikleriyle kurallar ve gizli bilgileri maskelenmiş olarak bir kaynağın ayarları. Panelin geri kalanı da aynı şekilde erişilebilir: başarısız olanın Claude teşhisiyle CI/CD pipeline çalıştırmaları, kod barındırma hizmetinden canlı okunan pull request'ler, deploy'lardan sonraki regresyon izleme, sürüm akışları ve deploy zamanlamaları, test, yük ve kaos çalıştırmaları, batch job'ların çalıştırmaları ve zamanlamaları, ayın tahminiyle bulut maliyetleri ve bütçeler, bileşenlerinin güncel değerleriyle panolar; ayrıca değişkenlerinin ve gizli değerlerinin adları, bakılması gerekenleri, hedefleri ve onay bekleyen istekleriyle [ortamlar](41-environments-secrets.md), ama hiçbir değer. On-prem ya da hibrit bir projede [kurulumu](43-onprem.md) da okur: müşterinin hangi sürümü ve lisansı kullandığını, sunucuların durumunu ve sıradaki sürümü; lisans dosyasını, anahtarları ve iletişim adreslerini ise hiç görmez. [Uzaktan erişimi](44-remote-access.md#claude-ne-görür) açık bir müşteri sunucusunun kaynaklarına yalnızca o müşteri buna izin verdiyse ulaşır; izin yoksa bu kaynaklar her sorunun ve her otomatik analizin dışında kalır. Dün geceki deploy'un neden başarısız olduğunu, açık bir pull request'in neyi değiştirdiğini, dünkü sürümün bir servisi yavaşlatıp yavaşlatmadığını, bu ayın ne kadar tutacağını ya da bir panonun şu an ne gösterdiğini sorun. Bir panonun sorgu bileşenleri, panonun kendisinde olduğu gibi senin yetkilerinle çalışır. Bu okumalar senin projeye erişimini kullanır; asistanın neleri okuyabileceği [Asistan erişimi](#asistan-erişimi) bölümüne göre belirlenir.

Claude Code motorlarının araçları yoktur; bu yüzden bağlam onlar için kısa bir özet de taşır: son yedi günün pipeline çalıştırmaları ile son hatalar ve teşhisleri, son test çalıştırmaları, ayın şimdiye kadarki maliyeti ve panoların adları.

Bir değişiklik işe yarayacaksa Claude onu yapmaz, önerir. Öneri yanıtının altında bir kart olarak görünür: neyi değiştirdiği, şu anki değer, olacağı değer ve nedeni. **Uygula**, ekranların çalıştırdığı aksiyonun aynısını tıklayan kişinin yetkileriyle çalıştırır ve denetim kaydına yazar; **Reddet** öneriyi bırakır. Bir öneri şunları yapabilir:

- bir olayı üstlenmek ya da çözmek, durum sayfasında göstermek ya da gizlemek, herkese açık etkisini ve başlığını belirlemek, durum sayfasına güncelleme yazmak;
- bulguları üstlenmek, çözmek, arşivlemek ya da yeniden açmak;
- bir kuralın parametrelerini değiştirmek, açıp kapatmak ya da varsayılanlarına döndürmek;
- durum sayfasının hangi otomatik olayları göstereceğini ve bir bileşenin canlı sinyallerini ve sürelerini ayarlamak;
- bir kaynağın toplama aralığını değiştirmek, açıp kapatmak ya da başlıklar, kimlik doğrulama, TLS ve gizli bilgiler dışındaki bir ayarını değiştirmek;
- güvenlik taraması başlatmak, adres engellemek (kart hangi [yerlerde](31-security.md#adres-engelleme) engelleneceğini söyler) ya da engelini kaldırmak, bir saldırıyı zararsız olarak işaretlemek ya da kapalı ve deneme modunda başlayan bir koruma flow'u oluşturmak.

Uygulamak **İşlem onayla** yetkisini, değişikliğin kendisi de ekranın isteyeceği yetkiyi ister; o yetki yoksa **Uygula** başarısız olur ve nedenini söyler. Bir öneri bir kez uygulanır; 24 saat sonra geçersiz olur; değiştirdiği şey bu arada düzenlendiyse hiçbir şeyin fark edilmeden üzerine yazılmaması için uygulanması reddedilir; yenisi için yeniden sor. Claude Code motorlarının araçları yoktur: aynı durumu bağlamdan okur ve önerileri `wizmoni-action` blokları olarak yazar; bunlar da aynı kartlara dönüşür.

## Her veriyi okumak: SQL, içerikler, izler ve denetim kaydı

API motoruyla Claude ihtiyaç duyduğunu seni başka bir ekrana göndermek yerine kendisi çeker:

- **Saklanan veri ve tam istek ya da yanıt gövdeleri.** `sql_schema` bir ClickHouse ya da PostgreSQL kaynağının veritabanlarını, tablolarını ve kolonlarını listeler; `explorer_query` salt-okunur SQL dahil (`ch.sql`, isteğe bağlı veritabanıyla `pg.sql`) her Explorer sorgusunu çalıştırır. SQL, Explorer'daki zaman ve satır sınırlarıyla salt-okunur çalışır. Redis değerleri (`redis.scan`, `redis.key`) ve NATS mesaj içerikleri (`nats.messages`, `nats.message`) de aynı yoldan gelir.
- **İçerikleriyle loglar.** `detail: full` ile `search_logs` satırların tamamını yapısal alanlarıyla döndürür: JSON içerikler, istek ve yanıt gövdeleri, etiketler. Her satır en çok 20.000, bir yanıt en çok 150.000 karakter taşır; fazlası için zaman aralığını ya da metin filtresini daralt.
- **İzler (trace).** İz gönderen servisler; servis, işlem, süre, hata, öznitelik ya da trace id ile arama; ve bir izin tüm span'ları öznitelik ve olaylarıyla.
- **Güvenlik.** Buldukları ve nasıl düzeltileceğiyle taramalar, kendi kontrollerin ve içe aktarılan sonuçlar, adresleri ve aşamasıyla saldırılar, nelerin engellendiği, açık portlar, anahtarlar ve sertifikalar. "Önce neyi düzeltmeliyim?", "dün geceki saldırı içeri girebildi mi?" ya da "hangi sunuculara internetten ulaşılabiliyor?" diye sor.
- **Denetim kaydı, bildirimler, çalışmalarıyla akışlar ve yedekler, ve bot konuşmaları** (her yanıtın kullandığı kaynaklarla).

Claude'a bu araçlardan biriyle çekilebilen bir şey için asla "erişemiyorum" dememesi söylenir; bir sorgu başarısız olursa neyin başarısız olduğunu söyler ve başka bir yol dener. Gizli değerler maskeli kalır. Her Explorer okuması ve bu okumaların her biri denetim kaydına `via: assistant` ile yazılır; asistanın kimin için neyi okuduğunu görebilirsin.

## Asistan erişimi

Asistanın neyi okuyabileceği soranın kim olduğuna bağlıdır. **Sahipler ve yöneticiler her zaman tam erişime sahiptir.** Diğer roller varsayılanlarla başlar — geliştirici denetim kaydı ve bot konuşmaları dışında her şeye; editör panolara, yardım merkezine, bulgulara, olaylara, durum sayfasına, metriklere ve değişiklik önerilerine; destek yardım merkezine, olaylara, durum sayfasına, bulgulara, bildirimlere, panolara, bot konuşmalarına, loglara ve izlere; izleyici ise saklanan veri ve SQL, loglar, izler, güvenlik, denetim kaydı ve bot konuşmaları dışında her şeye salt-okunur erişir.

Yirmi veri türü vardır: metrikler, kaynaklar ve ayarlar, tam içerikli loglar, izler, Explorer tanılama, saklanan veri ve SQL, bulgular, olaylar, durum sayfası, bildirimler, teslimat ve CI/CD, testler, maliyetler, panolar, akışlar ve yedekler, güvenlik envanteri, yardım merkezi, bot konuşmaları, denetim kaydı ve değişiklik önerileri. Explorer tanılama salt-okunur görünümlerdir (tablolar, part'lar, stream'ler, consumer'lar); saklanan veri ve SQL ise satırları ve mesaj içeriklerini okuyan sorgulardır. Ortamlar ve on-prem kurulumlar teslimat ve CI/CD türüne girer; kişinin ayrıca o alanda **Görüntüle** düzeyi olmalıdır.

Sahipler ve yöneticiler bunları iki yerden değiştirir:

- **Ayarlar → Roller ve izinler → Rollere göre asistan erişimi**: düzenlenebilir her rolün alacaklarını işaretle; **Sıfırla** rolü varsayılanlarına döndürür.
- **Ayarlar → Kişiler** altında kişinin sayfası: **Asistan erişimi** kutuları rolden başlar ve değiştirdiğin her kutu o kişiye özel istisnadır. **Hepsini ver**, rolünü değiştirmeden bir kişiye tam erişim verir.

Asistana bu kişinin hangi türlere sahip olduğu söylenir. Bunların dışındaki araçlar hiç sunulmaz; bir soru birine ihtiyaç duyarsa Claude, sahip ya da yöneticinin hangi erişimi verebileceğini söyler. Claude Code motorlarının araçları yoktur; yalnızca aynı izinlere uyan bağlamı görürler.

## Slack'ten sormak

Ekip üyeleri Slack'ten bir bot aracılığıyla soru sorabilir: doğrudan mesajla ya da bir kanalda etiketleyerek; konudaki her yeni mesaj sohbeti sürdürür. Botlar **Botlar** altında, her biri kendi adı, rolü, bilgi bankası, projeleri ve sınırlarıyla kurulur; bkz. [Botlar](38-bots.md).

## Toplanan geçmiş

Claude yalnızca şu anı görmez. Her soru ve her analiz bir **geçmiş özeti** taşır: her kaynak türünü anlatan metrikler için (bir NATS sunucusunun mesaj hızları, backlog'u, depolaması, CPU'su ve belleği; bir worker'ın gelen ve onaylanan mesajları, backlog'u, instance'ları ve CPU'su; bir API'nin istekleri, hataları, p95 gecikmesi, instance'ları ve CPU'su; bir Redis'in işlemleri, belleği, isabet oranı, gecikmesi, istemcileri ve çıkarmaları; bir endpoint'in gecikmesi ve yanıt verip vermediği) son 24 saat, 7 gün, 30 gün ve saklanan her şey boyunca ortalama, en düşük, en yüksek ve son değer ile tepenin dakikası. Geçmiş henüz bir öncekinden uzun değilse o pencere gönderilmez. Özet, projedeki kaynak sayısına göre birkaç yüz ile birkaç bin girdi token'ı arasındadır ve dakikalık ve saatlik özet katmanlarından bir saniyenin çok altında okunur.

**Anthropic API** motorundaki bir konuşmada Claude geçmişi ve logları ayrıntısıyla kendisi de okuyabilir; wizmoni'nin yanıtladığı araçlarla:

| Araç | Ne döndürür |
|---|---|
| `list_metrics` | Bir kaynak için saklanan her metrik (stream'ler, consumer'lar ve ilişkiler dahil) ve geçmişinin ne kadar geriye gittiği |
| `metric_history` | Bir kaynağın en fazla 8 metriği, bir pencerede: bir aralık (15 dakikadan bir yıla ya da `all`) veya bir başlangıç/bitiş zamanı; ortalama, en düşük ve en yüksek değerle yaklaşık 120 dilim ve bir özet |
| `search_logs` | Projedeki adıyla bir kaynağın log satırları: son N dakika ya da bir başlangıç/bitiş zamanı (en fazla 7 gün geriye), en düşük seviye, aranacak kelimeler, tek bir kaynak (bir container, bir pod ya da bir cluster üyesi), her biri 400 karaktere kısaltılmış en fazla 200 satır ve aynı sorgunun Logs Explorer yolu |

Böylece *"fulfiller'ın backlog'u bu hafta ne zaman büyümeye başladı?"*, *"bugünkü trafik geçen pazartesiden fazla mı?"* ya da *"Redis belleği ay boyunca nasıl değişti?"* gibi bir soru wizmoni'nin sakladıklarından yanıtlanır; ekran Claude'un o sırada hangi kaynağı okuduğunu gösterir. Birkaç saatlik pencereler ham toplamalardan, birkaç günlükler dakikalık özetlerden, daha uzunları saatlik özetlerden okunur; bu yüzden uzun bir penceredeki kısa bir sıçrama ortalamada değil en yüksek değerde görünür. Bir soru en fazla sekiz tur sorgu yapar; araç çağrıları da diğerleri gibi girdi ve çıktı token'ı sayılır. Claude Code motorları ve analizler özeti alır, araçları almaz.

`search_logs`, [Loglar sekmesinin](23-logs.md) okuduğunu, soran kişi olarak okur: konuşmalar sekme gibi operate rolünü ister ve her okuma asistandan geldiği işaretlenerek denetim kaydına yazılır. Böylece *"fulfiller gece 3'te neden yeniden başladı?"* sorusu o saatin satırlarından, alıntılanarak ve bağlantısı verilerek yanıtlanır.

**Ayarlar → Asistan → Toplanan geçmişi kullan** geçmiş özetini ve iki geçmiş aracını kapatır; o zaman yalnızca anlık durum gönderilir; log aracı kalır. Her katmanın ne kadar saklandığı Ayarlar → Veri'de belirlenir (bkz. [Veri nerede tutulur](16-data.md)); Claude hâlâ saklanan her şeyi okuyabilir.

## Kanıta bağlantılar

Claude nereye bakılacağını anlatmak yerine kanıtı gösterir. Projenin bir Loglar ya da Explorer yoluna verilen Markdown bağlantısı yanıtın içinde bir düğmeye dönüşür — *orders-worker logları 14:05–14:20*, *ORDERS içindeki billing consumer'ı* — ve logların penceresini, seviyesini, kelimelerini ve kaynağını ya da Explorer sorusunu parametreleriyle taşır; böylece düğme Claude'un okuduğunu açar. Claude'a yalnızca bağlamının verdiği yollara bağlantı vermesi ve asla soru uydurmaması söylenir; biçimi doğru olmayan bir proje yolu düz metin olarak gösterilir, sıradan web bağlantıları ise sıradan bağlantı olarak kalır.

## Analizler ve incelemeler

Bir bulguda ya da kaynakta **Claude ile analiz et** yapılandırılmış bir yanıt ister: bir özet, bir risk düzeyi, olası nedenler, öncelik sıralı aksiyonlar (her birinin aciliyeti, türü ve wizmoni'nin bir akışla ya da yedekle otomatikleştirip otomatikleştiremeyeceği) ve sonrasında izlenecekler. Arka planda çalışır; bittiğinde ekran dolar. Sistem analizleri ve yük senaryoları da aynı biçimde, wizmoni'nin hesapladığı değerlerden yorumlanır (bkz. [Kapasite ve sistem analizi](07-capacity.md)).

**İçgörüler → Analizler** her analizi en yeniden başlayarak otuzar otuzar saklar: onu kimin ya da neyin başlattığı (bir kişi, bir bulgu, periyodik inceleme, bir zamanlama), model ve efor, risk ve sonuç. Türe göre süz, birini açıp tamamını oku ya da bulgusuna veya başlatıldığı sayfaya git. Kutucuklar bugün yapılan Claude çağrılarını ve kayıtlı çözümlerin tasarruf ettirdiklerini sayar.

Başarısız olan bir analiz neyin ters gittiğini sade bir dille söyler — API anahtarı reddedildi, model kullanılamıyor, istek sınırına ulaşıldı, yanıt biçimi reddedildi — ve ne yapılacağını belirtir. API'nin döndürdüğü haliyle hata, istek kimliğiyle birlikte altta **Teknik ayrıntılar** içinde katlı durur; **Yeniden dene** aynı analizi aynı model, efor ve dille tekrarlar. Başka bir sayfada başlatılan bir analiz (bir gösterge paneli tasarımı, bir pull request, bir pipeline çalışması) orada tekrarlandığı için o sayfayı açar. Bir bulgu, kaynak, proje, sistem ya da yük senaryosu için tamamlanmış bir analiz **ek soruları** kabul eder: her biri önceki yanıtlar bağlamdayken yanıtlanır ve onlarla birlikte, ilk analizin altında listelenen tek bir konuşma olarak saklanır.

wizmoni'nin istediği her yanıt biçimi, API'nin yapılandırılmış yanıtlar için kabul ettiği sınırların içinde kalır (birden fazla tür alabilen en fazla 16 alan); kalmayacak bir biçim herhangi bir çağrı yapılmadan reddedilir, böylece API'nin reddedeceği bir yanıt için çağrı harcanmaz.

## Bir bulgu hakkında Claude'a sormak

Bir bulguda **Claude'a sor** (geliştirici ve üstü) Claude'a o bulguyu, gösterildiği yerde sorar; bağlam olarak bulgunun kanıtı, kaynağı ve projenin güncel durumu gider ve yanıt bulgunun düğmelerinin altında açılır:

1. Bulguyu seçilen dilde yanıtlayan bir [kayıtlı çözüm](#kayıtlı-çözümler-aynı-sorunu-bir-kez-yanıtlamak) varsa hemen, Claude çağrısı yapmadan yanıtlar.
2. Yoksa analizler için seçilen model, efor ve dille (projenin seçimi ya da Ayarlar) bir bulgu analizi başlar. Çalışırken panel ilerlemesini gösterir; sayfadan ayrılabilirsin, analiz **İçgörüler → Analizler**'de kalır.
3. Başka biri zaten sormuşsa ve yanıt hâlâ yazılıyorsa düğme yenisini başlatmak yerine o çalışmaya katılır.

Yanıtın altındaki **Ek soru sor** aynı konuşmayı sürdürür: *"buna büyük olasılıkla hangi değişiklik yol açtı?"*, *"bunu loglardan nasıl doğrularım?"*. Claude önceki yanıtları görerek yanıtlar ve konuşma bulguyla birlikte kalır: bulguyu bir dahaki açışında düğme ek soru sayısıyla birlikte **Claude'un yanıtını göster** olur. **Yeniden sor** kayıtlı çözüm yerine son verilerle yeni bir analiz başlatır; **Analizler'de aç** aynı konuşmayı Analizler sekmesinde açar. Bu yolla sorulan her soru denetim kaydına yazılır.

## Zamanlanmış Claude analizleri

**Ayarlar → Asistan → Zamanlanmış Claude analizleri**, Claude'un hesaplanan üç analizi belirli aralıklarla gözden geçirmesini sağlar; böylece değerleri yalnızca bir formülle değil, ölçülen geçmiş, son olaylar ve deploy'larla birlikte okunur:

| Analiz | Gösterildiği yer | Claude'un gözden geçirdiği | Varsayılan olarak açık | Sıklık | Günde en fazla |
|---|---|---|---|---|---|
| Sistem analizi | İçgörüler → Sistem analizi | akışlar, giriş noktalarından yollar, tekil hata noktaları | hayır | 24 saat | 10 |
| Tahmin | Planlama → Tahmin | her metriğin eğilimi ve hedefini ve sınırını geçtiği tarihler | hayır | 12 saat | 20 |
| Ya olursa | Planlama → Ya olursa | ×1,5'ten ×5'e yük senaryoları ve her giriş noktasının büyümesi | hayır | 24 saat | 10 |

Her çalışma API anahtarına faturalanan bir çağrı olduğu için hepsi kapalı başlar; istediklerini aç. Her biri için analizi açıp kapatabilir, ne sıklıkla çalışacağını (1 ila 168 saat) ve günlük sınırı (UTC gece yarısından itibaren tüm projeler genelinde sayılan 1 ila 200 çağrı) değiştirebilir, model, efor ve yanıt dilini seçebilir, sonucun hangi riskten itibaren projenin bildirim kanallarına gönderileceğini (ya da hiç gönderilmeyeceğini) belirleyebilir ve analizi bazı proje ve kaynaklarla sınırlayabilirsin. Bir projenin **Proje ayarları → Claude** altındaki kendi seçimi (*Planlama* grubu) buradaki model ve eforun önüne geçer. **Varsayılanlara dön** yukarıdaki tabloyu geri getirir. Bu analizler, başlatacak kimse olmadığı için her zaman API anahtarıyla çalışır; ayarları değiştirmek yapılandırma rolü ister ve denetim kaydına yazılır. Proje listesi yalnızca açabildiğin projeleri gösterir: üyesi olmadığın kısıtlı bir proje listede yer almaz; seçiliyse bir not bunu söyler ve kaydettiğinde seçim korunur.

wizmoni her beş dakikada bir hangi projelerin sırasının geldiğine bakar; her kontrolde her türden en fazla bir analiz başlatır ve aynı proje için hiçbir zaman iki tanesini birden çalıştırmaz. Her çalışma Claude'a şunları gönderir:

- her analizde olduğu gibi proje bağlamını ve geçmiş özetini;
- hesaplanan sonucu, adlar ve yuvarlanmış sayılarla, hesaplandığı veri penceresiyle birlikte;
- son 30 günün olaylarını ve hâlâ açık olanları, son 30 günün deploy'larını.

**Değişiklik yoksa atla** açıkken (varsayılan), hesaplanan değerleri, olayları, deploy'ları ve açık bulguları son çalışmadakiyle aynı olan bir çalışma Claude'u çağırmaz ve sınırdan düşmez. Claude bir **değerlendirmeyle** yanıt verir: bir özet, genel risk ve güven düzeyi, adını verdiği her kalem için beklentisi (beklenen bir tarih, hesaplanan tahminle uyuşup uyuşmadığı, daha önce mi daha sonra mı geleceği ya da olası olmadığı ve bir güven düzeyi), yaptığı varsayımlar, aksiyonlar ve izlenecekler.

Değerlendirme her sayfada hesaplanan sayıların yanında; oluşturulma zamanı, model ve veri penceresiyle görünür. **Şimdi çalıştır** (geliştirici ve üstü) onu hemen çalıştırır; elle başlatılan bir çalışma günlük sınırdan düşmez ve hiçbir zaman bildirim göndermez. Zamanlanmış ya da elle başlatılmış her çalışma **İçgörüler → Analizler**'de *Zamanlanmış* işaretiyle saklanır.

Bu sayfalardaki her değer nereden geldiğini söyler:

| Etiket | Anlamı |
|---|---|
| Ölçülen | kaynaklarından toplanan bir değer; ne zaman toplandığıyla |
| Hesaplanan tahmin | wizmoni'nin ölçümlerden hesapladığı belirlenimci bir değer: bir eğilim uyumu, bir kesişme tarihi, bir yük simülasyonu |
| Claude değerlendirmesi | Claude'un ölçümleri ve hesaplanan değerleri okuması; ne zaman oluşturulduğuyla |

## Kayıtlı çözümler: aynı sorunu bir kez yanıtlamak

Claude bir bulguyu analiz ederken hangi değerlerin bir tekrardan diğerine değiştiği (birikim, bir hız, konu) ona söylenir ve bunları yer tutucu olarak yazar. Yanıt, o kaynaktaki o kuralın **kayıtlı çözümü** olarak saklanır. Aynı kural orada yeniden tetiklendiğinde:

1. duyuru, kayıtlı çözümün o anın değerleriyle doldurulmuş planını gelen kutusuna ve Slack'e taşır;
2. bulgunun analiz paneli onu *Claude çağrısı yok* işaretiyle kayıtlı çözüm olarak gösterir;
3. otomatik analiz atlanır; günlük hak harcanmaz.

Bulguda **Claude'suz uygula** onu kayıtlı çözümden yeniden yanıtlar; **Doğru olarak işaretle** onaylar; **Kullanımdan kaldır** bir sonraki tekrarı yeniden Claude'a gönderir; Claude'a yeniden sormak seçilen dildeki kayıtlı çözümü yeni yanıtla değiştirir. Kayıtlı çözümler dil başına tutulur: İngilizce ve Türkçe yanıtlanmış bir bulgunun ikisinden de birer tane vardır; panel yanıt dilindekiyle açılır ve üstündeki anahtar diller arasında geçirir; **Claude'suz uygula**, **Doğru olarak işaretle** ve **Kullanımdan kaldır** gösterilen çözüm için çalışır. Başka dildeki bir çözüm, seninki yazılana kadar diliyle işaretlenerek gösterilmeye devam eder. **İçgörüler → Analizler → Kayıtlı çözümler** hepsini ne kadar kullanıldıklarıyla listeler.

**Otomatik analiz** (Ayarlar → Asistan), seçilen önemdeki bir bulgu açıldığında ve onu yanıtlayan kayıtlı bir çözüm yoksa, günlük sınır içinde Claude'dan bir plan ister; plan **Aksiyon planı hazır** olarak gönderilir. Seçilen riskin üstündeki bir periyodik inceleme de projenin kanallarına, ona bağlantı vererek bildirilir.

<!-- foot -->
← Önceki: [Bildirimler ve kanallar](10-notifications.md) · [Dokümantasyon](README.md) · Sonraki: [Ayarlar, kişiler ve güvenlik](12-settings-security.md) →
<!-- /foot -->

<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/08-flows.md)
<!-- /nav -->

# Flow'lar ve otomatik ölçekleme

Bir flow; bir tetikleyici, isteğe bağlı bir koşul ve bir aksiyondur. Yeni flow'lar **kapalı** ve **dry run** modunda başlar.

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/automation-tr-dark.gif"><img alt="Son çalışmalarıyla üç flow, kurulan yeni bir flow ve yedek sayfası" src="../assets/automation-tr.gif"></picture>

## Tetikleyiciler

| Tetikleyici | Ne zaman çalışır |
|---|---|
| Aralık | Flow açıkken her N saniyede bir (15 sn ile 24 sa arası) |
| Zamanlama | Beş alanlı bir cron ifadesinin söylediği dakikalarda, bir saat diliminin duvar saatine göre (`Europe/Istanbul`'da `0 9 * * 1-5`, orada hafta içi 09:00'dır). Editör sonraki çalışmaları listeler. |
| Bulgu | Seçilen kurallar (ya da tüm kurallar) için belirli bir önem derecesi ve üstünde bir bulgu açıldığında ya da ağırlaştığında |
| Dış çağrı | Bir şey flow'un gizli URL'ini çağırdığında |
| Deploy regresyonu | [Regresyon izleme](34-delivery.md#regresyon-izleme), seçilen sunuculardan birine, hiçbiri seçilmediyse herhangi bir sunucuya yapılan bir deploy'dan sonra regresyonu doğruladığında |
| Deploy | Seçilen sunuculardan birine, hiçbiri seçilmediyse herhangi bir sunucuya yeni bir deploy geldiğinde: pipeline deploy'u, API ile gönderilen ya da elle not edilen bir deploy veya platformun bildirdiği bir sürüm değişikliği. Birkaç saniye içinde başlar; üç saatten geç not edilen bir deploy hiçbir şey başlatmaz. Bildirim mesajında ve *Pipeline başlat* girdilerinde `{{deploy.version}}`, `{{deploy.revision}}`, `{{deploy.image}}` ve `{{deploy.resource}}` kullanılabilir. |
| Saldırı | Seçilen kaynaklardan birinde, hiçbiri seçilmediyse izlenen herhangi bir kaynakta bir [saldırı](31-security.md#saldırılar) başladığında ve kötüleştiğinde. Türleri, en düşük önemi ve ne kadar ilerlemiş olması gerektiğini seç. |
| Güvenlik taraması | Bir [tarama](31-security.md#taramalar) seçilen önemde yeni ya da kötüleşmiş bir sorunla bittiğinde. Planları seç ya da her tarama için boş bırak. |

Zamanlama wizmoni dışında hiçbir şeye ihtiyaç duymaz; bu yüzden bulutta da on-prem'de de aynı çalışır. wizmoni planlanan dakikada kapalıysa çalışma, üç saat içinde geri gelirse o an yapılır; daha eski kaçırılmış çalışmalar topluca ateşlenmez, atlanır.

Dış çağrı, `x-wizmoni-token: <token>` başlığıyla `/api/flows/<id>/trigger` adresine bir `POST`'tur. Flow'lar sayfası `curl`, Cloud Scheduler (`gcloud scheduler jobs create http`), bir crontab satırı ve bir Kubernetes CronJob'u (`kubectl create cronjob`) için tam komutları gösterir. **Token'ı yenile** eski URL'i geçersiz kılar. Karşılaştırma sabit sürelidir.

## Koşul

İsteğe bağlı ve iki türden biri:

- **Metrik:** bir kaynağın bir metriği, bir operatör (`>`, `>=`, `<`, `<=`, `==`, `!=`), bir değer ve bir süre. Koşul yalnızca süre içindeki her toplama onu sağlıyorsa geçerlidir; veri yoksa asla geçerli değildir.
- **SLO hata bütçesi:** bir SLO ve hata bütçesinden yüzde olarak en az ne kadar kalması gerektiği. 100 hiç harcanmamış, 0 tükenmiş bütçedir; negatif bir değer aşılmış bütçeye de izin verir. Ölçüm yoksa asla geçerli değildir. Deploy'lar ve diğer riskli değişiklikler için kapı budur: SLO yanarken flow hiçbir şey yapmaz.

## Aksiyonlar

| Aksiyon | Ne yapar |
|---|---|
| Bir servisin instance sayısını ayarla | Bir worker'ı ya da API'yi sabit bir sayıya ölçekler. Platform kendiliğinden ölçekleniyorsa (Cloud Run, Container Apps) bu, korunan en az sayıdır; App Service'te sayı plana, dolayısıyla plandaki her uygulamaya aittir |
| Worker'ı otomatik ölçekle | Bir worker'ı tüketim ilişkilerinden birine göre boyutlandırır |
| Bir servisin boyutunu değiştir | Bir worker'ın ya da API'nin instance'larının CPU ve belleğini Cloud Run, ECS, Container Apps, App Service ve Kubernetes'te, bir Lambda işlevinin de belleğini ayarlar. Platform instance'ları yenileriyle değiştirir. Boyut zaten doğruysa flow hiçbir şey yapmaz. |
| Bildirim gönder | Bir önem derecesi ve mesajla bildirim ekler |
| Webhook çağır | Bir URL'e JSON olarak `{source, flow, project, at}` POST eder |
| Yedek al | Bir yedekleme politikasını çalıştırır |
| Pipeline başlat | Bağlı bir reponun bir workflow'unu bir branch ya da tag üzerinde, girdileri Teslimat altındaki **Pipeline başlat** ile aynı formda doldurularak başlatır. *Zamanlanmış* tetikleyiciyle bu, zamanlanmış bir deploy'dur. |
| Deploy'u geri al | Bir sunucunun bağının önceki başarılı deploy'unu, Teslimat altındaki **Geri al** gibi yeniden çalıştırır. *Deploy regresyonunda* tetikleyicisiyle, regresyon görülen sunucu hangisiyse onu geri almak için *Regresyona yol açan deploy*'u seç. |
| SLO sınırını ayarla | Bir eşik SLO'sunun sınırını bir metriğin yakın ortalamasından belirler; aşağıda anlatıldığı gibi |
| Saldırganları engelle | Saldırının kaynak adreslerini proxy'lerinde ve güvenlik duvarlarında, tanımladığın [yerlerde](31-security.md#adres-engelleme) engeller; süre dolunca engeli kaldırır. *Saldırı* tetikleyicisini ister. |
| Güvenlik taraması başlat | Tarama planlarından birini, projenin standart taramasını ya da yalnızca saldırıya uğrayan kaynağın taramasını başlatır |

CPU çekirdek (`1`, `2`) ya da milicore (`500m`), bellek bir birimle (`512Mi`, `2Gi`) verilir. Cloud Run yalnızca belirli çiftleri kabul eder (2 CPU en az 1 GiB ister); platformun reddi çalışmaya kaydedilir. Fargate, Container Apps'in tüketim planı ve App Service'in boyutları sabittir: wizmoni yeterince büyük olan en küçüğü seçer ve hangisi olduğunu denetim kaydına yazar.

Form yalnızca platformu sayının ya da boyutun ayarlanmasına izin veren servisleri sunar; hangilerinin izin verdiğini [Google Cloud, AWS ve Azure](48-clouds.md#her-servis-neler-yapabilir) sayfasındaki tablo gösterir.

Pipeline ya da geri alma flow'u Teslimat altında bağlı bir GitHub ister ve çalıştırmaları diğerleri gibi Pipeline'lar sekmesinde görünür. GitHub'ın onayları ve environment kuralları yine geçerlidir; inceleyici bekleyen bir workflow'u bir flow başlattığında da inceleyici bekler.

## Saldırılara ve taramalara tepki vermek

**Güvenlik → Saldırılar → Otomasyon** hazır örnekler sunar; yukarıdaki iki tetikleyiciyle kendi flow'unu da kurabilirsin. Her aksiyonla çalışırlar: webhook çağırmak, pipeline başlatmak, bir servisi ölçeklemek, mesaj göndermek.

- **Saldırganları engelle**, belirlediğin sınırdan (varsayılan 20) daha az saldırı isteği gönderen adreslere dokunmaz ve her çalışmada en fazla on adres engeller. Güvenilen ve özel adresler hiçbir zaman engellenmez; otomatik engellerin tamamı güvenlik ayarlarındaki saatlik sınırda durur.
- **Nerede engellensin**, ya **Her zaman seçili olan yerlerde** ya da işaretlediğin yerlerle **Yalnızca şu yerlerde** olur. Yer yoksa engellenecek bir nokta da yoktur; flow bunu kaydeder ve hiçbir şey yapmaz. Önce **Güvenlik → Ayarlar** altında bir yer ekle.
- Güvenlik ayarlarındaki süreyi kullanmak için saati boş bırak; 0, engeli biri kaldırana kadar tutar.
- Mesajlarda, webhook adreslerinde ve pipeline girdilerinde *Saldırı* tetikleyicisi `{{attack.type}}`, `{{attack.resource}}`, `{{attack.severity}}`, `{{attack.stage}}`, `{{attack.requests}}`, `{{attack.addresses}}`, `{{attack.sources}}` ve `{{attack.link}}` değerlerini doldurur.
- Biten bir tarama yeni bir tarama başlatamaz; bu hiç bitmezdi.

## Regresyona yol açan deploy'u geri almak

Tetikleyicisi *Deploy regresyonunda*, eylemi *Regresyona yol açan deploy* seçili *Deploy'u geri al* olan bir flow, kötü bir deploy'u birini beklemeden geri alır:

1. Regresyon izleme bir sunucuda regresyonu doğrular: ısınma, karşılaştırma ve ikinci ölçümden sonra; böylece yavaş bir ısınma ya da trafik değişimi onu başlatmaz.
2. Flow o deploy için çalışır. wizmoni sunucunun bağını deploy'un pipeline çalıştırmasından, reposu ve workflow'u üzerinden bulur. Sunucunun bağı yoksa ya da deploy'u yapmış olabilecek birden fazla bağı varsa flow nedenini kaydeder ve hiçbir şey yapmaz.
3. Sunucu o zamandan beri daha yeni bir deploy aldıysa flow hiçbir şey yapmaz; böylece yayına çıkmış bir düzeltmeyi asla geri almaz.
4. Aksi halde farklı bir commit'e ait önceki başarılı deploy'u, GitHub'ın 30 günü içinde yeniden çalıştırır ve çalıştırmayı kaydeder.

*Regresyona yol açan deploy* yalnızca *Deploy regresyonunda* tetikleyicisiyle seçilebilir. Tetikleyiciyi seçili sunucularla sınırla ya da tümü için listeyi boş bırak. Her flow gibi dry run'da başlar; çalışmaları *#41 deploy çalıştırmasını yeniden çalıştırarak api-prod servisini a1b2c3d sürümüne geri al.* der ve hiçbir şey olmaz. Bekleme süresi de geçerlidir; bir kez geri alan flow bu süre içinde yeniden geri almaz.

## SLO sınırını yüke göre ayarlamak

Eşik SLO'su her dakikayı *backlog 60'ın altında* gibi sabit bir sınıra göre değerlendirir. Doğru sınır sistemin ne kadar hızlı çalıştığına bağlıysa, *SLO sınırını ayarla* onu yükle birlikte hareket ettirir:

`sınır = min(en çok, max(en az, ortalama × çarpan))`, tam sayıya yuvarlanır.

Ortalama, bir consumer'ın `ack_rate`'i gibi bir metriğin bir penceredeki (varsayılan 900 sn) ortalamasıdır. Sınır yalnızca yeni değer mevcut değerden en az asgari değişim kadar (varsayılan %20) farklıysa değişir; böylece her küçük dalgalanmada oynamaz. Metriğin pencerede verisi yoksa flow **güvenli sınırı** bir kez uygular ve uyarı gönderir; güvenli sınır yoksa sınır olduğu gibi kalır.

Sınırı bu yolla değiştirmek SLO'nun geçmişini korur. Ölçülmüş dakikalar aldıkları kararı korur, yalnızca o andan sonraki dakikalar yeni sınırı kullanır. SLO sayfasında göstergeyi düzenlemek ise ölçümü baştan başlatır. Her çalışma eski sınırı, yenisini, ortalamayı ve saati flow'un çalışmalarına kaydeder; böylece bir dakikanın hangi sınıra göre değerlendirildiği görülebilir.

Flow durursa ya da kapatılırsa sınır en son yazdığı değerde kalır; sabit bir sınıra dönmek için flow'u kapatıp sınırı elle ayarlayın.

## Otomatik ölçekleme nasıl karar verir

Seçilen ilişki için geliş oranı *a*, backlog *b*, instance başına oran *r*, hedef kullanım *u* ve boşaltma süresi *d* ile:

gereken = ⌈(a + b ÷ d) ÷ (r × u)⌉, en az ve en çok değerleri arasında tutulur.

- Yukarı: her çalışmada gereksinime doğru en fazla **en büyük adım** kadar instance.
- Aşağı: yalnızca backlog **sakin kalma süresi** boyunca boş kaldıktan sonra ve yine adım adım; böylece iki patlama arasındaki durgunluk, birazdan gerekecek instance'ları kaybettirmez.
- Henüz instance başına oran yoksa: backlog büyürken adım adım yükselir, aksi halde bekler.

Her çalışma sonucunu — uygulandı, dry run, atlandı ya da başarısız — ve sözlü bir gerekçeyi kaydeder; örneğin *Saniyede 160 geliş ve 4.800 backlog için 10 instance gerekli: 3 → 5.* Bir **bekleme süresi** (varsayılan 300 sn) aksiyondan sonra aksiyonu engeller.

## Dry run ve canlıya almak

Dry run'da bir flow karar verir ve ne yapacağını bildirir, ama hiçbir şeyi değiştirmez. Birkaç çalışmayı izle, sonra **Canlıya al**. **Şimdi çalıştır** bir flow'u tetikleyicisinden bağımsız olarak bir kez çalıştırır. Kapatmak bütün tetikleyicileri durdurur; kapalı bir flow'a gelen dış çağrılar reddedilir.

Çalışma geçmişi en yeni çalışmaları önce, 30'ar 30'ar gösterir; **Daha fazla göster** eskilerini getirir, üstündeki flow seçici listeyi tek bir flow'a daraltır.

## Nerede çalışır

Flow'lar wizmoni'nin içinde çalışır; bu yüzden Google Cloud'da, on-prem'de ya da bir dizüstünde aynı şekilde çalışırlar; platform yalnızca ölçekleme ve boyutlandırma çağrısı için önemlidir. Bir flow'u neyin süreceği ayrı bir seçimdir:

- **wizmoni'nin kendi zamanlayıcısı** — aralık ve zamanlama tetikleyicileri. Kurulacak bir şey yoktur ve wizmoni nerede çalışıyorsa orada çalışmaya devam eder. On-prem'de varsayılan cevap budur.
- **Dışarıdaki bir zamanlayıcı** — dış tetikleyiciyi çağıran Cloud Scheduler, bir crontab, bir Kubernetes CronJob'u ya da CI. wizmoni'nin arka plan işleri o instance'ta kapalıysa ya da zamanlama zaten orada tuttuğun diğer işlerle birlikte durmalıysa bunu kullan. Cloud Scheduler wizmoni'nin adresine ulaşabilmelidir: herkese açık bir HTTPS adresi ya da Cloud Run'ın internal ingress'i, bir yük dengeleyici veya bir VPC üzerinden özel bir adres.

## Örnek: bir worker'ı backlog'a ve saate göre ölçeklemek ve boyutlandırmak

Bir NATS consumer'ının worker'larını ölçülen backlog'a ve günün saatine göre doğru boyutta tutan flow'lar:

1. **Gün içinde otomatik ölçekleme.** Tetikleyici *Belirli aralıklarla*, her 60 sn. Aksiyon *Worker'ı otomatik ölçekle*: sipariş worker'ı, `orders` consumer'ıyla ilişkisi, en az 2 ve en çok 20 instance, backlog'u 120 sn içinde boşalt, hedef kullanım %70, en büyük adım 4, 600 sn sessizlikten sonra küçült. Bir gün dry run'da bırak ve kaydettiği gerekçeleri oku.
2. **Gece toplu işi için daha büyük instance'lar.** Tetikleyici *Zamanlanmış*, kendi saat diliminde `0 1 * * *`. Aksiyon *Bir servisin boyutunu değiştir*: `2` CPU ve `2Gi`. `0 6 * * *` zamanlı ikinci bir flow yeniden `1` CPU ve `512Mi` yapar.
3. **Darboğaz NATS ise geri dur.** Otomatik ölçekleme flow'unda NATS kaynağının `server.cpu` değeri 300 sn boyunca `<` 80 koşulu, doymuş bir sunucunun üstüne daha fazla consumer yığılmasını önler.
4. **Bunun yerine dışarıdaki bir zamanlayıcıdan.** Gece flow'unun tetikleyicisini *Dış çağrı* yap ve flow'lar sayfasının gösterdiği `gcloud scheduler jobs create http … --schedule="0 1 * * *"` komutunu ya da on-prem'de crontab satırını yapıştır.

## Örnek: gece deploy etmek ve regresyonda geri almak

1. **Zamanlanmış deploy.** Tetikleyici *Zamanlanmış*, `Europe/Istanbul`'da `0 22 * * 1-4`. Aksiyon *Pipeline başlat*: repo `acme/shop`, workflow `deploy.yml`, branch `release`, formda `environment` girdisi `production`.
2. **Güvenlik ağı.** *api-prod* için *Deploy regresyonunda* tetikleyicili, *Regresyona yol açan deploy* seçili *Deploy'u geri al* aksiyonlu ikinci bir flow. 3.600 sn'lik bekleme süresi onu saatte bir geri almayla sınırlar.
3. **Canlıya almak.** İkisini de bir hafta dry run'da bırak. Her gece ilki *acme/shop reposundaki deploy.yml workflow'unu release üzerinde başlat.* kaydeder; ikincisi bir şey regresyona girdiyse neyi geri alacağını kaydeder. Sonra ikisinde de **Canlıya al**.

## Örnek: worker'ın hızına uyan bir backlog sınırı

*Webhook teslim gecikmesi* SLO'su, `EVENTS/sender-group` backlog'u 60'ın üstündeyse o dakikayı kötü sayar. Gece bu consumer saniyede 0,006–0,03 mesaj ack'ler; orada 60 bekleyen mesaj dakikalarca gecikme demektir. Gündüz saniyede 0,3–0,6 hızda ise bir iki dakika demektir.

1. **Flow.** Tetikleyici *Zamanlanmış*, `*/15 * * * *`. Aksiyon *SLO sınırını ayarla*: *Webhook teslim gecikmesi* SLO'su, hız NATS kaynağından, metrik `consumer.EVENTS/sender-group.ack_rate` (worker'ın toplamı değil, o consumer'ın kendi hızı), pencere 900 sn, çarpan 60, en az 10, en çok 120, asgari değişim %20, güvenli sınır 60.
2. **Ne yapar.** Gece sınır 10 tabanında durur. Gündüz yaklaşık 18 ile 38 arasında gezer. Ani yükte 120'de durur; 222'lik bir backlog yine kötü bir dakikadır. Consumer tıkanırsa hızı düşer, sınır daralır ve SLO sorunu daha erken fark eder.
3. **Canlıya almak.** Birkaç gün dry run'da bırakıp çalışmalarını okuyun (*15 dk ortalaması 0,3, sınır 18 olur; 60 değerinden %70 fark*), sonra **Canlıya al**.

## Örnek: bir sürümü yalnızca SLO tutarken yükseltmek

1. **Tetikleyici.** Staging sunucusu için *Deploy*.
2. **Kapı.** *SLO hata bütçesi* koşulu: staging erişilebilirlik SLO'sunun bütçesinin en az %50'si kalmış olsun.
3. **Aksiyon.** *Pipeline başlat*: `main` üzerinde `deploy-prod.yml`, `version` girdisi `{{deploy.version}}`. Böylece her staging deploy'u aynı sürümün production deploy'unu başlatır, ama staging bütçesini yakarken başlatmaz.

<!-- foot -->
← Önceki: [Kapasite ve sistem analizi](07-capacity.md) · [Dokümantasyon](README.md) · Sonraki: [Yedekler](09-backups.md) →
<!-- /foot -->

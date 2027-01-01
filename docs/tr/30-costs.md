<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/30-costs.md)
<!-- /nav -->

# Maliyetler

**İşletim → Maliyetler** projedeki kaynakların günlük, haftalık ve aylık maliyetini gösterir, her ayı bir bütçenin içinde tutar, 1.000 mesajın kaça mal olduğunu söyler ve parasını ödeyip kullanmadığın şeyleri listeler. Google Cloud, AWS ve Azure faturalarını, faturası olmayan sunucularda senin girdiğin fiyatları okur; böylece bulut servislerini, Docker sunucularını ve şirket içi makineleri karıştıran bir proje tek görünüm elde eder. Her kaynağın da kendi payını gösteren bir **Maliyet** sekmesi vardır.

## Beş sekme

| Sekme | Soru | Neyden kurulur |
|---|---|---|
| Genel bakış | Para nereye gidiyor, ay nereye gidiyor? | Bulut faturaları ve girilen fiyatlar |
| Bütçeler | Bu ay sınırın içinde kalacak mı, kalmazsa kim haberdar olacak? | Her bütçenin kapsamı için aynı rakamlar, saatte bir kontrol edilir |
| Birim maliyet | 1.000 mesaj kaça mal oluyor, günde 50 milyon kaça mal olur? | Her günün faturası, o günün bir metrikten gelen mesaj sayısına bölünür |
| Tasarruf | Kullanmadan parasını ödediğimiz ne var? | Bulut hesaplarının envanteri, 14 günlük CPU ve bellek, fatura |
| Fatura ve fiyatlar | Rakamlar nereden geliyor? | Bağlanan faturalar, girilen fiyatlar ve kaynaklara atanan faturalı kalemler |

## Rakamlar nereden gelir

| Kaynak | Ne verir | Nasıl |
|---|---|---|
| BigQuery'ye Cloud Billing dışa aktarımı (Google Cloud) | Faturalanan her kalemi gün gün: servis, SKU, bölge, bulut projesi, faturalandığı kaynak, maliyet ve krediler | wizmoni dışa aktarım tablosunu projenin Google Cloud bağlantısıyla 6 saatte bir sorgular ve günlük bir özet tutar |
| Cost Explorer (AWS) | Faturayı gün ve servis ya da kullanım türü bazında; istenirse kaynak ya da etiket değeri bazında | AWS her isteği 0,01 $ ile faturaladığı için wizmoni günde bir kez sorar |
| Cost Management (Azure) | Faturayı gün ve kaynak bazında | wizmoni 6 saatte bir sorar; Azure bunun için ücret almaz |
| Girilen fiyatlar | Kendi faturası olmayan bir şeyin aylık fiyatı: VPS, Docker sunucusu, Kubernetes node havuzu, lisans | Sen girersin; wizmoni bunu günlük tutara çevirir (aylık × 12 ÷ 365) |

**Google Cloud'da gerçekte harcanan tutar yalnızca dışa aktarımdan gelir.** Google'ın diğer faturalama arayüzleri harcamayı döndürmez: Budget API bütçeleri ve eşiklerini saklar, Cloud Billing API hesapları ve proje bağlantılarını yönetir, Cloud Billing Catalog (fiyat) API'si ise senin kullanımını değil liste fiyatlarını verir. Cloud Monitoring'de de faturalama metriği yoktur. Yani servis hesabına verilecek bir rol bu API'lere maliyet söyletemez; Google'ın maliyeti yazdığı tek yer dışa aktarımdır. Google'ın [Export Cloud Billing data to BigQuery](https://docs.cloud.google.com/billing/docs/how-to/export-data-bigquery) ve [Set up Cloud Billing data export to BigQuery](https://docs.cloud.google.com/billing/docs/how-to/export-data-bigquery-setup) sayfalarına bak.

Google kaynak başına maliyeti yalnızca **detaylı** dışa aktarımla (`gcp_billing_export_resource_v1_…`) verir. Standart dışa aktarım (`gcp_billing_export_v1_…`) da çalışır ama yalnızca servisleri bilir, hiçbir şey bir kaynağa bağlanmaz.

### Google Cloud dışa aktarımını kurmak

1. Google Cloud konsolunda **Billing → Billing export → BigQuery export**'u aç ve **Detailed usage cost** dışa aktarımını bir dataset'e aç, örneğin `billing_export`. Google bunu bir gün içinde doldurur ve içinde bulunulan ile önceki ayı geriye dönük ekler.
2. Projenin Google Cloud bağlantısındaki servis hesabına iki rol ver:

   ```bash
   gcloud projects add-iam-policy-binding JOB_PROJECT \
     --member="serviceAccount:SA_EMAIL" --role="roles/bigquery.jobUser"
   ```

   ```bash
   bq add-iam-policy-binding --member="serviceAccount:SA_EMAIL" \
     --role="roles/bigquery.dataViewer" BILLING_PROJECT:billing_export
   ```

   `JOB_PROJECT`, BigQuery'nin sorgu bedelini yazdığı projedir; faturalama projesinin kendisi olabilir.
3. **Maliyetler → Fatura ve fiyatlar → Bulut faturası bağla**'yı aç, Google Cloud'u ve bağlantıyı seç, tam tablo adını yapıştır ve **Test et**'e bas. Test bir deneme çalıştırmasıdır: ücretsizdir ve tam bir okumanın ne kadar veri tarayacağını söyler.
4. Kaydet. İlk senkron belirlediğin gün sayısı kadar geriye okur (varsayılan 90). Sonrasında her senkron son 7 günü, günde bir kez de içinde bulunulan ve önceki ayı yeniden okur; çünkü Google geçmiş günlere kredi ve düzeltme ekler.

Her sorgu bir bayt tavanı taşır (**Bir sorgunun tarayabileceği en çok veri**, varsayılan 50 GB). BigQuery daha fazlasını tarayacak sorguyu reddeder; böylece bir senkron asla bundan pahalıya gelmez. Sorgular dışa aktarımın partition'larını kullanır, yani 7 günlük bir senkron tablonun yaklaşık 7 gününü tarar.

Günler varsayılan olarak Google'ın kendi fatura raporlarının saat dilimi olan `America/Los_Angeles`'a göre kesilir; böylece toplamlar konsolla aynı çıkar. İstersen kaynak üzerinde kendi saat dilimine çevirebilirsin. Bütçeler, birim maliyet ve tasarruf tutarlarının hepsi faturanın günlerini kullanır.

### AWS faturasını bağlamak

1. AWS konsolunda Cost Explorer'ı bir kez aç. AWS verilerini bir gün içinde hazırlar.
2. AWS bağlantısının kullanıcısına ya da rolüne `ce:GetCostAndUsage` yetkisini ver. İlkeyi **Gereken yetkiler → Maliyetleri göster** yazar ([Bağlantının ihtiyaç duyduğu yetkiler](48-clouds.md#bağlantının-ihtiyaç-duyduğu-yetkiler)).
3. **Maliyetler → Fatura ve fiyatlar → Bulut faturası bağla**'yı aç, AWS'i ve bağlantıyı seç.
4. **Maliyetleri ayır** altında faturanın ne kadar ayrıntılı olacağını seç:

| Ayırma | Ne verir | Ne ister |
|---|---|---|
| **Servis bazında** | Servis ve kullanım türü bazında faturayı. Bir servisin tamamını bir kaynağa atayabilirsin | Başka bir şey istemez |
| **Kaynak bazında** | Her makinenin, fonksiyonun, veritabanının ve önbelleğin maliyetini | Cost Explorer ayarlarında *resource-level data*'nın açık olmasını ve `ce:GetCostAndUsageWithResources` yetkisini. AWS bunu 14 gün saklar; wizmoni okuduğunu saklar |
| **Etikete göre** | Etiketi taşıyan her şeyin maliyetini. Etiketin değeri, kaynağının AWS'teki adıyla eşleştirilir | Etiketin maliyet dağıtım etiketi olarak etkin olmasını |

- **Fargate üzerindeki ECS** servis başına değil görev başına faturalanır. Bunun yerine `aws:ecs:serviceName` etiketine göre ayır.
- **Peşin bedeli günlere yay**, rezervasyonları ve tasarruf planlarını günlerine böler. Kapalıyken ödediğin gün tutarın tamamını gösterir.
- Hesap yazmazsan wizmoni bağlantının görebildiği her şeyi tek hesap olarak okur. Her birini ayrı okumak için en çok 20 hesap yaz.
- **Test et** de birkaç kez sorar; AWS bunun için en çok 0,03 $ yazar.

### Azure faturasını bağlamak

1. Azure bağlantısının uygulamasına ya da yönetilen kimliğine abonelikte *Cost Management Reader* ya da *Reader* rolünü ver.
2. **Maliyetler → Fatura ve fiyatlar → Bulut faturası bağla**'yı aç, Azure'u ve bağlantıyı seç. Bağlantının kendi aboneliği için abonelikleri boş bırak ya da en çok 20 tane yaz.
3. **Test et**'e bas. Bir günü okur.

Azure her kaynağı tam kimliğiyle faturalar; maliyetler bu yüzden kaynaklarını kendiliğinden bulur. Rezervasyonlar burada da günlerine yayılabilir.

### Hangi kalem hangi kaynağa ait

| Kaynağın çalıştığı yer | Eşleştirme |
|---|---|
| Cloud Run servisi ya da worker pool | *Cloud Run* servisi, servis adı, bölgesi ve bulut projesi |
| Compute Engine VM | *Compute Engine* servisi, instance adı ya da disklerinden biri |
| Memorystore, Cloud SQL | *Memorystore* ya da *Cloud SQL* servisi, instance adı |
| EC2, ECS, Lambda, RDS, ElastiCache | Fatura kaynak bazında ayrıldığında kaynağın kimliği ya da ARN'si, etikete göre ayrıldığında adı |
| Azure | Kaynağın tam kimliği |

Geri kalan her şey (load balancer'lar, bucket'lar, wizmoni'nin izlemediği veritabanları, ağ) Genel bakış'ta **Kaynağı olmayan faturalı kalemler** altında listelenir. Birinin yanından bir kaynak seçersen maliyeti geçmiş günler dahil oraya taşınır. Bu seçim saklanır ve Fatura ve fiyatlar'daki **Elle atanan kalemler** altından geri alınabilir.

### Girilen fiyatlar

Bir fiyat üç şeyden birine uygulanır:

| Neye uygulanır | Sonuç |
|---|---|
| Tek kaynak | Fiyatın tamamı ona yazılır |
| Sunucu / bağlantı | Sunucusuna bu bağlantı üzerinden ulaşılan tüm kaynaklar (Docker engine, Kubernetes cluster) paylaşır: eşit olarak ya da son toplamada okunan CPU veya bellek limitleri oranında |
| Yalnızca proje | Proje toplamına sayılır, hiçbir kaynağa bağlanmaz |

Bir fiyat belirli günlerde başlayıp bitebilir. Böylece ay ortasında alınan bir sunucu ya da değişen bir plan yalnızca kendi günleri için sayılır. Fiyatlar, aşağıdaki ay sonu tahmini dışında asla geleceğe yansıtılmaz.

## Genel bakış

| Bölüm | Ne gösterir |
|---|---|
| Dönem | Son 7, 30 ya da 90 gün, bu ay, geçen ay, son 6 ya da 12 ay, ya da iki yıla kadar herhangi bir aralık |
| Adım | Günlük, haftalık (pazartesi–pazar) ya da aylık çubuklar; henüz bitmemiş bir dönemin çubuğu daha soluk çizilir |
| Grupla | Kaynak, servis, SKU, kaynak türü, bölge, bulut projesi ya da bağlantı, kaynak verisi |
| Tutar | Net (kredi ve indirimlerden sonra) ya da brüt (liste maliyeti) |
| Toplamlar | Dönem, hemen önceki aynı uzunluktaki dönem ve değişim, günlük ortalama |
| Bu ay | Şu ana kadar olan, ay sonu tahmini ve geçen ay |
| Kırılım | Her grubun maliyeti, payı, önceki dönemi, değişimi, günlük ortalaması ve günlük eğrisi |
| Olağan dışı günler | Önceki iki haftasının 1,5 katının ve üç standart sapmanın üstünde kalan günler |

Ay sonu tahmini, kalan her gün için son 7 tam günün ortalamasını ekler. Fatura ve girilen fiyatlar ayrı ayrı yansıtılır: fatura verisi olan son gününden, fiyatlar bugünden. Böylece yalnızca girilen fiyatları olan bir proje, dışa aktarım bir gün geriden gelirken eksik sayılmaz.

Bir kaynağa ya da çubuğa tıklayınca içine (servislerine), ardından bir servise tıklayınca SKU'larına inersin. Bir SKU satırı faturalandığı kullanımı da gösterir (saat, GiB, istek). Sorgunun tamamı URL'de taşınır, yani bir görünüm bağlantı olarak paylaşılabilir. Fatura dışa aktarımı birkaç saatten bir güne kadar gecikmeyle gelir; grafik, verisi olan son günü söyler.

## Bütçeler

Bütçe, üç kapsamdan biri için aylık bir sınırdır:

| Kapsam | Neyi sayar |
|---|---|
| Tüm proje | Projede faturalanan ya da fiyatlanan her şey; bir kaynağa eşlenmiş olsun olmasın |
| Tek kaynak | O kaynağın maliyeti; kümede üyelerinin maliyeti de |
| Tek bulut hizmeti | Faturada geçtiği adıyla tek bir hizmet; örneğin *Cloud Run* ya da *Compute Engine* |

Her bütçenin tek para biriminde bir tutarı (başka para birimindeki satırlar dışarıda kalır ve kart bunu söyler), tutarın yüzdesi olarak bir ila altı eşiği (varsayılan 50, 90 ve 100) ve **tahmin** tutarı aşınca uyarma seçeneği vardır. Bir bütçe silinmeden duraklatılabilir.

wizmoni her saat her bütçenin ayını hesaplar: şimdiye kadarki net harcama (krediler düşülmüş), ay sonu tahmini, kalan tutar ve bunun güne düşen payı. Kart her eşikte bir çentik bulunan bir çubuk, tahmine kadar uzanan daha açık bir bant, tahmini kesikli çizgi ve bütçeyi kırmızı çizgi olarak gösteren günlük birikimli eğri ve şu düzeyi gösterir:

| Düzey | Ne zaman |
|---|---|
| Bütçe aşıldı (kritik) | Harcama %100 ya da daha yüksek bir eşiği geçti |
| Dikkat | Harcama daha düşük bir eşiği geçti ya da tahmin tutarın üstünde ve uyarısı açık |
| Yolunda | İkisi de değil |
| Veri yok | Son 40 günde bütçenin kapsamında hiçbir şey yok |

### Uyarılar

Bütçeler ve harcama, İçgörüler altında **Maliyet** kaynaklı bulgular açar ve bulgular diğerleri gibi uyarı yönlendirmelerinden gider (bkz. [Bulgular ve kurallar](06-findings-rules.md), [Bildirimler ve kanallar](10-notifications.md) ve [Olaylar](26-incidents.md)).

| Kural | Önem | Ne zaman açılır | Ne zaman kapanır |
|---|---|---|---|
| `cost.budget` — Bütçe eşiğine ulaşıldı | %100'ün altında uyarı, %100'den itibaren kritik | Ayın harcaması bir eşiği geçer. Her eşik kendi bulgusunu açar; böylece %50, %90 ve %100 birer kez bildirilir | Ay biter, krediler harcamayı eşiğin altına indirir ya da bütçe silinir |
| `cost.budgetForecast` — Bütçenin aşılacağı öngörülüyor | Uyarı | Harcama henüz %100'ün altındayken ay sonu tahmini tutarın üstündedir ve bütçenin tahmin uyarısı açıktır | Tahmin tutarın altına iner ya da %100 geçilir (o zaman `cost.budget` devralır) |
| `cost.anomaly` — Olağan dışı günlük harcama | Uyarı | Faturanın son tam günü, önceki iki haftanın ortalamasının 1,5 katından ve üç sapmadan fazla tuttu | Son tam gün olağan bir gün olur ya da Bütçeler sekmesinde **Olağan dışı günde uyar** kapatılır |

Son tam gün, dışa aktarımın en yeni günüdür; o gün dün ya da bugünse (Google genelde hâlâ yazıyordur) bir önceki gündür.

## Birim maliyet

Birim maliyet, her günün faturasının o günün mesaj sayısına bölünmesiyle bulunur, 1.000 mesaj başına:

```text
birim maliyet = sayılan günlerin maliyeti ÷ sayılan günlerdeki mesaj × 1.000
```

**Hangi mesajlar.** Her mesajı bir kez sayan bir hız seç; seçmezsen wizmoni şu sırayla birini alır, aynı türden birden çok kaynak varsa son 7 günün en yoğununu:

| Metrik | Neyi sayar |
|---|---|
| API istekleri (`api.request_rate`) | API'nin yanıtladığı istekler |
| Worker'ın onayladığı mesajlar (`worker.ack_rate`) | Bir worker'ın bitirdiği mesajlar |
| Worker'a gelen mesajlar (`worker.arrival_rate`) | Bir worker'a ulaşan mesajlar |
| NATS'e yayınlanan mesajlar (`total.pub_rate`) | Sunucu ya da kümedeki her yayın |
| ClickHouse'a yazılan satırlar (`ch.inserted_rows_rate`) | Eklenen satırlar |

Hızlar saniye başınadır; bir saatin ortalaması × 3.600 o saatin sayısıdır, bir gün de saatlerinin toplamıdır ve faturanın saat dilimine göre kesilir.

**Hangi günler sayılır.** Bir gün yalnızca faturası tamamsa ve metrik günün en az 20 saatini kapsıyorsa sayılır; diğerleri nedeniyle listelenir ama dışarıda kalır. Böylece bir toplayıcı kesintisi ya da yarım yazılmış bir fatura günü birim maliyeti zıplatmaz. Sekme seçilen dönemi (son tam günde biten 7, 30 ya da 90 gün), ondan önceki aynı uzunluktaki dönemi ve değişimi, günlük mesaj sayısını, günlük eğriyi, her kaynağın ve her hizmetin birim maliyetteki payını ve her günü maliyeti, mesajı ve birim maliyetiyle gösterir.

**Ne kadar tutar.** `50M`, `2.5m` ya da `800k` gibi bir günlük hacim yaz: sekme bugünkü birim maliyeti bununla ortalama bir ay (365 ÷ 12 gün) için çarpar ve yanında bugünkü hacimle aynı rakamı verir. Bu düz bir çizgidir: gerçek faturalar basamak basamak büyür (bir instance daha, daha büyük bir disk) ve taahhütlü kullanım indirimleriyle küçülür; güvenmeden önce basamak büyüklüğünü [Planlama](29-planning.md) ile kontrol et.

## Tasarruf

wizmoni günde bir kez ve biri **Şimdi tara**'ya bastığında bildiği her bulut hesabının envanterini okur: kaynaklarının, faturalarının ve bağlantılarının Google Cloud projeleri, AWS bölgeleri ve Azure abonelikleri (her bulut için en çok 20). Şunları listeler:

| Öneri | Kural | Ne yapılır |
|---|---|---|
| Bağlı olmayan disk | Hiçbir VM'in kullanmadığı, son ayrılmasından (hiç bağlanmadıysa oluşturulmasından) bu yana en az **N** gün geçmiş disk | Veri gerekebilirse snapshot al, sonra diski sil |
| Kullanılmayan dış IP | Hiçbir şeyin kullanmadığı ayrılmış adres: Google Cloud'da en az **N** gündür `RESERVED` durumunda, AWS'te bir şeye bağlanmamış Elastic IP, Azure'da yapılandırması olmayan genel IP | Serbest bırak |
| Durdurulmuş VM | En az **N** gündür durdurulmuş ya da askıya alınmış VM: CPU ve bellek ücretlenmez ama diskleri ve statik IP'si ücretlenmeye devam eder | Sil ya da yalnızca boot diskinin snapshot'ını tut |
| Gereğinden büyük servis | En yoğun saatlerinde bile sahip olduğunun yarısından azını kullanan API ya da worker (aşağıda) | Daha az instance, daha düşük minimum ya da yarı CPU veya bellek |

**N**, **Kaç gün sonra boşta sayılsın** ayarıdır; varsayılan 7, 1 ile 90 arası. wizmoni'deki bir kaynağa ait durdurulmuş VM ya da disk o kaynağa bağlanır ve o kaynağın Maliyet sekmesinde de görünür.

**Gereğinden büyük servisler** wizmoni'nin kendi CPU ve bellek rakamlarını (limitin yüzdesi) kullanır: 14 gün boyunca saatlik tepelerin 95. yüzdeliği, en az 7 günlük veriyle. İhtiyaç, bu tepenin hedef kullanıma (**Konsol ayarları → Genel**, varsayılan %70) bölümüdür. İhtiyaç 0,5 ya da daha azsa:

| Servis | Öneri | Gösterilen tasarruf |
|---|---|---|
| Sabit sayıda, 2'den fazla instance ile çalışıyor | Sayıyı tepeyi hedefte tutacak kadar düşür, asla 2'nin altına değil | Servisin faturasından düşecek pay |
| Otomatik ölçekleniyor, minimumu 1'den büyük | Minimumu aynı şekilde düşür | Tahmin edilmez |
| Bir ya da iki instance | Yarı CPU (0,25 vCPU üstünde) ya da yarı bellek (256 MiB üstünde) | Tahmin edilmez |

**Tutarlar.** Bir önerinin aylık tutarı, faturanın son 30 tam günündeki kendi satırlarından gelir: günlük ortalaması alınıp 365 ÷ 12 ile çarpılır; eşleşen satır yoksa tahmin yürütmek yerine bunu söyler. Üstteki toplam, tutarı olan önerileri toplar.

**Kararlar kalır.** **Yok say** bir öneriyi isteğe bağlı bir notla (örneğin diskin neden tutulduğu) biri geri alana kadar gizler; sonraki taramalar onu yok sayılmış tutar. Bir öneri, tarama onu artık bulamadığında kaybolur; ancak projesi okunamadıysa (hata projeyle birlikte gösterilir) ya da gereğinden büyük bir serviste metrikleri okunamadıysa kalır. wizmoni bulutların kendi tasarruf önerilerine başvurmaz: bu kontroller yalnızca bakma yetkisi ister ve wizmoni'nin geri kalanıyla aynı rakamları kullanır.

Tarama AWS'te `ec2:DescribeVolumes`, `ec2:DescribeAddresses` ve `ec2:DescribeInstances` yetkilerini, Azure'da *Reader* rolünü ister. Google Cloud'da okuduğu her projede `roles/compute.viewer` gerekir:

```bash
gcloud projects add-iam-policy-binding PROJECT_ID \
  --member="serviceAccount:SA_EMAIL" --role="roles/compute.viewer"
```

## Bir kaynağın Maliyet sekmesi

Endpoint'ler ve ürün grupları dışındaki her kaynağın bir **Maliyet** sekmesi vardır: o kaynağa (küme ise üyeleriyle) daraltılmış Genel bakış, varsayılan olarak hizmete göre gruplu; ardından yalnızca bu kaynağı kapsayan bütçeler ve onun için açık tasarruf önerileri, tam sekmelere bağlantılarla.

## Kim ne yapabilir

| Yetki | İzin verdiği |
|---|---|
| view | Maliyetleri, bütçeleri, birim maliyeti ve tasarrufu okumak |
| operate | Senkron başlatmak, tasarruf taraması yapmak, önerileri yok saymak ve geri almak |
| configure | Fatura bağlamak, fiyat girmek, faturalı kalemleri kaynaklara atamak, bütçeler, birim maliyet metriği, olağan dışı gün uyarısı ve boşta gün sayısı |

Bağlama, senkron, fiyat ve atama işlemleri denetim kaydına yazılır; `costs.budget.create`, `costs.budget.update`, `costs.budget.delete`, `costs.settings`, `costs.savings.scan`, `costs.savings.dismiss` ve `costs.savings.restore` da öyle.

## Örnek

Dışa aktarım bağlı ve wizmoni 90 günü senkronlamış. Ayın 20'sinde, 50, 90 ve 100 eşikli 2.500 USD'lik bir proje bütçesi 19'una kadar 1.710 USD harcama ve 2.970 USD ay sonu tahmini gösteriyor (1.710 artı son haftanın günde 105'iyle 12 gün): düzey *Dikkat*, %50 bulgusu 14'ünde açıldı ve bir `cost.budgetForecast` bulgusu nöbet yönlendirmesine gitti. Önce hizmete sonra SKU'ya göre gruplanan Genel bakış, Cloud Run CPU'sunun 12'sindeki bir deploy'dan beri %40 arttığını gösteriyor. Worker'ın onayladığı mesajları sayan Birim maliyet, son 30 günde 1.000 mesaj başına 0,0021 USD diyor; önceki 30 günden %12 fazla. Günde 50 milyonda bu ayda yaklaşık 3.190 USD eder. Tasarruf; üç hafta önce ayrılmış iki diski (ayda 36 USD), ayrılmış bir IP'yi ve 6 sabit instance ile çalışan, tepesi %70 hedefe karşı CPU'nun %18'ini kullanan webhook API'sini listeliyor: 2 instance yeter, faturasından ayda yaklaşık 410 USD düşer. Disklerden biri "Mart yedeğinin geri yükleme kaynağı" notuyla yok sayılıyor; gerisi ekibe gidiyor.

<!-- foot -->
← Önceki: [Planlama](29-planning.md) · [Dokümantasyon](README.md) · Sonraki: [Güvenlik](31-security.md) →
<!-- /foot -->

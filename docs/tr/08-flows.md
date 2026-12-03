<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/08-flows.md)
<!-- /nav -->

# Flow'lar ve otomatik ölçekleme

Bir flow; bir tetikleyici, isteğe bağlı bir koşul ve bir aksiyondur. Yeni flow'lar **kapalı** ve **dry run** modunda başlar.

## Tetikleyiciler

| Tetikleyici | Ne zaman çalışır |
|---|---|
| Aralık | Flow açıkken her N saniyede bir (15 sn ile 24 sa arası) |
| Zamanlama | Beş alanlı bir cron ifadesinin söylediği dakikalarda, bir saat diliminin duvar saatine göre (`Europe/Istanbul`'da `0 9 * * 1-5`, orada hafta içi 09:00'dır). Editör sonraki çalışmaları listeler. |
| Bulgu | Seçilen kurallar (ya da tüm kurallar) için belirli bir önem derecesi ve üstünde bir bulgu açıldığında ya da ağırlaştığında |
| Dış çağrı | Bir şey flow'un gizli URL'ini çağırdığında |

Zamanlama wizmoni dışında hiçbir şeye ihtiyaç duymaz; bu yüzden bulutta da on-prem'de de aynı çalışır. wizmoni planlanan dakikada kapalıysa çalışma, üç saat içinde geri gelirse o an yapılır; daha eski kaçırılmış çalışmalar topluca ateşlenmez, atlanır.

Dış çağrı, `x-wizmoni-token: <token>` başlığıyla `/api/flows/<id>/trigger` adresine bir `POST`'tur. Flow'lar sayfası `curl`, Cloud Scheduler (`gcloud scheduler jobs create http`), bir crontab satırı ve bir Kubernetes CronJob'u (`kubectl create cronjob`) için tam komutları gösterir. **Token'ı yenile** eski URL'i geçersiz kılar. Karşılaştırma sabit sürelidir.

## Koşul

İsteğe bağlı: bir kaynağın bir metriği, bir operatör (`>`, `>=`, `<`, `<=`, `==`, `!=`), bir değer ve bir süre. Koşul yalnızca süre içindeki her toplama onu sağlıyorsa geçerlidir; veri yoksa asla geçerli değildir.

## Aksiyonlar

| Aksiyon | Ne yapar |
|---|---|
| Bir servisin instance sayısını ayarla | Bir worker'ı ya da API'yi sabit bir sayıya ölçekler |
| Worker'ı otomatik ölçekle | Bir worker'ı tüketim ilişkilerinden birine göre boyutlandırır |
| Bir servisin boyutunu değiştir | Bir worker ya da API container'ının CPU ve belleğini ayarlar (Cloud Run servisi ya da worker pool, Kubernetes). Cloud Run yeni bir revision yayınlar; Kubernetes pod'ları sırayla yeniler. Boyut zaten doğruysa flow hiçbir şey yapmaz. |
| Bildirim gönder | Bir önem derecesi ve mesajla bildirim ekler |
| Webhook çağır | Bir URL'e JSON olarak `{source, flow, project, at}` POST eder |
| Yedek al | Bir yedekleme politikasını çalıştırır |

CPU çekirdek (`1`, `2`) ya da milicore (`500m`), bellek bir birimle (`512Mi`, `2Gi`) verilir. Cloud Run yalnızca belirli çiftleri kabul eder (2 CPU en az 1 GiB ister); platformun reddi çalışmaya kaydedilir.

## Otomatik ölçekleme nasıl karar verir

Seçilen ilişki için geliş oranı *a*, backlog *b*, instance başına oran *r*, hedef kullanım *u* ve boşaltma süresi *d* ile:

gereken = ⌈(a + b ÷ d) ÷ (r × u)⌉, en az ve en çok değerleri arasında tutulur.

- Yukarı: her çalışmada gereksinime doğru en fazla **en büyük adım** kadar instance.
- Aşağı: yalnızca backlog **sakin kalma süresi** boyunca boş kaldıktan sonra ve yine adım adım; böylece iki patlama arasındaki durgunluk, birazdan gerekecek instance'ları kaybettirmez.
- Henüz instance başına oran yoksa: backlog büyürken adım adım yükselir, aksi halde bekler.

Her çalışma sonucunu — uygulandı, dry run, atlandı ya da başarısız — ve sözlü bir gerekçeyi kaydeder; örneğin *Saniyede 160 geliş ve 4.800 backlog için 10 instance gerekli: 3 → 5.* Bir **bekleme süresi** (varsayılan 300 sn) aksiyondan sonra aksiyonu engeller.

## Dry run ve canlıya almak

Dry run'da bir flow karar verir ve ne yapacağını bildirir, ama hiçbir şeyi değiştirmez. Birkaç çalışmayı izle, sonra **Canlıya al**. **Şimdi çalıştır** bir flow'u tetikleyicisinden bağımsız olarak bir kez çalıştırır. Kapatmak aralık ve bulgu tetikleyicilerini durdurur; kapalı bir flow'a gelen dış çağrılar reddedilir.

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

<!-- foot -->
← Önceki: [Kapasite ve sistem analizi](07-capacity.md) · [Dokümantasyon](README.md) · Sonraki: [Yedekler](09-backups.md) →
<!-- /foot -->

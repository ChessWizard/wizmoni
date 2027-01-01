<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/27-reliability.md)
<!-- /nav -->

# Güvenilirlik

Hata bütçeli ve yanma hızı alarmlı hizmet seviyesi hedefleri, servislerini dışarıdan çağıran sentetik kontroller, eşleşen log satırlarını alarmlı metriklere çeviren log sayaçları ve her değişikliği grafiklere ve olaylara işleyen bir deploy zaman çizelgesi.

## Neden güvenilirlik

Kurallar şu an bir şeyin yanlış olduğunu söyler. **Güvenilirlik** öncesindeki ve sonrasındaki soruları cevaplar: bu servis ne kadar iyi olmalı, bunun ne kadarını harcıyoruz, giriş akışı dışarıdan hâlâ çalışıyor mu, son beş dakikada kaç "payment failed" satırı yazdık ve bozulmadan hemen önce ne değişti. Yan menüde **Gözlem → Güvenilirlik** altındadır ve dört sekmesi vardır: **SLO'lar**, **Kontroller**, **Log sayaçları** ve **Deploy'lar**. Buradaki her şey sıradan bulgular üretir; olaylar, susturmalar, bakım pencereleri, eskalasyon ve bildirimler kural bulgularında nasıl çalışıyorsa burada da öyle çalışır.

## Hizmet seviyesi hedefleri

Bir SLO, bir servisin kayan bir pencere boyunca ne sıklıkla iyi olması gerektiğini söyler: **28 günde %99,9**, pencerenin en fazla %0,1'inin kötü olabileceği demektir. Bu %0,1 **hata bütçesidir**. Onu harcamak serbesttir; alarmların konusu, pencerenin izin verdiğinden hızlı harcamaktır. 28 günde %99,9 yaklaşık 40 kötü dakika ya da binde bir kötü istek eder.

**Yeni SLO** bir ad, neyin iyi sayıldığını, hedefi (%50 ile %99,999 arası), pencereyi (7, 14, 28 ya da 30 gün), ait olduğu kaynağı (bulguları ve grafiklerindeki deploy işaretleri oradan gelir) ve alarmları sorar. **Bir şablonla başla** yaygın durumlar için her şeyi doldurur:

| Şablon | Ne iyi sayılır |
|---|---|
| API erişilebilirliği (hata / istek) | Hatasız istekler; API'nin istek hızı ve hata yüzdesinden |
| API p95 gecikmesi 500 ms altında | p95 gecikmenin 500 ms ya da altında olduğu dakikalar |
| Uç nokta ayakta | Uç noktanın cevap verdiği dakikalar |
| Worker birikimi 1000 altında | Worker'ın birikiminin 1000'in altında kaldığı dakikalar |
| Sentetik kontrol geçiyor | Seçilen kontrolün geçtiği dakikalar |
| Hatasız izlenen istekler | İzlenen bir servisin başarısız olmayan istekleri |
| Yavaş sınırının altındaki izlenen istekler | İzlenen bir servisin yavaş sınırından hızlı istekleri |

Şablonların arkasında dört gösterge türü vardır ve her SLO bunlardan biridir:

| Tür | Her dakika neyi sayar | Ne için |
|---|---|---|
| **İyi olaylar / tüm olaylar** | İki metrikten kötü olayların tüm olaylara oranı; örneğin hatalar bölü istekler. Kötü metrik toplamın yüzdesiyse (hata %) o kutuyu işaretle, wizmoni çevirir | İstek ve hata sayısı olan her şeyin erişilebilirliği |
| **İyi dakikalar (sınır)** | Bir metrik sınırın doğru tarafındaysa dakika iyidir; örneğin p95 500 ms ya da altında | Gecikme, birikme, boş bellek, eşiği olan her şey |
| **Sentetik kontrol** | O dakikadaki kontrol çalışmalarının geçen payı | Kullanıcıların dışarıdan gördüğü |
| **İzlenen istekler** | İzlenen bir servisin başarısız olan ya da yavaş sınırını aşan isteklerini kötü sayar | OpenTelemetry izi gönderen servisler (bkz. [İzler](28-traces.md)) |

Metrik alanları kaynağın gerçekten bildirdiği anahtarları önerir; böylece adını tahmin etmek yerine `api.request_rate`'i seçersin. Bir log sayacı da `count` ve `per_min` anahtarlarıyla kaynak olabilir.

### Yanma hızı ve alarmlar

**Yanma hızı**, bütçenin izin verilenden kaç kat hızlı harcandığını söyler. 1× hızda bütçe tam pencerenin sonuna kadar yeter; 14,4× hızda bir saat, 28 günlük bütçenin yaklaşık %2'sini harcar. Tek pencere ya çok geç tepki verir ya da her sarsıntıda çağırır; bu yüzden wizmoni, Google'ın SRE çalışma kitabının önerdiği gibi her alarm için iki pencere kullanır:

| Alarm | Ne zaman | Önem |
|---|---|---|
| Hızlı yanma | Son **1 saatin** ve son **5 dakikanın** yanma hızı ikisi de 14,4 ya da üstünde | Kritik |
| Yavaş yanma | Son **6 saatin** ve son **30 dakikanın** yanma hızı ikisi de 6 ya da üstünde (ve hızlı alarm çalmıyorsa) | Uyarı |
| Bütçe bitti | Pencerenin bütçesinden hiçbir şey kalmadı | Uyarı |

Uzun pencere sorunun önemsenecek kadar büyük olduğunu, kısa pencere hâlâ sürdüğünü kanıtlar; kısa pencere düzelince alarm bir saat sonra değil hemen durur. İki sınır da her SLO için değiştirilebilir ya da kapatılabilir; **Bütçe bitince uyar** kapatılabilir. Bir alarm, SLO'nun kaynağında sıradan bir bulgudur (`slo.fastBurn`, `slo.slowBurn`, `slo.exhausted`); koşulun görülmediği üç değerlendirmeden sonra kapanır.

### SLO'lar nasıl değerlendirilir

SLO'lar dakikada bir, her tam dakika için bir örnekle, şu anki dakikadan bir önceki dakikaya kadar değerlendirilir. Yeni bir SLO hemen altı saat geriye bakar, böylece baştan verisi olur; yeniden başlatmadan sonra kaçırılan dakikaların altı saate kadarı aynı yolla tamamlanır. Örnekler pencere artı bir gün saklanır. Neyin iyi sayıldığını değiştirmek eski örnekleri atar, çünkü onlar başka bir şeyi ölçmüştü; hedefi, pencereyi ya da alarmları değiştirmek onları korur.

SLO kartı SLI'ı, önce turuncuya sonra kırmızıya dönen bir çubukla kalan bütçeyi, 1 saatlik ve 6 saatlik yanmayı ve bütçe azalıyorsa son saatin hızıyla ne zaman biteceğini gösterir. SLO sayfası buna dört penceredeki yanmayı sınırlarıyla yan yana, pencere boyunca bütçe erimesini, son yedi günün saatlik SLI'ını ve iki grafikte de deploy'ları ekler. Dakika tabanlı türlerde izin verilen kötü dakikaların ne kadarının kullanıldığını da söyler.

## Sentetik kontroller

Bir kontrol, servisini bir zamanlamayla wizmoni'den çağırır ve cevabın doğru olup olmadığını söyler. wizmoni sunucusundan çalışır, yani o sunucunun ulaşabildiğini görür: açık adresleri ve aynı ağdaki iç adresleri.

| Tür | Ne yapar | Neyi doğrulayabilir |
|---|---|---|
| **HTTP** | Sırayla bir ya da birkaç istek; örneğin giriş yap, sonra oku | Durum kodu, gecikme, gövde, bir JSON yolu, bir başlık, sertifikanın bitmesine kalan gün |
| **TCP / TLS** | Bir bağlantı açar; isteğe bağlı TLS ve sunucu adıyla (SNI) | Gecikme, sertifikanın bitmesine kalan gün |
| **DNS** | Bir adı çözer (A, AAAA, CNAME, MX, TXT, NS); istenirse belirli bir sunucu üzerinden | Cevaplar, cevap sayısı, gecikme |

### Çok adımlı HTTP akışları

Her adım; yöntemi, adresi, başlıkları, gövdesi ve doğrulamalarıyla bir istektir. **Değer çıkar**, cevaptan bir şeyi sonraki adımlar için saklar: bir JSON yolu (`data.token`, `items[0].id`), bir başlık adı ya da gövde üzerinde bir düzenli ifade (ilk grubu). Sonraki bir adım onu adını çift süslü parantez içinde yazarak kullanır; örneğin `Authorization: Bearer {{token}}`. Dört ad hazır gelir: `{{now}}` (ISO 8601 olarak zaman), `{{timestamp}}` (milisaniye), `{{uuid}}` (yeni bir kimlik) ve `{{secret.AD}}`.

**Gizli değerler** parola ve API anahtarı gibi değerlerdir. `AUTH_SECRET` ile şifreli saklanır, bir daha gösterilmez ve bir adıma `{{secret.AD}}` olarak yazılır; düzenlerken değeri boş bırakmak kayıtlı olanı korur. Sahip olmadığı bir gizli değeri kullanan kontrol reddedilir.

Bir doğrulama neyin kontrol edileceğini, bir karşılaştırmayı (**eşittir**, **içerir**, düzenli ifade için **kalıba uyar**, **vardır**, **altındadır**, **üstündedir** ve ilk dördünün olumsuzları) ve beklenen değeri seçer. Sayı sayı olarak karşılaştırılır, yani `1` ile `1.0` eşittir; durum kodu için `2xx` ya da `200-299` yazmak bütün aralıkla eşleşir. Durum doğrulaması olmayan bir adım 200 ile 399 arasındaki her durumda geçer. Yönlendirmeler, kapatmadıkça beş kereye kadar izlenir; bir yönlendirmenin kendisini böyle kontrol edersin (durum kodu `301`'e eşittir).

### Zamanlama, alarmlar ve geçmiş

Bir kontrol 30 saniyede birden saatte bire kadar, adım başına bir zaman aşımıyla çalışır. **Alarm eşiği**, kontrolün ait olduğu kaynakta bir bulgu (`check.failing`, seçtiğin önemde) açmak için arka arkaya kaç başarısızlık gerektiğidir; üç başarılı çalışmadan sonra kapanır. Tek bir kötü çalışma kimseyi çağırmaz.

**Test et**, formdakiyle kontrolü kaydetmeden bir kez çalıştırır ve her adımın durumunu, gecikmesini, doğrulamalarını ve çıkarılan değerlerini gösterir. **Şimdi çalıştır** kayıtlı bir kontrolü hemen çalıştırır ve sonucu kaydeder. Kontrol sayfası 6 saatten 7 güne kadar erişilebilirliği ve gecikmeyi üzerlerindeki deploy'larla, son sonucu ve dikkat çeken çalışmaları gösterir: her başarısızlık ve her durum değişikliği, son 200'e kadar. Her çalışma ayrıca bir metrik serisi (`up`, `ms`) olarak saklanır; kontrol üzerindeki bir SLO bunu okur.

## Log sayaçları

Bir log sayacı, bir filtreye uyan log satırlarını belirli aralıkla sayar ve sayıyı metrik olarak saklar. `level:error` satırlarını, zaman aşımlarını ya da "payment failed" gibi bir iş olayını say ve alarm verebilen bir grafik olarak gör.

Filtre, [Logs Explorer](23-logs.md)'dakiyle aynıdır: bir kaynak, satırın içerdiği bir metin (boşsa her satır sayılır), bir seviye (hepsi, info, uyarı, hata) ve isteğe bağlı olarak konteyner, pod ya da servis gibi bir kaynak adı. Yalnızca logları wizmoni'nin okuyabildiği kaynaklar önerilir. Bir sayaç 1 ile 60 dakika arasında bir aralıkla çalışır ve önceki çalışmasından bu yana olan satırları en fazla bir saat geriye kadar sayar; böylece hiçbir şey iki kez sayılmaz ve wizmoni'nin kısa bir kesintisi boşluk bırakmaz. Her çalışma en fazla 1000 satır okur; buna ulaşan sayım **üst sınıra takıldı** olarak işaretlenir, yani "en az" demektir. Her çalışma `count` ve `per_min` saklar.

**Sayı şöyleyse alarm ver**, sayı arka arkaya belirli sayıda çalışma boyunca bir sınırın üstünde ya da altında kalınca bir `logmetric.threshold` bulgusu açar. Logları okuyamayan bir çalışma ne sayıyı ne alarmı değiştirir. **Şimdi say**, formdakiyle son aralığı sayar ve örnek satırları gösterir; böylece filtreyi kaydetmeden önce ayarlarsın.

## Deploy'lar

**Deploy'lar** sekmesi projedeki her değişikliğin, en yenisi üstte, kaynağa göre süzülebilen zaman çizelgesidir. Bir değişiklik oraya üç yolla gelir:

| Kaynak | Nasıl |
|---|---|
| **Algılandı** | wizmoni kaynağı toplarken Cloud Run, ECS, Lambda, Container Apps, App Service, Kubernetes ve Docker'da yeni bir revizyon ya da imaj görür; kurulacak bir şey yok. Bir job'ın çalışmaları deploy sayılmaz, yeni imajı sayılır |
| **CI** | Pipeline'ın bir veri alım token'ıyla `/api/ingest/deploys` adresine bir deploy bildirir |
| **Not** | Biri, wizmoni'nin göremediği bir değişikliği **Deploy notu ekle** ile kaydeder: bir yapılandırma değişikliği, bir migration ya da bir özellik bayrağı |

Bir işaret kaynağın grafiklerinde, SLO ve kontrol grafiklerinde ve o kaynaktaki her olayın **Değişiklikler** panelinde görünür: olayın kaynaklarındaki ve proje genelindeki deploy'lar, olay başlamadan iki saat öncesinden bitene kadar; başlangıcından 30 dakika önce ile 2 dakika sonrası arasındakiler **şüpheli** olarak işaretlenir. Bir kaynakta son deploy'undan sonraki **Deploy toleransı** içinde ilk kez görülen bulgular duyurulmadan önce bekler (bkz. [Olaylar](26-incidents.md)).

### Deploy'ları CI'dan bildirmek

**Proje ayarları → Veri alımı** altında **Deploy bildirimleri** kapsamlı bir token oluştur ve CI'ının gizli değer deposunda tut. Sonra pipeline'ın sonuna bir adım ekle; **Deploy'lar** sekmesi konsolunun tam adresini gösterir:

```bash
curl -fsS -X POST "https://wizmoni.example.com/api/ingest/deploys" \
  -H "Authorization: Bearer $WIZMONI_DEPLOY_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"resource":"orders-api","version":"v1.4.0","revision":"'"$GIT_SHA"'","link":"'"$CI_RUN_URL"'","author":"'"$GIT_AUTHOR"'"}'
```

Aynı adım GitHub Actions'ta, token bir depo gizli değeri olarak:

```yaml
- name: Report the deploy to wizmoni
  if: success()
  env:
    WIZMONI_DEPLOY_TOKEN: ${{ secrets.WIZMONI_DEPLOY_TOKEN }}
  run: |
    curl -fsS -X POST "${{ vars.WIZMONI_URL }}/api/ingest/deploys" \
      -H "Authorization: Bearer $WIZMONI_DEPLOY_TOKEN" \
      -H "Content-Type: application/json" \
      -d "{\"resource\":\"orders-api\",\"version\":\"${GITHUB_REF_NAME}\",\"revision\":\"${GITHUB_SHA}\",\"link\":\"${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}\",\"author\":\"${GITHUB_ACTOR}\"}"
```

| Alan | Anlamı |
|---|---|
| `resource` | Bir kaynağın adı ya da kimliği; projenin tamamını etkileyen bir değişiklik için boş bırak |
| `version`, `revision`, `image`, `description` | En az biri gerekir; işaret, bulunan ilkiyle etiketlenir |
| `link` | Pipeline çalışması, sürüm notları ya da pull request |
| `author` | Yayınlayan |
| `at` | Ne zaman, ISO 8601 olarak; boşsa şimdi |

| Cevap | Anlamı |
|---|---|
| 201 | Kaydedildi; gövdede işaretin `id` ve `at` değerleri var |
| 400 | Gövde JSON değil ya da version, revision, image ve description'dan hiçbiri yok |
| 401 | Token yok ya da iptal edilmiş, süresi dolmuş veya deploys kapsamı olmayan bir token |
| 404 | Token'ın projesinde bu ad ya da kimlikte kaynak yok |
| 413 | Gövde 64 KB'tan büyük |

Her bildirim token'ın önekiyle denetim kaydına yazılır. Token `Authorization` yerine `X-Wizmoni-Token` başlığıyla da gönderilebilir.

## Kim ne yapabilir

| Rol | Yapabilir |
|---|---|
| İzleyici | Her sekmeyi, grafiği, sonucu ve zaman çizelgesini okur |
| Geliştirici | Ayrıca bir kontrolü **Şimdi çalıştır**, bir sayacı **Şimdi say** ve **Deploy notu ekle** |
| Yönetici | Ayrıca SLO, kontrol ve sayaç oluşturur, değiştirir, kapatır ve siler, kaydedilmemiş kontrol ve sayaçları **Test et** ile dener, deploy işaretlerini siler ve veri alım token'larını yönetir |

Her değişiklik denetim kaydına yazılır. Bir kontrolü ya da sayacı silmek geçmişini ve açık bulgularını kaldırır; bir SLO'nun kullandığı kontrol ya da sayaç, SLO onu kullanmayı bırakana kadar silinemez.

<!-- foot -->
← Önceki: [Olaylar](26-incidents.md) · [Dokümantasyon](README.md) · Sonraki: [İzler](28-traces.md) →
<!-- /foot -->

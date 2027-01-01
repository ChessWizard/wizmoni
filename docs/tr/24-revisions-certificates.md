<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/24-revisions-certificates.md)
<!-- /nav -->

# Revizyonlar, trafik ve sertifikalar

Bir servisin neyi yayına aldığı, trafiğinin nereye gittiği ve sertifikalarının ne zaman dolacağı, çalıştığı yerden okunur — ve bunlardaki değişiklikler aynı yerden, her biri yapılmadan önce kontrol edilerek yapılır.

## Revizyonlar ve trafik

| Nerede çalışıyor | **Revizyonlar ve trafik** sekmesi ne gösterir | Ne değiştirilebilir |
|---|---|---|
| Cloud Run servisi | İmajı, oluşturulma zamanı, hazır olup olmadığı, etiketleri ve trafik payıyla revizyonlar; her revizyonun ayarları ve çalışan şablonla karşılaştırması | Trafik dağılımı (etiketler korunur); yeni revizyon; etiketler; kullanılmayan revizyonu silme |
| Cloud Run worker pool | Revizyonlar ve instance payları; her revizyonun ayarları ve karşılaştırması | Instance dağılımı; yeni revizyon; kullanılmayan revizyonu silme |
| Kubernetes deployment | Rollout geçmişi: her revizyon imajı ve pod'larıyla | Yeniden başlatma, duraklatma, sürdürme, bir revizyona geri dönme |
| Kubernetes stateful set | Revizyon geçmişi | — |
| Amazon ECS servisi | İmajı, boyutu ve çalıştırdığı görevlerle görev tanımları | Yeni revizyon; yeniden başlatma; eski bir revizyona dönme |
| AWS Lambda | Takma adları (alias) ve takma adın verdiği payla fonksiyonun sürümleri | Takma adla yazılmış bir fonksiyonda: iki sürüm arasındaki dağılım ve geri dönme. Container imajı çalıştırıyorsa yeni sürüm |
| Azure Container Apps | İmajı, kopyaları, etiketleri ve trafik payıyla revizyonlar; her revizyonun ayarları ve karşılaştırması | Yeni revizyon; yeniden başlatma; geri dönme. Çoklu revizyon modunda trafik dağılımı |
| Azure App Service | İmajı, durumu ve istek payıyla deployment slotları | Slotların payı; bir slotu production ile değiştirme; yeniden başlatma; container çalıştırıyorsa yeni imaj |
| Docker, sanal makineler | — | — |

Her değişiklik dışarıya dönük bir işlemdir; bu yüzden neyin değiştiğini söyleyen bir onaydan geçer ve önce **Denetle (dry run)** yapılır: Cloud Run yeni dağılımı uygulamadan doğrular, Kubernetes değişikliği sunucu tarafında dry run olarak çalıştırır. AWS ve Azure çoğu değişiklik için böyle bir deneme sunmaz; orada wizmoni o anki durumu okur ve neyin farklı olacağını gösterir. Bir dağılım tam sayı yüzdeler kullanmalı, toplamı 100 olmalı ve her revizyon bir kez geçmelidir. Yapılan bir değişiklik, yerini aldığı dağılımla birlikte denetim kaydına yazılır ve **wizmoni'den yapılan değişiklikler**i izleyen kanallara bildirilir.

### Cloud Run revizyonları ayrıntılı

- Bir revizyonda **Ayrıntı**, ayarlarını gösterir: imaj, komut, CPU ve bellek, instance sayıları, instance başına istek, zaman aşımı, portlar, servis hesabı, VPC, label'lar ve ortam değişkenlerinin adları. Revizyona doğrudan yazılmış bir değer sunucudan hiç çıkmaz; Secret Manager referansı secret adını ve sürümünü gösterir. **Şimdikiyle karşılaştır**, o revizyondan çalışan şablona neyin değiştiğini listeler; değişen bir değişken değeri olmadan "değişti" olarak görünür.
- **Yeni revizyon**, çalışan şablondan ya da herhangi bir eski revizyondan başlar (**Bu revizyondan deploy et** bunu doldurur) ve yalnızca doldurulan alanları değiştirir: imaj, CPU, bellek, instance başına istek, zaman aşımı, en az ve en çok instance, ortam değişkenleri (ekleme/değiştirme ya da kaldırma), ad eki ve etiket. **Yeniden başlat** aynı ayarları yeniden deploy eder. Trafik ya olduğu yerde kalır ve yeni revizyon %0 ile başlar (varsayılan) ya da yeni revizyon hazır olunca tamamen ona geçer. **Kontrol**, güncellemenin tamamını Cloud Run'a `validateOnly` ile gönderir; bu hiçbir şeyi değiştirmez ve değişiklikleri ve sonraki dağılımı listeler. **Deploy** ancak bundan sonra açılır ve uygulamadan önce bir kez daha kontrol eder. Her güncelleme servisin `etag`'ini taşır; arada başka yerden yapılmış bir deploy varsa güncelleme üzerine yazmak yerine hata verir.
- **Etiketler** bir revizyona trafik payı olmadan kendi URL'sini verir; başka bir revizyondaki etiket buraya taşınır. **Sil**, trafik almayan, etiketi olmayan ve en yeni olmayan bir revizyonu kaldırır; geri alınamaz.
- Deploy için servis üzerinde `roles/run.developer` ve servisin çalıştığı servis hesabı üzerinde `iam.serviceAccounts.actAs` gerekir; okumak için `roles/run.viewer` yeterlidir. CI ile deploy edilen bir servis CI ile deploy edilmeye devam eder: bir sonraki CI çalışması burada değiştirileni ezer.
- Her deploy, etiket ve silme denetim kaydına (değişen alanlarla, değişken değerleri olmadan) yazılır ve **Revizyon değişikliği** olarak bildirilir.

### ECS, Lambda, Container Apps ve App Service

| Servis | Yeni sürüm nasıl oluşur | Geri dönüş nasıl çalışır | Bilmekte fayda var |
|---|---|---|---|
| ECS | Görev tanımının yeni bir revizyonu kaydedilir ve servis ona geçer | Servis eski görev tanımını yeniden çalıştırır. Kaydı silinmiş bir tanım çalıştırılamaz | ECS servisinde revizyon başına pay yoktur: bir deployment görevlerin tümünü değiştirir |
| Lambda | Değişkenler ya da imaj değiştirilir, sonra bir sürüm yayınlanır ve takma ad ona yönlendirilir | Takma ad eski sürüme yönlendirilir | Fonksiyonu takma adıyla yaz, örneğin `orders:live`. Takma ad yoksa her çağrı en yeni koda gider. Bir takma ad çağrıları en çok iki sürüm arasında paylaştırır, `$LATEST` ile hiç paylaştırmaz |
| Container Apps | Şablon değiştirilir, bu da bir revizyon oluşturur | Çoklu revizyon modunda trafiğin tümü eski revizyona gider; tekli modda onun şablonu `back-…` adıyla en yeni revizyon olur | Trafik yalnızca Azure'da açtığın çoklu revizyon modunda paylaştırılabilir |
| App Service | Yeni imaj yazılır ve uygulama yeniden başlar | Slot production ile yer değiştirir | Slotlar Standard ya da daha üst bir plan ister |

Bu değişiklikler, bağlantıda **Gereken yetkiler → Ölçekle, yayınla ve çalıştır** altındaki yetkileri ister ([Google Cloud, AWS ve Azure](48-clouds.md#bağlantının-ihtiyaç-duyduğu-yetkiler)).

## Sertifikalar

wizmoni yaklaşık saatte bir, bir kaynağın her TLS adresine — bir NATS istemci ya da izleme portu, `rediss://`, PostgreSQL (`sslmode` `disable` değilse), `https` bir ClickHouse ya da sağlık kontrolü adresi, bir endpoint — bir TLS el sıkışması açar, sunucunun sunduğu sertifikayı okur ve kapatır. El sıkışmasından sonra hiçbir şey gönderilmez. Bir kaynağın **Sertifikalar** sekmesi her sertifikanın konusunu, alternatif adlarını, yayımlayan zincirini, anahtarını ve imzasını, bitiş tarihini, protokolü ve şifreleme takımını, son kontrolün de tam nedenini gösterir.

### Kontrol nasıl yapılır

| Adım | wizmoni ne yapar |
|---|---|
| Protokolü konuşur | NATS: `INFO` satırını okur ve TLS'i aynı bağlantıda başlatır; sunucu önce istemcinin selamını bekliyorsa (`handshake_first`) yeniden bağlanmadan TLS'i başlatır. PostgreSQL: `SSLRequest` gönderir ve `S` yanıtından sonra TLS'i başlatır. Redis, ClickHouse ve HTTPS: hemen TLS |
| Kontrol edilen ad | Kaynağın TLS ayarlarındaki sunucu adı, yoksa adresin host'u. IP adresi sertifikanın IP alternatif adlarıyla karşılaştırılır ve SNI gönderilmez; host adı DNS adlarıyla, joker karakterler dahil, karşılaştırılır |
| Güven | Sistemin CA'ları, ayrıca kaynağın TLS ayarlarındaki CA ve **Güvenlik › Sertifikalar**'a yüklenip kaynağa (ya da kümesine) atanan CA paketi veya zincir. Kaynakta tanımlı ya da yüklenmiş bir istemci sertifikası, sunucu isterse sunulur |
| İptal | Sunucu bir OCSP yanıtı iliştirirse iptal edilmiş sertifika bildirilir |
| Kapatma | El sıkışma tamamlanır ve bağlantı düzgünce kapatılır; sunucular `EOF` kaydı düşmez |

### Sorun sayılanlar

Bağlantı sorunları ile sertifika sorunları ayrı tutulur:

| Okuma | Anlamı | Bulgu |
|---|---|---|
| Okunamadı | Bağlantı yok, zamanında yanıt yok, beklenmeyen yanıt, TLS sunulmuyor ya da el sıkışma başarısız | `cert.handshake` (bilgi), yalnızca kuralda ayarlanan sayıda (`checks`, varsayılan 2) art arda saatlik kontrolden sonra |
| Süresi dolmuş, doluyor | Bitiş tarihi geçmiş ya da yakın | `cert.expiry`, aşağıdaki bitiş adımlarına göre |
| Henüz geçerli değil, ad eşleşmiyor, güvenilmiyor, iptal edilmiş | Sertifika kaynağa verilen güvene göre doğrulanmıyor | `cert.invalid`, yalnızca birkaç saniye sonraki ikinci okuma da aynı sonucu verirse |
| Zayıf anahtar, zayıf imza, eski TLS sürümü | 2048 bitten kısa RSA, 256 bitten kısa EC, DSA, MD5 ya da SHA-1 imzaları, TLS 1.0 ya da 1.1 | `cert.weak` |

Tek bir başarısız el sıkışma asla bulgu açmaz: kontrol yinelenir, yinelenmeyen bir okuma toparlandı olarak gösterilir. Bir kaynakta doğrulama kapalıysa (`insecure` ya da PostgreSQL'de `verify-full` dışındaki `sslmode`) yalnızca tarihler ve güç değerlendirilir. Doğru CA'yı elle ya da yükleyerek eklemek hemen yeni bir kontrol başlatır ve bulguyu kapatır.

### Bitiş uyarıları

| Adım | Varsayılan | Önem |
|---|---|---|
| `infoDays` | 30 | Bilgi (gösterilir, duyurulmaz) |
| `warnDays` | 14 | Uyarı |
| `critDays` | 7 | Kritik, süresi dolduğunda da |
| `finalDays` | 1 | Ayrı bir kritik hatırlatma |

Adımlar `cert.expiry` kuralının parametreleridir: proje için **İçgörüler › Kurallar** altından değiştirin. Bir sertifikanın kendi adımları olabilir ya da hiç uyarısı olmayabilir: **Güvenlik › Sertifikalar** (ayrıntılar › **Bitiş uyarıları**). Bulgular diğerleri gibi yönlendirilir: yönlendirmeler için [Bildirimler](10-notifications.md) sayfasına bakın. Aynı adımlar yüklenen sertifikaların ve kaynaklarda saklanan CA paketleriyle istemci sertifikalarının tarihlerine de uygulanır.

### Yenileme

Kubernetes'te sekme ayrıca namespace'in cert-manager sertifikalarını listeler: neyi kapsadıklarını, hazır olup olmadıklarını, ne zaman dolacaklarını ve cert-manager'ın onları ne zaman yenileyeceğini. **Şimdi yenile**, `cmctl renew`'un yaptığını yapar — sertifika bir `Issuing` koşulu alır ve cert-manager yenisini çıkarır — bir dry run'dan sonra, bir onay, bir denetim kaydı ve bir değişiklik bildirimiyle. **Yenileme** sütunu ardından isteği izler: istendi, çıkarılıyor, yenilendi (yeni bir revizyon ya da daha geç bir bitiş tarihi), başarısız (cert-manager bir hata bildirdi ya da sertifika hazır olmadı) ya da 30 dakika sonra ilerlemiyor. Başka yerlerde yenileme sertifikayı kim çıkarıyorsa ondadır; wizmoni ne zaman gerektiğini gösterir, **Şimdi kontrol et** de yenisini doğrular.

<!-- foot -->
← Önceki: [Logs Explorer](23-logs.md) · [Dokümantasyon](README.md) · Sonraki: [PostgreSQL'i izlemek](25-postgres.md) →
<!-- /foot -->

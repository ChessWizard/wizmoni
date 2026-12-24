<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/43-onprem.md)
<!-- /nav -->

# On-prem müşteriler

Bazı müşteriler ürününüzü kendi sunucularında çalıştırır ve siz o sunuculara erişemezsiniz. wizmoni bu kurulumları yönetir: lisanslarını oluşturur, her müşteriye doğru sürümü sunar, yeni sürümü haber verir ve nerede neyin çalıştığını gösterir. Müşterinin sunucusuna hiçbir zaman bağlantı açmaz.

Sayfalar, türü on-prem ya da hibrit olan projede **İşletim → On-prem**, konsol menüsünde ise **Ürünler** altındadır.

## Nasıl çalışır

| Terim | Ne demek |
|---|---|
| Ürün | Müşteriye verdiğiniz şey: sürümleri, lisans planları ve imza anahtarları. Bütün müşterileri aynı ürünü paylaşır |
| Kurulum | Ürünün tek bir müşterideki hâli: bir proje ve tek sistem olarak çalışan bir ya da birden çok sunucu |
| Lisans | Ürünü kimin, ne zamana kadar ve hangi sınırlarla kullanabileceğini söyleyen imzalı dosya |
| Sürüm | Ürünün bir versiyonu: imajları, dosyaları ve yükseltme adımları. CI'ınızda imzalanır |
| Sunucu aracı | `wizmoni-onprem.sh`: müşterinin sunucularında çalışan tek bir kabuk betiği |

1. **Ürünler** altında **ürünü ekleyin**. Lisans anahtarını oluşturun, sürüm anahtarınızı ekleyin ve planları tanımlayın.
2. **Her müşteri için bir proje açın.** Türünü on-prem ya da hibrit seçin ve içinde kurulumu tanımlayın.
3. **Lisansı oluşturun.**
4. **Sunucuları** tek kullanımlık bir kodla **bağlayın**; ağları kapalıysa bir dosyayla hazırlayın.
5. CI'ınızdan **bir sürüm yayınlayın**; önce pilot müşterilere, sonra herkese açın.
6. **Müşteri** tek komutla **yükseltir** ya da sunucuların bunu kendiliğinden yapacağı bir zamanı onaylar.

Soran sunucudur, cevaplayan wizmoni'dir. Bağlı bir sunucu beş dakikada bir adresinize HTTPS bağlantısı açar, hangi sürümü çalıştırdığını ve durumunu bildirir; yenilenen lisansı, kurabileceği sürümü ve müşterinin onayladığı yükseltmeyi alır. Müşteri tarafında port açılmaz; wizmoni onların sunucularına ait hiçbir parola ya da anahtar tutmaz. Bağlantı bir süre kesilirse hiçbir şey durmaz: her sunucu lisansını kendisi doğrular.

## Müşterinin sunucuları nereye erişebilir

Her müşterinin izin verdiği şey farklıdır. Bunu kurulumun ayarlarında seçersiniz; sayfalar yalnızca orada işe yarayanı gösterir.

| | wizmoni'ye erişir | Yalnızca imaj deposuna erişir | Kapalı ağ |
|---|---|---|---|
| İzin verilecek çıkış (HTTPS) | wizmoni adresiniz ve imaj deposu | İmaj deposu | Yok |
| Sürüm ve sağlık | Beş dakikada bir bildirilir | Rapor dosyasıyla ya da elle girilir | Rapor dosyasıyla ya da elle girilir |
| Lisans yenileme | Sunucular kendileri alır | Gönderdiğiniz dosyayla | Gönderdiğiniz dosyayla |
| Yeni sürümler | Sunucular kendileri indirir | İmzalı paketle | İçinde imajlar da olan imzalı paketle |
| Buradan başlatılan yükseltme | Müşterinin onayladığı pencerede | Yapılamaz | Yapılamaz |

Lisans, imzalar ve yükseltme komutu üçünde de aynıdır; hiçbirinde içeriye port açılmaz.

## Ürünü hazırlamak

**Ürünler → Yeni ürün**, müşterinin göreceği adı ve kaç sürüm serisini desteklediğinizi sorar. 2 yazarsanız en yeni iki seri (örneğin 1.6.x ve 1.7.x) desteklenir sayılır; daha eski bir seride kalan kurulumlar **Desteklenmiyor** diye işaretlenir.

### Anahtarlar

| Anahtar | Neyi imzalar | Özel anahtar | Açık anahtar |
|---|---|---|---|
| Lisans anahtarı | Lisansları, wizmoni'de | Seçiminize göre wizmoni'de (şifreli), Google Secret Manager'da ya da Vault'ta ([Gizli değer depoları](41-environments-secrets.md#gizli-değer-depoları)) | Sunucularda ve ürününüzde |
| Sürüm anahtarı | Sürümleri, CI'ınızda | Yalnızca CI'ınızda. wizmoni onu hiçbir zaman istemez | Sunucularda ve wizmoni'de |

İkisi bilerek ayrıdır. wizmoni'ye giren biri bile müşterinin sunucusuna bir şey kurduramaz; çünkü sunucular CI'ınızın imzalamadığı sürümü kabul etmez.

Sürüm anahtarını kendi bilgisayarınızda, **Ürünler → Anahtarlar** sekmesinden indirebileceğiniz sürüm aracıyla oluşturun:

```bash
sh wizmoni-release.sh keygen --out release-key.pem
```

`release-key.pem` dosyasını CI'ınızın gizli değerlerine `WIZMONI_RELEASE_KEY` adıyla koyun, `release-key.pub.pem` dosyasını **Sürüm anahtarları** altına ekleyin.

**Yeni bir lisans anahtarı.** **Yeni anahtar**, sıradaki anahtarı oluşturur; sunucular açık anahtarını öğrenirken bu anahtar bekler. **Etkinleştir** dediğinizde yeni lisansları o imzalar, eskisi de kabul edilmeye devam eder. Geçerli hiçbir lisans eski anahtarla imzalı değilse onu kullanımdan kaldırın. Yeni açık anahtarı, etkinleştirmeden önce ürününüze ekleyin.

**Yeni bir sürüm anahtarı.** Onu wizmoni'ye ekleyin ve hâlâ eski anahtarla imzalanan, ama yenisini de taşıyan bir sürüm yayınlayın: `prepare … --add-key new-key.pub.pem`. Bütün müşteriler o sürümü kurunca yeni anahtarla imzalamaya başlayın, sonra eskisini kullanımdan kaldırın. Sunucu öğrendiği anahtara güvenmeye devam eder; bir özel anahtar sızarsa o anahtarın dosyasını her sunucuda `.wizmoni-onprem/keys/release` klasöründen de silin.

### Lisans planları

Plan, lisansı sizin yerinize doldurur: süresini, güncelleme hakkını, sunucu sayısını, limitleri ve özellikleri. Bir planı değiştirmek, verilmiş lisansları değiştirmez.

### İmaj deposu

Sunucuların imajlarınızı indirmek için nasıl giriş yapacağını belirler:

| Seçenek | Sunucu ne alır | Ne gerekir |
|---|---|---|
| wizmoni giriş bilgisi vermez | Hiçbir şey | Herkese açık imajlar ya da müşterinin zaten sahip olduğu bir giriş |
| Google Artifact Registry | İhtiyaç duyduğu anda oluşturulan, bir saat geçerli bir giriş | `roles/artifactregistry.reader` rolü olan bir servis hesabı ve o hesap üzerinde `roles/iam.serviceAccountTokenCreator` rolü olan bir Google Cloud bağlantısı |
| Sabit kullanıcı adı ve parola | Her sunucu için aynı giriş | Yalnızca okuyabilen bir hesap |

İmajlara erişim lisansa bağlıdır: lisansı biten ya da geri çekilen sunucuya giriş verilmez. Depoya erişip wizmoni'ye erişemeyen sunucular için **Sunucular** sekmesindeki **Depo girişi**, müşteriye iletebileceğiniz bir giriş oluşturur.

### Müşteri sunucularının bağlandığı adres

Sunuculara yalnızca `/api/onprem/` yoluna giden bir alan adı verin, konsolu dışarıya kapalı tutun. wizmoni'nin önünde Caddy varsa:

```caddyfile
updates.example.com {
	handle /api/onprem/* {
		reverse_proxy 127.0.0.1:3200
	}
	handle {
		respond 404
	}
}
```

`https://updates.example.com` adresini ürünün ayarlarında **Müşteri sunucularının bağlandığı adres** altına yazın. Bütün ürünler aynı adresi kullanır.

## Sürüm yayınlamak

Bir sürümü, kodunuzun yanında tuttuğunuz `release.json` anlatır:

```json
{
  "product": "orders-suite",
  "kind": "feature",
  "reversible": true,
  "downtime": 5,
  "images": [
    { "name": "api", "ref": "registry.example.com/orders/api" },
    { "name": "worker", "ref": "registry.example.com/orders/worker", "roles": ["worker"] }
  ],
  "env": { "IMAGE_TAG": "{version}" },
  "steps": [
    { "name": "Back up", "run": "scripts/backup.sh", "once": true, "changes": false },
    { "name": "Update the files", "do": "files" },
    { "name": "Migrate the data", "run": "scripts/migrate.sh", "once": true },
    { "name": "Start the new version", "do": "up" }
  ],
  "health": { "url": "http://127.0.0.1:8080/health", "seconds": 180 },
  "notes": { "en": "Orders load faster.", "tr": "Siparişler daha hızlı açılır." }
}
```

| Alan | Anlamı |
|---|---|
| `kind` | `feature`, `patch` ya da `security`. Güvenlik güncellemesi ayrıca işaretlenir ve acil diye duyurulur |
| `reversible` | Önceki sürüm, bu sürümün bıraktığı veriyle çalışabiliyorsa `true`. `false` ise sunucu yalnızca veriyi değiştiren ilk adıma kadar kendiliğinden geri döner; sürümün ondan önce kendi yedeğini alması gerekir |
| `from` | Üzerine kurulabildiği en eski sürüm |
| `stop` | Bundan önce daha yeni bir sürüm kurulamıyorsa `true`; örneğin uzun bir veri taşıma yüzünden |
| `needs.diskMb` | Gereken boş disk alanı |
| `images` | Her biri özetiyle (digest) indirilen imajlar. `roles`, imajı o görevdeki sunucularla sınırlar |
| `env` | Uygulamanın `.env` dosyasına yazılacak satırlar. `{version}` sürüm numarasına dönüşür, dosyadaki diğer satırlar olduğu gibi kalır |
| `steps` | Sırasıyla yapılacaklar. `do`: `files` (paketteki dosyaları yerine koyar), `stop` (container'ları durdurur) ya da `up` (yeni sürümü başlatır). `run`, paketteki bir betiği çalıştırır. `roles` adımı bazı sunucularla, `once` onların ilkiyle sınırlar. `"changes": false`, yedek gibi veriyi değiştirmeyen bir betiği işaretler |
| `start` | `docker compose up -d` yetmiyorsa uygulamayı başlatan betik. Geri dönüşte de çalışır; başlatacağı sürümü her zaman `WIZMONI_TO` değişkeninde bulur |
| `health` | Container'lar `seconds` saniye içinde sağlıklı olmalı; `url` verildiyse sunucuda yanıt vermelidir |
| `notes` | Yenilikler. Müşteri kendi dilinde okur |

Betikler sürümleri `WIZMONI_FROM` ve `WIZMONI_TO`, sunucunun görevini `WIZMONI_ROLE`, uygulamanın klasörünü `WIZMONI_APP`, sürümün dosyalarını `WIZMONI_BUNDLE` değişkeninde bulur. `WIZMONI_BACKUP` ise kendi yedekleri için, bir sonraki yükseltmeye kadar saklanan bir klasördür.

Yedeği `"changes": false` ile işaretleyin. Böylece geri alınamayan bir sürümde yedek alınamazsa önceki sürüm çalışmaya devam eder; yükseltme yeniden denendiğinde de ilk denemenin yedeğinin üzerine yazılmaz. Yarıda kalan bir yükseltme yeniden denenebilir; bu yüzden veri taşıyan betik kaldığı yerden sürdürebilmelidir.

### CI'ınızdan

**Anahtarlar → CI'dan yayınlama** altında bir yayın token'ı oluşturun, `WIZMONI_RELEASE_TOKEN` adıyla saklayın ve imajlarınız gönderildikten sonra şu adımları çalıştırın:

```bash
curl -fsSLO https://updates.example.com/api/onprem/tool/wizmoni-release.sh
sh wizmoni-release.sh prepare release.json --version 1.6.0 --files deploy
sh wizmoni-release.sh sign
sh wizmoni-release.sh publish --to https://updates.example.com
```

`prepare`, sürüm numarasını ve her imajın özetini doldurur, `--files` ile verdiğiniz klasörü (compose dosyanızı ve betiklerinizi) paketler; sürümün çalıştırdığı bir betik orada yoksa durur. `jq` ve `docker buildx` ister. İmza anahtarınız bir anahtar yönetim servisinde kalıyorsa `dist/release.json` dosyasını orada imzalayın ve sonucu `sign --signature <dosya>` ile verin.

CI'ınız wizmoni'ye ulaşamıyorsa **İmzalı sürüm yükle** seçeneğini kullanın. **Elle ekle** ise yalnızca sürümün kaydını tutar: sunucular imzalı sürümlerden başkasını kurmaz.

### Yayına almak

Sürüm taslak olarak gelir. Kime, ne zaman açılacağına siz karar verirsiniz:

| Durum | Kime sunulur |
|---|---|
| Taslak | Kimseye |
| Pilot | Pilot kanalındaki kurulumlara |
| Yayında | Lisansı kapsayan her kuruluma |
| Geri çekildi | Kimseye. Zaten kullanan kurulumlar çalışmaya devam eder, hangileri olduğunu görürsünüz |

Yayına almadan önce sayfa sizi uyarır: geri alınamayan ama yedek adımı olmayan ya da yedeği `"changes": false` ile işaretlenmemiş sürüm, arada kalan zorunlu bir sürüm, eksik sağlık kontrolü ve imajsız sürüm.

Otomatik e-postası açık olan müşteriler hemen haberdar olur. Diğerleri için **Eski sürümdeki müşteriler**, kimin neyi çalıştırdığını listeler ve e-postayı seçtiklerinize gönderir. Güvenlik güncellemesine bir **son kurulum tarihi** verebilirsiniz; bunu müşteri de görür.

## Kurulumu tanımlamak

Müşterinin projesinde **İşletim → On-prem** sayfasını açın. Müşteriyi, iletişim kişilerini ve dillerini, sunucuların nereye erişebildiğini ve yeni sürümü kimin kuracağını girin:

| Kim kurar | Nasıl |
|---|---|
| Müşteri | Sunucuda tek komutla, ne zaman uygunsa. Genellikle bu seçilir |
| Siz, buradan | Siz bir bakım penceresi planlarsınız, müşteri onaylar. Sunucular o pencerede kendiliğinden yükselir |
| Müşteri, paketle | Siz imzalı bir paket verirsiniz, müşteri aynı komutla kurar |

**Pilot** kanalındaki bir kuruluma yeni sürümler daha denenirken sunulur. Proje normal bir proje olarak kalır: içinde her projede olduğu gibi kaynak izleyebilirsiniz. Kurulum durduğu sürece projenin türü bulut yapılamaz.

**Ürünler**, bütün kurulumları bir arada gösterir; güncellemesi olanları, lisansına bakılması gerekenleri ve güvenlik güncellemesi eksik olanları süzebilirsiniz.

## Lisanslar

**Lisansı oluştur**, bir plandan ya da kendi değerlerinizden bir lisans hazırlar. İki tarih önemlidir: lisansın **son günü** ve müşterinin hangi sürümleri kurabileceğini belirleyen **güncelleme hakkı**.

| Ne olur | Ne demek |
|---|---|
| Yenilersiniz | Yeni lisans hemen geçerli olur, süresi güncel lisansın bitişinden sayılır; gün kaybı olmaz. Bağlı sunucular onu birkaç dakika içinde, yeniden başlamadan alır |
| Güncelleme hakkı biter | O güne kadar yayınlanan sürümler kurulabilir, daha yenileri kurulamaz |
| Lisans biter | Sistem çalışmaya devam eder. Yeni sürümler ve imaj girişleri yenilemeyi bekler |
| Geri çekersiniz | Hiçbir şey durmaz ama artık sürüm ve imaj verilmez. Bağlı olmayan bir sunucu, dosyayı son gününe kadar kabul eder |
| Sunucu başka bir donanımda çalışır | Uyarı görürsünüz, değişikliği kabul edebilirsiniz. Hiçbir şey engellenmez |

wizmoni bitişten 60, 30 ve 7 gün önce, lisans bittiğinde de bir kez daha size hatırlatır. Otomatik e-postalar açıksa müşteriye de hatırlatılır.

Bağlanamayan bir sunucu lisansı dosyadan alır. Lisansın metni e-postanın içindedir; müşteri onu `licence.jwt` adıyla kaydedip `sudo sh wizmoni-onprem.sh licence install licence.jwt` komutunu çalıştırır.

### Lisansı ürününüzde okumak

Lisans, sunucuda uygulama klasörünün altındaki `licence/licence.jwt` dosyasındadır. Bu klasörü container'larınıza yalnızca okunur olarak verin:

```yaml
services:
  api:
    volumes:
      - ./licence:/licence:ro
```

Dosya, ES256 ile imzalanmış bir JWT'dir. **Ürünler → Anahtarlar** sekmesinden açık anahtarı ürününüze kopyalayın ve imzayı orada doğrulayın; bağlantı gerekmez.

| Alan | İçinde ne var |
|---|---|
| `iss`, `sub`, `jti` | Ürün, kurulum ve lisans numarası |
| `customer`, `plan`, `contract` | Sizin girdiğiniz gibi |
| `starts`, `expires`, `updatesUntil` | ISO biçiminde tarihler; `null`, süresiz demektir |
| `servers`, `machines` | Kaç sunucuyu kapsadığı ya da adı geçen sunucuların kimlikleri |
| `limits`, `features` | Girdiğiniz adlar ve değerler |

- Ürününüze koyduğunuz bütün açık anahtarları kabul edin ve token'ın `kid` alanında adı geçeni kullanın. Böylece anahtar değiştirmek kesintiye yol açmaz.
- Dosyayı birkaç dakikada bir yeniden okuyun; yenileme yeniden başlatma istemesin.
- Lisans bittiğinde bir uyarı gösterin ve çalışmaya devam edin. Bir limite ulaşıldığında ne olacağına ürününüz karar verir.

`licence/status.json`, ürününüzdeki bir duyuru şeridinin ihtiyaç duyduğu her şeyi tutar: çalışan sürüm, lisansın tarihleri, sıradaki sürüm ve yenilikleri, planlanan bakım penceresi. Her kontrolde yenilenir.

```json
{
  "version": "1.5.0",
  "checkedAt": "2027-02-03T09:05:11.000Z",
  "licence": { "serial": "LIC-7K2M-QX4T-9RWD", "expires": "2027-12-31T23:59:59.000Z", "updatesUntil": "2027-12-31T23:59:59.000Z", "withdrawn": false },
  "release": { "version": "1.6.0", "newest": "1.6.0", "kind": "feature", "security": null, "deadline": null, "downtime": 5, "blocked": null, "notes": "Siparişler daha hızlı açılır." },
  "maintenance": null
}
```

## Sunucuları bağlamak

**Sunucular** sekmesinde her sunucuyu adıyla ekleyin. Birden çok sunucu varsa görev ve sıra da verin: yükseltme küçük numaradan büyüğe ilerler, bir sunucu kendinden önceki bitince başlar. **Bağla**, bir kez kullanılabilen bir kod oluşturur ve uygulama klasöründe çalıştırılacak komutları gösterir:

```bash
curl -fsSLO https://updates.example.com/api/onprem/tool/wizmoni-onprem.sh
sudo sh wizmoni-onprem.sh enroll https://updates.example.com ABCD-EFGH-JKLM
sudo sh wizmoni-onprem.sh timer on
```

Sunucuda Compose'lu Docker, `curl`, `openssl`, `awk` ve `tar` bulunmalı; sunucu bu adrese ve imaj deponuza HTTPS ile çıkabilmelidir. `enroll` sırasında verilen `HTTPS_PROXY` ve özel sertifika otoritesi için `CURL_CA_BUNDLE` hatırlanır; imajları Docker kendi proxy ayarıyla indirir. Komut, sürüm anahtarının parmak izini yazar: müşteri onu sizin verdiğinizle karşılaştırabilir ya da başkasına güvenilmemesi için `--key` ile verebilir.

Müşteri sizin adresinize izin veriyor ama imaj deposuna vermiyorsa [kapalı ağdaki gibi](#kapalı-ağda) içinde imajlar olan paketle yükseltin. Lisans ve bildirimler yine bağlantıdan gider, wizmoni yeni sürümü bir sonraki kontrolde öğrenir.

| Sunucu ne gönderir | Neyi asla göndermez |
|---|---|
| Sürümünü, lisans numarasını ve makineyi tanıtan bir özeti (hash) | Mesajları, müşteri verilerini, dosyaları |
| Sistemi, Docker sürümünü, belleği ve boş disk alanını | Logları ve `.env` içindeki değerleri |
| Uygulamanın kendi container'larının adını ve durumunu | Aynı sunucudaki başka container'ları |

Araç, okunabilir tek bir betiktir; müşteri bunların hepsini kendisi görebilir. Belirli işlemler dışında bir şey yapmaz ve wizmoni'den komut kabul etmez. **Bağlantıyı kes**, sunucunun erişimini hemen bitirir.

## Yükseltmek

Müşteri tek komut çalıştırır:

```bash
sudo sh wizmoni-onprem.sh upgrade
```

1. **Kontrol.** İmza, lisans, kurulu sürümden geçiş yolu, Docker, boş alan ve çalışan sistemin sağlığı. Bir sorun varsa burada durur ve hiçbir şey değişmemiş olur.
2. **İndirme.** Eski sürüm çalışırken imajlar özetleriyle (digest) indirilir.
3. **Adımlar.** Sürümün adımları sırayla çalışır.
4. **Sağlık.** Yeni sürümün zamanında sağlıklı duruma gelmesi gerekir.
5. **Gerekirse geri dönüş.** Bir şey başarısız olursa ve sürüm geri alınabiliyorsa önceki dosyalar, ayarlar ve imajlar yerine konur, önceki sürüm yeniden başlar. Ctrl+C de aynısını yapar.

wizmoni her adımı yapılırken gösterir, hangisinin başarısız olduğunu söyler. Ayrıntılar ve container'ların son log satırları müşterinin sunucusunda, `.wizmoni-onprem/log` altında kalır.

Atlanamayan bir sürümün üzerinden geçilemez: sunucuya önce o, ardından daha yenisi sunulur.

Sunucuyla bağlantınız kopsa da yükseltme sürer. Sunucunun kendisi yarıda kapanırsa bir sonraki kontrol önceki sürümü geri getirir, kapalı ağda bunu `rollback` yapar. Neyin tamamlanmadığını `status` söyler. Geri alınamayan bir sürüm, verisi değişmeye başladıysa olduğu gibi kalır: nedeni giderip `upgrade` komutunu yeniden çalıştırın ya da sürümün aldığı yedeği geri yükleyin.

### Daha sonra geri dönmek

Sürüm izin veriyorsa `rollback` önceki sürüme döner:

```bash
sudo sh wizmoni-onprem.sh rollback
```

Veri, yeni sürümün bıraktığı gibi kalır. Sunucuda artık bulunmayan imajlar, hiçbir şey değişmeden önce depodan yeniden alınır. Depoya erişemeyen bir sunucu için önceki sürümün imajlı paketi gerekir: `rollback --bundle orders-suite-1.5.0-images.tar`. Önceki sürüm başlamazsa yeni sürüm geri gelir.

**On-prem → Yükseltmeler** bunu **1.5.0 sürümüne dönüş** altında gösterir; oradan bir bakım penceresi olarak planlayabilir, kapalı ağda ise paketi indirebilirsiniz.

### Sizin başlattığınız yükseltme

1. Müşteri buna her sunucuda bir kez izin verir: `sudo sh wizmoni-onprem.sh allow-managed yes`. İznini istediği zaman geri alabilir.
2. **Pencere planla**; başlangıcı, süreyi ve notu alır. İletişim kişisine bir bağlantı gider, hesap açmadan onaylar ya da reddeder. Telefonda ya da sözleşmede onayladıysa kimin onayladığını siz kaydedersiniz.
3. Pencere açılınca sunucular sırayla, kendiliğinden başlar.

Onay olmadan hiçbir şey başlamaz. Başlayan işlem pencere kapansa da tamamlanır; hiçbir sunucunun başlamadığı pencere **Kaçırıldı** diye işaretlenir. Müşteri, pencere açılmadan `upgrade` komutunu kendisi de çalıştırabilir.

### Kapalı ağda

1. **Paketi indir**; lisansı, imzalı sürümü ve aracı tek dosyada verir.
2. Sunucular imaj deposuna erişemiyorsa imajları, erişebilen bir bilgisayarda ekleyin. Bu komut, adı `-images.tar` ile biten ikinci bir dosya yazar:

   ```bash
   sh wizmoni-onprem.sh pack orders-suite-1.6.0.tar
   ```

3. Dosyayı sunucuya taşıyın. İlk seferinde sunucuyu onunla hazırlayın, sonrakilerde yalnızca yükseltin:

   ```bash
   sudo sh wizmoni-onprem.sh setup orders-suite-1.6.0-images.tar --app /opt/orders-suite
   sudo sh wizmoni-onprem.sh upgrade --bundle orders-suite-1.6.0-images.tar
   ```

4. `sudo sh wizmoni-onprem.sh report` bir rapor dosyası yazar. Onu **Sunucular** sekmesinden yükleyin; sürüm ve sağlık burada da bilinsin.

Boş bir sunucuda `upgrade` yerine `install`, paketteki sürüme geri dönmek için `rollback` yazın. Kontroller bağlı bir kurulumdakiyle aynıdır: değiştirilmiş bir dosya, başka bir imaj ya da başka bir müşterinin paketi reddedilir.

### Sunucu aracının komutları

| Komut | Ne yapar |
|---|---|
| `status` | Kurulu sürümü, lisansı, sıradaki sürümü ve planlanan pencereyi gösterir |
| `check` | Zamanlayıcıyı beklemeden yenilenen lisansı alır ve bilgi gönderir |
| `upgrade`, `install` | Sıradaki sürümü, boş bir sunucuda ilk sürümü kurar |
| `rollback` | Önceki sürüme döner ya da yükseltme tamamlanmadıysa onu yeniden başlatır |
| `licence install <dosya>`, `licence show` | Lisansı dosyadan kurar ya da güncel lisansı gösterir |
| `report` | Bağlı olmayan bir sunucu için rapor dosyası yazar |
| `set-version <sürüm>` | Ne siz ne sunucu biliyorsa, hangi sürümün çalıştığını söyler |
| `timer on`, `timer off` | Beş dakikada bir yapılan kontrolü açar ya da kapatır |
| `allow-managed yes`, `allow-managed no` | Sizin başlattığınız yükseltmelere izin verir ya da izni geri alır |

Araç müşterinin dilinde konuşur. Komutlar uygulama klasöründe, `--app <klasör>` ile de her yerde çalışır; `--yes`, yükseltme öncesindeki soruyu yanıtlar.

Sunucu, bağlandığı andaki aracı kullanmaya devam eder. Güncellemek için yeni `wizmoni-onprem.sh` dosyasını bir sürümün dosyalarına koyun. Sunucu onu yalnızca imzalı bir sürümden ve yalnızca daha yeniyse alır.

## Kim ne yapabilir

Buna iki alan karar verir ([Roller](12-settings-security.md#roller)): her projede **On-prem**, konsolun tamamında **Ürünler**.

| Düzey | On-prem | Ürünler |
|---|---|---|
| Görüntüle | Lisansı, sürümleri, sunucuları ve geçmişi görür | Ürünleri, sürümleri ve açabildiği projelerdeki kurulumları görür |
| İşlem yap | Sunucu bağlar, yükseltme planlar, e-posta gönderir, paket indirir, rapor yükler | Sürüm ekler, yayına alır ve müşterilere duyurur |
| Yapılandır | Lisans oluşturur, yeniler ve geri çeker; kurulumu değiştirir ya da kaldırır | Ürün oluşturur; planları, anahtarları, imaj deposunu, yayın token'ını ve adresi ayarlar |

Sahipler ve yöneticiler her şeyle başlar, geliştiriciler iki alanda da işlem yapar, izleyiciler ikisini de görür, destek On-prem'i görür, editörler ikisini de görmez. Her değişiklik ve bir sunucunun bildirdiği her yükseltme denetim kaydına yazılır.

Bir lisans bitmek üzereyken, bir müşteriyi bekleyen yeni sürüm olduğunda, müşteri bir bakım penceresini yanıtladığında, yükseltme tamamlandığında ya da başarısız olduğunda ve bir sunucudan bilgi gelmediğinde gelen kutusuna bildirim düşer ([Bildirimler](10-notifications.md)). Asistan, kişinin erişimi içinde "bu müşteri hangi sürümü kullanıyor?" ya da "lisansı ne zaman bitiyor?" gibi soruları yanıtlar; lisans dosyasını ve anahtarları hiç görmez.

## Bir şey ters giderse

| Ne görüyorsunuz | Ne yapmalı |
|---|---|
| Bir sunucuda **Bilgi gelmiyor** | Sistem çalışıyor olabilir. Sunucuda `sudo sh wizmoni-onprem.sh check`, wizmoni'ye neden ulaşılamadığını söyler |
| *Bu sürümün imzası geçerli değil* | Dosya yolda değişmiş ya da sunucu anahtarı tanımıyor. Yeniden indirin; anahtar yeniyse [Anahtarlar](#anahtarlar) bölümüne bakın |
| *1.8.0 sürümü en az 1.6.0 üzerine kurulabilir* | Önce aradaki sürümü kurun; sürüm yazmadan çalıştırılan `upgrade` bunu kendisi yapar |
| *Sistem şu an sağlıklı değil; yükseltme başlatılmadı* | Önce çalışan sürümü düzeltin. `--force` bu kontrolü atlar |
| *1.6.0 yükseltmesi tamamlanmadı* | `upgrade` komutunu yeniden çalıştırın ya da önceki sürümü başlatmak için `rollback` kullanın |
| *1.5.0 sürümünün imajları artık bu sunucuda yok ve alınamadı* | Hiçbir şey değişmedi. O sürümün imajlı paketiyle `rollback --bundle` çalıştırın ([Daha sonra geri dönmek](#daha-sonra-geri-dönmek)) |
| *İmaj deposu girişi reddetti* | Ürünün imaj deposu ayarlarını ve okuyucu hesabın depoyu okuyabildiğini kontrol edin |
| *Bu pakette imaj yok* | Sunucu imaj deposuna erişemiyor. `pack` komutunun yazdığı, adı `-images.tar` ile biten paketi kullanın |
| İki sunucu aynı makine kimliğini gösteriyor | Aynı şablondan kopyalanmışlar. Kopyaya kendi `/etc/machine-id` değerini verin ve onu yeniden bağlayın |

## Örnek: iki sunuculu yeni bir müşteri

1. **Projeler** altında *Acme* projesini on-prem türüyle açın. **On-prem** sayfasında müşteriyi ve iletişim kişisi olarak Ada'yı girin, otomatik e-postaları açın ve on iki aylık bir lisans oluşturun.
2. `app-1` sunucusunu `app` görevi ve 0 sırasıyla, `worker-1` sunucusunu `worker` görevi ve 1 sırasıyla ekleyin. **Bağla** ekranında her biri için çıkan komutları Ada'ya gönderin.
3. Ada komutları çalıştırır, ardından önce `app-1`, sonra `worker-1` üzerinde `sudo sh wizmoni-onprem.sh install` der. İki sunucu da 1.5.0 sürümünde sağlıklı görünür.
4. İki ay sonra CI'ınız 1.6.0 sürümünü yayınlar. Önce pilotlara, bir hafta sonra herkese açarsınız. Ada'ya yenilikleri ve ne kadar süreceğini anlatan bir e-posta gider.
5. Ada `upgrade` komutunu önce `app-1`, sonra `worker-1` üzerinde çalıştırır. Yeni sürüm sağlıklı duruma gelmezse birkaç dakika içinde 1.5.0 geri gelir ve siz hangi adımın başarısız olduğunu görürsünüz.
6. Lisansın bitişine altmış gün kala ikinize de hatırlatma gider. **Yenile** dersiniz, sunucular yeni lisansı kendileri alır.

<!-- foot -->
← Önceki: [WhatsApp akışları](42-whatsapp-flows.md) · [Dokümantasyon](README.md)
<!-- /foot -->

<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/09-backups.md)
<!-- /nav -->

# Yedekler

Bir yedekleme politikası neyin, nereye, ne sıklıkla yedekleneceğini ve ne kadar saklanacağını söyler. Her kaynak türünün kendisine uyan bir stratejisi vardır; yeni bir politika kapalı başlar ve önce dry run ile kontrol edilir; her yedek vardığı yerde kontrol edilir, sunucudan çıkmadan önce şifrelenebilir ve wizmoni olmadan açılır.

## Stratejiler

wizmoni bir kaynağa yalnızca türüne ve çalıştığı yere uyan stratejileri sunar. Önce kaynağın tuttuğu veri gelir, sonra çalıştığı altyapının kopyalayabildikleri.

| Strateji | Kimin için | Ne yapar | Kopya nerede durur | Geri yükleme |
|---|---|---|---|---|
| NATS stream yedeği | NATS sunucuları ve NATS cluster'ları | Seçilen her stream için (hiçbiri seçilmezse hepsi için) `nats stream backup` çalıştırır, isteğe bağlı olarak consumer yapılandırmasıyla. Bir cluster bir kez yedeklenir; yanıt veren herhangi bir üye üzerinden, o düşerse sıradakine geçerek. | Hedeflerin | `nats stream restore <klasör>` |
| Redis RDB kopyası | Kendi yönettiğin Redis | Redis'ten replikasyon protokolüyle bir snapshot ister (`redis-cli --rdb` gibi) ve başlığını ve bitiş işaretini kontrol eder. Redis sunucusuna hiçbir şey yazılmaz. | Hedeflerin | Redis'i durdur, `dump.rdb`'yi `CONFIG GET dir` / `dbfilename`'in gösterdiği yere koy, AOF kapalıyken başlat |
| Memorystore dışa aktarımı | Memorystore for Redis | Google'dan instance'ı bir Cloud Storage bucket'ına dışa aktarmasını ister ve nesnenin geldiğini kontrol eder. | GCS hedefin, şifresiz (dosyayı Google yazar) | `gcloud redis instances import` |
| ClickHouse dışa aktarımı | ClickHouse | `schema.sql` (veritabanı ve tablolar, geri yüklenecek sırada) ve veri tutan her tablo için gzip'li bir Native dosyası yazar. Taşınabilir: her ClickHouse okur. | Hedeflerin | `clickhouse-client < schema.sql`, sonra tablo başına bir `INSERT … FORMAT Native` |
| ClickHouse yerel yedeği | ClickHouse | `BACKUP … TO Disk(…) ASYNC` çalıştırır ve `system.backups` üzerinden izler. Sunucu yapılandırmasında bir yedek diski (`backups.allowed_disk`) ister. | O diskte; wizmoni asla silmez | `RESTORE … FROM Disk(…)` |
| PostgreSQL dökümü | PostgreSQL | Seçilen her veritabanı için (hiçbiri seçilmezse ayarlardaki, ya da kullanıcının bağlanabildiği tümü) yazmaları durdurmadan tek bir tutarlı anlık görüntüden `pg_dump --format=custom` çalıştırır; isteğe bağlı olarak rolleri ve tablespace'leri `pg_dumpall --globals-only --no-role-passwords` ile alır. `pg_dump` en az sunucunun ana sürümünde olmalıdır ([PostgreSQL'i izlemek](25-postgres.md)). | Hedeflerin | `pg_restore --clean --if-exists --no-owner -d <veritabanı> <dosya>.dump`; roller için önce `psql -f globals.sql` |
| ZITADEL dışa aktarımı | Kendi sunucundaki ZITADEL ya da ZITADEL Cloud | ZITADEL'den kendi dışa aktarımını ister (`POST /admin/v1/export`): organizasyonlar, kullanıcılar, projeler, uygulamalar ve yetkiler, içe aktarmanın geri alacağı bir dosya olarak; yanında okunabilen instance ayarları, sırları olmadan. Parola özetleri ve tek kullanımlık kod sırları yalnızca tüm hedefler şifreliyorsa alınır. Kaynakta bir API token'ı ister ([ZITADEL'i izlemek](46-zitadel.md)). | Hedeflerin | `curl -X POST … --data @zitadel-export.json <adres>/admin/v1/import` |
| Web sunucusu yapılandırması | nginx, Caddy, Traefik, HAProxy, Envoy ve Apache | Docker'da yapılandırma klasörünün her dosyasını olduğu gibi; Kubernetes'te workload'un bağladığı ConfigMap'leri `kubectl apply`'a hazır; yalnızca yönetim adresi varsa Caddy, Traefik ya da Envoy'un yüklediğini alır. Tüm hedefler şifrelemiyorsa parolalar maskelenir, özel anahtarlar alınmaz. | Hedeflerin | `docker cp`, yapılandırma testi ve yeniden yükleme; `kubectl apply -f config`; Caddy için `POST /load` |
| Ürün grubunun tamamı | Bir ürün grubu ([Projeler ve kaynaklar](03-projects-resources.md)) | Her üyeyi ya da seçilenleri tek çalışmada yedekler: her biri kendi stratejisiyle, tek setin kendi klasörüne. Bir üye başarısız olursa çalışma başarısız olur; bu yüzden bir set her zaman eksiksizdir. | Hedeflerin | Her üyenin kendi komutları, kendi klasöründen başlayarak |
| Platform tanımı | Cloud Run, ECS, Lambda, Container Apps, App Service, Kubernetes ya da Docker'daki her şey | Servis, görev, fonksiyon, uygulama, workload ya da container tanımını, platformun kendisinin yazdığı alanlar olmadan kaydeder. Tüm hedefler şifrelemiyorsa ortam değişkenlerinin değerleri maskelenir. | Hedeflerin | Cloud Run için `curl -X PATCH …`, `aws ecs register-task-definition`, `aws lambda update-function-configuration`, `az rest`, `kubectl apply -f`, `docker compose up -d` |
| Compute Engine disk snapshot'ı | Compute Engine VM'indeki her şey | VM'in disklerinin snapshot'ını Compute API üzerinden alır. Çökme tutarlıdır (crash-consistent). | Compute Engine'de, seçtiğin depolama konumunda | Snapshot'tan bir disk oluştur ve bağla |
| Bulutun anlık görüntüsü | EC2 ve Azure makineleri ile üzerlerindeki sunucular, RDS, Aurora, Cloud SQL, Azure Database for PostgreSQL, ElastiCache | Diskleri ya da veritabanını bulut kendisi kopyalar, wizmoni kopya tamamlanana kadar bekler. Hiçbir veri wizmoni'den geçmez. | Aynı hesapta; depolamayı bulut faturalar | `aws rds restore-db-instance-from-db-snapshot`, `gcloud sql backups restore`, `az postgres flexible-server restore` ya da snapshot'tan yeni bir disk |

Her set, bu komutları kendi dosya adlarıyla yazılmış hâlde `RESTORE.txt` içinde taşır. Stream yedekleri wizmoni sunucusunda `nats` CLI'ını (container imajında var) ve kaynakta ya da cluster üyelerinden birinde bir istemci URL'ini ister. Kimlik bilgileri, NKey'ler, `.creds` dosyaları ve TLS dosyaları CLI'a ortam değişkenleri ve özel geçici dosyalarla gider, asla komut satırında değil.

## Ne korunuyor

Sayfanın başında veri tutan her kaynak ve durumu listelenir: **güncel**, **güncel değil** (iki aralıktır hiçbir şey başarılı olmadı), **ilk çalıştırma bekleniyor**, **politika kapalı**, **yalnızca ayarlar** (bir politika iş yükünün nasıl çalıştığını saklıyor ama verisini değil) ya da **yedek yok**; yanında son başarı ve uyan stratejiler. Satırdaki **Politika ekle** o kaynak için formu açar. Web uygulamaları gibi yalnızca ayarı olan kaynaklar istenince gösterilir.

Bir yedek kendi kaynağından fazlasını koruyabilir: bir ürün grubunun politikası üyelerini, bir PostgreSQL sunucusunun dökümü cluster'ındaki diğerlerini, ZITADEL'in PostgreSQL veritabanının dökümü de her şeyini orada tutan ZITADEL'i kapsar.

Yedeklenebilen her kaynağın kendi **Yedekler** sekmesi vardır: aynı sayfa, yalnızca o kaynak ve üyeleri için.

> Bir ZITADEL veritabanını geri yüklemek instance'ın ana anahtarını (`ZITADEL_MASTERKEY`) ister. wizmoni onu hiç görmez; diğer anahtarlarını sakladığın yerde sakla, yoksa geri yüklenen veritabanı okunamaz.

## Önce kontrol et, sonra aç

Yeni bir politika **kapalı** kaydedilir. **Kontrol et (deneme)** — kaydetmeden önce formda ve kaydedilmiş her politikada — hiçbir şey yazmadan kaynağı ve hedefi okur: kopyalayacağı stream'leri, tabloları ya da anahtarları ölçülen boyutlarıyla, hedefin onları alıp alamayacağını ve neyin beklendiğini (fork edilmesi gereken bir Redis snapshot'ı, yedek diski olmayan bir ClickHouse sunucusu, maskelenecek ortam değerleri) gösterir. Kontrol doğru göründüğünde politikayı aç. **Düzenle**, kaydedilmiş bir politikayı geçmişini kaybetmeden değiştirir. Bir politikanın kaydedilmesi, açılıp kapanması ve her başarılı çalışma denetim kaydına yazılır.

## İzlediği iyi uygulamalar

| Uygulama | Nasıl |
|---|---|
| Bir yedek asla yarım kalmaz | Bir set `.partial` adıyla yazılır ve her dosya vardıktan sonra yeniden adlandırılır; bir bucket'ta manifest en son yüklenir. Manifesti olmayan bir set yedek değildir. |
| Kendini tanımlar | Her set `manifest.json` (ne, ne zaman, boyutlar, saklananın ve şifresi çözülünce çıkacak olanın SHA-256'sı), `SHA256SUMS` ve tam komutlarla `RESTORE.txt` içerir. |
| Vardığı yerde kontrol edilir | Teslimden sonra her dosyanın boyutu hedefte karşılaştırılır, yerel klasörde ayrıca sağlama toplamı da. Kopyası doğrulanamayan bir çalışma başarısız olur ve eksik kopyalar silinir. **Şimdi doğrula** eski bir çalışmayı yeniden kontrol eder. |
| Çıkmadan önce şifrelenir | Hedef başına: OpenSSL'in kendi biçiminde PBKDF2-SHA256 (200.000 tur) ile AES-256-CBC; yani `openssl` ve parola onu açar, wizmoni gerekmez. |
| 3-2-1 | Bir politika hedefine teslim eder ve **ayrıca şuraya kopyalar**: ikinci bir ortam, farklı bir konum. |
| Geçmişi koruyan saklama | En yeni N tanesi, artı son günlerin, haftaların ve ayların her birinin en yenisi (dede-baba-oğul). Başarısız çalışmalar günlükleri için tutulur. |
| Sessizlik fark edilir | İki aralık ve on dakika boyunca hiçbir şey başarılı olmazsa bir *yedek gecikti* uyarısı gider; bir sonraki başarıya kadar bir kez. |

## Hedefler

- **Yerel klasör** — wizmoni sunucusunda bir yol; göreli yollar `WIZMONI_HOME` altındadır. Buraya verinin durduğu diski değil, başka bir diski ya da bir ağ paylaşımını bağla.
- **Google Cloud Storage** — bir bucket ve önek; nesne oluşturabilen, listeleyebilen ve silebilen bir proje kimlik bilgisiyle. Silinmeye karşı bucket'ta nesne sürümlemeyi ya da bir saklama kilidini aç.
- **Amazon S3** — bir bucket ve önek; bucket üzerinde `s3:PutObject`, `s3:ListBucket` ve `s3:DeleteObject` izinleri olan bir AWS bağlantısıyla. Bucket'ın bölgesini wizmoni kendisi bulur. 1 GiB'tan büyük dosyalar parça parça gönderilir; bir parça başarısız olursa gönderilenler geri silinir. Silinmeye karşı bucket'ta sürümlemeyi ya da Object Lock'u aç.
- **Azure Blob Storage** — bir depolama hesabı, kapsayıcı ve önek; kapsayıcıda ya da hesapta *Storage Blob Data Contributor* rolü olan bir Azure bağlantısıyla. Silinmeye karşı geçici silmeyi ya da bir değişmezlik ilkesini aç.
- **SFTP sunucusu** — SSH üzerinden SFTP konuşan herhangi bir sunucu: bir NAS, bir yedek sunucusu, bir depolama kutusu. Yalnızca anahtarla kimlik doğrulama, sunucunun host anahtarı sabitlenmiş olarak.

Her çalışma hedefin altına `<proje>/<kaynak>/<zaman>/` yazar. Snapshot'lar ve ClickHouse yerel yedekleri hedef istemez: onları bulut ya da sunucu tutar. Memorystore dışa aktarımı şifresiz bir Cloud Storage hedefi ister, çünkü dosyayı Google'ın kendisi yazar.

## Örnek: bir SFTP sunucusuna şifreli yedekler

Yedek sunucusunda, root olarak, yalnızca SFTP kullanabilen ve yalnızca kendi klasöründe dolaşabilen bir kullanıcı oluştur:

```bash
useradd --create-home --shell /usr/sbin/nologin wizbackup
mkdir -p /home/wizbackup/.ssh /srv/backups/wizmoni
chown wizbackup: /srv/backups/wizmoni
cat >> /etc/ssh/sshd_config <<'CONF'
Match User wizbackup
    ForceCommand internal-sftp
    AllowTcpForwarding no
    X11Forwarding no
CONF
systemctl reload sshd
```

Herhangi bir makinede yalnızca bu iş için bir anahtar üret ve açık yarısını sunucuya ver:

```bash
ssh-keygen -t ed25519 -N '' -C wizmoni-backup -f wizmoni_backup
cat wizmoni_backup.pub | ssh root@backup.example.com 'cat >> /home/wizbackup/.ssh/authorized_keys && chown -R wizbackup: /home/wizbackup/.ssh && chmod 700 /home/wizbackup/.ssh && chmod 600 /home/wizbackup/.ssh/authorized_keys'
```

wizmoni'de **Yedekler → Hedef ekle → SFTP sunucusu**:

1. Host `backup.example.com`, port `22`, kullanıcı `wizbackup`, klasör `/srv/backups/wizmoni`.
2. Özel anahtar: `wizmoni_backup` dosyasının (`.pub` olmayanın) içeriğini yapıştır. Şifreli saklanır ve bir daha gösterilmez; sonra dosyayı sil.
3. **Anahtarları sunucudan oku**, sonra parmak izlerini sunucunun kendisininkilerle karşılaştır; sunucuda çalıştır: `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`. Yalnızca eşleşiyorlarsa sakla: bundan sonra wizmoni yalnızca bu anahtarlardan birini gösteren sunucuyla konuşur.
4. **Yedekleri sunucudan çıkmadan önce şifrele** seçeneğini işaretle ve en az 16 karakterlik bir parola belirle. Onu bir parola yöneticisinde sakla: o olmadan yedekleri kimse okuyamaz, wizmoni de dahil.

Sonra **Politika ekle**: NATS kaynağı, *NATS stream yedeği*, bu hedef, her 1440 dakikada bir, en yeni 7 ile 7 günlük, 4 haftalık, 6 aylık sakla ve isteğe bağlı olarak bir bucket'a **ayrıca şuraya kopyala**. **Şimdi çalıştır** ve çalışmayı aç: her hedef konumunu ve doğrulanıp doğrulanmadığını gösterir.

Sunucuya düşenler:

```text
/srv/backups/wizmoni/payments/nats-prod/2026-12-02T01-00-00Z/
  manifest.json
  SHA256SUMS
  RESTORE.txt
  orders/backup.json.enc
  orders/stream.tar.s2.enc
```

## Geri yükleme

Gereken her şey klasörün içindedir; `RESTORE.txt` bunu klasörün kendi adlarıyla verir:

```bash
sha256sum -c SHA256SUMS                       # macOS'te: shasum -a 256 -c SHA256SUMS
export WIZMONI_BACKUP_KEY='<parola>'
find . -name '*.enc' -exec sh -c 'for f; do openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 -in "$f" -out "${f%.enc}" -pass env:WIZMONI_BACKUP_KEY && rm "$f"; done' _ {} +
NATS_URL=nats://nats.example.com:4222 nats stream restore ./orders
```

Hâlâ var olan bir stream önce silinmeli ya da yeniden adlandırılmalıdır; `nats stream restore` var olanın üzerine yazmaz. Diğer stratejiler de aynı sırayı izler — kontrol et, şifreyi çöz, sonra yukarıdaki tablodaki komut — ve `RESTORE.txt` bunu açıkça yazar. Bir ClickHouse dışa aktarımı tablo tablo geri yüklenir:

```bash
clickhouse-client --multiquery < schema.sql
gunzip -c events.logs.native.gz | clickhouse-client --query 'INSERT INTO events.logs FORMAT Native'
```

Arada bir test sunucusuna geri yükleme alıştırması yap: kimsenin geri yüklemediği bir yedek bir umuttur.

## Zamanlama, saklama ve uyarılar

Bir politika her N dakikada bir çalışır (varsayılan günde bir); zamanlayıcı her 30 saniyede bir kontrol eder. Başarılı bir çalışmadan sonra saklama kuralı, artık tutmadığı yedekleri teslim edildikleri her yerden siler. **Şimdi çalıştır** hemen bir çalışma başlatır; bir flow da bir politikayı çalıştırabilir. Başarı ve başarısızlık bildirilir: başarısızlık kritik, geciken bir politika uyarıdır. Insights iki bulgu ekler: etkin hiçbir politikanın verisini saklamadığı bir veri deposu için **Yedeği olmayan veri**, bir politikanın son çalışmalarının hepsi başarısızken **Yedekler üst üste başarısız**. Bulutun anlık görüntüleri de aynı kurala uyar; wizmoni yalnızca kendi aldıklarını siler. Compute Engine disk snapshot'larını ve ClickHouse yerel yedeklerini wizmoni budamaz; onları kendi araçları tutar ya da siler.

Çalışma listesi en yeni çalışmaları önce, 30'ar 30'ar gösterir; **Daha fazla göster** eskilerini getirir, üstündeki politika seçici listeyi tek bir politikaya daraltır.

<!-- foot -->
← Önceki: [Flow'lar ve otomatik ölçekleme](08-flows.md) · [Dokümantasyon](README.md) · Sonraki: [Bildirimler ve kanallar](10-notifications.md) →
<!-- /foot -->

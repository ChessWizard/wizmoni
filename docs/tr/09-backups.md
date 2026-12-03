<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/09-backups.md)
<!-- /nav -->

# Yedekler

Bir yedekleme politikası neyin, nereye, ne sıklıkla yedekleneceğini ve ne kadar saklanacağını söyler. Her yedek vardığı yerde kontrol edilir, sunucudan çıkmadan önce şifrelenebilir ve wizmoni olmadan açılır.

## Stratejiler

| Strateji | Ne yapar | Geri yükleme |
|---|---|---|
| NATS stream yedeği | Seçilen her stream için (hiçbiri seçilmezse hepsi için) `nats stream backup` çalıştırır, isteğe bağlı olarak consumer yapılandırmasıyla. Her stream, `backup.json` ve `stream.tar.s2` içeren bir klasör olur. | `nats stream restore <klasör>`; yedeğin `RESTORE.txt` dosyasına yazılır |
| Compute Engine disk snapshot'ı | JetStream verisini tutan VM'in disklerinin snapshot'ını Compute API üzerinden alır. Çökme tutarlıdır (crash-consistent). | Snapshot'tan bir disk oluştur ve bağla |

Stream yedekleri wizmoni sunucusunda `nats` CLI'ı (container imajında var) ve NATS kaynağının istemci URL'ini ister. Kimlik bilgileri, NKey'ler, `.creds` dosyaları ve TLS dosyaları CLI'a ortam değişkenleri ve özel geçici dosyalarla gider, asla komut satırında değil.

## İzlediği iyi uygulamalar

| Uygulama | Nasıl |
|---|---|
| Bir yedek asla yarım kalmaz | Bir set `.partial` adıyla yazılır ve her dosya vardıktan sonra yeniden adlandırılır; bir bucket'ta manifest en son yüklenir. Manifesti olmayan bir set yedek değildir. |
| Kendini tanımlar | Her set `manifest.json` (ne, ne zaman, boyutlar, saklananın ve şifresi çözülünce çıkacak olanın SHA-256'sı), `SHA256SUMS` ve tam komutlarla `RESTORE.txt` içerir. |
| Vardığı yerde kontrol edilir | Teslimden sonra her dosyanın boyutu hedefte karşılaştırılır, yerel klasörde ayrıca sağlama toplamı da. Kopyası doğrulanamayan bir çalışma başarısız olur ve eksik kopyalar silinir. **Şimdi doğrula** eski bir çalışmayı yeniden kontrol eder. |
| Çıkmadan önce şifrelenir | Hedef başına: OpenSSL'in kendi biçiminde PBKDF2-SHA256 (200.000 tur) ile AES-256-CBC; yani `openssl` ve parola onu açar, wizmoni gerekmez. |
| 3-2-1 | Bir politika hedefine teslim eder ve **ayrıca şuraya kopyalar**: ikinci bir ortam, farklı bir konum. |
| Geçmişi koruyan saklama | En yeni N tanesi, artı son günlerin, haftaların ve ayların her birinin en yenisi (dede-baba-oğul). Başarısız çalışmalar günlükleri için tutulur. |
| Sessizlik fark edilir | İki aralık ve on dakika boyunca hiçbir şey başarılı olmazsa kritik bir *yedek gecikti* bildirimi gider; bir sonraki başarıya kadar bir kez. |

## Hedefler

- **Yerel klasör** — wizmoni sunucusunda bir yol; göreli yollar `WIZMONI_HOME` altındadır. Buraya verinin durduğu diski değil, başka bir diski ya da bir ağ paylaşımını bağla.
- **Google Cloud Storage** — bir bucket ve önek; nesne oluşturabilen, listeleyebilen ve silebilen bir proje kimlik bilgisiyle. Silinmeye karşı bucket'ta nesne sürümlemeyi ya da bir saklama kilidini aç.
- **SFTP sunucusu** — SSH üzerinden SFTP konuşan herhangi bir sunucu: bir NAS, bir yedek sunucusu, bir depolama kutusu. Yalnızca anahtarla kimlik doğrulama, sunucunun host anahtarı sabitlenmiş olarak.

Her çalışma hedefin altına `<proje>/<kaynak>/<zaman>/` yazar. Disk snapshot'larının hedefe ihtiyacı yoktur; seçilen depolama konumunda Compute Engine'de kalırlar.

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
for f in $(find . -name '*.enc'); do openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 -in "$f" -out "${f%.enc}" -pass env:WIZMONI_BACKUP_KEY && rm "$f"; done
NATS_URL=nats://nats.example.com:4222 nats stream restore ./orders
```

Hâlâ var olan bir stream önce silinmeli ya da yeniden adlandırılmalıdır; `nats stream restore` var olanın üzerine yazmaz. Arada bir test sunucusuna geri yükleme alıştırması yap: kimsenin geri yüklemediği bir yedek bir umuttur.

## Zamanlama, saklama ve uyarılar

Bir politika her N dakikada bir çalışır (varsayılan günde bir); zamanlayıcı her 30 saniyede bir kontrol eder. Başarılı bir çalışmadan sonra saklama kuralı, artık tutmadığı yedekleri teslim edildikleri her yerden siler. **Şimdi çalıştır** hemen bir çalışma başlatır; bir flow da bir politikayı çalıştırabilir. Başarı ve başarısızlık bildirilir; başarısızlık ve geciken politika kritiktir.

<!-- foot -->
← Önceki: [Flow'lar ve otomatik ölçekleme](08-flows.md) · [Dokümantasyon](README.md) · Sonraki: [Bildirimler ve Slack](10-notifications.md) →
<!-- /foot -->

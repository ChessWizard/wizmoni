<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/25-postgres.md)
<!-- /nav -->

# PostgreSQL'i izlemek

Bir PostgreSQL kaynağı istatistik görünümleriyle okunur (`pg_stat_database`, `pg_stat_activity`, `pg_stat_replication`, `pg_replication_slots`, `pg_stat_wal`, `pg_stat_checkpointer` ya da `pg_stat_bgwriter`). Her toplama iki okumayı hızlara çevirir ve wizmoni'nin bunları okumak için çalıştırdığı transaction'ları dışarıda bırakır; böylece sayılar senin iş yükündür.

## Ayarlar

| Ayar | Anlamı |
|---|---|
| Sunucu adresi, port | Sunucunun adı ya da adresi ve portu (5432). Şema yazılmaz. |
| Kullanıcı, parola | `pg_monitor` rolüne sahip bir kullanıcı süper kullanıcı olmadan tüm oturumları ve istatistikleri görür: `CREATE ROLE wizmoni LOGIN PASSWORD '…'; GRANT pg_monitor TO wizmoni;` |
| Veritabanı | wizmoni'nin bağlandığı veritabanı. Sunucu geneli değerler (transaction'lar, bağlantılar, replikasyon, wraparound) tüm veritabanlarını, tablo değerleri yalnızca bunu kapsar. |
| SSL modu | `disable`, `prefer` (sunucu sunuyorsa TLS), `require` (TLS, sertifika denetlenmez) ya da `verify-full` (TLS ve TLS bölümündeki CA'ya göre doğrulanmış sertifika). |
| Çalıştığı yer | Bir makine ya da container (Compute Engine, EC2, Azure sanal makinesi, ECS, Container Apps, Docker, Kubernetes), yönetilen bir veritabanı (Cloud SQL, Amazon RDS ya da Aurora, Azure Database for PostgreSQL) ya da diğer. Logların, platform sorularının ve snapshot'ların nereden geleceğini belirler. |

**Bağlantıyı test et** sürümü, rolü (primary ya da standby), bağlantının TLS kullanıp kullanmadığını ve kullanıcının `pg_monitor` rolü olup olmadığını bildirir.

PostgreSQL 10 ve sonrası okunur. `pg_stat_statements` kuruluysa en pahalı sorgular da gelir; değilse ekran nasıl ekleneceğini söyler.

## Ekran

| Bölüm | Ne gösterir |
|---|---|
| Transaction'lar | Saniyedeki commit ve rollback'ler, geri alınan pay, saniyede okunan ve yazılan satırlar. |
| Önbellek isabet oranı | shared buffers'ta bulunan bloklar ile diskten okunan bloklar. Yoğun bir sunucuda %99'un altı çalışma kümesinin artık sığmadığını gösterir. |
| Bağlantılar | İstemci oturumları, `max_connections` eksi ayrılmış yerlere göre; aktif, boşta ve transaction içinde boşta olarak ayrılır. |
| Wraparound | Dondurulmamış en eski transaction ID'nin, PostgreSQL'in yazmaları durdurduğu 2³¹ sınırına göre yaşı. |
| En uzun sorgu, transaction içinde boşta, kilit bekleyen | Kilit tutan ve VACUUM'un satır temizlemesini engelleyen oturumlar. |
| Replikasyon | Primary'de her standby'ın durumu ve bayt/saniye cinsinden gecikmesi, tuttukları WAL ile her replikasyon slotu; standby'da WAL receiver ve uygulamanın ne kadar geride olduğu. |
| En büyük tablolar, veritabanları, sorgular | Beş dakikada bir okunur: boyutlar, ölü satır payı, son autovacuum, veritabanı başına XID yaşı ve toplam süresi en yüksek sorgular. |

Geçmiş grafikleri transaction'ları, satırları, önbellek isabetini, bağlantıları, süreleri, WAL ve geçici baytları ve replikasyon gecikmesini tutar.

## Bulutun çalıştırdığı PostgreSQL

Cloud SQL, Amazon RDS ve Aurora ile Azure Database for PostgreSQL sunucuyu senin yerine çalıştırır. **Çalıştığı yer** altında servisi, o bulutun bağlantısıyla seç; sayfaya bir **Yönetilen servis** paneli gelir:

- durum, boyut ve sürüm, depolama ve kendiliğinden büyüyüp büyümediği, başka bölgedeki yedek sunucu, okuma replikaları;
- otomatik yedekler, ne kadar saklandıkları ve veritabanının ne kadar geriye dönebileceği;
- bakım penceresi ve bulutun planladıkları;
- genel adres, her adresin bağlanıp bağlanamadığı, TLS, şifreleme ve silinmeye karşı koruma.

İşlemci, bellek ve depolama bulutun kendi ölçümleridir. Panel yalnızca bulut bağlantısını ister: wizmoni veritabanının kendisine ulaşamadığında, örneğin adresi özel ya da parola yanlışken, sayfa bulutun söylediklerini yine gösterir ve gerisinin neden eksik olduğunu yazar.

Yönetilen servisin snapshot'ları ayrı bir [yedekleme stratejisidir](09-backups.md); loglar da servisten gelir ([Logs Explorer](23-logs.md)).

## Bulgular

| Kural | İzlediği | Varsayılan |
|---|---|---|
| `postgres.down` | Bağlantının ya da okuma sorgusunun başarısız olması | — |
| `postgres.restarted` | İki okuma arasında uptime'ın düşmesi | — |
| `postgres.connections.high` | Kullanılabilir bağlantılara göre oturumlar | uyarı %80, kritik %95, 3 toplama |
| `postgres.queries.long` | En uzun süren sorgu | 5 dk, 2 toplama |
| `postgres.transactions.idle` | Transaction içinde en uzun boşta bekleyen oturum | uyarı 5 dk, kritik 1 sa |
| `postgres.locks.waiting` | Kilit bekleyen oturumlar | 3 oturum, 3 toplama |
| `postgres.deadlocks` | Son toplamadan beri deadlock'lar | herhangi biri |
| `postgres.cache.low` | Bloklar diskten okunurken önbellek isabeti | uyarı %95 altı, kritik %90 altı, 6 toplama |
| `postgres.wraparound` | Sınıra göre transaction ID yaşı | uyarı %25, kritik %50 |
| `postgres.replication.lag` | Saniye ya da bayt cinsinden standby gecikmesi | uyarı 60 sn ya da 1 GB, kritik 10 dk |
| `postgres.replication.broken` | Akış almayan bir standby ya da WAL receiver | — |
| `postgres.slots.retaining` | WAL tutan pasif ya da kayıp slot | uyarı 5 GB, kritik 20 GB ya da kayıp |
| `postgres.rollbacks.high` | Geri alınan transaction payı | 1 tx/sn ve üzerinde %10 |
| `postgres.temp.high` | Saniyede yazılan geçici dosya | 20 MB/sn |
| `postgres.tables.bloat` | Büyük bir tablodaki ölü satırlar | %20 ve 100.000 satır |
| `postgres.managed.backups_off` | Otomatik yedeği olmayan yönetilen veritabanı | — |
| `postgres.managed.open_to_all` | Her adresi içeri alan yönetilen veritabanı | kritik |
| `postgres.managed.maintenance` | Bulutun veritabanı için planladığı çalışma | bildirim 7 gün, uyarı 1 gün |
| `postgres.host_disk.high` | Yönetilen veritabanının ya da makinesinin depolama alanı | uyarı %80, kritik %92, 3 toplama |
| `postgres.not_ready`, `postgres.restarts`, `postgres.host_memory.high` | Çalıştığı container'ın, pod'un ya da makinenin sorunu, yeniden başlamaları ve belleği | [Kurallar](06-findings-rules.md#kurallar) |

Her bulgu, konusunu gösteren Explorer sorusuna bağlanır; bildirimler diğer her kural gibi projenin kanallarını izler ([Bulgular ve kurallar](06-findings-rules.md), [Bildirimler](10-notifications.md)).

## Explorer

[Server Query Explorer](22-explorer.md) bir PostgreSQL kaynağına şunları sorar: **SQL sorgusu**, **Oturumlar**, **Kilit beklemeleri**, **Sorgular**, **Çalışan vacuum'lar**, **Veritabanları**, **Tablolar** (**Sütunlar** ve **İndeksler**'e götürür), **Wraparound**, **Replikasyon**, **Ayarlar** ve **Roller**. Her satır, her değeri kopyalanabilir biçimde eksiksiz açılır ve bir adım öteye götürür: bir oturum **Oturum**'a (transaction'ı, onu neyin engellediği, kimi engellediği ve tuttuğu ya da beklediği her kilit), bir kilit beklemesi kilidi tutan oturuma, bir sorgu **Sorgu**'ya (tüm `pg_stat_statements` değerleri), bir veritabanı tablolarına, bir indeks tablosunun sütunlarına, bir ayar da **Ayar**'a (birim, izin verilen aralık ya da değerler, varsayılan, bekleyen yeniden başlatma).

SQL konsolu tek bir okuma sorgusunu (`SELECT`, `WITH`, `VALUES`, `TABLE`, `SHOW`, `EXPLAIN`) `BEGIN TRANSACTION READ ONLY` içinde, 30 saniyelik `statement_timeout`, 5 saniyelik `lock_timeout` ve imleçle okunan bir satır sınırıyla çalıştırır, sonra geri alır. Yazan, satır kilitleyen, ayar değiştiren, sunucu dosyası okuyan, oturum sonlandıran ya da bekleten sorgular sunucuya ulaşmadan reddedilir. Her çalıştırma denetim kaydına yazılır. Her soruda farklı bir veritabanı belirtilebilir.

## Loglar

`logging_collector` açıkken [Logs Explorer](23-logs.md) sunucunun kendi log dosyalarını (`jsonlog` açıksa o, değilse `stderr`) `pg_current_logfile()`, `pg_ls_logdir()` ve `pg_read_file()` ile, en yeniden başlayarak, arama başına en çok 8 MB okur; `DETAIL`, `HINT` ve `STATEMENT` satırlarını mesajlarına ekler. Dosya okumak için süper kullanıcı ya da `GRANT pg_read_server_files TO wizmoni` ile `GRANT EXECUTE ON FUNCTION pg_read_file(text, bigint, bigint) TO wizmoni` gerekir. Toplayıcı kapalıyken loglar sunucunun çalıştığı yerden (Docker, Kubernetes, Cloud Logging, RDS'in log dosyaları ya da bir Log Analytics çalışma alanı) gelir.

## Yedekler

**PostgreSQL dökümü** stratejisi seçilen her veritabanı için `pg_dump --format=custom` çalıştırır: yazmaları durdurmadan, tek bir tutarlı anlık görüntüden okunan, veritabanı başına sıkıştırılmış bir dosya. Kullanıcının bağlanabildiği tüm veritabanlarını ve `pg_dumpall --globals-only --no-role-passwords` ile rolleri ve tablespace'leri de alabilir. Dosyalar diğer dosya stratejileri gibi paketlenir, hedef istiyorsa şifrelenir ve teslim edilir ([Yedekler](09-backups.md)); her dosya kendi `pg_restore` komutunu taşır.

`pg_dump` en az sunucunun ana sürümünde olmalıdır. İmaj PostgreSQL 17 istemcisini içerir; daha yeni sunucular için `PG_DUMP_BIN` ve `PG_DUMPALL_BIN` ile daha yeni bir istemci gösterin. Kuru çalıştırma iki sürümü, diskteki boyutları ve kullanıcının bağlanamadığı veritabanlarını gösterir.

<!-- foot -->
← Önceki: [Revizyonlar, trafik ve sertifikalar](24-revisions-certificates.md) · [Dokümantasyon](README.md) · Sonraki: [Olaylar](26-incidents.md) →
<!-- /foot -->

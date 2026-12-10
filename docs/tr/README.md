<!-- nav -->
[wizmoni](../../README.md) · [English](../en/README.md)
<!-- /nav -->

# <img src="../assets/icon.png" alt="" width="30" align="top"> Dokümantasyon

Tek kılavuz, bölüm başına bir dosya. Genel bakışla başla; her sayfa bir sonrakine bağlanır.

<!-- tour -->
![wizmoni'de kısa bir tur: genel bakış, harita, kaynaklar, bulgular, sistem analizi, kapasite, asistan ve koyu tema](../assets/wizmoni-tr.gif)
<!-- /tour -->

| Bölüm | Ne anlatıyor |
|---|---|
| 1. [Genel bakış](01-overview.md) | wizmoni, bir sistemin üzerinde çalıştığı kaynakları izlemek ve yönetmek için kendi sunucunda çalışan bir konsoldur: metriklerini toplar, gördüğünü açıklar, ölçümlere göre kurallar ve flow'larla aksiyon alır ve istediğin an Claude'a sistem hakkında soru sorup aldığın yanıtla harekete geçmeni sağlar. |
| 2. [Kurulum ve çalıştırma](02-install.md) | wizmoni'yi geliştirme için birkaç dakikada yerelde ya da bir sunucuda tek container olarak çalıştır. |
| 3. [Projeler ve kaynaklar](03-projects-resources.md) | Bir proje tek bir sistemle ilgili her şeyi gruplar; kaynak ise içinde wizmoni'nin izlediği tek bir şeydir. |
| 4. [NATS'ı izlemek](04-nats.md) | Bir NATS kaynağı dört izleme uç noktası üzerinden okunur ve oranlara, kuyruklara ve öngörülere dönüştürülür. |
| 5. [Worker'lar, API'ler, endpoint'ler ve ilişkiler](05-workers-relations.md) | Worker, NATS'tan tüketen ya da ona yayınlayan ve başka şeyleri çağıran bir servistir; API, isteklere yanıt veren ve NATS'a yazıp ondan okuyabilen bir servistir; endpoint ise bir şeyin bağımlı olduğu bir adrestir. İlişkiler bunları birbirine bağlar; ortak metrikler ve harita buradan gelir. |
| 6. [Bulgular ve kurallar](06-findings-rules.md) | Kurallar her toplamadan sonra çalışır. Buldukları, kanıtı ve düzeltmesiyle bir bulguya dönüşür. |
| 7. [Kapasite ve sistem analizi](07-capacity.md) | wizmoni projeyi tek bir çizge olarak okur: her kaynak taşıdığı yük ve taşıyabileceği en fazla yükle, her ilişki boyunca akan iş miktarıyla. **İçgörüler** altındaki iki sekme bu çizgeyle çalışır: **Sistem analizi** parçaların bugün birlikte nasıl davrandığını söyler, **Kapasite** onları daha fazla yük altında projekte eder. İkisi de sayı uydurmaz: her değer ölçülmüştür, her projeksiyon ölçülmüş bir değerin bir çarpanla çarpımıdır. |
| 8. [Flow'lar ve otomatik ölçekleme](08-flows.md) | Bir flow; bir tetikleyici, isteğe bağlı bir koşul ve bir aksiyondur. Yeni flow'lar **kapalı** ve **dry run** modunda başlar. |
| 9. [Yedekler](09-backups.md) | Bir yedekleme politikası neyin, nereye, ne sıklıkla yedekleneceğini ve ne kadar saklanacağını söyler. Her kaynak türünün kendisine uyan bir stratejisi vardır; yeni bir politika kapalı başlar ve önce dry run ile kontrol edilir; her yedek vardığı yerde kontrol edilir, sunucudan çıkmadan önce şifrelenebilir ve wizmoni olmadan açılır. |
| 10. [Bildirimler ve Slack](10-notifications.md) | wizmoni'nin söylediği her şey projenin gelen kutusuna düşer ve Slack kanallarına da gidebilir; ne yapılması gerektiği mesajın içine yazılır. |
| 11. [Claude asistanı](11-assistant.md) | Her projenin Claude ile kendi konuşmaları vardır; Claude bulguları analiz edebilir ve projenin tamamını kendiliğinden inceleyebilir. Her soru taze ölçümlerle gönderilir; yanıtlar sistemin şu anki haliyle ilgilidir. |
| 12. [Ayarlar, kişiler ve güvenlik](12-settings-security.md) | Kim neyi yapabilir, konsol çapındaki ayarlar neleri tutar ve gizli bilgiler, oturumlar ve eşleştirilmiş makineler nasıl korunur. |
| 13. [Kodun düzeni](13-architecture.md) | wizmoni, arka plan işleri aynı süreçte çalışan tek bir Next.js uygulamasıdır. Kod katmanlıdır; I/O olmadan test edilebilecek her şey öyle test edilir. |
| 14. [wizmoni üzerinde çalışmak](14-development.md) | Komutlar, kodun uyduğu kurallar ve bir kural, bir flow aksiyonu ya da yepyeni bir kaynak türü eklemek. |
| 15. [Sunucuda çalıştırmak](15-docker.md) | Yayınlanan imaj konsolu, arka plan işlerini, `nats` CLI'ını, Compose'lu Docker CLI'ını, SFTP yedek hedefleri için `sftp` ve `ssh-keyscan`'i, PostgreSQL yedekleri için PostgreSQL 17 istemcisini (`pg_dump`, `pg_dumpall`) ve kendi veritabanını göstermediğin sürece PostgreSQL 17'yi taşır. Tek etiket hem `linux/amd64` hem `linux/arm64` içerir; aynı komut bir Debian sunucusunda, bir Mac'te ve bir Windows makinesinde çalışır. |
| 16. [Veri nerede tutulur](16-data.md) | wizmoni kendi kayıtlarını PostgreSQL'de tutar; geri kalan her şeyi zaten bulunduğu yerden canlı okur. Kayıtlar iki parçadır: Prisma'nın yönettiği ilişkisel tablolar ve kendi şemasındaki (`wizmoni_metrics`) metrik geçmişi. |
| 17. [Sorun giderme](17-troubleshooting.md) | Bulgu nedeni gösterir: `ECONNREFUSED` (dinleyen yok: sunucuyu `-m <port>` ile başlat), `ENOTFOUND` (yanlış host), zaman aşımı (bir güvenlik duvarı düşürüyor). wizmoni sunucusundan `curl http://<host>:8222/varz` ile kontrol et. |
| 18. [Bulut ve şirket içi](18-environments.md) | wizmoni'ye bir adres vermek, ağ üzerinden ulaşabildiği her şey için yeterlidir; bulutla veri merkezi arasında değişen, o adrese nasıl ulaştığı ve kim olduğunu nasıl kanıtladığıdır. Bu sayfa her kaynak türünü iki ortamda da adım adım anlatır. |
| 19. [İmajları derlemek ve yayınlamak](19-images.md) | Tek komut imajı `linux/amd64` ve `linux/arm64` için derler ve sürümün gerektirdiği her etiketle Docker Hub'a gönderir; macOS, Linux ya da Windows fark etmez. Bir GitHub Actions iş akışı aynısını kendiliğinden yapar: her pull request'i denetler, `main`'den `edge` yayınlar, sürüm etiketlerinden sürüm yayınlar. |
| 20. [ClickHouse'u izlemek](20-clickhouse.md) | Bir ClickHouse kaynağı HTTP arayüzü üzerinden sistem tablolarından okunur. Her toplama iki okumayı hızlara çevirir ve wizmoni'nin kendi sorgularını dışarıda bırakır; böylece sayılar senin iş yükündür. |
| 21. [Cluster'lar](21-clusters.md) | Bir cluster, aynı türden kaynakları — üç NATS sunucusu, replikalarıyla bir Redis primary'si, ClickHouse replikaları — tek bir kaynakta toplar. İlişkiler cluster'a bağlanır; böylece replike bir stream bir kez sayılır, sunucuların kendi aralarındaki konuşma gerçek yükten ayrı tutulur ve bulgular ait oldukları yerde açılır. |
| 22. [Server Query Explorer](22-explorer.md) | Server Query Explorer bir kaynağa sorular sorar ve yanıtları tablo, JSON ya da mesaj olarak gösterir. Kaynağın içinden (**Sorgu Gezgini** sekmesi) girilir ve sunduğu şey kaynağın türüne ve çalıştığı yere bağlıdır: bir NATS sunucusu NATS sorularını, bir Cloud Run servisi Cloud Run sorularını, Docker'daki bir ClickHouse sunucusu hem ClickHouse hem Docker sorularını yanıtlar. |
| 23. [Logs Explorer](23-logs.md) | Logs Explorer bir kaynağın loglarını çalıştığı yerden okur ve en yeniden başlayarak gösterir; her platform için tek bir sorgu dili vardır. Kaynağın içinden (**Loglar** sekmesi), Insights'taki bir bulgudan (**O anın logları**) ve asistanın yazdığı bağlantılardan girilir. |
| 24. [Revizyonlar, trafik ve sertifikalar](24-revisions-certificates.md) | Bir servisin neyi yayına aldığı, trafiğinin nereye gittiği ve sertifikalarının ne zaman dolacağı, çalıştığı yerden okunur — ve bunlardaki değişiklikler aynı yerden, her biri yapılmadan önce kontrol edilerek yapılır. |
| 25. [PostgreSQL'i izlemek](25-postgres.md) | Bir PostgreSQL kaynağı istatistik görünümleriyle okunur (`pg_stat_database`, `pg_stat_activity`, `pg_stat_replication`, `pg_replication_slots`, `pg_stat_wal`, `pg_stat_checkpointer` ya da `pg_stat_bgwriter`). Her toplama iki okumayı hızlara çevirir ve wizmoni'nin bunları okumak için çalıştırdığı transaction'ları dışarıda bırakır; böylece sayılar senin iş yükündür. |

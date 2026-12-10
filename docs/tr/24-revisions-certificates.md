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
| Docker, Compute Engine | — | — |

Her değişiklik dışarıya dönük bir işlemdir; bu yüzden neyin değiştiğini söyleyen bir onaydan geçer ve önce **Denetle (dry run)** yapılır: Cloud Run yeni dağılımı uygulamadan doğrular, Kubernetes değişikliği sunucu tarafında dry run olarak çalıştırır. Bir dağılım tam sayı yüzdeler kullanmalı, toplamı 100 olmalı ve her revizyon bir kez geçmelidir. Yapılan bir değişiklik, yerini aldığı dağılımla birlikte denetim kaydına yazılır ve **wizmoni'den yapılan değişiklikler**i izleyen kanallara bildirilir.

### Cloud Run revizyonları ayrıntılı

- Bir revizyonda **Ayrıntı**, ayarlarını gösterir: imaj, komut, CPU ve bellek, instance sayıları, instance başına istek, zaman aşımı, portlar, servis hesabı, VPC, label'lar ve ortam değişkenlerinin adları. Revizyona doğrudan yazılmış bir değer sunucudan hiç çıkmaz; Secret Manager referansı secret adını ve sürümünü gösterir. **Şimdikiyle karşılaştır**, o revizyondan çalışan şablona neyin değiştiğini listeler; değişen bir değişken değeri olmadan "değişti" olarak görünür.
- **Yeni revizyon**, çalışan şablondan ya da herhangi bir eski revizyondan başlar (**Bu revizyondan deploy et** bunu doldurur) ve yalnızca doldurulan alanları değiştirir: imaj, CPU, bellek, instance başına istek, zaman aşımı, en az ve en çok instance, ortam değişkenleri (ekleme/değiştirme ya da kaldırma), ad eki ve etiket. **Yeniden başlat** aynı ayarları yeniden deploy eder. Trafik ya olduğu yerde kalır ve yeni revizyon %0 ile başlar (varsayılan) ya da yeni revizyon hazır olunca tamamen ona geçer. **Kontrol**, güncellemenin tamamını Cloud Run'a `validateOnly` ile gönderir; bu hiçbir şeyi değiştirmez ve değişiklikleri ve sonraki dağılımı listeler. **Deploy** ancak bundan sonra açılır ve uygulamadan önce bir kez daha kontrol eder. Her güncelleme servisin `etag`'ini taşır; arada başka yerden yapılmış bir deploy varsa güncelleme üzerine yazmak yerine hata verir.
- **Etiketler** bir revizyona trafik payı olmadan kendi URL'sini verir; başka bir revizyondaki etiket buraya taşınır. **Sil**, trafik almayan, etiketi olmayan ve en yeni olmayan bir revizyonu kaldırır; geri alınamaz.
- Deploy için servis üzerinde `roles/run.developer` ve servisin çalıştığı servis hesabı üzerinde `iam.serviceAccounts.actAs` gerekir; okumak için `roles/run.viewer` yeterlidir. CI ile deploy edilen bir servis CI ile deploy edilmeye devam eder: bir sonraki CI çalışması burada değiştirileni ezer.
- Her deploy, etiket ve silme denetim kaydına (değişen alanlarla, değişken değerleri olmadan) yazılır ve **Revizyon değişikliği** olarak bildirilir.

## Sertifikalar

wizmoni yaklaşık saatte bir, bir kaynağın her TLS adresine — bir NATS istemci ya da izleme portu, `rediss://`, `https` bir ClickHouse ya da sağlık kontrolü adresi, bir endpoint — bir TLS el sıkışması açar, sunucunun sunduğu sertifikayı okur ve kapatır. El sıkışmasından sonra hiçbir şey gönderilmez. **Sertifikalar** sekmesi her sertifikanın konusunu, adlarını, düzenleyicisini, bitiş tarihini, kaynak için tanımlanan güvene göre doğrulanıp doğrulanmadığını, protokolü ve şifreleme takımını gösterir.

Kubernetes'te ayrıca namespace'in cert-manager sertifikalarını listeler: neyi kapsadıklarını, hazır olup olmadıklarını, ne zaman dolacaklarını ve cert-manager'ın onları ne zaman yenileyeceğini. **Şimdi yenile**, `cmctl renew`'un yaptığını yapar — sertifika bir `Issuing` koşulu alır ve cert-manager yenisini çıkarır — bir dry run'dan sonra, bir onay, bir denetim kaydı ve bir değişiklik bildirimiyle.

Bulgular bunların hepsini izler: 21 gün içinde dolacak bir sertifika (7 gün içindeyse kritik), doğrulanmayan bir sertifika, başarısız bir el sıkışması ve zayıf bir protokol ya da anahtar. Başka yerlerde yenileme sertifikayı kim çıkarıyorsa ondadır; wizmoni ne zaman gerektiğini gösterir.

<!-- foot -->
← Önceki: [Logs Explorer](23-logs.md) · [Dokümantasyon](README.md) · Sonraki: [PostgreSQL'i izlemek](25-postgres.md) →
<!-- /foot -->

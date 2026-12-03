<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/01-overview.md)
<!-- /nav -->

# Genel bakış

wizmoni, bir sistemin üzerinde çalıştığı kaynakları izlemek ve yönetmek için kendi sunucunda çalışan bir konsoldur: metriklerini toplar, gördüğünü açıklar, ölçümlere göre kurallar ve flow'larla aksiyon alır ve istediğin an Claude'a sistem hakkında soru sorup aldığın yanıtla harekete geçmeni sağlar.

Tek bir teknolojiye göre değil, kaynaklara göre kurulmuştur. Her kaynağın bir türü, her türün bir rolü vardır: mesaj taşıyan bir **hub** (NATS sunucusu), bir **servis** (Cloud Run, Kubernetes ya da Docker üzerinde bir worker ya da API), bir **depo** (kendi kurduğun ya da Memorystore Redis) ya da bir **endpoint** (herhangi bir HTTP ya da TCP adresi). Harita, ilişkiler, kurallar, kapasite modeli ve Claude'un bağlamı rolden türer; bu yüzden her türde aynı çalışır ve yeni bir teknolojiyi desteklemek yeni bir ürün değil, yeni bir tür eklemek demektir (bkz. [wizmoni üzerinde çalışmak](14-development.md)). Kaynaklar bulut projelerinde, veri merkezlerinde ya da ikisinde birden durur ve sağlayıcılar üzerinden erişilir: bugün Google Cloud, Docker ve Kubernetes.

Aynı ekrandan dört soruyu yanıtlar:

- **Şu an ne oluyor?** Her kaynağın canlı metrikleri (throughput, gecikme, hata oranı, backlog'lar, bellek, bağlantılar, instance'lar) ve geçmişi; kaynakların birbirini nasıl beslediğini ve çağırdığını gösteren hareketli bir harita.
- **Neye dikkat etmeli, neden?** Kurallar her toplamadan sonra çalışır ve kanıtı ve somut düzeltme adımlarıyla bulgular üretir; sistem analizi darboğazları, tek hata noktalarını ve daha fazla yük altında ilk neyin bozulacağını bulur.
- **Sırada ne yapılmalı?** Flow'lar ölçümlere göre harekete geçer: bir servisi ölçekler ya da boyutlandırır, bildirir, webhook çağırır ya da yedek alır; bir zamanlamayla, bir bulguyla ya da dışarıdan tetiklenir, dry run ve bekleme süresiyle. Aynı aksiyonlar her kaynakta, neyin değişeceğini söyleyen bir onayın arkasında, bir tık uzaktadır.
- **Claude ne diyor?** Claude'a istediğin an, bir proje konuşmasından ya da herhangi bir bulgu, kaynak ya da analizden sor; her soru en güncel ölçümleri taşır. Yanıtları öncelik sırasına konmuş aksiyonlar olarak gelir ve wizmoni'nin yapabileceği aksiyonlar işaretlenir; böylece yanıttan aynı ekranda aksiyona geçersin. Claude yeni bulguları kendiliğinden analiz edebilir ve projeyi düzenli olarak gözden geçirebilir.

## Parçalar

| Parça | Nedir |
|---|---|
| Proje | Yönettiğin tek bir sistem; örneğin *Ödemeler*. Aşağıdaki her şey bir projeye aittir. |
| Kaynak | wizmoni'nin izlediği ve üzerinde aksiyon alabildiği şey: bir NATS sunucusu, bir worker, bir API, bir Redis ya da bir endpoint. Her biri kendi aralığında toplanır. |
| İlişki | Kaynakların birbirine nasıl bağlı olduğu: bir servisin neyden tükettiği ya da neye yayın yaptığı, hangi depoyu kullandığı, hangi endpoint'i çağırdığı. İlişkiler ortak metrikleri (kullanım, gereken instance, boşalma süresi) ve bir arızanın etkisini verir. |
| Bulgu | Bir kuralın bulduğu şey: önem derecesi, kanıt, nasıl düzeltileceği. Kendiliğinden açılır, ağırlaşır ve çözülür. |
| Flow | Tetikleyici → isteğe bağlı koşul → aksiyon; dry run ve bekleme süresiyle. Otomatik ölçekleme bir flow'dur. |
| Yedek | Bir NATS sunucusunun stream'lerini yedekleyen ya da disklerinin snapshot'ını alan, bir hedefe yazan politika. |
| Bildirim | wizmoni'nin sana söylediği her şeyin gelen kutusu; istersen Slack kanallarına da kopyalanır. |
| Asistan | Proje başına Claude: konuşmalar, bulgu ve kaynak analizleri, gözden geçirmeler ve kayıtlı çözümler; hepsi canlı ölçümlere dayanır. |

## Veri nasıl akar

1. Bir toplayıcı kaynağı türünün tanımladığı biçimde okur: NATS izleme uç noktalarını; bir worker'ın platformunu (Cloud Run, Kubernetes, Docker) ve NATS'ın onun consumer'ları hakkında bildirdiklerini; bir API'nin platformunu, Cloud Monitoring'den istek sayılarını ve gecikmesini ve sağlık kontrolünü; Redis'i `INFO` ya da Memorystore API'leri üzerinden; ya da bir endpoint'in adresini.
2. Sayaçlar oranlara ve yüzdeliklere dönüşür; consumer'lar geliş, işleme, backlog büyümesi, doluluk ve boşalma tahmini kazanır.
3. Sonuç bir metrik kaydına (toplama başına bir satır) düzleştirilir ve canlı ekranlar için bellekte tutulur.
4. Kurallar sonucu ve son kayıtları değerlendirir; bulgular açılır, güncellenir ya da çözülür.
5. Bulgular bildirimleri ve flow'ları besler; flow'lar ölçekleyebilir, bildirebilir, webhook çağırabilir ya da yedek alabilir.

## wizmoni'nin yapmadıkları

- Rastgele metrikler için bir zaman serisi veritabanı değildir: her kaynak türünün tanımladığını toplar ve o geçmişi katmanlar halinde tutar: her toplama, dakikalık özetler ve saatlik özetler; bir sınır koymadıkça hepsi süresiz saklanır. Bkz. [Veri nerede tutulur](16-data.md).
- Mesaj gövdelerini ya da stream içeriklerini asla veritabanına kopyalamaz. Mesajlara göz atmak onları yalnızca ekranda gösterir.
- Senin yapılandırmadığın hiçbir yere bir şey göndermez: telemetri yok, analitik yok.

## Ekranlar

Genel bakış · Kaynaklar (her biri teknolojisinin logosuyla NATS, Redis, worker, API ve endpoint ayrıntısı) · Topoloji · İçgörüler (bulgular, sistem analizi, kapasite senaryoları, Claude analizleri ve kayıtlı çözümler, kurallar) · Flow'lar · Yedekler · Bildirimler · Asistan · Proje ayarları (genel, sağlayıcılar ve bağlantılar) · Konsol ayarları (genel ve marka, kişiler ve davetler, asistan, makineler, veri, hesabım).

[Kurulum ve çalıştırma](02-install.md) ile devam et.

<!-- foot -->
[Dokümantasyon](README.md) · Sonraki: [Kurulum ve çalıştırma](02-install.md) →
<!-- /foot -->

<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/40-semantic-search.md)
<!-- /nav -->

# Anlamsal arama

Yardım merkezlerinde ve botların dış kaynaklarında arama yalnızca kelimelere göre değil, anlama göre de yapılır. "Artık giriş yapamıyorum" gibi bir soru, tek bir kelimesi ortak olmasa da "Şifrenizi sıfırlayın" başlıklı sayfayı bulur; Türkçe bir soru İngilizce bir sayfayı da bulabilir. Kelimeler yine önemlidir: bir hata kodu, bir ürün adı ya da birebir bir ifade, onu içeren sayfayı en üste taşır.

## Nasıl çalışır

Her sayfa ve her kaynak dokümanı, başlıklar ve paragraflar boyunca yaklaşık 1.400 karakterlik pasajlara bölünür; bir cümle iki pasajın arasında kaybolmasın diye pasajlar biraz örtüşür. Her pasaj bir **embedding**'e dönüştürülür: pasajın anlamını uzayda bir noktaya yerleştiren birkaç yüz sayılık bir liste. Benzer anlamdaki pasajlar birbirine yakın düşer. Soru da aynı şekilde bir embedding'e dönüştürülür ve ona en yakın pasajlar anlamsal eşleşmeleridir.

Her arama iki aramayı aynı anda yapar ve birleştirir:

- **kelimeyle**: sorunun kelimelerini içeren pasajlar; kısa kelimeler tam kelime, uzunlar kelime başı olarak eşleşir;
- **anlamla**: embedding'i soruya en yakın pasajlar.

İki liste sıraya göre birleştirilir (reciprocal rank fusion); ikisinde de bulunan pasaj en üste çıkar. Anlamsal bir eşleşmenin sayılması için yeterince yakın olması gerekir: zayıf eşleşmeler listeyi alakasız sayfalarla doldurmak yerine atılır.

Yalnızca değişen pasajlar yeniden embedding'e dönüştürülür. Bir sayfa yayımlandıktan, değiştikten ya da kaldırıldıktan sonra yardım merkezi beş dakika içinde, bir kaynak ise eşitlendiğinde yeniden indekslenir.

## Sağlayıcıyı seçmek

**Ayarlar → Asistan → Anlamsal arama** altında sahip ya da yönetici embedding'lerin nereden geleceğini seçer:

| Sağlayıcı | Nerede çalışır | Notlar |
| --- | --- | --- |
| **Yerel** (varsayılan) | wizmoni sunucusunda | `multilingual-e5-small`, yaklaşık 135 MB, 100 dil. Hiçbir şey sunucudan çıkmaz. **Modeli indir** ile bir kez indirilir. |
| **Voyage AI** | Voyage API'si | Voyage API anahtarı gerekir; pasajlar ve sorular Voyage'a gönderilir. |
| **OpenAI** | OpenAI embeddings API'si | OpenAI API anahtarı gerekir; pasajlar ve sorular OpenAI'a gönderilir. |
| **Kapalı** | — | Yalnızca kelimeyle arama. |

Sağlayıcıyı ya da modeli değiştirmek her şeyi arka planda yeniden indeksler; bu bitene kadar arama kelimeyle çalışmaya devam eder. **Benzerlik testi** iki cümlenin mevcut modelle ne kadar yakın olduğunu gösterir; **Arama testi** bir soruyu indekslenmiş sayfalarda çalıştırır ve hangilerinin kelimeyle, anlamla ya da ikisiyle eşleştiğini gösterir.

Yerel model yalnızca **Modeli indir**'e bastığında ya da `WIZMONI_EMBED_AUTO_DOWNLOAD=true` ise açılışta indirilir. `WIZMONI_MODELS_DIR` içinde tutulur (varsayılan olarak `WIZMONI_HOME` altındaki `models` klasörü); `WIZMONI_EMBED_MODEL_URL`, Hugging Face'e erişimi olmayan sunucular için indirmeyi bir aynaya yönlendirir.

## Vektörler nerede tutulur

Embedding'ler pasajlarının yanında PostgreSQL'de saklanır. Veritabanında `pgvector` eklentisi varsa en yakın pasajlar PostgreSQL içinde bulunur; resmi imaj bunu gömülü PostgreSQL'i için derleyip kurar. Yoksa wizmoni vektörleri kendisi karşılaştırır; bu binlerce pasaj için yeterlidir, yüz binler için PostgreSQL'inize `pgvector` kurun.

## Neler kullanır

- her yardım merkezinin genel araması ve arama sayfası;
- yardım merkezinden (`search_help`) ve dış kaynaklardan (`search_sources`) yanıt veren botlar;
- yardım merkezi araçları üzerinden asistan.

<!-- foot -->
← Önceki: [Yardım merkezi](39-help-center.md) · [Dokümantasyon](README.md) · Sonraki: [Ortamlar ve gizli değerler](41-environments-secrets.md) →
<!-- /foot -->

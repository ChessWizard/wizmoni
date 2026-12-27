<!-- nav -->
[wizmoni](../../README.md) · [Dokümantasyon](README.md) · [English](../en/31-security.md)
<!-- /nav -->

# Güvenlik

**Yönetim → Güvenlik**, bir projenin denetlendiği ve savunulduğu yerdir. wizmoni her kaynağı zayıf noktalar için tarar, loglarda saldırı arar, arkasındaki adresleri engeller ve önce ne yapman gerektiğini söyler. Projenin açık portları, anahtarları, sertifikaları ve erişim yetkileri de aynı sayfadadır.

<picture><source media="(prefers-color-scheme: dark)" srcset="../assets/security-tr-dark.gif"><img alt="Çalışan bir güvenlik taraması, önce neyin düzeltileceği, günlere göre saldırılar ve bir saldırının ayrıntısı" src="../assets/security-tr.gif"></picture>

Konsolun tamamı için **Ayarlar → Güvenlik**, Google Workspace ya da herhangi bir OpenID Connect sağlayıcısıyla tek oturum açma (SSO) ekler ve denetim kaydını Cloud Storage'a, BigQuery'ye, bir SIEM'e veya bir syslog sunucusuna kopyalar.

## Sekmeler

| Sekme | Neyi yanıtlar |
|---|---|
| Genel bakış | Proje ne kadar güvende, ne değişti, önce ne yapılmalı? |
| Taramalar | Neler, ne kadar derin ve ne sıklıkla kontrol ediliyor? Her tarama ne buldu? |
| Saldırılar | Kim saldırıyor, ne deniyor, işe yaradı mı, kim engelli? |
| Açık portlar | Hangi VM'ler SSH, Redis, NATS izleme ve benzeri portlara her yerden bağlantı kabul ediyor? |
| Anahtarlar ve sertifikalar | Hangi anahtarlar eskidi, hangi sertifika ve token'ların süresi yakında doluyor? |
| Sertifikalar | Sunucular hangi sertifikaları sunuyor, ne zaman bitiyorlar ve doğrulanıyorlar mı? |
| Erişim | Bu projeyi kimler açabilir ve içinde neler yapabilir? |
| Ayarlar | Saldırıların nerede aranacağı, nasıl engelleneceği, kime güvenileceği, kayıtların ne kadar saklanacağı |

Her kaynağın kendi **Güvenlik** sekmesi de vardır; kontrolleri, saldırıları ve taramaları orada görünür.

İlgi bekleyen her şey **İçgörüler** altında bir bulguya da dönüşür; böylece diğer bulgular gibi gelen kutusuna, nöbet rotasına ve olaylara ulaşır. Sonraki bir tarama geçince kendiliğinden kapanır. Riski kabul etmek bulguyu hemen kapatır.

## Taramalar

Tarama, her kaynak için bir kontrol listesinden geçer ve **geçti**, **geçemedi**, **okunamadı** ya da **uygun değil** der. Okunamayan bir kontrol hiçbir zaman geçti sayılmaz. Taramalar yalnızca okur; sunucularında hiçbir şey değişmez.

### Neler kontrol edilir

| Alan | Örnekler |
|---|---|
| Dışarıdan erişim | Açık yönetim portları, genel adresteki veri sunucuları, herkesin açabildiği yönetim ve ölçüm sayfaları, dışa açılmış konteyner portları |
| Giriş ve yetkiler | Şifresiz Redis, NATS ve ClickHouse, şifre sormayan PostgreSQL bağlantıları, süper kullanıcı olarak çalışan uygulamalar, ZITADEL politikaları, yöneticileri ve bitiş tarihi olmayan token'ları |
| Şifreleme | TLS kullanmayan veri sunucuları, HTTPS'siz siteler, eski TLS sürümleri, geçerli olmayan sertifikalar |
| Web sayfaları | Güvenlik başlıkları, çerezler, CORS; derin taramada ayrıca gizli dosyalar, hata ayıklama sayfaları, klasör listeleri, hata sayfaları, açık yönlendirmeler ve HTTP yöntemleri |
| Ayarlar | Makineyi yönetebilen ya da root olarak çalışan konteynerler, eksik bellek sınırları, düz ayarlarda duran şifreler, hız sınırı olmayan proxy'ler, girişleri kaydetmeyen veritabanları |
| Sürümler | Güvenlik düzeltmesi almayan sürümler, eksik güncellemeler, sürümü sabit olmayan imajlar |
| Yedekler | Güncel yedeği olmayan veriler, şifresiz yedekler |
| Anahtar ve sırlar | Süresi dolan ya da eskiyenler ([aşağıda](#anahtarlar-sertifikalar-ve-tokenlar)) |
| Loglardaki saldırılar | [Saldırı izlemenin](#saldırılar) buldukları |

Toplam 60 kontrol vardır ve her biri yalnızca uygun olduğu türlerde çalışır: bir Redis'e sorulanlar bir web uygulamasına sorulanlardan farklıdır. Kontrol [OWASP Top 10](https://owasp.org/Top10/2025/) risklerinden birine giriyorsa sonuç hangisi olduğunu söyler; genel bakış da bunlara göre sayar.

### Ne kadar derin

| Derinlik | Ne yapar |
|---|---|
| **Hızlı** | wizmoni'nin zaten bildiklerini, sürümleri ve giriş ayarlarını kullanır. Neredeyse hiç istek göndermez |
| **Standart** | Sunucuların ve konteynerlerin ayarlarını, sitelerin başlıklarını ve erişim loglarını da okur |
| **Derin** | Kendi sitelerinde gizli dosyaları, hata ayıklama sayfalarını ve yönlendirmeleri de bir saldırgan gibi dener. Yalnızca okur ama istekler loglarında görünür |

### Tarama planları

Her proje, her gün 03:20'de çalışan standart bir taramayla başlar. Onu değiştirebilir, duraklatabilir ya da **Taramalar → Yeni plan** ile kendi planını ekleyebilirsin:

- **Ne taransın**: projenin tamamı, bazı türler ya da seçtiğin kaynaklar. Projenin tamamını tarayan plan sonradan eklediğin kaynakları da kapsar.
- **Ne kadar derin**, hangi **alanlar** ve dışarıda bırakılacak tek tek kontroller.
- **Ne sıklıkla**: hazır bir seçenek ya da kendi cron ifaden, saat dilimiyle.
- **Bildirimler**: kanallar, hangi önemden itibaren ve yalnızca yeni bir şey bulunduğunda mı yazılacağı.

**Şimdi tara** bir planı ya da tek seferlik bir taramayı hemen başlatır. Sonuçlar tarama sürerken görünür; **Taramayı durdur** onu bitirir.

### Sonuçları okumak

Bir taramanın sayfası neye bakıldığını, neyin geçemediğini, bir önceki taramadan bu yana neyin yeni olduğunu ve neyin giderildiğini gösterir. Sonuçlar alana ya da kaynağa göre dizilebilir ve dosya olarak indirilebilir. Geçemeyen her kontrol ne bulunduğunu, neden önemli olduğunu ve nasıl giderileceğini söyler.

Genel bakıştaki **Yapılacaklar**, açık sorunların tümünü sıraya koyar: şimdi, bu hafta, sonra. Bazı şeyler bilerek öyledir; onların [riskini bir notla kabul et](#riski-kabul-etmek), bulgu üretmeyi bıraksınlar.

## Saldırılar

wizmoni yeni log satırlarını beş dakikada bir okur ve saldırı izi arar. Satırların kendisini değil; sayıları, adresleri ve yolları saklar.

| Log | Ne gösterir |
|---|---|
| Web sunucularının, web uygulamalarının ve API'lerin erişim logları | Denenen açıklar, tarayıcılar, gizli sayfa aramaları, şifre tahmini, botlar, istek yağmurları |
| PostgreSQL, ClickHouse ve NATS logları ile Redis'in ACL logu | Reddedilen girişler |
| ZITADEL event'leri | Başarısız girişler, kilitlenen hesaplar, yeni yönetici yetkileri |

**İzlenen** bölümü her kaynağı en son okunan satır sayısıyla listeler. Logu okunamayan bir kaynak kördür; liste nedenini de söyler.

### Saldırı türleri

| Grup | Türler |
|---|---|
| Sızma denemeleri | SQL enjeksiyonu, betik enjeksiyonu (XSS), komut çalıştırma, site dışındaki dosyalar, iç adreslere istekler, bozuk istekler |
| Zayıf nokta arama | Gizli dosyalar, yönetim sayfaları, zafiyet tarayıcıları, gizli adresler |
| Şifre saldırıları | Çok sayıda şifre deneyen tek adres, birkaç şifre deneyen çok adres, veri sunucusunun reddettiği girişler |
| İstek selleri | Az sayıda adresten gelen aşırı istek |
| Botlar | Trafikte programların büyük payı |
| Giriş sunucusu | ZITADEL'de çok sayıda başarısız giriş, değişen yönetici yetkileri |

Her saldırının ne kadar ilerlediği de yazar:

| Aşama | Anlamı |
|---|---|
| **Deneme** | Sunucu reddetti ya da adresi tanımadı |
| **Yanıtlandı** | Sunucu bazı istekleri başarıyla yanıtladı. Bu bir sızmayı kanıtlamaz ama ne döndüğüne bak |
| **Olası ihlal** | Gizli bir dosya verildi ya da çok sayıda hatadan sonra bir giriş başarılı oldu |

Bir saldırının sayfası adresleri ağlarıyla birlikte, istenen yolları, sunucunun ne yanıt verdiğini, ilgili saldırıları ve aynı kaynağın açık zayıf noktalarını, ne yapılacağını ve nginx, Caddy, Traefik, HAProxy, Envoy, Apache, ufw ya da iptables için yapıştırılacak satırları gösterir.

### Ne zaman saldırı sayılır

| Sınır | Varsayılan |
|---|---|
| Tek adresten başarısız giriş, 10 dakikada | 20 |
| Çok adresten toplam başarısız giriş, 10 dakikada | 60 |
| Tek adresten dakikadaki istek | 600 |
| Tek adresin istediği olmayan sayfa, 10 dakikada | 25 |
| Trafikteki bot payı; bilinen iyi tarayıcılar sayılmaz | %50 |

Bunları **Ayarlar** altında değiştirebilir, istemediğin türleri kapatabilir ya da bazı kaynakları dışarıda bırakabilirsin. Ofisini, VPN'ini, izleme araçlarını ve iş ortaklarını **güvenilen adresler** olarak yaz: hiçbir zaman bildirilmez ve engellenmezler.

## Adres engelleme

Bir saldırının kaynaklarını kendi sayfasından engelle ya da **Saldırılar → Engellenen** altında adres yaz. Bunun nasıl yapılacağını **Ayarlar** belirler:

| Yöntem | Ne olur |
|---|---|
| **Elle** (varsayılan) | wizmoni listeyi tutar ve yapıştırılacak satırları gösterir. Kendisi hiçbir şeyi değiştirmez |
| **Google Cloud güvenlik duvarı** | wizmoni, VPC ağında tek bir engelleme kuralı tutar. VM'leri ve Kubernetes node'larını korur, Cloud Run'ı korumaz |
| **Cloud Armor** | wizmoni, yük dengeleyicinin önündeki güvenlik ilkesine engelleme kuralları ekler |

- Engel 24 saat sonra ya da seçtiğin süre dolunca kendiliğinden kalkar.
- Özel, iç ve güvenilen adresler ile fazla geniş aralıklar hiçbir zaman engellenmez.
- Flow'lar ve asistan birlikte saatte en çok 20 adres engelleyebilir; böylece bir hata herkesi dışarıda bırakamaz.
- wizmoni yalnızca kendi oluşturduğu kuralları değiştirir. Google Cloud kimlik bilgisi `compute.firewalls.create`, `get`, `update`, `delete` ve `compute.networks.updatePolicy` yetkilerini, Cloud Armor için `compute.securityPolicies.get` ve `update` yetkilerini ister.

## Otomatik yanıtlar

**Saldırılar → Otomasyon**, güvenliğe tepki veren [flow'ları](08-flows.md) listeler ve başlamak için dört örnek sunar:

| Örnek | Ne yapar |
|---|---|
| Saldırganları engelle | Bir saldırının arkasındaki adresleri bir süreliğine engeller |
| Olası ihlal uyarısı | Belirtiler sızmaya işaret eder etmez kritik bir mesaj gönderir |
| Saldırıdan sonra yeniden tara | Bir sunucu saldırıya yanıt verdiyse onu hemen tarar |
| Başka bir sisteme haber ver | Kritik sorun bulan taramanın sonucunu kendi adresine gönderir |

Bir flow **saldırı görüldüğünde** (tür, önem, aşama, kaynak) ya da **bir tarama yeni bir şey bulduğunda** başlayabilir. Engelleyebilir, tarama başlatabilir ya da bir flow'un yaptığı başka her şeyi yapabilir: webhook çağırmak, pipeline çalıştırmak, servisi yeniden başlatmak gibi. Yeni flow'lar sen canlıya alana kadar kapalı ve deneme modundadır.

## Bildirimler

| Bildirim | Ne zaman |
|---|---|
| Sızma belirtisi | Bir saldırı **olası ihlal** aşamasına geldiğinde |
| Saldırı | **Ayarlar** altında seçilen önemden itibaren bir saldırı başladığında ya da kötüleştiğinde |
| Tarama bitti | Tarama planının bildirim ayarlarına göre |
| Güvenlik bulgusu | Bir güvenlik kontrolünün bulgusu açıldığında |

Bunlar her bildirim gibi Slack'e, e-postaya, webhook'a ve diğer kanallara gider; hangisini alacağını her kanal kendi seçer ([Bildirimler](10-notifications.md)).

## Claude

**Claude'a sor** genel bakışta, taramada, saldırıda ve kaynağın Güvenlik sekmesinde bulunur. Claude sonuçları, saldırıları ve açık olan korumaları okur, burada neyin gerçekten tehlikeli olduğunu söyler ve bir aksiyon planı yazar. **Asistanda devam et** oradan sürdürür.

[Asistan](11-assistant.md) "hangi sunucular internete açık?" ya da "dün geceki saldırı işe yaradı mı?" gibi soruları yanıtlayabilir. Ayrıca tarama, engelleme, engel kaldırma, yok sayma ya da koruma flow'u hazırlayabilir. Her biri senin onayladığın bir karttır; onaydan önce hiçbir şey olmaz.

## Açık yönetim portları

wizmoni günde bir kez ve **Şimdi tara** ile, projedeki kaynakların ve bağlantıların işaret ettiği her Google Cloud projesinin güvenlik duvarı kurallarını ve VM'lerini listeler. Bir VM, aşağıdakilerin tümü doğruysa bir kural üzerinden açıkta sayılır:

- Kural, kaynak aralıkları `0.0.0.0/0` ya da `::/0` içeren, etkin bir gelen trafik (ingress) kuralıdır.
- Kural o VM'e uygulanır: ağ aynıdır ve VM, kuralın hedef etiketlerinden birini taşır ya da hedef servis hesaplarından biriyle çalışır. İkisi de belirtilmemiş bir kural ağdaki her VM'e uygulanır.
- VM'in harici bir IPv4 ya da IPv6 adresi vardır.
- Aynı ya da daha yüksek öncelikteki (eşit ya da daha küçük numaralı), her yerden gelen trafiği engelleyen hiçbir kural o VM için bu portları kapatmaz.

Aranan portlar şunlardır:

| Risk | Portlar |
|---|---|
| Kritik | 2375 Docker API, 2379–2380 etcd, 10250 kubelet, 6222 NATS cluster, 8222 NATS izleme, 6379–6380 Redis, 16379 Redis cluster bus, 26379 Redis Sentinel, 9000 ClickHouse native, 9009 ClickHouse interserver, 27017 MongoDB, 9200 Elasticsearch, 11211 Memcached |
| Yüksek | 22 SSH, 3389 RDP, 2376 TLS üzerinden Docker, 6443 Kubernetes API, 4222 NATS istemcileri, 7422 NATS leaf node'ları, 8123 ClickHouse HTTP, 9440 TLS üzerinden ClickHouse native, 5432 PostgreSQL, 6432 PgBouncer, 3306 MySQL, 9090 Prometheus, 9100 node exporter |

İki durum daha denetlenir:

- **Kaynaklarının bildirdiği portlar.** O VM'deki bir kaynağın ayarlarında adı geçen portlardır; örneğin NATS izleme adresi `http://10.0.0.5:8222`. İzleme, metrik, yönetim, cluster ve route adresleri kritik sayılır; bildirilen diğer portlar yüksek sayılır.
- **Her TCP portuna izin veren kurallar.** Bunlar her zaman kritik sayılır.

Kritik bir port kritik bir bulgu, yüksek riskli bir port ise bir uyarı açar. Her satır şunları gösterir:

- VM ve harici adresleri
- ağı, önceliği ve kaynaklarıyla birlikte kural
- açık portlar
- o VM'de çalışan kaynaklar
- Google Cloud konsolunda kurala ve VM'e giden bağlantılar

**Nasıl kapatılır** her zamanki çözümleri listeler:

1. Kuralın kaynak aralıklarını `0.0.0.0/0` yerine ofis, VPN ya da bastion adreslerinle sınırla.
2. SSH ve RDP için açık port yerine Identity-Aware Proxy (`35.235.240.0/20`) ya da OS Login kullan.
3. Redis, NATS izleme, ClickHouse ve etcd gibi iç servisleri özel adreslere bağla; VM'in harici IP'ye ihtiyacı yoksa onu kaldır.

Bu kontrol yalnızca okur. wizmoni'nin değiştirdiği tek güvenlik duvarı kuralı kendi engelleme kuralıdır; onu da yalnızca [adres engellemenin](#adres-engelleme) bu yolunu seçtiysen değiştirir. Bir Google Cloud projesi okunamazsa (çoğunlukla eksik bir rol yüzünden), Genel bakış o projenin hatasını gösterir ve daha önce bulunan açık portları listede tutar. Kaybedilen bir izin, açıkta kalan bir portu hiçbir zaman çözülmüş gibi göstermez.

Bu kontrol, okuduğu her Google Cloud projesinde `roles/compute.viewer` rolüne ihtiyaç duyar. Bu rol `compute.firewalls.list` ve `compute.instances.list` izinlerini içerir. Google Cloud dışındaki sunucularda okunacak bir güvenlik duvarı yoktur. Orada [taramalar](#taramalar) konuya öbür taraftan bakar: her adrese açılmış container portları, genel adreslerdeki veri sunucuları ve herkesin açabildiği yönetim ya da ölçüm sayfaları.

### Riski kabul etmek

Bazı açık portlar bilerek bırakılmıştır; örneğin bir bastion sunucusu ya da TLS ve kimlik doğrulamanın arkasındaki bir NATS leaf node'u. **Riski kabul et** iki şey ister:

- 3 ile 500 karakter arasında bir not
- kabulün süresi: 7, 30, 90, 180 ya da 365 gün, veya bitiş tarihi yok

Öge listede kalır ve kimin, ne zaman, hangi tarihe kadar kabul ettiğini gösterir. Bulgusu hemen kapanır ve kabul bitene kadar yenisi açılmaz. O tarihten sonra öge, bir sonraki saatlik değerlendirmede yeniden sayılır. **Yeniden aç** kabulü hemen kaldırır. Anahtarlar, sertifikalar ve token'lar da aynı şekilde kabul edilir.

## Anahtarlar, sertifikalar ve token'lar

| Tür | Nedir | Yaş neyden sayılır | Bitiş |
|---|---|---|---|
| Servis hesabı anahtarı | Bir Google Cloud servis hesabı bağlantısının JSON anahtarı | wizmoni okuyabiliyorsa anahtarın IAM'de oluşturulduğu an, yoksa anahtarın wizmoni'ye kaydedildiği an | Varsa anahtarın IAM'deki bitiş tarihi |
| Kişisel Google kimliği | Bir kişinin application default credentials bilgisini kullanan bağlantı | — | — (her zaman uyarıdır: yerine servis hesabı kullan) |
| İstemci ve CA sertifikaları | Kaynaklarla ve Docker ile Kubernetes bağlantılarıyla saklanan PEM sertifikaları (`cert` ve `ca` alanları) | — | İstemci sertifikası: sertifikanın ve onu yayımlayan ara sertifikaların en erken bitiş tarihi. CA paketi: kaynağın sunucusunun sunduğunu yayımlayan CA'nın bitiş tarihi, bu bilinmiyorsa paketteki son bitiş tarihi — paketteki eski, fazladan bir CA uyarı açmaz |
| Token'lar | wizmoni'nin token olarak sakladığı JWT'ler: NATS `.creds` dosyaları, izleme ve bearer token'ları, Kubernetes token'ları | Token'ın verildiği an (`iat`) | Token'ın saniye ya da milisaniye cinsinden `exp` değeri; `0` ya da `exp` olmaması bitiş yok demektir |
| CI/CD sağlayıcı token'ları | Teslimat bağlantılarının GitHub, GitLab ve Argo CD token'ları | — | Bağlantı eklenirken ya da güncellenirken sağlayıcının bildirdiği bitiş tarihi: GitHub'ın token bitiş başlığı, GitLab'ın `expires_at` değeri, Argo CD token'ının `exp` değeri; yoksa bitiş yok demektir |
| Veri alım token'ları | Projenin izler, dağıtım raporları ve yük testleri için kullandığı token'lar | Oluşturulma anı | Token oluşturulurken seçilen bitiş tarihi |
| Müşteri sunucularının bağlantıları | Projedeki [kurulumun](43-onprem.md) bağlı her sunucusunun token'ı | Bağlandığı an | Yok; sen sunucunun bağlantısını kesene kadar açık kalır |
| Müşteri sunucularına uzaktan erişim | Projedeki açık her [uzaktan erişim](44-remote-access.md), en son kullanıldığı zamanla | Açıldığı gün | Burada gösterilmez; müşterinin koyduğu bitiş tarihi **Uzaktan erişim** sekmesindedir. Müşteri ya da sen kapatınca biter |
| Saklanan gizli bilgiler | Kaynaklardaki, bağlantılardaki ve yedek hedeflerindeki parolalar, anahtarlar ve token'lar | Gizli bilginin son değiştiği an | — |

Her öge şu durumlardan birindedir:

| Durum | Önem | Ne zaman |
|---|---|---|
| Süresi doldu | Kritik | Bitiş tarihi geçmiştir ya da IAM anahtarı devre dışı gösterir |
| Süresi doluyor | 7 gün içinde kritik, 21 gün içinde uyarı; sertifikalar `cert.expiry` adımlarını izler | Bitiş tarihi yaklaşmıştır |
| Yenilenmeli | Uyarı | Yenileme süresinden eskidir: servis hesabı anahtarları ve veri alım token'ları için 90 gün, diğer gizli bilgiler için 180 gün |
| Kişisel | Uyarı | Bir kişinin kendi Google kimliği kullanılıyordur |
| Sorun yok | — | Yukarıdakilerin hiçbiri |

**İlgi bekleyen** filtresi yalnızca sorunu olan ögeleri gösterir.

Bir değeri okumak ile onu değerlendirmek ayrı tutulur. JWT olmayan bir token'ın (opak bir parola ya da API anahtarı) tarihi yoktur, yalnızca yaşı izlenir; JWT'ye benzeyip çözümlenemeyen bir token bir not gösterir ve hiçbir şey açmaz. JWT'ler ve NATS kimlik bilgileri için satır token'ın neye izin verdiğini listeler: NATS yayın ve abonelik yetkileri, hesap, bir Kubernetes servis hesabı, OAuth kapsamları. Bir SFTP yedek hedefinin SSH anahtarı türünü ve boyutunu, parolayla korunup korunmadığını ve zayıf olup olmadığını gösterir.

Bir satırdaki **Uyarılar** bitiş adımlarını ayarlar: projeninkiler, kendi adımları (bilgi, uyarı, kritik ve son hatırlatma) ya da hiçbiri. Sertifikalar `cert.expiry` adımlarını kullanır; token'lar ve anahtarlar, kendi adımları yoksa aşağıdaki ayarları.

wizmoni, servis hesabının bağlı olduğu projede `roles/iam.serviceAccountViewer` rolüne sahipse, bir servis hesabı anahtarının gerçek oluşturulma tarihini okur. Bu rol `iam.serviceAccountKeys.get` iznini içerir. Rol yoksa yaş, anahtarın wizmoni'ye kaydedildiği andan sayılır; satır bunu belirtir ve IAM hatasını gösterir.

### Yenilemek

- **Veri alım token'ları.** **Yenile**, aynı ad, kapsamlar ve kullanım süresiyle yeni bir token oluşturur ve onu bir kez gösterir. Eski token 24 saat boyunca (kendi bitiş tarihi daha önceyse o tarihe kadar) çalışmaya devam eder; böylece göndericilerin kesintisiz geçiş yapabilir.
- **Servis hesabı anahtarları.** **Anahtarı değiştir** ile:
  1. Google Cloud'da aynı servis hesabı için yeni bir JSON anahtarı oluştur: IAM & Admin → Service accounts → hesap → Keys → Add key → Create new key → JSON.
  2. Dosyanın tamamını yapıştırıp **Değiştir**'e tıkla. wizmoni anahtar olmayan, başka bir servis hesabına ait olan ya da zaten kayıtlı olan anahtarı reddeder. Yeni anahtarı şifreli saklar, eski anahtar için önbelleğe aldığı erişim token'ını atar ve bundan sonra yeni anahtarı kullanır.
  3. Eski anahtarı Google Cloud'da sil.
- **Kaynak gizli bilgileri.** Yeni parolayı ya da token'ı kaynağın ayarlarına gir. Yaş o andan yeniden başlar.
- **Bağlantılar ve yedek hedefleri.** Bunların gizli bilgileri düzenlenemez. Yeni gizli bilgiyle yeni bir bağlantı ya da hedef ekle, eskisini kullanan her şeyi yenisine taşı, sonra eskisini sil.

### Ayarlar

Bunlar **Güvenlik → Ayarlar** altında, izleme ve engelleme ayarlarının altındadır:

| Ayar | Varsayılan | Aralık |
|---|---|---|
| Anahtar yenileme (gün): servis hesabı anahtarları ve veri alım token'ları | 90 | 7–730 |
| Gizli bilgi yenileme (gün): saklanan diğer gizli bilgiler | 180 | 7–1095 |
| Bitişten önce uyar (gün) | 21 | 1–120 |
| Bitişten önce kritik (gün) | 7 | 0–60 ve uyarı süresinden küçük |
| Açık yönetim portları için güvenlik duvarı kurallarını tara | Açık | — |

Güvenlik duvarı kuralları günde bir kez okunur. Tarihler her saat, wizmoni dışında hiçbir şey çağrılmadan denetlenir.

## Sertifikalar

**Sertifikalar** sekmesi wizmoni'nin sunuculardan okuduğu ve burada yüklenen tüm sertifikaları listeler: kimin için olduğu, yayımlayan zinciri, anahtarı ve imzası, geçerliliği, nerede kullanıldığı ve son kontrolün tam nedeni. **İlgi bekleyenler** doğrulanmayanları ya da uyarı veya kritik adıma ulaşanları gösterir.

**Yükle** şunlardan birini ekler:

| Tür | Ne için kullanılır | Özel anahtar |
|---|---|---|
| CA paketi | Seçilen kaynakların kontrolleri ona sistemin CA'larının yanında güvenir | İzin verilmez |
| Ara zincir | Sunucu ara sertifikalarını göndermediğinde zinciri tamamlar | İzin verilmez |
| İstemci sertifikası | Sunucu isterse seçilen kaynakların kontrolleri tarafından sunulur | Gerekli |
| Sunucu sertifikası | Kayıt ve bitiş uyarıları | İsteğe bağlı |

PEM okunamıyorsa, anahtar sertifikaya ait değilse ya da parola eksik veya yanlışsa yükleme reddedilir. Sırası bozuk verilen bir zincir uyarıyla kaydedilir. Anahtarlar diğer gizli bilgiler gibi şifreli saklanır ve bir daha gösterilmez; parola saklanmaz. **Açık PEM'i indir** yalnızca sertifikaları verir. **Özel anahtarı denetle** yapıştırılan bir anahtarı saklamadan sertifikayla karşılaştırır. **Değiştir** sertifikanın uyarılarını ve kullanımını korur, değişikliği geçmişine yazar. Bir sertifikayı ya da kullanımını değiştirmek kaynakları hemen yeniden kontrol eder.

Bu sayfa wizmoni'nin tuttuğu ve okuduğu sertifikaları ve anahtarları kapsar. Kontrollerin nasıl çalıştığı ve `cert.*` kuralları [Revizyonlar, trafik ve sertifikalar](24-revisions-certificates.md) sayfasında anlatılır.

## Proje erişimi

**Erişim**, projeyi kimlerin açabildiğini ve içinde neler yapabildiğini gösterir. Yeni bir kişinin, biri onu ekleyene kadar hiçbir projesi yoktur.

- **Projeye ekle** bir kişiye burada rol verir: İzleyici, Destek, Editör, Geliştirici ya da Yönetici. Rol yalnızca bu projede geçerlidir; biri burada yönetici, başka yerde izleyici olabilir.
- Kişinin yanındaki **Yetkiler** bütün yetki ağacını açar. Her alan görmeye, işlem yapmaya ya da yapılandırmaya açılabilir; altındaki tek tek yetkiler de açılıp kapatılabilir. Örneğin **Kaynaklar** açık kalırken **Sorgular** kapatılabilir.
- **Bu projede herkes için sınırlar**, kişinin rolü ne olursa olsun bir yetkiyi projenin tamamında kapatır ya da bir alanın en yüksek düzeyini belirler. Sahipler etkilenmez.
- **Bu projeyi yalnızca üyelerine aç**, projeyi tüm projeleri açabilen hesaplardan da gizler. Sahipler her projeyi her zaman görür.

Birkaç kural geçerlidir: yalnızca kendinde olan yetkileri verebilirsin; kendi yetkilerini ya da bir sahibinkileri değiştiremezsin. Her sayfa ve her işlem ortaya çıkan yetkiyi ve nesnenin bu projeye ait olduğunu denetler. Rollerin ve yetkilerin nasıl çalıştığı [Ayarlar ve güvenlik](12-settings-security.md#roller-ve-izinler) sayfasında anlatılır.

## Tek oturum açma

**Ayarlar → Güvenlik → Tek oturum açma (SSO)** (yalnızca yöneticiler), Google Workspace ya da Okta, Microsoft Entra ID, Keycloak veya Authentik gibi herhangi bir OpenID Connect sağlayıcısı için bir giriş düğmesi ekler.

### Giriş nasıl işler

1. Giriş düğmesi tarayıcıyı PKCE (S256) ile authorization code akışı üzerinden sağlayıcıya gönderir. wizmoni rastgele bir state ve nonce değerini ve geri dönülecek sayfayı imzalı bir çerezde on dakika tutar.
2. Sağlayıcı tarayıcıyı bir kodla yönlendirme URI'sine geri gönderir. wizmoni kodu ve istemci gizli anahtarını bir ID token karşılığında değiştirir.
3. wizmoni ID token'ın imzasını sağlayıcının yayımladığı anahtarlarla doğrular. RS256 ve ES256 kabul edilir; yeni bir anahtar görünürse anahtarlar yeniden alınır. Şunlar da denetlenir:
   - yayıncı (issuer) ve hedef kitle (audience)
   - geçerlilik süresi, iki dakikalık saat kaymasına izin verilerek
   - nonce
   - e-postanın doğrulanmış olması
   - izin verilen alan adları
4. wizmoni kişiyi sağlayıcının kullanıcı kimliğiyle (subject) bulur. İlk girişte bunun yerine e-postayla eşleştirir. Ardından konsol rolünü aşağıdaki kurallara göre belirler, normal bir 14 günlük oturum başlatır ve kişinin istediği sayfayı ya da ana sayfayı açar (bkz. [Giriş yapıp geri dönmek](33-status-page-oncall.md#giriş-yapıp-geri-dönmek)).

### Kimler giriş yapabilir

- **İzin verilen e-posta alan adları.** Yalnızca bu alan adlarındaki doğrulanmış e-postalar giriş yapabilir. Google'da token'daki Workspace alan adının (`hd`) da eşleşmesi gerekir; bu, kişisel Gmail hesaplarını dışarıda tutar. Alan adları davetli olsun olmasın herkes için geçerlidir.
- **Mevcut hesaplar** kendi hesaplarıyla giriş yapar. Devre dışı bırakılmış hesaplar giriş yapamaz.
- **Davetler.** Bir adresin bekleyen bir daveti varsa giriş o daveti kullanır: hesap davetteki rolle oluşturulur.
- **İlk girişte hesap oluştur.** İzin verilen bir alan adından gelen herkes **Yeni hesapların rolü** ile (ya da gruplarından eşlenen rolle) bir hesap alır. Bu seçenek en az bir izin verilen alan adı gerektirir. Seçenek kapalıyken yalnızca mevcut ve davetli kişiler giriş yapabilir.
- Daveti başka türlü söylemedikçe **yeni bir hesap**, biri onu bir projeye ekleyene kadar **hiçbir projeyi görmez** ([Bir kişinin projeleri](12-settings-security.md#bir-kişinin-projeleri)).
- Tek oturum açmayla oluşturulan hesapların şifresi yoktur. Bir yönetici **Kişiler** altında şifre belirleyebilir.

### Gruplardan rol almak

Bazı sağlayıcılar kişinin gruplarını ya da rollerini ID token'a koyar. Seninki koyuyorsa o bilginin adını **Grup bilgisi (claim)** alanına yaz; örneğin `groups`. İç içe bir bilgi için yolunu noktalarla yaz; örneğin `realm_access.roles`. Ardından değerlerini **Gruptan role** alanında, her satıra bir tane olacak şekilde rollere eşle:

```text
wizmoni-admins=ADMIN
sre=DEVELOPER
everyone=VIEWER
```

Birden çok satır eşleşirse en yüksek rol kazanır. Eşleşme yoksa yeni hesap, yeni hesapların rolünü alır.

**Rolleri her girişte güncelle**, birisi her giriş yaptığında konsol rolünü eşlenen role ayarlar. Böylece birini bir gruptan çıkarmak, o kişinin bir sonraki girişinde etkili olur. Sahipler hiçbir zaman değiştirilmez. Bu seçenek kapalıyken eşleme yalnızca hesap oluşturulurken uygulanır.

Sağlayıcının bu bilgiyi ID token'a koyduğundan emin ol: bazıları grupları yalnızca access token'a ekler. Google ID token'ları hiç grup bilgisi taşımaz; bu yüzden Google Workspace ile bu alanı boş bırak ve rolleri **Kişiler** altında ver.

### Şifreyle giriş

**Herkes şifre kullanmaya devam edebilir** seçeneğinde kalabilir ya da **Yalnızca sahipler (acil durum)** seçeneğine geçebilirsin. İkincisinde şifreyle yalnızca sahipler giriş yapabilir; böylece sağlayıcıdaki bir kesinti herkesi dışarıda bırakamaz. Diğer herkese tek oturum açmayı kullanmaları söylenir ve engellenen her deneme denetim kaydına `auth.password_blocked` olarak yazılır.

### Google Workspace kurulumu

1. `WIZMONI_URL` değişkenini wizmoni'nin herkese açık adresine ayarla (örneğin `https://ops.example.com`) ve wizmoni'yi yeniden başlat. wizmoni bir temel yol (base path) altında çalışıyorsa bu yol otomatik eklenir. Yönlendirme URI'si artık sabittir: `https://ops.example.com/api/auth/sso/callback`.

   `WIZMONI_URL` yoksa wizmoni adresi her istekten çıkarır. Bir proxy arkasında bu, sağlayıcının bildiği adres olmayabilir; panel bu konuda uyarır.
2. Google Cloud konsolunda projenin bir OAuth onay ekranı (consent screen) olduğundan emin ol. Yalnızca kuruluşunun hesapları kullanabilsin diye kullanıcı türü olarak **Internal** seç.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID** yoluna gidip **Web application** türünü seç. wizmoni'nin gösterdiği yönlendirme URI'sini **Authorized redirect URIs** altına ekle, istemciyi oluştur, istemci kimliğini ve gizli anahtarını kopyala.
4. wizmoni'de **Ayarlar → Güvenlik → Tek oturum açma (SSO)** bölümünü açıp doldur:
   1. Sağlayıcı: **Google Workspace**.
   2. İstemci kimliği ve gizli anahtar.
   3. İzin verilen alan adı, örneğin `example.com`.
   4. Kimlerin giriş yapabileceği ve yeni hesapların rolü.
   5. **Bağlantıyı dene**'ye tıkla.
   6. **Tek oturum açmaya izin ver**'i açıp **Kaydet**'e tıkla.
5. Gizli (private) bir pencereden giriş yapmayı dene. Bu çalışana kadar **Herkes şifre kullanmaya devam edebilir** seçeneğinde kal, sonra **Yalnızca sahipler** seçeneğine geç.

### Başka bir OpenID Connect sağlayıcısının kurulumu

1. Sağlayıcıda wizmoni'yi şu ayarlarla gizli anahtarlı (confidential) bir web uygulaması olarak kaydet:
   - authorization code akışı
   - yukarıdaki yönlendirme URI'si
   - `openid email profile` kapsamları
2. wizmoni'de sağlayıcının yayıncı (issuer) URL'sini, istemci kimliğini ve gizli anahtarı gir. wizmoni bu adresin altındaki `/.well-known/openid-configuration` belgesini okur; orada listelenen her uç noktanın HTTPS kullanması gerekir. Örnek yayıncı adresleri:
   - Microsoft Entra ID için `https://login.microsoftonline.com/<tenant-id>/v2.0`
   - Keycloak için `https://sso.example.com/realms/<realm>`
3. **Bağlantıyı dene**'ye tıkla. Sağlayıcının adresini ve kaç imza anahtarı yayımladığını bildirir.

### Giriş başarısız olursa

Giriş sayfası nedenini söyler. En sık görülenler:

| Mesaj | Neden |
|---|---|
| Bu hesabın alan adının giriş yapmasına izin verilmiyor. | E-posta (ya da Google'ın `hd` değeri) izin verilen alan adlarının dışında |
| Bu e-posta için wizmoni hesabı yok. | Hesap da davet de yok ve hesaplar otomatik oluşturulmuyor |
| Giriş çok uzun sürdü ya da başka bir sekmede başlatıldı. | On dakikadan fazla geçti ya da state eşleşmedi; yeniden başla |
| Sağlayıcı bir ID token döndürmedi. | İstemci kimliği, gizli anahtar ya da yönlendirme URI'si yanlış |
| ID token'ın süresi dolmuş. | Sunucunun saati yanlış |
| Bu e-posta zaten başka bir tek oturum açma kimliğine bağlı. | Hesap zaten başka bir sağlayıcıya ya da kullanıcı kimliğine bağlı |

Her başarısız deneme, nedeniyle birlikte denetim kaydına `auth.sso_failed` olarak yazılır. Başarılı girişler `auth.sso_signed_in` olarak yazılır.

## Denetim kaydı dışa aktarımı

**Ayarlar → Güvenlik → Denetim kaydı dışa aktarımı** (yalnızca yöneticiler), her denetim olayını uyumluluk ya da inceleme için sakladığın yerlere kopyalar. Buna girişler, değişiklikler, içerik okumaları ve güvenlik kararları dahildir. Her hedef kendi konumunu tutar; böylece birden çok hedef yan yana çalışabilir.

| Hedef | Ne yazar | Ne gerekir |
|---|---|---|
| Cloud Storage | Her paket için `prefix/YYYY/MM/DD/HHMMSS-<ilk id>.ndjson` yolunda bir NDJSON dosyası; dosyaların üzerine asla yazılmaz | Bucket üzerinde `roles/storage.objectCreator` rolü olan bir Google Cloud kimliği |
| BigQuery | `at` sütununa göre günlük bölümlenmiş bir tabloya akıtılan satırlar. Tablo yoksa `id`, `at`, `kind`, `project_id`, `project`, `user_id`, `user` ve `detail` (JSON metni) sütunlarıyla oluşturulur | Dataset üzerinde `roles/bigquery.dataEditor`; dataset'i önce sen oluştur |
| Webhook (HTTPS) | Herhangi bir SIEM ya da log hattına paket başına bir POST, NDJSON ya da JSON dizisi olarak | Bir HTTPS adresi (düz HTTP yalnızca `localhost` için) |
| Splunk HEC | HTTP Event Collector'a senin index'in, `wizmoni:audit` sourcetype'ı ve `wizmoni` kaynağıyla gönderilen olaylar | Bir HEC token'ı |
| Syslog (RFC 5424) | TCP ya da TLS üzerinden, octet-counting çerçevelemeyle (RFC 6587, RFC 5425) olay başına bir mesaj | Bir syslog sunucusu; 6514 portunda TLS önerilir |

Cloud Storage ve BigQuery için bir projede kayıtlı herhangi bir Google Cloud kimliğini seç: bir servis hesabı anahtarı ya da wizmoni'nin çalıştığı VM'in kimliği.

Her olay tek bir JSON kaydı olarak gönderilir. Cloud Storage, webhook ve syslog bu kaydı olduğu gibi gönderir; Splunk ve BigQuery aynı alanları kendi biçimlerine sarar:

```json
{"id":"cm4x…","at":"2026-12-13T09:41:07.512Z","kind":"credential.rotated","projectId":"cl9p…","project":"payments","userId":"cu2k…","user":"ada@example.com","detail":{"id":"cm1a…","email":"mon@acme-prod.iam.gserviceaccount.com"}}
```

### Gönderim nasıl işler

- **Zamanlama ve sıra.** Olaylar zaman sırasıyla, gerçekleştikten yaklaşık 15 saniye sonra gönderilir; böylece yavaş bir işlem atlanamaz. wizmoni her dakika, 500'e kadar olaylık paketler halinde ve her hedef için dakikada en fazla 20 paket gönderir.
- **Başlangıç noktası.** **Yalnızca yeni olaylar** ya da denetim kaydının başladığı yere kadar giden **Saklanan tüm olaylar** seçeneğini seç.
- **En az bir kez.** Bir hatadan sonra paket yeniden gönderilir; bu yüzden alıcı bir olayı iki kez görebilir. Tekrarları `id` ile ayıkla. BigQuery `id`'yi insert ID olarak kullanır; Cloud Storage dosyaları da birbirinin üzerine yazılmaz.
- **Hatalar.** Bir hatadan sonra hedef, denemeler arasında 1, 2, 4 ve daha fazla dakika, en çok bir saate kadar bekler. Konumu, iletilmemiş bir olayın ötesine asla geçmez. Art arda beş hatadan sonra wizmoni bir `auditExport.failing` olayı yazar ve hedef **Başarısız ×5** gösterir.
- **Test gönder**, konumu değiştirmeden tek bir `auditExport.test` olayı gönderir. **Şimdi gönder**, bekleyen her şeyi hemen gönderir.
- **Duraklatma ve silme.** Bir hedefi duraklatmak konumunu korur. Silmek, daha önce gönderilen olayları hedefte bırakır.

### Webhook

Bir webhook isteği şu başlıkları taşır:

| Başlık | İçerik |
|---|---|
| `content-type` | `application/x-ndjson` ya da `application/json` |
| `x-wizmoni-event` | `audit` |
| `x-wizmoni-delivery` | Paketin ilk ve son olay kimlikleri |
| `x-wizmoni-timestamp` | Paketin gönderildiği an, Unix saniyesi olarak |
| Ek başlıklar | Senin listelediklerin; düz metin olarak saklanır |
| Gizli başlık | İsteğe bağlı; örneğin `Authorization: Bearer …` ya da `DD-API-KEY: …`; şifreli saklanır |
| `x-wizmoni-signature` | İmzalama anahtarı varsa `sha256=` ve ardından `timestamp.body` metninin HMAC-SHA256 değeri; webhook bildirim kanallarının kullandığı yöntemin aynısı |

Alıcı tarafta imzayı doğrulamak için:

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

export function verify(secret, timestamp, body, signature) {
  const expected = `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
  return expected.length === signature.length && timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
}
```

### Syslog

Her olay bir RFC 5424 mesajına dönüşür:

| Bölüm | Değer |
|---|---|
| PRI | Facility'den (varsayılan `audit`; ya da `auth`, `authpriv`, `local0`–`local7`) ve önem derecesinden oluşur: başarısız, reddedilmiş, engellenmiş, hata, silme, iptal ve devre dışı bırakma olayları için warning, diğerleri için notice |
| HOSTNAME | `WIZMONI_URL` adresinin host'u ya da makinenin adı |
| APP-NAME | Senin seçimin (varsayılan `wizmoni`) |
| MSGID | Olay türü |
| Mesaj | Olayın JSON'u |

TLS, sunucunun sertifikasını sistemin güven deposuna ya da yapıştırdığın bir CA sertifikasına göre denetler. Düz TCP, denetim olaylarını şifresiz gönderir.

### Gizli bilgiler ve denetim

İmzalama anahtarı, gizli başlık değeri ve HEC token'ı `AUTH_SECRET` ile şifrelenerek saklanır ve tarayıcıya hiçbir zaman geri gönderilmez. **Kayıtlı gizli bilgileri kaldır** bunları siler.

Hedeflerdeki değişiklikler denetim kaydına `auditExport.created`, `auditExport.updated`, `auditExport.deleted`, `auditExport.enabled`, `auditExport.disabled` ve `auditExport.tested` olarak yazılır.

## İzinler

| İzin | Burada |
|---|---|
| view | **Ayarlar** dışındaki her sekme: taramalar, saldırılar, açık portlar, anahtarlar, sertifikalar, üyeler |
| operate | **Şimdi tara**, saldırılar üzerinde çalışmak, riski kabul etmek ve yeniden açmak, Claude'a sormak |
| configure | Tarama planları, adres engellemek, anahtar yenilemek, üyeleri ve yetkilerini yönetmek, güvenlik ayarları |
| admin (konsol) | Tek oturum açma ve denetim kaydı dışa aktarımı |

Bir alanın her satırı kendi başına açılıp kapatılabilir; böylece biri adres engelleyemeden saldırılar üzerinde çalışabilir ([Roller ve izinler](12-settings-security.md#roller-ve-izinler)).

Şu işlemler denetim kaydına yazılır:

- **Taramalar:** `security.scan.start`, `security.scan.cancel`, `security.scan`, `security.profile.create`, `security.profile.update`, `security.profile.delete`
- **Saldırılar:** `security.attack.dismiss`, `security.block.add`, `security.block.remove`
- **Riskler ve ayarlar:** `security.accept`, `security.reopen`, `security.risk.accept`, `security.risk.withdraw`, `security.watch.settings`, `security.blocking.settings`, `security.settings`
- **Yenileme:** `ingestToken.rotated`, `credential.rotated`
- **Proje erişimi:** `project.member`, `project.member.claims`, `project.limits`, `project.restricted`
- **Tek oturum açma:** `sso.saved`, `auth.sso_signed_in`, `auth.sso_failed`, `auth.password_blocked` ve bir giriş birinin rolünü değiştirdiğinde `user.role`
- **Denetim kaydı dışa aktarımı:** yukarıda listelenen `auditExport.*` olayları

## Örnek

payments projesi NATS'ı üç Compute Engine VM'inde çalıştırıyor ve ekip ilk taramaların bulduklarını sırayla ele alıyor:

1. **Açık bir port.** İlk günlük tarama, `nats-1`'i `allow-admin` kuralı üzerinden `0.0.0.0/0`'a açık 22 ve 8222 portlarıyla listeler. Durum kritiktir, çünkü izleme portu parola sormadan yanıt verir. Ekip kuralı VPN aralığıyla sınırlar ve 22 portunu Identity-Aware Proxy'ye bırakır. Bir sonraki **Şimdi tara** satırı kaldırır ve bulgu üç değerlendirme sonra kapanır.
2. **Eski bir anahtar.** İzleme bağlantısının servis hesabı anahtarı 90 günlük politikaya karşı 120 günlüktür ve IAM bu tarihi doğrular. Bir yönetici yeni bir JSON anahtarı oluşturur, **Anahtarı değiştir**'e yapıştırır, veri toplamanın sürdüğünü kontrol eder ve eski anahtarı Google Cloud'da siler.
3. **Bir token.** CI veri alım token'ı yenilenir ve dağıtım hattı yeni token'ı 24 saatlik geçiş süresi içinde alır.
4. **Bir saldırı.** Gece tek bir adres ödeme API'sinden `/.env`, `/wp-login.php` ve var olmayan kırk sayfa daha ister. Saldırı bir **denemedir**: sunucu hepsini reddetmiştir. Bir flow adresi 24 saatliğine engeller ve Slack'e yazar. Claude'un planı, taramanın aynı sunucuda bulduğu şeye işaret eder: proxy'de istek sınırı yoktur. Ekip bir sınır ekler ve sonraki tarama kontrolü geçer.
5. **Erişim ve denetim.** Google Workspace ile tek oturum açma `example.com` ile sınırlanır ve payments projesi payments ekibine kısıtlanır. Her denetim olayı BigQuery'ye akıtılır; böylece denetçilerin sorgulayacağı tek bir tablo olur:

```sql
SELECT `at`, user, kind, detail
FROM audit.wizmoni_audit
WHERE kind LIKE 'credential.%'
ORDER BY `at` DESC
```

<!-- foot -->
← Önceki: [Maliyetler](30-costs.md) · [Dokümantasyon](README.md) · Sonraki: [Panolar, kayıtlı görünümler ve arama](32-dashboards-views-search.md) →
<!-- /foot -->

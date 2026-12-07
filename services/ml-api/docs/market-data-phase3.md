# King Auto Faz 3 — piyasa verisi erişimi ve veri deposu

Denetim tarihi: 30 Kasım 2026. Araştırma yalnızca sağlayıcıların yayımladığı resmi şart ve ürün sayfalarına dayanır. Burada API anahtarı, sözleşme, fiyat teklifi veya veri erişimi bulunduğu varsayılmıyor.

## Sağlayıcı değerlendirmesi

| Kaynak | Resmî erişim bilgisi | Kapsam / güncellik | Ticari kullanım ve koşullar | Fiyat durumu / entegrasyon |
|---|---|---|---|---|
| sahibinden.com | Kurumsal Vasıta Mağazasının kendi ilanlarını API ile transfer başvurusu yayımlanmış. Başvuran firmanın ilan hizmeti vermesi, EİDS entegrasyonu, yetki belgesi, değerlendirme ve API sözleşmesi gerekiyor. | Açık sayfa, sahibinin kendi mağaza ilanlarının başka platforma aktarımını anlatıyor; genel pazar arama API'si vaat etmiyor. | API kullanım sözleşmesi imzalanmadan kullanılamaz. Kullanım koşulları portal içeriğinin kopyalanması, derlenmesi ve başka veri tabanına aktarılmasına izin vermiyor. | Fiyat yayımlanmamış. Yalnız sözleşme ve kapsam yazılı olarak onaylanırsa adaptör yapılandırılabilir. [Veri transferi](https://yardim.sahibinden.com/hc/tr/articles/19780244786460-API-Kullan%C4%B1m%C4%B1-ile-Veri-Transferi) · [Kurumsal kullanım koşulları](https://www.sahibinden.com/sozlesmeler/kurumsal-hesap-sozlesmesi-24) |
| arabam.com | Resmî kurumsal üyelik, ilan, ekspertiz, tedarik ve “Arabam Kaç Para Premium” hizmetleri var; incelediğim resmî sayfalarda dış kullanıma açık ilan/veri API dokümanı bulunmadı. | Kurumsal ilan ve değerleme hizmetleri mevcut. Kapsam, tazelik ve dışa veri verme hakkı API ürünü olarak yayımlanmamış. | Sözleşme ilanların toplu edinilmesi, kopyalanması, işlenmesi ve başka veri tabanına aktarılmasına izin vermediğini söylüyor. Yazılı izin olmadan veri toplama/aktarma yapılmayacak. | Hizmet paketleri ve ücretler değişebilir; veri API fiyatı yayımlanmamış. [Kullanım sözleşmesi](https://www.arabam.com/sozlesme-oncesi-bilgilendirme-formu) · [Kurumsal hizmetler](https://www.arabam.com/kurumsal-basvuru) |
| VavaCars | Resmî araç değerleme ve satın alma akışı var; kamuya açık entegrasyon API’si tespit edilmedi. | Araç sahibinin kendi aracı için beyanla ön değerleme, ardından fiziksel inceleme ve koşullara bağlı satın alma teklifi. Ön değerleme 24 saat geçerli ve fiziksel kontrolle değişebilir. | Şartlar, hizmetin kendi aracını VavaCars’a satmak amacı dışında ticari/üçüncü kişi değerlemesinde kullanılmasını yasaklıyor. Bu nedenle piyasa emsali API’si olarak kullanılmayacak. | API/lisans fiyatı yayımlanmamış. [Resmî satış şartları](https://tr.vava.cars/sell/terms-and-conditions) · [Nasıl çalışır](https://tr.vava.cars/sell/how-it-works) |
| Indicata / Autorola Türkiye | Üründe “Web Servis” ve demo talebi resmi olarak listeleniyor. | Sağlayıcı, Türkiye online ikinci el pazarını anlık izlediğini, pazar analizi, değerleme, satış hızı/bulunurluk ve il bazlı analiz sunduğunu beyan ediyor. Sözleşmede gerçek kapsam, kaynak listesi ve gecikme SLA'sı ayrıca doğrulanmalı. | Ürün erişimi/demo ile başlıyor; veri yeniden kullanım ve saklama hakları için sözleşme şartları alınmalı. | Açık fiyat yok; demo/teklif gerekli. Ticari API için en güçlü aday. [Indicata ürün ve Web Servis](https://www.autorolaturkiye.com.tr/autorolaindicata) |
| Cardata | İkinci el değerleme ve otomotiv veri ürünleri resmi olarak sunuluyor; temas sayfalarında ücretli veri setleri belirtiliyor. İncelediğim sayfalarda herkese açık API şeması veya tarife yok. | Sağlayıcının referans/kaynak/öngörü değerleri; ürünün tahmini değer üretmesi, fiyatın gerçekleşmiş satış olduğunu göstermez. Ham ilan ve satış kayıtlarının ayrı verilip verilmediği sorulmalı. | Ticari veri lisansı ve kullanım kapsamı doğrudan yazılı teklif/sözleşmeyle doğrulanmalı. | Bazı veri setlerinin ücretli olduğu açık; tutar yayımlanmamış. [Ürün/teklif](https://cardata.com.tr/product-contact/2) · [Kurumsal çözüm](https://corporate.cardata.com.tr/used_car_pricing) |
| OtoApi (üçüncü taraf) | Sağlayıcı kendi dokümanında X-API-KEY ile JSON API, ilan listeleme/detay, fiyat geçmişi ve değerleme uçları yayımlıyor. | Dokümana göre araç, şehir, hasar ve fiyat geçmişi alanları var; bazı uçlar plaka, satıcı ve telefonla ilgili alanlar da döndürebiliyor. Doküman sağlayıcının kendi beyanıdır; veri kaynağı doğruluğu ve güncelleme SLA'sı bağımsız teyit edilmedi. | Dokümanda ticari yeniden kullanım/lisans kapsamı açıkça doğrulanamadı. Kişisel veri içerebilen alanlar bulunduğundan sözleşme, kaynak hakları ve KVKK sorumlulukları netleşmeden etkinleştirilmeyecek. | Anahtar ve paket limitleri anlatılıyor; fiyat teklifi bu araştırmada doğrulanmadı. Hazır platform adaptörü yok; generic API adaptörü yalnızca sözleşmeli ve kanonik JSON veren uç nokta için kullanılabilir. [Sağlayıcının API dokümanı](https://otoapi.com/api-dokumani) |
| King Auto kendi alım/satım kayıtları | Şirketin kendi işlem/defter/teslim belgelerinden CSV veya JSON aktarımı. | Fatura, noter satış sözleşmesi, banka/ödeme kaydı ile doğrulanan gerçekleşmiş alış ve satış; gerçekleşme tarihi ve araç kimliğiyle. İlan fiyatı gerçekleşmiş fiyat yerine kullanılamaz. | Kayıtların King Auto tarafından ticari amaçla kullanılma yetkisi, veri minimizasyonu ve kişisel verilerin ayrıştırılması sorumluluğu devam eder. | Dış sağlayıcı ücreti yok. Gerçek işlem kayıtları ve araç/işlem kimlikleri kullanıcı/şirket tarafından sağlanmalı. |

## Uygulanan veri akışı

`CSV / JSON / sözleşmeli JSON API / iç satış / manuel doğrulama → Faz 2 şema ve kanonik ID kontrolü → değişmez yerel veri sürümü + SHA-256 → PostgreSQL idempotent upsert → insan kaynak incelemesi → yöneticiye açık piyasa özeti`

- `MarketDataSource`: provider türü, sözleşme referansı, erişim onayı ve kanıtla birlikte isteğe bağlı güvenilirlik puanı. Puan otomatik atanmaz.
- `MarketListing`: `(sourceId, sourceListingId)` benzersizliği; kanonik kombinasyon FK; ilan/toplama/güncelleme zamanları; aktiflik, ilan ve gerçekleşmiş satış fiyatları, para birimi, km, şehir, tramer, ağır hasar, parça durumları, donanım, doğrulama ve kanıt alanları.
- `MarketPriceObservation`: aynı ilanın fiyat geçmişi; ilan fiyatı ve gerçekleşmiş satış ayrı sütunlardır.
- `MarketImportRun`: SHA-256, sağlayıcı, adetler, reddedilen satır nedenleri, hata ve tamamlanma durumu. Başarısız API çağrıları için de run kaydı tutulur.
- Tekrar aktarım upsert ile aynı ilanı çoğaltmaz. Bilinmeyen katalog ID reddedilir. Aktif olarak bildirilmeyen ilanı sistem otomatik pasife çekmez; 30 günden eski son görülme “stale” olarak raporlanır.
- Piyasa özetleri yalnızca doğrulanmış, TRY ve güncel ilanlardan hesaplanır. İlan fiyatı istatistikleri ile son 180 günde doğrulanmış gerçekleşmiş satış fiyatları ayrıdır. Fiyat yüzdelikleri için en az 5 kayıt aranır; örnek azsa fiyat istatistiği `null` kalır. Bu çıktı tahmine bağlanmaz ve güven yüzdesi üretmez.
- API özeti, doğrulama ve kapsam uçları `OWNER`/`MANAGER` oturumu ister. Kaynak doğrulama kanıtı zorunludur ve doğrulama kararı denetim kaydına aynı transaction içinde yazılır.
- Genel amaçlı API adaptörü yalnızca HTTPS, açık host allowlist, sözleşme onayı, referans ve environment credential ile çalışabilir; redirect izlemez. Sahibinden, Arabam veya VavaCars'a özel yetkisiz adaptör/scraper yoktur.

### Yerel aktarım

```bash
npm run market:data:sync -- --provider csv --format csv --source kingauto-sales --file /mutlak/yol/market.csv
npm run market:data:sync -- --provider json --format json --source authorized-manual-feed --file /mutlak/yol/market.json
npm run market:data:sync -- --provider kingauto-sales --format json --source kingauto-sales --file /mutlak/yol/satislar.json
npm run market:data:sync -- --provider manual --format csv --source manually-verified --file /mutlak/yol/manual.csv
```

API sağlayıcısı ancak yetki alındıktan sonra çalıştırılır. `.env` değişkenleri: `MARKET_DATA_API_TERMS_APPROVED=true`, `MARKET_DATA_API_TERMS_REFERENCE`, `MARKET_DATA_API_URL`, `MARKET_DATA_API_ALLOWED_HOSTS`, `MARKET_DATA_API_TOKEN`, `MARKET_DATA_API_SOURCE_KEY`. API cevabı Faz 2'nin kanonik import alanlarıyla uyumlu JSON olmalıdır; sağlayıcıya özel mapping bu fazda eklenmedi.

İnsan doğrulaması sonrası API: `GET /api/market-data/coverage`, `GET /api/market-data/summary/:combinationId`, `POST /api/market-data/listings/:listingId/verify` (`{ "evidence": "sözleşme / kaynak belge referansı" }`). Fiyat algoritması ve ML tahmin zinciri bu endpoint'leri kullanmaz.

## Veri erişimi için beklenenler

1. Indicata ve Cardata'dan aynı örnek kanonik kombinasyon için yazılı kapsam, saha/ilan ve gerçekleşmiş satış ayrımı, geçmiş süre, yenileme aralığı, alan listesi, kısıtlar, API/web-servis erişimi, SLA, saklama/yeniden kullanım hakkı, KVKK rolü ve fiyat teklifi.
2. Sahibinden için işletme mağazası, yetki belgesi, EİDS ve aktarım yapılacak platform uygunluğu; resmi API sözleşmesi ve aktarım kapsamı.
3. Arabam.com için ilan verisinin dışa aktarılması ve tekrar kullanımına dair açık yazılı izin/sözleşme; standart kurumsal üyelik tek başına bu hakkı kanıtlamaz.
4. VavaCars için ticari/üçüncü kişi kullanımına izin veren ayrı yazılı sözleşme; yayımlanmış mevcut şartlar bu senaryoya izin vermiyor.
5. King Auto için kişisel verilerden arındırılmış işlem dışa aktarımı: sabit deal ID, kanonik araç ID, işlem tarihi, alış fiyatı, noter/fatura ile gerçekleşen satış fiyatı, para birimi, kilometre/şehir/hasar ve doğrulama belge referansı.

Hiçbir gerçek sağlayıcı feed'i veya piyasa kaydı bu fazda içeri alınmadı; örnek/test girdileri yalnızca test fixture'ıdır.

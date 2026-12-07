# Faz 8 doğrulama ve benchmark altyapısı

## Gerçek doğruluk benchmark'ı

`npm run phase8:benchmark -- --input <csv|json> --model-sha256 <sha256> --train-end <date> --validation-end <date> --output <json>` komutu yalnızca gerçekleşmiş satış olarak doğrulanmış, satış öncesi tarihte kaydedilmiş tahminleri değerlendirir. İlan fiyatları hedef olarak kullanılamaz. Kaynak kanıtı, ilan ve anonim araç kimliği, kanonik kombinasyon, model özeti ve segment alanları zorunludur. Aynı ilan veya araç zamansal bölümleri geçemez. Nihai metrikler yalnızca ileri tarihli test bölümünden hesaplanır.

CSV/JSON alanları: `source`, `listing_id`, `vehicle_id_hash`, `listing_date`, `realized_sale_date`, `realized_sale_price`, `prediction_at`, `predicted_price`, `model_sha256`, `canonical_vehicle_id`, `brand`, `model`, `model_year`, `trim_package`, `mileage`, `damage_status`, `price_segment`, `realized_sale_verified`, `verification_evidence`. Aralık kapsama testi için bütün kayıtlar ayrıca `prediction_low` ve `prediction_high` içermelidir. Tarihler ISO-8601; fiyatlar pozitif TRY sayısal değer olmalıdır. Rapor kaynak dosyasının SHA-256'sını tutar, ham kayıtları çıktı raporuna kopyalamaz.

Kayıtlar önceden alınmış bağımsız tahminler olmalıdır. Eğitim verisi, katalog örnekleri veya ilan fiyatları “gerçek doğruluk” diye sunulamaz. Eksik/uyumsuz kanıt, model hash'i, tarih veya sızıntı kontrolü benchmark'ı reddeder.

## Tekrarlanabilir Faz 8 paketi

`npm run phase8:validation` mevcut kanonik kombinasyonlardan 100 in-memory sentetik davranış girdisi üretir; model dosyalarını sadece okur, API değerleme smoke kontrolü dışında veritabanına yazmaz. Fiyat farkları yalnızca davranış gözlemidir; pazar doğruluk metriği değildir. Ayrıca tip denetimi, lint, production build, audit, Prisma, katalog, veri yönetişimi, emsal, hasar, ticari motor ve yetkilendirme kontrollerini çalıştırır. Raporlar `reports/phase8-validation-*.json` ve `.md` olarak oluşur.

Kademeli gecikme ölçümü doğrudan in-process ML tahminini 1/10/25/50/100 eşzamanlı görevde ölçer. HTTP, API, PostgreSQL, tarayıcı ve gerçek kaynak kullanımı yükü için ölçüm değildir; canlı servislere yük testi uygulamaz. Tam servis yük testi ayrı, izole bir performans ortamında yapılmalıdır.

# Kings Auto MVP Plani

Bu dokuman, Kings Auto arac fiyatlandirma ve musteri yonetim sistemi icin kodlamaya gecmeden once onaylanacak MVP kapsamlarini, teknik mimariyi, veri modelini, guvenlik yaklasimini ve gelistirme siralamasini tanimlar.

## 1. MVP Kapsam Onerisi

Ilk surumun hedefi, gercek kullanima genisletilebilir calisan bir temel sistem kurmaktir. Bu asama gorsel demo olmayacak; form, API, veritabani modeli, admin panel iskeleti ve fiyat araligi uretimi gercek akisa baglanacaktir.

MVP'de olacaklar:

- Next.js tabanli web arayuzu
- NestJS tabanli REST API
- PostgreSQL ve Prisma veri modeli
- Mobil uyumlu ana sayfa
- Adim adim arac degerleme formu
- Tarayicida gecici form kaydi
- Marka/model bagimli secim icin seed veri
- Hasar, boya ve degisen secimi icin responsive SVG arac semasi
- Guvenli dosya yukleme mimarisi ve local/mock storage adapter
- Mock SMS dogrulama
- Mock e-posta dogrulama
- Kural tabanli fiyat araligi hesaplama
- Basvuru kaydi olusturma
- Admin giris altyapisi
- Admin dashboard iskeleti
- Basvuru listeleme ve detay sayfasi
- Basvuru durum degistirme
- Gorusme notu ekleme
- Randevu ve teklif icin temel kayit yapisi
- Rol bazli yetkilendirme modeli
- Audit log altyapisi
- `.env.example`
- Development icin Docker Compose taslagi

## 2. MVP Disinda Birakilacak Ozellikler

Asagidaki ozellikler ilk mimaride dusunulecek fakat ilk calisan surumde tamamlanmayacak:

- Gercek SMS servis entegrasyonu
- Gercek e-posta servis entegrasyonu
- Production S3 bucket entegrasyonu
- Redis ve BullMQ ile arka plan gorevleri
- Sabah otomatik rapor e-postasi
- WebSocket veya Server-Sent Events ile gercek zamanli admin paneli
- FastAPI tabanli ayri fiyat analiz servisi
- Pandas veya Scikit-learn tabanli makine ogrenmesi
- Lisansli piyasa veri API entegrasyonu
- Excel/CSV piyasa verisi import ekraninin ileri surumu
- Gelismis calisan performans raporlari
- 2FA'nin gercek SMS/e-posta/Authenticator ile aktif kullanimi
- KVKK veri talep portali
- Production yedekleme otomasyonu

## 3. Karar Gerektiren Noktalar

Kodlamaya gecmeden once ideal olarak su kararlar netlesmelidir:

1. Ilk surum tek repo icinde `apps/web`, `apps/api`, `packages/shared` yapisinda mi kurulsun?
2. PostgreSQL lokal Docker ile mi calissin?
3. Admin kullanicisi seed ile mi olusturulsun?
4. Ilk surumde kullanici sonuc fiyatini gormeden once hem telefon hem e-posta dogrulamasi zorunlu mu olsun?
5. Fotograf yukleme ilk surumde zorunlu mu, opsiyonel mi?
6. Marka/model seed verisi kapsamli mi olsun, yoksa ilk etapta sinirli ornek liste yeterli mi?
7. Admin calisanlari tum basvurulari mi gorecek, yoksa sadece atanmis basvurular mi?
8. Fiyatlandirma referans fiyatlari ilk etapta manuel seed tablosundan mi beslensin?

Onerilen varsayilanlar:

- Monorepo: `apps/web`, `apps/api`, `packages/shared`
- PostgreSQL: lokal Docker Compose
- Admin: seed kullanicisi
- Dogrulama: telefon zorunlu, e-posta opsiyonel veya sonradan zorunlu
- Fotograflar: MVP'de opsiyonel
- Marka/model: sinirli ama genisletilebilir seed
- Admin gorunurlugu: OWNER/MANAGER tum kayitlar, SALES_REP atanmis kayitlar
- Fiyat verisi: manuel seed referans fiyatlari

## 4. Proje Mimarisi

Onerilen klasor yapisi:

```text
kingsauto/
  apps/
    web/
      src/
        app/
        components/
        features/
        lib/
        styles/
    api/
      src/
        modules/
        common/
        config/
        prisma/
  packages/
    shared/
      src/
        types/
        schemas/
        constants/
  prisma/
    schema.prisma
    seed.ts
  docker-compose.yml
  .env.example
  package.json
```

Backend modulleri:

- `auth`
- `users`
- `roles`
- `applications`
- `vehicles`
- `vehicle-parts`
- `equipment`
- `uploads`
- `verifications`
- `consents`
- `pricing`
- `offers`
- `appointments`
- `notes`
- `audit-logs`
- `admin-dashboard`
- `market-data`

Frontend bolumleri:

- Public landing
- Valuation wizard
- Valuation result
- Admin login
- Admin dashboard
- Application list
- Application detail
- Pricing rules management, ileri asama
- Settings, ileri asama

## 5. Kullanici Akislari

Ana kullanici akisi:

1. Kullanici ana sayfaya gelir.
2. "Aracimin Degerini Ogren" butonuna tiklar.
3. Adim adim form baslar.
4. Marka/model/yil ve teknik bilgiler girilir.
5. Kilometre, sehir, satis aciliyeti ve sahiplik bilgileri girilir.
6. Hasar semasinda parca durumlari isaretlenir.
7. Donanimlar secilir.
8. Fotograflar yuklenir veya bu adim MVP'de gecilir.
9. Iletisim bilgileri girilir.
10. Telefon ve e-posta dogrulama adimi tamamlanir.
11. Sistem fiyat araligini hesaplar.
12. Kullanici tahmini sonucu gorur.
13. Kings Auto teklif talebi olusturulur.
14. Basvuru admin paneline duser.

Kesinti akisi:

- Form verisi local storage veya benzeri client storage'da tutulur.
- Kullanici sayfayi yenilerse kaldigi adim ve veriler geri yuklenir.
- Basvuru veritabanina ancak dogrulama/son gonderim asamasinda kalici yazilir.

## 6. Sayfa Listesi

Public sayfalar:

- `/`
- `/arac-degerleme`
- `/arac-degerleme/sonuc`
- `/kvkk-aydinlatma`
- `/gizlilik-politikasi`
- `/iletisim`

Admin sayfalari:

- `/admin/giris`
- `/admin`
- `/admin/basvurular`
- `/admin/basvurular/:id`
- `/admin/randevular`
- `/admin/teklifler`
- `/admin/raporlar`
- `/admin/ayarlar`

## 7. Yonetim Paneli Ekranlari

MVP admin ekranlari:

- Giris ekrani
- Dashboard kartlari
- Basvuru listesi
- Basvuru detay ekrani
- Musteri bilgileri
- Arac bilgileri
- Hasar/parca ozeti
- Fiyatlandirma sonucu
- Notlar
- Durum gecmisi
- Randevu alani
- Teklif alani

Ileri asama ekranlari:

- Fiyatlandirma kurallari
- Marka/model/paket yonetimi
- Calisan yonetimi
- Rol ve yetki yonetimi
- Rapor e-postalari
- KVKK talep yonetimi
- Veri kaynagi yonetimi

## 8. Veritabani Taslagi

Temel tablolar:

- `users`
- `roles`
- `permissions`
- `user_roles`
- `customer_applications`
- `customers`
- `vehicles`
- `vehicle_specs`
- `vehicle_part_conditions`
- `damage_records`
- `equipment_options`
- `vehicle_equipment`
- `vehicle_photos`
- `contact_verifications`
- `consent_records`
- `valuation_results`
- `pricing_rules`
- `pricing_reference_prices`
- `offers`
- `appointments`
- `conversation_notes`
- `application_status_history`
- `notifications`
- `daily_reports`
- `market_data_sources`
- `market_listings`
- `audit_logs`

Kritik indeksler:

- `customers.phone`
- `customers.email`
- `customer_applications.status`
- `customer_applications.created_at`
- `vehicles.brand`, `vehicles.model`, `vehicles.model_year`
- `contact_verifications.target`, `contact_verifications.code_hash`
- `audit_logs.actor_id`, `audit_logs.created_at`
- `offers.application_id`
- `appointments.application_id`

Benzersiz alanlar:

- Admin kullanici e-postasi
- Telefon dogrulama icin aktif kod penceresi
- Her basvuru icin tek aktif valuation result
- Her basvuru/parca icin tek parca durum kaydi

## 9. Fiyatlandirma Mantigi

MVP fiyat motoru kural tabanli calisir.

Hesaplama sirasi:

1. Marka, model, yil, yakit, vites ve paket bilgisine gore referans fiyat bulunur.
2. Kilometreye gore arti/eksi duzeltme uygulanir.
3. Arac yasina gore duzeltme uygulanir.
4. Hasar, boya ve degisen parca etkileri dusulur.
5. Agir hasar varsa ayrica buyuk katsayi uygulanir.
6. Donanim arti etkileri eklenir.
7. Bakim/servis gecmisi etkisi uygulanir.
8. Satis aciliyeti hizli satis degerini etkiler.
9. Veri kalitesine gore guven seviyesi hesaplanir.

Sonuc:

- Tahmini piyasa degeri alt/ust aralik
- Kings Auto on teklif alt/ust aralik
- Hizli satis degeri
- Guven seviyesi
- Veri son guncelleme zamani

Guven seviyesi ornek kriterleri:

- Referans fiyat bulundu mu?
- Kilometre mantikli mi?
- Hasar bilgileri dolu mu?
- Fotograf var mi?
- Iletisim dogrulandi mi?
- Piyasa verisi guncel mi?

## 10. Guvenlik Plani

MVP guvenlik yaklasimi:

- Admin icin HTTP-only cookie tabanli oturum
- Parola hash icin Argon2 veya bcrypt
- Role-based access control
- API rate limiting
- Zod veya class-validator ile input validation
- Prisma ile SQL injection riskinin azaltilmasi
- CSRF korumasi
- XSS'e karsi output encoding ve guvenli React kullanimi
- Dosya yuklemede MIME/type/size kontrolu
- Upload dosyalarina rastgele dosya adi
- Hassas verileri loglamama
- Telefon/e-posta maskeleme
- Audit log
- `.env` dosyalarini commitlememe
- Production icin secure cookie zorunlulugu

KVKK/izin yaklasimi:

- Aydinlatma metni ayri
- Teklif icin iletisim izni ayri
- Pazarlama izni ayri ve opsiyonel
- Onay metni, versiyon, zaman, IP ve user agent kaydi
- Pazarlama izni geri cekme altyapisi

## 11. Servisler ve Mock/Gercek Ayrimi

MVP mock/local:

- SMS adapter: mock kod uretir, dev ortaminda gosterir
- E-posta adapter: mock dogrulama linki/kodu uretir
- Storage adapter: local/private klasore kaydeder
- Market data adapter: seed/manual referans verisi kullanir
- Pricing adapter: backend icinde kural tabanli hesaplama yapar

Production icin degisebilir:

- SMS: Netgsm, Twilio veya yerel servis
- E-posta: Resend, SendGrid, Amazon SES veya SMTP
- Storage: S3 uyumlu bucket
- Market data: lisansli API veya kurumsal veri ortakligi
- Background jobs: Redis + BullMQ

## 12. Gelistirme Asamalari

Asama 1: Temel kurulum

- Monorepo yapisi
- Next.js app
- NestJS app
- Shared types package
- Prisma schema
- Docker Compose PostgreSQL
- `.env.example`

Asama 2: Public arayuz ve form

- Ana sayfa
- Degerleme wizard
- Form state persistence
- Zod validation
- Marka/model seed

Asama 3: Arac detaylari

- Teknik bilgiler
- Donanimlar
- Hasar SVG semasi
- Fotograf yukleme adapteri

Asama 4: Basvuru ve dogrulama

- Customer/application API
- Mock SMS/e-posta dogrulama
- Consent kayitlari
- Basvuru kaydi

Asama 5: Fiyatlandirma

- Referans fiyat seed
- Pricing rules
- Valuation result
- Sonuc ekrani

Asama 6: Admin panel

- Admin giris
- Roller
- Basvuru listesi
- Basvuru detay
- Durum degisimi
- Not/randevu/teklif

Asama 7: Guvenlik ve kalite

- Rate limit
- Audit log
- Masking
- Build/lint/typecheck
- Responsive test

## 13. Ilk Kodlama Asamasi Icin Net Gorev Listesi

Kodlamaya gecildiginde ilk is paketi:

1. Repo yapisini monorepo olarak kur.
2. Root `package.json` ve workspace ayarlarini olustur.
3. `apps/web` icin Next.js, TypeScript ve Tailwind kur.
4. `apps/api` icin NestJS ve TypeScript kur.
5. `packages/shared` icin ortak tip ve Zod schema alanini kur.
6. Prisma schema taslagini olustur.
7. Docker Compose ile PostgreSQL servisini tanimla.
8. `.env.example` ekle.
9. Basit health check endpointi ekle.
10. Web ana sayfasini ve admin giris placeholder sayfasini olustur.
11. Build/lint/typecheck komutlarini calistir.

## 14. Eksik Bilgiler

Kodlamaya baslamak icin kritik olmayan, fakat ileride gerekli olacak bilgiler:

- Kings Auto resmi logo dosyasi
- Marka renklerinin kesin hex kodlari
- Gercek SMS servis tercihi
- Gercek e-posta servis tercihi
- S3 veya obje depolama servis tercihi
- Domain bilgisi
- KVKK metinlerinin hukuki onayli versiyonu
- Pazarlama izni metni
- Fiyat referans verisi
- Kings Auto'nun mevcut satis/gecmis ekspertiz verileri
- Admin kullanici isimleri ve rolleri
- Randevu lokasyonlari
- Teklif sureci icin sirket ici kurallar

## Onerilen Onay

Kodlamaya gecmek icin onerilen karar:

- MVP varsayilanlari kabul edilsin.
- Ilk etapta monorepo kurulsun.
- Gercek entegrasyonlar yerine mock/local adapter kullanilsin.
- Fotograf yukleme opsiyonel olsun.
- Telefon dogrulama zorunlu, e-posta dogrulama ilk surumde opsiyonel olsun.
- Admin seed kullanicisi olusturulsun.
- Fiyat referanslari seed veriden beslensin.

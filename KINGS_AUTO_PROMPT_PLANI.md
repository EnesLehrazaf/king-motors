# KINGS AUTO Prompt Plani

Bu dokuman, Kings Auto arac fiyatlandirma ve musteri yonetim sistemi icin ana promptu daha kontrollu, uygulanabilir ve hata riski dusuk hale getirmek amaciyla iki asamaya boler.

## Neden Iki Asama?

Mevcut prompt kapsam olarak guclu fakat tek seferde verildiginde cok buyuk bir urun, teknik mimari ve entegrasyon beklentisi olusturuyor. Bu da modelin gereksiz mikroservis kurmasina, gercek entegrasyonlari varmis gibi gostermesine veya MVP sinirlarini kacirmasina neden olabilir.

Bu nedenle once karar, mimari ve MVP plani alinmali; ardindan onaylanan plana gore kodlamaya gecilmelidir.

---

# Prompt 1: Mimari, MVP ve Karar Plani

KINGS AUTO | AKILLI ARAC FIYATLANDIRMA VE MUSTERI YONETIM SISTEMI

Kings Auto firmasi icin sifirdan, gercek kullanima hazirlanabilir kalitede, kapsamli bir arac fiyatlandirma ve musteri yonetim sistemi gelistirmek istiyorum.

Bu proje yalnizca gorsel bir demo veya statik web sitesi olmayacak. Kullanicilar arac bilgilerini girerek tahmini arac degerini ogrenebilmeli, telefon ve e-posta bilgilerini dogrulayabilmeli ve Kings Auto calisanlari bu basvurulari guvenli bir yonetim panelinden yonetebilmelidir.

Bu asamada kod yazmaya baslama. Once projeyi teknik, urunsel ve guvenlik acisindan planla. Eger istekler arasinda teknik celiski, guvenlik riski, gercekci olmayan kapsam veya eksik karar varsa bunlari acikca belirt.

## Onemli Yaklasim

Bu projeyi tek seferde tamamlamaya calisma. Once MVP kapsamlarini cikar, ardindan moduler sekilde asamalara bol. Gercek entegrasyon bilgileri olmayan servislerde mock adapter kullanilmasini planla. Her asamanin sonunda calisan, test edilebilir ve geri alinabilir bir cikti hedefle.

## Temel Amac

Sistemin temel amaci, aracini satmak isteyen kullaniciya profesyonel bir arac degerleme deneyimi sunmak ve bunun karsiliginda dogrulanmis musteri bilgileri toplamaktir.

Toplanan basvurular Kings Auto calisanlarinin yonetim paneline aktarilmalidir. Calisanlar kullanicilari arayabilmeli, gorusme notlari ekleyebilmeli, randevu olusturabilmeli, teklif girebilmeli ve basvurunun satis surecindeki durumunu degistirebilmelidir.

## Kullanici Akisi

Ana sayfada dikkat cekici bir "Aracimin Degerini Ogren" alani olusturulmalidir.

Kullanici bu alana tikladiginda mobil uyumlu, adim adim ilerleyen bir degerlendirme sureci baslamalidir:

1. Arac bilgileri
2. Teknik ozellikler
3. Kilometre ve kullanim bilgileri
4. Hasar, boya ve degisen bilgileri
5. Donanim ozellikleri
6. Arac fotograflari
7. Iletisim bilgileri
8. Telefon ve e-posta dogrulamasi
9. Tahmini deger sonucu
10. Kings Auto teklif talebi

Butun sorular tek ve uzun bir formda gosterilmemelidir. Her ekranda mevcut adim, toplam adim sayisi, ilerleme cubugu, geri butonu, devam butonu ve form dogrulama mesajlari bulunmalidir.

Kullanicinin girdigi bilgiler gecici olarak tarayicida saklanmalidir. Sayfa yenilenirse veya kullanici geri donerse kaldigi yerden devam edebilmelidir.

## Arac Bilgileri

Degerleme formunda en az su bilgiler alinmalidir:

- Marka
- Model
- Model yili
- Kasa tipi
- Yakit turu
- Vites tipi
- Motor hacmi
- Motor gucu
- Donanim paketi
- Kilometre
- Arac rengi
- Bulundugu sehir
- Ruhsat sahibinin kullanici olup olmadigi
- Takas dusunulup dusunulmedigi
- Aracin ne zaman satilmak istendigi

Marka ve model secimleri birbirine bagli olmalidir. Marka secildiginde yalnizca o markaya ait modeller gosterilmelidir. Ilk surumde marka/model/yil/paket verileri seed dosyasi ile baslatilabilir ve daha sonra admin panelinden yonetilebilir hale getirilebilir.

## Hasar, Boya ve Degisen Sistemi

Kullanicinin arac parcalarini gorsel olarak isaretleyebildigi interaktif bir arac semasi planla.

Bu alan SVG tabanli, responsive, mobilde dokunulabilir ve masaustunde tiklanabilir olmalidir.

En az su parcalar desteklenmelidir:

- On tampon
- Arka tampon
- Motor kaputu
- Bagaj kapagi
- Tavan
- Sag on camurluk
- Sol on camurluk
- Sag arka camurluk
- Sol arka camurluk
- Sag on kapi
- Sol on kapi
- Sag arka kapi
- Sol arka kapi
- Sag marspiyel
- Sol marspiyel
- Sag ve sol direkler
- Sasi bolumleri

Her parca icin su durumlardan biri secilebilmelidir:

- Orijinal
- Lokal boyali
- Boyali
- Degisen
- Hasarli
- Belirsiz

Durum renkleri:

- Orijinal: yesil
- Lokal boyali: sari
- Boyali: turuncu
- Degisen: kirmizi
- Hasarli: bordo
- Belirsiz: gri

Her parcanin durumu ayri ayri veritabaninda saklanmalidir.

Ek olarak su bilgiler alinmalidir:

- Tramer tutari
- Agir hasar kaydi
- Kaza gecmisi
- Mekanik sorunlar
- Calismayan donanimlar
- Yetkili servis gecmisi
- Bakim gecmisi
- Muayene gecerlilik tarihi
- Lastik durumu
- Yedek anahtar
- Rehin veya haciz durumu
- Ticari/kiralik arac gecmisi
- Sigara kullanimi

## Donanim Bilgileri

Arac degerini etkileyebilecek donanimlar secilebilmelidir:

- Sunroof
- Panoramik tavan
- Deri koltuk
- Isitmali koltuk
- Sogutmali koltuk
- Elektrikli koltuk
- Dijital gosterge
- Geri gorus kamerasi
- 360 derece kamera
- Park sensoru
- Adaptif hiz sabitleme
- Serit takip sistemi
- Kor nokta uyari sistemi
- Premium ses sistemi
- Anahtarsiz giris ve calistirma
- Elektrikli bagaj
- Opsiyonel jant
- Ek guvenlik paketleri

## Fotograflar

Kullanici su fotograflari yukleyebilmelidir:

- On gorunum
- Arka gorunum
- Sag yan
- Sol yan
- Ic mekan
- Gosterge ve kilometre
- Motor bolumu
- Ruhsatin hassas bilgiler gizlenmis bolumu
- Hasarli alanlar

Ruhsat fotografi opsiyonel olmali, kullaniciya hassas alanlari gizlemesi soylenmelidir. Dosyalar private saklanmali, admin erisimi yetkiye bagli olmali ve mumkunse imzali/gecici URL ile gosterilmelidir.

Dosya yukleme sistemi icin su gereksinimler planlanmalidir:

- Dosya turu dogrulama
- Dosya boyutu siniri
- Gorsel optimizasyonu
- Zararli dosya yuklemeyi engelleme
- Yukleme ilerlemesi
- Mobil kameradan dogrudan fotograf yukleme
- Lokal depolama ve S3 uyumlu obje depolama icin adapter yapisi

## Fiyatlandirma Motoru

Ilk surumde kural tabanli bir fiyatlandirma sistemi planla. Yeterli veri olusmadan makine ogrenmesi kullanma.

Fiyatlandirmada su veriler dikkate alinmalidir:

- Marka
- Model
- Yil
- Donanim paketi
- Yakit
- Vites
- Motor
- Kilometre
- Sehir
- Hasar kaydi
- Boyanan parcalar
- Degisen parcalar
- Agir hasar
- Mekanik durum
- Bakim gecmisi
- Donanimlar
- Satis aciliyeti
- Piyasa verileri

Fiyatlandirma katsayilari kod icine daginik sekilde gomulmemelidir. Yonetim panelinden degistirilebilir kural ve referans fiyat tablolari planlanmalidir.

Ilk surumde su tablolar veya esit yapilar dusunulmelidir:

- Referans arac fiyatlari
- Kilometre duzeltme kurallari
- Yil/yas duzeltme kurallari
- Hasar ve parca durum etkileri
- Donanim arti/eksi etkileri
- Satis aciliyeti etkileri
- Sehir/piyasa etkileri

Kullaniciya kesin fiyat yerine su fiyat araliklari gosterilmelidir:

- Tahmini piyasa degeri
- Kings Auto on teklif araligi
- Hizli satis degeri
- Tahmin guven seviyesi
- Verinin son guncellenme zamani

Sonuc ekraninda su aciklama bulunmalidir:

"Gosterilen deger bilgilendirme amaci tasiyan tahmini bir fiyat araligidir. Kesin teklif, Kings Auto tarafindan gerceklestirilecek inceleme ve ekspertiz sonrasinda belirlenir."

## Piyasa Verileri

Piyasa verisi toplama sistemi ana web uygulamasindan bagimsiz veya ayrilabilir bir servis olarak tasarlanmalidir.

Herhangi bir internet sitesinin kullanim kosullarini, robots.txt kurallarini, erisim sinirlarini veya teknik guvenlik onlemlerini ihlal eden veri kazima sistemi gelistirilmemelidir.

Oncelik sirasi:

1. Resmi veya lisansli API
2. Kurumsal veri ortakligi
3. Kings Auto gecmis satis verileri
4. Kullanimina izin verilen acik veriler
5. Yonetici tarafindan sisteme aktarilan Excel/CSV verileri

Veri kaynagi entegrasyonlari adapter yapisiyla planlanmalidir. Kaynaklardan biri kapanirsa fiyatlandirma sistemi tamamen durmamalidir.

## Dogrulanmis Musteri Bilgileri ve KVKK

Kullanicidan su bilgiler alinmalidir:

- Ad
- Soyad
- Telefon numarasi
- E-posta adresi
- Bulundugu sehir
- Tercih edilen aranma zamani
- Aracini satmayi dusundugu tarih
- Ek aciklama

Telefon numarasi SMS koduyla, e-posta adresi kod veya dogrulama baglantisiyla dogrulanmalidir.

Ilk surumde gercek SMS/e-posta servis bilgileri yoksa bunlar mock adapter ile calismalidir. Mock servisler gercek entegrasyon gibi gosterilmemeli, gelistirme modu oldugu acikca belirtilmelidir.

KVKK aydinlatmasi, teklif amaciyla iletisim izni ve pazarlama izni birbirinden ayrilmalidir. Pazarlama izni zorunlu olmamalidir.

Onay kayitlarinda su bilgiler tutulmalidir:

- Onay turu
- Onay metni
- Metin versiyonu
- Onay zamani
- IP bilgisi
- User agent
- Geri cekme zamani

Veri silme, veri talebi, pazarlama izni iptali ve veri saklama suresi altyapisi planlanmalidir.

## Yonetim Paneli

Kings Auto firma sahibi ve calisanlari icin genel web sitesinden ayri, guvenli giris ekranina sahip bir yonetim paneli planla.

Roller:

- OWNER: tum sistem
- MANAGER: tum basvurular, raporlar, calisan performansi
- SALES_REP: atanmis basvurular
- EXPERT: ekspertiz ve arac inceleme alanlari
- VIEWER: sadece okuma

Ana ekranda su metrikler bulunmalidir:

- Bugun gelen basvurular
- Dun gelen basvurular
- Bu hafta gelen basvurular
- Aranmamis musteriler
- Dogrulanmis telefonlar
- Dogrulanmamis basvurular
- Randevu verilenler
- Ekspertiz bekleyenler
- Teklif verilenler
- Satin alinan araclar
- Olumsuz sonuclanan basvurular
- Ortalama teklif tutari
- Basvuru kaynaklari
- Calisan performansi
- Basvurudan satin alima donusum orani

Ilk surumde panel verileri belirli araliklarla yenilenen API sorgulari ile canliya yakin gosterilebilir. Ileri surumde WebSocket veya Server-Sent Events icin uygun mimari planlanabilir.

Basvuru asamalari:

- Yeni basvuru
- Aranacak
- Arandi
- Ulasilamadi
- Tekrar aranacak
- Randevu olusturuldu
- Ekspertiz bekleniyor
- Ekspertiz tamamlandi
- Teklif verildi
- Musteri dusunuyor
- Satin alindi
- Olumsuz
- Iptal edildi

Calisanlar yetkilerine gore musteri kaydi goruntuleyebilmeli, gorusme notu ekleyebilmeli, tekrar aranma tarihi belirleyebilmeli, randevu olusturabilmeli, teklif girebilmeli ve basvuru durumunu degistirebilmelidir.

Her degisiklik denetim kaydina yazilmalidir:

- Islemi yapan calisan
- Islem zamani
- Onceki deger
- Yeni deger
- IP
- Oturum bilgisi

## Raporlama

Yonetim paneli verileri canliya yakin gosterilmelidir. Ek olarak her sabah onceki gunun ozetini firma sahibine sunan zamanlanmis rapor gorevi planlanmalidir.

E-posta raporunda tum musteri telefonlari acik paylasilmamali, guvenli yonetim paneline yonlendiren baglanti kullanilmalidir.

## Tasarim

Kings Auto icin premium, kurumsal ve teknolojik bir otomotiv tasarimi planla.

Tasarim dili:

- Premium siyah
- Kirik beyaz
- Koyu antrasit
- Kontrollu metalik altin vurgu
- Buyuk ve net tipografi
- Kaliteli otomotiv gorselleri
- Mobil oncelikli tasarim
- Sade formlar
- Tutarlı ikon sistemi
- Guven veren fiyatlandirma ekranlari

Animasyonlarda Framer Motion kullanilabilir. Animasyonlar performansi dusurmemeli; mobilde agir 3D animasyonlardan ve buyuk video dosyalarindan kacinilmalidir.

## Teknik Tercihler

Tercih edilen teknolojiler:

Frontend:

- Next.js
- React
- TypeScript
- Tailwind CSS
- Framer Motion
- React Hook Form
- Zod

Ana backend:

- NestJS
- TypeScript
- REST API

Fiyat analizi:

- Ilk surumde backend icinde kural tabanli servis
- Ileride Python, FastAPI, Pandas ve Scikit-learn

Veri:

- PostgreSQL
- Prisma ORM
- Redis ve BullMQ ileriki asamada veya ihtiyac kesinlesince

Dosyalar:

- Ilk surumde local/private adapter
- Production icin S3 uyumlu obje depolama adapteri

Dagitim:

- Docker
- Ortam degiskenleri
- Development, staging ve production ayrimi

Projeyi ilk asamada gereksiz mikroservislere bolme. Moduler ve buyutulebilir bir ana backend kur. Piyasa verisi toplama ve fiyat analizi servislerini ileride ayrilabilecek sekilde tasarla.

## Guvenlik

En az su guvenlik onlemlerini planla:

- Guvenli kimlik dogrulama
- Admin panelinde iki faktor altyapisi
- Rol tabanli yetkilendirme
- Guvenli parola hash sistemi
- HTTP-only ve secure cookie
- CSRF, XSS ve SQL injection korumasi
- API rate limiting
- Bot ve spam korumasi
- Guvenli dosya yukleme
- Hassas bilgilerin loglara yazilmamasi
- Telefon/e-posta maskeleme
- Ortam degiskenlerinin kaynak koda eklenmemesi
- Denetim kayitlari
- Oturum suresi ve cihaz yonetimi
- Yedekleme altyapisi
- Veri saklama ve silme politikasi
- KVKK talep yonetimi

## Istenen Cikti

Bu asamada bana su basliklarla detayli ama uygulanabilir bir plan sun:

1. MVP kapsam onerisi
2. MVP disinda birakilacak ozellikler
3. Karar gerektiren noktalar
4. Proje mimarisi
5. Kullanici akislari
6. Sayfa listesi
7. Yonetim paneli ekranlari
8. Veritabani taslagi
9. Fiyatlandirma mantigi
10. Guvenlik plani
11. Kullanilacak servisler ve mock/gercek entegrasyon ayrimi
12. Gelistirme asamalari
13. Ilk kodlama asamasi icin net gorev listesi
14. Benden istenen eksik bilgiler

Plan bitmeden kodlamaya baslama.

---

# Prompt 2: Onaylanan MVP'ye Gore Kodlama

KINGS AUTO | MVP GELISTIRME ASAMASI

Bir onceki asamada olusturulan mimari ve MVP planini temel alarak kodlamaya basla.

Oncelik: Gorsel demo degil, calisan ve genisletilebilir temel sistem.

## Ilk Asamada Beklenenler

1. Mevcut proje dosyalarini incele.
2. Proje yoksa uygun klasor ve dosya mimarisini olustur.
3. Next.js frontend, NestJS backend ve PostgreSQL/Prisma odakli temel mimariyi kur.
4. Gercek entegrasyon bilgileri olmayan servisler icin adapter/interface ve guvenli mock servis olustur.
5. Ana sayfa ve "Aracimin Degerini Ogren" akisini baslat.
6. Adim adim ilerleyen arac degerleme formunu kur.
7. Form verilerini tarayicida gecici sakla.
8. Marka/model bagimli secim yapisini seed veri ile calistir.
9. Hasar, boya ve degisen bilgileri icin responsive SVG tabanli arac semasi olustur.
10. Fotograf yukleme icin guvenli mimari ve mock/local adapter kur.
11. Kural tabanli ilk fiyatlandirma servisini olustur.
12. Kullaniciya kesin fiyat degil fiyat araligi goster.
13. Telefon/e-posta dogrulama icin mock adapter kur.
14. Admin giris ve yonetim paneli iskeletini olustur.
15. Basvurularin listelenmesi, durum degisimi, not ekleme, randevu ve teklif alanlari icin temel CRUD yapisini kur.
16. Rol bazli yetkilendirme modelini temel seviyede uygula.
17. Denetim kaydi altyapisini baslat.

## Uygulama Kurallari

- Kodlamaya baslamadan once repo yapisini incele.
- Mevcut dosyalari gereksiz yere silme veya bozma.
- Her onemli asamadan sonra projeyi calistir.
- TypeScript, lint ve build hatalarini kontrol et.
- Form dogrulamalarini Zod ile yap.
- API veri sozlesmelerini tutarli tut.
- Ortam degiskenleri icin `.env.example` olustur.
- Gercek SMS, e-posta, S3 veya piyasa verisi entegrasyonu yoksa bunlari gercek gibi gosterme.
- Mock servislerin gelistirme amacli oldugunu acikca belirt.
- Fiyatlandirma katsayilarini kodun icine daginik gommek yerine yonetilebilir yapida tut.
- Guvenlik, KVKK, izin kayitlari ve audit log mimarisini en bastan dusun.

## Test ve Kontrol

Her asama sonunda:

- TypeScript kontrolu yap.
- Lint calistir.
- Build al.
- API endpointlerini test et.
- Form dogrulamalarini test et.
- Mobil responsive gorunumu kontrol et.
- Yetkilendirme aciklarini gozden gecir.
- Loading, hata ve bos durum ekranlarini ekle.

## Raporlama

Her asamanin sonunda kisa rapor ver:

- Yapilanlar
- Kontrol edilenler
- Bulunan hata veya riskler
- Sıradaki islem

Eger karar gerektiren yeni bir konu cikarsa kodlamayi durdurup net sekilde sor.

import Link from "next/link";

const sections = [
  {
    title: "Veri sorumlusu",
    text: "Kişisel verileriniz, İstanbul İstoç merkezli KING MOTORS tarafından veri sorumlusu sıfatıyla işlenmektedir."
  },
  {
    title: "İşlenen kişisel veriler",
    text: "Ad, soyad, telefon, şehir, araç marka/model/yıl/kilometre/hasar/donanım bilgileri ve kullanıcı tarafından yüklenen araç fotoğrafları işlenebilir."
  },
  {
    title: "İşleme amaçları",
    text: "Araç değerleme talebinin alınması, ön teklif aralığının oluşturulması, satış danışmanı iletişimi, randevu ve ekspertiz planlaması, müşteri ilişkileri takibi ve yasal yükümlülüklerin yerine getirilmesi amaçlarıyla işlenir."
  },
  {
    title: "Toplama yöntemi ve hukuki sebep",
    text: "Veriler; web sitesi formları, doğrulama adımları, yüklenen görseller ve iletişim kanalları üzerinden elektronik ortamda toplanır. KVKK kapsamında sözleşmenin kurulması/ifası, meşru menfaat, hukuki yükümlülük ve gerektiğinde açık rıza hukuki sebeplerine dayanır."
  },
  {
    title: "Aktarım",
    text: "Veriler, hizmetin yürütülmesi için yetkili KING MOTORS çalışanlarıyla, teknik altyapı hizmet sağlayıcılarıyla ve kanunen yetkili kamu kurumlarıyla sınırlı olarak paylaşılabilir."
  },
  {
    title: "İlgili kişi hakları",
    text: "KVKK madde 11 kapsamında kişisel verilerinizin işlenip işlenmediğini öğrenme, bilgi talep etme, düzeltme, silme/yok etme, aktarılan tarafları öğrenme ve kanunda belirtilen diğer haklarınızı kullanabilirsiniz."
  }
];

export default function KvkkPage() {
  return (
    <main className="min-h-screen bg-ink px-4 py-10 text-ivory sm:px-6 lg:px-8">
      <article className="mx-auto max-w-4xl rounded-2xl border border-deepsea/10 bg-white/82 p-6 shadow-[0_22px_70px_rgba(6,25,26,0.10)] sm:p-8">
        <Link href="/" className="text-sm font-semibold text-champagne">
          KING MOTORS
        </Link>
        <h1 className="mt-6 text-4xl font-semibold">KVKK Aydınlatma Metni</h1>
        <p className="mt-4 leading-7 text-ivory/68">
          Bu metin, KING MOTORS web sitesi üzerinden alınan araç değerleme ve iletişim başvurularında kişisel verilerin nasıl işlendiğine ilişkin bilgilendirme amacıyla hazırlanmıştır.
        </p>
        <div className="mt-8 grid gap-4">
          {sections.map((section) => (
            <section key={section.title} className="rounded-xl border border-deepsea/10 bg-white/80 p-5">
              <h2 className="text-lg font-semibold">{section.title}</h2>
              <p className="mt-2 text-sm leading-7 text-ivory/66">{section.text}</p>
            </section>
          ))}
        </div>
        <p className="mt-6 rounded-xl border border-[#0f4e8c]/20 bg-[#0f4e8c]/5 p-4 text-sm leading-6 text-ivory/64">
          Not: Canlı yayına geçmeden önce bu metnin KING MOTORS’un tam ticari unvanı, adresi, iletişim kanalları, saklama süreleri ve operasyonel veri aktarım yapısı doğrultusunda hukuk danışmanı tarafından son kez kontrol edilmesi önerilir.
        </p>
      </article>
    </main>
  );
}

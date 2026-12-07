"use client";

import Link from "next/link";
import { motion } from "framer-motion";
import { ArrowRight, ClipboardCheck, ShieldCheck, Sparkles } from "lucide-react";
import { PageHero } from "@/components/site/PageHero";

const services = [
  { title: "Araç değerleme", text: "Araç bilgileri ve mevcut sistem desteği doğrultusunda ön değerleme süreci yürütülür.", icon: Sparkles },
  { title: "Profesyonel ekspertiz", text: "Aracın durumu ve beyan edilen bilgiler uzman incelemesiyle değerlendirilir.", icon: ClipboardCheck },
  { title: "Satış süreci", text: "Değerleme sonrasındaki görüşme ve işlemler planlı, açık bir iletişimle ilerletilir.", icon: ShieldCheck }
];

const principles = ["Araç ve başvuru bilgilerinin dikkatle değerlendirilmesi", "Ön değerleme ile kesin alım teklifinin açık biçimde ayrılması", "Sürecin her aşamasında anlaşılır ve doğrudan iletişim"];

export default function AboutPage() {
  return (
    <main className="min-h-screen bg-white text-[#172323]">
      <PageHero title="Hakkımızda" description="Otomotivde güven, değerlemede şeffaflık." imageSrc="/images/hero-about.webp" imagePosition="68% center" mobileImagePosition="73% center" />

      <section className="mx-auto max-w-7xl px-5 py-12 sm:px-8 md:py-16 lg:px-10">
        <motion.div initial={{ opacity: 0, y: 12 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} className="grid gap-8 border-b border-[#dfe5e1] pb-12 md:grid-cols-[0.85fr_1.15fr] md:gap-16 md:pb-16">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[.16em] text-[#16803d]">KING MOTORS · İSTANBUL</p>
            <h2 className="mt-3 max-w-md text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">Araç sahipleri için açık ve takip edilebilir bir süreç.</h2>
          </div>
          <div className="max-w-2xl space-y-4 text-[15px] leading-7 text-[#53615d]">
            <p>KING MOTORS, araç değerleme ve satış başvurularını anlaşılır bir hizmet akışı içinde ele alır. Araç bilgileri ilk değerlendirme için kullanılır; aracın gerçek durumu ise uzman incelemesiyle netleştirilir.</p>
            <p>Müşteri iletişimini sürecin temel parçası olarak görüyoruz. Ön değerleme, ekspertiz ve satış adımlarını birbirinden ayırıyor; her aşamada hangi değerlendirmenin yapıldığını açıkça aktarıyoruz.</p>
          </div>
        </motion.div>

        <section className="py-12 md:py-16" aria-labelledby="services-heading">
          <div className="mb-6 flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[.16em] text-[#16803d]">Hizmet anlayışımız</p>
              <h2 id="services-heading" className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">Değerlemeden satış sürecine</h2>
            </div>
          </div>
          <div className="grid border-y border-[#dfe5e1] md:grid-cols-3 md:divide-x md:divide-[#dfe5e1]">
            {services.map(({ title, text, icon: Icon }, index) => (
              <motion.article key={title} initial={{ opacity: 0, y: 10 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ delay: index * 0.06 }} className="border-b border-[#dfe5e1] py-6 md:border-b-0 md:px-6 md:py-7 md:first:pl-0 md:last:pr-0">
                <Icon className="h-5 w-5 text-[#16803d]" strokeWidth={1.7} />
                <h3 className="mt-4 text-lg font-semibold">{title}</h3>
                <p className="mt-2 text-sm leading-6 text-[#5c6965]">{text}</p>
              </motion.article>
            ))}
          </div>
        </section>

        <section className="grid gap-8 border-t border-[#dfe5e1] py-12 md:grid-cols-[0.85fr_1.15fr] md:gap-16 md:py-14" aria-labelledby="principles-heading">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[.16em] text-[#16803d]">Çalışma prensipleri</p>
            <h2 id="principles-heading" className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">Güven, açıklık ve özen</h2>
          </div>
          <ul className="divide-y divide-[#e6ebe8] border-y border-[#e6ebe8]">
            {principles.map((principle, index) => <li key={principle} className="flex gap-4 py-4 text-sm leading-6 text-[#53615d]"><span className="font-semibold tabular-nums text-[#16803d]">0{index + 1}</span><span>{principle}</span></li>)}
          </ul>
        </section>

        <div className="flex flex-col gap-4 border-t border-[#dfe5e1] pt-8 sm:flex-row">
          <Link href="/arac-degerleme" className="inline-flex min-h-11 items-center justify-center gap-2 bg-[#176b35] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#105329]">Araç değerlemeye başla <ArrowRight className="h-4 w-4" /></Link>
          <Link href="/iletisim" className="inline-flex min-h-11 items-center justify-center gap-2 border border-[#cbd5cf] px-5 text-sm font-semibold text-[#25332e] transition-colors hover:border-[#16803d] hover:text-[#176b35]">İletişime geç <ArrowRight className="h-4 w-4" /></Link>
        </div>
      </section>
    </main>
  );
}

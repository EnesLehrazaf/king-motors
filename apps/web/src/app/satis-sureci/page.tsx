"use client";

import Link from "next/link";
import { motion } from "framer-motion";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/Button";
import { PageHero } from "@/components/site/PageHero";

const steps = [
  ["Araç bilgilerini paylaşın", "Marka, model, kilometre, araç geçmişi ve donanım bilgilerini başvuru formuna girin."],
  ["Ön değerlemeyi inceleyin", "Uygun teknik ve model desteği bulunduğunda sistem bir ön değer aralığı sunar. Bu aralık kesin satın alma teklifi değildir."],
  ["Uzman incelemesi ve ekspertiz", "Başvurudaki bilgiler ve aracın mevcut durumu uzman ekip tarafından değerlendirilir."],
  ["Kesin teklif değerlendirmesi", "Araç incelemesi sonrasında satın alma koşulları ve kesin teklif karşılıklı olarak değerlendirilir."],
  ["Satış işlemlerini tamamlayın", "Teklif kabul edilirse gerekli satış işlemleri tarafların mutabık kaldığı koşullarla tamamlanır."]
] as const;

export default function SalesProcessPage() {
  return (
    <main className="min-h-screen bg-white text-[#172323]">
      <PageHero title="Satış Süreci" description="Aracınızın değerinden satışına, her adımda profesyonel yaklaşım." imageSrc="/images/hero-sales.webp" imagePosition="57% center" mobileImagePosition="62% center" />

      <section className="mx-auto max-w-7xl px-5 py-12 sm:px-8 md:py-16 lg:px-10">
        <div className="grid gap-8 border-b border-[#dfe5e1] pb-9 md:grid-cols-[0.8fr_1.2fr] md:gap-16">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[.16em] text-[#16803d]">Nasıl ilerliyor?</p>
            <h2 className="mt-3 max-w-md text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">Her aşamada ne bekleyeceğinizi bilin.</h2>
          </div>
          <p className="max-w-2xl text-[15px] leading-7 text-[#53615d]">Başvurudan satış işlemlerine kadar süreç; araç bilgilerinin alınması, ön değerlendirme, uzman incelemesi ve teklif görüşmesinden oluşur. Kesin alım fiyatı araç incelendikten sonra belirlenir.</p>
        </div>

        <ol className="mt-2 divide-y divide-[#dfe5e1]">
          {steps.map(([title, description], index) => (
            <motion.li key={title} initial={{ opacity: 0, y: 8 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ delay: index * 0.04 }} className="grid gap-3 py-6 sm:grid-cols-[72px_0.8fr_1.2fr] sm:items-start sm:gap-6 md:py-7">
              <span className="text-sm font-semibold tabular-nums text-[#16803d]">0{index + 1}</span>
              <h3 className="text-lg font-semibold tracking-tight">{title}</h3>
              <p className="max-w-2xl text-sm leading-6 text-[#5c6965]">{description}</p>
            </motion.li>
          ))}
        </ol>

        <div className="mt-8 flex flex-col gap-4 border-t border-[#dfe5e1] pt-7 sm:flex-row sm:items-center sm:justify-between">
          <p className="max-w-2xl text-sm leading-6 text-[#65716d]">Ön değerleme bilgilendirme amaçlıdır. Satın alma kararı ve teklif, araç incelemesi sonrasında ayrıca değerlendirilir.</p>
          <Link href="/arac-degerleme" className="shrink-0"><Button>Araç değerlemeye başla <ArrowRight className="h-4 w-4" /></Button></Link>
        </div>
      </section>
    </main>
  );
}

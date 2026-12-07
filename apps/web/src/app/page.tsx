"use client";

import Image from "next/image";
import Link from "next/link";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowRight, MessageCircle } from "lucide-react";
import { HomeSections } from "@/components/home/HomeSections";

const whatsappHref = `https://wa.me/905476673737?text=${encodeURIComponent(
  "Merhaba KING MOTORS, aracım hakkında bilgi almak istiyorum."
)}`;

export default function HomePage() {
  const reduceMotion = useReducedMotion();

  return (
    <main className="min-h-screen bg-[#111315] text-white">
      <section className="relative isolate h-[640px] overflow-hidden bg-[#111315] lg:h-[620px]">
        <motion.div
          aria-hidden="true"
          initial={reduceMotion ? false : { opacity: 0, scale: 1.035 }}
          animate={reduceMotion ? undefined : { opacity: 1, scale: 1 }}
          transition={{ duration: 1.1, ease: "easeOut" }}
          className="absolute inset-y-0 right-0 w-full lg:w-[62%]"
        >
          <Image
            src="/images/homepage/hero-mercedes-amg-gt.jpg"
            alt="Koyu stüdyo ortamında yandan görünen siyah Mercedes-AMG GT"
            fill
            priority
            className="object-contain object-right"
            sizes="(max-width: 1024px) 100vw, 62vw"
          />
        </motion.div>
        <div aria-hidden="true" className="absolute inset-0 bg-[linear-gradient(90deg,#111315_0%,#111315_35%,rgba(17,19,21,0.92)_48%,rgba(17,19,21,0.32)_73%,rgba(17,19,21,0.08)_100%)] max-lg:bg-[linear-gradient(90deg,rgba(17,19,21,0.94)_0%,rgba(17,19,21,0.80)_48%,rgba(17,19,21,0.55)_100%)]" />

        <div className="relative mx-auto flex h-full max-w-7xl items-center px-5 sm:px-8 lg:px-10">
          <div className="max-w-[570px]">
            <motion.h1
              initial={reduceMotion ? false : { opacity: 0, y: 18 }}
              animate={reduceMotion ? undefined : { opacity: 1, y: 0 }}
              transition={{ duration: 0.7, ease: "easeOut" }}
              className="text-[clamp(2.8rem,5.2vw,4.5rem)] font-semibold leading-[1.08] tracking-[-0.045em]"
            >
              <span className="block">Aracınızın değeri.</span>
              <span className="block text-white/75">Satışın yeni standardı.</span>
            </motion.h1>

            <motion.p
              initial={reduceMotion ? false : { opacity: 0, y: 14 }}
              animate={reduceMotion ? undefined : { opacity: 1, y: 0 }}
              transition={{ delay: 0.14, duration: 0.6 }}
              className="mt-6 max-w-[490px] text-base leading-7 text-white/70 sm:text-lg sm:leading-8"
            >
              Teknoloji destekli araç değerleme, profesyonel ekspertiz ve şeffaf satış süreci.
            </motion.p>

            <motion.div
              initial={reduceMotion ? false : { opacity: 0, y: 14 }}
              animate={reduceMotion ? undefined : { opacity: 1, y: 0 }}
              transition={{ delay: 0.26, duration: 0.6 }}
              className="mt-8 flex flex-col gap-3 sm:flex-row"
            >
              <Link
                href="/arac-degerleme"
                className="group inline-flex min-h-12 items-center justify-center gap-3 rounded-sm bg-white px-6 text-sm font-semibold text-[#111315] transition duration-200 hover:-translate-y-0.5 hover:bg-white/90"
              >
                Aracımın Değerini Öğren
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
              </Link>
              <a
                href={whatsappHref}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-12 items-center justify-center gap-3 rounded-sm border border-white/55 bg-transparent px-6 text-sm font-semibold text-white transition duration-200 hover:-translate-y-0.5 hover:bg-white/10"
              >
                <MessageCircle className="h-4 w-4" />
                WhatsApp ile Görüş
              </a>
            </motion.div>
          </div>
        </div>
      </section>
      <HomeSections />
    </main>
  );
}

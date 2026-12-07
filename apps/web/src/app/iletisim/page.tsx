"use client";

import Link from "next/link";
import { motion } from "framer-motion";
import { ArrowRight, Instagram, MapPin, MessageCircle, Navigation, Phone } from "lucide-react";
import { PageHero } from "@/components/site/PageHero";

const whatsappHref = `https://wa.me/905476673737?text=${encodeURIComponent(
  "Merhaba KING MOTORS, aracım hakkında bilgi almak istiyorum."
)}`;
const mapHref = "https://www.google.com/maps/search/?api=1&query=%C4%B0sto%C3%A7+Oto+Ticaret+Merkezi+L2+Blok+No%3A44";

const contacts = [
  { label: "Telefon", value: "0539 818 32 39", href: "tel:+905398183239", icon: Phone },
  { label: "Santral", value: "0212 659 58 58", href: "tel:+902126595858", icon: Phone },
  { label: "WhatsApp", value: "0547 667 37 37", href: whatsappHref, icon: MessageCircle, external: true },
  { label: "Instagram", value: "@kingmotorsistanbul", href: "https://instagram.com/kingmotorsistanbul", icon: Instagram, external: true }
];

export default function ContactPage() {
  return (
    <main className="min-h-screen bg-white text-[#172323]">
      <PageHero title="İletişim" description="Araç değerleme ve satış işlemleriniz için yanınızdayız." imageSrc="/images/hero-contact.webp" imagePosition="62% center" mobileImagePosition="67% center" />

      <section className="mx-auto max-w-7xl px-5 py-12 sm:px-8 md:py-16 lg:px-10">
        <div className="grid gap-10 lg:grid-cols-[0.9fr_1.1fr] lg:gap-20">
          <motion.div initial={{ opacity: 0, y: 10 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }}>
            <p className="text-xs font-semibold uppercase tracking-[.16em] text-[#16803d]">KING MOTORS · İSTANBUL</p>
            <h2 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">Bize ulaşın</h2>
            <p className="mt-4 max-w-md text-[15px] leading-7 text-[#586661]">Araç değerleme veya satış süreciyle ilgili sorularınız için telefon, WhatsApp ya da sosyal medya üzerinden iletişime geçebilirsiniz.</p>

            <div className="mt-8 border-y border-[#dfe5e1]">
              <p className="py-4 text-xs font-semibold uppercase tracking-[.14em] text-[#75817d]">İletişim kanalları</p>
              <div className="divide-y divide-[#e7ece9]">
                {contacts.map(({ label, value, href, icon: Icon, external }) => (
                  <a key={label} href={href} target={external ? "_blank" : undefined} rel={external ? "noreferrer" : undefined} className="group flex items-center gap-4 py-4 transition-colors hover:text-[#176b35]">
                    <Icon className="h-[18px] w-[18px] shrink-0 text-[#16803d]" strokeWidth={1.7} />
                    <span className="flex-1"><span className="block text-xs text-[#77837e]">{label}</span><span className="mt-0.5 block text-sm font-medium text-[#25332e] group-hover:text-[#176b35]">{value}</span></span>
                    <ArrowRight className="h-4 w-4 text-[#9aa49f] transition-transform group-hover:translate-x-1 group-hover:text-[#176b35]" />
                  </a>
                ))}
              </div>
            </div>
          </motion.div>

          <motion.div initial={{ opacity: 0, y: 10 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ delay: 0.08 }} className="flex flex-col justify-between border-t border-[#dfe5e1] py-6 sm:py-8 lg:border-l lg:border-t-0 lg:py-0 lg:pl-10">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[.16em] text-[#16803d]">Adres</p>
              <MapPin className="mt-7 h-6 w-6 text-[#16803d]" strokeWidth={1.6} />
              <h2 className="mt-4 text-2xl font-semibold tracking-tight">İstoç Oto Ticaret Merkezi</h2>
              <p className="mt-2 text-base text-[#586661]">L2 Blok No:44<br />İstanbul</p>
            </div>
            <div className="mt-8 flex flex-col gap-4 sm:flex-row">
              <a href={mapHref} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center justify-center gap-2 bg-[#176b35] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#105329]">
                <Navigation className="h-4 w-4" /> Yol tarifi al <ArrowRight className="h-4 w-4" />
              </a>
              <Link href="/arac-degerleme" className="inline-flex min-h-11 items-center justify-center gap-2 border border-[#cbd5cf] px-5 text-sm font-semibold text-[#25332e] transition-colors hover:border-[#16803d] hover:text-[#176b35]">
                Araç değerlemeye geç <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </motion.div>
        </div>
      </section>
    </main>
  );
}

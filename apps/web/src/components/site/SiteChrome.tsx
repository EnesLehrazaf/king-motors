"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { Instagram, MapPin, Menu, MessageCircle, Phone, X } from "lucide-react";
import { useState } from "react";
import { BrandEmblem } from "@/components/BrandEmblem";

const navItems = [
  { href: "/", label: "Ana Sayfa" },
  { href: "/arac-degerleme", label: "Aracımın Değeri" },
  { href: "/satis-sureci", label: "Satış Süreci" },
  { href: "/hakkimizda", label: "Hakkımızda" },
  { href: "/iletisim", label: "İletişim" }
];

const whatsappHref = `https://wa.me/905476673737?text=${encodeURIComponent(
  "Merhaba KING MOTORS, aracım hakkında bilgi almak istiyorum."
)}`;

export function SiteChrome({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const isAdmin = pathname?.startsWith("/admin");

  if (isAdmin) return <>{children}</>;

  return (
    <>
      <header className="sticky top-0 z-50 border-b border-[#06191A]/10 bg-[#eef5f2] text-[#06191A] shadow-[0_12px_36px_rgba(6,25,26,0.12)] backdrop-blur-xl">
        <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(90deg,rgba(255,255,255,0.94),rgba(238,245,242,0.98),rgba(255,255,255,0.9))]" />
        <div className="relative mx-auto flex h-[86px] max-w-7xl items-center justify-between px-4 py-3 sm:px-6 lg:px-8">
          <Link href="/" className="flex min-w-0 items-center gap-2.5" aria-label="KING MOTORS ana sayfa">
            <BrandEmblem tone="onLight" width={38} height={46} priority />
            <span className="flex min-w-0 flex-col leading-none">
              <strong className="whitespace-nowrap text-[13px] font-black tracking-[.035em] text-[#071a19] sm:text-[15px]">KING MOTORS</strong>
              <span className="mt-1 text-[9px] font-bold tracking-[.17em] text-[#b61f2b] sm:text-[10px]">İSTANBUL</span>
            </span>
          </Link>

          <nav className="hidden items-center gap-7 lg:flex" aria-label="Ana menü">
            {navItems.map((item) => {
              const active = item.href === "/" ? pathname === "/" : pathname?.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className="group relative px-1 py-3 text-sm font-semibold text-[#06191A] transition duration-200 hover:-translate-y-0.5"
                >
                  <span className="relative z-10">{item.label}</span>
                  <span className="absolute inset-x-0 bottom-1 h-px origin-left scale-x-0 bg-[linear-gradient(90deg,#0f8c27,#0f4e8c)] opacity-70 transition duration-300 group-hover:scale-x-100" />
                  <span className="absolute inset-x-[-10px] bottom-0 top-1 rounded-full bg-[radial-gradient(circle,rgba(15,140,39,0.12),transparent_68%)] opacity-0 blur-md transition duration-300 group-hover:opacity-100" />
                  {active && (
                    <motion.span
                      layoutId="nav-active-line"
                      className="absolute inset-x-0 bottom-1 h-[2px] rounded-full bg-[linear-gradient(90deg,#0f8c27,#0f4e8c)] shadow-[0_0_18px_rgba(15,78,140,0.34)]"
                      transition={{ type: "spring", stiffness: 420, damping: 34 }}
                    />
                  )}
                </Link>
              );
            })}
          </nav>

          <div className="hidden items-center gap-3 lg:flex">
            <Link
              href="/arac-degerleme"
              className="inline-flex min-h-11 items-center rounded-md bg-[linear-gradient(135deg,#0f8c27,#0f4e8c)] px-5 text-sm font-semibold text-white shadow-[0_14px_34px_rgba(15,78,140,0.22)] transition hover:-translate-y-0.5"
            >
              Değerini Öğren
            </Link>
          </div>

          <button
            type="button"
            onClick={() => setOpen((value) => !value)}
            className="grid h-11 w-11 place-items-center rounded-md border border-[#06191A]/10 bg-white/70 text-[#06191A] lg:hidden"
            aria-label={open ? "Menüyü kapat" : "Menüyü aç"}
            aria-expanded={open}
          >
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>

        <AnimatePresence>
          {open && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              className="overflow-hidden border-t border-[#06191A]/10 bg-[#eef5f2] lg:hidden"
            >
              <div className="mx-auto grid max-w-7xl gap-2 px-4 py-4 sm:px-6">
                {navItems.map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setOpen(false)}
                    className="relative rounded-md px-3 py-3 text-sm font-semibold text-[#06191A] hover:bg-white/50"
                  >
                    {item.label}
                    <span className="absolute bottom-2 left-3 h-px w-10 bg-[linear-gradient(90deg,#0f8c27,#0f4e8c)]" />
                  </Link>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </header>

      {children}

      <a
        href={whatsappHref}
        target="_blank"
        rel="noreferrer"
        aria-label="WhatsApp üzerinden iletişime geç"
        className="fixed bottom-5 right-5 z-50 inline-flex h-14 w-14 items-center justify-center rounded-full bg-[linear-gradient(135deg,#0f8c27,#0f4e8c)] text-white shadow-[0_18px_42px_rgba(15,78,140,0.32)] transition hover:-translate-y-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#06191A]"
      >
        <MessageCircle className="h-6 w-6" />
      </a>

      <footer className="site-footer">
        <div className="site-footer-main">
          <div className="site-footer-brand">
            <Link href="/" className="site-footer-brand-link" aria-label="KING MOTORS ana sayfa">
              <BrandEmblem tone="onDark" width={38} height={46} />
              <span className="site-footer-brand-name">
                <strong>KING MOTORS</strong>
                <span>İSTANBUL</span>
              </span>
            </Link>
            <p className="site-footer-description">
              Araç değerleme, ekspertiz ve satış süreçlerinde araç sahiplerine şeffaf ve planlı bir deneyim sunar.
            </p>
          </div>

          <FooterLinkColumn title="Kurumsal" links={[
            ["Ana Sayfa", "/"], ["Hakkımızda", "/hakkimizda"], ["Satış Süreci", "/satis-sureci"], ["İletişim", "/iletisim"]
          ]} />

          <FooterLinkColumn title="Hizmetler ve yasal bilgiler" links={[
            ["Araç Değerleme", "/arac-degerleme"], ["KVKK Aydınlatma Metni", "/kvkk-aydinlatma"]
          ]} />

          <div>
            <h2 className="site-footer-heading">İletişim</h2>
            <div className="site-footer-links site-footer-contact">
              <a href="tel:+905398183239"><Phone aria-hidden="true" />0539 818 32 39</a>
              <a href="tel:+902126595858"><Phone aria-hidden="true" />Santral: 0212 659 58 58</a>
              <a href="https://wa.me/905476673737" target="_blank" rel="noreferrer"><MessageCircle aria-hidden="true" />WhatsApp: 0547 667 37 37</a>
              <a href="https://maps.google.com/?q=%C4%B0sto%C3%A7+Oto+Ticaret+Merkezi+L2+Blok+No%3A44" target="_blank" rel="noreferrer"><MapPin aria-hidden="true" /><span>İstoç Oto Ticaret Merkezi L2 Blok No:44</span></a>
              <a href="https://instagram.com/kingmotorsistanbul" target="_blank" rel="noreferrer"><Instagram aria-hidden="true" />@kingmotorsistanbul</a>
            </div>
          </div>
        </div>
        <div className="site-footer-bottom">
          <p>© 2026 KING MOTORS İstanbul. Tüm hakları saklıdır.</p>
          <p className="site-footer-credit">Tasarım ve Yazılım: <a href="https://kodhanem.com" target="_blank" rel="noreferrer">KodhanemTech</a></p>
        </div>
      </footer>
    </>
  );
}

function FooterLinkColumn({ title, links }: { title: string; links: Array<[string, string]> }) {
  return (
    <div>
      <h2 className="site-footer-heading">{title}</h2>
      <nav className="site-footer-links" aria-label={title}>
        {links.map(([label, href]) => <Link key={href} href={href}>{label}</Link>)}
      </nav>
    </div>
  );
}

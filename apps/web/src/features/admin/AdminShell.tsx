"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Activity, BarChart3, Boxes, BriefcaseBusiness, CarFront, ChevronLeft, ChevronRight, ClipboardList, LogOut, Menu, Moon, Sun, Users, X } from "lucide-react";
import { logoutAdmin, type AdminUser } from "@/lib/api";
import { BrandEmblem } from "@/components/BrandEmblem";

type Props = { user: AdminUser; pendingReviews: number | null; children: ReactNode };
const entries = [
  { href: "/admin", label: "Genel bakış", icon: BarChart3, roles: ["OWNER", "MANAGER", "SALES_REP", "EXPERT"] },
  { href: "/admin/basvurular", label: "Başvurular", icon: ClipboardList, roles: ["OWNER", "MANAGER", "SALES_REP", "EXPERT"] },
  { href: "/admin/piyasa", label: "Piyasa verisi", icon: BriefcaseBusiness, roles: ["OWNER", "MANAGER"] },
  { href: "/admin/katalog", label: "Araç kataloğu", icon: CarFront, roles: ["OWNER", "MANAGER", "EXPERT"] },
  { href: "/admin/modeller", label: "ML modelleri", icon: Boxes, roles: ["OWNER", "MANAGER"] },
  { href: "/admin/politikalar", label: "Ticari politikalar", icon: Activity, roles: ["OWNER", "MANAGER"] },
  { href: "/admin/kullanicilar", label: "Kullanıcılar", icon: Users, roles: ["OWNER"] },
  { href: "/admin/sistem", label: "Sistem sağlığı", icon: Activity, roles: ["OWNER", "MANAGER"] }
];

export function AdminShell({ user, pendingReviews, children }: Props) {
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [dark, setDark] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  useEffect(() => { setDark(localStorage.getItem("ka-admin-theme") === "dark"); }, []);
  useEffect(() => { document.documentElement.dataset.adminTheme = dark ? "dark" : "light"; localStorage.setItem("ka-admin-theme", dark ? "dark" : "light"); }, [dark]);
  useEffect(() => { window.scrollTo({ top: 0, left: 0, behavior: "instant" }); }, [pathname]);
  const visibleEntries = entries.filter((entry) => user.roles.some((role) => entry.roles.includes(role)));
  async function logout() { if (loggingOut) return; setLoggingOut(true); try { await logoutAdmin(); } finally { router.replace("/admin/giris"); router.refresh(); } }
  return <div className="admin-frame min-h-screen bg-[#f3f6f4] text-[#14231e]">
    {mobileOpen && <button aria-label="Menüyü kapat" onClick={() => setMobileOpen(false)} className="fixed inset-0 z-40 bg-black/40 lg:hidden" />}
    <aside className={`admin-sidebar fixed inset-y-0 left-0 z-50 flex flex-col border-r border-black/5 bg-[#071a19] text-white transition-all ${mobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"} ${collapsed ? "lg:w-[76px]" : "lg:w-[258px]"} w-[258px]`}>
      <div className="flex h-[76px] items-center justify-between border-b border-white/10 px-5">
        <Link href="/admin" className={`flex min-w-0 items-center gap-2.5 ${collapsed ? "lg:justify-center" : ""}`} aria-label="KING MOTORS yönetim ana sayfa">
          <BrandEmblem tone="onDark" width={36} height={44} priority />
          <span className={collapsed ? "lg:hidden" : "flex flex-col leading-none"}><strong className="whitespace-nowrap text-[12px] font-black tracking-[.04em] text-white">KING MOTORS</strong><small className="mt-1 text-[9px] font-semibold tracking-[.16em] text-white/55">YÖNETİM</small></span>
        </Link>
        <button onClick={() => setMobileOpen(false)} className="rounded-lg p-2 text-white/70 hover:bg-white/10 lg:hidden" aria-label="Menüyü kapat"><X size={18}/></button>
        <button onClick={() => setCollapsed(!collapsed)} className="hidden rounded-lg p-2 text-white/70 hover:bg-white/10 lg:block" aria-label={collapsed ? "Menüyü genişlet" : "Menüyü daralt"}>{collapsed ? <ChevronRight size={18}/> : <ChevronLeft size={18}/>}</button>
      </div>
      <div className="px-4 pt-6"><p className={`mb-3 px-3 text-[10px] font-bold uppercase tracking-[.2em] text-white/35 ${collapsed ? "lg:hidden" : ""}`}>Yönetim</p><nav className="grid gap-1">
        {visibleEntries.map(({ href, label, icon: Icon }) => { const active = href === "/admin" ? pathname === href : pathname.startsWith(href); return <Link key={href} href={href} onClick={() => setMobileOpen(false)} title={collapsed ? label : undefined} className={`flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-medium transition ${active ? "bg-[#168b43] text-white shadow-lg shadow-green-950/20" : "text-white/65 hover:bg-white/[.07] hover:text-white"}`}><Icon size={18} className="shrink-0"/><span className={collapsed ? "lg:hidden" : ""}>{label}</span></Link>; })}
      </nav></div>
      <div className={`mt-auto border-t border-white/10 p-4 ${collapsed ? "lg:px-3" : ""}`}><div className={`flex items-center gap-3 rounded-xl bg-white/[.06] p-3 ${collapsed ? "lg:justify-center" : ""}`}><span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#c5a76b] text-xs font-bold text-[#071a19]">{user.firstName.slice(0,1)}{user.lastName.slice(0,1)}</span><div className={collapsed ? "lg:hidden" : "min-w-0"}><p className="truncate text-sm font-semibold">{user.firstName} {user.lastName}</p><p className="truncate text-xs text-white/45">{user.roles.join(" · ")}</p></div></div></div>
    </aside>
    <div className={`min-h-screen transition-[padding] ${collapsed ? "lg:pl-[76px]" : "lg:pl-[258px]"}`}>
      <header className="admin-header sticky top-0 z-30 flex h-[76px] items-center justify-between border-b border-black/5 bg-white/90 px-4 backdrop-blur-xl sm:px-7">
        <div className="flex items-center gap-3"><button onClick={() => setMobileOpen(true)} aria-label="Menüyü aç" className="rounded-xl p-2 hover:bg-black/5 lg:hidden"><Menu size={20}/></button><div><p className="text-[10px] font-bold uppercase tracking-[.18em] text-[#168b43]">KING MOTORS</p><p className="text-sm font-semibold">Yönetim merkezi</p></div></div>
        <div className="flex items-center gap-2"><Link href="/admin/basvurular?review=pending" aria-label="İnceleme bekleyen başvurular" className="relative rounded-xl p-2.5 hover:bg-black/5"><ClipboardList size={18}/>{pendingReviews !== null && pendingReviews > 0 && <span className="absolute right-1 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-[#168b43] px-1 text-[9px] text-white">{pendingReviews > 99 ? "99+" : pendingReviews}</span>}</Link><button onClick={() => setDark(!dark)} aria-label="Temayı değiştir" className="rounded-xl p-2.5 hover:bg-black/5">{dark ? <Sun size={18}/> : <Moon size={18}/>}</button><div className="mx-1 hidden h-8 w-px bg-black/10 sm:block"/><span className="hidden max-w-40 truncate text-sm font-medium sm:block">{user.firstName} {user.lastName}</span><button disabled={loggingOut} onClick={logout} title="Oturumu kapat" className="rounded-xl p-2.5 text-[#68766f] hover:bg-red-50 hover:text-red-700"><LogOut size={18}/></button></div>
      </header>
      <main id="main-content" className="admin-content min-h-[calc(100vh-76px)] px-4 py-6 sm:px-7 lg:px-9">{children}</main>
    </div>
  </div>;
}

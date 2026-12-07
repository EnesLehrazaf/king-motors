"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { adminPost } from "@/lib/api";
import { BrandEmblem } from "@/components/BrandEmblem";

export function AccessTokenForm({ mode }: { mode: "activate" | "reset-password" }) {
  const [token, setToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [complete, setComplete] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const match = window.location.hash.match(/^#token=([A-Za-z0-9_-]{40,64})$/);
    if (match?.[1]) setToken(match[1]);
    window.history.replaceState(null, "", window.location.pathname);
  }, []);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError("");
    if (!token) { setError("Bağlantı belirteci bulunamadı. Yönetici yeni bir bağlantı üretmeli."); return; }
    if (password !== confirmation) { setError("Parolalar eşleşmiyor."); return; }
    setBusy(true);
    try { await adminPost(`/auth/${mode}`, { token, password }); setToken(""); setPassword(""); setConfirmation(""); setComplete(true); }
    catch (e) { setError(e instanceof Error ? e.message : "İşlem tamamlanamadı. Yeni bağlantı isteyin."); }
    finally { setBusy(false); }
  }
  const title = mode === "activate" ? "Hesabını etkinleştir" : "Parolanı yenile";
  return <main className="grid min-h-screen place-items-center bg-ink px-4"><section className="w-full max-w-md rounded-2xl bg-white p-7 shadow-2xl">
    <BrandEmblem tone="onLight" width={40} height={48} className="mb-3" />
    <p className="text-xs font-bold uppercase tracking-[.18em] text-emerald-700">KING MOTORS · Yönetim</p><h1 className="mt-2 text-2xl font-bold text-slate-900">{complete ? "İşlem tamamlandı" : title}</h1>
    {complete ? <><p className="mt-3 text-sm text-slate-600">Güvenli işlem tamamlandı. Hesapla giriş yapabilirsiniz.</p><Link className="admin-button mt-5" href="/admin/giris">Giriş ekranına git</Link></> : <form className="mt-5 space-y-4" onSubmit={submit}>
      <label className="block text-sm font-medium text-slate-700">Yeni parola<input type="password" required minLength={14} maxLength={128} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-slate-900"/><small className="mt-1 block text-xs text-slate-500">En az 14 karakter; büyük/küçük harf, rakam ve özel karakter.</small></label>
      <label className="block text-sm font-medium text-slate-700">Parolayı tekrar gir<input type="password" required minLength={14} maxLength={128} autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-slate-900"/></label>
      {error && <p role="alert" className="admin-alert">{error}</p>}
      <button className="admin-button w-full" disabled={busy || !token}>{busy ? "İşleniyor…" : token ? title : "Etkin bağlantı gerekli"}</button>
    </form>}
  </section></main>;
}

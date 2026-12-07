"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { adminPost } from "@/lib/api";

export function ModelGovernanceActions({ version, canApprove, canActivate }: { version: string; canApprove: boolean; canActivate: boolean }) {
  const router = useRouter();
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  async function run(action: "approve" | "activate") {
    if (!reference.trim()) { setError("İşlem referansı zorunludur."); return; }
    if (action === "activate" && !window.confirm(`${version} aktif ML modelini değiştirecek. Devam edilsin mi?`)) return;
    setBusy(action); setError(""); setMessage("");
    try { await adminPost(`/admin/model/candidates/${encodeURIComponent(version)}/${action}`, { approvalReference: reference.trim() }); setMessage(action === "approve" ? "Aday imzalı olarak onaylandı." : "Aday model aktifleştirildi; çalışma zamanı bütünlüğü doğrulandı."); router.refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : "Model işlemi başarısız."); }
    finally { setBusy(""); }
  }
  return <div className="mt-3 space-y-2">
    {(canApprove || canActivate) && <label className="block text-xs">Yönetici işlem referansı<input value={reference} onChange={(event) => setReference(event.target.value)} maxLength={200} className="mt-1 w-full" placeholder="İnceleme / onay kayıt numarası"/></label>}
    <div className="flex flex-wrap gap-2">{canApprove && <button className="admin-button admin-button-secondary" disabled={!!busy} onClick={() => void run("approve")}>{busy === "approve" ? "İmzalanıyor…" : "Adayı imzalı onayla"}</button>}{canActivate && <button className="admin-button" disabled={!!busy} onClick={() => void run("activate")}>{busy === "activate" ? "Yayınlanıyor…" : "Adayı aktifleştir"}</button>}</div>
    {error && <p role="alert" className="admin-alert">{error}</p>}{message && <p role="status" className="admin-notice">{message}</p>}
  </div>;
}

export function ModelRollbackAction({ available }: { available: boolean }) {
  const router = useRouter();
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  async function rollback() {
    if (!reference.trim()) { setError("İşlem referansı zorunludur."); return; }
    if (!window.confirm("Önceki doğrulanmış model sürümüne dönülecek. Devam edilsin mi?")) return;
    setBusy(true); setError(""); setMessage("");
    try { await adminPost("/admin/model/rollback", { approvalReference: reference.trim() }); setMessage("Model rollback tamamlandı ve bütünlük kontrolünden geçti."); router.refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : "Rollback başarısız."); }
    finally { setBusy(false); }
  }
  if (!available) return null;
  return <div className="admin-card mt-4"><h3 className="font-semibold">Model rollback</h3><p className="mt-1 text-xs text-slate-500">Önceki pointer ve imza doğrulanmadan işlem yapılmaz.</p><div className="mt-3 flex flex-wrap gap-2"><input value={reference} onChange={(event) => setReference(event.target.value)} maxLength={200} aria-label="Rollback onay referansı" placeholder="Onay kayıt numarası"/><button className="admin-button admin-button-muted" disabled={busy} onClick={() => void rollback()}>{busy ? "Geri alınıyor…" : "Önceki modele dön"}</button></div>{error && <p role="alert" className="admin-alert mt-2">{error}</p>}{message && <p role="status" className="admin-notice mt-2">{message}</p>}</div>;
}

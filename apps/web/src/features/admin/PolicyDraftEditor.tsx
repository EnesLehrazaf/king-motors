"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { adminPost } from "@/lib/api";

type DraftPolicy = { policyKey: string; version: number; draftRevision: number; effectiveFrom: string; effectiveTo: string | null; parameters: Record<string, unknown> };

export function PolicyDraftEditor({ policy }: { policy: DraftPolicy }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setMessage("");
    const form = new FormData(event.currentTarget);
    try {
      await adminPost(`/commercial-offers/policies/${encodeURIComponent(policy.policyKey)}/${policy.version}`, {
        expectedRevision: policy.draftRevision,
        effectiveFrom: new Date(`${String(form.get("effectiveFrom"))}T00:00:00+03:00`).toISOString(),
        effectiveTo: null, parameters: JSON.parse(String(form.get("parameters")))
      }, "PATCH");
      setMessage("Taslak güncellendi; kalibrasyon durumu yeniden doğrulanmamış olarak işaretlendi."); router.refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Taslak güncellenemedi."); }
    finally { setBusy(false); }
  }
  return <details className="mt-2 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
    <summary className="cursor-pointer text-sm font-semibold">Taslağı düzenle · r{policy.draftRevision}</summary>
    <form onSubmit={save} className="mt-3 grid gap-3">
      <label className="text-sm">Geçerlilik başlangıcı<input type="date" name="effectiveFrom" required defaultValue={policy.effectiveFrom.slice(0, 10)} className="mt-1 w-full"/></label>
      <label className="text-sm">Maliyet ve politika parametreleri (JSON)<textarea name="parameters" required rows={12} defaultValue={JSON.stringify(policy.parameters, null, 2)} className="mt-1 w-full font-mono text-xs"/></label>
      <button className="admin-button" disabled={busy}>{busy ? "Kaydediliyor…" : "Taslak değişikliğini kaydet"}</button>
      {error && <p role="alert" className="admin-alert">{error}</p>}{message && <p role="status" className="admin-notice">{message}</p>}
    </form>
  </details>;
}

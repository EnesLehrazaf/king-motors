"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { adminPost } from "@/lib/api";

type Source = { key: string; displayName: string; kind: string; accessApproved: boolean; termsReference: string | null };
type ImportRun = { id: string; providerKey: string; inputSha256: string; status: string; receivedCount: number; acceptedCount: number; rejectedCount: number; errorMessage: string | null; startedAt: string; completedAt: string | null };
type Preview = { inputSha256: string; received: number; accepted: number; rejected: number; duplicatesInFile: number; existingListingsToUpdate: number; rejectionReasons: Array<{ row: number; reason: string }>; preview: Array<{ row: number; listingId: string; canonicalCombinationId: string; priceType: string; status: string }> };
const supportedKinds = ["CSV", "JSON", "INTERNAL_SALES", "MANUAL"];
const kindLabels: Record<string, string> = { CSV: "CSV dosyası", JSON: "JSON dosyası", INTERNAL_SALES: "KING MOTORS gerçekleşmiş satış", MANUAL: "Manuel doğrulanmış veri", AUTHORIZED_API: "Yetkili API" };

export function MarketDataManager({ sources, imports, canManageSources }: { sources: Source[]; imports: ImportRun[] | null; canManageSources: boolean }) {
  const router = useRouter();
  const [sourceKey, setSourceKey] = useState("");
  const [providerKey, setProviderKey] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [kind, setKind] = useState("CSV");
  const [termsReference, setTermsReference] = useState("");
  const [approvalEvidence, setApprovalEvidence] = useState("");
  const [accessApproved, setAccessApproved] = useState(false);
  const [format, setFormat] = useState<"CSV" | "JSON">("CSV");
  const [content, setContent] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function registerSource(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setMessage("");
    try {
      await adminPost("/market-data/sources", { key: sourceKey, displayName, kind, termsReference, approvalEvidence, accessApproved });
      setMessage("Kaynak kaydedildi; yetkisi onaylanmadıysa aktarım kapalı kalır.");
      setSourceKey(""); setDisplayName(""); setTermsReference(""); setApprovalEvidence(""); setAccessApproved(false); router.refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Kaynak kaydedilemedi."); }
    finally { setBusy(false); }
  }

  async function readFile(file?: File) {
    setPreview(null); setError(""); setMessage("");
    if (!file) return;
    if (file.size > 2_500_000) { setContent(""); setError("Dosya en fazla 2,5 MB olabilir."); return; }
    const text = await file.text();
    const nextFormat = file.name.toLowerCase().endsWith(".json") ? "JSON" : "CSV";
    setFormat(nextFormat); setContent(text);
  }

  async function makePreview() {
    setBusy(true); setError(""); setMessage(""); setPreview(null);
    try {
      const result = await adminPost<Preview>("/market-data/imports/preview", { providerKey, format, content });
      setPreview(result);
      setMessage("Önizleme üretildi. Aktarım yalnızca bu dosya özeti ve geçerli kayıtlarla yapılabilir.");
    } catch (e) { setError(e instanceof Error ? e.message : "Önizleme hazırlanamadı."); }
    finally { setBusy(false); }
  }

  async function commitImport() {
    if (!preview) return;
    if (!window.confirm(`${preview.accepted} geçerli kaydı ${preview.rejected} reddedilen kayıtla birlikte aktarım raporuna işlemek istiyor musunuz?`)) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const result = await adminPost<{ importRunId: string; accepted: number; rejected: number }>("/market-data/imports", { providerKey, format, content, confirmedSha256: preview.inputSha256 });
      setMessage(`Aktarım tamamlandı. Kabul: ${result.accepted}; reddedilen: ${result.rejected}.`); setPreview(null); router.refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Aktarım başarısız."); }
    finally { setBusy(false); }
  }

  const selectedSource = sources.find((source) => source.key === providerKey);
  return <div className="grid gap-5 xl:grid-cols-2">
    {canManageSources && <section className="admin-card"><div className="admin-section-head"><div><h2>Veri sağlayıcısı tanımla</h2><p>Yetki kararı OWNER tarafından verilir ve denetlenir.</p></div></div>
      <form className="admin-form-grid mt-4" onSubmit={registerSource}>
        <label>Kaynak anahtarı<input required minLength={2} maxLength={80} pattern="[a-z0-9][a-z0-9._-]{1,79}" value={sourceKey} onChange={(e) => setSourceKey(e.target.value.toLowerCase())} placeholder="ornek-kaynak"/></label>
        <label>Görünen ad<input required minLength={2} maxLength={120} value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Sağlayıcı veya kayıt grubu"/></label>
        <label>Kaynak türü<select value={kind} onChange={(e) => setKind(e.target.value)}>{supportedKinds.map((value) => <option key={value} value={value}>{kindLabels[value]}</option>)}</select></label>
        <label>Lisans/kullanım koşulu referansı<input maxLength={512} value={termsReference} onChange={(e) => setTermsReference(e.target.value)} placeholder="Sözleşme, izin veya iç kayıt referansı"/></label>
        <label className="admin-form-wide">Yetki kanıtı<textarea maxLength={512} value={approvalEvidence} onChange={(e) => setApprovalEvidence(e.target.value)} placeholder="Kaynağı kullanma yetkisinin nerede doğrulandığını belirtin."/></label>
        <label className="admin-check admin-form-wide"><input type="checkbox" checked={accessApproved} onChange={(e) => setAccessApproved(e.target.checked)}/> Kullanım hakkını ve koşulları doğruladım; bu kaynak için veri aktarımına yetki veriyorum.</label>
        <button className="admin-button admin-form-wide" disabled={busy}>{busy ? "Kaydediliyor…" : "Kaynağı kaydet"}</button>
      </form>
    </section>}
    <section className="admin-card"><div className="admin-section-head"><div><h2>CSV / JSON aktarım sihirbazı</h2><p>Önce doğrulama, ardından aynı içerik özetiyle aktarım.</p></div></div>
      <div className="admin-form-grid mt-4"><label>Yetkisi doğrulanmış kaynak<select value={providerKey} onChange={(e) => { setProviderKey(e.target.value); setPreview(null); }}><option value="">Kaynak seçin</option>{sources.map((source) => <option key={source.key} value={source.key} disabled={!source.accessApproved || source.kind === "AUTHORIZED_API"}>{source.displayName} · {kindLabels[source.kind] ?? source.kind}{source.accessApproved ? "" : " · yetki bekliyor"}</option>)}</select></label>
        <label>Dosya (en fazla 2,5 MB)<input type="file" accept=".csv,.json,text/csv,application/json" onChange={(event) => void readFile(event.target.files?.[0])}/></label>
      </div>
      {selectedSource && !selectedSource.accessApproved && <p className="admin-notice mt-3">Bu kaynak için lisans/kullanım yetkisi onaylanmadı; aktarım kapalı.</p>}
      {content && <p className="mt-3 text-xs text-slate-500">{format} · {new Blob([content]).size.toLocaleString("tr-TR")} bayt · kaynak {selectedSource?.displayName ?? "seçilmedi"}</p>}
      <div className="mt-4 flex flex-wrap gap-2"><button type="button" className="admin-button" disabled={busy || !content || !providerKey || !selectedSource?.accessApproved || selectedSource.kind === "AUTHORIZED_API"} onClick={() => void makePreview()}>{busy ? "Doğrulanıyor…" : "Önizleme ve doğrulama"}</button>{preview && <button type="button" className="admin-button" disabled={busy || !preview.accepted} onClick={() => void commitImport()}>{busy ? "Aktarılıyor…" : "Doğrulanmış kayıtları aktar"}</button>}</div>
      {preview && <div className="mt-4"><div className="admin-inline-stats"><div><strong>{preview.received.toLocaleString("tr-TR")}</strong><span>Alınan</span></div><div><strong>{preview.accepted.toLocaleString("tr-TR")}</strong><span>Geçerli</span></div><div><strong>{preview.rejected.toLocaleString("tr-TR")}</strong><span>Reddedilen</span></div><div><strong>{preview.duplicatesInFile.toLocaleString("tr-TR")}</strong><span>Mükerrer kimlik</span></div></div><p className="mt-3 break-all text-xs text-slate-500">İçerik SHA-256: {preview.inputSha256}</p><div className="admin-table-wrap mt-3"><table className="admin-table"><thead><tr><th>Satır</th><th>İlan kimliği</th><th>Kanonik kombinasyon</th><th>Fiyat türü</th><th>Durum</th></tr></thead><tbody>{preview.preview.map((row) => <tr key={row.row}><td>{row.row}</td><td>{row.listingId || "—"}</td><td>{row.canonicalCombinationId || "—"}</td><td>{row.priceType === "realized_sale" ? "Gerçekleşmiş satış" : "İlan fiyatı"}</td><td>{row.status === "new" ? "Yeni" : row.status === "update" ? "Güncellenecek" : "Reddedildi"}</td></tr>)}</tbody></table></div>{preview.rejectionReasons.slice(0, 10).map((item) => <p className="mt-2 text-xs text-amber-800" key={`${item.row}-${item.reason}`}>Satır {item.row}: {item.reason}</p>)}</div>}
      {error && <p role="alert" className="admin-alert mt-3">{error}</p>}{message && <p role="status" className="admin-notice mt-3">{message}</p>}
    </section>
    <section className="admin-card xl:col-span-2"><div className="admin-section-head"><div><h2>Aktarım geçmişi</h2><p>Başarısız ve tamamlanan senkronizasyonlar kayıtlıdır.</p></div></div>
      {imports === null ? <p role="alert" className="admin-alert mt-4">Aktarım geçmişi API'sine erişilemiyor; boş geçmiş olarak yorumlanmadı.</p> : imports.length ? <div className="admin-table-wrap mt-4"><table className="admin-table"><thead><tr><th>Tarih</th><th>Kaynak</th><th>Durum</th><th>Alınan</th><th>Kabul</th><th>Reddedilen</th><th>İçerik özeti</th></tr></thead><tbody>{imports.map((run) => <tr key={run.id}><td>{new Date(run.startedAt).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" })}</td><td>{run.providerKey}</td><td>{run.status}{run.errorMessage ? <small className="block text-rose-700">{run.errorMessage}</small> : null}</td><td>{run.receivedCount.toLocaleString("tr-TR")}</td><td>{run.acceptedCount.toLocaleString("tr-TR")}</td><td>{run.rejectedCount.toLocaleString("tr-TR")}</td><td className="max-w-40 truncate" title={run.inputSha256}>{run.inputSha256.slice(0, 12)}…</td></tr>)}</tbody></table></div> : <p className="admin-empty mt-4">Henüz aktarım kaydı yok. Lisansı doğrulanmış bir kaynak seçip önizleme başlatın.</p>}
    </section>
  </div>;
}

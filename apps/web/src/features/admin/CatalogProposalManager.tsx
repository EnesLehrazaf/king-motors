"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { adminGet, adminPost, previewAdminCatalogImport, submitAdminCatalogImport, uploadAdminCatalogPackage } from "@/lib/api";

type Proposal = { id: string; targetKind: string; targetId: string; baseRevision: string; revision: number; status: string; proposedChange: Record<string, unknown>; evidenceSource: string; evidenceReference: string; sourceUrl: string | null; createdById: string; createdBy: { firstName: string; lastName: string }; reviewedBy?: { firstName: string; lastName: string } | null };
type CatalogRelease = { revision: string; sha256: string; schemaVersion: number; variantCount: number; combinationCount: number; status: string; createdAt: string; activatedAt: string | null; createdById: string | null; activatedById: string | null };
type ImportEvidence = Array<{ combinationId: string; brand: string; model: string; version: string; year: number; sourceUrl: unknown; technicalEvidence: unknown; permissionStatus: unknown; permissionEvidence: unknown; modelFeatureMappingStatus: string }>;
type PackageProposal = { id: string; baseRevision: string; catalogRevision: string; sourceSha256: string; packageSha256: string; variantCount: number; combinationCount: number; status: string; createdById: string; reviewedById: string | null; createdAt: string; reviewedAt: string | null; createdBy: { firstName: string; lastName: string }; reviewedBy: { firstName: string; lastName: string } | null; release: { revision: string; status: string } | null };
type ImportPreview = { baseRevision: string; activeSha256: string; previewFingerprint: string; counts: Record<"valid" | "invalid" | "duplicate" | "permission-pending", number>; rows: Array<{ index: number; status: "valid" | "invalid" | "duplicate" | "permission-pending"; message: string; record: Record<string, unknown> }> };
const packageStatusLabel: Record<string, string> = { pending_review: "İnceleme bekliyor", approved_pending_sync: "Onaylandı · aday bekliyor", rejected: "Reddedildi", published: "Yayınlandı" };

export function CatalogProposalManager({ proposals, releases, packageProposals, actorId }: { proposals: Proposal[]; releases: { activeRevision: string | null; releases: CatalogRelease[] }; packageProposals: PackageProposal[]; actorId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null);
  const [evidenceByProposal, setEvidenceByProposal] = useState<Record<string, ImportEvidence>>({});
  const [evidenceLoading, setEvidenceLoading] = useState("");

  async function loadImportEvidence(proposalId: string) {
    if (evidenceByProposal[proposalId] || evidenceLoading === proposalId) return;
    setEvidenceLoading(proposalId);
    const result = await adminGet<ImportEvidence>(`/admin/catalog/package-proposals/${encodeURIComponent(proposalId)}/evidence`);
    if (result) setEvidenceByProposal((current) => ({ ...current, [proposalId]: result }));
    setEvidenceLoading("");
  }

  async function runImportPreview(file: File) {
    setBusy("import-preview"); setError(""); setMessage(""); setImportFile(file); setImportPreview(null);
    try { setImportPreview(await previewAdminCatalogImport<ImportPreview>(file)); }
    catch (e) { setError(e instanceof Error ? e.message : "Aktarım önizlemesi alınamadı."); }
    finally { setBusy(""); }
  }

  async function previewSelectedImport(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); const file = new FormData(event.currentTarget).get("importFile");
    if (!(file instanceof File) || !file.size) { setError("Aktarım dosyasını seçin."); return; }
    if (file.size > 8 * 1024 * 1024) { setError("Dosya en fazla 8 MiB olabilir."); return; }
    await runImportPreview(file);
  }

  async function manualImport(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget); const record = Object.fromEntries(form.entries());
    const file = new File([JSON.stringify({ records: [record] })], "manual-catalog-entry.json", { type: "application/json" });
    await runImportPreview(file);
  }

  async function submitImportProposal() {
    if (!importFile || !importPreview || !importPreview.counts.valid) return;
    setBusy("import-submit"); setError(""); setMessage("");
    try {
      const result = await submitAdminCatalogImport<PackageProposal>(importFile, importPreview.baseRevision, importPreview.previewFingerprint);
      setMessage(`${result.catalogRevision} eklemeli paket ikinci OWNER incelemesine gönderildi. Aktif katalog değişmedi.`); setImportPreview(null); setImportFile(null); router.refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Aktarım proposal'ı oluşturulamadı."); }
    finally { setBusy(""); }
  }

  function downloadImportTemplate() {
    const csv = "brand,series,label,modelYear,bodyType,fuelType,transmission,engineSize,enginePower,drivetrain,equipmentPackage,sourceUrl,technicalEvidence,permissionStatus,permissionEvidence\n";
    const url = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = "katalog-aktarim-sablonu.csv"; anchor.click(); URL.revokeObjectURL(url);
  }

  async function uploadPackage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy("package-upload"); setError(""); setMessage("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const file = form.get("catalogPackage");
    if (!(file instanceof File) || !file.size) { setError("Katalog JSON paketini seçin."); setBusy(""); return; }
    if (file.size > 8 * 1024 * 1024) { setError("Paket en fazla 8 MiB olabilir."); setBusy(""); return; }
    if (!releases.activeRevision) { setError("Aktif katalog sürümü okunamadı; paket gönderilmedi."); setBusy(""); return; }
    try {
      const bytes = await file.arrayBuffer();
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      const sha256 = Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("");
      const result = await uploadAdminCatalogPackage<PackageProposal>(file, releases.activeRevision, sha256);
      formElement.reset();
      setMessage(`${result.catalogRevision} paketi değiştirilemez proposal olarak kaydedildi. İkinci OWNER incelemesi bekleniyor; katalog henüz yayınlanmadı.`);
      router.refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Toplu paket gönderilemedi."); }
    finally { setBusy(""); }
  }

  async function reviewPackage(proposal: PackageProposal, decision: "approve" | "reject") {
    setBusy(proposal.id); setError(""); setMessage("");
    try {
      await adminPost(`/admin/catalog/package-proposals/${proposal.id}/${decision}`, {});
      setMessage(decision === "approve" ? "Paket ikinci OWNER tarafından onaylandı. Aday oluşturma ayrı bir adımdır; yayın otomatik yapılmaz." : "Paket proposal'ı reddedildi.");
      router.refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Paket incelemesi tamamlanamadı."); }
    finally { setBusy(""); }
  }

  async function createPackageCandidate(proposal: PackageProposal) {
    setBusy(proposal.id); setError(""); setMessage("");
    try {
      const result = await adminPost<{ revision: string; status: string }>(`/admin/catalog/package-proposals/${proposal.id}/candidate`, {});
      setMessage(`${result.revision} adayı oluşturuldu. Bu adım yayın yapmaz; aday katalog sürümleri bölümünde yayınlama ve rollback protokolü ayrıca uygulanır.`);
      router.refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Paket adayı oluşturulamadı."); }
    finally { setBusy(""); }
  }

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy("new"); setError(""); setMessage("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      const result = await adminPost<Proposal>("/admin/catalog/proposals", {
        targetKind: String(form.get("targetKind")), targetId: String(form.get("targetId")), evidenceSource: String(form.get("evidenceSource")),
        evidenceReference: String(form.get("evidenceReference")), sourceUrl: String(form.get("sourceUrl") || "") || null,
        proposedChange: JSON.parse(String(form.get("proposedChange")))
      });
      await adminPost(`/admin/catalog/proposals/${result.id}/submit`, {});
      formElement.reset(); setMessage("Taslak incelemeye gönderildi. Onay katalog verisini henüz değiştirmez; yayın/senkronizasyon ayrı ve şu an kapalıdır."); router.refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Katalog taslağı kaydedilemedi."); }
    finally { setBusy(""); }
  }

  async function edit(event: React.FormEvent<HTMLFormElement>, proposal: Proposal) {
    event.preventDefault(); setBusy(proposal.id); setError("");
    const form = new FormData(event.currentTarget);
    try {
      await adminPost(`/admin/catalog/proposals/${proposal.id}`, {
        expectedRevision: proposal.revision, evidenceSource: String(form.get("evidenceSource")), evidenceReference: String(form.get("evidenceReference")),
        proposedChange: JSON.parse(String(form.get("proposedChange")))
      }, "PATCH");
      setMessage("Taslak sürümü güncellendi."); router.refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Taslak güncellenemedi."); }
    finally { setBusy(""); }
  }

  async function transition(proposal: Proposal, action: "submit" | "approve" | "reject") {
    setBusy(proposal.id); setError("");
    try { await adminPost(`/admin/catalog/proposals/${proposal.id}/${action}`, {}); setMessage(`Taslak durumu güncellendi: ${action}.`); router.refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : "İşlem tamamlanamadı."); }
    finally { setBusy(""); }
  }

  async function createCandidate() {
    setBusy("candidate"); setError(""); setMessage("");
    try {
      const result = await adminPost<{ revision: string; proposalCount: number }>("/admin/catalog/releases/candidate", {});
      setMessage(`${result.revision} adayı ${result.proposalCount} onaylı taslaktan üretildi. ML staging ve SHA-256 kontrolü yayınlama sırasında yapılır.`); router.refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Aday katalog oluşturulamadı."); }
    finally { setBusy(""); }
  }

  async function switchRelease(release: CatalogRelease, action: "publish" | "rollback") {
    const label = action === "publish" ? "yayınla" : "önceki sürüme dön";
    if (!window.confirm(`${release.revision} sürümü için ${label} işlemini başlatmak istiyor musunuz? ML doğrulaması başarısız olursa aktif işaretçi değişmeden kalır.`)) return;
    setBusy(release.revision); setError(""); setMessage("");
    try {
      await adminPost(`/admin/catalog/releases/${encodeURIComponent(release.revision)}/${action}`, {});
      setMessage(`${release.revision} sürümü ${action === "publish" ? "yayınlandı" : "geri yüklendi"}.`); router.refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Katalog sürümü değiştirilemedi."); }
    finally { setBusy(""); }
  }

  return <section className="admin-card mt-5 space-y-5">
    <div className="admin-section-head"><div><h2>Katalog değişiklik incelemesi</h2><p>Onaylı taslaklar değiştirilemez sürümlü pakete alınır. Yayın öncesi ML staging, kimlik, şema ve SHA-256 kontrolleri yapılır.</p></div></div>
    <form onSubmit={create} className="admin-form-grid">
      <label>Hedef türü<select name="targetKind"><option value="variant">Varyant</option><option value="combination">Yıl kombinasyonu</option><option value="equipment">Donanım uyumluluğu</option></select></label>
      <label>Kanonik hedef kimliği<input name="targetId" required minLength={5} maxLength={256}/><span className="text-xs text-slate-500">Donanım için kombinasyonKimliği|donanımAnahtarı biçimi kullanılır.</span></label>
      <label>Kaynak adı<input name="evidenceSource" required minLength={3} maxLength={160}/></label>
      <label>Kanıt referansı<input name="evidenceReference" required minLength={3} maxLength={512}/></label>
      <label>Kaynak URL (isteğe bağlı)<input name="sourceUrl" type="url" placeholder="https://…"/></label>
      <label className="admin-form-wide">Alan/değer JSON<input name="proposedChange" required defaultValue={'{"label":"Doğrulanmış varyant adı"}'} className="font-mono"/><span className="text-xs text-slate-500">Donanım taslağında {"{\"kind\":\"standard|optional|unavailable\"}"} kullanılır.</span></label>
      <button className="admin-button admin-form-wide" disabled={busy === "new"}>{busy === "new" ? "Kaydediliyor…" : "Kanıtlı taslak oluştur ve incelemeye gönder"}</button>
    </form>
    {error && <p className="admin-alert" role="alert">{error}</p>}{message && <p className="admin-notice" role="status">{message}</p>}
    <div className="admin-catalog-import rounded-xl border border-slate-200 p-4 dark:border-slate-700">
      <div className="admin-section-head"><div><h3>Eklemeli katalog aktarımı</h3><p>Manuel kayıt veya XLSX/CSV/JSON önizlemesi veritabanına yazmaz. Eksik teknik bilgi tahmin edilmez; kullanım izni ve kanıtı olmayan satırlar proposal’a alınmaz.</p></div><button type="button" className="admin-button admin-button-secondary" onClick={downloadImportTemplate}>CSV şablonunu indir</button></div>
      <form onSubmit={(event) => void previewSelectedImport(event)} className="mt-3 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <label className="text-sm">Aktarım dosyası (.xlsx, .csv veya .json · en fazla 8 MiB)<input className="mt-1 block w-full" type="file" name="importFile" accept=".xlsx,.csv,.json" required onChange={() => { setImportPreview(null); setImportFile(null); }}/></label>
        <button className="admin-button" disabled={busy === "import-preview"}>{busy === "import-preview" ? "Doğrulanıyor…" : "Aktarımı önizle"}</button>
      </form>
      <details className="admin-manual-entry mt-4 rounded-lg bg-slate-50 p-3 dark:bg-slate-900"><summary className="cursor-pointer text-sm font-semibold">Tek kayıt manuel ekle</summary>
        <form onSubmit={(event) => void manualImport(event)} className="admin-form-grid mt-3">
          {[ ["brand","Marka"], ["series","Model"], ["label","Versiyon"], ["modelYear","Model yılı"], ["bodyType","Kasa tipi"], ["fuelType","Yakıt"], ["transmission","Şanzıman"], ["engineSize","Motor hacmi"], ["enginePower","Motor gücü"], ["drivetrain","Çekiş"], ["equipmentPackage","Donanım paketi"], ["sourceUrl","Kaynak URL"], ["technicalEvidence","Teknik kanıt URL"], ["permissionEvidence","Kullanım izni kanıtı"]].map(([name,label]) => <label key={name}>{label}{name === "bodyType" || name === "fuelType" || name === "transmission" || name === "drivetrain" ? <select name={name} defaultValue=""><option value="">Seçin</option>{(name === "bodyType" ? ["Cabrio","Coupe","Gran Coupe","Hatchback","Panelvan","SUV","Sedan","Station Wagon"] : name === "fuelType" ? ["Benzin","Dizel","Elektrik","Hibrit","LPG"] : name === "transmission" ? ["Manuel","Otomatik","Yarı otomatik"] : ["Arkadan itiş","Dört çeker","Önden çekiş"]).map((option) => <option key={option} value={option}>{option}</option>)}</select> : <input name={name} type={name === "modelYear" ? "number" : name === "sourceUrl" || name === "technicalEvidence" ? "url" : "text"} min={name === "modelYear" ? 1886 : undefined} max={name === "modelYear" ? 2100 : undefined} required={name !== "equipmentPackage" && name !== "permissionEvidence" && name !== "engineSize"} maxLength={512} placeholder={name === "engineSize" ? "1.6 L; elektrikli araçta boş bırakın" : name === "enginePower" ? "150 hp veya 100 kW" : undefined}/>}</label>)}
          <label>Kullanım izni durumu<select name="permissionStatus" defaultValue="pending"><option value="pending">Doğrulanmadı</option><option value="verified">İzin kanıtlandı</option></select></label>
          <button className="admin-button admin-form-wide" disabled={busy === "import-preview"}>{busy === "import-preview" ? "Önizleniyor…" : "Manuel kaydı önizle"}</button>
        </form>
      </details>
      {importPreview && <div className="admin-import-preview mt-4 space-y-3">
        <p className="break-all text-xs text-slate-500">Taban katalog: {importPreview.baseRevision} · SHA-256: {importPreview.activeSha256}</p>
        <div className="grid gap-2 sm:grid-cols-4">{(["valid","invalid","duplicate","permission-pending"] as const).map((status) => <div key={status} className="rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-900"><span>{status === "valid" ? "Geçerli" : status === "invalid" ? "Hatalı" : status === "duplicate" ? "Mükerrer" : "İzin bekliyor"}</span><strong className="ml-2">{importPreview.counts[status]}</strong></div>)}</div>
        {(["valid","invalid","duplicate","permission-pending"] as const).map((status) => {
          const rows = importPreview.rows.filter((row) => row.status === status); if (!rows.length) return null;
          return <details key={status} className="rounded-lg border border-slate-200 p-3 dark:border-slate-700"><summary className="cursor-pointer text-sm font-semibold">{status === "valid" ? "Geçerli kayıtlar" : status === "invalid" ? "Hatalı kayıtlar" : status === "duplicate" ? "Mükerrer kayıtlar" : "İzin bekleyen kayıtlar"} ({rows.length})</summary><ul className="mt-2 space-y-2">{rows.map((row) => <li className="break-words text-xs" key={row.index}><details><summary className="cursor-pointer">Satır {row.index}: {String(row.record.brand ?? "")} {String(row.record.series ?? "")} {String(row.record.label ?? "")} · {row.record.modelYear ? String(row.record.modelYear) : "yıl yok"} — {row.message}</summary><div className="mt-2 grid gap-1 pl-3 text-slate-500"><span>Kaynak: {String(row.record.sourceUrl ?? "—")}</span><span>Teknik kanıt: {String(row.record.technicalEvidence ?? "—")}</span><span>Kullanım izni: {String(row.record.permissionStatus ?? "—")} · {String(row.record.permissionEvidence ?? "—")}</span></div></details></li>)}</ul></details>;
        })}
        <button type="button" className="admin-button" disabled={!importPreview.counts.valid || busy === "import-submit"} onClick={() => void submitImportProposal()}>{busy === "import-submit" ? "Proposal kaydediliyor…" : `${importPreview.counts.valid} geçerli kaydı OWNER incelemesine gönder`}</button>
      </div>}
    </div>
    <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-700">
      <div className="admin-section-head"><div><h3>Toplu katalog paketi</h3><p>Aday paket tek JSON dosyası olarak yüklenir; dosya SHA-256, şema, kimlikler ve aktif taban sürümüne karşı doğrulanır. Yükleme yayın yapmaz.</p></div></div>
      <form onSubmit={(event) => void uploadPackage(event)} className="mt-3 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <label className="text-sm">Katalog paketi (.json, en fazla 8 MiB)<input className="mt-1 block w-full" type="file" name="catalogPackage" accept=".json,application/json" required/><span className="text-xs text-slate-500">Aktif taban: <code className="break-all">{releases.activeRevision ?? "Yok"}</code></span></label>
        <button className="admin-button" disabled={busy === "package-upload"}>{busy === "package-upload" ? "SHA-256 doğrulanıyor…" : "Paketi değiştirilemez proposal olarak yükle"}</button>
      </form>
      <div className="mt-4 space-y-3">{packageProposals.length ? packageProposals.map((proposal) => <article className="min-w-0 rounded-lg bg-slate-50 p-3 dark:bg-slate-900" key={proposal.id}>
        <div className="flex flex-wrap items-center justify-between gap-2"><strong className="break-all">{proposal.catalogRevision}</strong><span className="rounded-full bg-white px-2 py-1 text-xs dark:bg-slate-800">{packageStatusLabel[proposal.status] ?? proposal.status}</span></div>
        <p className="mt-2 break-all text-xs text-slate-500">Taban: {proposal.baseRevision} · Kaynak SHA-256: {proposal.sourceSha256} · Paket SHA-256: {proposal.packageSha256}</p>
        <p className="mt-1 text-xs text-slate-500">{proposal.variantCount.toLocaleString("tr-TR")} varyant · {proposal.combinationCount.toLocaleString("tr-TR")} kombinasyon · Yükleyen: {proposal.createdBy.firstName} {proposal.createdBy.lastName}{proposal.reviewedBy ? ` · İnceleyen: ${proposal.reviewedBy.firstName} ${proposal.reviewedBy.lastName}` : ""}</p>
        <details className="mt-3 rounded-lg border border-slate-200 p-3 dark:border-slate-700" onToggle={(event) => { if (event.currentTarget.open) void loadImportEvidence(proposal.id); }}><summary className="cursor-pointer text-sm font-semibold">Yeni kayıtların kaynak ve izin kanıtı{evidenceByProposal[proposal.id] ? ` (${evidenceByProposal[proposal.id]?.length ?? 0})` : ""}</summary>{evidenceLoading === proposal.id ? <p className="mt-2 text-xs text-slate-500">Kanıtlar yükleniyor…</p> : evidenceByProposal[proposal.id]?.length ? <ul className="mt-2 space-y-3">{evidenceByProposal[proposal.id]?.map((item) => <li className="break-words border-t border-slate-200 pt-2 text-xs dark:border-slate-700" key={item.combinationId}><strong>{item.brand} {item.model} {item.version} · {item.year}</strong><span className="block">ML eşleşmesi: {item.modelFeatureMappingStatus} · izin: {String(item.permissionStatus)}</span><a className="admin-link block" href={String(item.sourceUrl)} target="_blank" rel="noreferrer">Kaynak</a><a className="admin-link block" href={String(item.technicalEvidence)} target="_blank" rel="noreferrer">Teknik kanıt</a><span className="block text-slate-500">İzin kanıtı: {String(item.permissionEvidence)}</span></li>)}</ul> : <p className="mt-2 text-xs text-slate-500">Bu paket için ek kayıt kaynak kanıtı yok.</p>}</details>
        <div className="mt-3 flex flex-wrap gap-2">
          {proposal.status === "pending_review" && proposal.createdById !== actorId && <><button className="admin-button" disabled={busy === proposal.id} onClick={() => void reviewPackage(proposal, "approve")}>İkinci OWNER olarak onayla</button><button className="admin-button admin-button-muted" disabled={busy === proposal.id} onClick={() => void reviewPackage(proposal, "reject")}>Reddet</button></>}
          {proposal.status === "approved_pending_sync" && !proposal.release && <button className="admin-button admin-button-secondary" disabled={busy === proposal.id} onClick={() => void createPackageCandidate(proposal)}>Onaylı paketten aday oluştur</button>}
          {proposal.release && <span className="self-center text-xs text-slate-600 dark:text-slate-300">Aday sürüm: {proposal.release.revision} · {proposal.release.status}</span>}
        </div>
      </article>) : <p className="text-sm text-slate-500">Henüz toplu paket proposal'ı yok.</p>}</div>
    </div>
    <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-700">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-semibold">Yayınlanan katalog sürümleri</h3><p className="text-xs text-slate-500">Aktif: <code className="break-all">{releases.activeRevision ?? "Yok"}</code></p></div><button className="admin-button" disabled={busy === "candidate"} onClick={() => void createCandidate()}>{busy === "candidate" ? "Doğrulanıyor…" : "Onaylı taslaklardan aday oluştur"}</button></div>
      {releases.releases.length ? <div className="mt-3 space-y-2">{releases.releases.map((release) => <article key={release.revision} className="min-w-0 rounded-lg bg-slate-50 p-3 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2"><div className="min-w-0"><strong className="break-all">{release.revision}</strong><span className="ml-2 rounded-full bg-white px-2 py-1 text-xs dark:bg-slate-800">{release.status === "active" ? "Aktif" : release.status === "candidate" ? "Aday" : "Arşiv"}</span><p className="mt-1 break-all text-xs text-slate-500">SHA-256: {release.sha256}</p></div>
          <div className="flex gap-2">{release.status === "candidate" && <button className="admin-button" disabled={busy === release.revision} onClick={() => void switchRelease(release, "publish")}>Yayınla</button>}{release.status === "retired" && <button className="admin-button admin-button-secondary" disabled={busy === release.revision} onClick={() => void switchRelease(release, "rollback")}>Geri yükle</button>}</div>
        </div><p className="mt-1 text-xs text-slate-500">{release.variantCount.toLocaleString("tr-TR")} varyant · {release.combinationCount.toLocaleString("tr-TR")} kombinasyon · oluşturma: {new Date(release.createdAt).toLocaleString("tr-TR")}</p>
      </article>)}</div> : <p className="mt-3 text-sm text-slate-500">Katalog sürüm geçmişi bulunamadı.</p>}
    </div>
    {!proposals.length ? <p className="text-sm text-slate-500">Henüz katalog değişiklik taslağı yok.</p> : <div className="space-y-3">{proposals.map((proposal) => <article key={proposal.id} className="min-w-0 rounded-xl border border-slate-200 p-4 dark:border-slate-700">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="break-all font-semibold">{proposal.targetKind} · {proposal.targetId}</h3><span className="rounded-full bg-slate-100 px-3 py-1 text-xs dark:bg-slate-800">{proposal.status} · v{proposal.revision}</span></div>
      <p className="mt-2 break-words text-xs text-slate-500">Taban sürüm: {proposal.baseRevision} · Kanıt: {proposal.evidenceSource} / {proposal.evidenceReference} · Oluşturan: {proposal.createdBy.firstName} {proposal.createdBy.lastName}</p>
      <pre className="mt-2 overflow-x-auto rounded-lg bg-slate-50 p-3 text-xs dark:bg-slate-900">{JSON.stringify(proposal.proposedChange, null, 2)}</pre>
      {proposal.status === "draft" && proposal.createdById === actorId && <form onSubmit={(event) => void edit(event, proposal)} className="mt-3 grid gap-2 md:grid-cols-3">
        <input name="evidenceSource" required defaultValue={proposal.evidenceSource} aria-label="Kaynak adı"/><input name="evidenceReference" required defaultValue={proposal.evidenceReference} aria-label="Kanıt referansı"/>
        <input name="proposedChange" required defaultValue={JSON.stringify(proposal.proposedChange)} aria-label="Önerilen değişiklik JSON" className="font-mono"/>
        <button className="admin-button admin-button-secondary" disabled={busy === proposal.id}>Taslağı düzenle</button>
      </form>}
      <div className="mt-3 flex flex-wrap gap-2">
        {proposal.status === "draft" && proposal.createdById === actorId && <button className="admin-button admin-button-secondary" disabled={busy === proposal.id} onClick={() => void transition(proposal, "submit")}>İncelemeye gönder</button>}
        {proposal.status === "pending_review" && proposal.createdById !== actorId && <><button className="admin-button" disabled={busy === proposal.id} onClick={() => void transition(proposal, "approve")}>İncelemeyi onayla</button><button className="admin-button admin-button-muted" disabled={busy === proposal.id} onClick={() => void transition(proposal, "reject")}>Reddet</button></>}
      </div>
    </article>)}</div>}
  </section>;
}

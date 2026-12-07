import { cookies } from "next/headers";
import { adminGet, formatTry } from "@/lib/api";
import { AdminPage, EmptyState, StateBadge } from "@/features/admin/AdminPage";
import { CopyableValue } from "@/features/admin/CopyableValue";
import { ModelGovernanceActions, ModelRollbackAction } from "@/features/admin/ModelGovernanceActions";

export const dynamic = "force-dynamic";
type Data = {
  status: string; modelArtifactSha256: string | null; modelVersion: string | null; catalogRevision: string | null;
  processedTrainingRows: number | null; trainingRows: number | null; historicalMetrics: Record<string, number> | null;
  metricsStatus: string; candidateRegistry: string; rollbackHistory: string; maxConcurrentPredictions: number | null; reason?: string;
};
type CandidateData = { status: string; reason?: string; activeVersion?: string; rollbackAvailable?: boolean; candidates: Array<{ version: string; manifest?: { candidate_status?: string; dataset_version?: string; processed_training_rows?: number; historical_metrics_status?: string }; manifest_sha256?: string; integrity: string; evaluation?: { status?: string; matches_manifest?: boolean; test_metrics?: Record<string, number> } | null; approval?: { signature_valid?: boolean; decision?: string } | null; active: boolean }> };
type ModelEvent = { id: string; action: string; entityId: string | null; createdAt: string; actor: { firstName: string; lastName: string } };
const number = (value: number) => new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 0 }).format(value);
function metricLabel(key: string) {
  const labels: Record<string, string> = { MAE_TL: "Ortalama mutlak hata", MAPE_PERCENT: "MAPE", "MAPE_%": "MAPE", MedianAPE_PERCENT: "Medyan mutlak yüzde hata", "MedianAPE_%": "Medyan mutlak yüzde hata", WAPE_PERCENT: "WAPE", RMSE_TL: "RMSE", R2: "R²", "within_10%": "%10 hata bandında", "within_20%": "%20 hata bandında" };
  return labels[key] ?? key;
}
function formatMetric(key: string, value: number) {
  if (!Number.isFinite(value)) return "—";
  if (/^(MAE|RMSE).*TL$/i.test(key)) return formatTry(value);
  if (/(MAPE|WAPE|APE|within_\d+%|percent|_%)/i.test(key)) return `%${new Intl.NumberFormat("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)}`;
  if (/^R2$/i.test(key)) return new Intl.NumberFormat("tr-TR", { minimumFractionDigits: 3, maximumFractionDigits: 3 }).format(value);
  return new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 2 }).format(value);
}

export default async function ModelsPage() {
  const cookieHeader = (await cookies()).toString();
  const [data, candidates, events] = await Promise.all([
    adminGet<Data>("/admin/model", cookieHeader),
    adminGet<CandidateData>("/admin/model/candidates", cookieHeader),
    adminGet<ModelEvent[]>("/admin/model/history", cookieHeader)
  ]);
  return <AdminPage title="ML model yönetişimi" description="Aktif model metadata'sı ve tarihsel ölçümler. Tarihsel metrikler bağımsız test sonucu değildir.">
    {!data ? <EmptyState>Model servisi metadata'sı okunamadı.</EmptyState> : <>
      <section className="admin-card">
        <div className="admin-section-head"><div><h2>Aktif model</h2><p>Sürüm ve katalog bilgisi</p></div><StateBadge status={data.status}/></div>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div><p className="mb-2 text-xs font-semibold text-slate-500">Model sürümü</p>{data.modelVersion ? <CopyableValue value={data.modelVersion} label="Model sürümünü kopyala"/> : <span>Yayımlanmadı</span>}</div>
          <div className="admin-inline-stats"><div><strong>{data.processedTrainingRows === null || data.processedTrainingRows === undefined ? "—" : number(data.processedTrainingRows)}</strong><span>İşlenmiş satır</span></div></div>
          <div className="admin-inline-stats"><div><strong>{data.trainingRows === null ? "—" : number(data.trainingRows)}</strong><span>Modele alınan satır</span></div></div>
          <div className="admin-inline-stats"><div><strong>{data.processedTrainingRows !== null && data.processedTrainingRows !== undefined && data.trainingRows !== null && data.processedTrainingRows >= data.trainingRows ? number(data.processedTrainingRows - data.trainingRows) : "—"}</strong><span>Modele alınmayan satır</span></div></div>
          <div className="admin-inline-stats"><div><strong>{data.maxConcurrentPredictions === null ? "—" : number(data.maxConcurrentPredictions)}</strong><span>Eşzamanlı tahmin sınırı</span></div></div>
        </div>
        <p className="mt-3 text-xs text-slate-500">İşlenmiş veri ile modele uyumda kullanılan satırlar farklıdır; farkın nedeni bu ekranda varsayılmaz.</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2"><div><p className="mb-2 text-xs font-semibold text-slate-500">Model SHA-256</p>{data.modelArtifactSha256 ? <CopyableValue value={data.modelArtifactSha256} label="Model SHA-256 değerini kopyala"/> : <span>Yayımlanmadı</span>}</div><p className="text-xs text-slate-500">Katalog sürümü: <span className="break-all">{data.catalogRevision ?? "—"}</span></p></div>
      </section>
      <section className="admin-card mt-5">
        <div className="admin-section-head"><div><h2>Tarihsel metrikler</h2><p>Kaynak metadata'da raporlanan değerler</p></div><StateBadge status="NOT_TESTED"/></div>
        {data.historicalMetrics && Object.keys(data.historicalMetrics).length ? <div className="admin-kpi-grid mt-4">{Object.entries(data.historicalMetrics).map(([key, value]) => <div className="admin-card admin-kpi" key={key}><p>{metricLabel(key)}</p><strong className="!text-xl">{formatMetric(key, value)}</strong><small>{key}</small></div>)}</div> : <EmptyState>Metadata içinde metrik yok.</EmptyState>}
        <p className="mt-4 text-xs text-amber-800">Bu ölçümler bağımsız doğrulanmamıştır. Yayın yalnız bağımsız geçer değerlendirme, kriptografik onay ve manifest bütünlüğüyle yapılır.</p>
      </section>
      <section className="admin-card mt-5">
        <div className="admin-section-head"><div><h2>Aday kayıtları</h2><p>Manifest, bağımsız değerlendirme ve imza doğrulaması</p></div><StateBadge status={candidates?.status ?? "BLOCKED"}/></div>
        {!candidates?.candidates.length ? <EmptyState>{candidates?.reason ?? "Kayıtlı aday model bulunmuyor."}</EmptyState> : <div className="mt-4 space-y-3">{candidates.candidates.map((candidate) => <article className="rounded-xl border border-slate-200 p-4 dark:border-slate-700" key={candidate.version}>
          <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="break-all font-semibold">{candidate.version}</h3><div className="flex gap-2"><StateBadge status={candidate.integrity}/><StateBadge status={candidate.active ? "ACTIVE" : candidate.manifest?.candidate_status ?? "NOT_TESTED"}/></div></div>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Veri sürümü: {candidate.manifest?.dataset_version ?? "—"} · İşlenmiş satır: {candidate.manifest?.processed_training_rows == null ? "—" : number(candidate.manifest.processed_training_rows)}</p>
          <p className="mt-1 text-xs text-slate-500">Bağımsız değerlendirme: {candidate.evaluation?.matches_manifest ? candidate.evaluation.status : "yok veya manifest ile uyuşmuyor"} · Kriptografik imza: {candidate.approval?.signature_valid ? "geçerli" : "doğrulanmadı"} · Metrik kaynağı: {candidate.manifest?.historical_metrics_status ?? "—"}</p>
          {candidate.manifest_sha256 && <div className="mt-3"><CopyableValue value={candidate.manifest_sha256} label="Aday manifest SHA-256 kopyala"/></div>}
          {candidate.evaluation?.test_metrics && <details className="mt-3"><summary className="cursor-pointer text-sm font-semibold">Bağımsız değerlendirme ölçümleri</summary><pre className="mt-2 overflow-x-auto rounded bg-slate-50 p-3 text-xs dark:bg-slate-900">{JSON.stringify(candidate.evaluation.test_metrics, null, 2)}</pre></details>}
          <ModelGovernanceActions version={candidate.version} canApprove={candidate.integrity === "PASS" && candidate.evaluation?.status === "passed" && candidate.evaluation.matches_manifest === true && candidate.approval?.signature_valid !== true} canActivate={candidate.integrity === "PASS" && candidate.approval?.signature_valid === true && !candidate.active}/>
        </article>)}</div>}
        <ModelRollbackAction available={candidates?.rollbackAvailable === true}/>
      </section>
      <section className="admin-card mt-5"><div className="admin-section-head"><div><h2>Model işlem geçmişi</h2><p>Yayın, onay, rollback ve hata denetimleri</p></div></div>{events?.length ? <ul className="mt-3 space-y-2">{events.map((event) => <li key={event.id} className="flex flex-wrap justify-between gap-2 border-b border-slate-200 py-2 text-sm dark:border-slate-700"><span>{event.action} · {event.entityId ?? "—"} · {event.actor.firstName} {event.actor.lastName}</span><time className="text-xs text-slate-500">{new Date(event.createdAt).toLocaleString("tr-TR")}</time></li>)}</ul> : <EmptyState>Henüz model yönetim işlemi yok.</EmptyState>}</section>
    </>}
  </AdminPage>;
}

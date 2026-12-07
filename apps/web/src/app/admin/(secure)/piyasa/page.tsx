import { cookies } from "next/headers";
import { adminGet, getAdminSession } from "@/lib/api";
import { AdminPage, EmptyState, StateBadge } from "@/features/admin/AdminPage";
import { MarketDataManager } from "@/features/admin/MarketDataManager";

export const dynamic = "force-dynamic";

type Source = { key: string; displayName: string; kind: string; accessApproved: boolean; reliabilityScore: number | null; reliabilityEvidence: string | null; termsReference: string | null; totalListings: number; verifiedListings: number; pendingListings: number; activeListings: number; staleActiveListings: number };
type ImportRun = { id: string; providerKey: string; inputSha256: string; status: string; receivedCount: number; acceptedCount: number; rejectedCount: number; errorMessage: string | null; startedAt: string; completedAt: string | null };

export default async function MarketPage() {
  const cookie = (await cookies()).toString();
  const [coverage, imports, session] = await Promise.all([
    adminGet<{ asOf: string; staleThresholdDays: number; sources: Source[] }>("/market-data/coverage", cookie),
    adminGet<ImportRun[]>("/market-data/imports", cookie),
    getAdminSession()
  ]);
  return <AdminPage title="Piyasa verisi" description="Kaynak lisansı, veri güncelliği, CSV/JSON aktarımı ve geçmiş. İlan ve gerçekleşmiş satış verileri birbirinden ayrıdır." updated={coverage ? new Date(coverage.asOf).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" }) : undefined}>
    {!coverage ? <EmptyState>Piyasa API'sine erişilemiyor.</EmptyState> : <>
      <div className="grid gap-4 xl:grid-cols-2">
        {coverage.sources.map((source) => <article key={source.key} className="admin-card">
          <div className="admin-section-head"><div><h2>{source.displayName}</h2><p>{source.kind} · {source.key}</p></div><StateBadge status={source.accessApproved ? "PASS" : "BLOCKED"}/></div>
          <div className="admin-inline-stats"><div><strong>{source.totalListings.toLocaleString("tr-TR")}</strong><span>Toplam kayıt</span></div><div><strong>{source.verifiedListings.toLocaleString("tr-TR")}</strong><span>Doğrulanmış ilan</span></div><div><strong>{source.pendingListings.toLocaleString("tr-TR")}</strong><span>Bekliyor</span></div></div>
          <p className="mt-4 text-xs text-slate-500">Aktif: {source.activeListings.toLocaleString("tr-TR")} · {coverage.staleThresholdDays} günden eski: {source.staleActiveListings.toLocaleString("tr-TR")} · Kaynak güvenilirlik değeri: {source.reliabilityScore ?? "Ölçülmedi"}</p>
          <p className="mt-2 break-words text-xs text-slate-500">Kanıt: {source.reliabilityEvidence || "Yok"} · Koşullar: {source.termsReference || "Yok"}</p>
        </article>)}
      </div>
      {coverage.sources.length === 0 && <div className="mt-5"><EmptyState>Tanımlı sağlayıcı yok. Gerçek piyasa verisi bulunmadığından fiyat grafiği gösterilmiyor; aktarım için lisanslı kaynağı OWNER tanımlamalıdır.</EmptyState></div>}
      <div className="mt-5"><MarketDataManager sources={coverage.sources} imports={imports} canManageSources={session?.user.roles.includes("OWNER") ?? false}/></div>
    </>}
  </AdminPage>;
}

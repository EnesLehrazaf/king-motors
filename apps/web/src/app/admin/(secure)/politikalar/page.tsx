import { cookies } from "next/headers";
import { adminGet, getAdminSession } from "@/lib/api";
import { AdminPage, EmptyState, StateBadge } from "@/features/admin/AdminPage";
import { PolicyDraftForm } from "@/features/admin/PolicyDraftForm";
import { PolicyDraftEditor } from "@/features/admin/PolicyDraftEditor";

export const dynamic = "force-dynamic";
type Policy = { id: string; policyKey: string; version: number; draftRevision: number; segmentKey: string; status: string; calibrationStatus: string; effectiveFrom: string; effectiveTo: string | null; createdAt: string; createdById: string; parameters: Record<string, unknown>; creator?: { firstName: string; lastName: string }; approver?: { firstName: string; lastName: string } | null };

export default async function PoliciesPage() {
  const cookie = (await cookies()).toString();
  const [data, session] = await Promise.all([
    adminGet<Policy[]>("/commercial-offers/policies", cookie),
    getAdminSession(cookie)
  ]);
  const canDraft = session?.user.roles.some((role) => role === "OWNER" || role === "MANAGER") ?? false;
  const isOwner = session?.user.roles.includes("OWNER") ?? false;
  return <AdminPage title="Ticari politika yönetimi" description="Politika sürümleri ve doğrulama durumu. Taslaklar mevcut fiyatlandırmaya uygulanmaz; etkinleştirme backend kalibrasyon ve ticari uygunluk kontrollerine bağlıdır.">
    {canDraft && <PolicyDraftForm/>}
    {!data ? <EmptyState>Politika API'sine erişilemiyor.</EmptyState> : data.length === 0 ? <EmptyState>Politika kaydı yok. Taslak oluşturmak için önce doğrulanmış katalog kombinasyonu ve dayanak referansı gerekir.</EmptyState> : <div className="admin-table-wrap admin-card"><table className="admin-table"><thead><tr><th>Politika</th><th>Segment</th><th>Sürüm</th><th>Durum</th><th>Kalibrasyon</th><th>Geçerlilik</th><th>Oluşturan</th><th>Onaylayan</th></tr></thead><tbody>{data.map((policy) => <tr key={policy.id}>
      <td><strong>{policy.policyKey}</strong></td><td className="max-w-56 break-all">{policy.segmentKey}</td><td>{policy.version}</td><td><StateBadge status={policy.status}/></td><td><StateBadge status={policy.calibrationStatus}/></td>
      <td>{new Date(policy.effectiveFrom).toLocaleDateString("tr-TR")} – {policy.effectiveTo ? new Date(policy.effectiveTo).toLocaleDateString("tr-TR") : "—"}</td>
      <td>{policy.creator ? `${policy.creator.firstName} ${policy.creator.lastName}` : "—"}</td><td>{policy.approver ? `${policy.approver.firstName} ${policy.approver.lastName}` : "—"}{policy.status === "draft" && (isOwner || policy.createdById === session?.user.id) && <PolicyDraftEditor policy={policy}/>}</td>
    </tr>)}</tbody></table><p className="p-4 text-xs text-slate-500">Maliyetler ayrı kimliklerle tutulur. Kalibrasyon kanıtı bağımsız gerçekleşmiş satış verisiyle doğrulanmadıkça politika onaylanamaz veya ticari teklife bağlanamaz. Yönetim API'sinde kalibrasyon kanıtı kaydetme akışı bulunmadığından onay burada sunulmuyor.</p></div>}
  </AdminPage>;
}

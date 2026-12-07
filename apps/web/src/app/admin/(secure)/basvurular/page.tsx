import Link from "next/link";
import { cookies } from "next/headers";
import { adminGet, getAdminSession, formatTry } from "@/lib/api";
import { AdminPage, EmptyState } from "@/features/admin/AdminPage";

export const dynamic = "force-dynamic";
type App = { id: string; reference: string; status: string; createdAt: string; manualReviewRequired?: boolean; customer?: { firstName: string; lastName: string; phone: string; email?: string | null }; vehicle?: { brand: string; model: string; modelYear: number; mileage: number }; valuation?: { marketLow: number | string; marketHigh: number | string; manualReviewRequired: boolean } | null; assignedUser?: { firstName: string; lastName: string } | null };
type Result = { items: App[]; total: number; page: number; pageSize: number; pageCount: number };
type Assignee = { id: string; firstName: string; lastName: string };
const labels: Record<string, string> = { new: "Yeni", toCall: "Aranacak", called: "Arandı", unreachable: "Ulaşılamadı", callAgain: "Tekrar aranacak", appointmentScheduled: "Randevu", inspectionPending: "Ekspertiz", inspectionCompleted: "Ekspertiz tamam", offerMade: "Teklif", customerThinking: "Düşünüyor", purchased: "Satın alındı", negative: "Olumsuz", cancelled: "İptal" };
const trCount = (value: number) => new Intl.NumberFormat("tr-TR").format(value);

export default async function ApplicationsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const page = Math.max(1, Number(query.page ?? 1) || 1);
  const cookieHeader = (await cookies()).toString();
  const params = new URLSearchParams({ page: String(page), pageSize: "25" });
  for (const key of ["status", "review", "order", "q", "from", "to", "brand", "model", "assigneeId"] as const) if (query[key]) params.set(key, query[key]!);
  const [result, session] = await Promise.all([adminGet<Result>(`/applications?${params}`, cookieHeader), getAdminSession(cookieHeader)]);
  const roles = session?.user.roles ?? [];
  const canExport = roles.some((role) => role === "OWNER" || role === "MANAGER");
  const assignable = canExport ? await adminGet<Assignee[]>("/admin/users/assignable", cookieHeader) : [];
  const exportParams = new URLSearchParams(params);
  exportParams.delete("page"); exportParams.delete("pageSize");
  const preserved = new URLSearchParams();
  for (const [key, value] of params) if (!new Set(["page", "pageSize"]).has(key)) preserved.set(key, value);
  const pageHref = (value: number) => { const next = new URLSearchParams(preserved); next.set("page", String(value)); return `?${next}`; };

  return <AdminPage title="Başvuru yönetimi" description="Tarih, durum, araç ve satış danışmanına göre filtreleyin. Kişisel bilgiler rol ve atama kapsamına göre API tarafından korunur.">
    <form className="admin-filterbar" action="/admin/basvurular">
      <input name="q" defaultValue={query.q} placeholder="Müşteri, iletişim veya araç ara" aria-label="Başvurularda ara"/>
      <input name="from" type="date" defaultValue={query.from} aria-label="Başlangıç tarihi"/>
      <input name="to" type="date" defaultValue={query.to} aria-label="Bitiş tarihi"/>
      <select name="status" defaultValue={query.status ?? ""} aria-label="Başvuru durumu"><option value="">Tüm durumlar</option>{Object.entries(labels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select>
      <select name="review" defaultValue={query.review ?? ""} aria-label="İnceleme durumu"><option value="">Tüm incelemeler</option><option value="pending">Manuel inceleme bekliyor</option></select>
      <input name="brand" defaultValue={query.brand} placeholder="Marka" aria-label="Marka filtresi"/>
      <input name="model" defaultValue={query.model} placeholder="Model" aria-label="Model filtresi"/>
      {canExport && <select name="assigneeId" defaultValue={query.assigneeId ?? ""} aria-label="Satış danışmanı"><option value="">Tüm danışmanlar</option>{(assignable ?? []).map((person) => <option value={person.id} key={person.id}>{person.firstName} {person.lastName}</option>)}</select>}
      <select name="order" defaultValue={query.order ?? "desc"} aria-label="Tarih sıralaması"><option value="desc">En yeni önce</option><option value="asc">En eski önce</option></select>
      <button type="submit" className="admin-button">Filtrele</button>
      <Link className="admin-button admin-button-muted" href="/admin/basvurular">Filtreleri temizle</Link>
      {canExport && <a className="admin-button admin-button-muted" href={`${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api"}/applications/export.csv${exportParams.size ? `?${exportParams}` : ""}`}>CSV dışa aktar</a>}
    </form>
    {!result ? <EmptyState>Başvuru verisi alınamadı. Oturumu yenileyip tekrar deneyin.</EmptyState> : result.items.length === 0 ? <EmptyState>Bu filtrelerle eşleşen başvuru bulunmuyor. Filtreleri temizleyebilir veya tarih aralığını genişletebilirsiniz.</EmptyState> : <>
      <div className="admin-table-wrap admin-card"><table className="admin-table"><thead><tr><th>Başvuru</th><th>Müşteri</th><th>Araç</th><th>Değerleme aralığı</th><th>Atanan danışman</th><th>Durum</th><th>Tarih</th></tr></thead><tbody>
        {result.items.map((item) => <tr key={item.id}>
          <td><Link className="admin-link" href={`/admin/basvurular/${item.id}`}>{item.reference}</Link>{item.manualReviewRequired && <small>{item.valuation ? "Manuel inceleme · iç ML tahmini" : "Manuel inceleme"}</small>}</td>
          <td><strong>{item.customer?.firstName} {item.customer?.lastName}</strong><small>{item.customer?.phone}</small></td>
          <td>{item.vehicle ? `${item.vehicle.modelYear} ${item.vehicle.brand} ${item.vehicle.model}` : "—"}<small>{item.vehicle ? `${trCount(item.vehicle.mileage)} km` : ""}</small></td>
          <td>{item.valuation ? `${item.valuation.manualReviewRequired ? "Doğrulanmamış iç ML tahmini: " : ""}${formatTry(Number(item.valuation.marketLow))} – ${formatTry(Number(item.valuation.marketHigh))}` : item.manualReviewRequired ? "Uzman incelemesi" : "—"}</td>
          <td>{item.assignedUser ? `${item.assignedUser.firstName} ${item.assignedUser.lastName}` : "Atanmadı"}</td>
          <td><span className="admin-pill">{labels[item.status] ?? item.status}</span></td>
          <td>{new Date(item.createdAt).toLocaleDateString("tr-TR", { timeZone: "Europe/Istanbul" })}</td>
        </tr>)}
      </tbody></table></div>
      <div className="admin-pager"><span>{trCount(result.total)} kayıt · sayfa {trCount(result.page)}/{trCount(Math.max(1, result.pageCount))}</span><div>{page > 1 && <Link className="admin-button admin-button-muted" href={pageHref(page - 1)}>Önceki</Link>}{page < result.pageCount && <Link className="admin-button" href={pageHref(page + 1)}>Sonraki</Link>}</div></div>
    </>}
  </AdminPage>;
}

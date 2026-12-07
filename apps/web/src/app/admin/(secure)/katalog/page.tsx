import { cookies } from "next/headers";
import Link from "next/link";
import { adminGet, getAdminSession } from "@/lib/api";
import { AdminPage, EmptyState, StateBadge } from "@/features/admin/AdminPage";
import { CatalogProposalManager } from "@/features/admin/CatalogProposalManager";

export const dynamic = "force-dynamic";
type Summary = { catalogRevision: string | null; variants: number; combinations: number; support: Record<string, number>; brands: { name: string; variants: number }[] };
type RecordRow = { id: string; catalogRevision: string; modelYear: number; supportSnapshotId: string; supportStatus: string; modelFeatureMappingStatus: string; datasetRows: number | null; trainingRows: number | null; variant: { brand: string; series: string; label: string; bodyType: string; fuelType: string; transmission: string; engineSize: string; enginePower: string; drivetrain: string; equipmentPackage: string }; equipmentFitments: Array<{ equipmentKey: string; kind: string; evidenceReference: string; verifiedAt: string; verifier: { firstName: string; lastName: string } }> };
type Records = { page: number; pageSize: number; total: number; records: RecordRow[] };
type Releases = { activeRevision: string | null; releases: Parameters<typeof CatalogProposalManager>[0]["releases"]["releases"] };
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function CatalogPage({ searchParams }: Props) {
  const params = await searchParams;
  const get = (key: string) => typeof params[key] === "string" ? params[key] as string : "";
  const search = get("q").slice(0, 100);
  const support = get("support").slice(0, 40);
  const year = get("year");
  const page = Math.max(1, Number.parseInt(get("page") || "1", 10) || 1);
  const query = new URLSearchParams({ page: String(page) });
  if (search) query.set("q", search);
  if (support) query.set("support", support);
  if (year) query.set("year", year);
  const cookie = (await cookies()).toString();
  const [summary, result] = await Promise.all([
    adminGet<Summary>("/admin/catalog", cookie),
    adminGet<Records>(`/admin/catalog/records?${query}`, cookie)
  ]);
  const session = await getAdminSession(cookie);
  const isOwner = session?.user.roles.includes("OWNER") ?? false;
  const [proposals, releases, packageProposals] = isOwner ? await Promise.all([
    adminGet<Parameters<typeof CatalogProposalManager>[0]["proposals"]>("/admin/catalog/proposals", cookie),
    adminGet<Releases>("/admin/catalog/releases", cookie),
    adminGet<Parameters<typeof CatalogProposalManager>[0]["packageProposals"]>("/admin/catalog/package-proposals", cookie)
  ]) : [null, null, null];
  const pageLink = (next: number) => {
    const nextQuery = new URLSearchParams(query); nextQuery.set("page", String(next));
    return `/admin/katalog?${nextQuery}`;
  };
  return <AdminPage title="Merkezi araç kataloğu" description="Aktif PostgreSQL katalog sürümü, eğitim desteği ve kanıtlı yayın geçmişi.">
    {!summary || !result ? <EmptyState>Katalog API'sine erişilemiyor.</EmptyState> : <>
      <div className="admin-kpi-grid">
        <div className="admin-card admin-kpi"><p>Katalog sürümü</p><strong className="break-all text-xl">{summary.catalogRevision ?? "—"}</strong></div>
        <div className="admin-card admin-kpi"><p>Varyant</p><strong>{summary.variants.toLocaleString("tr-TR")}</strong></div>
        <div className="admin-card admin-kpi"><p>Teknik kombinasyon</p><strong>{summary.combinations.toLocaleString("tr-TR")}</strong></div>
        {Object.entries(summary.support).map(([status, count]) => <div className="admin-card admin-kpi" key={status}><p>Model desteği · {status}</p><strong>{count.toLocaleString("tr-TR")}</strong></div>)}
      </div>
      <form action="/admin/katalog" className="admin-card mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-sm">Marka, seri, paket veya motor<input name="q" maxLength={100} defaultValue={search} className="mt-1 w-full" placeholder="Fiat, Egea, Lounge…"/></label>
        <label className="text-sm">Model yılı<input name="year" type="number" min={1886} max={2100} defaultValue={year} className="mt-1 w-full" placeholder="2021"/></label>
        <label className="text-sm">Model veri desteği<select name="support" defaultValue={support} className="mt-1 w-full"><option value="">Tümü</option>{Object.keys(summary.support).map((key) => <option value={key} key={key}>{key}</option>)}</select></label>
        <div className="flex items-end gap-2"><button className="admin-button" type="submit">Filtrele</button><Link className="admin-button admin-button-secondary" href="/admin/katalog">Temizle</Link></div>
      </form>
      <div className="mt-4 flex items-center justify-between text-sm text-slate-500"><span>{result.total.toLocaleString("tr-TR")} sonuç · sayfa {result.page}</span><div className="flex gap-2">{page > 1 && <Link className="admin-button admin-button-secondary" href={pageLink(page - 1)}>Önceki</Link>}{page * result.pageSize < result.total && <Link className="admin-button admin-button-secondary" href={pageLink(page + 1)}>Sonraki</Link>}</div></div>
      {result.records.length ? <div className="mt-3 grid gap-3 lg:grid-cols-2">{result.records.map((row) => <article className="admin-card min-w-0" key={row.id}>
        <div className="admin-section-head"><div className="min-w-0"><h2>{row.variant.brand} {row.variant.series} · {row.variant.label}</h2><p>{row.modelYear} · {row.variant.engineSize} · {row.variant.enginePower}</p></div><StateBadge status={row.supportStatus}/></div>
        <p className="mt-3 break-words text-sm">{row.variant.fuelType} · {row.variant.transmission} · {row.variant.bodyType} · {row.variant.drivetrain}</p>
        <div className="mt-3 grid grid-cols-2 gap-2 text-sm"><p>Veri seti desteği: <strong>{row.datasetRows?.toLocaleString("tr-TR") ?? "Ölçülmedi"}</strong></p><p>Model uyumu: <strong>{row.modelFeatureMappingStatus}</strong></p><p>Eğitim örneği: <strong>{row.trainingRows?.toLocaleString("tr-TR") ?? "Ölçülmedi"}</strong></p><p>Katalog revizyonu: <strong>{row.catalogRevision}</strong></p></div>
        <details className="mt-3 border-t border-black/10 pt-3"><summary className="cursor-pointer text-sm font-semibold">Kanonik kimlik, destek ve donanım kanıtı</summary><p className="mt-2 break-all text-xs text-slate-500">Kombinasyon: {row.id} · Destek anlık görüntüsü: {row.supportSnapshotId} · Paket: {row.variant.equipmentPackage}</p>
          {row.equipmentFitments.length ? <ul className="mt-2 space-y-2">{row.equipmentFitments.map((item) => <li className="break-words text-xs" key={item.equipmentKey}><strong>{item.equipmentKey}</strong> · {item.kind} · {item.verifier.firstName} {item.verifier.lastName} · {new Date(item.verifiedAt).toLocaleDateString("tr-TR")}<span className="block text-slate-500">Kanıt: {item.evidenceReference}</span></li>)}</ul> : <p className="mt-2 text-xs text-slate-500">Doğrulanmış opsiyonel donanım kanıtı yok.</p>}
        </details>
      </article>)}</div> : <EmptyState>Bu filtrelerle katalog kaydı bulunamadı.</EmptyState>}
      {isOwner && proposals && releases && packageProposals && <CatalogProposalManager proposals={proposals} releases={releases} packageProposals={packageProposals} actorId={session!.user.id}/>}
    </>}
  </AdminPage>;
}

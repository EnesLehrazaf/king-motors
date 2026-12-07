import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { adminGet } from "@/lib/api";
import { AdminPage } from "@/features/admin/AdminPage";
import { AdminOverviewDashboard, type Overview } from "@/features/admin/AdminOverviewDashboard";

export const dynamic = "force-dynamic";
export default async function AdminOverviewPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const params = await searchParams;
  const days = params.days ?? "30";
  if (!["7", "30", "90", "365"].includes(days)) redirect("/admin?days=30");
  const cookieHeader = (await cookies()).toString();
  const data = await adminGet<Overview>(`/admin/overview?days=${days}`, cookieHeader);
  if (!data) return <AdminPage title="Genel bakış" description="Yönetim özeti yüklenemedi."><div className="admin-empty">API yanıt vermedi. Oturumu yenileyip tekrar deneyin.</div></AdminPage>;
  return <AdminOverviewDashboard data={data} days={days} />;
}

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AdminShell } from "@/features/admin/AdminShell";
import { adminGet, getAdminSession } from "@/lib/api";

export const dynamic = "force-dynamic";

export default async function SecureAdminLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const cookieStore = await cookies();
  const cookieHeader = cookieStore.toString();
  const session = await getAdminSession(cookieHeader);
  if (!session?.user?.id) redirect("/admin/giris");
  const overview = await adminGet<{ counts?: { reviewPending?: number } }>("/admin/overview", cookieHeader);
  return <AdminShell user={session.user} pendingReviews={overview?.counts?.reviewPending ?? null}>{children}</AdminShell>;
}

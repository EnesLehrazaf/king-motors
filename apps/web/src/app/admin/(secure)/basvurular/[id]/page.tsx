import { notFound } from "next/navigation";
import { cookies } from "next/headers";
import { fetchApplication } from "@/lib/api";
import { getAdminSession, adminGet } from "@/lib/api";
import { AdminApplicationDetail } from "@/features/admin/AdminApplicationDetail";

export const dynamic = "force-dynamic";

export default async function AdminApplicationDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const cookieStore = await cookies();
  const cookieHeader = cookieStore.toString();
  const [application, session] = await Promise.all([fetchApplication(id, cookieHeader), getAdminSession(cookieHeader)]);

  if (!application) {
    notFound();
  }

  const canAssign = !!session?.user.roles.some((role) => role === "OWNER" || role === "MANAGER");
  const assignable = canAssign ? await adminGet<Array<{id:string;firstName:string;lastName:string}>>("/admin/users/assignable", cookieHeader) : null;
  return <AdminApplicationDetail application={application} roles={session?.user.roles ?? []} assignableUsers={canAssign ? assignable ?? [] : undefined} />;
}

"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
import { logoutAdmin } from "@/lib/api";

export function AdminLogoutButton() {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function logout() {
    startTransition(async () => {
      await logoutAdmin().catch(() => null);
      router.push("/admin/giris");
      router.refresh();
    });
  }

  return (
    <button
      type="button"
      onClick={logout}
      disabled={isPending}
      className="inline-flex min-h-10 items-center gap-2 rounded-md border border-deepsea/10 bg-white/70 px-4 text-sm text-ivory/70 transition hover:border-champagne hover:text-ivory disabled:opacity-50"
    >
      <LogOut className="h-4 w-4" />
      Çıkış
    </button>
  );
}

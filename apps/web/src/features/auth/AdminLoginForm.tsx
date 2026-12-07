"use client";

import { useState, useTransition } from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";
import { LockKeyhole } from "lucide-react";
import { Button } from "@/components/Button";
import { loginAdmin } from "@/lib/api";
import { BrandEmblem } from "@/components/BrandEmblem";

export function AdminLoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [isPending, startTransition] = useTransition();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    startTransition(async () => {
      try {
        await loginAdmin(email, password);
        router.push("/admin");
        router.refresh();
      } catch {
        setError("Giriş başarısız. E-posta veya parolayı kontrol edin.");
      }
    });
  }

  return (
    <section className="w-full max-w-md rounded-lg border border-deepsea/10 bg-white/70 p-6 shadow-gold">
      <BrandEmblem tone="onLight" width={42} height={52} priority className="mb-4" />
      <LockKeyhole className="mb-5 h-8 w-8 text-[#176b42]" />
      <h1 className="text-2xl font-semibold">KING MOTORS Yönetim Paneli</h1>
      <p className="mt-3 text-sm leading-6 text-ivory/60">
        Kurum tarafından tanımlanmış kullanıcı hesabınızla giriş yapın. Oturum HTTP-only cookie ile korunur.
      </p>
      <form className="mt-6 grid gap-3" onSubmit={submit}>
        <label>
          <span className="label !text-[#344d41]">E-posta</span>
          <input className="field !border-[#80968a] !text-[#10231b]" type="email" required value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="username" autoCapitalize="none" autoCorrect="off" />
        </label>
        <label>
          <span className="label !text-[#344d41]">Parola</span>
          <input
            className="field !border-[#80968a] !text-[#10231b]"
            type="password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="current-password"
          />
        </label>
        {error && <p role="alert" aria-live="assertive" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm font-medium leading-5 text-red-900">{error}</p>}
        <Button type="submit" className="w-full !bg-[#176b42] !text-white hover:!bg-[#0f4e8c]" disabled={isPending || !email.trim() || !password}>
          {isPending ? "Giriş yapılıyor" : "Giriş yap"}
        </Button>
      </form>
    </section>
  );
}

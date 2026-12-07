"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { adminPost, type AdminUser } from "@/lib/api";

const roles = ["OWNER", "MANAGER", "SALES_REP", "EXPERT", "VIEWER"];
type LinkResult = { activationPath?: string; resetPath?: string; expiresAt: string; delivery: "local_manual_only" };

export function AdminUsersTable({ users }: { users: AdminUser[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [roleMap, setRoleMap] = useState<Record<string, string[]>>(() => Object.fromEntries(users.map((user) => [user.id, user.roles])));
  const [linkResult, setLinkResult] = useState<LinkResult | null>(null);
  const [formRoles, setFormRoles] = useState<string[]>(["VIEWER"]);

  async function update(id: string, active?: boolean) {
    setBusy(id); setError("");
    try {
      if (active === undefined) await adminPost(`/admin/users/${id}/roles`, { roles: roleMap[id] }, "PATCH");
      else await adminPost(`/admin/users/${id}/active`, { active }, "PATCH");
      router.refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "İşlem başarısız."); }
    finally { setBusy(""); }
  }

  async function createUser(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy("new"); setError(""); setLinkResult(null);
    const form = new FormData(event.currentTarget);
    try {
      const result = await adminPost<LinkResult & { userId: string }>("/admin/users", {
        email: form.get("email"), firstName: form.get("firstName"), lastName: form.get("lastName"), roles: formRoles
      });
      setLinkResult(result); event.currentTarget.reset(); setFormRoles(["VIEWER"]); router.refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Kullanıcı oluşturulamadı."); }
    finally { setBusy(""); }
  }

  async function issueAccountLink(user: AdminUser) {
    const action = user.isActive ? "30 dakikalık parola yenileme bağlantısı üretilecek ve tüm mevcut oturumları kapatılacak" : "önceki bağlantılar geçersiz kılınarak 30 dakikalık tek kullanımlık etkinleştirme bağlantısı üretilecek";
    if (!window.confirm(`${user.email} hesabı için ${action}. Devam edilsin mi?`)) return;
    setBusy(user.id); setError(""); setLinkResult(null);
    try { setLinkResult(await adminPost<LinkResult>(`/admin/users/${user.id}/${user.isActive ? "password-reset" : "activation"}`, {})); }
    catch (e) { setError(e instanceof Error ? e.message : "Bağlantı oluşturulamadı."); }
    finally { setBusy(""); }
  }

  async function revoke(user: AdminUser) {
    if (!window.confirm(`${user.email} hesabının tüm mevcut oturumları kapatılacak. Devam edilsin mi?`)) return;
    setBusy(user.id); setError(""); setLinkResult(null);
    try { await adminPost(`/admin/users/${user.id}/revoke-sessions`, {}); router.refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : "Oturumlar kapatılamadı."); }
    finally { setBusy(""); }
  }

  return <div className="space-y-5">
    <section className="admin-card"><div className="admin-section-head"><div><h2>Yeni kullanıcı</h2><p>Hesap devre dışı açılır; etkinleştirme bağlantısı tek kullanımlık ve 30 dakika geçerlidir.</p></div></div>
      <form className="admin-form-grid mt-4" onSubmit={createUser}>
        <label>Ad<input name="firstName" required maxLength={80}/></label><label>Soyad<input name="lastName" required maxLength={80}/></label>
        <label>E-posta<input name="email" type="email" required maxLength={254}/></label>
        <fieldset className="admin-form-wide flex flex-wrap gap-3 rounded-xl border border-slate-200 p-3"><legend className="px-1 text-xs font-semibold">İlk roller</legend>{roles.map((role) => <label className="inline-flex items-center gap-1 text-xs" key={role}><input type="checkbox" checked={formRoles.includes(role)} onChange={(event) => setFormRoles((current) => event.target.checked ? [...new Set([...current, role])] : current.filter((item) => item !== role))}/>{role}</label>)}</fieldset>
        <button className="admin-button admin-form-wide" disabled={busy === "new" || formRoles.length === 0}>{busy === "new" ? "Oluşturuluyor…" : "Kullanıcı oluştur ve yerel bağlantı üret"}</button>
      </form>
      {linkResult?.activationPath && <div className="admin-notice mt-4"><strong>Etkinleştirme bağlantısı (bir kez gösterilir)</strong><p className="mt-1">E-posta gönderilmedi. Bağlantıyı kullanıcıya güvenli yerel kanal üzerinden iletin. 30 dakika içinde kullanılmalı.</p><input readOnly value={linkResult.activationPath} className="mt-2 w-full" onFocus={(event) => event.currentTarget.select()}/></div>}
      {linkResult?.resetPath && <div className="admin-notice mt-4"><strong>Parola yenileme bağlantısı (bir kez gösterilir)</strong><p className="mt-1">Mevcut oturumlar anında geçersiz kılındı; bağlantı 30 dakika içinde kullanılmalı. E-posta gönderilmedi.</p><input readOnly value={linkResult.resetPath} className="mt-2 w-full" onFocus={(event) => event.currentTarget.select()}/></div>}
      {error && <p role="alert" className="admin-alert mt-3">{error}</p>}
    </section>
    <div className="admin-table-wrap admin-card">{error && <p role="alert" className="admin-alert m-4">{error}</p>}<table className="admin-table"><thead><tr><th>Kullanıcı</th><th>Yetkiler</th><th>Durum</th><th>Oturum / işlem</th></tr></thead><tbody>{users.map((user) => <tr key={user.id}>
      <td><strong>{user.firstName} {user.lastName}</strong><small>{user.email}</small></td>
      <td><div className="flex max-w-[420px] flex-wrap gap-x-3 gap-y-2">{roles.map((role) => <label key={role} className="inline-flex items-center gap-1 text-xs"><input type="checkbox" checked={roleMap[user.id]?.includes(role) ?? false} onChange={(event) => setRoleMap((map) => ({ ...map, [user.id]: event.target.checked ? [...new Set([...(map[user.id] ?? []), role])] : (map[user.id] ?? []).filter((item) => item !== role) }))}/>{role}</label>)}</div><button disabled={busy === user.id || !roleMap[user.id]?.length} onClick={() => void update(user.id)} className="admin-link mt-2">Yetkileri kaydet</button></td>
      <td>{user.isActive ? "Etkin" : "Devre dışı"}</td>
      <td><div className="flex flex-wrap gap-2"><button disabled={busy === user.id || !user.isActive} onClick={() => void update(user.id, false)} className="admin-button admin-button-muted">{user.isActive ? "Devre dışı bırak" : "Bağlantı gerekli"}</button><button disabled={busy === user.id} onClick={() => void issueAccountLink(user)} className="admin-button admin-button-muted">{user.isActive ? "Parola bağlantısı" : "Etkinleştirme bağlantısı"}</button><button disabled={busy === user.id} onClick={() => void revoke(user)} className="admin-button admin-button-muted">Oturumları kapat</button></div></td>
    </tr>)}</tbody></table></div>
  </div>;
}

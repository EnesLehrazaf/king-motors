import type { ValuationDraft, ValuationResult } from "@kingsauto/shared";

export type CustomerValuationSummary = Pick<ValuationResult, "marketLow" | "marketHigh" | "confidence" | "manualReviewRequired"> & {
  commercialOfferEligible: false;
  preliminary: true;
  warning: string;
};

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api";

export type AdminUser = { id: string; email: string; firstName: string; lastName: string; roles: string[]; isActive?: boolean };
export async function adminGet<T>(path: string, cookieHeader?: string): Promise<T | null> {
  try {
    const response = await fetch(`${apiUrl}${path}`, { cache: "no-store", credentials: "include", headers: cookieHeader ? { cookie: cookieHeader } : undefined });
    if (!response.ok) return null;
    return response.json() as Promise<T>;
  } catch { return null; }
}
export async function getAdminSession(cookieHeader?: string) {
  return adminGet<{ user: AdminUser }>("/auth/me", cookieHeader);
}
export async function updateAdminUserRoles(id: string, roles: string[]) { return postJson(`${apiUrl}/admin/users/${encodeURIComponent(id)}/roles`, { roles }, "PATCH"); }
export async function updateAdminUserActive(id: string, active: boolean) { return postJson(`${apiUrl}/admin/users/${encodeURIComponent(id)}/active`, { active }, "PATCH"); }
export async function assignApplication(id: string, userId: string | null) { return postJson(`${apiUrl}/applications/${encodeURIComponent(id)}/assignment`, { userId }); }
export async function adminPost<T>(path: string, payload: unknown, method = "POST"): Promise<T> { return postJson(`${apiUrl}${path}`, payload, method); }
export async function uploadAdminCatalogPackage<T>(file: File, baseRevision: string, sha256: string): Promise<T> {
  const data = new FormData();
  data.append("package", file, file.name);
  data.append("baseRevision", baseRevision);
  const response = await fetch(`${apiUrl}/admin/catalog/package-proposals`, {
    method: "POST", credentials: "include", body: data,
    headers: { "x-catalog-package-sha256": sha256 }
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { message?: unknown } | null;
    throw new Error(typeof body?.message === "string" ? body.message : `Paket yüklenemedi (HTTP ${response.status}).`);
  }
  return response.json() as Promise<T>;
}
async function uploadAdminCatalogImport<T>(path: string, file: File, values: Record<string, string> = {}): Promise<T> {
  const data = new FormData(); data.append("import", file, file.name);
  for (const [key, value] of Object.entries(values)) data.append(key, value);
  const response = await fetch(`${apiUrl}${path}`, { method: "POST", credentials: "include", body: data });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { message?: unknown } | null;
    throw new Error(typeof body?.message === "string" ? body.message : `Aktarım tamamlanamadı (HTTP ${response.status}).`);
  }
  return response.json() as Promise<T>;
}
export async function previewAdminCatalogImport<T>(file: File): Promise<T> {
  return uploadAdminCatalogImport<T>("/admin/catalog/import-preview", file);
}
export async function submitAdminCatalogImport<T>(file: File, baseRevision: string, previewFingerprint: string): Promise<T> {
  return uploadAdminCatalogImport<T>("/admin/catalog/import-proposals", file, { baseRevision, previewFingerprint });
}
export async function fetchApplicationPhoto(applicationId: string, photoId: string) {
  const response = await fetch(`${apiUrl}/applications/${encodeURIComponent(applicationId)}/photos/${encodeURIComponent(photoId)}`, { credentials: "include", cache: "no-store" });
  if (!response.ok) throw new Error("Fotoğraf açılamadı.");
  return response.blob();
}

export async function createApplication(draft: ValuationDraft, idempotencyKey: string) {
  let response: Response;
  try {
    response = await fetch(`${apiUrl}/applications`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
      body: JSON.stringify(draft)
    });
  } catch {
    throw new Error("NETWORK_ERROR");
  }

  if (!response.ok) {
    const details = await response.text().catch(() => "");
    throw new Error(`API_ERROR:${response.status}:${details}`);
  }

  const result = await response.json().catch(() => null) as {
    applicationId: string;
    reference: string;
    valuation: CustomerValuationSummary | null;
    manualReviewRequired?: boolean;
    manualReviewReason?: string | null;
  } | null;
  if (
    !result ||
    typeof result.applicationId !== "string" ||
    !result.applicationId ||
    typeof result.reference !== "string" ||
    !result.reference.startsWith("KNG-MTR-") ||
    (result.valuation !== null && (!Number.isFinite(result.valuation.marketLow) || !Number.isFinite(result.valuation.marketHigh))) ||
    (result.valuation !== null && (result.valuation.commercialOfferEligible !== false || result.valuation.preliminary !== true || typeof result.valuation.warning !== "string")) ||
    (result.valuation === null && result.manualReviewRequired !== true)
  ) {
    throw new Error("API_ERROR:502:Başvuru kaydı yanıtı doğrulanamadı.");
  }
  return result;
}

export async function fetchApplications(cookieHeader?: string) {
  try {
    const response = await fetch(`${apiUrl}/applications`, {
      cache: "no-store",
      credentials: "include",
      headers: cookieHeader ? { cookie: cookieHeader } : undefined
    });
    if (!response.ok) return [];
    return response.json();
  } catch {
    return [];
  }
}

export async function fetchApplication(id: string, cookieHeader?: string) {
  try {
    const response = await fetch(`${apiUrl}/applications/${id}`, {
      cache: "no-store",
      credentials: "include",
      headers: cookieHeader ? { cookie: cookieHeader } : undefined
    });
    if (!response.ok) return null;
    return response.json();
  } catch {
    return null;
  }
}

export async function updateApplicationStatus(id: string, status: string) {
  return postJson(`${apiUrl}/applications/${id}/status`, { status }, "PATCH");
}

export async function addApplicationNote(id: string, body: string) {
  return postJson(`${apiUrl}/applications/${id}/notes`, { body });
}

export async function addApplicationOffer(id: string, amount: number, note: string) {
  return postJson(`${apiUrl}/applications/${id}/offers`, { amount, note });
}

export async function reviewApplicationValuation(id: string, evidence: string) {
  return postJson(`${apiUrl}/applications/${id}/valuation-review`, { evidence });
}

export async function addApplicationAppointment(id: string, startsAt: string, location: string, note: string) {
  return postJson(`${apiUrl}/applications/${id}/appointments`, { startsAt, location, note });
}

export async function uploadApplicationPhotos(applicationId: string, files: File[]) {
  if (!files.length) return null;
  const formData = new FormData();
  files.forEach((file) => formData.append("photos", file));
  const response = await fetch(`${apiUrl}/applications/${applicationId}/photos`, {
    method: "POST",
    credentials: "include",
    body: formData
  });
  if (!response.ok) throw new Error("Fotoğraflar yüklenemedi.");
  return response.json();
}

export async function confirmVerification(type: "phone" | "email", target: string, code: string) {
  return postJson(`${apiUrl}/verifications/confirm`, { type, target, code });
}

export async function loginAdmin(email: string, password: string) {
  return postJson(`${apiUrl}/auth/login`, { email, password });
}

export async function logoutAdmin() {
  return postJson(`${apiUrl}/auth/logout`, {});
}

export function formatTry(value: number) {
  return new Intl.NumberFormat("tr-TR", {
    style: "currency",
    currency: "TRY",
    maximumFractionDigits: 0
  }).format(value);
}

async function postJson(url: string, payload: unknown, method = "POST") {
  const response = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(payload)
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { message?: unknown } | null;
    const message = typeof body?.message === "string" ? body.message : `İşlem tamamlanamadı (HTTP ${response.status}).`;
    throw new Error(message);
  }
  return response.json();
}

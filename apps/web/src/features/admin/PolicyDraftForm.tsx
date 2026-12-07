"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { adminPost } from "@/lib/api";

const costCategories = ["inspection", "mechanical_repair", "body_repair", "notary_transfer", "tax_accounting", "logistics", "marketing", "warranty_after_sales", "inventory_waiting", "capital_financing", "other_operations"];

export function PolicyDraftForm() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  async function createDraft(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setMessage("");
    const form = new FormData(event.currentTarget);
    const params = {
      costs: costCategories.map((category) => ({ category, method: "unknown" })),
      targets: {
        targetNetProfit: String(form.get("targetNetProfit")), minimumAcceptableProfit: String(form.get("minimumAcceptableProfit")),
        targetProfitMarginBps: Math.round(Number(form.get("targetProfitMarginPercent")) * 100),
        targetCostReturnBps: Math.round(Number(form.get("targetCostReturnPercent")) * 100), evidenceReference: String(form.get("evidenceReference"))
      },
      inventory: { expectedDays: Number(form.get("expectedDays")), annualCapitalRateBps: Math.round(Number(form.get("annualCapitalRatePercent")) * 100), evidenceReference: String(form.get("evidenceReference")) },
      stress: { salePriceDeclineBps: Math.round(Number(form.get("salePriceDeclinePercent")) * 100), extraInventoryDays: Number(form.get("extraInventoryDays")), unexpectedRepairCost: String(form.get("unexpectedRepairCost")), evidenceReference: String(form.get("evidenceReference")) }
    };
    try {
      await adminPost("/commercial-offers/policies", {
        policyKey: String(form.get("policyKey")), segmentKey: String(form.get("segmentKey")),
        effectiveFrom: new Date(`${String(form.get("effectiveFrom"))}T00:00:00+03:00`).toISOString(), effectiveTo: null, parameters: params
      });
      setMessage("Taslak kaydedildi. Tüm maliyetler bilinmiyor olarak işaretli; gerçek veri ve bağımsız kalibrasyon olmadan onaylanamaz veya etkinleştirilemez.");
      (event.currentTarget as HTMLFormElement).reset(); router.refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Taslak kaydedilemedi."); }
    finally { setBusy(false); }
  }
  return <section className="admin-card mb-5"><div className="admin-section-head"><div><h2>Politika taslağı</h2><p>Bu form fiyat politikası etkinleştirmez. Bilinmeyen maliyetler sıfır sayılmaz.</p></div></div>
    <form className="admin-form-grid mt-4" onSubmit={createDraft}>
      <label>Politika anahtarı<input name="policyKey" required minLength={1} maxLength={80} pattern="[a-z0-9][a-z0-9._-]{0,79}" placeholder="segment-policy-v1"/></label>
      <label>Kanonik segment kimliği<input name="segmentKey" required minLength={5} maxLength={128} placeholder="Katalogdan tam kombinasyon kimliği"/></label>
      <label>Geçerlilik başlangıcı<input name="effectiveFrom" type="date" required defaultValue={new Date().toISOString().slice(0, 10)}/></label>
      <label>Hesaplama dayanağı referansı<input name="evidenceReference" required minLength={3} maxLength={512} placeholder="İç politika veya doğrulanmış kaynak referansı"/></label>
      <label>Hedef net kâr (TL)<input name="targetNetProfit" type="number" min="0" step="0.01" required/></label>
      <label>Minimum kabul kârı (TL)<input name="minimumAcceptableProfit" type="number" min="0" step="0.01" required/></label>
      <label>Hedef kâr marjı (%)<input name="targetProfitMarginPercent" type="number" min="0" max="100" step="0.01" required/></label>
      <label>Maliyet getirisi hedefi (%)<input name="targetCostReturnPercent" type="number" min="0" max="100" step="0.01" required/></label>
      <label>Beklenen stok süresi (gün)<input name="expectedDays" type="number" min="1" max="3650" step="1" required/></label>
      <label>Yıllık sermaye maliyeti (%)<input name="annualCapitalRatePercent" type="number" min="0" max="100" step="0.01" required/></label>
      <label>Stres satış fiyatı düşüşü (%)<input name="salePriceDeclinePercent" type="number" min="0" max="100" step="0.01" required/></label>
      <label>Ek stok süresi (gün)<input name="extraInventoryDays" type="number" min="0" max="3650" step="1" required/></label>
      <label>Beklenmeyen onarım gideri (TL)<input name="unexpectedRepairCost" type="number" min="0" step="0.01" required/></label>
      <button className="admin-button admin-form-wide" disabled={busy}>{busy ? "Kaydediliyor…" : "Yalnızca taslak kaydet"}</button>
    </form>
    {error && <p className="admin-alert mt-3" role="alert">{error}</p>}{message && <p className="admin-notice mt-3" role="status">{message}</p>}
  </section>;
}

"use client";

import { useState, useTransition } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { CalendarDays, ClipboardList, FileText, PhoneCall, Save, Tag } from "lucide-react";
import { applicationStatuses } from "@kingsauto/shared";
import { Button } from "@/components/Button";
import {
  addApplicationAppointment,
  addApplicationNote,
  addApplicationOffer,
  reviewApplicationValuation,
  formatTry,
  updateApplicationStatus
} from "@/lib/api";
import { conditionLabels, equipmentLabels, partLabels } from "@/lib/catalog";
import { AssignmentControl } from "@/features/admin/AssignmentControl";
import { AdminPhotoPreview } from "@/features/admin/AdminPhotoPreview";

type DetailApplication = {
  id: string;
  reference: string;
  assignedUserId?: string | null;
  status: string;
  manualReviewRequired?: boolean;
  manualReviewReason?: string | null;
  createdAt: string;
  customer: {
    firstName: string;
    lastName: string;
    phone: string;
    email?: string | null;
    city: string;
    preferredCallTime?: string | null;
    note?: string | null;
    phoneVerifiedAt?: string | null;
    emailVerifiedAt?: string | null;
  };
  vehicle?: {
    brand: string;
    model: string;
    modelYear: number;
    trimPackage: string;
    mileage: number;
    fuelType: string;
    transmission: string;
    city: string;
    tramerAmount: string | number | null;
    heavyDamageRecord: boolean;
    authorizedServiceHistory: boolean;
    partConditions: Array<{ partKey: keyof typeof partLabels; condition: keyof typeof conditionLabels }>;
    equipment: Array<{ equipment: { key: keyof typeof equipmentLabels; label: string } }>;
  } | null;
  valuation?: {
    marketLow: string | number;
    marketHigh: string | number;
    offerLow: string | number;
    offerHigh: string | number;
    quickSale: string | number;
    confidence: string;
    commercialOfferEligible: boolean;
    modelArtifactSha256?: string | null;
    policyVersion?: string | null;
    manualReviewRequired: boolean;
    reviewedAt?: string | null;
    reviewEvidence?: string | null;
    calculationTrace?: {
      traceVersion?: string;
      requestFingerprint?: string;
      modelArtifactSha256?: string;
      catalogSupportSnapshotId?: string;
      catalogRevision?: string;
      rawMl?: { prediction?: number; rangeLow?: number; rangeHigh?: number };
      mlEvaluatedFactors?: string[];
      appliedAdjustments?: Array<{ id?: string; factor?: number; before?: number; after?: number; basis?: string }>;
      finalEstimate?: { marketLow?: number; marketHigh?: number };
      displayBand?: { policy?: "supported-centered-10-percent" | "limited-centered-15-percent" | "sparse-centered-20-percent" | "existing-adjusted-ml-range"; lowerFactor?: number | null; upperFactor?: number | null; verifiedConfidenceInterval?: false };
      manualReviewReasons?: string[];
    } | null;
  } | null;
  notes: Array<{ id: string; body: string; createdAt: string }>;
  offers: Array<{ id: string; amount: string | number; note?: string | null; createdAt: string }>;
  appointments: Array<{ id: string; startsAt: string; location: string; note?: string | null }>;
  photos: Array<{ id: string; kind: string; fileName: string; mimeType: string; size: number; createdAt: string }>;
  statusHistory: Array<{ id: string; fromStatus?: string | null; toStatus: string; createdAt: string }>;
};

const statusLabels: Record<string, string> = {
  new: "Yeni başvuru",
  toCall: "Aranacak",
  called: "Arandı",
  unreachable: "Ulaşılamadı",
  callAgain: "Tekrar aranacak",
  appointmentScheduled: "Randevu oluşturuldu",
  inspectionPending: "Ekspertiz bekleniyor",
  inspectionCompleted: "Ekspertiz tamamlandı",
  offerMade: "Teklif verildi",
  customerThinking: "Müşteri düşünüyor",
  purchased: "Satın alındı",
  negative: "Olumsuz",
  cancelled: "İptal edildi"
};

export function AdminApplicationDetail({ application, roles, assignableUsers }: { application: DetailApplication; roles: string[]; assignableUsers?: Array<{id:string;firstName:string;lastName:string}> }) {
  const canManage = roles.some((role) => role === "OWNER" || role === "MANAGER");
  const canOperate = canManage || roles.includes("SALES_REP");
  const [status, setStatus] = useState(application.status);
  const [note, setNote] = useState("");
  const [offerAmount, setOfferAmount] = useState("");
  const [offerNote, setOfferNote] = useState("");
  const [reviewEvidence, setReviewEvidence] = useState("");
  const [appointmentAt, setAppointmentAt] = useState("");
  const [appointmentLocation, setAppointmentLocation] = useState("KING MOTORS showroom");
  const [appointmentNote, setAppointmentNote] = useState("");
  const [message, setMessage] = useState("");
  const [isPending, startTransition] = useTransition();

  function runAction(action: () => Promise<unknown>, success: string) {
    setMessage("");
    startTransition(async () => {
      try {
        await action();
        setMessage(success);
        window.location.reload();
      } catch {
        setMessage("İşlem tamamlanamadı. API bağlantısını kontrol edin.");
      }
    });
  }

  return (
    <main className="min-h-screen bg-ink px-4 py-8 sm:px-6 lg:px-8">
      <section className="mx-auto max-w-7xl">
        <Link href="/admin/basvurular" className="text-sm text-champagne">
          Başvurulara dön
        </Link>

        <div className="mt-5 grid gap-5 lg:grid-cols-[1fr_360px]">
          <div className="space-y-5">
            <div className="rounded-lg border border-deepsea/10 bg-white/70 p-5">
              <p className="text-xs uppercase tracking-[0.14em] text-champagne">Başvuru detayı</p>
              <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
                <div>
                  <h1 className="text-3xl font-semibold">
                    {application.customer.firstName} {application.customer.lastName}
                  </h1>
                  <p className="mt-1 text-xs font-semibold tracking-wide text-ivory/55">{application.reference}</p>
                  <p className="mt-2 text-sm text-ivory/58">
                    {application.vehicle?.brand} {application.vehicle?.model} · {application.vehicle?.modelYear} · {application.vehicle?.trimPackage}
                  </p>
                </div>
                <span className="rounded-full border border-champagne/40 bg-champagne/10 px-4 py-2 text-sm text-champagne">
                  {statusLabels[application.status] ?? application.status}
                </span>
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-3">
              <SummaryCard label="Telefon" value={application.customer.phone} icon={PhoneCall} />
              <SummaryCard label="Şehir" value={application.customer.city} icon={ClipboardList} />
              <SummaryCard label="Tercih edilen saat" value={application.customer.preferredCallTime || "-"} icon={CalendarDays} />
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <VerificationCard label="Telefon doğrulama" verifiedAt={application.customer.phoneVerifiedAt} />
              <VerificationCard label="E-posta doğrulama" verifiedAt={application.customer.emailVerifiedAt} />
            </div>

            {application.valuation && (
              <div className="grid gap-3 md:grid-cols-4">
                <Metric label={application.valuation.manualReviewRequired ? "Doğrulanmamış iç ML tahmini" : "Piyasa aralığı"} value={`${formatTry(Number(application.valuation.marketLow))} - ${formatTry(Number(application.valuation.marketHigh))}`} />
                <Metric label="Ticari teklif" value={application.valuation.commercialOfferEligible ? `${formatTry(Number(application.valuation.offerLow))} - ${formatTry(Number(application.valuation.offerHigh))}` : "İnceleme onayı gerekli"} />
                <Metric label="Hızlı satış" value={application.valuation.commercialOfferEligible ? formatTry(Number(application.valuation.quickSale)) : "Oluşturulmadı"} />
                <Metric label="İstatistiksel güven" value={application.valuation.confidence === "unavailable" ? "Doğrulanmadı" : application.valuation.confidence} />
              </div>
            )}

            {application.manualReviewRequired && !application.valuation && <InfoPanel title="Uzman değerlendirmesi gerekli">
              <p className="text-sm leading-6 text-ivory/75">Seçilen katalog kombinasyonunun yıl düzeyindeki teknik eşleşmesi doğrulanmadı. Otomatik fiyat üretilmedi; araç teknik bilgileri uzman tarafından doğrulanana kadar ticari teklif oluşturulamaz.</p>
            </InfoPanel>}

            {application.valuation && <InfoPanel title="Değerleme denetim izi">
              {application.valuation.manualReviewRequired && <p className="mb-3 text-xs font-semibold text-champagne">Bu sayısal değer doğrulanmamış iç ML tahminidir; müşteri fiyatı veya ticari teklif değildir.</p>}
              <InfoRow label="Ham ML tahmini" value={Number.isFinite(application.valuation.calculationTrace?.rawMl?.prediction) ? formatTry(application.valuation.calculationTrace!.rawMl!.prediction!) : "Kayıtlı değil"} />
              <InfoRow label="Ham ML aralığı" value={Number.isFinite(application.valuation.calculationTrace?.rawMl?.rangeLow) && Number.isFinite(application.valuation.calculationTrace?.rawMl?.rangeHigh) ? `${formatTry(application.valuation.calculationTrace!.rawMl!.rangeLow!)} – ${formatTry(application.valuation.calculationTrace!.rawMl!.rangeHigh!)}` : "Kayıtlı değil"} />
              <InfoRow label="Gösterim politikası" value={application.valuation.calculationTrace?.displayBand?.policy === "supported-centered-10-percent" ? "Yeterli destek · merkez ±%5; güven aralığı değil" : application.valuation.calculationTrace?.displayBand?.policy === "limited-centered-15-percent" ? "Sınırlı destek · merkez ±%7,5; güven aralığı değil" : application.valuation.calculationTrace?.displayBand?.policy === "sparse-centered-20-percent" ? "Seyrek destek · merkez ±%10; güven aralığı değil" : application.valuation.calculationTrace?.displayBand?.policy === "existing-adjusted-ml-range" ? "Mevcut ML aralığı · destek yetersiz" : "Kayıtlı değil"} />
              <InfoRow label="Politika sürümü" value={application.valuation.policyVersion || "Kayıtlı değil"} />
              <InfoRow label="Model SHA-256" value={application.valuation.modelArtifactSha256 || application.valuation.calculationTrace?.modelArtifactSha256 || "Kayıtlı değil"} />
              <InfoRow label="Katalog destek anlık görüntüsü" value={application.valuation.calculationTrace?.catalogSupportSnapshotId || "Kayıtlı değil"} />
              <InfoRow label="Değerleme katalog sürümü" value={application.valuation.calculationTrace?.catalogRevision || "Kayıtlı değil"} />
              <InfoRow label="İz / istek özeti" value={`${application.valuation.calculationTrace?.traceVersion || "—"} · ${application.valuation.calculationTrace?.requestFingerprint?.slice(0, 16) || "—"}`} />
              <p className="mt-3 text-xs font-semibold text-ivory/60">ML tarafından değerlendirilmiş özellikler</p>
              <p className="mt-1 text-xs leading-5 text-ivory/70">{application.valuation.calculationTrace?.mlEvaluatedFactors?.join(", ") || "Kayıtlı değil"}</p>
              {!!application.valuation.calculationTrace?.appliedAdjustments?.length && <div className="mt-3 grid gap-2">{application.valuation.calculationTrace.appliedAdjustments.map((adjustment, index) => <div key={`${adjustment.id}-${index}`} className="rounded-md border border-deepsea/10 bg-white/50 p-3 text-xs"><strong>{adjustment.id} · çarpan {adjustment.factor}</strong><p className="mt-1">{adjustment.before && adjustment.after ? `${formatTry(adjustment.before)} → ${formatTry(adjustment.after)}` : ""}</p><p className="mt-1 text-ivory/55">{adjustment.basis}</p></div>)}</div>}
            </InfoPanel>}

            {application.valuation?.manualReviewRequired && (
              <InfoPanel title="Değerleme manuel incelemesi">
                <p className="text-sm text-ivory/70">
                  {application.valuation.reviewedAt
                    ? `İnceleme ${new Date(application.valuation.reviewedAt).toLocaleString("tr-TR")} tarihinde kaydedildi.`
                    : "İnceleme tamamlanmadan ticari teklif kaydedilemez. Onay yalnız OWNER veya MANAGER rolüne açıktır."}
                </p>
                {!!application.valuation.calculationTrace?.manualReviewReasons?.length && (
                  <ul className="mt-3 list-inside list-disc text-xs text-champagne">
                    {application.valuation.calculationTrace.manualReviewReasons.map((reason) => <li key={reason}>{reason}</li>)}
                  </ul>
                )}
                {!application.valuation.reviewedAt && canManage && (
                  <div className="mt-4 space-y-3">
                    <textarea
                      value={reviewEvidence}
                      onChange={(event) => setReviewEvidence(event.target.value)}
                      maxLength={1000}
                      minLength={12}
                      placeholder="Ekspertiz veya doğrulama kanıtını yazın (en az 12 karakter)."
                      className="min-h-24 w-full rounded-md border border-deepsea/15 bg-white/80 p-3 text-sm text-ink"
                    />
                    <Button disabled={isPending || reviewEvidence.trim().length < 12} onClick={() => runAction(() => reviewApplicationValuation(application.id, reviewEvidence), "İnceleme kanıtı kaydedildi")}>İncelemeyi kaydet</Button>
                  </div>
                )}
                {application.valuation.reviewEvidence && <p className="mt-3 text-xs text-ivory/55">Kanıt: {application.valuation.reviewEvidence}</p>}
              </InfoPanel>
            )}

            <div className="grid gap-5 lg:grid-cols-2">
              <InfoPanel title="Araç ve Hasar">
                <InfoRow label="Kilometre" value={`${application.vehicle?.mileage?.toLocaleString("tr-TR") ?? "-"} km`} />
                <InfoRow label="Yakıt / Vites" value={`${application.vehicle?.fuelType ?? "-"} / ${application.vehicle?.transmission ?? "-"}`} />
                <InfoRow label="Tramer" value={application.vehicle?.tramerAmount == null ? "Bilinmiyor" : formatTry(Number(application.vehicle.tramerAmount))} />
                <InfoRow label="Ağır hasar" value={application.vehicle?.heavyDamageRecord ? "Var" : "Yok"} />
                <InfoRow label="Yetkili servis" value={application.vehicle?.authorizedServiceHistory ? "Var" : "Yok"} />
              </InfoPanel>

              <InfoPanel title="Donanımlar">
                <div className="flex flex-wrap gap-2">
                  {application.vehicle?.equipment?.length ? (
                    application.vehicle.equipment.map((item) => (
                      <span key={item.equipment.key} className="rounded-full bg-deepsea/5 px-3 py-2 text-xs text-ivory/70">
                        {equipmentLabels[item.equipment.key] ?? item.equipment.label}
                      </span>
                    ))
                  ) : (
                    <p className="text-sm text-ivory/50">Donanım seçilmemiş.</p>
                  )}
                </div>
              </InfoPanel>
            </div>

            <InfoPanel title="Parça Durumları">
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {application.vehicle?.partConditions.map((part) => (
                  <div key={part.partKey} className="rounded-md border border-deepsea/10 bg-white/65 p-3 text-sm">
                    <p className="text-ivory/80">{partLabels[part.partKey] ?? part.partKey}</p>
                    <p className="mt-1 text-xs text-champagne">{conditionLabels[part.condition] ?? part.condition}</p>
                  </div>
                ))}
              </div>
            </InfoPanel>

            <InfoPanel title="Fotoğraflar">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {application.photos?.length ? (
                  application.photos.map((photo) => (
                    <div key={photo.id} className="rounded-md border border-deepsea/10 bg-white/70 p-4 text-sm">
                      <AdminPhotoPreview applicationId={application.id} photoId={photo.id} alt={`${application.vehicle?.brand ?? "Araç"} ${photo.kind} fotoğrafı`} />
                      <p className="font-semibold">{photo.fileName}</p>
                      <p className="mt-2 text-xs text-ivory/55">{photo.kind} · {photo.mimeType}</p>
                      <p className="mt-1 text-xs text-ivory/55">{Math.round(photo.size / 1024)} KB</p>
                    </div>
                  ))
                ) : (
                  <p className="text-sm text-ivory/50">Bu başvuruya henüz fotoğraf yüklenmemiş.</p>
                )}
              </div>
            </InfoPanel>
          </div>

          <aside className="space-y-5">
            {assignableUsers && <AssignmentControl applicationId={application.id} users={assignableUsers} currentId={application.assignedUserId} />}
            {canOperate && <ActionPanel title="Durum Değiştir" icon={Save}>
              <select className="field" value={status} onChange={(event) => setStatus(event.target.value)}>
                {applicationStatuses.map((item) => (
                  <option key={item} value={item} className="bg-ink">
                    {statusLabels[item]}
                  </option>
                ))}
              </select>
              <Button className="mt-3 w-full" disabled={isPending} onClick={() => runAction(() => updateApplicationStatus(application.id, status), "Durum güncellendi.")}>
                Kaydet
              </Button>
            </ActionPanel>}

            {canOperate && <ActionPanel title="Görüşme Notu" icon={FileText}>
              <textarea className="field min-h-28" value={note} onChange={(event) => setNote(event.target.value)} placeholder="Müşteri görüşme notu" />
              <Button className="mt-3 w-full" disabled={isPending || note.length < 3} onClick={() => runAction(() => addApplicationNote(application.id, note), "Not eklendi.")}>
                Not ekle
              </Button>
            </ActionPanel>}

            {canManage && <ActionPanel title="Teklif Gir" icon={Tag}>
              <input className="field" type="number" value={offerAmount} onChange={(event) => setOfferAmount(event.target.value)} placeholder="Teklif tutarı" />
              <textarea className="field mt-3 min-h-20" value={offerNote} onChange={(event) => setOfferNote(event.target.value)} placeholder="Teklif notu" />
              <Button className="mt-3 w-full" disabled={isPending || !offerAmount} onClick={() => runAction(() => addApplicationOffer(application.id, Number(offerAmount), offerNote), "Teklif kaydedildi.")}>
                Teklif kaydet
              </Button>
            </ActionPanel>}

            {canOperate && <ActionPanel title="Randevu Oluştur" icon={CalendarDays}>
              <input className="field" type="datetime-local" value={appointmentAt} onChange={(event) => setAppointmentAt(event.target.value)} />
              <input className="field mt-3" value={appointmentLocation} onChange={(event) => setAppointmentLocation(event.target.value)} placeholder="Lokasyon" />
              <textarea className="field mt-3 min-h-20" value={appointmentNote} onChange={(event) => setAppointmentNote(event.target.value)} placeholder="Randevu notu" />
              <Button className="mt-3 w-full" disabled={isPending || !appointmentAt || !appointmentLocation} onClick={() => runAction(() => addApplicationAppointment(application.id, appointmentAt, appointmentLocation, appointmentNote), "Randevu oluşturuldu.")}>
                Randevu kaydet
              </Button>
            </ActionPanel>}

            {message && <p className="rounded-md border border-champagne/30 bg-champagne/10 p-3 text-sm text-champagne">{message}</p>}

            <History title="Notlar" items={application.notes.map((item) => ({ id: item.id, title: item.body, subtitle: new Date(item.createdAt).toLocaleString("tr-TR") }))} />
            <History title="Teklifler" items={application.offers.map((item) => ({ id: item.id, title: formatTry(Number(item.amount)), subtitle: item.note || new Date(item.createdAt).toLocaleString("tr-TR") }))} />
            <History title="Randevular" items={application.appointments.map((item) => ({ id: item.id, title: new Date(item.startsAt).toLocaleString("tr-TR"), subtitle: item.location }))} />
            <History title="Başvuru durum geçmişi" items={application.statusHistory.map((item) => ({ id: item.id, title: `${item.fromStatus ? `${statusLabels[item.fromStatus] ?? item.fromStatus} → ` : ""}${statusLabels[item.toStatus] ?? item.toStatus}`, subtitle: new Date(item.createdAt).toLocaleString("tr-TR") }))} />
          </aside>
        </div>
      </section>
    </main>
  );
}

function SummaryCard({ label, value, icon: Icon }: { label: string; value: string; icon: LucideIcon }) {
  return (
    <div className="rounded-lg border border-deepsea/10 bg-white/70 p-5">
      <Icon className="mb-4 h-5 w-5 text-champagne" />
      <p className="text-xs uppercase tracking-[0.08em] text-ivory/50">{label}</p>
      <p className="mt-2 text-lg font-semibold">{value}</p>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-deepsea/10 bg-white/70 p-4">
      <p className="text-xs uppercase tracking-[0.08em] text-ivory/50">{label}</p>
      <p className="mt-2 text-base font-semibold text-champagne">{value}</p>
    </div>
  );
}

function InfoPanel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-deepsea/10 bg-white/70 p-5">
      <h2 className="mb-4 text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-deepsea/10 py-3 text-sm last:border-0">
      <span className="text-ivory/50">{label}</span>
      <span className="text-right font-medium">{value}</span>
    </div>
  );
}

function ActionPanel({ title, icon: Icon, children }: { title: string; icon: LucideIcon; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-deepsea/10 bg-white/70 p-5">
      <h2 className="mb-4 flex items-center gap-2 text-lg font-semibold">
        <Icon className="h-5 w-5 text-champagne" />
        {title}
      </h2>
      {children}
    </section>
  );
}

function History({ title, items }: { title: string; items: Array<{ id: string; title: string; subtitle: string }> }) {
  return (
    <section className="rounded-lg border border-deepsea/10 bg-white/70 p-5">
      <h2 className="mb-4 text-lg font-semibold">{title}</h2>
      <div className="space-y-2">
        {items.length === 0 && <p className="text-sm text-ivory/50">Henüz kayıt yok.</p>}
        {items.map((item) => (
          <div key={item.id} className="rounded-md bg-white/65 p-3 text-sm">
            <p className="text-ivory/80">{item.title}</p>
            <p className="mt-1 text-xs text-ivory/45">{item.subtitle}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function VerificationCard({ label, verifiedAt }: { label: string; verifiedAt?: string | null }) {
  return (
    <div className="rounded-lg border border-deepsea/10 bg-white/70 p-4">
      <p className="text-xs uppercase tracking-[0.08em] text-ivory/50">{label}</p>
      <p className={`mt-2 text-sm font-semibold ${verifiedAt ? "text-champagne" : "text-ivory/55"}`}>
        {verifiedAt ? `Doğrulandı · ${new Date(verifiedAt).toLocaleString("tr-TR")}` : "Henüz doğrulanmadı"}
      </p>
    </div>
  );
}

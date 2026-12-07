"use client";

import { motion, useReducedMotion, type MotionProps } from "framer-motion";
import { ArrowLeft, ArrowRight, Banknote, Camera, Check, CheckCircle2, Home, Info, KeyRound, ShieldAlert, ShieldCheck, Sparkles, UploadCloud, Wrench } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import type { PartCondition, ValuationDraft, VehiclePartKey } from "@kingsauto/shared";
import { equipmentValues, vehiclePartKeys } from "@kingsauto/shared";
import { Button } from "@/components/Button";
import { BrandEmblem } from "@/components/BrandEmblem";
import { conditionLabels, createCatalogView, equipmentLabels, partLabels, selectOptions, unspecifiedCatalogFilterValue, vehicleSelectionOrder, type CatalogPackage, type VehicleSelectionField, type VehicleSelectionFilters } from "@/lib/catalog";
import { createApplication, formatTry, uploadApplicationPhotos, type CustomerValuationSummary } from "@/lib/api";
import { arabamExpertiseSvgSource } from "./arabamExpertiseSvg";

const storageKey = "kingauto-valuation-draft-v2";
const applicationAttemptStorageKey = "kingauto-application-idempotency-v1";
const arabamSvgPathByPart: Partial<Record<VehiclePartKey, string>> = {
  frontBumper: "path-item12",
  rearBumper: "path-item13",
  hood: "path-item10",
  trunkLid: "path-item2",
  roof: "path-item6",
  rightFrontFender: "path-item9",
  leftFrontFender: "path-item11",
  rightRearFender: "path-item1",
  leftRearFender: "path-item3",
  rightFrontDoor: "path-item5",
  leftFrontDoor: "path-item8",
  rightRearDoor: "path-item4",
  leftRearDoor: "path-item7"
};

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => item === undefined ? "null" : canonicalJson(item)).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).filter((key) => record[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

async function fingerprintApplicationPayload(draft: ValuationDraft): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson(draft));
  const digest = await window.crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function clearApplicationAttemptStorage() {
  try {
    window.sessionStorage.removeItem(applicationAttemptStorageKey);
  } catch {
    // Storage may be disabled; the in-memory attempt remains the fallback.
  }
}

const defaultParts = Object.fromEntries(vehiclePartKeys.map((key) => [key, "unknown"])) as Record<
  VehiclePartKey,
  PartCondition
>;

const defaultDraft: ValuationDraft = {
  customer: {
    firstName: "",
    lastName: "",
    phone: "",
    city: "İstanbul"
  },
  vehicle: {
    catalogRevision: "",
    catalogCombinationId: "",
    brand: "",
    model: "",
    modelYear: 0,
    bodyType: "",
    fuelType: "",
    transmission: "",
    engineSize: "",
    enginePower: "",
    drivetrain: "",
    trimPackage: "",
    mileage: 0,
    color: "",
    city: ""
  },
  damage: {
    tramerAmount: null,
    heavyDamageRecord: false,
    accidentHistory: "",
    mechanicalIssues: "",
    brokenEquipment: "",
    authorizedServiceHistory: true,
    maintenanceHistory: "",
    inspectionValidUntil: "",
    tireCondition: "İyi",
    spareKey: true,
    commercialUseHistory: false,
    smoking: false
  },
  equipment: [],
  parts: defaultParts,
  consents: {
    kvkkNotice: false,
    offerContact: false,
    marketing: false
  }
};

const steps = ["Araç", "Teknik", "Hasar", "Donanım", "İletişim", "Sonuç"];
const defaultVehicleSelectionFilters: VehicleSelectionFilters = {
  brand: "",
  modelYear: "",
  model: "",
  bodyType: "",
  fuelType: "",
  transmission: "",
  drivetrain: ""
};
const unspecifiedOptionLabels = { [unspecifiedCatalogFilterValue]: "Belirtilmemiş" };

const conditionVisuals: Record<PartCondition, { fill: string; border: string }> = {
  original: { fill: "#DCFCE7", border: "#16803D" },
  localPaint: { fill: "#FDE68A", border: "#D6A800" },
  painted: { fill: "#93C5FD", border: "#2563EB" },
  replaced: { fill: "#FCA5A5", border: "#DC2626" },
  damaged: { fill: "#D8B4FE", border: "#9333EA" },
  unknown: { fill: "#E5E7EB", border: "#9CA3AF" }
};

type AnchorRect = { left: number; top: number; width: number; height: number };
type PartPopoverState = { part: VehiclePartKey; anchor: AnchorRect; left: number; top: number };
type PartNoticeState = { part: VehiclePartKey; condition: PartCondition; left: number; top: number };

function rectSnapshot(rect: DOMRect): AnchorRect {
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
}

function floatingPosition(anchor: AnchorRect, width: number, height: number) {
  const left = Math.max(12, Math.min(anchor.left + anchor.width / 2 - width / 2, window.innerWidth - width - 12));
  const below = anchor.top + anchor.height + 8;
  const top = below + height <= window.innerHeight - 12
    ? below
    : Math.max(12, anchor.top - height - 8);
  return { left, top };
}

function ensurePartHitTargets(host: HTMLDivElement) {
  const svg = host.querySelector<SVGSVGElement>("svg");
  if (!svg || svg.querySelector(".valuation-car-map-hit-targets")) return;
  const interactionLayer = document.createElementNS("http://www.w3.org/2000/svg", "g");
  interactionLayer.setAttribute("class", "valuation-car-map-hit-targets");
  interactionLayer.setAttribute("aria-label", "Araç parçası seçim alanları");
  for (const [part, sourceId] of Object.entries(arabamSvgPathByPart) as Array<[VehiclePartKey, string]>) {
    const source: SVGPathElement | null = svg.querySelector<SVGPathElement>(`#${sourceId}`);
    if (!source) continue;
    const hitTarget = source.cloneNode(false) as SVGPathElement;
    const transforms: string[] = [];
    let ancestor: Element | null = source;
    while (ancestor && ancestor !== svg) {
      const transform = ancestor.getAttribute("transform");
      if (transform) transforms.unshift(transform);
      ancestor = ancestor.parentElement;
    }
    hitTarget.removeAttribute("id");
    if (transforms.length) hitTarget.setAttribute("transform", transforms.join(" "));
    hitTarget.setAttribute("data-part", part);
    hitTarget.setAttribute("data-hit-target", "true");
    hitTarget.setAttribute("fill", "transparent");
    hitTarget.setAttribute("stroke", "transparent");
    hitTarget.setAttribute("stroke-width", "2");
    hitTarget.setAttribute("pointer-events", "all");
    hitTarget.setAttribute("tabindex", "0");
    hitTarget.setAttribute("role", "button");
    hitTarget.setAttribute("aria-label", partLabels[part]);
    hitTarget.setAttribute("aria-pressed", "false");
    interactionLayer.append(hitTarget);
  }
  svg.append(interactionLayer);
}

export function ValuationWizard({ catalog }: { catalog: CatalogPackage | null }) {
  const reduceMotion = useReducedMotion();
  const applicationSubmitGateRef = useRef(false);
  const applicationAttemptRef = useRef<{ payload: string; key: string } | null>(null);
  const partNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stepHeadingRef = useRef<HTMLHeadingElement>(null);
  const previousStepRef = useRef(0);
  const [draft, setDraft] = useState<ValuationDraft>(() => ({ ...defaultDraft, vehicle: { ...defaultDraft.vehicle, catalogRevision: catalog?.catalogRevision ?? "" } }));
  const [vehicleFilters, setVehicleFilters] = useState<VehicleSelectionFilters>(defaultVehicleSelectionFilters);
  const [step, setStep] = useState(0);
  const [activePart, setActivePart] = useState<VehiclePartKey>("frontBumper");
  const [partPopover, setPartPopover] = useState<PartPopoverState | null>(null);
  const [partNotice, setPartNotice] = useState<PartNoticeState | null>(null);
  const [result, setResult] = useState<CustomerValuationSummary | null>(null);
  const [applicationId, setApplicationId] = useState<string | null>(null);
  const [applicationReference, setApplicationReference] = useState<string | null>(null);
  const [photos, setPhotos] = useState<File[]>([]);
  const [uploadMessage, setUploadMessage] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [draftReady, setDraftReady] = useState(false);
  const [pendingSavedDraft, setPendingSavedDraft] = useState<{ draft: ValuationDraft; vehicleSummary: string } | null>(null);
  const { brands, getSelectionOptions, getFilteredVehicleVersions, reconcileSelection } = useMemo(() => createCatalogView(catalog), [catalog]);
  const models = getSelectionOptions(vehicleFilters, "model");
  const modelYears = getSelectionOptions(vehicleFilters, "modelYear");
  const bodyTypes = getSelectionOptions(vehicleFilters, "bodyType");
  const fuelTypes = getSelectionOptions(vehicleFilters, "fuelType");
  const transmissions = getSelectionOptions(vehicleFilters, "transmission");
  const drivetrains = getSelectionOptions(vehicleFilters, "drivetrain");
  const versions = getFilteredVehicleVersions(vehicleFilters);
  const selectedVersion = versions.find((item) => item.id === draft.vehicle.catalogCombinationId);
  const versionStageTitle = !vehicleFilters.brand
    ? "Marka seçin"
    : !vehicleFilters.modelYear
      ? "Model yılını seçin"
      : !vehicleFilters.model
        ? "Modelinizi seçin"
        : !vehicleFilters.bodyType || !vehicleFilters.fuelType || !vehicleFilters.transmission || !vehicleFilters.drivetrain
          ? "Teknik özellikleri seçin"
          : "Versiyonunuzu seçin";
  const versionStageDescription = !vehicleFilters.brand
    ? "Marka seçimiyle başlayın. Sonraki seçenekler aktif katalogdaki araç kayıtlarına göre açılır."
    : !vehicleFilters.modelYear
      ? "Şimdi model yılını seçin; yalnızca bu marka için katalogda kayıtlı yıllar listelenir."
      : !vehicleFilters.model
        ? "Modeli seçin. Yakıt, vites ve çekiş seçenekleri model seçiminizden sonra belirlenir."
        : !vehicleFilters.bodyType
          ? "Gövde tipini seçin; bu model ve yıl için mevcut katalog değerleri gösterilir."
          : !vehicleFilters.fuelType
            ? "Yakıt tipini seçerek teknik eşleşmeyi daraltın."
            : !vehicleFilters.transmission
              ? "Vites tipini seçin."
              : !vehicleFilters.drivetrain
                ? "Çekiş tipini seçerek versiyonları görüntüleyin."
                : selectedVersion ? "Seçilen versiyonun katalog teknik bilgileri aşağıda gösteriliyor." : "Bu seçimle eşleşen katalog versiyonlarından birini seçin.";

  useEffect(() => {
    if (previousStepRef.current === step) return;
    previousStepRef.current = step;
    let secondFrame = 0;
    const frame = requestAnimationFrame(() => {
      secondFrame = requestAnimationFrame(() => {
        const heading = stepHeadingRef.current;
        if (!heading) return;
        const stickyHeader = document.querySelector<HTMLElement>("header.sticky");
        const stickyHeight = stickyHeader ? Math.max(0, stickyHeader.getBoundingClientRect().bottom) : 0;
        const top = Math.max(0, window.scrollY + heading.getBoundingClientRect().top - stickyHeight - 14);
        window.scrollTo({ top, behavior: reduceMotion ? "instant" : "smooth" });
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      if (secondFrame) cancelAnimationFrame(secondFrame);
    };
  }, [step, reduceMotion]);

  useEffect(() => {
    if (!catalog) return;
    const saved = window.localStorage.getItem(storageKey);
    if (saved) {
      try {
        const parsed = JSON.parse(saved) as Partial<ValuationDraft>;
        const savedVehicle = { ...defaultDraft.vehicle, ...(parsed.vehicle ?? {}) };
        const safeSavedVehicle = savedVehicle.brand === "Jaguar" ? { ...defaultDraft.vehicle } : savedVehicle;
        const sameRevision = safeSavedVehicle.catalogRevision === catalog.catalogRevision;
        const combination = sameRevision ? catalog.combinations.find((item) => item.id === safeSavedVehicle.catalogCombinationId) : undefined;
        const variant = combination ? catalog.variants.find((item) => item.id === combination.variantId) : undefined;
        const restoredVehicle = variant && combination ? {
          ...safeSavedVehicle,
          catalogRevision: catalog.catalogRevision,
          catalogCombinationId: combination.id,
          brand: variant.brand,
          model: variant.series,
          modelYear: combination.modelYear,
          trimPackage: variant.label,
          bodyType: combination.verifiedVehicleSpecs?.bodyType ?? variant.bodyType,
          fuelType: variant.fuelType,
          transmission: variant.transmission,
          engineSize: combination.verifiedVehicleSpecs?.engineSize ?? variant.engineSize,
          enginePower: combination.verifiedVehicleSpecs?.enginePower ?? variant.enginePower,
          drivetrain: combination.verifiedVehicleSpecs?.drivetrain ?? variant.drivetrain
        } : {
          ...safeSavedVehicle,
          catalogRevision: catalog.catalogRevision,
          catalogCombinationId: "",
          brand: "",
          model: "",
          modelYear: 0,
          trimPackage: "",
          bodyType: "",
          fuelType: "",
          transmission: "",
          engineSize: "",
          enginePower: "",
          drivetrain: ""
        };
        const vehicle = Object.fromEntries(
          Object.entries(restoredVehicle).filter(([key]) => !["ownerIsSeller", "tradeIn", "saleTiming"].includes(key))
        ) as ValuationDraft["vehicle"];
        const restoredDraft = {
          ...defaultDraft,
          ...parsed,
          customer: {
            firstName: parsed.customer?.firstName ?? "",
            lastName: parsed.customer?.lastName ?? "",
            phone: parsed.customer?.phone ?? "",
            city: parsed.customer?.city ?? "İstanbul"
          },
          vehicle,
          damage: { ...defaultDraft.damage, ...(parsed.damage ?? {}) },
          parts: { ...defaultParts, ...(parsed.parts ?? {}) }
        } as ValuationDraft;
        const vehicleSummary = [safeSavedVehicle.brand, safeSavedVehicle.model, safeSavedVehicle.modelYear, safeSavedVehicle.trimPackage].filter(Boolean).join(" · ") || "Araç seçimi bulunmuyor";
        setPendingSavedDraft({ draft: restoredDraft, vehicleSummary });
      } catch {
        window.localStorage.removeItem(storageKey);
        setDraftReady(true);
      }
    } else setDraftReady(true);
  }, [catalog]);

  useEffect(() => {
    if (draftReady) window.localStorage.setItem(storageKey, JSON.stringify(draft));
  }, [draft, draftReady]);

  function resumeSavedDraft() {
    if (!pendingSavedDraft) return;
    const vehicle = pendingSavedDraft.draft.vehicle;
    setVehicleFilters(vehicle.catalogCombinationId ? {
      brand: vehicle.brand,
      modelYear: String(vehicle.modelYear),
      model: vehicle.model,
      bodyType: vehicle.bodyType || unspecifiedCatalogFilterValue,
      fuelType: vehicle.fuelType || unspecifiedCatalogFilterValue,
      transmission: vehicle.transmission || unspecifiedCatalogFilterValue,
      drivetrain: vehicle.drivetrain || unspecifiedCatalogFilterValue
    } : { ...defaultVehicleSelectionFilters });
    setDraft(pendingSavedDraft.draft);
    setPendingSavedDraft(null);
    setDraftReady(true);
  }

  function startFreshDraft() {
    window.localStorage.removeItem(storageKey);
    setVehicleFilters({ ...defaultVehicleSelectionFilters });
    setDraft({ ...defaultDraft, vehicle: { ...defaultDraft.vehicle, catalogRevision: catalog?.catalogRevision ?? "" } });
    setPendingSavedDraft(null);
    setDraftReady(true);
  }

  useEffect(() => () => {
    if (partNoticeTimerRef.current) clearTimeout(partNoticeTimerRef.current);
  }, []);

  const progress = Math.round(((step + 1) / steps.length) * 100);

  function patchVehicle(value: Partial<ValuationDraft["vehicle"]>) {
    setDraft((current) => ({ ...current, vehicle: { ...current.vehicle, ...value } }));
  }

  function selectVehicleFilter(field: VehicleSelectionField, value: string) {
    const nextFilters = reconcileSelection(vehicleFilters, field, value);
    setVehicleFilters(nextFilters);
    const matchingVersions = getFilteredVehicleVersions(nextFilters);
    const retainedVersion = matchingVersions.find((item) => item.id === draft.vehicle.catalogCombinationId);
    const vehicleVersion = retainedVersion ?? (matchingVersions.length === 1 ? matchingVersions[0] : undefined);
    setDraft((current) => {
      const vehicle = {
        ...current.vehicle,
        brand: nextFilters.brand,
        model: nextFilters.model,
        modelYear: Number(nextFilters.modelYear) || 0,
        catalogCombinationId: "",
        trimPackage: "",
        bodyType: "",
        fuelType: "",
        transmission: "",
        engineSize: "",
        enginePower: "",
        drivetrain: ""
      };
      if (!vehicleVersion) return { ...current, vehicle };
      return {
        ...current,
        vehicle: {
          ...vehicle,
          catalogRevision: catalog?.catalogRevision ?? current.vehicle.catalogRevision,
          catalogCombinationId: vehicleVersion.id,
          trimPackage: vehicleVersion.label,
          bodyType: vehicleVersion.bodyType,
          fuelType: vehicleVersion.fuelType,
          transmission: vehicleVersion.transmission,
          engineSize: vehicleVersion.engineSize,
          enginePower: vehicleVersion.enginePower,
          drivetrain: vehicleVersion.drivetrain
        }
      };
    });
  }

  function selectVersion(combinationId: string) {
    const vehicleVersion = versions.find((item) => item.id === combinationId);
    if (!vehicleVersion) {
      patchVehicle({ catalogCombinationId: "", trimPackage: "", bodyType: "", fuelType: "", transmission: "", engineSize: "", enginePower: "", drivetrain: "" });
      return;
    }
    patchVehicle({
      catalogCombinationId: vehicleVersion.id,
      trimPackage: vehicleVersion.label,
      bodyType: vehicleVersion.bodyType,
      fuelType: vehicleVersion.fuelType,
      transmission: vehicleVersion.transmission,
      engineSize: vehicleVersion.engineSize,
      enginePower: vehicleVersion.enginePower,
      drivetrain: vehicleVersion.drivetrain
    });
  }

  function patchCustomer(value: Partial<ValuationDraft["customer"]>) {
    setDraft((current) => ({ ...current, customer: { ...current.customer, ...value } }));
  }

  function patchDamage(value: Partial<ValuationDraft["damage"]>) {
    setDraft((current) => ({ ...current, damage: { ...current.damage, ...value } }));
  }

  function setPartCondition(partKey: VehiclePartKey, condition: PartCondition) {
    setDraft((current) => ({
      ...current,
      parts: { ...current.parts, [partKey]: condition }
    }));
  }

  function openPartPopover(part: VehiclePartKey, anchor: AnchorRect) {
    setActivePart(part);
    setPartNotice(null);
    setPartPopover({ part, anchor, ...floatingPosition(anchor, 272, 282) });
  }

  function updatePartCondition(partKey: VehiclePartKey, condition: PartCondition, anchor: AnchorRect) {
    setActivePart(partKey);
    setPartCondition(partKey, condition);
    setPartPopover(null);
    const position = floatingPosition(anchor, 250, 44);
    setPartNotice({ part: partKey, condition, left: position.left, top: position.top });
    if (partNoticeTimerRef.current) clearTimeout(partNoticeTimerRef.current);
    partNoticeTimerRef.current = setTimeout(() => setPartNotice(null), 1500);
  }

  function toggleEquipment(key: string) {
    setDraft((current) => ({
      ...current,
      equipment: current.equipment.includes(key as never)
        ? current.equipment.filter((item) => item !== key)
        : [...current.equipment, key as never]
    }));
  }

  async function submit() {
    if (applicationSubmitGateRef.current) return;
    applicationSubmitGateRef.current = true;
    setIsSubmitting(true);
    setError("");
    setUploadMessage("");
    const normalizedDraft: ValuationDraft = {
      ...draft,
      customer: {
        ...draft.customer,
        city: draft.customer.city || draft.vehicle.city || "İstanbul"
      }
    };
    try {
      const payloadFingerprint = await fingerprintApplicationPayload(normalizedDraft);
      if (applicationAttemptRef.current?.payload !== payloadFingerprint) {
        let savedAttempt: { payload: string; key: string } | null = null;
        try {
          const saved = window.sessionStorage.getItem(applicationAttemptStorageKey);
          savedAttempt = saved ? JSON.parse(saved) as { payload: string; key: string } : null;
        } catch {
          savedAttempt = null;
        }
        applicationAttemptRef.current = savedAttempt?.payload === payloadFingerprint
          ? savedAttempt
          : { payload: payloadFingerprint, key: window.crypto.randomUUID() };
        try {
          window.sessionStorage.setItem(applicationAttemptStorageKey, JSON.stringify(applicationAttemptRef.current));
        } catch {
          // The in-memory key still protects retries for this page session when storage is unavailable.
        }
      }
      const response = await createApplication(normalizedDraft, applicationAttemptRef.current.key);
      applicationAttemptRef.current = null;
      clearApplicationAttemptStorage();
      setApplicationId(response.applicationId);
      setApplicationReference(response.reference);
      setResult(response.valuation);
      window.localStorage.removeItem(storageKey);

      if (photos.length) {
        try {
          await uploadApplicationPhotos(response.applicationId, photos);
          setUploadMessage(`${photos.length} fotoğraf başvuruya eklendi.`);
        } catch {
          setUploadMessage("Başvurunuz alındı; ancak fotoğraflar yüklenemedi. JPG, PNG, WEBP veya AVIF formatında, 6 MB altında yeniden denenebilir.");
        }
      }
      setStep(5);
    } catch (caughtError) {
      const message = caughtError instanceof Error ? caughtError.message : "";
      if (message.startsWith("API_ERROR:409:")) {
        applicationAttemptRef.current = null;
        clearApplicationAttemptStorage();
      }
      if (message.startsWith("NETWORK_ERROR")) {
        setError("Başvuru kaydedilemedi. Bağlantınızı kontrol edip tekrar deneyin.");
        return;
      }
      setError(readApplicationError(message));
    } finally {
      applicationSubmitGateRef.current = false;
      setIsSubmitting(false);
    }
  }

  const canContinue = useMemo(() => {
    if (step === 0) {
      return Boolean(
        draft.vehicle.brand &&
          draft.vehicle.model &&
          draft.vehicle.modelYear &&
          draft.vehicle.catalogCombinationId &&
          draft.vehicle.trimPackage &&
          draft.vehicle.bodyType &&
          draft.vehicle.fuelType &&
          draft.vehicle.transmission &&
          Boolean(selectedVersion)
      );
    }
    if (step === 1) {
      return Boolean(draft.vehicle.mileage > 0 && draft.vehicle.color && draft.vehicle.city);
    }
    if (step === 2) {
      return draft.damage.tramerStatus === "present"
        ? draft.damage.tramerAmount !== null && draft.damage.tramerAmount > 0
        : draft.damage.tramerStatus === "none"
          ? draft.damage.tramerAmount === 0
          : draft.damage.tramerStatus === "unknown" && draft.damage.tramerAmount === null;
    }
    if (step === 4) {
      return (
        draft.customer.firstName &&
        draft.customer.lastName &&
        draft.customer.phone.replace(/\D/g, "").length >= 10 &&
        draft.consents.kvkkNotice &&
        draft.consents.offerContact
      );
    }
    return true;
  }, [draft, selectedVersion, step]);
  return (
    <section className="valuation-shell mx-auto max-w-[1500px] px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
      {pendingSavedDraft && <div className="fixed inset-0 z-[100] grid place-items-center bg-[#06191a]/55 p-4" role="dialog" aria-modal="true" aria-labelledby="saved-draft-title">
        <div className="w-full max-w-lg rounded-2xl border border-[#0f4e8c]/15 bg-white p-6 shadow-2xl">
          <h2 id="saved-draft-title" className="text-xl font-semibold text-[#06191a]">Kaydedilmiş başvurunuz bulundu</h2>
          <p className="mt-3 text-sm leading-6 text-[#06191a]/70">Önceki araç seçimi: <strong>{pendingSavedDraft.vehicleSummary}</strong>. Devam etmeden önce bu araç seçimini onaylayın. Yıl veya versiyon değiştirildiğinde eski katalog kimliği temizlenir.</p>
          <div className="mt-5 flex flex-wrap justify-end gap-3">
            <Button type="button" variant="ghost" onClick={startFreshDraft}>Yeni başvuru</Button>
            <Button type="button" onClick={resumeSavedDraft}>Bu seçimi sürdür</Button>
          </div>
        </div>
      </div>}
      <aside className="valuation-rail" aria-label="Değerleme adımları">
        <div className="valuation-rail-brand"><BrandEmblem tone="onLight" width={36} height={42} /><div><strong>KING MOTORS</strong><small>Araç değerleme</small></div></div>
        <div className="valuation-progress-copy"><span>İlerleme</span><strong>%{progress}</strong></div>
        <div className="valuation-progress-track" role="progressbar" aria-label="Değerleme ilerlemesi" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><span style={{ width: `${progress}%` }} /></div>
        <nav className="valuation-step-list">
          {steps.map((title, index) => {
            const complete = index < step;
            const active = index === step;
            return <button key={title} type="button" className={`valuation-step ${active ? "is-active" : ""} ${complete ? "is-complete" : ""}`} aria-current={active ? "step" : undefined} disabled={index > step || isSubmitting} onClick={() => index < step && setStep(index)}>
              <span className="valuation-step-number">{complete ? <Check className="h-4 w-4" aria-hidden="true" /> : index + 1}</span><span><strong>{title}</strong><small>{["Marka ve versiyon", "Kilometre ve teknik bilgiler", "Hasar ve parça durumu", "Araç donanımları", "İletişim ve izinler", "Değerleme sonucu"][index]}</small></span>
            </button>;
          })}
        </nav>
        <div className="valuation-vehicle-card">
          <p>Araç özeti</p>
          <strong>{[draft.vehicle.brand, draft.vehicle.model].filter(Boolean).join(" ") || "Henüz araç seçilmedi"}</strong>
          <span>{[draft.vehicle.modelYear || "", selectedVersion?.label || draft.vehicle.trimPackage].filter(Boolean).join(" · ") || "Marka ve model seçiminiz burada görünür"}</span>
          <div className="valuation-vehicle-meta"><span>{draft.vehicle.fuelType || "Yakıt —"}</span><span>{draft.vehicle.transmission || "Vites —"}</span></div>
          <div className="valuation-vehicle-meta"><span>{draft.vehicle.mileage ? `${new Intl.NumberFormat("tr-TR").format(draft.vehicle.mileage)} km` : "Kilometre —"}</span><span>{draft.vehicle.city || "Şehir —"}</span></div>
        </div>
        <p className="valuation-rail-note"><ShieldCheck className="h-4 w-4" /> Bilgileriniz güvenli başvuru akışında işlenir.</p>
      </aside>
      <div className="valuation-main">
      <header className="valuation-page-heading"><div><p>Adım {step + 1} / {steps.length}</p><h1 ref={stepHeadingRef} tabIndex={-1}>{steps[step]}</h1></div><div className="valuation-heading-meta"><Link href="/kvkk-aydinlatma">KVKK Aydınlatma</Link><span>%{progress} tamamlandı</span></div></header>

      <motion.div
        key={step}
        initial={reduceMotion ? false : { opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: reduceMotion ? 0 : 0.2 }}
        className="valuation-panel panel rounded-lg p-5 shadow-gold sm:p-8"
      >
        {!catalog && <div role="alert" className="mb-5 rounded-lg border border-amber-300/40 bg-amber-950/30 px-4 py-3 text-sm text-amber-100">Doğrulanmış aktif araç kataloğuna ulaşılamıyor. Katalog doğrulanmadan fiyat hesaplanmaz; servis bağlantısı sağlandığında sayfayı yenileyin.</div>}
        {step === 0 && (
          <div className="valuation-choice-layout grid items-start gap-4 lg:grid-cols-[1fr_0.78fr]">
            <div className="valuation-choice-fields grid content-start items-start gap-x-4 gap-y-4 md:grid-cols-2">
              <Select label="Marka" value={vehicleFilters.brand} placeholder="Marka seçin" onChange={(value) => selectVehicleFilter("brand", value)} options={brands} disabled={!catalog} />
              <Select label="Model yılı" value={vehicleFilters.modelYear} placeholder={vehicleFilters.brand ? "Model yılı seçin" : "Önce marka seçin"} onChange={(value) => selectVehicleFilter("modelYear", value)} options={modelYears} disabled={!vehicleFilters.brand} />
              <Select label="Model" value={vehicleFilters.model} placeholder={vehicleFilters.modelYear ? "Model seçin" : "Önce model yılı seçin"} onChange={(value) => selectVehicleFilter("model", value)} options={models} disabled={!vehicleFilters.brand || !vehicleFilters.modelYear} />
              <Select label="Gövde tipi" value={vehicleFilters.bodyType} placeholder={vehicleFilters.model ? "Gövde tipi seçin" : "Önce model seçin"} onChange={(value) => selectVehicleFilter("bodyType", value)} options={bodyTypes} optionLabels={unspecifiedOptionLabels} disabled={!vehicleFilters.model} />
              <Select label="Yakıt tipi" value={vehicleFilters.fuelType} placeholder="Yakıt tipi seçin" onChange={(value) => selectVehicleFilter("fuelType", value)} options={fuelTypes} optionLabels={unspecifiedOptionLabels} disabled={!vehicleFilters.bodyType} />
              <Select label="Vites tipi" value={vehicleFilters.transmission} placeholder="Vites tipi seçin" onChange={(value) => selectVehicleFilter("transmission", value)} options={transmissions} optionLabels={unspecifiedOptionLabels} disabled={!vehicleFilters.fuelType} />
              <Select label="Çekiş tipi" value={vehicleFilters.drivetrain} placeholder="Çekiş tipi seçin" onChange={(value) => selectVehicleFilter("drivetrain", value)} options={drivetrains} optionLabels={unspecifiedOptionLabels} disabled={!vehicleFilters.transmission} />
              <Select label="Versiyon" value={selectedVersion?.id ?? ""} placeholder={vehicleFilters.drivetrain ? "Versiyon seçin" : "Önce çekiş tipi seçin"} onChange={selectVersion} options={versions.map((item) => item.id)} optionLabels={Object.fromEntries(versions.map((item) => [item.id, item.displayLabel]))} disabled={!vehicleSelectionOrder.every((field) => vehicleFilters[field]) || versions.length === 0} className="md:col-span-2" />
            </div>
            <VehicleVersionPreview version={selectedVersion} title={versionStageTitle} description={versionStageDescription} />
            <div role="note" className="md:col-span-2 flex items-start gap-3 rounded-xl border border-emerald-200/80 bg-emerald-50/80 px-4 py-3.5 text-sm leading-6 text-emerald-950 shadow-sm dark:border-emerald-800/70 dark:bg-emerald-950/30 dark:text-emerald-100">
              <Info className="mt-1 h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-300" aria-hidden="true" />
              <p>Aracınızı listede bulamadınız mı? Uzman ekibimizle iletişime geçebilirsiniz.</p>
            </div>
          </div>
        )}

        {step === 1 && (
          <div className="valuation-technical-layout grid items-start gap-4 lg:grid-cols-[0.82fr_1fr]">
            <VehicleTechnicalSummary version={selectedVersion} vehicle={draft.vehicle} />
            <div className="valuation-technical-fields grid content-start items-start gap-x-4 gap-y-4 md:grid-cols-2">
              <FormattedNumberInput label="Kilometre" value={draft.vehicle.mileage} onChange={(value) => patchVehicle({ mileage: value })} />
              <Select label="Araç rengi" value={draft.vehicle.color} placeholder="Araç rengi seçin" onChange={(value) => patchVehicle({ color: value })} options={selectOptions.colors} />
              <Select label="Bulunduğu şehir" value={draft.vehicle.city} placeholder="Şehir seçin" onChange={(value) => patchVehicle({ city: value })} options={selectOptions.cities} />
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="valuation-expertise-step">
            <div className="valuation-inspection-layout">
              <DamageMap parts={draft.parts} activePart={activePart} onSelect={openPartPopover} />
              <DamagePartTable parts={draft.parts} activePart={activePart} onSelect={openPartPopover} onChange={updatePartCondition} />
            </div>
            {partPopover && <DamagePartPopover state={partPopover} selectedCondition={draft.parts[partPopover.part]} onClose={() => setPartPopover(null)} onSelect={(condition) => updatePartCondition(partPopover.part, condition, partPopover.anchor)} />}
            {partNotice && <PartStatusNotice notice={partNotice} />}
            <div className="valuation-history-grid">
              <label className={`valuation-history-card valuation-tramer-card ${draft.damage.tramerStatus ? "is-selected" : ""}`}>
                <span className="valuation-history-card-heading"><span className="valuation-history-icon"><Banknote size={18} aria-hidden="true" /></span><span className="valuation-history-title">Tramer kaydı</span></span>
                <select className="field valuation-history-select" aria-label="Tramer kaydı" value={draft.damage.tramerStatus ?? ""} onChange={(event) => { const status = event.target.value as "present" | "none" | "unknown"; patchDamage({ tramerStatus: status, tramerAmount: status === "none" ? 0 : null }); }}>
                <option value="">Tramer durumunu seçin</option><option value="present">Var</option><option value="none">Yok</option><option value="unknown">Bilmiyorum</option>
                </select>
              </label>
              <Toggle icon={<ShieldAlert size={18} aria-hidden="true" />} label="Ağır hasar kaydı var" checked={draft.damage.heavyDamageRecord} onChange={(checked) => patchDamage({ heavyDamageRecord: checked })} />
              <Toggle icon={<Wrench size={18} aria-hidden="true" />} label="Yetkili servis geçmişi var" checked={draft.damage.authorizedServiceHistory} onChange={(checked) => patchDamage({ authorizedServiceHistory: checked })} />
              <Toggle icon={<KeyRound size={18} aria-hidden="true" />} label="Yedek anahtar var" checked={draft.damage.spareKey} onChange={(checked) => patchDamage({ spareKey: checked })} />
              {draft.damage.tramerStatus === "present" && <motion.div initial={reduceMotion ? false : { opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} transition={{ duration: reduceMotion ? 0 : .24 }} className="valuation-record-amount valuation-history-amount"><FormattedMoneyInput label="Tramer tutarı" value={draft.damage.tramerAmount} onChange={(value) => patchDamage({ tramerAmount: value })} /></motion.div>}
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="valuation-equipment-grid grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {equipmentValues.map((key) => (
              <button
                type="button"
                key={key}
                onClick={() => toggleEquipment(key)}
                aria-pressed={draft.equipment.includes(key)}
                className="valuation-equipment-card"
              >
                <Check className="h-4 w-4" aria-hidden="true" />
                {equipmentLabels[key]}
              </button>
            ))}
          </div>
        )}

        {step === 4 && (
          <div className="grid gap-6 lg:grid-cols-[1.08fr_0.72fr]">
            <div className="grid gap-4 md:grid-cols-2">
              <RequiredInput label="Ad" value={draft.customer.firstName} onChange={(value) => patchCustomer({ firstName: value })} />
              <RequiredInput label="Soyad" value={draft.customer.lastName} onChange={(value) => patchCustomer({ lastName: value })} />
              <RequiredInput label="Telefon" value={draft.customer.phone} onChange={(value) => patchCustomer({ phone: value })} />
              <Select label="Bulunduğu şehir" value={draft.customer.city || "İstanbul"} onChange={(value) => patchCustomer({ city: value })} options={selectOptions.cities} />
              <div className="md:col-span-2">
                <PhotoUpload photos={photos} onPhotosChange={setPhotos} />
              </div>
              <Consent label="KVKK aydınlatma metnini okudum. (Zorunlu)" checked={draft.consents.kvkkNotice} onChange={(checked) => setDraft((current) => ({ ...current, consents: { ...current.consents, kvkkNotice: checked } }))} />
              <Consent label="Teklif amacıyla iletişime geçilmesini kabul ediyorum. (Zorunlu)" checked={draft.consents.offerContact} onChange={(checked) => setDraft((current) => ({ ...current, consents: { ...current.consents, offerContact: checked } }))} />
              <Consent label="Pazarlama iletilerini kabul ediyorum. (Opsiyonel)" checked={draft.consents.marketing} onChange={(checked) => setDraft((current) => ({ ...current, consents: { ...current.consents, marketing: checked } }))} />
            </div>
            <motion.aside
              initial={reduceMotion ? false : { opacity: 0, x: 18 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: reduceMotion ? 0 : 0.08, duration: reduceMotion ? 0 : 0.45 }}
              className="relative overflow-hidden rounded-2xl border border-[#0f4e8c]/15 bg-[linear-gradient(145deg,rgba(6,25,26,0.96),rgba(15,78,140,0.72),rgba(15,140,39,0.42))] p-4 text-white shadow-[0_18px_48px_rgba(15,78,140,0.14)] sm:p-6 lg:sticky lg:top-28"
            >
              <div className="absolute -right-16 -top-16 h-40 w-40 rounded-full bg-white/10 blur-xl" />
              <ShieldCheck className="relative h-7 w-7 text-[#8FF0A4] sm:h-9 sm:w-9" />
              <h2 className="relative mt-3 text-xl font-semibold sm:mt-5 sm:text-2xl">Güvenli başvuru alanı</h2>
              <p className="relative mt-2 text-sm leading-6 text-white/72 sm:mt-3">
                Telefon numaranızı ve zorunlu onayları tamamlayarak başvurunuzu kaydedin.
              </p>
              <div className="relative mt-5 hidden gap-3 sm:grid">
                {[
                  "KVKK ve teklif izni zorunlu",
                  "Fotoğraf yükleme opsiyonel ama değerlemeyi güçlendirir",
                  "Başvurunuz kaydedildikten sonra size kalıcı bir referans verilir"
                ].map((item) => (
                  <div key={item} className="flex gap-3 rounded-lg border border-white/12 bg-white/[0.07] p-3 text-sm text-white/78">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#8FF0A4]" />
                    {item}
                  </div>
                ))}
              </div>
            </motion.aside>
          </div>
        )}

        {step === 5 && applicationId && applicationReference && (
          <CompletionPanel reference={applicationReference} result={result} uploadMessage={uploadMessage} />
        )}
      </motion.div>

      <div className={`valuation-actions mt-6 flex flex-wrap justify-between gap-3 ${step === 2 ? "valuation-actions-expertise" : ""}`}>
        <Button variant="ghost" disabled={step === 0 || step === steps.length - 1 || isSubmitting} onClick={() => setStep((value) => Math.max(value - 1, 0))}>
          <ArrowLeft className="h-4 w-4" />
          Geri
        </Button>
        {error && (
          <p className="order-first w-full rounded-lg border border-[#d8a326]/30 bg-[#fff8e5] px-4 py-3 text-sm font-semibold text-[#7a4d00] md:order-none md:w-auto md:max-w-xl">
            {error}
          </p>
        )}
        {step < 4 && (
          <Button type="button" disabled={!canContinue} onClick={() => setStep((value) => value + 1)}>
            Devam et
            <ArrowRight className="h-4 w-4" />
          </Button>
        )}
        {step === 4 && (
          <Button type="button" disabled={!canContinue || isSubmitting} onClick={submit}>
            {isSubmitting ? "Başvuru kaydediliyor" : "Başvuruyu tamamla"}
            <ArrowRight className="h-4 w-4" />
          </Button>
        )}
      </div>
      </div>
    </section>
  );
}


function VehicleVersionPreview({ version, title, description }: { version?: { label: string; bodyType: string; fuelType: string; transmission: string; engineSize: string; enginePower: string; drivetrain: string; equipmentPackage: string; supportWarning?: string | null }; title: string; description: string }) {
  if (!version) {
    return (
      <div className="valuation-version-preview relative self-start overflow-hidden rounded-2xl border border-[#0f4e8c]/12 bg-white/76 p-4 shadow-[0_18px_44px_rgba(6,25,26,0.06)] sm:p-5">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#0f4e8c]/55">Versiyon kartı</p>
        <h2 className="mt-3 text-2xl font-semibold text-[#06191a]">{title}</h2>
        <p className="mt-3 text-sm leading-6 text-[#06191a]/58">
          {description}
        </p>
      </div>
    );
  }

  return (
    <motion.div layout className="valuation-version-preview relative self-start overflow-hidden rounded-2xl border border-[#0f8c27]/18 bg-[linear-gradient(135deg,rgba(255,255,255,0.94),rgba(239,248,244,0.88),rgba(232,242,248,0.92))] p-4 shadow-[0_18px_48px_rgba(15,78,140,0.10)] sm:p-5">
      <div className="absolute -right-12 -top-12 h-32 w-32 rounded-full bg-[#0f8c27]/10 blur-2xl" />
      <p className="relative text-xs font-semibold uppercase tracking-[0.16em] text-[#0f8c27]">Seçilen versiyon</p>
      <p className="relative mt-2 text-sm leading-5 text-[#06191a]/65">{description}</p>
      <h2 className="relative mt-2 break-words text-xl font-semibold leading-snug text-[#06191a] sm:text-2xl">{version.label}</h2>
      <div className="relative mt-3 grid gap-2 sm:grid-cols-2">
        <SpecPill label="Kasa" value={version.bodyType} />
        <SpecPill label="Yakıt" value={version.fuelType} />
        <SpecPill label="Vites" value={version.transmission} />
        <SpecPill label="Çekiş" value={version.drivetrain} />
        <SpecPill label="Motor" value={version.engineSize} />
        <SpecPill label="Güç" value={version.enginePower} />
      </div>
      {version.supportWarning && <p className="relative mt-4 rounded-lg border border-amber-500/25 bg-amber-50 px-3 py-2 text-sm leading-5 text-amber-900">{version.supportWarning}</p>}
    </motion.div>
  );
}

function VehicleTechnicalSummary({
  version,
  vehicle
}: {
  version?: { label: string; bodyType: string; fuelType: string; transmission: string; engineSize: string; enginePower: string; drivetrain: string; equipmentPackage: string };
  vehicle: ValuationDraft["vehicle"];
}) {
  const title = [vehicle.brand, vehicle.model, vehicle.modelYear || "", version?.label || vehicle.trimPackage].filter(Boolean).join(" ");
  return (
    <div className="valuation-technical-summary relative self-start rounded-2xl border border-[#0f4e8c]/12 bg-white/78 p-4 shadow-[0_18px_44px_rgba(6,25,26,0.06)] sm:p-5">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#0f4e8c]/58">Araç kimliği</p>
      <h2 className="mt-2 break-words text-xl font-semibold leading-snug text-[#06191a] sm:text-2xl">{title || "Araç bilgileri"}</h2>
      <p className="mt-2 text-sm leading-5 text-[#06191a]/58">Bu alandaki teknik bilgiler seçilen versiyondan gelir.</p>
      <div className="mt-3 grid gap-2">
        <SpecPill label="Kasa tipi" value={vehicle.bodyType || "-"} />
        <SpecPill label="Yakıt / Vites" value={`${vehicle.fuelType || "-"} / ${vehicle.transmission || "-"}`} />
        <SpecPill label="Motor / Güç" value={`${vehicle.engineSize || "-"} / ${vehicle.enginePower || "-"}`} />
        <SpecPill label="Donanım" value={version?.equipmentPackage || vehicle.trimPackage || "-"} />
      </div>
    </div>
  );
}

function SpecPill({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-[#06191a]/8 bg-white/74 px-3 py-2">
      <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#06191a]/38">{label}</p>
      <p className="mt-1 text-sm font-semibold text-[#06191a]/82">{value}</p>
    </div>
  );
}

function FormattedNumberInput({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  const displayValue = value ? new Intl.NumberFormat("tr-TR").format(value) : "";

  function handleChange(rawValue: string) {
    const numericText = rawValue.replace(/\D/g, "").replace(/^0+(?=\d)/, "");
    onChange(numericText ? Number(numericText) : 0);
  }

  return (
    <label>
      <span className="label">{label}</span>
      <input
        className="field"
        inputMode="numeric"
        value={displayValue}
        onChange={(event) => handleChange(event.target.value)}
        placeholder="Örn. 125.000"
      />
    </label>
  );
}

function FormattedMoneyInput({ label, value, onChange }: { label: string; value: number | null; onChange: (value: number) => void }) {
  const displayValue = value !== null && value > 0 ? `₺${new Intl.NumberFormat("tr-TR").format(value)}` : "";

  function handleChange(rawValue: string) {
    const numericText = rawValue.replace(/\D/g, "").replace(/^0+(?=\d)/, "");
    onChange(numericText ? Number(numericText) : 0);
  }

  return (
    <label>
      <span className="label">{label}</span>
      <input
        className="field"
        inputMode="numeric"
        value={displayValue}
        onChange={(event) => handleChange(event.target.value)}
        placeholder="₺25.000"
      />
    </label>
  );
}

function RequiredInput({
  label,
  value,
  onChange,
  helper
}: {
  label: string;
  value: string | number;
  helper?: string;
  onChange: (value: string) => void;
}) {
  return (
    <label>
      <span className="label flex items-center gap-1">
        {label}
        <span className="text-[#0f8c27]" aria-hidden="true">
          *
        </span>
      </span>
      <input
        className="field border-[#0f4e8c]/15 bg-white/85 shadow-[0_12px_30px_rgba(15,78,140,0.06)] transition focus:border-[#0f8c27] focus:bg-white focus:shadow-[0_0_0_4px_rgba(15,140,39,0.10)]"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-required="true"
      />
      {helper && <p className="mt-2 text-xs font-medium leading-5 text-ivory/55">{helper}</p>}
    </label>
  );
}

function PhotoUpload({ photos, onPhotosChange }: { photos: File[]; onPhotosChange: (photos: File[]) => void }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-[#0f4e8c]/15 bg-white/82 shadow-[0_18px_46px_rgba(6,25,26,0.07)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-deepsea/10 px-4 py-3">
        <div>
          <p className="label">Araç fotoğrafları</p>
          <p className="text-xs text-ivory/55">En fazla 9 görsel, her biri 6 MB sınırında.</p>
        </div>
        <span className="rounded-full bg-[#0f8c27]/10 px-3 py-1 text-xs font-semibold text-[#0f8c27]">
          {photos.length ? `${photos.length} dosya seçildi` : "Opsiyonel"}
        </span>
      </div>
      <label className="valuation-photo-drop group flex cursor-pointer flex-col items-center justify-center gap-3 p-6 text-center transition hover:bg-[#0f4e8c]/[0.035]">
        <input
          className="sr-only"
          type="file"
          accept="image/*"
          multiple
          onChange={(event) => onPhotosChange(Array.from(event.target.files ?? []).slice(0, 9))}
        />
        <span className="grid h-14 w-14 place-items-center rounded-full bg-[linear-gradient(135deg,#0f8c27,#0f4e8c)] text-white shadow-[0_18px_36px_rgba(15,78,140,0.2)] transition group-hover:-translate-y-0.5">
          <UploadCloud className="h-6 w-6" />
        </span>
        <span className="text-base font-semibold text-ivory">Araç fotoğraflarını seçin</span>
        <span className="max-w-lg text-xs leading-5 text-ivory/55">
          Ön, arka, yan açı ve hasarlı bölgeler başvurunun daha doğru değerlendirilmesine yardımcı olur.
        </span>
      </label>
      {photos.length > 0 && (
        <div className="grid gap-2 border-t border-deepsea/10 p-4 sm:grid-cols-2">
          {photos.slice(0, 4).map((photo) => (
            <div key={`${photo.name}-${photo.size}`} className="flex min-w-0 items-center gap-2 rounded-lg bg-[#06191a]/5 px-3 py-2 text-xs text-ivory/65">
              <Camera className="h-4 w-4 shrink-0 text-[#0f4e8c]" />
              <span className="truncate">{photo.name}</span>
            </div>
          ))}
          {photos.length > 4 && <div className="rounded-lg bg-[#06191a]/5 px-3 py-2 text-xs font-semibold text-ivory/55">+{photos.length - 4} görsel daha</div>}
        </div>
      )}
    </div>
  );
}

function Select({
  label,
  value,
  options,
  optionLabels,
  placeholder,
  disabled = false,
  className,
  onChange
}: {
  label: string;
  value: string;
  options: string[];
  optionLabels?: Record<string, string>;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className={className}>
      <span className="label">{label}</span>
      <select className="field valuation-select disabled:cursor-not-allowed disabled:bg-white/45 disabled:text-ivory/35" value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
        {placeholder && (
          <option value="" className="bg-ink text-ivory/45">
            {placeholder}
          </option>
        )}
        {options.map((option) => (
          <option key={option} value={option} className="bg-ink">
            {optionLabels?.[option] ?? option}
          </option>
        ))}
      </select>
    </label>
  );
}

function Toggle({ label, checked, onChange, icon }: { label: string; checked: boolean; onChange: (checked: boolean) => void; icon: ReactNode }) {
  return (
    <label className={`valuation-history-card valuation-toggle-card ${checked ? "is-selected" : ""}`}>
      <span className="valuation-history-card-heading"><span className="valuation-history-icon">{icon}</span><span className="valuation-history-title">{label}</span></span>
      <input className="valuation-switch-input" type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span className="valuation-switch" aria-hidden="true"><span /></span>
    </label>
  );
}

function Consent({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="valuation-consent flex items-start gap-3 rounded-md border border-deepsea/10 bg-white/70 p-4 text-sm text-ivory/75 md:col-span-2">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} className="mt-1 h-5 w-5 accent-champagne" />
      <span>{label}</span>
    </label>
  );
}

const damagePartGroups: Array<{ title: string; parts: VehiclePartKey[] }> = [
  { title: "Ön bölüm", parts: ["frontBumper", "hood", "leftFrontFender", "rightFrontFender"] },
  { title: "Sol taraf", parts: ["leftFrontDoor", "leftRearDoor", "leftRearFender", "leftRockerPanel"] },
  { title: "Sağ taraf", parts: ["rightFrontDoor", "rightRearDoor", "rightRearFender", "rightRockerPanel"] },
  { title: "Arka bölüm", parts: ["trunkLid", "rearBumper"] },
  { title: "Tavan ve yapısal", parts: ["roof", "pillars", "chassis"] }
];

function DamageMap({
  parts,
  activePart,
  onSelect
}: {
  parts: Record<VehiclePartKey, PartCondition>;
  activePart: VehiclePartKey;
  onSelect: (part: VehiclePartKey, anchor: AnchorRect) => void;
}) {
  const mapHostRef = useRef<HTMLDivElement | null>(null);
  const svgMarkup = useMemo(() => {
    let markup = arabamExpertiseSvgSource.replace(
      '<svg width="100%" height="350" viewBox="0 0 227 303" version="1.1"',
      '<svg class="valuation-car-map" role="group" aria-label="Arabam.com kaynak geometrisinden KING MOTORS ekspertiz krokisi" width="100%" height="350" viewBox="0 0 227 303" version="1.1"'
    );
    for (const [part, sourceId] of Object.entries(arabamSvgPathByPart) as Array<[VehiclePartKey, string]>) {
      const label = partLabels[part].replaceAll("&", "&amp;").replaceAll('"', "&quot;");
      const visual = conditionVisuals[parts[part]];
      const sourcePathPattern = new RegExp(`<path\\b(?=[^>]*\\bid="${sourceId}")[^>]*>`);
      markup = markup.replace(sourcePathPattern, (pathTag) => {
        let coloredPath = pathTag.replace(/\sfill="[^"]*"/, ` fill="${visual.fill}"`);
        coloredPath = /\sstroke="[^"]*"/.test(coloredPath)
          ? coloredPath.replace(/\sstroke="[^"]*"/, ` stroke="${visual.border}"`)
          : coloredPath.replace(`fill="${visual.fill}"`, `fill="${visual.fill}" stroke="${visual.border}"`);
        return coloredPath.replace(
          `id="${sourceId}"`,
          `id="${sourceId}" data-part="${part}" data-condition="${parts[part]}" tabindex="0" role="button" aria-label="${label}" aria-pressed="false"`
        );
      });
    }
    return markup;
  }, [parts]);

  useEffect(() => {
    const host = mapHostRef.current;
    if (!host) return;
    ensurePartHitTargets(host);
    const observer = new MutationObserver(() => ensurePartHitTargets(host));
    observer.observe(host, { childList: true });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const host = mapHostRef.current;
    if (!host) return;
    const svg = host.querySelector<SVGSVGElement>("svg");
    if (!svg) return;
    ensurePartHitTargets(host);
    for (const [part] of Object.entries(arabamSvgPathByPart) as Array<[VehiclePartKey, string]>) {
      const paths = host.querySelectorAll<SVGPathElement>(`[data-part="${part}"]`);
      if (!paths.length) continue;
      const artwork = host.querySelector<SVGPathElement>(`#${arabamSvgPathByPart[part]}`);
      artwork?.classList.toggle("is-active", activePart === part);
      paths.forEach((path) => {
        path.setAttribute("data-condition", parts[part]);
        path.setAttribute("aria-pressed", String(activePart === part));
      });
    }
  }, [activePart, parts]);

  function selectedSourcePath(target: EventTarget | null): SVGPathElement | null {
    if (!(target instanceof Element)) return null;
    const path = target.closest<SVGPathElement>("[data-part]");
    const key = path?.getAttribute("data-part");
    return key && vehiclePartKeys.includes(key as VehiclePartKey) ? path : null;
  }

  function handleMapKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Enter" && event.key !== " ") return;
    const path = selectedSourcePath(event.target);
    const part = path?.getAttribute("data-part") as VehiclePartKey | null;
    if (!path || !part) return;
    event.preventDefault();
    onSelect(part, rectSnapshot(path.getBoundingClientRect()));
  }

  return (
    <section className="valuation-map-card" aria-labelledby="damage-map-heading">
      <div className="valuation-map-heading"><h2 id="damage-map-heading">Araç krokisi</h2><span>Üstten görünüm</span></div>
      <div className="valuation-map-stage">
        <div ref={mapHostRef} className="valuation-car-map-host" dangerouslySetInnerHTML={{ __html: svgMarkup }} onClick={(event) => {
          const path = selectedSourcePath(event.target);
          const part = path?.getAttribute("data-part") as VehiclePartKey | null;
          if (path && part) onSelect(part, rectSnapshot(path.getBoundingClientRect()));
        }} onKeyDown={handleMapKeyDown} />
      </div>
    </section>
  );
}

function DamagePartTable({
  parts,
  activePart,
  onSelect,
  onChange
}: {
  parts: Record<VehiclePartKey, PartCondition>;
  activePart: VehiclePartKey;
  onSelect: (part: VehiclePartKey, anchor: AnchorRect) => void;
  onChange: (part: VehiclePartKey, condition: PartCondition, anchor: AnchorRect) => void;
}) {
  const counts = vehiclePartKeys.reduce((summary, key) => ({ ...summary, [parts[key]]: summary[parts[key]] + 1 }), {
    original: 0, localPaint: 0, painted: 0, replaced: 0, damaged: 0, unknown: 0
  } as Record<PartCondition, number>);
  const conditions = Object.entries(conditionLabels) as Array<[PartCondition, string]>;

  return <section className="valuation-parts-card" aria-labelledby="part-table-heading">
    <div className="valuation-parts-heading"><h2 id="part-table-heading">Parça durumu</h2><span>{vehiclePartKeys.length} parça</span></div>
    <div className="valuation-part-table" role="table" aria-label="Ekspertiz parça durumları">
      <div className="valuation-part-table-head" role="row">
        <span role="columnheader">Parça</span>
        {conditions.map(([key, label]) => <span key={key} role="columnheader"><i style={{ background: conditionVisuals[key].fill, borderColor: conditionVisuals[key].border }} />{label}</span>)}
      </div>
      {damagePartGroups.map((group) => <section key={group.title} className="valuation-part-group" role="rowgroup" aria-label={group.title}>
        <h3 className="valuation-part-group-title">{group.title}</h3>
        {group.parts.map((part) => <div key={part} className={`valuation-part-row ${activePart === part ? "is-active" : ""}`} role="row">
          <button type="button" className="valuation-part-name" onClick={(event) => onSelect(part, rectSnapshot(event.currentTarget.getBoundingClientRect()))} aria-pressed={activePart === part} role="rowheader"><i style={{ background: conditionVisuals[parts[part]].fill, borderColor: conditionVisuals[parts[part]].border }} />{partLabels[part]}</button>
          {conditions.map(([condition, label]) => <label className="valuation-part-radio" key={condition} title={`${partLabels[part]}: ${label}`}>
            <input type="radio" name={`condition-${part}`} value={condition} checked={parts[part] === condition} aria-label={`${partLabels[part]}: ${label}`} onChange={(event) => onChange(part, condition, rectSnapshot(event.currentTarget.closest("label")!.getBoundingClientRect()))} />
            <span className="valuation-part-radio-dot" style={{ "--radio-fill": conditionVisuals[condition].fill, "--radio-border": conditionVisuals[condition].border } as CSSProperties} aria-hidden="true" />
            <span className="valuation-part-radio-label">{label}</span>
          </label>)}
        </div>)}
      </section>)}
    </div>
    <div className="valuation-part-counts" aria-label="Parça durum adetleri">{conditions.map(([key, label]) => <div key={key}><i style={{ background: conditionVisuals[key].fill, borderColor: conditionVisuals[key].border }} /><span>{label}</span><strong>{counts[key]}</strong></div>)}</div>
  </section>;
}

function DamagePartPopover({ state, selectedCondition, onClose, onSelect }: { state: PartPopoverState; selectedCondition: PartCondition; onClose: () => void; onSelect: (condition: PartCondition) => void }) {
  const conditions = Object.entries(conditionLabels) as Array<[PartCondition, string]>;
  if (typeof document === "undefined") return null;
  return createPortal(<div className="valuation-part-popover" role="dialog" aria-label={`${partLabels[state.part]} durumunu seçin`} style={{ left: state.left, top: state.top }} onKeyDown={(event) => { if (event.key === "Escape") onClose(); }}>
    <div className="valuation-part-popover-heading"><strong>{partLabels[state.part]}</strong></div>
    <div className="valuation-popover-conditions">{conditions.map(([condition, label]) => <button key={condition} type="button" aria-pressed={selectedCondition === condition} onClick={() => onSelect(condition)} style={{ "--status-fill": conditionVisuals[condition].fill, "--status-border": conditionVisuals[condition].border } as CSSProperties}><i aria-hidden="true" />{label}{selectedCondition === condition && <Check size={15} aria-hidden="true" />}</button>)}</div>
  </div>, document.body);
}

function PartStatusNotice({ notice }: { notice: PartNoticeState }) {
  if (typeof document === "undefined") return null;
  return createPortal(<div className="valuation-part-notice" role="status" aria-live="polite" style={{ left: notice.left, top: notice.top, "--status-fill": conditionVisuals[notice.condition].fill, "--status-border": conditionVisuals[notice.condition].border } as CSSProperties}><i aria-hidden="true" />{partLabels[notice.part]} · {conditionLabels[notice.condition]}</div>, document.body);
}

function CompletionPanel({
  reference,
  result,
  uploadMessage
}: {
  reference: string;
  result: CustomerValuationSummary | null;
  uploadMessage: string;
}) {
  const reduceMotion = useReducedMotion();
  const displayableResult = result;
  const submittedAt = useMemo(
    () =>
      new Intl.DateTimeFormat("tr-TR", {
        day: "2-digit",
        month: "long",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit"
      }).format(new Date()),
    []
  );

  const entrance: MotionProps = reduceMotion
    ? {}
    : {
        initial: { opacity: 0, y: 18 },
        animate: { opacity: 1, y: 0 },
        transition: { duration: 0.55, ease: "easeOut" }
      };

  return (
    <motion.section
      {...entrance}
      aria-labelledby="success-heading"
      className="relative isolate overflow-hidden rounded-2xl border border-[#0f4e8c]/12 bg-[linear-gradient(135deg,rgba(255,255,255,0.96)_0%,rgba(239,248,244,0.96)_48%,rgba(232,242,248,0.98)_100%)] p-5 text-[#06191a] shadow-[0_28px_80px_rgba(6,25,26,0.12)] sm:p-6"
    >
      <SuccessBackdrop />
      <div className="relative grid gap-5 lg:grid-cols-[0.92fr_1.08fr] lg:items-center">
        <div className="min-w-0">
          <SuccessBadge reduceMotion={Boolean(reduceMotion)} />
          <motion.p
            {...fadeUp(0.14, reduceMotion)}
            className="mt-4 inline-flex items-center gap-2 rounded-full border border-[#0f8c27]/16 bg-white/78 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-[#0f8c27] shadow-[0_12px_28px_rgba(15,140,39,0.08)]"
          >
            <Sparkles className="h-3.5 w-3.5 text-[#D7B86A]" />
            Başvurunuz alındı
          </motion.p>
          <motion.h3
            id="success-heading"
            {...fadeUp(0.2, reduceMotion)}
            className="mt-3 max-w-[620px] text-[clamp(2rem,4vw,3.75rem)] font-semibold leading-[0.98] tracking-normal text-[#06191a]"
          >
            Teşekkür ederiz.
            <span className="block text-[#0f4e8c]">Başvurunuz kaydedildi.</span>
          </motion.h3>
          <motion.p {...fadeUp(0.27, reduceMotion)} className="mt-4 max-w-xl text-sm leading-6 text-[#06191a]/64">
            Başvurunuz alındı. Kesin alım fiyatı araç incelemesi sonrasında belirlenir.
          </motion.p>

          <motion.div {...fadeUp(0.33, reduceMotion)} className="mt-5 grid gap-2 sm:grid-cols-2">
            <ResultPill label="Referans" value={reference} />
            <ResultPill label="Durum" value={displayableResult?.manualReviewRequired ? "Uzman incelemesi gerekli" : displayableResult ? "Başvuru kaydedildi" : "Uzman incelemesi gerekli"} />
          </motion.div>
          {!displayableResult && <p className="mt-4 rounded-xl border border-amber-500/25 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950">Başvurunuz uzman değerlendirmesine alındı. Doğrulanmış bir ML tahmini bulunmadığından fiyat aralığı sunulmadı.</p>}
        </div>

        <motion.div
          {...(reduceMotion
            ? {}
            : {
                initial: { opacity: 0, y: 16, scale: 0.98 },
                animate: { opacity: 1, y: 0, scale: 1 },
                transition: { delay: 0.22, duration: 0.5, ease: "easeOut" }
          })}
          className="min-w-0 rounded-2xl border border-[#0f4e8c]/14 bg-white/86 p-4 shadow-[0_24px_60px_rgba(15,78,140,0.12),inset_0_1px_0_rgba(255,255,255,0.95)] backdrop-blur-xl"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#06191a]/10 pb-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#06191a]/42">{displayableResult ? "Araç değer aralığı" : "Uzman değerlendirmesi"}</p>
              <p className="mt-1 text-[clamp(1.35rem,3vw,2rem)] font-semibold leading-tight text-[#0f4e8c]">
                {displayableResult ? `${formatTry(displayableResult.marketLow)} - ${formatTry(displayableResult.marketHigh)}` : "Fiyat aralığı oluşturulmadı"}
              </p>
            </div>
            <p className="rounded-full border border-[#06191a]/10 bg-[#06191a]/[0.04] px-3 py-1 text-xs font-semibold text-[#06191a]/52">{submittedAt}</p>
          </div>

          <div className="grid gap-3 py-4 sm:grid-cols-2">
            <MiniValueCard label="Kesin alım fiyatı" value="Araç incelemesi sonrasında belirlenir" />
            <MiniValueCard label="Güven düzeyi" value={displayableResult ? confidenceLabel(displayableResult.confidence) : "Tahmin yok"} />
          </div>
          {displayableResult?.warning && <p className="mb-3 rounded-xl border border-amber-500/25 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950">{displayableResult.warning}</p>}
          {uploadMessage && <p className="mb-3 rounded-lg bg-[#0f4e8c]/[0.06] px-3 py-2 text-xs text-[#06191a]/70">{uploadMessage}</p>}

          <div className="grid gap-2 border-t border-[#06191a]/10 pt-3">
            <SummaryRow label="Başvuru durumu" value="Kaydedildi" />
          </div>

          <SuccessActions />
        </motion.div>
      </div>
    </motion.section>
  );
}

function confidenceLabel(confidence: CustomerValuationSummary["confidence"]) {
  if (confidence === "high") return "Yüksek";
  if (confidence === "medium") return "Orta";
  if (confidence === "low") return "Düşük";
  return "Kalibre edilmiş seviye yok";
}

function ResultPill({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-[#0f4e8c]/12 bg-white/78 px-3 py-2 shadow-[0_12px_28px_rgba(6,25,26,0.05)]">
      <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#06191a]/38">{label}</p>
      <p className="mt-1 truncate text-xs font-semibold text-[#06191a]/78">{value}</p>
    </div>
  );
}

function MiniValueCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-[#0f4e8c]/10 bg-[linear-gradient(135deg,rgba(255,255,255,0.92),rgba(239,248,244,0.74))] p-3 shadow-[0_12px_28px_rgba(6,25,26,0.045)]">
      <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#06191a]/40">{label}</p>
      <p className="mt-2 text-sm font-semibold leading-5 text-[#06191a]">{value}</p>
    </div>
  );
}

function SuccessBackdrop() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      <div className="absolute -left-24 -top-24 h-64 w-64 rounded-full bg-[radial-gradient(circle,rgba(15,140,39,0.16),transparent_68%)]" />
      <div className="absolute -bottom-32 right-4 h-72 w-72 rounded-full bg-[radial-gradient(circle,rgba(15,78,140,0.14),transparent_66%)]" />
      <div className="absolute inset-0 opacity-[0.08] [background-image:linear-gradient(115deg,transparent_0%,transparent_46%,#0f4e8c_46.2%,transparent_46.75%,transparent_100%)] [background-size:128px_128px]" />
      <div className="absolute inset-0 opacity-[0.09] [background-image:radial-gradient(circle_at_1px_1px,#0f8c27_1px,transparent_0)] [background-size:18px_18px]" />
      <motion.div
        initial={{ x: "-28%", opacity: 0 }}
        animate={{ x: "128%", opacity: [0, 0.32, 0] }}
        transition={{ duration: 1.45, delay: 0.24, ease: "easeOut" }}
        className="absolute top-0 h-full w-1/3 -skew-x-12 bg-[linear-gradient(90deg,transparent,rgba(255,255,255,0.7),transparent)]"
      />
    </div>
  );
}

function SuccessBadge({ reduceMotion }: { reduceMotion: boolean }) {
  return (
    <motion.div
      {...(reduceMotion
        ? {}
        : {
            initial: { opacity: 0, scale: 0.88 },
            animate: { opacity: 1, scale: 1 },
            transition: { delay: 0.08, duration: 0.42, ease: "easeOut" }
          })}
      className="relative grid h-14 w-14 place-items-center rounded-full border border-[#0f8c27]/20 bg-white shadow-[0_18px_40px_rgba(15,140,39,0.18)]"
    >
      {!reduceMotion && <span className="absolute inset-[-6px] rounded-full border border-[#0f8c27]/24 animate-ping [animation-duration:1.2s] [animation-iteration-count:1]" />}
      <span className="absolute inset-0 rounded-full bg-[radial-gradient(circle,rgba(47,174,121,0.22),transparent_68%)]" />
      <svg viewBox="0 0 48 48" className="relative h-8 w-8" role="img" aria-label="Başarıyla tamamlandı">
        <circle cx="24" cy="24" r="18" fill="rgba(239,248,244,0.98)" />
        <motion.path
          d="M16 24.5 21.6 30 32.5 18.5"
          fill="none"
          stroke="#0f8c27"
          strokeWidth="4"
          strokeLinecap="round"
          strokeLinejoin="round"
          {...(reduceMotion
            ? {}
            : {
                initial: { pathLength: 0, opacity: 0 },
                animate: { pathLength: 1, opacity: 1 },
                transition: { delay: 0.36, duration: 0.48, ease: "easeOut" }
              })}
        />
      </svg>
    </motion.div>
  );
}

function SummaryRow({ label, value, wide = false }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={wide ? "sm:col-span-2" : ""}>
      <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#06191a]/42">{label}</p>
      <p className="mt-1 text-xs font-semibold leading-5 text-[#06191a]/82">{value}</p>
    </div>
  );
}

function SuccessActions() {
  return (
    <div className="mt-3 flex flex-col gap-2 sm:flex-row">
      <a
        href="/"
        className="inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-xl bg-[linear-gradient(135deg,#0f8c27,#0f4e8c)] px-4 py-2.5 text-sm font-semibold text-white shadow-[0_16px_34px_rgba(15,78,140,0.18)] transition hover:-translate-y-0.5 hover:shadow-[0_20px_42px_rgba(15,78,140,0.24)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D7B86A] active:translate-y-0"
      >
        <Home className="h-4 w-4" />
        Ana Sayfaya Dön
      </a>
    </div>
  );
}

function fadeUp(delay: number, reduceMotion: boolean | null): MotionProps {
  if (reduceMotion) return {};
  return {
    initial: { opacity: 0, y: 14 },
    animate: { opacity: 1, y: 0 },
    transition: { delay, duration: 0.42, ease: "easeOut" }
  };
}

function readApplicationError(message: string) {
  if (!message.startsWith("API_ERROR")) {
    return "Başvuru kaydedilemedi. Lütfen zorunlu alanları kontrol edip tekrar deneyin.";
  }

  const details = message.split(":").slice(2).join(":");
  try {
    const parsed = JSON.parse(details) as { message?: string; issues?: Array<{ message?: string; path?: Array<string | number> }> };
    const firstIssue = parsed.issues?.[0];
    if (firstIssue?.message) {
      const field = firstIssue.path?.join(".");
      return field ? `${firstIssue.message} (${field})` : firstIssue.message;
    }
    return parsed.message ?? "Başvuru formunda eksik veya hatalı alanlar var.";
  } catch {
    return "Başvuru formunda eksik veya hatalı alanlar var. Lütfen alanları kontrol edip tekrar deneyin.";
  }
}


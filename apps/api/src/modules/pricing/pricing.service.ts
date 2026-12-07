import { BadRequestException, Injectable, Logger, ServiceUnavailableException } from "@nestjs/common";
import { createHash } from "node:crypto";
import { analyzeDamage, getCatalogSupportWarning } from "@kingsauto/shared";
import type { DirectValuationInput, ValuationResult } from "@kingsauto/shared";
import { CatalogService } from "../catalog/catalog.service";
import { applyLegacyDamagePolicy, damagePolicy, equipmentPolicy } from "./valuation-policies";

function roundToThousand(value: number): number {
  return Math.max(Math.round(value / 1000) * 1000, 50000);
}

function resolveDisplayBand(support: {
  status: string;
  mappingStatus: string;
  datasetRows: number | null;
  trainingRows: number | null;
}) {
  const usableCounts = (support.datasetRows ?? 0) > 0 && (support.trainingRows ?? 0) > 0;
  if (support.mappingStatus === "mapped" && usableCounts) {
    if (support.status === "supported") return { policy: "supported-centered-10-percent" as const, lowerFactor: 0.95, upperFactor: 1.05 };
    if (support.status === "limited") return { policy: "limited-centered-15-percent" as const, lowerFactor: 0.925, upperFactor: 1.075 };
    if (support.status === "sparse") return { policy: "sparse-centered-20-percent" as const, lowerFactor: 0.9, upperFactor: 1.1 };
  }
  return { policy: "existing-adjusted-ml-range" as const, lowerFactor: null, upperFactor: null };
}

export function preliminaryValuationWarning(result: Pick<ValuationResult, "audit" | "modelSupport" | "manualReviewRequired">): string {
  const policy = result.audit.displayBand.policy;
  const supportMessage = policy === "supported-centered-10-percent"
    ? "Yeterli destekli tahmin çevresinde oluşturulan %10 gösterim bandıdır."
    : policy === "limited-centered-15-percent"
      ? "Sınırlı veri desteği nedeniyle %15 gösterim bandı kullanılmıştır."
      : policy === "sparse-centered-20-percent"
        ? `Tahmin ${result.modelSupport.datasetRows ?? 0} kayıtlık seyrek desteğe dayanır; %20 gösterim bandı kullanılmıştır.`
        : "Mevcut ML tahmin aralığı korunmuştur.";
  const reviewMessage = result.manualReviewRequired ? " Uzman incelemesi gerekir." : "";
  return `${supportMessage} Gösterim bandı doğrulanmış güven aralığı değildir; bu bir ön değerlemedir.${reviewMessage} Kesin alım bedeli araç incelemesi sonrasında belirlenir.`;
}

@Injectable()
export class PricingService {
  private readonly logger = new Logger(PricingService.name);

  constructor(private readonly catalog: CatalogService) {}

  async estimate(draft: DirectValuationInput): Promise<ValuationResult | null> {
    const catalogCombination = await this.catalog.validateSelection(draft.vehicle);
    if (catalogCombination.manualReviewRequired) return null;
    const mlUrl = process.env.ML_SERVICE_URL || "http://127.0.0.1:8000";
    const damage = analyzeDamage({
      parts: draft.parts,
      heavyDamageRecord: draft.damage.heavyDamageRecord,
      tramerAmount: draft.damage.tramerAmount
    });
    const degisen = damage.mlCounts.replacedOrDamaged;
    const boyali = damage.mlCounts.paintedOrLocalPaint;
    const fitments = await this.catalog.inspectEquipmentFitments(catalogCombination.id, draft.equipment, catalogCombination.catalogRevision);
    if (fitments.some((item) => item.fitment === "unavailable")) {
      throw new BadRequestException("Seçilen donanım katalog kanıtıyla bu araç kombinasyonunda bulunmuyor.");
    }

    let vitesTipi = "Düz";
    const transmission = (draft.vehicle.transmission || "").toLocaleLowerCase("tr-TR");
    if (transmission.includes("otomatik") || transmission.includes("auto") || transmission.includes("dsg") || transmission.includes("edc")) {
      vitesTipi = transmission.includes("yarı") ? "Yarı Otomatik" : "Otomatik";
    }

    let yakitTipi = "Benzin";
    const fuel = (draft.vehicle.fuelType || "").toLocaleLowerCase("tr-TR");
    if (fuel.includes("dizel")) yakitTipi = "Dizel";
    else if (fuel.includes("hibrit") || fuel.includes("hybrid")) yakitTipi = "Hibrit";
    else if (fuel.includes("lpg")) yakitTipi = "LPG & Benzin";
    else if (fuel.includes("elektrik") || fuel.includes("electric")) yakitTipi = "Elektrik";

    const payload = {
      catalogRevision: catalogCombination.catalogRevision,
      vehicle: {
        catalogCombinationId: draft.vehicle.catalogCombinationId,
        brand: draft.vehicle.brand,
        model: draft.vehicle.model,
        modelYear: Number(draft.vehicle.modelYear),
        bodyType: draft.vehicle.bodyType,
        fuelType: draft.vehicle.fuelType,
        transmission: draft.vehicle.transmission,
        engineSize: draft.vehicle.engineSize,
        enginePower: draft.vehicle.enginePower,
        trimPackage: draft.vehicle.trimPackage,
        drivetrain: draft.vehicle.drivetrain
      },
      kilometre: Number(draft.vehicle.mileage),
      vites_tipi: vitesTipi,
      yakit_tipi: yakitTipi,
      tramer: draft.damage.tramerAmount,
      degisen,
      boyali,
      konum: draft.vehicle.city || draft.customer?.city || "İstanbul"
    };

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 7000);
    try {
      const response = await fetch(`${mlUrl.replace(/\/$/, "")}/api/predict`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      if (!response.ok) {
        const details = (await response.text()).slice(0, 500);
        throw new Error(`ML API ${response.status}: ${details}`);
      }

      const data = await response.json() as {
        catalogCombinationId?: unknown;
        catalogRevision?: unknown;
        support?: { snapshotId?: unknown; status?: unknown; datasetRows?: unknown; trainingRows?: unknown };
        prediction?: unknown;
        range_low?: unknown;
        range_high?: unknown;
        modelArtifactSha256?: unknown;
      };
      const supportMatches = data.catalogRevision === catalogCombination.catalogRevision
        && data.catalogCombinationId === catalogCombination.id
        && data.support?.snapshotId === catalogCombination.supportSnapshotId
        && data.support?.status === catalogCombination.supportStatus
        && data.support?.datasetRows === catalogCombination.datasetRows
        && data.support?.trainingRows === catalogCombination.trainingRows;
      if (!supportMatches) throw new Error("Katalog/ML eğitim desteği sürümü uyuşmuyor.");
      const predictionValue = Number(data.prediction);
      const lowValue = Number(data.range_low);
      const highValue = Number(data.range_high);
      if (![predictionValue, lowValue, highValue].every((value) => Number.isFinite(value) && value > 0) || lowValue > highValue) {
        throw new Error("ML API geçersiz tahmin aralığı döndürdü.");
      }

      if (typeof data.modelArtifactSha256 !== "string" || !/^[a-f0-9]{64}$/.test(data.modelArtifactSha256)) {
        throw new Error("ML model artifact doğrulama özeti bulunamadı.");
      }
      const predictionAdjustment = applyLegacyDamagePolicy(predictionValue, draft.damage.heavyDamageRecord);
      const lowAdjustment = applyLegacyDamagePolicy(lowValue, draft.damage.heavyDamageRecord);
      const highAdjustment = applyLegacyDamagePolicy(highValue, draft.damage.heavyDamageRecord);
      const prediction = predictionAdjustment.after;
      const resolvedDisplayBand = resolveDisplayBand({
        status: catalogCombination.supportStatus,
        mappingStatus: catalogCombination.modelFeatureMappingStatus,
        datasetRows: catalogCombination.datasetRows,
        trainingRows: catalogCombination.trainingRows
      });
      const displayBand = { ...resolvedDisplayBand, verifiedConfidenceInterval: false as const };
      const marketLow = roundToThousand(resolvedDisplayBand.lowerFactor === null ? lowAdjustment.after : prediction * resolvedDisplayBand.lowerFactor);
      const marketHigh = roundToThousand(resolvedDisplayBand.upperFactor === null ? highAdjustment.after : prediction * resolvedDisplayBand.upperFactor);
      const offerLow = roundToThousand(prediction * 0.88);
      const offerHigh = roundToThousand(prediction * 0.94);
      const quickSale = roundToThousand(prediction * 0.84);

      const manualReviewReasons = [...damage.reasons];
      if (fitments.some((item) => item.fitment === "unverified")) manualReviewReasons.push("equipment_fitment_unverified");
      if (damagePolicy.calibrationStatus !== "calibrated") manualReviewReasons.push("damage_policy_uncalibrated");
      if (equipmentPolicy.calibrationStatus !== "calibrated") manualReviewReasons.push("equipment_policy_uncalibrated");
      const requestFingerprint = createHash("sha256").update(JSON.stringify({
        traceVersion: "valuation-trace-v1",
        catalogCombinationId: catalogCombination.id,
        catalogRevision: catalogCombination.catalogRevision,
        supportSnapshotId: catalogCombination.supportSnapshotId,
        vehicle: draft.vehicle,
        damage: draft.damage,
        parts: Object.fromEntries(Object.entries(draft.parts).sort(([a], [b]) => a.localeCompare(b))),
        equipment: [...draft.equipment].sort(),
        policies: { damage: [damagePolicy.id, damagePolicy.version], equipment: [equipmentPolicy.id, equipmentPolicy.version] }
      })).digest("hex");
      const manualReviewRequired = manualReviewReasons.length > 0;

      return {
        marketLow,
        marketHigh,
        offerLow,
        offerHigh,
        quickSale,
        confidence: "unavailable",
        commercialOfferEligible: false,
        manualReviewRequired,
        manualReviewReasons: [...new Set(manualReviewReasons)],
        commercialRisk: manualReviewRequired ? "manual-review-required" : "not-assessed",
        audit: {
          traceVersion: "valuation-trace-v1",
          requestFingerprint,
          modelArtifactSha256: data.modelArtifactSha256,
          catalogSupportSnapshotId: catalogCombination.supportSnapshotId,
          catalogRevision: catalogCombination.catalogRevision,
          rawMl: { prediction: predictionValue, rangeLow: lowValue, rangeHigh: highValue },
          mlEvaluatedFactors: ["modelYear", "mileage", "engine", "fuel", "transmission", "body", "tramer", "replaced/damaged part count", "painted/local-painted part count", "location"],
          damage: {
            partCounts: damage.counts,
            parts: damage.parts.map((part) => ({ key: part.key, condition: part.condition, category: part.category, structuralRisk: part.structuralRisk })),
            tramerKnowledge: damage.tramerKnowledge,
            heavyDamageRecord: draft.damage.heavyDamageRecord
          },
          equipment: {
            selections: fitments,
            adjustmentApplied: 0 as const
          },
          policies: {
            damage: {
              id: damagePolicy.id,
              version: damagePolicy.version,
              calibrationStatus: damagePolicy.calibrationStatus,
              multiplierApplied: predictionAdjustment.multiplier,
              appliedTo: draft.damage.heavyDamageRecord ? ["prediction", "rangeLow", "rangeHigh"] : []
            },
            equipment: { id: equipmentPolicy.id, version: equipmentPolicy.version, calibrationStatus: equipmentPolicy.calibrationStatus, adjustmentApplied: 0 as const }
          },
          appliedAdjustments: draft.damage.heavyDamageRecord ? [{
            id: damagePolicy.id,
            factor: predictionAdjustment.multiplier,
            before: predictionValue,
            after: predictionAdjustment.after,
            basis: "Mevcut üretim politikası yalnızca ham ML çıktılarının prediction/rangeLow/rangeHigh değerlerine paralel bir kez uygulandı; kalibrasyon verisi yok, yeni indirim eklenmedi."
          }] : [],
          dataGaps: [...new Set(manualReviewReasons)],
          finalEstimate: { marketLow, marketHigh },
          displayBand,
          commercialDerivation: {
            offerLowFactor: 0.88,
            offerHighFactor: 0.94,
            quickSaleBaseFactor: 0.84,
            offerLow,
            offerHigh,
            quickSale,
            eligible: false
          },
          modelSupportStatus: catalogCombination.supportStatus as ValuationResult["audit"]["modelSupportStatus"],
          statisticalConfidence: "unavailable" as const
        },
        modelSupport: {
          status: catalogCombination.supportStatus as ValuationResult["modelSupport"]["status"],
          datasetRows: catalogCombination.datasetRows,
          trainingRows: catalogCombination.trainingRows,
          warning: getCatalogSupportWarning({
            status: catalogCombination.supportStatus as ValuationResult["modelSupport"]["status"],
            datasetRows: catalogCombination.datasetRows,
            trainingRows: catalogCombination.trainingRows,
            modelFeatureMappingStatus: catalogCombination.modelFeatureMappingStatus as "mapped" | "ambiguous" | "not-modeled",
            modelFeatures: null
          }),
          snapshotId: catalogCombination.supportSnapshotId
        },
        updatedAt: new Date().toISOString()
      };
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Bilinmeyen ML servis hatası";
      this.logger.error(`ML değerleme tamamlanamadı: ${reason}`);
      throw new ServiceUnavailableException("Güvenilir araç değerlemesi şu anda üretilemiyor. Lütfen servisleri kontrol edip tekrar deneyin.");
    } finally {
      clearTimeout(timeout);
    }
  }
}

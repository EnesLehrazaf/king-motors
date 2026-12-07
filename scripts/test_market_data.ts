import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { loadAuthorizedJsonProvider, loadFileProvider } from "../apps/api/src/modules/market-data/market-data.providers";
import { marketSummary, previewMarketDataBatch, syncMarketDataBatch } from "../apps/api/src/modules/market-data/market-data.repository";

async function main() {
  const directory = await mkdtemp(path.join(os.tmpdir(), "kingsauto-market-test-"));
  try {
    const csvPath = path.join(directory, "provider.csv");
    await writeFile(csvPath,
      'source,listing_id,city,damage\nmanual-feed,ad-1,"İstanbul, Kadıköy","{ ""parts"": {""hood"": ""painted""} }"\n',
      { flag: "wx" }
    );
    const csv = await loadFileProvider(csvPath, "CSV", "manual-feed", "CSV");
    assert.equal(csv.records.length, 1);
    assert.equal(csv.records[0].city, "İstanbul, Kadıköy");
    assert.equal(csv.inputSha256.length, 64);

    const salesPath = path.join(directory, "sales.json");
    await writeFile(salesPath, JSON.stringify({ records: [{ source: "internal-sales", listing_id: "transaction-1", sale_price: null }] }), { flag: "wx" });
    await assert.rejects(loadFileProvider(salesPath, "INTERNAL_SALES", "internal-sales", "JSON"), /explicit realized sale_price/);

    let networkWasCalled = false;
    await assert.rejects(loadAuthorizedJsonProvider({
      MARKET_DATA_API_TERMS_APPROVED: "false"
    }, async () => {
      networkWasCalled = true;
      return new Response("[]");
    }), /contract approval/);
    assert.equal(networkWasCalled, false, "Unapproved providers must not receive requests");

    await assert.rejects(loadAuthorizedJsonProvider({
      MARKET_DATA_API_TERMS_APPROVED: "true",
      MARKET_DATA_API_TERMS_REFERENCE: "contract-1",
      MARKET_DATA_API_URL: "https://provider.example/api/listings",
      MARKET_DATA_API_ALLOWED_HOSTS: "provider.example",
      MARKET_DATA_API_TOKEN: "test-only"
    }, async () => new Response(null, { status: 302, headers: { location: "https://other.example/" } })), /redirects are not followed/);

    const fakePrisma = {
      vehicleCatalogCombination: { findUnique: async () => ({ id: "veh_test" }) },
      marketListing: {
        findMany: async (args: { where: { listingState?: string } }) => args.where.listingState === "active" ? [
          { askingPrice: 700000, realizedSalePrice: null, mileage: 100000, city: "Istanbul", heavyDamageRecord: false, damageParts: {}, tramerAmount: null, lastSeenAt: new Date("2026-11-29T00:00:00Z"), verifiedAt: new Date("2026-11-29T00:00:00Z") },
          { askingPrice: 710000, realizedSalePrice: null, mileage: 120000, city: "Ankara", heavyDamageRecord: null, damageParts: { hood: "painted" }, tramerAmount: 5000, lastSeenAt: new Date("2026-11-28T00:00:00Z"), verifiedAt: new Date("2026-11-28T00:00:00Z") }
        ] : [],
        count: async () => 0
      }
    } as unknown as PrismaClient;
    const summary = await marketSummary(fakePrisma, "veh_test", new Date("2026-11-30T00:00:00Z"));
    assert.equal(summary?.freshVerifiedListingCount, 2);
    assert.equal(summary?.priceStatisticsStatus, "insufficient_sample");
    assert.equal(summary?.askingPrice, null);
    assert.equal(summary?.realizedSalePrice, null);

    const pricedPrisma = {
      vehicleCatalogCombination: { findUnique: async () => ({ id: "veh_priced" }) },
      marketListing: {
        findMany: async (args: { where: { listingState?: string } }) => args.where.listingState === "active"
          ? [100, 200, 300, 400, 500].map((askingPrice, index) => ({
              askingPrice, realizedSalePrice: null, mileage: 50_000 + index * 10_000,
              city: index % 2 ? "Ankara" : "Istanbul", heavyDamageRecord: index === 0,
              damageParts: { hood: index === 0 ? "painted" : "original" }, tramerAmount: index * 1000,
              lastSeenAt: new Date("2026-11-29T00:00:00Z"), verifiedAt: new Date("2026-11-29T00:00:00Z")
            }))
          : [90, 190, 290, 390, 490].map((realizedSalePrice) => ({ realizedSalePrice })),
        count: async () => 0
      }
    } as unknown as PrismaClient;
    const pricedSummary = await marketSummary(pricedPrisma, "veh_priced", new Date("2026-11-30T00:00:00Z"));
    assert.equal(pricedSummary?.priceStatisticsStatus, "available");
    assert.equal(pricedSummary?.askingPrice?.min, 100);
    assert.equal(pricedSummary?.askingPrice?.median, 300);
    assert.equal(pricedSummary?.realizedSalePrice?.median, 290);
    assert.equal(pricedSummary?.realizedSaleSampleCount, 5);

    const listingRows = new Map<string, Record<string, unknown>>();
    const observations = new Map<string, Record<string, unknown>>();
    const sourceState: Record<string, unknown> = { id: "source-test", reliabilityScore: null, validationState: "pending" };
    let runNumber = 0;
    const fakeSyncPrisma = {
      marketDataSource: {
        findUnique: async () => null,
        upsert: async () => sourceState
      },
      marketImportRun: {
        create: async () => ({ id: `run-${++runNumber}` }),
        update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => ({ id: where.id, ...data })
      },
      $transaction: async (callback: (tx: unknown) => unknown) => callback({
        vehicleCatalogCombination: { findMany: async () => [{ id: "veh_test" }] },
        marketListing: {
          findUnique: async ({ where }: { where: { sourceId_sourceListingId?: { sourceListingId: string }; id?: string } }) => {
            const key = where.id ?? where.sourceId_sourceListingId?.sourceListingId ?? "";
            return listingRows.get(key) ?? null;
          },
          findUniqueOrThrow: async ({ where }: { where: { id: string } }) => {
            const row = [...listingRows.values()].find((item) => item.id === where.id);
            if (!row) throw new Error("missing fixture listing");
            return { id: row.id };
          },
          upsert: async ({ where, create, update }: { where: { sourceId_sourceListingId: { sourceListingId: string } }; create: Record<string, unknown>; update: Record<string, unknown> }) => {
            const key = where.sourceId_sourceListingId.sourceListingId;
            const old = listingRows.get(key);
            const row = old ? Object.assign(old, update) : { id: `listing-${key}`, ...create };
            listingRows.set(key, row);
            return { id: row.id };
          },
          update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
            const row = listingRows.get(where.id)!;
            Object.assign(row, data);
            return { id: row.id, validationState: row.validationState, verifiedAt: row.verifiedAt, verifiedById: row.verifiedById };
          }
        },
        marketPriceObservation: {
          upsert: async ({ where, create, update }: { where: { listingId_observedAt: { listingId: string; observedAt: Date } }; create: Record<string, unknown>; update: Record<string, unknown> }) => {
            const key = `${where.listingId_observedAt.listingId}:${where.listingId_observedAt.observedAt.toISOString()}`;
            const row = observations.get(key) ?? { id: `observation-${observations.size + 1}`, ...create };
            Object.assign(row, update);
            observations.set(key, row);
            return row;
          }
        }
      })
    } as unknown as PrismaClient;
    const record = {
      source: "test-source", listing_id: "ad-1", catalog_combination_id: "veh_test",
      listing_date: "2026-11-25T00:00:00Z", collected_at: "2026-11-26T00:00:00Z", updated_at: null,
      listing_status: "active", currency: "TRY", asking_price: 700000, sale_price: null, sale_date: null,
      mileage: 100000, city: "Istanbul", tramer_amount: 0,
      damage: { heavy_damage_record: false, parts: { hood: "original" } }, equipment: [],
      price_history: [{ observed_at: "2026-11-26T00:00:00Z", asking_price: 700000, sale_price: null }]
    };
    const batch = { providerKey: "test-source", kind: "JSON" as const, inputSha256: "a".repeat(64), rawInput: Buffer.from("fixture-only"), records: [record] };
    const firstSync = await syncMarketDataBatch(fakeSyncPrisma, batch);
    const replaySync = await syncMarketDataBatch(fakeSyncPrisma, batch);
    assert.equal(firstSync.inserted, 1);
    assert.equal(replaySync.updated, 1);
    assert.equal(listingRows.size, 1, "Idempotent replay must not create duplicate listing rows");
    assert.equal(observations.size, 1, "Identical replay must not duplicate price observations");

    const updatedRecord = {
      ...record,
      collected_at: "2026-11-27T00:00:00Z",
      asking_price: 690000,
      price_history: [
        ...record.price_history,
        { observed_at: "2026-11-27T00:00:00Z", asking_price: 690000, sale_price: null }
      ]
    };
    await syncMarketDataBatch(fakeSyncPrisma, { ...batch, inputSha256: "b".repeat(64), records: [updatedRecord] });
    assert.equal(observations.size, 2, "A changed price must append a dated observation");
    const currentListing = [...listingRows.values()][0]!;
    Object.assign(currentListing, { validationState: "source_verified", validationEvidence: "fixture://source-proof", verifiedById: "reviewer-1", verifiedAt: new Date() });
    assert.equal(currentListing.validationState, "source_verified");

    const staleRecord = { ...record, asking_price: 700000 };
    const staleResult = await syncMarketDataBatch(fakeSyncPrisma, { ...batch, inputSha256: "c".repeat(64), records: [staleRecord] });
    assert.equal(staleResult.staleSnapshotsIgnored, 1, "Older snapshots must not roll back current listing state");
    assert.equal(currentListing.askingPrice, "690000.00");

    const latestRecord = {
      ...updatedRecord,
      collected_at: "2026-11-28T00:00:00Z",
      asking_price: 680000,
      price_history: [
        ...updatedRecord.price_history,
        { observed_at: "2026-11-28T00:00:00Z", asking_price: 680000, sale_price: null }
      ]
    };
    await syncMarketDataBatch(fakeSyncPrisma, { ...batch, inputSha256: "d".repeat(64), records: [latestRecord] });
    assert.equal(currentListing.validationState, "pending", "Changed source content must return to review");
    const previewRecord = (listingId: string, source = "test-source", combination = "veh_test") => ({
      source, listing_id: listingId, catalog_combination_id: combination, listing_date: "2026-11-25T00:00:00Z",
      collected_at: "2026-11-26T00:00:00Z", updated_at: null, listing_status: "active", currency: "TRY",
      asking_price: 700000, sale_price: null, sale_date: null, mileage: 100000, city: "Istanbul", tramer_amount: null,
      damage: { heavy_damage_record: false, parts: {} }, equipment: [], price_history: []
    });
    const previewPrisma = {
      marketDataSource: { findUnique: async () => ({ id: "approved-source", kind: "CSV", accessApproved: true }) },
      marketListing: { findMany: async () => [] },
      vehicleCatalogCombination: { findMany: async () => [{ id: "veh_test" }] }
    } as unknown as PrismaClient;
    const importPreview = await previewMarketDataBatch(previewPrisma, {
      providerKey: "test-source", kind: "CSV", inputSha256: "e".repeat(64), rawInput: Buffer.from("fixture"),
      records: [previewRecord("dup"), previewRecord("dup"), previewRecord("unknown", "test-source", "unknown-id"), previewRecord("wrong-source", "other-source"), previewRecord("valid")]
    });
    assert.equal(importPreview.received, 5);
    assert.equal(importPreview.accepted, 1);
    assert.equal(importPreview.rejected, 4);
    assert.equal(importPreview.duplicatesInFile, 1);
    assert.equal(importPreview.acceptedRecordIndexes[0], 4);
    await assert.rejects(previewMarketDataBatch({
      marketDataSource: { findUnique: async () => ({ id: "unapproved-source", kind: "CSV", accessApproved: false }) }
    } as unknown as PrismaClient, { providerKey: "test-source", kind: "CSV", inputSha256: "f".repeat(64), rawInput: Buffer.from("fixture"), records: [previewRecord("blocked")] }), /OWNER/);
    console.log("Market provider and low-sample analytics checks passed.");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});

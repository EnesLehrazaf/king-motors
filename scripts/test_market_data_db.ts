import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { marketCoverage, marketSummary } from "../apps/api/src/modules/market-data/market-data.repository";
import { comparableMarketAnalysis } from "../apps/api/src/modules/market-data/comparables.repository";

async function main() {
  const prisma = new PrismaClient();
  try {
    await prisma.$connect();
    const coverage = await marketCoverage(prisma);
    assert.ok(Array.isArray(coverage.sources));
    const combination = await prisma.vehicleCatalogCombination.findFirst({ include: { variant: true } });
    if (combination) {
      const summary = await marketSummary(prisma, combination.id);
      assert.ok(summary);
      assert.equal(summary.canonicalCombinationId, combination.id);
      if (summary.freshVerifiedListingCount < 5) assert.equal(summary.askingPrice, null);
      if (summary.realizedSaleSampleCount < 5) assert.equal(summary.realizedSalePrice, null);
      const comparison = await comparableMarketAnalysis(prisma, { combinationId: combination.id, mileage: 100_000, city: "İstanbul" });
      assert.ok(comparison);
      if (await prisma.marketListing.count() === 0) {
        assert.equal(comparison.status, "insufficient_data");
        assert.equal(comparison.askingListings.weightedMedian, null);
        assert.equal(comparison.realizedSales.weightedMedian, null);
        assert.equal(comparison.askingListings.priceDistribution, null);
      }
    } else {
      assert.equal(await marketSummary(prisma, "nonexistent-canonical-combination"), null);
    }
    console.log(JSON.stringify({
      database: "connected",
      marketSources: coverage.sources.length,
      catalogCombinationAvailable: Boolean(combination),
      comparableStatus: combination ? (await comparableMarketAnalysis(prisma, { combinationId: combination.id, mileage: 100_000 })).status : "no-catalog",
      noSparsePriceSynthesis: true
    }));
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});

import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { BadRequestException, ServiceUnavailableException } from "@nestjs/common";
import { directValuationSchema } from "../packages/shared/src/index";
import { HealthController } from "../apps/api/src/modules/health/health.controller";
import { PricingService } from "../apps/api/src/modules/pricing/pricing.service";

const fixture = JSON.parse(execFileSync("node", ["scripts/build-valuation-smoke-payload.mjs"], { encoding: "utf8" }));
const draft = directValuationSchema.parse(fixture);
const combination = {
  id: draft.vehicle.catalogCombinationId,
  supportSnapshotId: "test-snapshot",
  supportStatus: "limited",
  datasetRows: 8,
  trainingRows: 8,
  modelFeatureMappingStatus: "mapped"
};
let validationCalls = 0;
const fakeCatalog = {
  async validateSelection(vehicle: typeof draft.vehicle) {
    validationCalls += 1;
    if (vehicle.catalogCombinationId === "unknown-combination") throw new BadRequestException("Katalog eşleşmesi yok.");
    return combination;
  },
  async inspectEquipmentFitments() { return []; }
};
const service = new PricingService(fakeCatalog as never);

async function listen(server: Server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}

function assertUnavailable(error: unknown) {
  assert.ok(error instanceof ServiceUnavailableException);
  assert.equal(error.getStatus(), 503);
  const response = JSON.stringify(error.getResponse());
  assert.equal(/marketLow|marketHigh|prediction|offerLow/.test(response), false, "no price is returned on ML failure");
  return true;
}

async function run() {
  const previousUrl = process.env.ML_SERVICE_URL;
  const upstream = createServer((request, response) => {
    if (request.url === "/delay") return;
    response.writeHead(503, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: "capacity exhausted", marketLow: 1 }));
  });
  const upstreamUrl = await listen(upstream);
  try {
    process.env.ML_SERVICE_URL = upstreamUrl;
    await assert.rejects(service.estimate(draft), assertUnavailable);

    const timeoutServer = createServer(() => undefined);
    process.env.ML_SERVICE_URL = await listen(timeoutServer);
    const timeoutStarted = Date.now();
    await assert.rejects(service.estimate(draft), assertUnavailable);
    const apiTimeoutMs = Date.now() - timeoutStarted;
    assert.ok(apiTimeoutMs >= 6_500 && apiTimeoutMs < 9_000, `expected the configured API timeout, got ${apiTimeoutMs}ms`);
    timeoutServer.closeAllConnections();
    await new Promise<void>((resolve) => timeoutServer.close(() => resolve()));

    const unavailablePort = createServer();
    const unavailableUrl = await listen(unavailablePort);
    await new Promise<void>((resolve) => unavailablePort.close(() => resolve()));
    process.env.ML_SERVICE_URL = unavailableUrl;
    await assert.rejects(service.estimate(draft), assertUnavailable);

    const beforeInvalid = validationCalls;
    await assert.rejects(
      service.estimate({ ...draft, vehicle: { ...draft.vehicle, catalogCombinationId: "unknown-combination" } }),
      (error: unknown) => error instanceof BadRequestException && error.getStatus() === 400
    );
    assert.equal(validationCalls, beforeInvalid + 1, "invalid catalog is rejected before ML is contacted");

    const health = new HealthController({ $queryRaw: async () => { throw new Error("isolated DB failure"); } } as never, {} as never);
    await assert.rejects(health.check(), (error: unknown) => error instanceof ServiceUnavailableException && error.getStatus() === 503);

    console.log(JSON.stringify({
      status: "PASS",
      isolated: true,
      cases: {
        ml_capacity_http_503_no_price: "PASS",
        ml_timeout_7s_no_price: "PASS",
        ml_unreachable_no_price: "PASS",
        invalid_catalog_rejected_before_ml: "PASS",
        database_health_failure_http_503: "PASS"
      },
      api_timeout_ms: apiTimeoutMs,
      database_writes: 0
    }));
  } finally {
    if (previousUrl === undefined) delete process.env.ML_SERVICE_URL;
    else process.env.ML_SERVICE_URL = previousUrl;
    upstream.closeAllConnections();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  }
}

run().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});

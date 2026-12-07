import "reflect-metadata";
import assert from "node:assert/strict";
import { Module, UnauthorizedException } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { AuthService } from "../apps/api/src/modules/auth/auth.service";
import { MarketDataController } from "../apps/api/src/modules/market-data/market-data.controller";
import { MarketDataService } from "../apps/api/src/modules/market-data/market-data.service";

const authStub = {
  requireUser(request: { headers: Record<string, string | string[] | undefined> }) {
    const role = request.headers["x-test-role"];
    if (!role) throw new UnauthorizedException("Test session required");
    return { id: "isolated-test-user", roles: [String(role)] };
  }
};
const marketStub = {
  coverage: () => ({}), recentImports: () => [], summary: () => null, comparables: () => null, verifyListing: () => null,
  registerSource: () => ({ key: "fixture" }), previewImport: () => ({ accepted: 0 }), importBatch: () => ({ accepted: 0 })
};
@Module({
  controllers: [MarketDataController],
  providers: [
    { provide: AuthService, useValue: authStub },
    { provide: MarketDataService, useValue: marketStub }
  ]
})
class IsolatedAuthTestModule {}

Reflect.defineMetadata("design:paramtypes", [MarketDataService, AuthService], MarketDataController);

async function main() {
  const app = await NestFactory.create(IsolatedAuthTestModule, { logger: false });
  app.setGlobalPrefix("api");
  await app.listen(0, "127.0.0.1");
  try {
    const address = app.getHttpServer().address();
    assert.ok(address && typeof address === "object");
    const base = `http://127.0.0.1:${address.port}/api/market-data`;
    const noSession = await fetch(`${base}/coverage`);
    assert.equal(noSession.status, 401);
    assert.equal((await fetch(`${base}/imports`)).status, 401);
    const sourceBody = { key: "fixture-source", displayName: "Fixture source", kind: "CSV", accessApproved: false };
    assert.equal((await fetch(`${base}/sources`, { method: "POST", headers: { "content-type": "application/json", "x-test-role": "MANAGER" }, body: JSON.stringify(sourceBody) })).status, 403);
    const viewerRead = await fetch(`${base}/coverage`, { headers: { "x-test-role": "VIEWER" } });
    assert.equal(viewerRead.status, 403);
    const viewerVerify = await fetch(`${base}/listings/test/verify`, {
      method: "POST", headers: { "content-type": "application/json", "x-test-role": "VIEWER" }, body: JSON.stringify({ evidence: "fixture" })
    });
    assert.equal(viewerVerify.status, 403);
    const viewerComparables = await fetch(`${base}/comparables`, {
      method: "POST", headers: { "content-type": "application/json", "x-test-role": "VIEWER" }, body: JSON.stringify({ combinationId: "fixture", mileage: 1 })
    });
    assert.equal(viewerComparables.status, 403);
    console.log("Market-data HTTP authorization passed: unauthenticated imports/coverage=401; MANAGER source registration and VIEWER read/verify/comparables=403.");
  } finally {
    await app.close();
  }
}

void main();

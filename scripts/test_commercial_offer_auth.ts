import "reflect-metadata";
import assert from "node:assert/strict";
import { ConflictException, Module, UnauthorizedException } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { AuthService } from "../apps/api/src/modules/auth/auth.service";
import { CommercialOffersController } from "../apps/api/src/modules/commercial-offers/commercial-offers.controller";
import { CommercialOffersService } from "../apps/api/src/modules/commercial-offers/commercial-offers.service";

const authStub = {
  requireUser(request: { headers: Record<string, string | string[] | undefined> }) {
    const role = request.headers["x-test-role"];
    if (!role) throw new UnauthorizedException("Test session required");
    return { id: "isolated-test-user", roles: [String(role)] };
  }
};
const serviceStub = {
  listPolicies: () => [],
  createDraft: () => ({ status: "draft" }),
  calculatePreview: () => ({ commercialOfferEligible: false }),
  approvePolicy: () => { throw new ConflictException("No calibrated evidence in fixture."); },
  activatePolicy: () => { throw new ConflictException("No calibrated evidence in fixture."); },
  archivePolicy: () => ({ status: "archived" }),
  getPolicyDetails: () => ({})
};
@Module({
  controllers: [CommercialOffersController],
  providers: [
    { provide: AuthService, useValue: authStub },
    { provide: CommercialOffersService, useValue: serviceStub }
  ]
})
class IsolatedCommercialAuthModule {}
Reflect.defineMetadata("design:paramtypes", [CommercialOffersService, AuthService], CommercialOffersController);

async function main() {
  const app = await NestFactory.create(IsolatedCommercialAuthModule, { logger: false });
  app.setGlobalPrefix("api");
  await app.listen(0, "127.0.0.1");
  try {
    const address = app.getHttpServer().address();
    assert.ok(address && typeof address === "object");
    const policies = `http://127.0.0.1:${address.port}/api/commercial-offers/policies`;
    const calculate = `http://127.0.0.1:${address.port}/api/commercial-offers/calculate`;
    assert.equal((await fetch(policies)).status, 401);
    assert.equal((await fetch(policies, { headers: { "x-test-role": "VIEWER" } })).status, 403);
    assert.equal((await fetch(policies, { method: "POST", headers: { "content-type": "application/json", "x-test-role": "SALES_REP" }, body: "{}" })).status, 403);
    assert.equal((await fetch(calculate, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status, 401);
    assert.equal((await fetch(calculate, { method: "POST", headers: { "content-type": "application/json", "x-test-role": "VIEWER" }, body: "{}" })).status, 403);
    assert.equal((await fetch(calculate, { method: "POST", headers: { "content-type": "application/json", "x-test-role": "MANAGER" }, body: JSON.stringify({ policyKey: "x", version: 1, valuation: {}, proposedPurchasePrice: "NaN" }) })).status, 400);
    assert.equal((await fetch(`${policies}/fixture-policy/1/approve`, { method: "POST", headers: { "x-test-role": "MANAGER" } })).status, 403);
    assert.equal((await fetch(`${policies}/fixture-policy/1/approve`, { method: "POST", headers: { "x-test-role": "OWNER" } })).status, 409);
    console.log("Commercial-offer HTTP security passed: unauthenticated=401; non-authorized roles=403; invalid money=400; uncalibrated approval=409.");
  } finally {
    await app.close();
  }
}

void main();

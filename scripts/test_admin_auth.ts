import "reflect-metadata";
import assert from "node:assert/strict";
import { ConflictException, Module, UnauthorizedException } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { AuthService } from "../apps/api/src/modules/auth/auth.service";
import { AdminController } from "../apps/api/src/modules/admin/admin.controller";
import { AdminService } from "../apps/api/src/modules/admin/admin.service";
import { ApplicationsController } from "../apps/api/src/modules/applications/applications.controller";
import { ApplicationsService } from "../apps/api/src/modules/applications/applications.service";
import { UploadsController } from "../apps/api/src/modules/uploads/uploads.controller";
import { UploadsService } from "../apps/api/src/modules/uploads/uploads.service";
import { CatalogService } from "../apps/api/src/modules/catalog/catalog.service";

const authStub = {
  requireUser(request: { headers: Record<string, string | string[] | undefined> }) {
    const role = request.headers["x-test-role"];
    if (!role) throw new UnauthorizedException("Isolated test session missing");
    return { id: role === "SALES_REP" ? "sales-user" : "test-user", email: "isolated@example.invalid", firstName: "Test", lastName: "User", roles: [String(role)] };
  }
};
const createdEmails = new Set<string>();
const adminStub = {
  overview: () => ({ counts: { applications: 0 } }), systemStatus: () => ({}), catalogSummary: () => ({}), catalogProposals: () => [], modelStatus: () => ({}), modelCandidates: () => ({ status: "PASS", candidates: [] }), modelHistory: () => [],
  createCatalogProposal: (input: { targetId?: string }) => { if (input.targetId === "stale-fixture") throw new ConflictException("stale catalog fixture"); return {}; },
  updateCatalogProposal: () => ({}), transitionCatalogProposal: () => ({}), modelCandidateDetail: () => ({}),
  performModelGovernance: (_action: string, _version: string | null, input: { approvalReference?: string }) => { if (input.approvalReference === "conflict-fixture") throw new ConflictException("isolated publication conflict"); return {}; },
  assignableUsers: () => [], users: () => [],
  createUserAccount: (input: { email: string }) => {
    if (createdEmails.has(input.email)) throw new ConflictException("duplicate fixture");
    createdEmails.add(input.email);
    return { delivery: "local_manual_only", activationPath: "/admin/etkinlestir#token=fixture" };
  },
  createPasswordReset: () => ({ delivery: "local_manual_only" }), createActivationLink: () => ({ delivery: "local_manual_only" }), revokeUserSessions: () => ({ revoked: true }),
  updateUserRoles: (_id: string, roles: string[]) => ({ roles }), updateUserActive: (_id: string, active: boolean) => ({ active })
};
const appStub = {
  list: (input: unknown, assignee?: string) => ({ items: [], input, assignee }), exportCsv: () => "\uFEFFheader\r\n", assign: () => ({}),
  detail: (id: string) => ({ id, assignedUserId: "another-user", customer: {}, notes: [] }), updateStatus: () => ({}), addSystemNote: () => ({}),
  addOffer: () => ({}), reviewValuation: () => ({}), addAppointment: () => ({})
};
const uploadsStub = { getPhoto: async () => ({ id: "photo", mimeType: "image/jpeg", storageKey: "/not-opened", application: { assignedUserId: "another-user" } }), attachPhotos: async () => ({}) };
const catalogStub = { previewImport: () => ({}), createImportPackageProposal: () => ({}), getPackageProposalEvidence: () => [] };
@Module({ controllers: [AdminController, ApplicationsController, UploadsController], providers: [
  { provide: AuthService, useValue: authStub }, { provide: AdminService, useValue: adminStub }, { provide: CatalogService, useValue: catalogStub }, { provide: ApplicationsService, useValue: appStub }, { provide: UploadsService, useValue: uploadsStub }
] })
class IsolatedAdminAuthModule {}
Reflect.defineMetadata("design:paramtypes", [AdminService, AuthService, CatalogService], AdminController);
Reflect.defineMetadata("design:paramtypes", [ApplicationsService, AuthService], ApplicationsController);
Reflect.defineMetadata("design:paramtypes", [UploadsService, AuthService], UploadsController);

async function main() {
  const app = await NestFactory.create(IsolatedAdminAuthModule, { logger: false });
  app.setGlobalPrefix("api");
  await app.listen(0, "127.0.0.1");
  try {
    const address = app.getHttpServer().address();
    assert.ok(address && typeof address === "object");
    const base = `http://127.0.0.1:${address.port}/api`;
    assert.equal((await fetch(`${base}/admin/overview`)).status, 401);
    assert.equal((await fetch(`${base}/admin/catalog/proposals`)).status, 401);
    assert.equal((await fetch(`${base}/admin/catalog/proposals`, { headers: { "x-test-role": "MANAGER" } })).status, 403);
    assert.equal((await fetch(`${base}/admin/catalog/import-preview`, { method: "POST" })).status, 401);
    assert.equal((await fetch(`${base}/admin/catalog/import-preview`, { method: "POST", headers: { "x-test-role": "MANAGER" } })).status, 403);
    assert.equal((await fetch(`${base}/admin/catalog/import-proposals`, { method: "POST" })).status, 401);
    assert.equal((await fetch(`${base}/admin/catalog/import-proposals`, { method: "POST", headers: { "x-test-role": "MANAGER" } })).status, 403);
    assert.equal((await fetch(`${base}/admin/catalog/package-proposals/pending-id/evidence`)).status, 401);
    assert.equal((await fetch(`${base}/admin/catalog/package-proposals/pending-id/evidence`, { headers: { "x-test-role": "MANAGER" } })).status, 403);
    assert.equal((await fetch(`${base}/admin/catalog/proposals`, { method: "POST", headers: { "content-type": "application/json", "x-test-role": "OWNER" }, body: JSON.stringify({ targetKind: "variant", targetId: "stale-fixture" }) })).status, 409);
    assert.equal((await fetch(`${base}/admin/model/candidates`)).status, 401);
    assert.equal((await fetch(`${base}/admin/model/candidates`, { headers: { "x-test-role": "MANAGER" } })).status, 403);
    assert.equal((await fetch(`${base}/admin/model/rollback`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ approvalReference: "isolated" }) })).status, 401);
    assert.equal((await fetch(`${base}/admin/model/rollback`, { method: "POST", headers: { "content-type": "application/json", "x-test-role": "MANAGER" }, body: JSON.stringify({ approvalReference: "isolated" }) })).status, 403);
    assert.equal((await fetch(`${base}/admin/model/candidates/model-fixture/activate`, { method: "POST", headers: { "content-type": "application/json", "x-test-role": "OWNER" }, body: JSON.stringify({ approvalReference: "conflict-fixture" }) })).status, 409);
    const userPayload = { email: "fixture@example.invalid", firstName: "Fixture", lastName: "User", roles: ["SALES_REP"] };
    assert.equal((await fetch(`${base}/admin/users`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(userPayload) })).status, 401);
    assert.equal((await fetch(`${base}/admin/users`, { method: "POST", headers: { "content-type": "application/json", "x-test-role": "MANAGER" }, body: JSON.stringify(userPayload) })).status, 403);
    assert.equal((await fetch(`${base}/admin/users`, { method: "POST", headers: { "content-type": "application/json", "x-test-role": "OWNER" }, body: JSON.stringify(userPayload) })).status, 201);
    assert.equal((await fetch(`${base}/admin/users`, { method: "POST", headers: { "content-type": "application/json", "x-test-role": "OWNER" }, body: JSON.stringify(userPayload) })).status, 409);
    assert.equal((await fetch(`${base}/admin/users`, { headers: { "x-test-role": "MANAGER" } })).status, 403);
    assert.equal((await fetch(`${base}/admin/users`, { headers: { "x-test-role": "OWNER" } })).status, 200);
    assert.equal((await fetch(`${base}/applications`, { headers: { "x-test-role": "VIEWER" } })).status, 403);
    assert.equal((await fetch(`${base}/applications/export.csv`, { headers: { "x-test-role": "VIEWER" } })).status, 403);
    assert.equal((await fetch(`${base}/applications/private-id`, { headers: { "x-test-role": "SALES_REP" } })).status, 403);
    assert.equal((await fetch(`${base}/applications/app-id/photos/photo-id`)).status, 401);
    assert.equal((await fetch(`${base}/applications/app-id/photos/photo-id`, { headers: { "x-test-role": "SALES_REP" } })).status, 403);
    assert.equal((await fetch(`${base}/applications/app-id/photos/photo-id`, { headers: { "x-test-role": "VIEWER" } })).status, 403);
    const assignedList = await fetch(`${base}/applications`, { headers: { "x-test-role": "SALES_REP" } });
    assert.equal(assignedList.status, 200);
    const listJson = await assignedList.json() as { assignee: string };
    assert.equal(listJson.assignee, "sales-user");
    console.log("Admin auth regression passed: 401 unauthenticated, 403 forbidden catalog/model/user scopes, 409 duplicate user; Owner access and assigned sales/photo boundaries passed.");
  } finally { await app.close(); }
}
void main();

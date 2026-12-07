import { BadRequestException, Body, Controller, ForbiddenException, Get, Param, Patch, Post, Query, Req, UploadedFile, UseInterceptors } from "@nestjs/common";
import type { Request } from "express";
import { FileInterceptor } from "@nestjs/platform-express";
import { AuthService } from "../auth/auth.service";
import { CatalogService } from "../catalog/catalog.service";
import { AdminService } from "./admin.service";

@Controller("admin")
export class AdminController {
  constructor(private readonly admin: AdminService, private readonly auth: AuthService, private readonly catalogService: CatalogService) {}

  @Get("overview")
  async overview(@Req() request: Request, @Query("days") daysValue?: string) {
    await this.requireRole(request, ["OWNER", "MANAGER", "SALES_REP", "EXPERT"]);
    const days = daysValue === undefined ? 30 : Number(daysValue);
    if (![7, 30, 90, 365].includes(days)) throw new BadRequestException("Tarih aralığı 7, 30, 90 veya 365 gün olmalıdır.");
    return this.admin.overview(days);
  }

  @Get("system")
  async system(@Req() request: Request) {
    await this.requireRole(request, ["OWNER", "MANAGER"]);
    return this.admin.systemStatus();
  }

  @Get("catalog")
  async catalog(@Req() request: Request) {
    await this.requireRole(request, ["OWNER", "MANAGER", "EXPERT"]);
    return this.admin.catalogSummary();
  }

  @Get("catalog/records")
  async catalogRecords(@Query("q") searchValue: string | undefined, @Query("support") supportStatus: string | undefined, @Query("year") yearValue: string | undefined, @Query("page") pageValue: string | undefined, @Req() request: Request) {
    await this.requireRole(request, ["OWNER", "MANAGER", "EXPERT"]);
    const search = searchValue?.trim();
    if (search && search.length > 100) throw new BadRequestException("Katalog araması en fazla 100 karakter olabilir.");
    if (supportStatus && supportStatus.length > 40) throw new BadRequestException("Model desteği filtresi geçersiz.");
    const year = yearValue === undefined || yearValue === "" ? undefined : Number(yearValue);
    const page = pageValue === undefined ? 1 : Number(pageValue);
    if ((year !== undefined && (!Number.isInteger(year) || year < 1886 || year > 2100)) || !Number.isInteger(page) || page < 1 || page > 10_000) {
      throw new BadRequestException("Yıl veya sayfa filtresi geçersiz.");
    }
    return this.admin.catalogRecords({ search, supportStatus, year, page });
  }

  @Get("catalog/proposals")
  async catalogProposals(@Req() request: Request) {
    await this.requireRole(request, ["OWNER"]);
    return this.admin.catalogProposals();
  }

  @Get("catalog/releases")
  async catalogReleases(@Req() request: Request) {
    await this.requireRole(request, ["OWNER"]);
    return this.catalogService.listReleases();
  }

  @Get("catalog/package-proposals")
  async catalogPackageProposals(@Req() request: Request) {
    await this.requireRole(request, ["OWNER"]);
    return this.catalogService.listPackageProposals();
  }

  @Get("catalog/package-proposals/:id/evidence")
  async catalogPackageProposalEvidence(@Param("id") id: string, @Req() request: Request) {
    await this.requireRole(request, ["OWNER"]);
    return this.catalogService.getPackageProposalEvidence(id);
  }

  @Post("catalog/import-preview")
  @UseInterceptors(FileInterceptor("import", { limits: { fileSize: 8 * 1024 * 1024, files: 1 } }))
  async previewCatalogImport(@UploadedFile() file: Express.Multer.File | undefined, @Req() request: Request) {
    await this.requireRole(request, ["OWNER"]);
    if (!file?.buffer?.length) throw new BadRequestException("Tek bir XLSX, CSV veya JSON aktarım dosyası seçin.");
    return this.catalogService.previewImport(file.originalname, file.buffer);
  }

  @Post("catalog/import-proposals")
  @UseInterceptors(FileInterceptor("import", { limits: { fileSize: 8 * 1024 * 1024, files: 1 } }))
  async submitCatalogImport(@UploadedFile() file: Express.Multer.File | undefined, @Body() body: unknown, @Req() request: Request) {
    const actor = await this.requireRole(request, ["OWNER"]);
    if (!file?.buffer?.length) throw new BadRequestException("Önizlenen aktarım dosyası gönderilmedi.");
    const input = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
    return this.catalogService.createImportPackageProposal(actor.id, file.originalname, file.buffer,
      typeof input.baseRevision === "string" ? input.baseRevision : "", typeof input.previewFingerprint === "string" ? input.previewFingerprint : "", request);
  }

  @Post("catalog/package-proposals")
  @UseInterceptors(FileInterceptor("package", { limits: { fileSize: 8 * 1024 * 1024, files: 1 } }))
  async uploadCatalogPackage(@UploadedFile() file: Express.Multer.File | undefined, @Body() body: unknown, @Req() request: Request) {
    const actor = await this.requireRole(request, ["OWNER"]);
    if (!file?.buffer?.length || !file.originalname.toLowerCase().endsWith(".json")) throw new BadRequestException("Tek bir .json katalog paketi yükleyin.");
    const input = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
    const baseRevision = typeof input.baseRevision === "string" ? input.baseRevision : "";
    const sha256 = request.header("x-catalog-package-sha256") ?? "";
    return this.catalogService.uploadPackageProposal(actor.id, baseRevision, file.buffer, sha256, request);
  }

  @Post("catalog/package-proposals/:id/approve")
  async approveCatalogPackage(@Param("id") id: string, @Req() request: Request) {
    const actor = await this.requireRole(request, ["OWNER"]);
    return this.catalogService.reviewPackageProposal(id, "approve", actor.id, request);
  }

  @Post("catalog/package-proposals/:id/reject")
  async rejectCatalogPackage(@Param("id") id: string, @Req() request: Request) {
    const actor = await this.requireRole(request, ["OWNER"]);
    return this.catalogService.reviewPackageProposal(id, "reject", actor.id, request);
  }

  @Post("catalog/package-proposals/:id/candidate")
  async createCandidateFromCatalogPackage(@Param("id") id: string, @Req() request: Request) {
    const actor = await this.requireRole(request, ["OWNER"]);
    return this.catalogService.createCandidateFromPackageProposal(id, actor.id, request);
  }

  @Post("catalog/releases/candidate")
  async createCatalogRelease(@Req() request: Request) {
    const actor = await this.requireRole(request, ["OWNER"]);
    return this.catalogService.createCandidate(actor.id, request);
  }

  @Post("catalog/releases/:revision/publish")
  async publishCatalogRelease(@Param("revision") revision: string, @Req() request: Request) {
    const actor = await this.requireRole(request, ["OWNER"]);
    return this.catalogService.publish(revision, actor.id, request);
  }

  @Post("catalog/releases/:revision/rollback")
  async rollbackCatalogRelease(@Param("revision") revision: string, @Req() request: Request) {
    const actor = await this.requireRole(request, ["OWNER"]);
    return this.catalogService.rollback(revision, actor.id, request);
  }

  @Post("catalog/proposals")
  async createCatalogProposal(@Body() body: unknown, @Req() request: Request) {
    const actor = await this.requireRole(request, ["OWNER"]);
    const input = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
    return this.admin.createCatalogProposal(input, actor.id, request);
  }

  @Patch("catalog/proposals/:id")
  async updateCatalogProposal(@Param("id") id: string, @Body() body: unknown, @Req() request: Request) {
    const actor = await this.requireRole(request, ["OWNER"]);
    const input = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
    return this.admin.updateCatalogProposal(id, input, actor.id, request);
  }

  @Post("catalog/proposals/:id/:action")
  async transitionCatalogProposal(@Param("id") id: string, @Param("action") action: string, @Req() request: Request) {
    const actor = await this.requireRole(request, ["OWNER"]);
    if (action !== "submit" && action !== "approve" && action !== "reject") throw new BadRequestException("Geçersiz katalog taslak işlemi.");
    return this.admin.transitionCatalogProposal(id, action, actor.id, request);
  }

  @Get("model")
  async model(@Req() request: Request) {
    await this.requireRole(request, ["OWNER", "MANAGER"]);
    return this.admin.modelStatus();
  }

  @Get("model/candidates")
  async modelCandidates(@Req() request: Request) {
    await this.requireRole(request, ["OWNER"]);
    return this.admin.modelCandidates();
  }

  @Get("model/candidates/:version")
  async modelCandidate(@Param("version") version: string, @Req() request: Request) {
    await this.requireRole(request, ["OWNER"]);
    if (!/^[A-Za-z0-9._-]{1,160}$/.test(version)) throw new BadRequestException("Model sürümü geçersiz.");
    return this.admin.modelCandidateDetail(version);
  }

  @Get("model/history")
  async modelHistory(@Req() request: Request) {
    await this.requireRole(request, ["OWNER"]);
    return this.admin.modelHistory();
  }

  @Post("model/candidates/:version/approve")
  async approveModel(@Param("version") version: string, @Body() body: unknown, @Req() request: Request) {
    const actor = await this.requireRole(request, ["OWNER"]);
    if (!/^[A-Za-z0-9._-]{1,160}$/.test(version)) throw new BadRequestException("Model sürümü geçersiz.");
    const input = body && typeof body === "object" ? body as Record<string, unknown> : {};
    if (typeof input.approvalReference !== "string" || input.approvalReference.trim().length < 3 || input.approvalReference.length > 200) throw new BadRequestException("Onay referansı gereklidir.");
    return this.admin.performModelGovernance("approve", version, { approvalReference: input.approvalReference }, actor.id, request);
  }

  @Post("model/candidates/:version/activate")
  async activateModel(@Param("version") version: string, @Body() body: unknown, @Req() request: Request) {
    const actor = await this.requireRole(request, ["OWNER"]);
    if (!/^[A-Za-z0-9._-]{1,160}$/.test(version)) throw new BadRequestException("Model sürümü geçersiz.");
    const input = body && typeof body === "object" ? body as Record<string, unknown> : {};
    if (typeof input.approvalReference !== "string" || input.approvalReference.trim().length < 3 || input.approvalReference.length > 200) throw new BadRequestException("Onay referansı gereklidir.");
    return this.admin.performModelGovernance("activate", version, { approvalReference: input.approvalReference }, actor.id, request);
  }

  @Post("model/rollback")
  async rollbackModel(@Body() body: unknown, @Req() request: Request) {
    const actor = await this.requireRole(request, ["OWNER"]);
    const input = body && typeof body === "object" ? body as Record<string, unknown> : {};
    if (typeof input.approvalReference !== "string" || input.approvalReference.trim().length < 3 || input.approvalReference.length > 200) throw new BadRequestException("Onay referansı gereklidir.");
    return this.admin.performModelGovernance("rollback", null, { approvalReference: input.approvalReference }, actor.id, request);
  }

  @Get("users/assignable")
  async assignableUsers(@Req() request: Request) {
    await this.requireRole(request, ["OWNER", "MANAGER", "SALES_REP"]);
    return this.admin.assignableUsers();
  }

  @Get("users")
  async users(@Req() request: Request) {
    await this.requireRole(request, ["OWNER"]);
    return this.admin.users();
  }

  @Post("users")
  async createUser(@Body() body: unknown, @Req() request: Request) {
    const actor = await this.requireRole(request, ["OWNER"]);
    const input = body && typeof body === "object" ? body as Record<string, unknown> : {};
    if (typeof input.email !== "string" || input.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email)
      || typeof input.firstName !== "string" || input.firstName.trim().length < 1 || input.firstName.length > 80
      || typeof input.lastName !== "string" || input.lastName.trim().length < 1 || input.lastName.length > 80
      || !Array.isArray(input.roles) || input.roles.length < 1 || input.roles.length > 5
      || input.roles.some((role) => typeof role !== "string")) {
      throw new BadRequestException("Ad, soyad, geçerli e-posta ve en az bir rol gereklidir.");
    }
    return this.admin.createUserAccount({ email: input.email, firstName: input.firstName, lastName: input.lastName, roles: input.roles as never[] }, actor.id, request);
  }

  @Post("users/:userId/password-reset")
  async passwordReset(@Param("userId") userId: string, @Req() request: Request) {
    const actor = await this.requireRole(request, ["OWNER"]);
    return this.admin.createPasswordReset(userId, actor.id, request);
  }

  @Post("users/:userId/activation")
  async resendActivation(@Param("userId") userId: string, @Req() request: Request) {
    const actor = await this.requireRole(request, ["OWNER"]);
    return this.admin.createActivationLink(userId, actor.id, request);
  }

  @Post("users/:userId/revoke-sessions")
  async revokeSessions(@Param("userId") userId: string, @Req() request: Request) {
    const actor = await this.requireRole(request, ["OWNER"]);
    return this.admin.revokeUserSessions(userId, actor.id, request);
  }

  @Patch("users/:userId/roles")
  async updateRoles(@Param("userId") userId: string, @Body() body: { roles?: unknown }, @Req() request: Request) {
    const actor = await this.requireRole(request, ["OWNER"]);
    return this.admin.updateUserRoles(userId, body.roles, actor.id, request);
  }

  @Patch("users/:userId/active")
  async updateActive(@Param("userId") userId: string, @Body() body: { active?: unknown }, @Req() request: Request) {
    const actor = await this.requireRole(request, ["OWNER"]);
    return this.admin.updateUserActive(userId, body.active, actor.id, request);
  }

  private async requireRole(request: Request, allowed: string[]) {
    const user = await this.auth.requireUser(request);
    if (!user.roles.some((role) => allowed.includes(role))) throw new ForbiddenException("Bu yönetim verisine erişim yetkiniz yok.");
    return user;
  }
}

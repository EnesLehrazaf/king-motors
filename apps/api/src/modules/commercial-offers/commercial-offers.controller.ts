import { BadRequestException, Body, Controller, ForbiddenException, Get, Param, Patch, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { AuthService } from "../auth/auth.service";
import { CommercialOffersService } from "./commercial-offers.service";
import { commercialCalculationRequestSchema, createCommercialPolicySchema } from "./commercial-offer.schemas";

@Controller("commercial-offers")
export class CommercialOffersController {
  constructor(private readonly service: CommercialOffersService, private readonly auth: AuthService) {}

  @Get("policies")
  async policies(@Req() request: Request) {
    await this.requireRole(request, ["OWNER", "MANAGER"]);
    return this.service.listPolicies();
  }

  @Get("policies/:policyKey/:version")
  async policy(@Param("policyKey") policyKey: string, @Param("version") versionText: string, @Req() request: Request) {
    await this.requireRole(request, ["OWNER", "MANAGER"]);
    return this.service.getPolicyDetails(policyKey, this.parseVersion(versionText));
  }

  @Post("policies")
  async createPolicy(@Body() body: unknown, @Req() request: Request) {
    const user = await this.requireRole(request, ["OWNER", "MANAGER"]);
    const parsed = createCommercialPolicySchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException({ message: "Ticari politika taslağı geçersiz.", issues: parsed.error.issues });
    return this.service.createDraft(parsed.data, user.id, request.ip);
  }

  @Patch("policies/:policyKey/:version")
  async updatePolicyDraft(@Param("policyKey") policyKey: string, @Param("version") versionText: string, @Body() body: unknown, @Req() request: Request) {
    const user = await this.requireRole(request, ["OWNER", "MANAGER"]);
    const input = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
    return this.service.updateDraft(policyKey, this.parseVersion(versionText), input, input.expectedRevision, user.id, request.ip);
  }

  @Post("policies/:policyKey/:version/approve")
  async approvePolicy(@Param("policyKey") policyKey: string, @Param("version") versionText: string, @Req() request: Request) {
    const user = await this.requireRole(request, ["OWNER"]);
    return this.service.approvePolicy(policyKey, this.parseVersion(versionText), user.id, request.ip);
  }

  @Post("policies/:policyKey/:version/activate")
  async activatePolicy(@Param("policyKey") policyKey: string, @Param("version") versionText: string, @Req() request: Request) {
    const user = await this.requireRole(request, ["OWNER"]);
    return this.service.activatePolicy(policyKey, this.parseVersion(versionText), user.id, request.ip);
  }

  @Post("policies/:policyKey/:version/archive")
  async archivePolicy(@Param("policyKey") policyKey: string, @Param("version") versionText: string, @Req() request: Request) {
    const user = await this.requireRole(request, ["OWNER"]);
    return this.service.archivePolicy(policyKey, this.parseVersion(versionText), user.id, request.ip);
  }

  @Post("calculate")
  async calculate(@Body() body: unknown, @Req() request: Request) {
    const user = await this.requireRole(request, ["OWNER", "MANAGER"]);
    const parsed = commercialCalculationRequestSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException({ message: "Ticari senaryo isteği geçersiz.", issues: parsed.error.issues });
    return this.service.calculatePreview(
      parsed.data.policyKey,
      parsed.data.version,
      parsed.data.valuation,
      parsed.data.proposedPurchasePrice,
      user.id,
      request.ip
    );
  }

  private async requireRole(request: Request, allowed: string[]) {
    const user = await this.auth.requireUser(request);
    if (!user.roles.some((role) => allowed.includes(role))) {
      throw new ForbiddenException("Bu ticari politika işlemi için yetkiniz yok.");
    }
    return user;
  }

  private parseVersion(value: string) {
    const version = Number(value);
    if (!Number.isSafeInteger(version) || version <= 0) throw new BadRequestException("Politika sürümü pozitif tam sayı olmalı.");
    return version;
  }
}

import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpException, NotFoundException, Param, Post, Req } from "@nestjs/common";
import { MarketDataSourceType } from "@prisma/client";
import type { Request } from "express";
import { AuthService } from "../auth/auth.service";
import { MarketDataService } from "./market-data.service";
import { comparablesRequestSchema } from "./comparables-engine";

@Controller("market-data")
export class MarketDataController {
  constructor(private readonly marketData: MarketDataService, private readonly auth: AuthService) {}

  @Get("coverage")
  async coverage(@Req() request: Request) {
    await this.requireMarketManager(request);
    return this.marketData.coverage();
  }

  @Get("imports")
  async imports(@Req() request: Request) {
    await this.requireMarketManager(request);
    return this.marketData.recentImports();
  }

  @Post("sources")
  async registerSource(@Body() body: unknown, @Req() request: Request) {
    const actor = await this.requireOwner(request);
    const input = body && typeof body === "object" ? body as Record<string, unknown> : {};
    const key = typeof input.key === "string" ? input.key.trim().toLowerCase() : "";
    const displayName = typeof input.displayName === "string" ? input.displayName.trim() : "";
    const termsReference = typeof input.termsReference === "string" ? input.termsReference.trim() : "";
    const approvalEvidence = typeof input.approvalEvidence === "string" ? input.approvalEvidence.trim() : "";
    const kinds = Object.values(MarketDataSourceType) as string[];
    if (!/^[a-z0-9][a-z0-9._-]{1,79}$/.test(key) || displayName.length < 2 || displayName.length > 120 || !kinds.includes(String(input.kind)) || typeof input.accessApproved !== "boolean" || (termsReference && termsReference.length > 512) || (approvalEvidence && approvalEvidence.length > 512)) {
      throw new BadRequestException("Kaynak bilgileri geçersiz; anahtar, ad, tür ve yetki durumu doğrulanmalıdır.");
    }
    return this.marketData.registerSource({ key, displayName, kind: input.kind as MarketDataSourceType, termsReference, approvalEvidence, accessApproved: input.accessApproved }, actor.id, request.ip);
  }

  @Post("imports/preview")
  async previewImport(@Body() body: unknown, @Req() request: Request) {
    await this.requireMarketManager(request);
    const input = this.parseImportBody(body, false);
    try { return await this.marketData.previewImport(input); }
    catch (error) { if (error instanceof HttpException) throw error; throw new BadRequestException(error instanceof Error ? error.message : "Aktarım önizlemesi doğrulanamadı."); }
  }

  @Post("imports")
  async importBatch(@Body() body: unknown, @Req() request: Request) {
    const actor = await this.requireMarketManager(request);
    const input = this.parseImportBody(body, true);
    try { return await this.marketData.importBatch({ ...input, confirmedSha256: String((body as Record<string, unknown>).confirmedSha256) }, actor.id, request.ip); }
    catch (error) {
      if (error instanceof HttpException) throw error;
      throw new BadRequestException(error instanceof Error ? error.message : "Piyasa verisi aktarımı başarısız.");
    }
  }

  @Get("summary/:combinationId")
  async summary(@Param("combinationId") combinationId: string, @Req() request: Request) {
    await this.requireMarketManager(request);
    const summary = await this.marketData.summary(combinationId);
    if (!summary) throw new NotFoundException("Kanonik araç kombinasyonu bulunamadı.");
    return summary;
  }

  @Post("listings/:listingId/verify")
  async verify(@Param("listingId") listingId: string, @Body() body: unknown, @Req() request: Request) {
    const user = await this.requireMarketManager(request);
    const evidence = body && typeof body === "object" ? (body as { evidence?: unknown }).evidence : null;
    if (typeof evidence !== "string" || !evidence.trim() || evidence.length > 2048) {
      throw new BadRequestException("Kaynağı doğrulayan kanıt referansı zorunludur (en fazla 2048 karakter).");
    }
    try {
      return await this.marketData.verifyListing(listingId, user.id, evidence, request.ip);
    } catch (error) {
      if (error instanceof Error && error.message === "Market listing not found") {
        throw new NotFoundException("Piyasa ilanı bulunamadı.");
      }
      throw error;
    }
  }

  @Post("comparables")
  async comparables(@Body() body: unknown, @Req() request: Request) {
    await this.requireMarketManager(request);
    const parsed = comparablesRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ message: "Emsal analizi girdileri geçersiz.", issues: parsed.error.issues });
    }
    const result = await this.marketData.comparables(parsed.data);
    if (!result) throw new NotFoundException("Kanonik araç kombinasyonu bulunamadı.");
    return result;
  }

  private async requireMarketManager(request: Request) {
    const user = await this.auth.requireUser(request);
    if (!user.roles.some((role) => role === "OWNER" || role === "MANAGER")) {
      throw new ForbiddenException("Piyasa verisi yönetimi için OWNER veya MANAGER rolü gerekir.");
    }
    return user;
  }

  private async requireOwner(request: Request) {
    const user = await this.auth.requireUser(request);
    if (!user.roles.includes("OWNER")) throw new ForbiddenException("Kaynak lisansı ve kullanım yetkisini yalnız OWNER yönetebilir.");
    return user;
  }

  private parseImportBody(body: unknown, requireConfirmation: boolean) {
    const input = body && typeof body === "object" ? body as Record<string, unknown> : {};
    if (typeof input.providerKey !== "string" || !/^[a-z0-9][a-z0-9._-]{1,79}$/.test(input.providerKey)
      || !["CSV", "JSON"].includes(String(input.format)) || typeof input.content !== "string"
      || (requireConfirmation && (typeof input.confirmedSha256 !== "string" || !/^[a-f0-9]{64}$/.test(input.confirmedSha256)))) {
      throw new BadRequestException("Aktarım kaynağı, CSV/JSON biçimi ve içerik zorunludur.");
    }
    return { providerKey: input.providerKey, format: input.format as "CSV" | "JSON", content: input.content };
  }
}

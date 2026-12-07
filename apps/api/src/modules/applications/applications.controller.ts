import { BadRequestException, Body, Controller, ForbiddenException, Get, Headers, Param, Patch, Post, Query, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { ZodError } from "zod";
import { applicationStatusSchema, valuationDraftSchema } from "@kingsauto/shared";
import { AuthService } from "../auth/auth.service";
import { ApplicationsService } from "./applications.service";

@Controller("applications")
export class ApplicationsController {
  constructor(
    private readonly applicationsService: ApplicationsService,
    private readonly authService: AuthService
  ) {}

  @Post()
  async create(@Body() body: unknown, @Headers("idempotency-key") idempotencyKey?: string) {
    if (!idempotencyKey || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)) {
      throw new BadRequestException("Geçerli bir Idempotency-Key başlık değeri zorunludur.");
    }
    const draft = this.parseValuationDraft(body);
    return this.applicationsService.create(draft, idempotencyKey);
  }

  @Get()
  async list(@Req() request: Request, @Query() query: Record<string, string | undefined>) {
    const user = await this.requireRole(request, ["OWNER", "MANAGER", "SALES_REP", "EXPERT"]);
    const managesTeam = user.roles.some((role) => role === "OWNER" || role === "MANAGER");
    if (query.assigneeId && !managesTeam) throw new ForbiddenException("Satış danışmanı filtresi yalnız OWNER veya MANAGER rolüne açıktır.");
    const page = Math.max(1, Math.min(10_000, Number.parseInt(query.page ?? "1", 10) || 1));
    const pageSize = Math.max(1, Math.min(100, Number.parseInt(query.pageSize ?? "25", 10) || 25));
    const status = query.status ? this.parseStatus(query.status) : undefined;
    const input = { ...this.parseFilters(query), page, pageSize, status, reviewPending: query.review === "pending", query: query.q?.trim().slice(0, 120) || undefined, order: query.order === "asc" ? "asc" as const : "desc" as const };
    const assignedUserId = !managesTeam && user.roles.includes("SALES_REP") ? user.id : query.assigneeId;
    const result = await this.applicationsService.list(input, assignedUserId);
    const mayViewInternalEstimate = user.roles.some((role) => role === "OWNER" || role === "MANAGER" || role === "EXPERT");
    return {
      ...result,
      items: result.items.map((item) => {
        const sanitized = !mayViewInternalEstimate && item.valuation?.manualReviewRequired
          ? { ...item, valuation: null }
          : item;
        return user.roles.includes("EXPERT") && !user.roles.some((role) => role === "OWNER" || role === "MANAGER" || role === "SALES_REP")
          ? { ...sanitized, customer: { ...sanitized.customer, firstName: "Gizli", lastName: "Gizli", phone: "Gizli", email: null, city: null, preferredCallTime: null, note: null, phoneVerifiedAt: null, emailVerifiedAt: null } }
          : sanitized;
      })
    };
  }

  @Get("export.csv")
  async exportCsv(@Req() request: Request, @Query() query: Record<string, string | undefined>, @Res() response: Response) {
    const user = await this.requireRole(request, ["OWNER", "MANAGER"]);
    const status = query.status ? this.parseStatus(query.status) : undefined;
    const csv = await this.applicationsService.exportCsv({ ...this.parseFilters(query), status, reviewPending: query.review === "pending", query: query.q?.trim().slice(0, 120) || undefined }, query.assigneeId);
    await this.authService.writeAudit(user.id, "application.export.csv", request);
    response.setHeader("Content-Type", "text/csv; charset=utf-8");
    response.setHeader("Content-Disposition", 'attachment; filename="kingsauto-basvurular.csv"');
    response.setHeader("Cache-Control", "no-store");
    response.send(csv);
  }

  @Post(":id/assignment")
  async assign(@Param("id") id: string, @Body() body: { userId?: string | null }, @Req() request: Request) {
    const actor = await this.requireRole(request, ["OWNER", "MANAGER"]);
    if (body?.userId !== null && body?.userId !== undefined && (typeof body.userId !== "string" || body.userId.length < 1 || body.userId.length > 120)) throw new BadRequestException("Atanan kullanıcı geçersiz.");
    return this.applicationsService.assign(id, body?.userId ?? null, actor.id, request.ip);
  }

  @Get(":id")
  async detail(@Param("id") id: string, @Req() request: Request) {
    const user = await this.requireRole(request, ["OWNER", "MANAGER", "SALES_REP", "EXPERT"]);
    const application = await this.applicationsService.detail(id);
    if (user.roles.includes("SALES_REP") && !user.roles.some((role) => role === "OWNER" || role === "MANAGER") && application.assignedUserId !== user.id) {
      throw new ForbiddenException("Bu başvuru size atanmamış.");
    }
    const mayViewInternalEstimate = user.roles.some((role) => role === "OWNER" || role === "MANAGER" || role === "EXPERT");
    const sanitized = {
      ...application,
      manualReviewRequired: application.manualReviewRequired || Boolean(application.valuation?.manualReviewRequired),
      ...(!mayViewInternalEstimate && application.valuation?.manualReviewRequired ? { valuation: null } : {})
    };
    if (user.roles.includes("EXPERT") && !user.roles.some((role) => role === "OWNER" || role === "MANAGER" || role === "SALES_REP")) {
      return { ...sanitized, customer: { ...sanitized.customer, firstName: "Gizli", lastName: "Gizli", phone: "Gizli", email: null, city: null, preferredCallTime: null, note: null, phoneVerifiedAt: null, emailVerifiedAt: null }, notes: [], offers: [], appointments: [] };
    }
    return sanitized;
  }

  @Patch(":id/status")
  async updateStatus(@Param("id") id: string, @Body() body: { status: unknown }, @Req() request: Request) {
    const user = await this.requireRole(request, ["OWNER", "MANAGER", "SALES_REP"]);
    await this.assertAssignedIfSales(user, id);
    const status = this.parseStatus(body?.status);
    return this.applicationsService.updateStatus(id, status, user.id, request.ip);
  }

  @Post(":id/notes")
  async addNote(@Param("id") id: string, @Body() body: { body: string }, @Req() request: Request) {
    const user = await this.requireRole(request, ["OWNER", "MANAGER", "SALES_REP"]);
    await this.assertAssignedIfSales(user, id);
    if (typeof body?.body !== "string" || body.body.trim().length < 1 || body.body.length > 2000) throw new BadRequestException("Not 1-2000 karakter olmalıdır.");
    return this.applicationsService.addSystemNote(id, body.body, user.id, request.ip);
  }

  @Post(":id/offers")
  async addOffer(@Param("id") id: string, @Body() body: { amount: number; note?: string }, @Req() request: Request) {
    const user = await this.requireRole(request, ["OWNER", "MANAGER"]);
    if (!Number.isSafeInteger(body?.amount) || body.amount <= 0 || body.amount > 1_000_000_000 || (body.note !== undefined && (typeof body.note !== "string" || body.note.length > 1000))) {
      throw new BadRequestException("Teklif tutarı pozitif, tam sayı ve güvenli aralıkta; not en fazla 1000 karakter olmalıdır.");
    }
    return this.applicationsService.addOffer(id, Number(body.amount), body.note, user.id, request.ip);
  }

  @Post(":id/valuation-review")
  async reviewValuation(@Param("id") id: string, @Body() body: { evidence?: unknown }, @Req() request: Request) {
    const user = await this.authService.requireUser(request);
    if (!user.roles.some((role) => role === "OWNER" || role === "MANAGER")) {
      throw new ForbiddenException("Değerleme incelemesini yalnız OWNER veya MANAGER onaylayabilir.");
    }
    if (typeof body.evidence !== "string") throw new BadRequestException("İnceleme kanıtı zorunludur.");
    return this.applicationsService.reviewValuation(id, user.id, body.evidence);
  }

  @Post(":id/appointments")
  async addAppointment(@Param("id") id: string, @Body() body: { startsAt: string; location: string; note?: string }, @Req() request: Request) {
    const user = await this.requireRole(request, ["OWNER", "MANAGER", "SALES_REP"]);
    await this.assertAssignedIfSales(user, id);
    if (typeof body?.startsAt !== "string" || !Number.isFinite(Date.parse(body.startsAt)) || typeof body.location !== "string" || !body.location.trim() || body.location.length > 240 || (body.note !== undefined && (typeof body.note !== "string" || body.note.length > 1000))) throw new BadRequestException("Randevu bilgileri geçersiz.");
    return this.applicationsService.addAppointment(id, body.startsAt, body.location, body.note, user.id, request.ip);
  }

  private async requireRole(request: Request, roles: string[]) {
    const user = await this.authService.requireUser(request);
    if (!user.roles.some((role) => roles.includes(role))) throw new ForbiddenException("Bu başvuru işlemine erişim yetkiniz yok.");
    return user;
  }

  private async assertAssignedIfSales(user: { id: string; roles: string[] }, applicationId: string) {
    if (user.roles.includes("SALES_REP") && !user.roles.some((role) => role === "OWNER" || role === "MANAGER")) {
      const application = await this.applicationsService.detail(applicationId);
      if (application.assignedUserId !== user.id) throw new ForbiddenException("Bu başvuru size atanmamış.");
    }
  }

  private parseStatus(value: unknown) {
    const parsed = applicationStatusSchema.safeParse(value);
    if (!parsed.success) throw new BadRequestException("Başvuru durumu geçersiz.");
    return parsed.data;
  }

  private parseFilters(query: Record<string, string | undefined>) {
    const parseDate = (value: string | undefined, label: string) => {
      if (value === undefined || value === "") return undefined;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new BadRequestException(`${label} tarihi YYYY-MM-DD biçiminde olmalıdır.`);
      const date = new Date(`${value}T00:00:00.000Z`);
      if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new BadRequestException(`${label} tarihi geçersiz.`);
      return date;
    };
    const dateFrom = parseDate(query.from, "Başlangıç");
    const dateTo = parseDate(query.to, "Bitiş");
    if (dateFrom && dateTo && dateFrom > dateTo) throw new BadRequestException("Başlangıç tarihi bitiş tarihinden sonra olamaz.");
    const assigneeId = query.assigneeId?.trim();
    if (assigneeId && (assigneeId.length > 120 || /[\u0000-\u001f]/.test(assigneeId))) throw new BadRequestException("Satış danışmanı filtresi geçersiz.");
    return {
      dateFrom,
      dateBefore: dateTo ? new Date(dateTo.getTime() + 24 * 60 * 60 * 1000) : undefined,
      brand: query.brand?.trim().slice(0, 120) || undefined,
      model: query.model?.trim().slice(0, 120) || undefined,
      assigneeId
    };
  }

  private parseValuationDraft(body: unknown) {
    try {
      return valuationDraftSchema.parse(body);
    } catch (error) {
      if (error instanceof ZodError) {
        throw new BadRequestException({
          message: "Başvuru formunda eksik veya hatalı alanlar var.",
          issues: error.issues
        });
      }
      throw error;
    }
  }
}

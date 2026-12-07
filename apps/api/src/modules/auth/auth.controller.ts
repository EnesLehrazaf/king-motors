import { Body, Controller, Get, Post, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { AuthService } from "./auth.service";
import { BadRequestException } from "@nestjs/common";

@Controller("auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post("activate")
  async activate(@Body() body: { token?: unknown; password?: unknown }) {
    const { token, password } = this.validateAccessBody(body);
    return this.authService.activateAccount(token, password);
  }

  @Post("reset-password")
  async resetPassword(@Body() body: { token?: unknown; password?: unknown }) {
    const { token, password } = this.validateAccessBody(body);
    return this.authService.completePasswordReset(token, password);
  }

  @Post("login")
  async login(@Body() body: { email?: unknown; password?: unknown }, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const email = typeof body?.email === "string" ? body.email : "";
    const password = typeof body?.password === "string" ? body.password : "";
    const result = await this.authService.login(email, password);
    this.authService.setSessionCookie(response, result.sessionToken);
    await this.authService.writeAudit(result.user.id, "auth.login", request);
    return { user: result.user };
  }

  @Get("me")
  async me(@Req() request: Request) {
    const user = await this.authService.requireUser(request);
    return { user };
  }

  @Post("logout")
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const user = await this.authService.getUserFromRequest(request);
    if (user) {
      await this.authService.writeAudit(user.id, "auth.logout", request);
    }
    this.authService.clearSessionCookie(response);
    return { ok: true };
  }

  private validateAccessBody(body: { token?: unknown; password?: unknown }) {
    if (typeof body?.token !== "string" || !/^[A-Za-z0-9_-]{40,64}$/.test(body.token)
      || typeof body.password !== "string" || body.password.length < 14 || body.password.length > 128
      || !/[A-Z]/.test(body.password) || !/[a-z]/.test(body.password) || !/[0-9]/.test(body.password) || !/[^A-Za-z0-9]/.test(body.password)) {
      throw new BadRequestException("Geçerli tek kullanımlık bağlantı ve büyük/küçük harf, rakam, özel karakter içeren en az 14 karakterli parola gereklidir.");
    }
    return { token: body.token, password: body.password };
  }
}

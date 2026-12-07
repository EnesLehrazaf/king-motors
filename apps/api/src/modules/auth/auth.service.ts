import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { ConflictException, Injectable, UnauthorizedException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { Request, Response } from "express";
import bcrypt from "bcryptjs";
import { PrismaService } from "../prisma/prisma.service";

export const sessionCookieName = "kingsauto_session";

type SessionPayload = {
  userId: string;
  exp: number;
  version: number;
};

@Injectable()
export class AuthService {
  constructor(private readonly prisma: PrismaService) {}

  async login(email: string, password: string) {
    const normalizedEmail = email.trim().toLocaleLowerCase("en-US");
    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
      include: { roles: { include: { role: true } } }
    });
    if (!user || !user.isActive) {
      throw new UnauthorizedException("E-posta veya parola hatalı.");
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException("E-posta veya parola hatalı.");
    }

    const safeUser = {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      roles: user.roles.map((entry) => entry.role.name)
    };

    return {
      user: safeUser,
      sessionToken: this.signSession({ userId: user.id, version: user.sessionVersion, exp: Date.now() + 1000 * 60 * 60 * 8 })
    };
  }

  async requireUser(request: Request) {
    const user = await this.getUserFromRequest(request);
    if (!user) {
      throw new UnauthorizedException("Admin oturumu gerekli.");
    }
    return user;
  }

  async getUserFromRequest(request: Request) {
    const token = request.cookies?.[sessionCookieName] ?? this.getBearerToken(request);
    if (!token) return null;
    const payload = this.verifySession(token);
    if (!payload) return null;

    const user = await this.prisma.user.findUnique({
      where: { id: payload.userId },
      include: { roles: { include: { role: true } } }
    });
    if (!user || !user.isActive || user.sessionVersion !== payload.version) return null;

    return {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      roles: user.roles.map((entry) => entry.role.name)
    };
  }

  setSessionCookie(response: Response, token: string) {
    response.cookie(sessionCookieName, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 1000 * 60 * 60 * 8
    });
  }

  clearSessionCookie(response: Response) {
    response.clearCookie(sessionCookieName, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/"
    });
  }

  async writeAudit(actorId: string, action: string, request: Request) {
    await this.prisma.auditLog.create({
      data: {
        actorId,
        action,
        entityType: "AuthSession",
        ipAddress: request.ip,
        sessionId: request.cookies?.[sessionCookieName] ? "cookie-session" : undefined
      }
    });
  }

  async activateAccount(token: string, password: string) {
    return this.consumeAccessToken(token, password, "account_activation", true);
  }

  async completePasswordReset(token: string, password: string) {
    return this.consumeAccessToken(token, password, "password_reset", false);
  }

  private async consumeAccessToken(token: string, password: string, purpose: string, activate: boolean) {
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const passwordHash = await bcrypt.hash(password, 12);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const record = await tx.userAccessToken.findUnique({ where: { tokenHash }, include: { user: true } });
        const now = new Date();
        if (!record || record.purpose !== purpose || record.usedAt || record.expiresAt <= now) {
          throw new ConflictException("Bağlantı geçersiz, süresi dolmuş veya daha önce kullanılmış.");
        }
        const consumed = await tx.userAccessToken.updateMany({ where: { id: record.id, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now } });
        if (consumed.count !== 1) throw new ConflictException("Bağlantı eşzamanlı kullanıldı; yeni bağlantı isteyin.");
        await tx.user.update({
          where: { id: record.userId },
          data: { passwordHash, isActive: activate ? true : record.user.isActive, sessionVersion: { increment: 1 } }
        });
        await tx.auditLog.create({ data: {
          actorId: record.createdById, action: activate ? "admin.user.activated" : "admin.user.password-reset.completed",
          entityType: "User", entityId: record.userId, afterJson: { tokenPurpose: purpose, completedAt: now.toISOString(), sessionsRevoked: true }
        } });
        return { ok: true };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
        throw new ConflictException("Bağlantı eşzamanlı kullanıldı; yeni bağlantı isteyin.");
      }
      throw error;
    }
  }

  private signSession(payload: SessionPayload) {
    const encodedPayload = Buffer.from(JSON.stringify(payload)).toString("base64url");
    const signature = this.sign(encodedPayload);
    return `${encodedPayload}.${signature}`;
  }

  private verifySession(token: string): SessionPayload | null {
    const [encodedPayload, signature] = token.split(".");
    if (!encodedPayload || !signature) return null;

    const expected = this.sign(encodedPayload);
    const providedBuffer = Buffer.from(signature);
    const expectedBuffer = Buffer.from(expected);
    if (providedBuffer.length !== expectedBuffer.length || !timingSafeEqual(providedBuffer, expectedBuffer)) {
      return null;
    }

    try {
      const payload = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8")) as SessionPayload;
      if (!payload.userId || payload.exp < Date.now()) return null;
      return payload;
    } catch {
      return null;
    }
  }

  private sign(value: string) {
    const secret = process.env.SESSION_SECRET ?? "development-only-change-before-production";
    return createHmac("sha256", secret).update(value).digest("base64url");
  }

  private getBearerToken(request: Request) {
    const header = request.headers.authorization;
    if (!header?.startsWith("Bearer ")) return null;
    return header.slice("Bearer ".length);
  }
}

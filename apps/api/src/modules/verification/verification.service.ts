import { Injectable } from "@nestjs/common";
import { BadRequestException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import bcrypt from "bcryptjs";
import { PrismaService } from "../prisma/prisma.service";

@Injectable()
export class VerificationService {
  constructor(private readonly prisma: PrismaService) {}

  async createMockVerification(
    customerId: string,
    type: "phone" | "email",
    target: string,
    tx: Prisma.TransactionClient = this.prisma
  ) {
    const code = type === "phone" ? "246810" : "135790";
    const codeHash = await bcrypt.hash(code, 10);
    await tx.contactVerification.create({
      data: {
        customerId,
        type,
        target,
        codeHash,
        status: "pending",
        expiresAt: new Date(Date.now() + 10 * 60 * 1000)
      }
    });

    return {
      provider: "mock",
      target,
      code,
      expiresInMinutes: 10
    };
  }

  async refreshMockVerification(
    customerId: string,
    type: "phone" | "email",
    target: string,
    tx: Prisma.TransactionClient = this.prisma
  ) {
    const code = type === "phone" ? "246810" : "135790";
    const codeHash = await bcrypt.hash(code, 10);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    const existing = await tx.contactVerification.findFirst({
      where: { customerId, type, target, status: "pending" },
      orderBy: { createdAt: "desc" }
    });
    if (existing) {
      await tx.contactVerification.update({ where: { id: existing.id }, data: { codeHash, expiresAt } });
    } else {
      await tx.contactVerification.create({ data: { customerId, type, target, codeHash, status: "pending", expiresAt } });
    }
    return { provider: "mock", target, code, expiresInMinutes: 10 };
  }

  async confirmCode(type?: "phone" | "email", target?: string, code?: string) {
    if (!type || !target || !code) {
      throw new BadRequestException("Doğrulama türü, hedef ve kod zorunludur.");
    }

    const verification = await this.prisma.contactVerification.findFirst({
      where: {
        type,
        target,
        status: "pending",
        expiresAt: { gt: new Date() }
      },
      orderBy: { createdAt: "desc" }
    });

    if (!verification) {
      throw new BadRequestException("Geçerli doğrulama kodu bulunamadı veya süresi doldu.");
    }

    const valid = await bcrypt.compare(code, verification.codeHash);
    if (!valid) {
      await this.prisma.contactVerification.update({
        where: { id: verification.id },
        data: { status: "failed" }
      });
      throw new BadRequestException("Doğrulama kodu hatalı.");
    }

    const verifiedAt = new Date();
    await this.prisma.$transaction([
      this.prisma.contactVerification.update({
        where: { id: verification.id },
        data: { status: "verified", verifiedAt }
      }),
      this.prisma.customer.update({
        where: { id: verification.customerId },
        data: type === "phone" ? { phoneVerifiedAt: verifiedAt } : { emailVerifiedAt: verifiedAt }
      })
    ]);

    return {
      ok: true,
      type,
      target,
      verifiedAt
    };
  }
}

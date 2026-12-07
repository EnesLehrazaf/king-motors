import { Body, Controller, Post } from "@nestjs/common";
import { VerificationService } from "./verification.service";

@Controller("verifications")
export class VerificationController {
  constructor(private readonly verificationService: VerificationService) {}

  @Post("confirm")
  async confirm(@Body() body: { target?: string; type?: "phone" | "email"; code?: string }) {
    return this.verificationService.confirmCode(body.type, body.target, body.code);
  }
}

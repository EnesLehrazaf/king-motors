import { BadRequestException, Body, Controller, Post, UnprocessableEntityException } from "@nestjs/common";
import { directValuationSchema } from "@kingsauto/shared";
import { ZodError } from "zod";
import { preliminaryValuationWarning, PricingService } from "./pricing.service";

@Controller("pricing")
export class PricingController {
  constructor(private readonly pricingService: PricingService) {}

  @Post("estimate")
  async estimate(@Body() body: unknown) {
    try {
      const draft = directValuationSchema.parse(body);
      const result = await this.pricingService.estimate(draft);
      if (!result) throw new UnprocessableEntityException("Araç teknik eşleşmesi doğrulanmadı; sayısal değer yerine uzman değerlendirmesi gerekir.");
      return {
        marketLow: result.marketLow,
        marketHigh: result.marketHigh,
        confidence: result.confidence,
        manualReviewRequired: result.manualReviewRequired,
        commercialOfferEligible: false,
        preliminary: true,
        warning: preliminaryValuationWarning(result)
      };
    } catch (error) {
      if (error instanceof ZodError) {
        throw new BadRequestException({
          message: "Değerleme formunda eksik veya hatalı alanlar var.",
          issues: error.issues
        });
      }
      throw error;
    }
  }
}

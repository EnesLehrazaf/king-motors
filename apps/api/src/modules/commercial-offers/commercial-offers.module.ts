import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { MarketDataModule } from "../market-data/market-data.module";
import { PricingModule } from "../pricing/pricing.module";
import { CommercialOffersController } from "./commercial-offers.controller";
import { CommercialOffersService } from "./commercial-offers.service";

@Module({
  imports: [AuthModule, MarketDataModule, PricingModule],
  controllers: [CommercialOffersController],
  providers: [CommercialOffersService]
})
export class CommercialOffersModule {}

import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { ApplicationsModule } from "./applications/applications.module";
import { AuthModule } from "./auth/auth.module";
import { HealthModule } from "./health/health.module";
import { MarketDataModule } from "./market-data/market-data.module";
import { PrismaModule } from "./prisma/prisma.module";
import { PricingModule } from "./pricing/pricing.module";
import { CommercialOffersModule } from "./commercial-offers/commercial-offers.module";
import { UploadsModule } from "./uploads/uploads.module";
import { VerificationModule } from "./verification/verification.module";
import { AdminModule } from "./admin/admin.module";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    AuthModule,
    HealthModule,
    MarketDataModule,
    PricingModule,
    CommercialOffersModule,
    UploadsModule,
    VerificationModule,
    ApplicationsModule,
    AdminModule
  ]
})
export class AppModule {}

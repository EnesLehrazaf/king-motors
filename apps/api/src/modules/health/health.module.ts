import { Module } from "@nestjs/common";
import { PrismaModule } from "../prisma/prisma.module";
import { CatalogModule } from "../catalog/catalog.module";
import { HealthController } from "./health.controller";

@Module({
  imports: [PrismaModule, CatalogModule],
  controllers: [HealthController]
})
export class HealthModule {}

import { Controller, Get, ServiceUnavailableException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { CatalogService } from "../catalog/catalog.service";

@Controller("health")
export class HealthController {
  constructor(private readonly prisma: PrismaService, private readonly catalog: CatalogService) {}

  @Get()
  async check() {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      throw new ServiceUnavailableException({
        ok: false,
        service: "kingsauto-api",
        database: "unavailable"
      });
    }

    const catalog = await this.catalog.getActiveCatalog();
    const synchronization = this.catalog.getSynchronizationStatus();
    if (synchronization.status !== "ready" || synchronization.catalogRevision !== catalog.catalogRevision) {
      throw new ServiceUnavailableException({ ok: false, service: "kingsauto-api", database: "ready", catalog: "out_of_sync" });
    }

    return {
      ok: true,
      service: "kingsauto-api",
      database: "ready",
      catalog: "ready",
      catalogRevision: catalog.catalogRevision,
      mode: process.env.NODE_ENV ?? "development"
    };
  }
}

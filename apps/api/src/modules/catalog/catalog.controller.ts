import { Controller, Get, Res } from "@nestjs/common";
import type { Response } from "express";
import { CatalogService } from "./catalog.service";

@Controller("catalog")
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get("active")
  async active(@Res({ passthrough: true }) response: Response) {
    const release = await this.catalog.getActiveCatalog();
    response.setHeader("ETag", `"${release.sha256}"`);
    response.setHeader("Cache-Control", "no-store");
    return release;
  }

  @Get("health")
  async health() { return this.catalog.getSynchronizationStatus(); }
}

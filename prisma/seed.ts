import { Prisma, PrismaClient, RoleName } from "@prisma/client";
import bcrypt from "bcryptjs";
import vehicleCatalogData from "../packages/shared/src/data/vehicle-catalog.json";

const prisma = new PrismaClient();
const catalogSeed = vehicleCatalogData as {
  catalogRevision: string;
  variants: Array<Record<string, string | number | null>>;
  combinations: Array<{
    id: string;
    variantId: string;
    modelYear: number;
    support: { status: string; modelFeatureMappingStatus: string; datasetRows: number | null; trainingRows: number | null };
  }>;
  supportSnapshot: { id: string };
};

const equipment = [
  ["sunroof", "Sunroof"],
  ["panoramicRoof", "Panoramik tavan"],
  ["leatherSeats", "Deri koltuk"],
  ["heatedSeats", "Isıtmalı koltuk"],
  ["cooledSeats", "Soğutmalı koltuk"],
  ["electricSeats", "Elektrikli koltuk"],
  ["digitalCluster", "Dijital gösterge"],
  ["rearCamera", "Geri görüş kamerası"],
  ["camera360", "360 derece kamera"],
  ["parkingSensor", "Park sensörü"],
  ["adaptiveCruise", "Adaptif hız sabitleme"],
  ["laneAssist", "Şerit takip sistemi"],
  ["blindSpot", "Kör nokta uyarı sistemi"],
  ["premiumAudio", "Premium ses sistemi"],
  ["keyless", "Anahtarsız giriş ve çalıştırma"],
  ["electricTailgate", "Elektrikli bagaj"],
  ["optionalWheels", "Opsiyonel jant"],
  ["safetyPackages", "Ek güvenlik paketleri"]
];

const referencePrices = [
  ["BMW", "320i", 2021, "Benzin", "Otomatik", "320i M Sport", 2470000],
  ["BMW", "X1", 2022, "Benzin", "Otomatik", "sDrive18i", 2150000],
  ["BMW", "X1", 2022, "Benzin", "Otomatik", "sDrive20i", 2420000],
  ["BMW", "X1", 2022, "Benzin", "Otomatik", "xDrive20i", 2840000],
  ["BMW", "X5", 2022, "Benzin", "Otomatik", "xDrive40i", 7900000],
  ["BMW", "X7", 2022, "Benzin", "Otomatik", "xDrive40i", 11200000],
  ["Fiat", "Doblo", 2020, "Dizel", "Manuel", "1.3 Multijet Premio", 720000],
  ["Fiat", "Doblo", 2021, "Dizel", "Manuel", "1.6 Multijet Maxi", 820000],
  ["Fiat", "Egea Sedan", 2022, "Dizel", "Otomatik", "1.6 Multijet Urban", 940000],
  ["Mercedes-Benz", "C 200", 2021, "Benzin", "Otomatik", "C 200 AMG", 2650000],
  ["Audi", "A4", 2020, "Dizel", "Otomatik", "1.6 Elegance", 2100000],
  ["Volkswagen", "Passat", 2020, "Dizel", "Otomatik", "1.6 Elegance", 1650000],
  ["Toyota", "Corolla", 2022, "Hibrit", "Otomatik", "Hybrid Premium", 1450000]
] as const;

async function main() {
  // The JSON bundle is a legacy bootstrap source only. Once PostgreSQL contains
  // any immutable release record, runtime catalog state must never be reseeded
  // from this build-time snapshot.
  const hasCatalogRelease = await prisma.catalogRelease.count();
  if (hasCatalogRelease === 0) await prisma.$transaction(async (tx) => {
    for (let offset = 0; offset < catalogSeed.variants.length; offset += 500) {
      const rows = catalogSeed.variants.slice(offset, offset + 500).map((variant) => ({
        id: String(variant.id),
        catalogRevision: catalogSeed.catalogRevision,
        brand: String(variant.brand),
        series: String(variant.series),
        label: String(variant.label),
        yearFrom: Number(variant.yearFrom),
        yearTo: variant.yearTo === null ? null : Number(variant.yearTo),
        bodyType: String(variant.bodyType),
        fuelType: String(variant.fuelType),
        transmission: String(variant.transmission),
        engineSize: String(variant.engineSize),
        enginePower: String(variant.enginePower),
        drivetrain: String(variant.drivetrain),
        equipmentPackage: String(variant.equipmentPackage)
      }));
      await tx.vehicleCatalogVariant.createMany({ data: rows, skipDuplicates: true });
    }

    for (let offset = 0; offset < catalogSeed.combinations.length; offset += 150) {
      const rows = catalogSeed.combinations.slice(offset, offset + 150).map((combination) => Prisma.sql`(
        ${combination.id}, ${catalogSeed.catalogRevision}, ${combination.variantId}, ${combination.modelYear},
        ${catalogSeed.supportSnapshot.id}, ${combination.support.status}, ${combination.support.modelFeatureMappingStatus},
        ${combination.support.datasetRows}, ${combination.support.trainingRows}
      )`);
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO "VehicleCatalogCombination"
          ("id", "catalogRevision", "variantId", "modelYear", "supportSnapshotId", "supportStatus", "modelFeatureMappingStatus", "datasetRows", "trainingRows")
        VALUES ${Prisma.join(rows)}
        ON CONFLICT ("id") DO NOTHING
      `);
    }
  }, { maxWait: 10_000, timeout: 120_000 });

  for (const name of Object.values(RoleName)) {
    await prisma.role.upsert({
      where: { name },
      update: {},
      create: { name }
    });
  }

  for (const [key, label] of equipment) {
    await prisma.equipmentOption.upsert({
      where: { key },
      update: { label },
      create: { key, label }
    });
  }

  for (const [brand, model, modelYear, fuelType, transmission, trimPackage, basePrice] of referencePrices) {
    await prisma.pricingReferencePrice.upsert({
      where: {
        brand_model_modelYear_fuelType_transmission_trimPackage: {
          brand,
          model,
          modelYear,
          fuelType,
          transmission,
          trimPackage
        }
      },
      update: { basePrice },
      create: { brand, model, modelYear, fuelType, transmission, trimPackage, basePrice }
    });
  }

  const ownerRole = await prisma.role.findUniqueOrThrow({ where: { name: "OWNER" } });
  const email = process.env.ADMIN_SEED_EMAIL;
  const password = process.env.ADMIN_SEED_PASSWORD;
  if (!email || !password || password.length < 16) {
    throw new Error("Seed için ADMIN_SEED_EMAIL ve en az 16 karakterli ADMIN_SEED_PASSWORD yapılandırılmalıdır.");
  }
  const passwordHash = await bcrypt.hash(password, 12);

  const admin = await prisma.user.upsert({
    where: { email },
    update: {},
    create: {
      email,
      passwordHash,
      firstName: "Kings",
      lastName: "Admin"
    }
  });

  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: admin.id, roleId: ownerRole.id } },
    update: {},
    create: { userId: admin.id, roleId: ownerRole.id }
  });
}

main()
  .finally(async () => {
    await prisma.$disconnect();
  });

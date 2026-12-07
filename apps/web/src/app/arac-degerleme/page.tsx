import { ValuationWizard } from "@/features/valuation/ValuationWizard";
import type { CatalogPackage } from "@/lib/catalog";

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api";

export default async function ValuationPage() {
  let catalog: CatalogPackage | null = null;
  try {
    const response = await fetch(`${apiUrl}/catalog/active`, { cache: "no-store", signal: AbortSignal.timeout(8_000) });
    if (response.ok) {
      const release = await response.json() as { package?: CatalogPackage };
      catalog = release.package ?? null;
    }
  } catch {
    catalog = null;
  }
  return (
    <main className="min-h-screen bg-ink">
      <ValuationWizard catalog={catalog} />
    </main>
  );
}

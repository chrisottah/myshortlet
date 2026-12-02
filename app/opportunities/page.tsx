import { Navbar } from "@/components/marketing/navbar";
import { Footer } from "@/components/marketing/footer";
import { OpportunitiesGrid } from "@/components/marketing/opportunities-grid";
import { investmentService } from "@/lib/services/investment-service";
import { propertyService } from "@/lib/services/property-service";
import { prisma } from "@/lib/db";
import { INVESTMENT_CONFIG } from "@/lib/config/investment";
import { getPropertyCover } from "@/lib/property-images";

const FROM = `₦${INVESTMENT_CONFIG.minInvestmentDefault.toLocaleString()}`;

export const metadata = {
  title: "Investment Opportunities — MyShortlet",
  description: `Browse vetted short-let investment opportunities across Nigeria and start from ${FROM}.`,
};

export default async function OpportunitiesPage() {
  const opportunities = await investmentService.getOpportunities();

  const propertyIds = Array.from(
    new Set(opportunities.map((o) => o.propertyId))
  );
  const [properties, states] = await Promise.all([
    Promise.all(propertyIds.map((id) => propertyService.getById(id))),
    prisma.region.findMany({
      where: { country: { code: "NG" } },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);
  const propertyById = new Map(
    properties.filter(Boolean).map((p) => [p!.id, p!])
  );

  const coverImages: Record<string, string> = {};
  const stateByOpportunityId: Record<string, string> = {};
  for (const opp of opportunities) {
    const property = propertyById.get(opp.propertyId);
    coverImages[opp.id] = getPropertyCover(property, opp.id);
    if (property) stateByOpportunityId[opp.id] = property.location.regionId;
  }

  return (
    <>
      <Navbar />
      <main className="mx-auto max-w-7xl px-6 py-14">
        <div className="max-w-2xl">
          <h1 className="font-display text-3xl font-bold text-charcoal sm:text-4xl">
            Investment Opportunities
          </h1>
          <p className="mt-3 text-charcoal/60">
            Browse vetted short-let opportunities by tier, filter by what
            matters to you, and start investing from {FROM}.
          </p>
        </div>

        <OpportunitiesGrid
          opportunities={opportunities}
          coverImages={coverImages}
          stateByOpportunityId={stateByOpportunityId}
          availableStates={states}
        />
      </main>
      <Footer />
    </>
  );
}
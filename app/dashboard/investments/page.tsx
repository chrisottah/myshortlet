import { Suspense } from "react";
import { getCurrentUser } from "@/lib/auth/session";
import { investmentService } from "@/lib/services/investment-service";
import { calculateAccruedEarningsKobo, elapsedDaysFor } from "@/lib/config/investment-engine";
import { InvestmentsClient } from "@/components/dashboard/investments-client";

export default async function InvestmentsPage() {
  const user = await getCurrentUser();

  const investments = user
    ? await investmentService.getInvestmentsByInvestor(user.id)
    : [];

  const investmentsWithMeta = await Promise.all(
    investments.map(async (inv) => {
      const opportunity = await investmentService.getOpportunityById(inv.opportunityId);
      const { elapsed, total } = elapsedDaysFor({
        investedAt: new Date(inv.investedAt),
        maturityDate: new Date(inv.maturityDate),
      });
      const accruedKobo = calculateAccruedEarningsKobo({
        earningsKobo: BigInt(Math.round(inv.earnings * 100)),
        investedAt: new Date(inv.investedAt),
        maturityDate: new Date(inv.maturityDate),
      });
      return {
        ...inv,
        opportunityTitle: opportunity?.title ?? "Unknown opportunity",
        accruedKobo: accruedKobo.toString(),
        elapsedDays: elapsed,
        totalDays: total,
      };
    })
  );

  return (
    <Suspense fallback={null}>
      <InvestmentsClient investments={investmentsWithMeta} />
    </Suspense>
  );
}
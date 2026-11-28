// lib/jobs/approaching-maturity.ts
// Flips investments from `active` → `approaching_maturity` when maturity is
// within the configurable window. Idempotent: re-running on the same day has
// no effect beyond a single transition.

import { prisma } from "@/lib/db";
import { INVESTMENT_CONFIG } from "@/lib/config/investment";

const DAY_MS = 86_400_000;

export interface ApproachingMaturityResult {
  scanned: number;
  flipped: number;
  error: string | null;
}

export async function runApproachingMaturityJob(): Promise<ApproachingMaturityResult> {
  try {
    const now = new Date();
    const windowMs = INVESTMENT_CONFIG.approachingMaturityWindowDays * DAY_MS;
    const cutoff = new Date(now.getTime() + windowMs);

    // Candidates: active investments whose maturity is within the window and
    // still in the future. InvestmentStatus enum uses snake_case in the DB.
    const result = await prisma.investment.updateMany({
      where: {
        status: "active",
        maturityDate: { lte: cutoff, gt: now },
      },
      data: { status: "approaching_maturity" },
    });

    return { scanned: result.count, flipped: result.count, error: null };
  } catch (err) {
    return {
      scanned: 0,
      flipped: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
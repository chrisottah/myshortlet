// lib/config/early-exit.ts
// Early exit is business-owned. All parameters come from SystemConfig.
// When the config is blank, `isAvailable()` returns false and the UI shows
// "Coming soon" — no invented policy.

import { prisma } from "@/lib/db";

export interface EarlyExitConfig {
  available: boolean;
  penaltyType: "percentage_of_principal" | "percentage_of_accrued" | null;
  penaltyPct: number | null;
  forfeitFraction: number | null;
  autoApproveCapKobo: bigint | null;
  lockInDays: number | null;
}

const CACHE_MS = 30_000;
let cache: { cfg: EarlyExitConfig; expiresAt: number } | null = null;

export async function getEarlyExitConfig(): Promise<EarlyExitConfig> {
  if (cache && cache.expiresAt > Date.now()) return cache.cfg;

  const rows = await prisma.systemConfig.findMany({
    where: {
      key: {
        in: [
          "earlyExit.penaltyType",
          "earlyExit.penaltyPct",
          "earlyExit.forfeitFraction",
          "earlyExit.autoApproveCapKobo",
          "earlyExit.lockInDays",
        ],
      },
    },
  });
  const map = new Map(rows.map((r) => [r.key, r.value]));

  const penaltyType = map.get("earlyExit.penaltyType") as
    | "percentage_of_principal"
    | "percentage_of_accrued"
    | null;
  const penaltyPct = parsePct(map.get("earlyExit.penaltyPct"));
  const forfeitFraction = parsePct(map.get("earlyExit.forfeitFraction"));
  const autoApproveCapKobo =
    typeof map.get("earlyExit.autoApproveCapKobo") === "string"
      ? BigInt(map.get("earlyExit.autoApproveCapKobo") as string)
      : null;
  const lockInDays =
    typeof map.get("earlyExit.lockInDays") === "number"
      ? (map.get("earlyExit.lockInDays") as number)
      : null;

  const available =
    penaltyType !== null &&
    penaltyPct !== null &&
    forfeitFraction !== null;

  const cfg: EarlyExitConfig = {
    available,
    penaltyType,
    penaltyPct,
    forfeitFraction,
    autoApproveCapKobo,
    lockInDays,
  };
  cache = { cfg, expiresAt: Date.now() + CACHE_MS };
  return cfg;
}

function parsePct(v: unknown): number | null {
  if (typeof v === "number" && v >= 0 && v <= 1) return v;
  return null;
}

export function invalidateEarlyExitConfigCache() {
  cache = null;
}
// lib/payments/withdrawal-fee.ts
// Config-driven withdrawal fee. Read from SystemConfig["withdrawal.fee"],
// cached for 30s. Pure calculation in calculateWithdrawalFee; caller applies
// the result at completeWithdrawal time (fee comes out of the payout, so the
// held amount always equals amountKobo and the ledger stays balanced).

import { getConfigValue } from "@/lib/config/server-config";

export interface WithdrawalFeeConfig {
  enabled: boolean;
  mode: "flat" | "percentage";
  flatKobo: bigint;
  /** 100 = 1.00% */
  percentageBps: number;
  minKobo: bigint;
  maxKobo: bigint;
}

export const DEFAULT_FEE_CONFIG: WithdrawalFeeConfig = {
  enabled: false,
  mode: "flat",
  flatKobo: 0n,
  percentageBps: 0,
  minKobo: 0n,
  maxKobo: 0n,
};

let cache: { config: WithdrawalFeeConfig; expiresAt: number } | null = null;
const CACHE_MS = 30_000;

function toBigInt(v: unknown, fallback = 0n): bigint {
  if (v === null || v === undefined) return fallback;
  try {
    return BigInt(String(v));
  } catch {
    return fallback;
  }
}

export async function getWithdrawalFeeConfig(): Promise<WithdrawalFeeConfig> {
  if (cache && cache.expiresAt > Date.now()) return cache.config;

  const raw = await getConfigValue<Record<string, unknown>>("withdrawal.fee");
  const config: WithdrawalFeeConfig =
    raw && typeof raw === "object"
      ? {
          enabled: Boolean(raw.enabled),
          mode: raw.mode === "percentage" ? "percentage" : "flat",
          flatKobo: toBigInt(raw.flatKobo),
          percentageBps: Number(raw.percentageBps ?? 0),
          minKobo: toBigInt(raw.minKobo),
          maxKobo: toBigInt(raw.maxKobo),
        }
      : DEFAULT_FEE_CONFIG;

  cache = { config, expiresAt: Date.now() + CACHE_MS };
  return config;
}

export function invalidateWithdrawalFeeCache(): void {
  cache = null;
}

/**
 * Calculate the fee in kobo. Clamped so the user always gets a non-negative
 * payout. Returns 0n when config is disabled or amount is non-positive.
 */
export function calculateWithdrawalFee(
  amountKobo: bigint,
  config: WithdrawalFeeConfig
): bigint {
  if (!config.enabled) return 0n;
  if (amountKobo <= 0n) return 0n;

  let fee =
    config.mode === "flat"
      ? config.flatKobo
      : (amountKobo * BigInt(config.percentageBps)) / 10_000n;

  if (config.minKobo > 0n && fee < config.minKobo) fee = config.minKobo;
  if (config.maxKobo > 0n && fee > config.maxKobo) fee = config.maxKobo;
  if (fee > amountKobo) fee = amountKobo;
  return fee;
}
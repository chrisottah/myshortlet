// lib/payments/rate-lock.ts
// FX rate locking for crypto deposits and withdrawals.
//
// Semantics:
//  - A rate is "locked" by copying FxRate.rate + source onto the Deposit /
//    Withdrawal row at creation time.
//  - Locked once, immutable. Re-calling lockRateFor* on a row that already has
//    lockedRate returns the existing lock (does not re-read FxRate).
//  - Stale rates (older than SystemConfig["payments.fxRate"].maxAgeSeconds,
//    default 300s) are rejected — a lock against a stale rate is worse than
//    no lock, because it silently misprices.
//  - NoRateAvailableError when no FxRate row exists for the pair. Callers
//    decide whether that's fatal (withdrawals: yes) or tolerated (deposits:
//    warn and leave null so admin can reconcile).
//
// FxRate is treated as append-only reference data; reads go through the global
// prisma client, not the caller's tx. That's deliberate — FxRate is not
// modified within any money transaction.

import type { Prisma } from "@prisma/client";
import { Prisma as PrismaNS } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getConfigValue } from "@/lib/config/server-config";

export type CryptoAsset = "USDT" | "USDC" | "BTC" | "ETH";

export function pairForAsset(asset: CryptoAsset): string {
  return `${asset}/NGN`;
}

export class NoRateAvailableError extends Error {
  constructor(public readonly pair: string) {
    super(`No FX rate available for ${pair}`);
    this.name = "NoRateAvailableError";
  }
}

export class StaleRateError extends Error {
  constructor(
    public readonly pair: string,
    public readonly ageSeconds: number,
    public readonly maxAgeSeconds: number
  ) {
    super(
      `FX rate ${pair} is ${Math.round(ageSeconds)}s old; max ${maxAgeSeconds}s`
    );
    this.name = "StaleRateError";
  }
}

interface RateConfig {
  maxAgeSeconds: number;
}

const DEFAULT_MAX_AGE_SECONDS = 300;
let configCache: { config: RateConfig; expiresAt: number } | null = null;

async function getRateConfig(): Promise<RateConfig> {
  if (configCache && configCache.expiresAt > Date.now()) return configCache.config;
  const raw = await getConfigValue<{ maxAgeSeconds?: number }>("payments.fxRate");
  const config: RateConfig = {
    maxAgeSeconds: Number(raw?.maxAgeSeconds ?? DEFAULT_MAX_AGE_SECONDS),
  };
  configCache = { config, expiresAt: Date.now() + 30_000 };
  return config;
}

export function invalidateRateConfigCache(): void {
  configCache = null;
}

export interface LatestRate {
  rate: PrismaNS.Decimal;
  source: string;
  quotedAt: Date;
}

/**
 * Read the latest FxRate for an asset, throwing if missing or stale.
 * Does NOT write.
 */
export async function getLatestRate(asset: CryptoAsset): Promise<LatestRate> {
  const pair = pairForAsset(asset);
  const row = await prisma.fxRate.findFirst({
    where: { pair },
    orderBy: { quotedAt: "desc" },
  });
  if (!row) throw new NoRateAvailableError(pair);

  const ageSeconds = (Date.now() - row.quotedAt.getTime()) / 1000;
  const config = await getRateConfig();
  if (ageSeconds > config.maxAgeSeconds) {
    throw new StaleRateError(pair, ageSeconds, config.maxAgeSeconds);
  }
  return { rate: row.rate, source: row.source, quotedAt: row.quotedAt };
}

/**
 * Crypto base units for a kobo amount at a locked rate.
 *   naira = amountKobo / 100
 *   crypto = naira / rate
 */
export function computeCryptoAmount(
  amountKobo: bigint,
  rate: PrismaNS.Decimal
): PrismaNS.Decimal {
  const naira = new PrismaNS.Decimal(amountKobo.toString()).div(100);
  return naira.div(rate);
}

/**
 * Lock the rate on an existing crypto Deposit row. Idempotent: if the row
 * already has a lockedRate, returns the existing lock unchanged.
 * Throws NoRateAvailableError / StaleRateError if a new lock can't be captured.
 */
export async function lockRateForDeposit(
  tx: Prisma.TransactionClient,
  depositId: string
) {
  const deposit = await tx.deposit.findUniqueOrThrow({ where: { id: depositId } });
  if (deposit.method !== "crypto") {
    throw new Error(`Deposit ${depositId} is not a crypto deposit`);
  }
  if (!deposit.cryptoAsset) {
    throw new Error(`Deposit ${depositId} has no cryptoAsset`);
  }
  if (deposit.lockedRate !== null) {
    return deposit; // already locked — immutable
  }

  const { rate, source } = await getLatestRate(
    deposit.cryptoAsset as CryptoAsset
  );
  const cryptoAmount = computeCryptoAmount(deposit.amountKobo, rate);

  return tx.deposit.update({
    where: { id: depositId },
    data: { lockedRate: rate, rateSource: source, cryptoAmount },
  });
}

/**
 * Lock the rate on an existing crypto Withdrawal row. Requires the withdrawal's
 * destinationSnapshot to carry an `asset` field (set by requestWithdrawal when
 * input.destinationAsset is provided). Idempotent, same as deposits.
 */
export async function lockRateForWithdrawal(
  tx: Prisma.TransactionClient,
  withdrawalId: string
) {
  const withdrawal = await tx.withdrawal.findUniqueOrThrow({
    where: { id: withdrawalId },
  });
  if (withdrawal.method !== "crypto") {
    throw new Error(`Withdrawal ${withdrawalId} is not a crypto withdrawal`);
  }
  if (withdrawal.lockedRate !== null) {
    return withdrawal; // already locked
  }

  const snapshot = withdrawal.destinationSnapshot as
    | { asset?: CryptoAsset }
    | null;
  const asset = snapshot?.asset;
  if (!asset) {
    throw new Error(
      `Withdrawal ${withdrawalId} has no destination asset; cannot lock rate`
    );
  }

  const { rate, source } = await getLatestRate(asset);
  return tx.withdrawal.update({
    where: { id: withdrawalId },
    data: { lockedRate: rate, rateSource: source },
  });
}
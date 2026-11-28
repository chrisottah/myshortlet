// lib/config/investment-engine.ts

import { InvestmentStatus } from "@/lib/types";
import { INVESTMENT_CONFIG } from "./investment";
import type { EarlyExitConfig } from "./early-exit";

const DAY_MS = 1000 * 60 * 60 * 24;

interface EarningsInput {
  amount: number;
  termMonths: number;
  /** @deprecated Ignored. Returns now come from the schedule in investment.ts. */
  annualReturnRate?: number;
}

/** Total return (decimal) for a term, from the config schedule. */
export function getTotalReturnRate(termMonths: number): number {
  const rate = INVESTMENT_CONFIG.returnScheduleByTerm[termMonths];
  if (rate === undefined) {
    throw new Error(`No return rate configured for a ${termMonths}-month term`);
  }
  return rate;
}

/** Annualised equivalent of a term's total return (kept for older code). */
export function getAnnualEquivalentRate(termMonths: number): number {
  return Number(((getTotalReturnRate(termMonths) * 12) / termMonths).toFixed(4));
}

export function getHeadlineReturn() {
  const termMonths = INVESTMENT_CONFIG.headlineTermMonths;
  return { termMonths, totalReturnRate: getTotalReturnRate(termMonths) };
}

export function getTermRange() {
  const terms = INVESTMENT_CONFIG.availableTerms;
  return { min: terms[0], max: terms[terms.length - 1] };
}

export function calculateEarnings({ amount, termMonths }: EarningsInput): number {
  return Math.round(amount * getTotalReturnRate(termMonths));
}

export function calculateMaturityValue(input: EarningsInput): number {
  return input.amount + calculateEarnings(input);
}

export function calculateMaturityDate(investedAt: Date, termMonths: number): Date {
  const date = new Date(investedAt);
  date.setMonth(date.getMonth() + termMonths);
  return date;
}

/**
 * Return accrued so far, in whole naira. Grows evenly day by day, is exactly
 * `earnings` on the maturity day, and is shown as locked until then.
 */
export function calculateAccruedEarnings(params: {
  earnings: number;
  investedAt: Date;
  maturityDate: Date;
  now?: Date;
}): number {
  const { earnings, investedAt, maturityDate, now = new Date() } = params;
  const totalMs = maturityDate.getTime() - investedAt.getTime();
  if (totalMs <= 0) return earnings;
  const totalDays = Math.max(1, Math.round(totalMs / DAY_MS));
  const elapsedDays = Math.min(
    totalDays,
    Math.max(0, Math.floor((now.getTime() - investedAt.getTime()) / DAY_MS))
  );
  return Math.floor((earnings * elapsedDays) / totalDays);
}

// ============================================================================
// BigInt kobo versions — used by the backend. The naira versions above are
// kept for the frontend (calculator, cards) and tests.
// ============================================================================

/**
 * Return accrued so far, in kobo, as BigInt.
 * Same rule as calculateAccruedEarnings, but integer arithmetic end-to-end.
 * Clamped to [0, earningsKobo]. On the maturity day, equals earningsKobo exactly.
 */
export function calculateAccruedEarningsKobo(params: {
  earningsKobo: bigint;
  investedAt: Date;
  maturityDate: Date;
  now?: Date;
}): bigint {
  const { earningsKobo, investedAt, maturityDate, now = new Date() } = params;
  const totalMs = maturityDate.getTime() - investedAt.getTime();
  if (totalMs <= 0) return earningsKobo;
  const totalDays = BigInt(Math.max(1, Math.round(totalMs / DAY_MS)));
  const elapsedRaw = Math.floor((now.getTime() - investedAt.getTime()) / DAY_MS);
  const elapsedDays = BigInt(Math.min(Number(totalDays), Math.max(0, elapsedRaw)));
  if (elapsedDays >= totalDays) return earningsKobo;
  return (earningsKobo * elapsedDays) / totalDays;
}

/**
 * The full daily accrual schedule for a term: one entry per day, summing exactly
 * to earningsKobo. The last day carries the remainder so the sum is exact.
 * Used by tests and by the daily snapshot job (B3.2).
 */
export function buildAccrualScheduleKobo(params: {
  earningsKobo: bigint;
  investedAt: Date;
  maturityDate: Date;
}): bigint[] {
  const { earningsKobo, investedAt, maturityDate } = params;
  const totalMs = maturityDate.getTime() - investedAt.getTime();
  const totalDays = Math.max(1, Math.round(totalMs / DAY_MS));
  const days = BigInt(totalDays);
  const perDay = earningsKobo / days;
  const remainder = earningsKobo - perDay * days;

  const schedule: bigint[] = [];
  for (let i = 0; i < totalDays; i++) {
    // Last day gets perDay + remainder (the remainder is small, always >= 0).
    schedule.push(i === totalDays - 1 ? perDay + remainder : perDay);
  }
  return schedule;
}

/** Number of full days elapsed since investedAt, clamped to termDays. */
export function elapsedDaysFor(params: {
  investedAt: Date;
  maturityDate: Date;
  now?: Date;
}): { elapsed: number; total: number } {
  const { investedAt, maturityDate, now = new Date() } = params;
  const totalMs = maturityDate.getTime() - investedAt.getTime();
  const total = Math.max(1, Math.round(totalMs / DAY_MS));
  const raw = Math.floor((now.getTime() - investedAt.getTime()) / DAY_MS);
  return { elapsed: Math.max(0, Math.min(total, raw)), total };
}

/**
 * Derives the current status of an investment based on dates.
 * "pending" / "withdrawn" / "reinvested" / "cancelled" are set explicitly
 * by service actions, not derived. This only resolves the natural
 * active -> approaching_maturity -> matured progression.
 */
export function deriveInvestmentStatus(
  currentStatus: InvestmentStatus,
  maturityDate: Date,
  now: Date = new Date()
): InvestmentStatus {
  if (
    currentStatus === "withdrawn" ||
    currentStatus === "reinvested" ||
    currentStatus === "cancelled" ||
    currentStatus === "pending"
  ) {
    return currentStatus;
  }

  const msRemaining = maturityDate.getTime() - now.getTime();
  const daysRemaining = msRemaining / DAY_MS;

  if (daysRemaining <= 0) return "matured";
  if (daysRemaining <= INVESTMENT_CONFIG.approachingMaturityWindowDays) {
    return "approaching_maturity";
  }
  return "active";
}

export function buildInvestmentCalculation(
  amount: number,
  termMonths: number,
  _legacyBaseAnnualRate?: number // ignored; kept so existing callers compile
) {
  const totalReturnRate = getTotalReturnRate(termMonths);
  const earnings = calculateEarnings({ amount, termMonths });
  const maturityDate = calculateMaturityDate(new Date(), termMonths);
  const termDays = Math.max(1, Math.round((maturityDate.getTime() - Date.now()) / DAY_MS));

  return {
    amount,
    termMonths,
    totalReturnRate,
    annualReturnRate: getAnnualEquivalentRate(termMonths),
    earnings,
    maturityValue: amount + earnings,
    termDays,
    dailyAccrual: Math.floor(earnings / termDays),
  };
}

// ============================================================================
// Early exit quote
// ============================================================================
export interface EarlyExitQuote {
  /** Accrued return before forfeit and penalty. */
  accruedKobo: bigint;
  /** Portion of accrued return the investor forfeits (config forfeitFraction). */
  forfeitedKobo: bigint;
  /** Additional penalty (principal or accrued, per config). */
  penaltyKobo: bigint;
  /** What the investor actually receives. */
  payoutKobo: bigint;
  /** For UI: the principal portion (always full, unless override). */
  principalKobo: bigint;
}

export function calculateEarlyExitQuote(params: {
  principalKobo: bigint;
  earningsKobo: bigint;
  investedAt: Date;
  maturityDate: Date;
  config: EarlyExitConfig;
  now?: Date;
}): EarlyExitQuote {
  const { principalKobo, earningsKobo, investedAt, maturityDate, config, now = new Date() } = params;

  if (!config.available || config.penaltyType === null || config.penaltyPct === null || config.forfeitFraction === null) {
    throw new Error("Early exit is not configured");
  }

  const accruedKobo = calculateAccruedEarningsKobo({
    earningsKobo,
    investedAt,
    maturityDate,
    now,
  });

  const forfeitedKobo =
    (accruedKobo * BigInt(Math.round(config.forfeitFraction * 10_000))) / 10_000n;

  const accruedAfterForfeit = accruedKobo - forfeitedKobo;

  const penaltyBase =
    config.penaltyType === "percentage_of_principal" ? principalKobo : accruedAfterForfeit;
  const penaltyKobo =
    (penaltyBase * BigInt(Math.round(config.penaltyPct * 10_000))) / 10_000n;

  const payoutKobo = principalKobo + accruedAfterForfeit - penaltyKobo;

  return {
    principalKobo,
    accruedKobo,
    forfeitedKobo,
    penaltyKobo,
    payoutKobo: payoutKobo < 0n ? 0n : payoutKobo,
  };
}
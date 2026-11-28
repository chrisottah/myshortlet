import { describe, it, expect } from "vitest";
import {
  buildAccrualScheduleKobo,
  calculateAccruedEarningsKobo,
  elapsedDaysFor,
} from "./investment-engine";

describe("BigInt accrual", () => {
  const investedAt = new Date("2026-01-01T00:00:00Z");
  const maturityDate = new Date("2026-01-31T00:00:00Z"); // 30 days
  const earningsKobo = 300_000_000n; // ₦3,000,000

  it("daily schedule sums exactly to earnings", () => {
    const schedule = buildAccrualScheduleKobo({ earningsKobo, investedAt, maturityDate });
    const sum = schedule.reduce((s, d) => s + d, 0n);
    expect(sum).toBe(earningsKobo);
  });

  it("accrued on day 0 is 0", () => {
    const accrued = calculateAccruedEarningsKobo({
      earningsKobo,
      investedAt,
      maturityDate,
      now: investedAt,
    });
    expect(accrued).toBe(0n);
  });

  it("accrued halfway is half (floored)", () => {
    const halfway = new Date(investedAt.getTime() + 15 * 86_400_000);
    const accrued = calculateAccruedEarningsKobo({
      earningsKobo,
      investedAt,
      maturityDate,
      now: halfway,
    });
    expect(accrued).toBe(150_000_000n);
  });

  it("accrued on maturity day is exactly earnings", () => {
    const accrued = calculateAccruedEarningsKobo({
      earningsKobo,
      investedAt,
      maturityDate,
      now: maturityDate,
    });
    expect(accrued).toBe(earningsKobo);
  });

  it("accrued after maturity stays at earnings (clamped)", () => {
    const after = new Date(maturityDate.getTime() + 100 * 86_400_000);
    const accrued = calculateAccruedEarningsKobo({
      earningsKobo,
      investedAt,
      maturityDate,
      now: after,
    });
    expect(accrued).toBe(earningsKobo);
  });

  it("elapsedDaysFor returns the right day counter", () => {
    const { elapsed, total } = elapsedDaysFor({
      investedAt,
      maturityDate,
      now: new Date(investedAt.getTime() + 7 * 86_400_000),
    });
    expect(elapsed).toBe(7);
    expect(total).toBe(30);
  });
});
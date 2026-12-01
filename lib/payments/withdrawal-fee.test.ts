import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { prisma } from "@/lib/db";
import {
  getWithdrawalFeeConfig,
  calculateWithdrawalFee,
  invalidateWithdrawalFeeCache,
  DEFAULT_FEE_CONFIG,
} from "@/lib/payments/withdrawal-fee";

const CONFIG_KEY = "withdrawal.fee";

async function setFeeConfig(value: unknown) {
  await prisma.systemConfig.upsert({
    where: { key: CONFIG_KEY },
    create: { key: CONFIG_KEY, value: value as never },
    update: { value: value as never },
  });
  invalidateWithdrawalFeeCache();
}

describe("withdrawal-fee", () => {
  beforeEach(async () => {
    await prisma.systemConfig.deleteMany({ where: { key: CONFIG_KEY } });
    invalidateWithdrawalFeeCache();
  });

  afterEach(async () => {
    await prisma.systemConfig.deleteMany({ where: { key: CONFIG_KEY } });
    invalidateWithdrawalFeeCache();
  });

  it("returns zero fee when config is absent", async () => {
    const config = await getWithdrawalFeeConfig();
    expect(config.enabled).toBe(false);
    expect(calculateWithdrawalFee(100_000n, config)).toBe(0n);
  });

  it("flat fee applies, clamped to amount", () => {
    expect(
      calculateWithdrawalFee(100_000n, {
        ...DEFAULT_FEE_CONFIG,
        enabled: true,
        mode: "flat",
        flatKobo: 5_000n,
      })
    ).toBe(5_000n);

    // flat > amount → clamped to amount
    expect(
      calculateWithdrawalFee(1_000n, {
        ...DEFAULT_FEE_CONFIG,
        enabled: true,
        mode: "flat",
        flatKobo: 5_000n,
      })
    ).toBe(1_000n);
  });

  it("percentage fee applies with min/max clamps", () => {
    // 1.5% of 1,000,000 = 15,000
    expect(
      calculateWithdrawalFee(1_000_000n, {
        ...DEFAULT_FEE_CONFIG,
        enabled: true,
        mode: "percentage",
        percentageBps: 150,
      })
    ).toBe(15_000n);

    // 1.5% of 1,000 = 15, but min is 500
    expect(
      calculateWithdrawalFee(1_000n, {
        ...DEFAULT_FEE_CONFIG,
        enabled: true,
        mode: "percentage",
        percentageBps: 150,
        minKobo: 500n,
      })
    ).toBe(500n);

    // 1.5% of 10,000,000 = 150,000, but max is 20,000
    expect(
      calculateWithdrawalFee(10_000_000n, {
        ...DEFAULT_FEE_CONFIG,
        enabled: true,
        mode: "percentage",
        percentageBps: 150,
        maxKobo: 20_000n,
      })
    ).toBe(20_000n);
  });

  it("reads config from SystemConfig", async () => {
    await setFeeConfig({
      enabled: true,
      mode: "percentage",
      percentageBps: 100,
      minKobo: "5000",
    });
    const config = await getWithdrawalFeeConfig();
    expect(config.enabled).toBe(true);
    expect(config.mode).toBe("percentage");
    expect(config.percentageBps).toBe(100);
    expect(config.minKobo).toBe(5_000n);
    expect(calculateWithdrawalFee(100_000n, config)).toBe(5_000n);
  });
});
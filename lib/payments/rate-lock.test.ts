import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { Prisma as PrismaNS } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  getLatestRate,
  pairForAsset,
  NoRateAvailableError,
  StaleRateError,
  invalidateRateConfigCache,
  computeCryptoAmount,
} from "@/lib/payments/rate-lock";
import { ensureTestUser, cleanupTestUser } from "@/lib/test-helpers";

const USER = "test_ratelock_user";
const CONFIG_KEY = "payments.fxRate";

async function seedRate(
  pair: string,
  rate: string,
  ageSeconds: number,
  source = "test-source"
) {
  await prisma.fxRate.create({
    data: {
      pair,
      rate: new PrismaNS.Decimal(rate),
      source,
      quotedAt: new Date(Date.now() - ageSeconds * 1000),
    },
  });
}

describe("rate-lock", () => {
  beforeEach(async () => {
    await ensureTestUser(USER);
    await prisma.fxRate.deleteMany({ where: { pair: { startsWith: "USDT/" } } });
    await prisma.fxRate.deleteMany({ where: { pair: { startsWith: "BTC/" } } });
    await prisma.systemConfig.deleteMany({ where: { key: CONFIG_KEY } });
    invalidateRateConfigCache();
  });

  afterEach(async () => {
    await cleanupTestUser(USER);
    await prisma.fxRate.deleteMany({ where: { pair: { startsWith: "USDT/" } } });
    await prisma.fxRate.deleteMany({ where: { pair: { startsWith: "BTC/" } } });
    await prisma.systemConfig.deleteMany({ where: { key: CONFIG_KEY } });
    invalidateRateConfigCache();
  });

  it("throws NoRateAvailableError when no FxRate exists", async () => {
    await expect(getLatestRate("USDT")).rejects.toBeInstanceOf(
      NoRateAvailableError
    );
  });

  it("returns the latest fresh rate", async () => {
    await seedRate(pairForAsset("USDT"), "1600", 30);
    await seedRate(pairForAsset("USDT"), "1650", 5); // newer
    const latest = await getLatestRate("USDT");
    expect(latest.rate.toString()).toBe("1650");
    expect(latest.source).toBe("test-source");
  });

  it("throws StaleRateError when the latest rate exceeds max age", async () => {
    await seedRate(pairForAsset("BTC"), "100000000", 600); // 10 min old
    await expect(getLatestRate("BTC")).rejects.toBeInstanceOf(StaleRateError);
  });

  it("respects payments.fxRate.maxAgeSeconds from SystemConfig", async () => {
    await prisma.systemConfig.upsert({
      where: { key: CONFIG_KEY },
      create: {
        key: CONFIG_KEY,
        value: { maxAgeSeconds: 7200 } as never,
      },
      update: { value: { maxAgeSeconds: 7200 } as never },
    });
    invalidateRateConfigCache();

    // 600s old — stale under default 300s, fresh under 7200s
    await seedRate(pairForAsset("BTC"), "100000000", 600);
    const latest = await getLatestRate("BTC");
    expect(latest.rate.toString()).toBe("100000000");
  });

  it("computeCryptoAmount: 100,000 NGN at 1600 NGN/USDT = 62.5 USDT", () => {
    const amountKobo = 10_000_000n; // 100,000 NGN
    const rate = new PrismaNS.Decimal("1600");
    expect(computeCryptoAmount(amountKobo, rate).toString()).toBe("62.5");
  });
});
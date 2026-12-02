import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { prisma } from "@/lib/db";
import { getPaymentInstructions } from "@/lib/payments/payment-instructions";

const BANK_KEY = "payments.bankAccount";
const CRYPTO_KEY = "payments.cryptoWallets";

async function setConfig(key: string, value: unknown) {
  await prisma.systemConfig.upsert({
    where: { key },
    create: { key, value: value as never },
    update: { value: value as never },
  });
}

describe("getPaymentInstructions", () => {
  beforeEach(async () => {
    await prisma.systemConfig.deleteMany({
      where: { key: { in: [BANK_KEY, CRYPTO_KEY] } },
    });
  });

  afterEach(async () => {
    await prisma.systemConfig.deleteMany({
      where: { key: { in: [BANK_KEY, CRYPTO_KEY] } },
    });
  });

  it("returns null bank + empty crypto when config absent", async () => {
    const r = await getPaymentInstructions();
    expect(r.bank).toBeNull();
    expect(r.crypto).toEqual([]);
  });

  it("returns bank info when config is well-formed", async () => {
    await setConfig(BANK_KEY, {
      bankName: "Zenith",
      accountNumber: "1012345678",
      accountName: "MyShortlet Ltd",
    });
    const r = await getPaymentInstructions();
    expect(r.bank).toEqual({
      bankName: "Zenith",
      accountNumber: "1012345678",
      accountName: "MyShortlet Ltd",
    });
  });

  it("rejects malformed bank config", async () => {
    await setConfig(BANK_KEY, { bankName: "Zenith" });
    const r = await getPaymentInstructions();
    expect(r.bank).toBeNull();
  });

  it("filters out invalid crypto wallets", async () => {
    await setConfig(CRYPTO_KEY, [
      { asset: "USDT", network: "TRC20", address: "Txyz" },
      { asset: "DOGE", network: "DOGE", address: "Dxyz" },
      { asset: "USDC" },
    ]);
    const r = await getPaymentInstructions();
    expect(r.crypto).toEqual([
      { asset: "USDT", network: "TRC20", address: "Txyz" },
    ]);
  });
});
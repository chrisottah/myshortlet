import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { Prisma as PrismaNS } from "@prisma/client";
import { prisma } from "@/lib/db";
import { withdrawalService } from "@/lib/services/withdrawal-service";
import { postLedgerTransactionStandalone } from "@/lib/ledger/post";
import { ACCOUNT } from "@/lib/ledger/accounts";
import { ensureTestUser, cleanupTestUser } from "@/lib/test-helpers";
import { invalidateWithdrawalFeeCache } from "@/lib/payments/withdrawal-fee";
import {
  invalidateRateConfigCache,
  pairForAsset,
} from "@/lib/payments/rate-lock";

const USER = "test_withdrawal_b4";

async function fundWallet(amountKobo: bigint) {
  await postLedgerTransactionStandalone({
    reference: `test.fund:${USER}:${Date.now()}`,
    kind: "test.fund",
    entries: [
      { code: ACCOUNT.DEPOSITS_DESIGNATED, amountKobo: -amountKobo },
      { code: ACCOUNT.WALLET_AVAILABLE, userId: USER, amountKobo },
    ],
  });
}

async function getWallet() {
  return prisma.wallet.findUniqueOrThrow({ where: { userId: USER } });
}

async function setFeeConfig(value: unknown) {
  await prisma.systemConfig.upsert({
    where: { key: "withdrawal.fee" },
    create: { key: "withdrawal.fee", value: value as never },
    update: { value: value as never },
  });
  invalidateWithdrawalFeeCache();
}

describe("withdrawalService — B4.1", () => {
  beforeEach(async () => {
    await cleanupTestUser(USER);
    await ensureTestUser(USER);
    await prisma.wallet.create({ data: { userId: USER } });
    await prisma.systemConfig.deleteMany({ where: { key: "withdrawal.fee" } });
    await prisma.systemConfig.deleteMany({ where: { key: "payments.fxRate" } });
    await prisma.fxRate.deleteMany({ where: { pair: { startsWith: "USDT/" } } });
    invalidateWithdrawalFeeCache();
    invalidateRateConfigCache();
  });

  afterEach(async () => {
    await cleanupTestUser(USER);
    await prisma.systemConfig.deleteMany({ where: { key: "withdrawal.fee" } });
    await prisma.systemConfig.deleteMany({ where: { key: "payments.fxRate" } });
    await prisma.fxRate.deleteMany({ where: { pair: { startsWith: "USDT/" } } });
    invalidateWithdrawalFeeCache();
    invalidateRateConfigCache();
  });

  it("requestWithdrawal is idempotent on idempotencyKey", async () => {
    await fundWallet(1_000_000n); // 10,000 NGN
    const before = await getWallet();

    const key = "client-nonce-abc";
    const w1 = await withdrawalService.requestWithdrawal({
      userId: USER,
      amount: 5_000,
      method: "bank_transfer",
      destinationBank: "GTB",
      idempotencyKey: key,
    });
    const w2 = await withdrawalService.requestWithdrawal({
      userId: USER,
      amount: 5_000,
      method: "bank_transfer",
      destinationBank: "GTB",
      idempotencyKey: key,
    });

    expect(w2.id).toBe(w1.id);
    const count = await prisma.withdrawal.count({
      where: { userId: USER, status: "requested" },
    });
    expect(count).toBe(1);

    const after = await getWallet();
    expect(after.availableBalance).toBe(before.availableBalance - 500_000n);
    expect(after.heldBalance).toBe(before.heldBalance + 500_000n);
  });

  it("requestWithdrawal rejects insufficient balance with no row created", async () => {
    await fundWallet(100_000n); // 1,000 NGN

    await expect(
      withdrawalService.requestWithdrawal({
        userId: USER,
        amount: 5_000,
        method: "bank_transfer",
        destinationBank: "GTB",
        idempotencyKey: "n1",
      })
    ).rejects.toThrow(/Insufficient/);

    const count = await prisma.withdrawal.count({ where: { userId: USER } });
    expect(count).toBe(0);
  });

  it("completeWithdrawal is idempotent and pays out exactly once", async () => {
    await fundWallet(1_000_000n);
    const w = await withdrawalService.requestWithdrawal({
      userId: USER,
      amount: 5_000,
      method: "bank_transfer",
      destinationBank: "GTB",
      idempotencyKey: "n2",
    });

    await withdrawalService.completeWithdrawal(w.id, "admin_x");
    const after1 = await getWallet();

    await withdrawalService.completeWithdrawal(w.id, "admin_x");
    const after2 = await getWallet();

    // No second debit
    expect(after2.heldBalance).toBe(after1.heldBalance);
    expect(after2.availableBalance).toBe(after1.availableBalance);

    const row = await prisma.withdrawal.findUniqueOrThrow({ where: { id: w.id } });
    expect(row.status).toBe("completed");
    expect(row.feeKobo).toBe(0n);
  });

  it("completeWithdrawal deducts flat fee and credits FEES account", async () => {
    await fundWallet(1_000_000n);
    await setFeeConfig({ enabled: true, mode: "flat", flatKobo: "5000" });

    const w = await withdrawalService.requestWithdrawal({
      userId: USER,
      amount: 5_000,
      method: "bank_transfer",
      destinationBank: "GTB",
      idempotencyKey: "n3",
    });

    await withdrawalService.completeWithdrawal(w.id, "admin_x");

    const row = await prisma.withdrawal.findUniqueOrThrow({ where: { id: w.id } });
    expect(row.status).toBe("completed");
    expect(row.feeKobo).toBe(5_000n); // 50 NGN flat fee (kobo)

    // Ledger balance check: fee account got exactly one credit of 5000.
    const feeAccount = await prisma.ledgerAccount.findFirst({
      where: { code: ACCOUNT.FEES, userId: null },
    });
    expect(feeAccount).not.toBeNull();
    const feeEntries = await prisma.ledgerEntry.findMany({
      where: { accountId: feeAccount!.id },
    });
    const feeSum = feeEntries.reduce((s, e) => s + e.amountKobo, 0n);
    expect(feeSum).toBe(5_000n);
  });

  it("rejectWithdrawal releases the hold exactly once", async () => {
    await fundWallet(1_000_000n);
    const before = await getWallet();

    const w = await withdrawalService.requestWithdrawal({
      userId: USER,
      amount: 5_000,
      method: "bank_transfer",
      destinationBank: "GTB",
      idempotencyKey: "n4",
    });

    await withdrawalService.rejectWithdrawal(w.id, "admin_x", "bad account");
    const after1 = await getWallet();

    await withdrawalService.rejectWithdrawal(w.id, "admin_x", "bad account");
    const after2 = await getWallet();

    expect(after2.availableBalance).toBe(after1.availableBalance);
    expect(after2.heldBalance).toBe(after1.heldBalance);

    expect(after1.availableBalance).toBe(before.availableBalance);
    expect(after1.heldBalance).toBe(before.heldBalance);

    const row = await prisma.withdrawal.findUniqueOrThrow({ where: { id: w.id } });
    expect(row.status).toBe("rejected");
  });

  it("crypto withdrawal with destinationAsset locks rate at creation", async () => {
    await fundWallet(1_000_000n);
    await prisma.fxRate.create({
      data: {
        pair: pairForAsset("USDT"),
        rate: new PrismaNS.Decimal("1600"),
        source: "test",
        quotedAt: new Date(),
      },
    });

    const w = await withdrawalService.requestWithdrawal({
      userId: USER,
      amount: 5_000,
      method: "crypto",
      destinationWalletAddress: "0xabc",
      destinationAsset: "USDT",
      idempotencyKey: "n5",
    });

    const row = await prisma.withdrawal.findUniqueOrThrow({ where: { id: w.id } });
    expect(row.lockedRate?.toString()).toBe("1600");
    expect(row.rateSource).toBe("test");
  });

  it("crypto withdrawal without a fresh rate throws and rolls back the hold", async () => {
    await fundWallet(1_000_000n);
    const before = await getWallet();

    await expect(
      withdrawalService.requestWithdrawal({
        userId: USER,
        amount: 5_000,
        method: "crypto",
        destinationWalletAddress: "0xabc",
        destinationAsset: "USDT",
        idempotencyKey: "n6",
      })
    ).rejects.toThrow(/No FX rate/);

    const after = await getWallet();
    expect(after.availableBalance).toBe(before.availableBalance);
    expect(after.heldBalance).toBe(before.heldBalance);

    const count = await prisma.withdrawal.count({ where: { userId: USER } });
    expect(count).toBe(0);
  });
});
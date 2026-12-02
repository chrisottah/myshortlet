import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { prisma } from "@/lib/db";
import { paymentService } from "@/lib/services/payment-service";
import { withdrawalService } from "@/lib/services/withdrawal-service";
import { postLedgerTransactionStandalone } from "@/lib/ledger/post";
import { ACCOUNT } from "@/lib/ledger/accounts";
import { ensureTestUser, cleanupTestUser } from "@/lib/test-helpers";
import { invalidateWithdrawalFeeCache } from "@/lib/payments/withdrawal-fee";

const USER = "test_payment_b4";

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

describe("paymentService — B4.2", () => {
  beforeEach(async () => {
    await cleanupTestUser(USER);
    await ensureTestUser(USER);
    await prisma.wallet.create({ data: { userId: USER } });
    await prisma.systemConfig.deleteMany({
      where: { key: "payments.depositExpiry" },
    });
    await prisma.systemConfig.deleteMany({
      where: { key: "withdrawal.fee" },
    });
    invalidateWithdrawalFeeCache();
  });

  afterEach(async () => {
    await cleanupTestUser(USER);
    await prisma.systemConfig.deleteMany({
      where: { key: "payments.depositExpiry" },
    });
    await prisma.systemConfig.deleteMany({
      where: { key: "withdrawal.fee" },
    });
    invalidateWithdrawalFeeCache();
  });

  it("initiateBankDeposit sets expiresAt (default 24h)", async () => {
    const before = Date.now();
    const d = await paymentService.initiateBankDeposit({
      userId: USER,
      amountKobo: 500_000n,
      bankReference: "REF-EXPIRE-1",
    });
    expect(d.expiresAt).not.toBeNull();
    const deltaMs = d.expiresAt!.getTime() - before;
    // ~24h, with slack for execution time
    expect(deltaMs).toBeGreaterThan(23 * 3600_000);
    expect(deltaMs).toBeLessThan(25 * 3600_000);
  });

  it("confirmDeposit credits wallet and stores providerRef", async () => {
    const d = await paymentService.initiateBankDeposit({
      userId: USER,
      amountKobo: 500_000n,
      bankReference: "REF-CONFIRM-1",
    });
    const wBefore = await getWallet();

    const result = await paymentService.confirmDeposit(d.id, "admin_x");
    expect(result.alreadyConfirmed).toBe(false);

    const wAfter = await getWallet();
    expect(wAfter.availableBalance).toBe(
      wBefore.availableBalance + 500_000n
    );

    const reread = await prisma.deposit.findUniqueOrThrow({
      where: { id: d.id },
    });
    expect(reread.status).toBe("confirmed");
    expect(reread.providerRef).toBe(`manual-bank:deposit:${d.id}`);
  });

  it("confirmDeposit rejects an expired deposit", async () => {
    const d = await paymentService.initiateBankDeposit({
      userId: USER,
      amountKobo: 500_000n,
      bankReference: "REF-EXPIRED-1",
    });
    // Force expire by rewriting expiresAt into the past.
    await prisma.deposit.update({
      where: { id: d.id },
      data: { expiresAt: new Date(Date.now() - 3600_000) },
    });
    const wBefore = await getWallet();

    await expect(
      paymentService.confirmDeposit(d.id, "admin_x")
    ).rejects.toThrow(/expired/i);

    const wAfter = await getWallet();
    expect(wAfter.availableBalance).toBe(wBefore.availableBalance);

    const reread = await prisma.deposit.findUniqueOrThrow({
      where: { id: d.id },
    });
    expect(reread.status).toBe("pending");
  });

  it("confirmDeposit is idempotent (no double credit)", async () => {
    const d = await paymentService.initiateBankDeposit({
      userId: USER,
      amountKobo: 500_000n,
      bankReference: "REF-IDEM-1",
    });
    await paymentService.confirmDeposit(d.id, "admin_x");
    const after1 = await getWallet();

    await paymentService.confirmDeposit(d.id, "admin_x");
    const after2 = await getWallet();

    expect(after2.availableBalance).toBe(after1.availableBalance);
  });

  it("completeWithdrawal stores providerRef", async () => {
    await fundWallet(1_000_000n);
    const w = await withdrawalService.requestWithdrawal({
      userId: USER,
      amount: 5_000,
      method: "bank_transfer",
      destinationBank: "GTB",
      idempotencyKey: "b4-2-nonce-1",
    });
    await withdrawalService.completeWithdrawal(w.id, "admin_x");

    const reread = await prisma.withdrawal.findUniqueOrThrow({
      where: { id: w.id },
    });
    expect(reread.status).toBe("completed");
    expect(reread.providerRef).toBe(`manual-bank:withdrawal:${w.id}`);
  });
});
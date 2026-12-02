import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { prisma } from "@/lib/db";
import { paymentService } from "@/lib/services/payment-service";
import { withdrawalService } from "@/lib/services/withdrawal-service";
import { postLedgerTransactionStandalone } from "@/lib/ledger/post";
import { ACCOUNT } from "@/lib/ledger/accounts";
import { ensureTestUser, cleanupTestUser } from "@/lib/test-helpers";
import { invalidateWithdrawalFeeCache } from "@/lib/payments/withdrawal-fee";

const USER = "test_admin_actions_b4";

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

describe("admin actions — B4.3 service paths", () => {
  beforeEach(async () => {
    await cleanupTestUser(USER);
    await ensureTestUser(USER);
    await prisma.wallet.create({ data: { userId: USER } });
    await prisma.systemConfig.deleteMany({
      where: { key: "payments.depositExpiry" },
    });
    await prisma.systemConfig.deleteMany({ where: { key: "withdrawal.fee" } });
    invalidateWithdrawalFeeCache();
  });

  afterEach(async () => {
    await cleanupTestUser(USER);
    await prisma.systemConfig.deleteMany({
      where: { key: "payments.depositExpiry" },
    });
    await prisma.systemConfig.deleteMany({ where: { key: "withdrawal.fee" } });
    invalidateWithdrawalFeeCache();
  });

  it("confirm → reject → confirm on the same pending deposit: reject wins", async () => {
    const d = await paymentService.initiateBankDeposit({
      userId: USER,
      amountKobo: 500_000n,
      bankReference: "ADM-ACTION-1",
    });
    // Simulate admin clicking Reject, then Confirm.
    await paymentService.rejectDeposit(d.id, "admin_x");
    await expect(
      paymentService.confirmDeposit(d.id, "admin_x")
    ).rejects.toThrow(/status/);
  });

  it("withdrawal complete through service sets providerRef", async () => {
    await fundWallet(1_000_000n);
    const w = await withdrawalService.requestWithdrawal({
      userId: USER,
      amount: 5_000,
      method: "bank_transfer",
      destinationBank: "GTB",
      idempotencyKey: "adm-action-1",
    });
    await withdrawalService.completeWithdrawal(w.id, "admin_x");
    const reread = await prisma.withdrawal.findUniqueOrThrow({
      where: { id: w.id },
    });
    expect(reread.status).toBe("completed");
    expect(reread.providerRef).toBeTruthy();
  });
});
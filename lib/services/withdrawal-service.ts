// lib/services/withdrawal-service.ts
// Prisma-backed. Withdrawal lifecycle:
//   request  → hold funds (debit available, hold in wallet.held) — atomic,
//              idempotent on a client nonce (or content+minute fallback)
//   complete → pay out (debit wallet.held, credit payouts − fee, credit fees)
//   reject   → release hold (credit wallet.available back)
//
// B4.1 changes:
//   - requestWithdrawal: create + hold in one transaction (was two — orphan bug)
//   - requestWithdrawal: content-or-nonce idempotency key (was Date.now())
//   - complete / reject: wrapped in withIdempotency (was race-prone)
//   - complete: fee deducted from payout, posted to ACCOUNT.FEES
//   - crypto request/complete: lock rate via lib/payments/rate-lock
//   - complete / reject: writeAuditInTx, matching deposit confirm/reject

import { prisma } from "@/lib/db";
import { postLedgerTransaction, type LedgerEntryInput } from "@/lib/ledger/post";
import { ACCOUNT } from "@/lib/ledger/accounts";
import { writeAuditInTx } from "@/lib/audit/log";
import { withIdempotency } from "@/lib/idempotency";
import { nairaToKobo } from "@/lib/money";
import {
  getWithdrawalFeeConfig,
  calculateWithdrawalFee,
} from "@/lib/payments/withdrawal-fee";
import {
  lockRateForWithdrawal,
  type CryptoAsset,
} from "@/lib/payments/rate-lock";

type PaymentMethod = "bank_transfer" | "crypto";

interface WithdrawalInput {
  userId: string;
  amount: number;
  method: PaymentMethod;
  destinationBank?: string;
  destinationWalletAddress?: string;
  /** Required for crypto. B4.3 will make the form pass this. */
  destinationAsset?: CryptoAsset;
  /**
   * Client-generated nonce for idempotency. B4.3 will add a hidden field.
   * When absent, falls back to content + minute-bucket (dedupes double-clicks
   * within one minute but treats a genuine retry two minutes later as new).
   */
  idempotencyKey?: string;
}

function deriveRequestKey(input: WithdrawalInput, amountKobo: bigint): string {
  const minuteBucket = Math.floor(Date.now() / 60_000);
  const dest = input.destinationBank ?? input.destinationWalletAddress ?? "";
  return `${input.userId}:${amountKobo.toString()}:${input.method}:${dest}:${minuteBucket}`;
}

export const withdrawalService = {
  async getAll() {
    return prisma.withdrawal.findMany({ orderBy: { createdAt: "desc" } });
  },

  async getByUserId(userId: string) {
    return prisma.withdrawal.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
    });
  },

  async getPending() {
    return prisma.withdrawal.findMany({
      where: { status: { in: ["requested", "approved", "processing"] } },
      orderBy: { createdAt: "desc" },
    });
  },

  /**
   * Request a withdrawal. Atomic — the withdrawal row and the hold either both
   * exist or neither do. Idempotent on input.idempotencyKey (or the derived
   * fallback). Calling twice with the same key returns the same withdrawal
   * without a second hold.
   */
  async requestWithdrawal(input: WithdrawalInput) {
    const amountKobo = nairaToKobo(input.amount);
    if (amountKobo <= 0n) throw new Error("Withdrawal amount must be > 0");
    const key = input.idempotencyKey ?? deriveRequestKey(input, amountKobo);

    const result = await withIdempotency(
      { scope: "withdrawal.request", key, userId: input.userId },
      async (tx) => {
        const wallet = await tx.wallet.findUnique({
          where: { userId: input.userId },
        });
        if (!wallet || wallet.availableBalance < amountKobo) {
          throw new Error("Insufficient available balance");
        }

        const destinationSnapshot: Record<string, unknown> =
          input.method === "crypto"
            ? {
                walletAddress: input.destinationWalletAddress,
                asset: input.destinationAsset,
              }
            : { bankName: input.destinationBank };

        const withdrawal = await tx.withdrawal.create({
          data: {
            userId: input.userId,
            method: input.method,
            amountKobo,
            status: "requested",
            idempotencyKey: `withdrawal.request:${key}`,
            destinationSnapshot: destinationSnapshot as never,
          },
        });

        await postLedgerTransaction(tx, {
          reference: `withdrawal.hold:${withdrawal.id}`,
          kind: "withdrawal.hold",
          description: `Withdrawal hold (${input.method})`,
          meta: { withdrawalId: withdrawal.id },
          entries: [
            {
              code: ACCOUNT.WALLET_AVAILABLE,
              userId: input.userId,
              amountKobo: -amountKobo,
            },
            {
              code: ACCOUNT.WALLET_HELD,
              userId: input.userId,
              amountKobo,
            },
          ],
        });

        // Crypto withdrawals lock the rate now, if the destination asset is
        // known. Missing asset = transition state until B4.3 forces the form
        // to supply it. No-rate / stale-rate = hard error for withdrawals
        // (we refuse to queue a crypto payout we can't price).
        if (input.method === "crypto" && input.destinationAsset) {
          await lockRateForWithdrawal(tx, withdrawal.id);
        }

        return { withdrawalId: withdrawal.id };
      }
    );

    return prisma.withdrawal.findUniqueOrThrow({
      where: { id: result.withdrawalId },
    });
  },

  /**
   * Complete a withdrawal: pay out minus fee. Idempotent on withdrawal id —
   * calling twice posts the payout once. Fee is read from config at completion
   * time and written to Withdrawal.feeKobo.
   */
  async completeWithdrawal(withdrawalId: string, actorId?: string) {
    return withIdempotency(
      { scope: "withdrawal.complete", key: withdrawalId },
      async (tx) => {
        const withdrawal = await tx.withdrawal.findUniqueOrThrow({
          where: { id: withdrawalId },
        });
        if (
          withdrawal.status !== "requested" &&
          withdrawal.status !== "processing"
        ) {
          throw new Error(
            `Cannot complete withdrawal in status ${withdrawal.status}`
          );
        }

        const feeConfig = await getWithdrawalFeeConfig();
        const feeKobo = calculateWithdrawalFee(withdrawal.amountKobo, feeConfig);
        const payoutKobo = withdrawal.amountKobo - feeKobo;

        const entries: LedgerEntryInput[] = [
          {
            code: ACCOUNT.WALLET_HELD,
            userId: withdrawal.userId,
            amountKobo: -withdrawal.amountKobo,
          },
          { code: ACCOUNT.PAYOUTS, amountKobo: payoutKobo },
        ];
        if (feeKobo > 0n) {
          entries.push({ code: ACCOUNT.FEES, amountKobo: feeKobo });
        }

        await postLedgerTransaction(tx, {
          reference: `withdrawal.complete:${withdrawal.id}`,
          kind: "withdrawal.complete",
          description: `Withdrawal paid out (${withdrawal.method})`,
          meta: { withdrawalId: withdrawal.id, createdById: actorId },
          entries,
        });

        await tx.withdrawal.update({
          where: { id: withdrawal.id },
          data: {
            status: "completed",
            feeKobo,
            approvingAdminId: actorId ?? null,
          },
        });

        await writeAuditInTx(tx, {
          actorId: actorId ?? null,
          actorRole: actorId ? "admin" : "system",
          action: "withdrawal.completed",
          targetType: "Withdrawal",
          targetId: withdrawal.id,
          before: { status: withdrawal.status },
          after: {
            status: "completed",
            feeKobo: feeKobo.toString(),
            payoutKobo: payoutKobo.toString(),
          },
        });

        return {
          withdrawalId,
          feeKobo: feeKobo.toString(),
          payoutKobo: payoutKobo.toString(),
        };
      }
    );
  },

  /**
   * Reject a withdrawal: release the hold back to available. Idempotent on id.
   */
  async rejectWithdrawal(
    withdrawalId: string,
    actorId?: string,
    reason?: string
  ) {
    return withIdempotency(
      { scope: "withdrawal.reject", key: withdrawalId },
      async (tx) => {
        const withdrawal = await tx.withdrawal.findUniqueOrThrow({
          where: { id: withdrawalId },
        });
        if (
          withdrawal.status !== "requested" &&
          withdrawal.status !== "processing"
        ) {
          throw new Error(
            `Cannot reject withdrawal in status ${withdrawal.status}`
          );
        }

        await postLedgerTransaction(tx, {
          reference: `withdrawal.refund:${withdrawal.id}`,
          kind: "withdrawal.refund",
          description: "Withdrawal rejected, funds released",
          meta: { withdrawalId: withdrawal.id, createdById: actorId },
          entries: [
            {
              code: ACCOUNT.WALLET_HELD,
              userId: withdrawal.userId,
              amountKobo: -withdrawal.amountKobo,
            },
            {
              code: ACCOUNT.WALLET_AVAILABLE,
              userId: withdrawal.userId,
              amountKobo: withdrawal.amountKobo,
            },
          ],
        });

        await tx.withdrawal.update({
          where: { id: withdrawal.id },
          data: {
            status: "rejected",
            approvingAdminId: actorId ?? null,
            failureReason: reason ?? null,
          },
        });

        await writeAuditInTx(tx, {
          actorId: actorId ?? null,
          actorRole: actorId ? "admin" : "system",
          action: "withdrawal.rejected",
          targetType: "Withdrawal",
          targetId: withdrawal.id,
          before: { status: withdrawal.status },
          after: { status: "rejected", reason: reason ?? null },
        });

        return { withdrawalId };
      }
    );
  },

  /** @deprecated Mock-only. Kept for lib/mock-data/seed.ts until B7. */
  async seedWithdrawals(_items: unknown[]): Promise<void> {
    throw new Error(
      "withdrawalService.seedWithdrawals is deprecated; use prisma/seed.ts."
    );
  },
};
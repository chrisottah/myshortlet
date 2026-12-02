// lib/services/withdrawal-service.ts
// B4.1: idempotency, fee ledger split, crypto rate locks.
// B4.2: completeWithdrawal routes through PaymentProvider; stores providerRef.

import { prisma } from "@/lib/db";
import {
  postLedgerTransaction,
  type LedgerEntryInput,
} from "@/lib/ledger/post";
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
import { getPaymentProvider } from "@/lib/payments/provider";

type PaymentMethod = "bank_transfer" | "crypto";

interface WithdrawalInput {
  userId: string;
  amount: number;
  method: PaymentMethod;
  destinationBank?: string;
  destinationWalletAddress?: string;
  destinationAsset?: CryptoAsset;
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
            { code: ACCOUNT.WALLET_HELD, userId: input.userId, amountKobo },
          ],
        });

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

        const provider = getPaymentProvider(withdrawal.method);
        const providerResult = await provider.payoutWithdrawal({
          withdrawalId: withdrawal.id,
          amountKobo: withdrawal.amountKobo,
          feeKobo,
          method: withdrawal.method,
          destination:
            (withdrawal.destinationSnapshot as Record<string, unknown> | null) ??
            null,
        });
        if (!providerResult.success) {
          throw new Error(
            `Provider rejected payout: ${providerResult.error ?? "unknown"}`
          );
        }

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
            providerRef: providerResult.providerRef,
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
            providerRef: providerResult.providerRef,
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
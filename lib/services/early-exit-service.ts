// lib/services/early-exit-service.ts
// Early exit request lifecycle:
//   requested → (auto or admin) → paid | rejected | cancelled
//
// Approving pays the investor via the ledger in one transaction:
//   wallet.invested:   -principal
//   wallet.available:  +payout
//   accrued.liability: -(payout - principal)

import { prisma } from "@/lib/db";
import { postLedgerTransaction } from "@/lib/ledger/post";
import { ACCOUNT } from "@/lib/ledger/accounts";
import { withIdempotency } from "@/lib/idempotency";
import { writeAuditInTx } from "@/lib/audit/log";
import { getEarlyExitConfig } from "@/lib/config/early-exit";
import { calculateEarlyExitQuote } from "@/lib/config/investment-engine";
import { koboToNaira } from "@/lib/money";

export interface EarlyExitQuoteResult {
  available: boolean;
  accruedKobo: string;
  forfeitedKobo: string;
  penaltyKobo: string;
  payoutKobo: string;
  alreadyRequested: boolean;
}

export const earlyExitService = {
  async getQuoteForInvestment(investmentId: string): Promise<EarlyExitQuoteResult> {
    const config = await getEarlyExitConfig();
    const inv = await prisma.investment.findUniqueOrThrow({ where: { id: investmentId } });

    if (!config.available) {
      return {
        available: false,
        accruedKobo: "0",
        forfeitedKobo: "0",
        penaltyKobo: "0",
        payoutKobo: "0",
        alreadyRequested: false,
      };
    }

    const existing = await prisma.earlyExitRequest.findUnique({
      where: { investmentId },
    });

    const quote = calculateEarlyExitQuote({
      principalKobo: inv.principalKobo,
      earningsKobo: inv.earningsKobo,
      investedAt: inv.investedAt,
      maturityDate: inv.maturityDate,
      config,
    });

    return {
      available: true,
      accruedKobo: quote.accruedKobo.toString(),
      forfeitedKobo: quote.forfeitedKobo.toString(),
      penaltyKobo: quote.penaltyKobo.toString(),
      payoutKobo: quote.payoutKobo.toString(),
      alreadyRequested: existing !== null,
    };
  },

  async requestEarlyExit(investmentId: string, investorId: string) {
    const config = await getEarlyExitConfig();
    if (!config.available) {
        throw new Error("Early exit is not available yet.");
    }

    // Fast pre-check: if a request already exists, throw before we hit the
    // idempotency cache (which would otherwise return the same request id and
    // silently succeed).
    const existing = await prisma.earlyExitRequest.findUnique({ where: { investmentId } });
    if (existing) {
        throw new Error("Early exit already requested for this investment.");
    }

    return withIdempotency(
        { scope: "earlyexit.request", key: investmentId, userId: investorId },
        async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Investment" WHERE id = ${investmentId} FOR UPDATE`;

        const inv = await tx.investment.findUniqueOrThrow({ where: { id: investmentId } });
        if (inv.investorId !== investorId) throw new Error("Forbidden");
        if (inv.status !== "active" && inv.status !== "approaching_maturity") {
            throw new Error(`Cannot request early exit in status ${inv.status}`);
        }

        const existingInTx = await tx.earlyExitRequest.findUnique({ where: { investmentId } });
        if (existingInTx) throw new Error("Early exit already requested for this investment.");

        const quote = calculateEarlyExitQuote({
            principalKobo: inv.principalKobo,
            earningsKobo: inv.earningsKobo,
            investedAt: inv.investedAt,
            maturityDate: inv.maturityDate,
            config,
        });

        const request = await tx.earlyExitRequest.create({
            data: {
            investmentId,
            status: "requested",
            quotedPayoutKobo: quote.payoutKobo,
            penaltyKobo: quote.penaltyKobo,
            forfeitedKobo: quote.forfeitedKobo,
            penaltyType: config.penaltyType,
            penaltyPercent: config.penaltyPct !== null ? String(config.penaltyPct) : null,
            forfeitFraction:
                config.forfeitFraction !== null ? String(config.forfeitFraction) : null,
            },
        });

        await writeAuditInTx(tx, {
            actorId: investorId,
            actorRole: "investor",
            action: "earlyexit.requested",
            targetType: "EarlyExitRequest",
            targetId: request.id,
            after: {
            investmentId,
            quotedPayoutKobo: quote.payoutKobo.toString(),
            },
        });

        return request.id;
        }
    );
    },

  async approveEarlyExit(requestId: string, adminId: string) {
    return withIdempotency(
      { scope: "earlyexit.approve", key: requestId },
      async (tx) => {
        const req = await tx.earlyExitRequest.findUniqueOrThrow({ where: { id: requestId } });
        if (req.status !== "requested" && req.status !== "quoted") {
          throw new Error(`Cannot approve in status ${req.status}`);
        }

        await tx.$queryRaw`SELECT id FROM "Investment" WHERE id = ${req.investmentId} FOR UPDATE`;
        const inv = await tx.investment.findUniqueOrThrow({ where: { id: req.investmentId } });

        const payout = req.quotedPayoutKobo ?? 0n;

        await postLedgerTransaction(tx, {
          reference: `earlyexit.payout:${req.id}`,
          kind: "earlyexit.payout",
          description: "Early exit payout",
          meta: { investmentId: inv.id },
          entries: [
            { code: ACCOUNT.WALLET_INVESTED, userId: inv.investorId, amountKobo: -inv.principalKobo },
            { code: ACCOUNT.WALLET_AVAILABLE, userId: inv.investorId, amountKobo: payout },
            { code: ACCOUNT.ACCRUED_LIABILITY, amountKobo: -(payout - inv.principalKobo) },
          ],
        });

        await tx.investment.update({
          where: { id: inv.id },
          data: { status: "withdrawn_early" },
        });
        await tx.earlyExitRequest.update({
          where: { id: req.id },
          data: {
            status: "paid",
            paidAt: new Date(),
            decidedByAdminId: adminId,
            decidedAt: new Date(),
          },
        });

        await writeAuditInTx(tx, {
          actorId: adminId,
          actorRole: "admin",
          action: "earlyexit.paid",
          targetType: "EarlyExitRequest",
          targetId: req.id,
          after: { payoutKobo: payout.toString() },
        });
      }
    );
  },

  async rejectEarlyExit(requestId: string, adminId: string, reason: string) {
    return withIdempotency(
      { scope: "earlyexit.reject", key: requestId },
      async (tx) => {
        const req = await tx.earlyExitRequest.findUniqueOrThrow({ where: { id: requestId } });
        if (req.status !== "requested" && req.status !== "quoted") {
          throw new Error(`Cannot reject in status ${req.status}`);
        }
        await tx.earlyExitRequest.update({
          where: { id: req.id },
          data: {
            status: "rejected",
            decidedByAdminId: adminId,
            decidedAt: new Date(),
          },
        });
        await writeAuditInTx(tx, {
          actorId: adminId,
          actorRole: "admin",
          action: "earlyexit.rejected",
          targetType: "EarlyExitRequest",
          targetId: req.id,
          after: { reason },
        });
      }
    );
  },

  async getPendingRequests() {
    return prisma.earlyExitRequest.findMany({
      where: { status: { in: ["requested", "quoted"] } },
      orderBy: { createdAt: "asc" },
      include: { investment: true },
    });
  },
};
// lib/jobs/maturity.ts
// Processes every investment whose maturityDate has passed.
//
// For each candidate, in one DB transaction (via withIdempotency):
//   1. Lock the investment row + wallet row.
//   2. Post the payout ledger:
//        debit wallet.invested (principal)
//        credit wallet.available (principal + earnings)
//        debit accrued_liability (earnings)  ← matches the credit balance we'll build
//   3. Set status = "matured", maturedAt = now.
//   4. Write audit.
//
// Idempotent: withIdempotency keyed by `maturity:${investmentId}` ensures a
// replay returns the same result. On failure the key is released so the next
// run retries.
//
// Run from `/api/jobs/maturity` (guarded) or directly from a test.

import { prisma } from "@/lib/db";
import { postLedgerTransaction } from "@/lib/ledger/post";
import { ACCOUNT } from "@/lib/ledger/accounts";
import { withIdempotency } from "@/lib/idempotency";
import { writeAuditInTx } from "@/lib/audit/log";

export interface MaturityResult {
  scanned: number;
  processed: number;
  errors: { investmentId: string; error: string }[];
}

export async function runMaturityJob(): Promise<MaturityResult> {
  const now = new Date();
  const candidates = await prisma.investment.findMany({
    where: {
      status: { in: ["active", "approaching_maturity"] },
      maturityDate: { lte: now },
    },
    select: { id: true },
    orderBy: { maturityDate: "asc" },
  });

  const errors: { investmentId: string; error: string }[] = [];
  let processed = 0;

  for (const { id } of candidates) {
    try {
      await withIdempotency(
        { scope: "maturity.payout", key: id },
        async (tx) => {
          const inv = await tx.investment.findUniqueOrThrow({ where: { id } });
          // Guard: if already matured (e.g. from an earlier partial run), bail.
          if (inv.status === "matured" || inv.status === "withdrawn" || inv.status === "reinvested") {
            return;
          }

          // Post the payout.
          //   available += principal + earnings
          //   invested  -= principal
          //   accrued_liability -= earnings  (this is a platform-side liability release)
          await postLedgerTransaction(tx, {
            reference: `maturity.payout:${inv.id}`,
            kind: "maturity.payout",
            description: "Maturity payout",
            meta: { investmentId: inv.id },
            entries: [
              {
                code: ACCOUNT.WALLET_INVESTED,
                userId: inv.investorId,
                amountKobo: -inv.principalKobo,
              },
              {
                code: ACCOUNT.WALLET_AVAILABLE,
                userId: inv.investorId,
                amountKobo: inv.maturityValueKobo,
              },
              {
                code: ACCOUNT.ACCRUED_LIABILITY,
                amountKobo: -inv.earningsKobo,
              },
            ],
          });

          await tx.investment.update({
            where: { id: inv.id },
            data: { status: "matured", maturedAt: now },
          });

          await writeAuditInTx(tx, {
            actorId: null,
            actorRole: "system",
            action: "investment.matured",
            targetType: "Investment",
            targetId: inv.id,
            after: {
              status: "matured",
              maturedAt: now.toISOString(),
              maturityValueKobo: inv.maturityValueKobo.toString(),
            },
          });
        }
      );
      processed++;
    } catch (err) {
      errors.push({
        investmentId: id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { scanned: candidates.length, processed, errors };
}
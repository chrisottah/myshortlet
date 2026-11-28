// lib/test-helpers.ts
// Shared helpers for Vitest suites that need a real User row.
// Also cleans up "test.*" data before each test so a failed run doesn't
// poison the next one.

import { prisma } from "@/lib/db";
import * as argon2 from "argon2";

export async function ensureTestUser(
  userId: string,
  role: "investor" | "property_owner" | "admin" = "investor"
) {
  const passwordHash = await argon2.hash("TestPassword123!");
  return prisma.user.upsert({
    where: { id: userId },
    create: {
      id: userId,
      email: `${userId}@test.local`,
      passwordHash,
      firstName: "Test",
      lastName: "User",
      role,
      emailVerifiedAt: new Date(),
      onboardingComplete: true,
      kycStatus: "verified",
    },
    update: {},
  });
}

export async function cleanupTestUser(userId: string) {
  // 1. Find every transaction that touches this user.
  const txnIds = (
    await prisma.ledgerEntry.findMany({
      where: { OR: [{ account: { userId } }, { transaction: { reference: { startsWith: "test." } } }] },
      select: { transactionId: true },
      distinct: ["transactionId"],
    })
  ).map((r) => r.transactionId);

  // 2. Delete all entries in those transactions, regardless of account owner
  //    (so platform-side counterparties are cleaned up too).
  if (txnIds.length > 0) {
    await prisma.ledgerEntry.deleteMany({ where: { transactionId: { in: txnIds } } });
    await prisma.ledgerTransaction.deleteMany({ where: { id: { in: txnIds } } });
  }

  // 3. Delete this user's accounts, then wallet, then the user.
  await prisma.ledgerAccount.deleteMany({ where: { userId } });
  await prisma.wallet.deleteMany({ where: { userId } });
  await prisma.deposit.deleteMany({ where: { userId } });
  await prisma.withdrawal.deleteMany({ where: { userId } });
  await prisma.investment.deleteMany({ where: { investorId: userId } });
  await prisma.idempotencyKey.deleteMany({ where: { userId } });
  await prisma.auditLog.deleteMany({ where: { actorId: userId } });
  await prisma.user.deleteMany({ where: { id: userId } });
}

/**
 * Wipe any leftover test.* transactions, even from prior failed runs.
 * Call this once in beforeAll of a test file that touches the ledger.
 */
export async function purgeTestLedger() {
  await prisma.ledgerEntry.deleteMany({
    where: { transaction: { reference: { startsWith: "test." } } },
  });
  await prisma.ledgerTransaction.deleteMany({
    where: { reference: { startsWith: "test." } },
  });
}
import { describe, it, expect, beforeEach } from "vitest";
import { prisma } from "@/lib/db";
import { investmentService } from "./investment-service";
import { walletService } from "./wallet-service";
import { ensureTestUser } from "@/lib/test-helpers";
import { nairaToKobo } from "@/lib/money";

const USER = "test_cr_user_01";
const OWNER = "test_cr_owner_01";
const PROP = "test_cr_prop_01";
const OPP = "test_cr_opp_01";

describe("closeAndRefundOpportunity", () => {
  beforeEach(async () => {
    await prisma.ledgerEntry.deleteMany({ where: { account: { userId: USER } } });
    await prisma.ledgerTransaction.deleteMany({
      where: { entries: { some: { account: { userId: USER } } } },
    });
    await prisma.ledgerAccount.deleteMany({ where: { userId: USER } });
    await prisma.investment.deleteMany({ where: { investorId: USER } });
    await prisma.opportunity.deleteMany({ where: { id: OPP } });
    await prisma.property.deleteMany({ where: { id: PROP } });
    await prisma.wallet.deleteMany({ where: { userId: USER } });
    await prisma.user.deleteMany({ where: { id: { in: [USER, OWNER] } } });
    await prisma.idempotencyKey.deleteMany({
      where: { scope: "opportunity.close-and-refund" },
    });

    await ensureTestUser(USER);
    await ensureTestUser(OWNER, "property_owner");

    await prisma.property.create({
      data: {
        id: PROP,
        ownerId: OWNER,
        sourceType: "company_sourced",
        title: "CR Prop",
        description: "t",
        type: "apartment",
        countryId: "country_ng",
        regionId: "region_lagos",
        cityId: "city_lekki",
        bedrooms: 1,
        bathrooms: 1,
        maxGuests: 2,
        amenities: [],
        status: "approved",
      },
    });
    await prisma.opportunity.create({
      data: {
        id: OPP,
        propertyId: PROP,
        slug: "cr-opp",
        title: "CR Opp",
        summary: "t",
        tier: "starter",
        minInvestmentKobo: nairaToKobo(100_000),
        targetAmountKobo: nairaToKobo(10_000_000),
        amountRaisedKobo: nairaToKobo(500_000),
        status: "open",
        badges: [],
        openDate: new Date(Date.now() - 86_400_000),
        closeDate: new Date(Date.now() + 86_400_000),
      },
    });
    await walletService.createWallet(USER);
  });

  it("refunds every active investment and marks opportunity closed", async () => {
    // Fund + invest
    await walletService.creditAvailable(USER, 1_000_000_00n, {
      reference: `test.cr.setup.${USER}`,
      kind: "test.credit",
    });
    await walletService.creditInvested(USER, 500_000_00n, {
      reference: `test.cr.setup.invest.${USER}`,
      kind: "test.invest",
    });
    await prisma.investment.create({
      data: {
        investorId: USER,
        opportunityId: OPP,
        principalKobo: 500_000_00n,
        termMonths: 12,
        totalReturnRate: "1.71",
        termDays: 365,
        investedAt: new Date(),
        maturityDate: new Date(Date.now() + 365 * 86_400_000),
        earningsKobo: 855_000_00n,
        maturityValueKobo: 1_355_000_00n,
        status: "active",
      },
    });

    const result = await investmentService.closeAndRefundOpportunity(OPP, "test_admin_01");
    expect(result.refunded).toBe(1);

    const wallet = await walletService.getWalletByUserId(USER);
    expect(wallet?.investedBalance).toBe(0n);
    expect(wallet?.availableBalance).toBe(1_000_000_00n); // 500k kept + 500k refunded

    const opp = await prisma.opportunity.findUniqueOrThrow({ where: { id: OPP } });
    expect(opp.status).toBe("closed");

    // Idempotency: second call returns the cached result and must NOT touch the
    // wallet again. The cached result.refunded is 1 (same as first call), which
    // is correct — withIdempotency replays the result rather than re-executing.
    const walletBefore = await walletService.getWalletByUserId(USER);
    const again = await investmentService.closeAndRefundOpportunity(OPP, "test_admin_01");
    const walletAfter = await walletService.getWalletByUserId(USER);

    expect(again.refunded).toBe(1); // cached
    expect(walletAfter?.availableBalance).toBe(walletBefore?.availableBalance); // no double refund
    expect(walletAfter?.investedBalance).toBe(walletBefore?.investedBalance);
  });
});
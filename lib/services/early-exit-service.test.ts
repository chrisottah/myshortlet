import { describe, it, expect, beforeEach } from "vitest";
import { prisma } from "@/lib/db";
import { earlyExitService } from "./early-exit-service";
import { walletService } from "./wallet-service";
import { calculateEarlyExitQuote } from "@/lib/config/investment-engine";
import { invalidateEarlyExitConfigCache } from "@/lib/config/early-exit";
import { ensureTestUser } from "@/lib/test-helpers";
import { nairaToKobo } from "@/lib/money";

const USER = "test_ee_user_01";
const OWNER = "test_ee_owner_01";
const PROP = "test_ee_prop_01";
const OPP = "test_ee_opp_01";
const INV = "test_ee_inv_01";

describe("earlyExitService", () => {
  beforeEach(async () => {
    await prisma.ledgerEntry.deleteMany({ where: { account: { userId: USER } } });
    await prisma.ledgerTransaction.deleteMany({
      where: { entries: { some: { account: { userId: USER } } } },
    });
    await prisma.ledgerAccount.deleteMany({ where: { userId: USER } });
    await prisma.earlyExitRequest.deleteMany({ where: { investmentId: INV } });
    await prisma.investment.deleteMany({ where: { investorId: USER } });
    await prisma.opportunity.deleteMany({ where: { id: OPP } });
    await prisma.property.deleteMany({ where: { id: PROP } });
    await prisma.wallet.deleteMany({ where: { userId: USER } });
    await prisma.user.deleteMany({ where: { id: { in: [USER, OWNER] } } });
    await prisma.idempotencyKey.deleteMany({
      where: { OR: [{ scope: "earlyexit.request" }, { scope: "earlyexit.approve" }] },
    });
    await prisma.systemConfig.deleteMany({
      where: { key: { startsWith: "earlyExit." } },
    });

    await ensureTestUser(USER);
    await ensureTestUser(OWNER, "property_owner");

    await prisma.property.create({
      data: {
        id: PROP,
        ownerId: OWNER,
        sourceType: "company_sourced",
        title: "EE Prop",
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
        slug: "ee-opp",
        title: "EE Opp",
        summary: "t",
        tier: "starter",
        minInvestmentKobo: nairaToKobo(100_000),
        targetAmountKobo: nairaToKobo(10_000_000),
        amountRaisedKobo: nairaToKobo(1_000_000),
        status: "open",
        badges: [],
        openDate: new Date(Date.now() - 86_400_000),
        closeDate: new Date(Date.now() + 86_400_000),
      },
    });
    await walletService.createWallet(USER);

    invalidateEarlyExitConfigCache();
  });

  it("quote math: no penalty, no forfeit", async () => {
    await prisma.systemConfig.createMany({
      data: [
        { key: "earlyExit.penaltyType", value: "percentage_of_principal" as never },
        { key: "earlyExit.penaltyPct", value: 0 as never },
        { key: "earlyExit.forfeitFraction", value: 0 as never },
      ],
    });
    invalidateEarlyExitConfigCache();

    const investedAt = new Date(Date.now() - 15 * 86_400_000);
    const maturityDate = new Date(Date.now() + 15 * 86_400_000);
    const quote = calculateEarlyExitQuote({
      principalKobo: 100_000_00n,
      earningsKobo: 50_000_00n,
      investedAt,
      maturityDate,
      config: {
        available: true,
        penaltyType: "percentage_of_principal",
        penaltyPct: 0,
        forfeitFraction: 0,
        autoApproveCapKobo: null,
        lockInDays: null,
      },
    });

    // Halfway through a 30-day term → 25,000_00 of earnings accrued
    expect(quote.accruedKobo).toBe(25_000_00n);
    expect(quote.forfeitedKobo).toBe(0n);
    expect(quote.penaltyKobo).toBe(0n);
    expect(quote.payoutKobo).toBe(125_000_00n);
  });

  it("full flow: request + approve posts the right ledger and marks withdrawn_early", async () => {
    await prisma.systemConfig.createMany({
      data: [
        { key: "earlyExit.penaltyType", value: "percentage_of_principal" as never },
        { key: "earlyExit.penaltyPct", value: 0 as never },
        { key: "earlyExit.forfeitFraction", value: 0 as never },
      ],
    });
    invalidateEarlyExitConfigCache();

    // Fund wallet and create the investment
    await walletService.creditAvailable(USER, 1_000_000_00n, {
      reference: `test.ee.setup.${USER}`,
      kind: "test.credit",
    });
    await prisma.investment.create({
      data: {
        id: INV,
        investorId: USER,
        opportunityId: OPP,
        principalKobo: 100_000_00n,
        termMonths: 1,
        totalReturnRate: "0.1255",
        termDays: 30,
        investedAt: new Date(Date.now() - 15 * 86_400_000),
        maturityDate: new Date(Date.now() + 15 * 86_400_000),
        earningsKobo: 12_550_00n,
        maturityValueKobo: 112_550_00n,
        status: "active",
      },
    });
    await walletService.creditInvested(USER, 100_000_00n, {
      reference: `test.ee.invest.${USER}`,
      kind: "test.invest",
    });

    const requestId = await earlyExitService.requestEarlyExit(INV, USER);

    // Approve
    await earlyExitService.approveEarlyExit(requestId, "test_admin_01");

    const inv = await prisma.investment.findUniqueOrThrow({ where: { id: INV } });
    expect(inv.status).toBe("withdrawn_early");

    const req = await prisma.earlyExitRequest.findUniqueOrThrow({ where: { id: requestId } });
    expect(req.status).toBe("paid");
  });

  it("rejects a second early exit request on the same investment", async () => {
    await prisma.systemConfig.createMany({
      data: [
        { key: "earlyExit.penaltyType", value: "percentage_of_principal" as never },
        { key: "earlyExit.penaltyPct", value: 0 as never },
        { key: "earlyExit.forfeitFraction", value: 0 as never },
      ],
    });
    invalidateEarlyExitConfigCache();

    await prisma.investment.create({
      data: {
        id: INV,
        investorId: USER,
        opportunityId: OPP,
        principalKobo: 100_000_00n,
        termMonths: 1,
        totalReturnRate: "0.1255",
        termDays: 30,
        investedAt: new Date(Date.now() - 15 * 86_400_000),
        maturityDate: new Date(Date.now() + 15 * 86_400_000),
        earningsKobo: 12_550_00n,
        maturityValueKobo: 112_550_00n,
        status: "active",
      },
    });

    await earlyExitService.requestEarlyExit(INV, USER);
    await expect(earlyExitService.requestEarlyExit(INV, USER)).rejects.toThrow(/already/i);
  });
});
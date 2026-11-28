import { describe, it, expect, beforeEach } from "vitest";
import { prisma } from "@/lib/db";
import { runMaturityJob } from "./maturity";
import { runApproachingMaturityJob } from "./approaching-maturity";
import { walletService } from "@/lib/services/wallet-service";
import { ensureTestUser } from "@/lib/test-helpers";
import { nairaToKobo } from "@/lib/money";

const USER = "test_maturity_user_01";
const OWNER = "test_maturity_owner_01";
const PROP = "test_maturity_prop_01";
const OPP = "test_maturity_opp_01";

describe("maturity jobs", () => {
  beforeEach(async () => {
    // Clean inline.
    await prisma.ledgerEntry.deleteMany({ where: { account: { userId: USER } } });
    await prisma.ledgerTransaction.deleteMany({
      where: { entries: { some: { account: { userId: USER } } } },
    });
    await prisma.ledgerAccount.deleteMany({ where: { userId: USER } });
    await prisma.investment.deleteMany({ where: { investorId: USER } });
    await prisma.opportunity.deleteMany({ where: { id: OPP } });
    await prisma.property.deleteMany({ where: { id: PROP } });
    await prisma.idempotencyKey.deleteMany({
      where: { scope: "maturity.payout" },
    });
    await prisma.wallet.deleteMany({ where: { userId: USER } });
    await prisma.user.deleteMany({ where: { id: { in: [USER, OWNER] } } });

    await ensureTestUser(USER);
    await ensureTestUser(OWNER, "property_owner");

    await prisma.property.create({
      data: {
        id: PROP,
        ownerId: OWNER,
        sourceType: "company_sourced",
        title: "Test Prop",
        description: "test",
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
        slug: "test-maturity-opp",
        title: "Test Maturity Opp",
        summary: "test",
        tier: "starter",
        minInvestmentKobo: nairaToKobo(100_000),
        targetAmountKobo: nairaToKobo(10_000_000),
        amountRaisedKobo: 0n,
        status: "open",
        badges: [],
        openDate: new Date(Date.now() - 86_400_000),
        closeDate: new Date(Date.now() + 86_400_000),
      },
    });

    await walletService.createWallet(USER);
  });

  it("matures an investment, posts the payout, and is idempotent", async () => {
    const investedAt = new Date(Date.now() - 35 * 86_400_000); // 35 days ago
    const maturityDate = new Date(Date.now() - 5 * 86_400_000); // 5 days ago
    const earningsKobo = nairaToKobo(1_500_000);

    // Seed: wallet holds 1M invested, 0 available.
    await walletService.creditAvailable(USER, nairaToKobo(10_000_000), {
      reference: `test.setup.${USER}`,
      kind: "test.credit",
    });
    await walletService.creditInvested(USER, nairaToKobo(10_000_000), {
      reference: `test.setup.invest.${USER}`,
      kind: "test.invest",
    });

    await prisma.investment.create({
      data: {
        investorId: USER,
        opportunityId: OPP,
        principalKobo: nairaToKobo(10_000_000),
        termMonths: 1,
        totalReturnRate: "0.150000",
        termDays: 30,
        investedAt,
        maturityDate,
        earningsKobo,
        maturityValueKobo: nairaToKobo(10_000_000) + earningsKobo,
        status: "active",
      },
    });

    const before = await walletService.getWalletByUserId(USER);
    expect(before?.investedBalance).toBe(nairaToKobo(10_000_000));

    const r1 = await runMaturityJob();
    expect(r1.processed).toBe(1);

    const after1 = await walletService.getWalletByUserId(USER);
    // available increased by principal+earnings; invested went to 0.
    expect(after1?.investedBalance).toBe(0n);
    expect(after1?.availableBalance).toBe(before!.availableBalance + nairaToKobo(10_000_000) + earningsKobo);

    // Idempotency: second call processes 0 (candidate no longer active).
    const r2 = await runMaturityJob();
    expect(r2.processed).toBe(0);

    const after2 = await walletService.getWalletByUserId(USER);
    expect(after2?.availableBalance).toBe(after1!.availableBalance);
  });

  it("approaching-maturity flipper transitions active → approaching_maturity", async () => {
    const investedAt = new Date(Date.now() - 20 * 86_400_000);
    const maturityDate = new Date(Date.now() + 10 * 86_400_000); // 10 days ahead, within 14-day window

    await prisma.investment.create({
      data: {
        investorId: USER,
        opportunityId: OPP,
        principalKobo: nairaToKobo(100_000),
        termMonths: 1,
        totalReturnRate: "0.125500",
        termDays: 30,
        investedAt,
        maturityDate,
        earningsKobo: nairaToKobo(12_550),
        maturityValueKobo: nairaToKobo(112_550),
        status: "active",
      },
    });

    const r = await runApproachingMaturityJob();
    expect(r.flipped).toBe(1);

    const inv = await prisma.investment.findFirstOrThrow({
      where: { investorId: USER },
    });
    expect(inv.status).toBe("approaching_maturity");
  });
});
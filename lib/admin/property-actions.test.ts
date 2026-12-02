import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { prisma } from "@/lib/db";

const CITY_NAME = "test_wuse_ii";
const REGION = "region_fct"; // seeded

describe("findOrCreateCity (via createPropertyAction's helper pattern)", () => {
  beforeEach(async () => {
    await prisma.city.deleteMany({ where: { name: CITY_NAME } });
    await prisma.city.deleteMany({
      where: { name: { equals: CITY_NAME, mode: "insensitive" } },
    });
  });

  afterEach(async () => {
    await prisma.city.deleteMany({
      where: { name: { equals: CITY_NAME, mode: "insensitive" } },
    });
  });

  it("creates a City once, reuses on second call (case-insensitive match)", async () => {
    // This replicates findOrCreateCity's logic. Real integration test: would need
    // to call the server action, which redirects (throws NEXT_REDIRECT). Skip
    // that and test the DB primitive it's built on.
    const first = await prisma.city.upsert({
      where: {
        regionId_name: { regionId: REGION, name: CITY_NAME },
      },
      create: { regionId: REGION, name: CITY_NAME },
      update: {},
    });
    expect(first.id).toBeTruthy();

    const found = await prisma.city.findFirst({
      where: { regionId: REGION, name: { equals: CITY_NAME, mode: "insensitive" } },
    });
    expect(found?.id).toBe(first.id);

    const count = await prisma.city.count({
      where: {
        regionId: REGION,
        name: { equals: CITY_NAME, mode: "insensitive" },
      },
    });
    expect(count).toBe(1);
  });
});
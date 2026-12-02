import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { prisma } from "@/lib/db";
import { propertyService } from "@/lib/services/property-service";

const PROPERTY = "test_edit_prop_01";
const COUNTRY = "country_ng";
const REGION = "region_lagos";
const CITY = "test_edit_city_01";

describe("property edit — service layer", () => {
  beforeEach(async () => {
    await prisma.propertyImage.deleteMany({ where: { propertyId: PROPERTY } });
    await prisma.property.deleteMany({ where: { id: PROPERTY } });
    await prisma.city.deleteMany({ where: { id: CITY } });

    await prisma.city.create({
      data: { id: CITY, regionId: REGION, name: "Test Area" },
    });
    await prisma.property.create({
      data: {
        id: PROPERTY,
        title: "Original",
        description: "Original desc",
        type: "apartment",
        countryId: COUNTRY,
        regionId: REGION,
        cityId: CITY,
        bedrooms: 1,
        bathrooms: 1,
        maxGuests: 2,
        amenities: ["Wifi"],
        status: "approved",
      },
    });
    await prisma.propertyImage.create({
      data: {
        propertyId: PROPERTY,
        storageKey: "uploads/properties/x/a.jpg",
        url: "/uploads/properties/x/a.jpg",
        position: 0,
      },
    });
    await prisma.propertyImage.create({
      data: {
        propertyId: PROPERTY,
        storageKey: "uploads/properties/x/b.jpg",
        url: "/uploads/properties/x/b.jpg",
        position: 1,
      },
    });
  });

  afterEach(async () => {
    await prisma.propertyImage.deleteMany({ where: { propertyId: PROPERTY } });
    await prisma.property.deleteMany({ where: { id: PROPERTY } });
    await prisma.city.deleteMany({ where: { id: CITY } });
  });

  it("updateProperty patches fields without touching others", async () => {
    const updated = await propertyService.updateProperty(PROPERTY, {
      title: "New title",
      bedrooms: 3,
    });
    expect(updated?.title).toBe("New title");
    expect(updated?.bedrooms).toBe(3);
    expect(updated?.description).toBe("Original desc");
    expect(updated?.bathrooms).toBe(1);
  });

  it("setPropertyImages replaces images with the exact list passed", async () => {
    const before = await prisma.propertyImage.count({
      where: { propertyId: PROPERTY },
    });
    expect(before).toBe(2);

    const updated = await propertyService.setPropertyImages(PROPERTY, [
      {
        storageKey: "uploads/properties/x/b.jpg",
        url: "/uploads/properties/x/b.jpg",
      },
      {
        storageKey: "uploads/properties/x/c.jpg",
        url: "/uploads/properties/x/c.jpg",
      },
    ]);

    expect(updated.images).toHaveLength(2);
    expect(updated.images[0]).toContain("/b.jpg");
    expect(updated.images[1]).toContain("/c.jpg");

    const rows = await prisma.propertyImage.findMany({
      where: { propertyId: PROPERTY },
      orderBy: { position: "asc" },
      select: { position: true, url: true },
    });
    expect(rows.map((r) => r.position)).toEqual([0, 1]);
  });
});
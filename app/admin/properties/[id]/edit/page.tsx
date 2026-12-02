import { redirect, notFound } from "next/navigation";
import { Suspense } from "react";
import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { propertyService } from "@/lib/services/property-service";
import {
  CreatePropertyClient,
  type PropertyFormInitial,
  type ExistingImage,
} from "@/components/admin/create-property-client";

export default async function EditPropertyPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") redirect("/login");

  const [property, nigeria, tiers, images] = await Promise.all([
    propertyService.getById(id),
    prisma.country.findUnique({
      where: { code: "NG" },
      include: { regions: { orderBy: { name: "asc" } } },
    }),
    prisma.propertyClass.findMany({
      where: { active: true },
      orderBy: { sortOrder: "asc" },
    }),
    prisma.propertyImage.findMany({
      where: { propertyId: id },
      orderBy: { position: "asc" },
    }),
  ]);

  if (!property) notFound();
  if (!nigeria) {
    throw new Error("Nigeria country row not found. Run `npx prisma db seed`.");
  }

  const city = await prisma.city.findUnique({
    where: { id: property.location.cityId },
    select: { name: true },
  });

  const dbProperty = await prisma.property.findUniqueOrThrow({
    where: { id },
    select: { tier: true },
  });

  const initial: PropertyFormInitial = {
    id: property.id,
    title: property.title,
    description: property.description,
    type: property.type,
    regionId: property.location.regionId,
    areaLabel: city?.name ?? "",
    tier: dbProperty.tier ?? tiers[0]?.tier ?? "starter",
    addressLine: property.location.address ?? null,
    bedrooms: property.bedrooms,
    bathrooms: property.bathrooms,
    maxGuests: property.maxGuests,
    amenities: property.amenities,
    acquisitionCost: property.financials.acquisitionCost,
    estimatedAnnualRevenue: property.financials.estimatedAnnualRevenue,
    occupancyRate:
      Math.round(property.financials.occupancyRateEstimate * 1000) / 10,
    operatingCost: property.financials.operatingCostEstimate,
  };

  const existingImages: ExistingImage[] = images.map((img) => ({
    id: img.id,
    url: img.url ?? img.storageKey,
  }));

  return (
    <Suspense fallback={null}>
      <CreatePropertyClient
        mode="edit"
        countryId={nigeria.id}
        states={nigeria.regions.map((r) => ({ id: r.id, name: r.name }))}
        tiers={tiers.map((t) => ({
          tier: t.tier,
          name: t.name,
          tagline: t.tagline,
          minInvestmentKobo: t.minInvestmentKobo.toString(),
          presetAmountsKobo: t.presetAmountsKobo.map((k) => k.toString()),
        }))}
        initial={initial}
        existingImages={existingImages}
      />
    </Suspense>
  );
}
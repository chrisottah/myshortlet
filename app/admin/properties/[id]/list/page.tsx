import { redirect, notFound } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { propertyService } from "@/lib/services/property-service";
import { prisma } from "@/lib/db";
import { CreateOpportunityClient } from "@/components/admin/create-opportunity-client";

export default async function ListPropertyPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") redirect("/login");

  const property = await propertyService.getById(id);
  if (!property) notFound();
  if (property.status !== "approved") {
    redirect("/admin/properties?error=Property%20must%20be%20approved%20first");
  }

  const dbProperty = await prisma.property.findUnique({
    where: { id },
    select: { tier: true },
  });

  if (!dbProperty?.tier) {
    redirect(
      `/admin/properties?error=${encodeURIComponent(
        "Property has no tier set. Edit the property first or recreate it via Add Property."
      )}`
    );
  }

  const propertyClass = await prisma.propertyClass.findUnique({
    where: { tier: dbProperty.tier },
  });

  if (!propertyClass) {
    redirect(
      `/admin/properties?error=${encodeURIComponent(
        `No PropertyClass row for tier "${dbProperty.tier}". Run the seed.`
      )}`
    );
  }

  return (
    <CreateOpportunityClient
      property={property}
      tierName={propertyClass.name}
      minInvestment={Number(propertyClass.minInvestmentKobo) / 100}
    />
  );
}
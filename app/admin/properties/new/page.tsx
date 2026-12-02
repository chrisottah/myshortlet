import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { CreatePropertyClient } from "@/components/admin/create-property-client";

export default async function NewPropertyPage() {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") redirect("/login");

  const nigeria = await prisma.country.findUnique({
    where: { code: "NG" },
    include: {
      regions: { orderBy: { name: "asc" } },
    },
  });

  if (!nigeria) {
    // Fail loudly: no Nigeria country row means the seed didn't run.
    throw new Error(
      "Nigeria country row not found. Run `npx prisma db seed` first."
    );
  }

  const tiers = await prisma.propertyClass.findMany({
    where: { active: true },
    orderBy: { sortOrder: "asc" },
  });

  return (
    <Suspense fallback={null}>
      <CreatePropertyClient
        countryId={nigeria.id}
        states={nigeria.regions.map((r) => ({ id: r.id, name: r.name }))}
        tiers={tiers.map((t) => ({
          tier: t.tier,
          name: t.name,
          tagline: t.tagline,
          minInvestmentKobo: t.minInvestmentKobo.toString(),
          presetAmountsKobo: t.presetAmountsKobo.map((k) => k.toString()),
        }))}
      />
    </Suspense>
  );
}
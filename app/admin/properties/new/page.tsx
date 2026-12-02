import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { CreatePropertyClient } from "@/components/admin/create-property-client";

export default async function NewPropertyPage() {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") redirect("/login");

  const countries = await prisma.country.findMany({
    orderBy: { name: "asc" },
    include: {
      regions: {
        orderBy: { name: "asc" },
        include: { cities: { orderBy: { name: "asc" } } },
      },
    },
  });

  const locations = countries.map((c) => ({
    id: c.id,
    name: c.name,
    regions: c.regions.map((r) => ({
      id: r.id,
      name: r.name,
      cities: r.cities.map((city) => ({ id: city.id, name: city.name })),
    })),
  }));

  return (
    <Suspense fallback={null}>
      <CreatePropertyClient locations={locations} />
    </Suspense>
  );
}
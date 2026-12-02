"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/auth/session";
import { propertyService } from "@/lib/services/property-service";
import { adminService } from "@/lib/services/admin-service";
import { prisma } from "@/lib/db";
import {
  savePropertyImage,
  ImageUploadError,
} from "@/lib/properties/uploads";
import { nairaToKobo } from "@/lib/money";
import type { AdminUser } from "@/lib/types";
import type { Tier } from "@prisma/client";

const MAX_IMAGES = 10;

async function requireAdmin(): Promise<AdminUser> {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") redirect("/login");
  return user as AdminUser;
}

function redirectNew(errors: string): never {
  redirect(`/admin/properties/new?error=${encodeURIComponent(errors)}`);
}

/**
 * Find-or-create a City row by name under a Region. Used to convert the
 * admin's free-text "City / Area" input into a City foreign key.
 *
 * Matching is case-insensitive on the trimmed name. If admin types "wuse ii"
 * and "Wuse II" exists, the existing row is reused. Admin is trusted, so
 * "Wuse II" vs "Wuse 2" produce two rows — acceptable for a small team.
 */
async function findOrCreateCity(
  regionId: string,
  name: string
): Promise<string> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("City / Area is required.");

  const existing = await prisma.city.findFirst({
    where: {
      regionId,
      name: { equals: trimmed, mode: "insensitive" },
    },
  });
  if (existing) return existing.id;

  const created = await prisma.city.create({
    data: { regionId, name: trimmed },
  });
  return created.id;
}

const VALID_TIERS: ReadonlySet<string> = new Set([
  "starter",
  "standard",
  "select",
  "premier",
]);

export async function createPropertyAction(formData: FormData) {
  const admin = await requireAdmin();

  const title = String(formData.get("title") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const type = String(formData.get("type") ?? "").trim();
  const countryId = String(formData.get("countryId") ?? "").trim();
  const regionId = String(formData.get("regionId") ?? "").trim();
  const areaLabel = String(formData.get("areaLabel") ?? "").trim();
  const tierRaw = String(formData.get("tier") ?? "").trim();
  const addressLine = String(formData.get("addressLine") ?? "").trim();
  const bedrooms = Number(formData.get("bedrooms"));
  const bathrooms = Number(formData.get("bathrooms"));
  const maxGuests = Number(formData.get("maxGuests"));

  const amenitiesRaw = String(formData.get("amenities") ?? "").trim();
  const amenities = amenitiesRaw
    ? amenitiesRaw.split(",").map((a) => a.trim()).filter(Boolean)
    : [];

  const acquisitionCost = formData.get("acquisitionCost");
  const annualRevenue = formData.get("estimatedAnnualRevenue");
  const occupancy = formData.get("occupancyRate");
  const operatingCost = formData.get("operatingCost");

  // Validation
  if (!title || !description || !type) {
    redirectNew("Title, description and property type are required.");
  }
  if (!countryId || !regionId) {
    redirectNew("Country and state are required.");
  }
  if (!areaLabel) {
    redirectNew("City / Area is required.");
  }
  if (!VALID_TIERS.has(tierRaw)) {
    redirectNew("Pick an investment tier.");
  }
  if (
    !Number.isFinite(bedrooms) ||
    !Number.isFinite(bathrooms) ||
    !Number.isFinite(maxGuests) ||
    bedrooms < 0 ||
    bathrooms < 0 ||
    maxGuests < 1
  ) {
    redirectNew("Bedrooms, bathrooms and max guests must be valid numbers.");
  }

  const imageFiles = formData
    .getAll("images")
    .filter((f): f is File => f instanceof File && f.size > 0);

  if (imageFiles.length > MAX_IMAGES) {
    redirectNew(
      `At most ${MAX_IMAGES} images are allowed (got ${imageFiles.length}).`
    );
  }

  let propertyId: string | null = null;
  try {
    const cityId = await findOrCreateCity(regionId, areaLabel);

    const property = await propertyService.submitProperty({
      ownerId: undefined,
      sourceType: "company_sourced",
      title,
      description,
      type,
      countryId,
      regionId,
      cityId,
      addressLine: addressLine || undefined,
      bedrooms,
      bathrooms,
      maxGuests,
      amenities,
      acquisitionCostKobo:
        acquisitionCost && String(acquisitionCost).trim() !== ""
          ? nairaToKobo(Number(acquisitionCost))
          : undefined,
      estimatedAnnualRevenueKobo:
        annualRevenue && String(annualRevenue).trim() !== ""
          ? nairaToKobo(Number(annualRevenue))
          : undefined,
      occupancyRateEstimate:
        occupancy && String(occupancy).trim() !== ""
          ? Number(occupancy) / 100
          : undefined,
      operatingCostEstimateKobo:
        operatingCost && String(operatingCost).trim() !== ""
          ? nairaToKobo(Number(operatingCost))
          : undefined,
    });
    propertyId = property.id;

    // Set the tier (separate update; submitProperty doesn't take tier yet)
    await prisma.property.update({
      where: { id: property.id },
      data: { tier: tierRaw as Tier },
    });

    if (imageFiles.length > 0) {
      const saved = [];
      for (const file of imageFiles) {
        try {
          const result = await savePropertyImage(property.id, file);
          saved.push(result);
        } catch (err) {
          if (err instanceof ImageUploadError) {
            await propertyService.updateStatus(property.id, "rejected", {
              note: `Image upload failed: ${err.message}`,
              byAdminId: admin.id,
            });
            redirectNew(err.message);
          }
          throw err;
        }
      }
      await propertyService.setPropertyImages(property.id, saved);
    }

    adminService.logAction({
      actorId: admin.id,
      actorRole: "admin",
      action: "property.created",
      targetType: "property",
      targetId: property.id,
      metadata: {
        title,
        tier: tierRaw,
        areaLabel,
        imageCount: imageFiles.length,
        sourceType: "company_sourced",
      },
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes("NEXT_REDIRECT")) throw err;
    const message =
      err instanceof Error ? err.message : "Could not create property.";
    redirect(
      propertyId
        ? `/admin/properties?error=${encodeURIComponent(message)}`
        : `/admin/properties/new?error=${encodeURIComponent(message)}`
    );
  }

  revalidatePath("/admin/properties");
  redirect(`/admin/properties?success=Property+created+as+draft`);
}
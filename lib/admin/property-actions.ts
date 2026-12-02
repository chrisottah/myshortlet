"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/auth/session";
import { propertyService } from "@/lib/services/property-service";
import { adminService } from "@/lib/services/admin-service";
import {
  savePropertyImage,
  ImageUploadError,
} from "@/lib/properties/uploads";
import { nairaToKobo } from "@/lib/money";
import type { AdminUser } from "@/lib/types";

const MAX_IMAGES = 10;

async function requireAdmin(): Promise<AdminUser> {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") redirect("/login");
  return user as AdminUser;
}

function redirectNew(errors: string): never {
  redirect(`/admin/properties/new?error=${encodeURIComponent(errors)}`);
}

export async function createPropertyAction(formData: FormData) {
  const admin = await requireAdmin();

  const title = String(formData.get("title") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const type = String(formData.get("type") ?? "").trim();
  const countryId = String(formData.get("countryId") ?? "").trim();
  const regionId = String(formData.get("regionId") ?? "").trim();
  const cityId = String(formData.get("cityId") ?? "").trim();
  const addressLine = String(formData.get("addressLine") ?? "").trim();
  const bedrooms = Number(formData.get("bedrooms"));
  const bathrooms = Number(formData.get("bathrooms"));
  const maxGuests = Number(formData.get("maxGuests"));

  const amenitiesRaw = String(formData.get("amenities") ?? "").trim();
  const amenities = amenitiesRaw
    ? amenitiesRaw
        .split(",")
        .map((a) => a.trim())
        .filter(Boolean)
    : [];

  const acquisitionCost = formData.get("acquisitionCost");
  const annualRevenue = formData.get("estimatedAnnualRevenue");
  const occupancy = formData.get("occupancyRate");
  const operatingCost = formData.get("operatingCost");

  // Validation
  if (!title || !description || !type) {
    redirectNew("Title, description and property type are required.");
  }
  if (!countryId || !regionId || !cityId) {
    redirectNew("Pick a country, region and city.");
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
    redirectNew(`At most ${MAX_IMAGES} images are allowed (got ${imageFiles.length}).`);
  }

  let propertyId: string | null = null;
  try {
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

    if (imageFiles.length > 0) {
      const saved = [];
      for (const file of imageFiles) {
        try {
          const result = await savePropertyImage(property.id, file);
          saved.push(result);
        } catch (err) {
          if (err instanceof ImageUploadError) {
            // Roll back property and previously-written files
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
        imageCount: imageFiles.length,
        sourceType: "company_sourced",
      },
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes("NEXT_REDIRECT")) throw err;
    const message = err instanceof Error ? err.message : "Could not create property.";
    redirect(
      propertyId
        ? `/admin/properties?error=${encodeURIComponent(message)}`
        : `/admin/properties/new?error=${encodeURIComponent(message)}`
    );
  }

  revalidatePath("/admin/properties");
  redirect(`/admin/properties/${propertyId}?success=Property+created+(draft)`);
}
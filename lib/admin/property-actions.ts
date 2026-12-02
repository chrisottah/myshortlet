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

export async function updatePropertyAction(
  propertyId: string,
  formData: FormData
) {
  const admin = await requireAdmin();

  const existing = await prisma.property.findUnique({
    where: { id: propertyId },
    include: { images: true },
  });
  if (!existing) {
    redirect("/admin/properties?error=Property+not+found");
  }

  const title = String(formData.get("title") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const type = String(formData.get("type") ?? "").trim();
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

  // Validation — same rules as create.
  if (!title || !description || !type) {
    redirectEdit(propertyId, "Title, description and property type are required.");
  }
  if (!regionId) {
    redirectEdit(propertyId, "State is required.");
  }
  if (!areaLabel) {
    redirectEdit(propertyId, "City / Area is required.");
  }
  if (!VALID_TIERS.has(tierRaw)) {
    redirectEdit(propertyId, "Pick an investment tier.");
  }
  if (
    !Number.isFinite(bedrooms) ||
    !Number.isFinite(bathrooms) ||
    !Number.isFinite(maxGuests) ||
    bedrooms < 0 ||
    bathrooms < 0 ||
    maxGuests < 1
  ) {
    redirectEdit(
      propertyId,
      "Bedrooms, bathrooms and max guests must be valid numbers."
    );
  }

  const removedImageIds = formData
    .getAll("removedImageIds")
    .filter((v): v is string => typeof v === "string" && v.length > 0);
  const removedSet = new Set(removedImageIds);

  const newImageFiles = formData
    .getAll("images")
    .filter((f): f is File => f instanceof File && f.size > 0);

  const survivingExisting = existing.images.filter(
    (img) => !removedSet.has(img.id)
  );
  const totalAfterSave = survivingExisting.length + newImageFiles.length;

  if (totalAfterSave > MAX_IMAGES) {
    redirectEdit(
      propertyId,
      `At most ${MAX_IMAGES} images are allowed (would be ${totalAfterSave}).`
    );
  }

  try {
    const cityId = await findOrCreateCity(regionId, areaLabel);

    await propertyService.updateProperty(propertyId, {
      title,
      description,
      type,
      regionId,
      cityId,
      addressLine: addressLine || null,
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

    await prisma.property.update({
      where: { id: propertyId },
      data: { tier: tierRaw as Tier },
    });

    // Images: re-pass the surviving existing ones (id/url/storageKey preserved
    // via their DB rows) + freshly uploaded ones. setPropertyImages does a
    // delete-and-recreate, so this is the full authoritative set.
    if (removedSet.size > 0 || newImageFiles.length > 0) {
      const newSaved: { storageKey: string; url: string }[] = [];
      for (const file of newImageFiles) {
        try {
          const result = await savePropertyImage(propertyId, file);
          newSaved.push(result);
        } catch (err) {
          if (err instanceof ImageUploadError) {
            redirectEdit(propertyId, err.message);
          }
          throw err;
        }
      }

      const finalImages = [
        ...survivingExisting.map((img) => ({
          storageKey: img.storageKey,
          url: img.url ?? undefined,
          caption: img.caption ?? undefined,
        })),
        ...newSaved,
      ];

      await propertyService.setPropertyImages(propertyId, finalImages);
    }

    adminService.logAction({
      actorId: admin.id,
      actorRole: "admin",
      action: "property.updated",
      targetType: "property",
      targetId: propertyId,
      metadata: {
        title,
        tier: tierRaw,
        areaLabel,
        imagesRemoved: removedSet.size,
        imagesAdded: newImageFiles.length,
      },
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes("NEXT_REDIRECT")) throw err;
    const message =
      err instanceof Error ? err.message : "Could not update property.";
    redirectEdit(propertyId, message);
  }

  revalidatePath("/admin/properties");
  revalidatePath(`/admin/properties/${propertyId}`);
  redirect(`/admin/properties/${propertyId}?success=Property+updated`);
}

function redirectEdit(propertyId: string, message: string): never {
  redirect(
    `/admin/properties/${propertyId}/edit?error=${encodeURIComponent(message)}`
  );
}
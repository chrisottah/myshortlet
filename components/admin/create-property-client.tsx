"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, XCircle } from "lucide-react";
import { createPropertyAction } from "@/lib/admin/property-actions";

interface StateOption {
  id: string;
  name: string;
}

interface TierOption {
  tier: "starter" | "standard" | "select" | "premier";
  name: string;
  tagline: string | null;
  minInvestmentKobo: string;
  presetAmountsKobo: string[];
}

const PROPERTY_TYPES = [
  "apartment",
  "duplex",
  "bungalow",
  "penthouse",
  "villa",
  "studio",
  "terrace",
  "detached",
];

const field =
  "mt-1 w-full rounded-card border border-charcoal/20 px-3 py-2 text-sm";

function nairaFromKobo(kobo: string): string {
  return (Number(BigInt(kobo)) / 100).toLocaleString("en-NG");
}

function Banner() {
  const params = useSearchParams();
  const error = params.get("error");
  if (!error) return null;
  return (
    <div className="rounded-card px-4 py-3 text-sm flex items-center gap-2 mb-6 bg-red-50 text-red-700">
      <XCircle size={16} />
      {error}
    </div>
  );
}

export function CreatePropertyClient({
  countryId,
  states,
  tiers,
}: {
  countryId: string;
  states: StateOption[];
  tiers: TierOption[];
}) {
  const [imageCount, setImageCount] = useState(0);

  function onImagesChange(e: React.ChangeEvent<HTMLInputElement>) {
    setImageCount(e.currentTarget.files?.length ?? 0);
  }

  return (
    <div className="space-y-6 max-w-3xl">
      <Link
        href="/admin/properties"
        className="inline-flex items-center gap-2 text-sm text-charcoal/60 hover:text-charcoal"
      >
        <ArrowLeft size={16} /> Back to queue
      </Link>

      <div>
        <h1 className="font-display text-2xl text-charcoal">Add Property</h1>
        <p className="text-charcoal/60 text-sm mt-1">
          Creates a draft. Review and publish from the Property Review queue
          before listing it as an opportunity.
        </p>
      </div>

      <Suspense fallback={null}>
        <Banner />
      </Suspense>

      <form
        action={createPropertyAction}
        className="rounded-card border border-charcoal/10 bg-white p-6 space-y-4"
      >
        {/* Country is fixed — Nigeria only for now */}
        <input type="hidden" name="countryId" value={countryId} />

        <div>
          <label className="text-sm font-medium text-charcoal">Title</label>
          <input name="title" required className={field} />
        </div>

        <div>
          <label className="text-sm font-medium text-charcoal">Description</label>
          <textarea name="description" rows={4} required className={field} />
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="text-sm font-medium text-charcoal">Property type</label>
            <select name="type" required className={field} defaultValue="apartment">
              {PROPERTY_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-sm font-medium text-charcoal">
              Address (optional)
            </label>
            <input name="addressLine" className={field} />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="text-sm font-medium text-charcoal">Country</label>
            <div className="mt-1 w-full rounded-card border border-charcoal/10 bg-ivory-muted px-3 py-2 text-sm text-charcoal/60">
              Nigeria
            </div>
          </div>
          <div>
            <label className="text-sm font-medium text-charcoal">State</label>
            <select name="regionId" required className={field}>
              {states.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="text-sm font-medium text-charcoal">
            City / Area
          </label>
          <input
            name="areaLabel"
            required
            placeholder="e.g. Wuse II, Lekki Phase 1, GRA"
            className={field}
          />
          <p className="mt-1 text-xs text-charcoal/50">
            Type the area freely. If it matches an existing area under this
            state, it&apos;s reused; otherwise a new one is created.
          </p>
        </div>

        <div>
          <label className="text-sm font-medium text-charcoal">
            Investment tier
          </label>
          <select name="tier" required className={field}>
            {tiers.map((t) => (
              <option key={t.tier} value={t.tier}>
                {t.name} — from ₦{nairaFromKobo(t.minInvestmentKobo)}
                {t.presetAmountsKobo.length > 0
                  ? ` (presets: ${t.presetAmountsKobo
                      .map((k) => `₦${nairaFromKobo(k)}`)
                      .join(", ")})`
                  : ""}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-charcoal/50">
            Determines the minimum investment and preset amount buttons for
            investors.
          </p>
        </div>

        <div className="grid grid-cols-3 gap-4">
          <div>
            <label className="text-sm font-medium text-charcoal">Bedrooms</label>
            <input
              type="number"
              name="bedrooms"
              min={0}
              defaultValue={1}
              required
              className={field}
            />
          </div>
          <div>
            <label className="text-sm font-medium text-charcoal">Bathrooms</label>
            <input
              type="number"
              name="bathrooms"
              min={0}
              defaultValue={1}
              required
              className={field}
            />
          </div>
          <div>
            <label className="text-sm font-medium text-charcoal">Max guests</label>
            <input
              type="number"
              name="maxGuests"
              min={1}
              defaultValue={2}
              required
              className={field}
            />
          </div>
        </div>

        <div>
          <label className="text-sm font-medium text-charcoal">
            Amenities (comma-separated)
          </label>
          <input
            name="amenities"
            placeholder="Wifi, Pool, Air conditioning, Parking"
            className={field}
          />
        </div>

        <fieldset className="rounded-lg border border-charcoal/10 p-4 space-y-3">
          <legend className="px-2 text-sm font-medium text-charcoal">
            Financials (optional)
          </legend>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="text-sm font-medium text-charcoal">
                Acquisition cost (₦)
              </label>
              <input type="number" name="acquisitionCost" min={0} className={field} />
            </div>
            <div>
              <label className="text-sm font-medium text-charcoal">
                Estimated annual revenue (₦)
              </label>
              <input
                type="number"
                name="estimatedAnnualRevenue"
                min={0}
                className={field}
              />
            </div>
            <div>
              <label className="text-sm font-medium text-charcoal">
                Occupancy rate (%)
              </label>
              <input
                type="number"
                name="occupancyRate"
                min={0}
                max={100}
                step="0.1"
                className={field}
              />
            </div>
            <div>
              <label className="text-sm font-medium text-charcoal">
                Operating cost (₦/year)
              </label>
              <input type="number" name="operatingCost" min={0} className={field} />
            </div>
          </div>
        </fieldset>

        <div>
          <label className="text-sm font-medium text-charcoal">
            Images (up to 10, JPEG / PNG / WebP / AVIF, 5 MB each)
          </label>
          <input
            type="file"
            name="images"
            accept="image/jpeg,image/png,image/webp,image/avif"
            multiple
            onChange={onImagesChange}
            className="mt-1 block w-full text-sm text-charcoal/70 file:mr-3 file:rounded-card file:border-0 file:bg-charcoal file:px-3 file:py-2 file:text-xs file:font-medium file:text-white hover:file:bg-charcoal/90"
          />
          <p className="mt-1 text-xs text-charcoal/50">
            Selected: {imageCount} / 10
          </p>
        </div>

        <button
          type="submit"
          className="rounded-card bg-emerald text-white px-5 py-2.5 text-sm font-medium"
        >
          Create property (draft)
        </button>
      </form>
    </div>
  );
}
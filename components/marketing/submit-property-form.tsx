"use client";

import { useActionState, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { submitPropertyInquiry, type InquiryState } from "@/lib/inquiries/actions";

const INITIAL: InquiryState = { ok: false };
const field =
  "mt-1 w-full rounded-lg border border-charcoal/15 bg-white px-3 py-2.5 text-sm text-charcoal outline-none focus:border-emerald focus:ring-2 focus:ring-emerald/20";

export function SubmitPropertyForm() {
  const [state, action, pending] = useActionState(submitPropertyInquiry, INITIAL);
  const [offerType, setOfferType] = useState<"sell" | "lease">("sell");

  if (state.ok) {
    return (
      <div className="rounded-card border border-charcoal/10 bg-white p-10 text-center">
        <CheckCircle2 className="mx-auto h-12 w-12 text-emerald" />
        <h2 className="mt-4 font-display text-2xl font-semibold text-charcoal">Thank you</h2>
        <p className="mt-2 text-charcoal/60">
          Our team has your details and will contact you shortly.
        </p>
      </div>
    );
  }

  return (
    <form action={action} className="space-y-5 rounded-card border border-charcoal/10 bg-white p-8">
      {/* Honeypot */}
      <input type="text" name="website" tabIndex={-1} autoComplete="off" className="hidden" />
      <input type="hidden" name="offerType" value={offerType} />

      <div className="grid gap-5 sm:grid-cols-2">
        <label className="block text-sm font-medium text-charcoal">
          Full name
          <input name="name" required className={field} />
        </label>
        <label className="block text-sm font-medium text-charcoal">
          Phone number
          <input name="phone" type="tel" required className={field} />
        </label>
      </div>

      <label className="block text-sm font-medium text-charcoal">
        Email <span className="font-normal text-charcoal/40">(optional)</span>
        <input name="email" type="email" className={field} />
      </label>

      <label className="block text-sm font-medium text-charcoal">
        Property location
        <input name="location" required placeholder="Area and city" className={field} />
      </label>

      <div>
        <p className="text-sm font-medium text-charcoal">You would like to</p>
        <div className="mt-2 flex gap-3">
          {(["sell", "lease"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setOfferType(t)}
              className={`rounded-lg border px-5 py-2 text-sm font-medium capitalize ${
                offerType === t
                  ? "border-emerald bg-emerald text-ivory"
                  : "border-charcoal/15 bg-white text-charcoal"
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      <label className="block text-sm font-medium text-charcoal">
        Anything else we should know <span className="font-normal text-charcoal/40">(optional)</span>
        <textarea name="message" rows={4} className={field} />
      </label>

      {state.error && <p className="text-sm text-red-600">{state.error}</p>}

      <Button type="submit" size="lg" disabled={pending} className="w-full bg-emerald text-ivory hover:bg-emerald/90">
        {pending ? "Sending..." : "Send to our team"}
      </Button>
      <p className="text-center text-xs text-charcoal/40">
        We&apos;ll contact you to discuss details and request photos.
      </p>
    </form>
  );
}
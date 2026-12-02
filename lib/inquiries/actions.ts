"use server";

import { prisma } from "@/lib/db";

export type InquiryState = { ok: boolean; error?: string };

export async function submitPropertyInquiry(
  _prev: InquiryState,
  formData: FormData
): Promise<InquiryState> {
  // Honeypot: real users never fill this in.
  if (String(formData.get("website") ?? "").length > 0) return { ok: true };

  const name = String(formData.get("name") ?? "").trim();
  const phone = String(formData.get("phone") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim();
  const location = String(formData.get("location") ?? "").trim();
  const offerType = String(formData.get("offerType") ?? "sell");
  const message = String(formData.get("message") ?? "").trim();

  if (!name || !phone || !location) {
    return { ok: false, error: "Please provide your name, phone number and the property location." };
  }
  if (email && !/^\S+@\S+\.\S+$/.test(email)) {
    return { ok: false, error: "That email address doesn't look right." };
  }
  if (offerType !== "sell" && offerType !== "lease") {
    return { ok: false, error: "Please choose sell or lease." };
  }

  const adminEmail = process.env.ADMIN_EMAIL;
  if (!adminEmail) {
    return { ok: false, error: "We couldn't submit this right now. Please try again later." };
  }

  try {
    await prisma.emailOutbox.create({
      data: {
        toEmail: adminEmail,
        template: "property_inquiry",
        payload: { name, phone, email, location, offerType, message },
      },
    });
  } catch {
    return { ok: false, error: "We couldn't submit this right now. Please try again." };
  }

  return { ok: true };
}
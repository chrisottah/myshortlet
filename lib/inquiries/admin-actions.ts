"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireRole } from "@/lib/auth/guards";

export async function setInquiryStatus(
  id: string,
  status: "received" | "contacted" | "closed",
  _formData: FormData
) {
  const admin = await requireRole("admin");
  await prisma.propertyInquiry.update({
    where: { id },
    data: { status, handledById: admin.id, handledAt: new Date() },
  });
  revalidatePath("/admin/inquiries");
}
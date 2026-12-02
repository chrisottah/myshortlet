"use server";

import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { propertyService } from "@/lib/services/property-service";
import { adminService } from "@/lib/services/admin-service";
import { investmentService } from "@/lib/services/investment-service";
import type { AdminUser } from "@/lib/types";
import { prisma } from "@/lib/db";

async function requireAdmin(): Promise<AdminUser> {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") {
    redirect("/login");
  }
  return user as AdminUser;
}

export async function startReview(propertyId: string) {
  const admin = await requireAdmin();

  const property = await propertyService.getById(propertyId);
  if (!property) {
    redirect("/admin/properties?error=Property%20not%20found");
  }

  if (property.status === "submitted") {
    await propertyService.updateStatus(propertyId, "under_review");
    adminService.logAction({
      actorId: admin.id,
      actorRole: "admin",
      action: "property.review_started",
      targetType: "property",
      targetId: propertyId,
    });
  }

  redirect(`/admin/properties/${propertyId}`);
}

export async function approveProperty(propertyId: string, formData: FormData) {
  const admin = await requireAdmin();
  const note = String(formData.get("note") ?? "").trim();

  const property = await propertyService.getById(propertyId);
  if (!property) {
    redirect("/admin/properties?error=Property%20not%20found");
  }

  await propertyService.updateStatus(
    propertyId,
    "approved",
    note ? { note, byAdminId: admin.id } : undefined
  );

  adminService.logAction({
    actorId: admin.id,
    actorRole: "admin",
    action: "property.approved",
    targetType: "property",
    targetId: propertyId,
    metadata: note ? { note } : undefined,
  });

  redirect(`/admin/properties/${propertyId}?success=Property%20approved`);
}

export async function requestChanges(propertyId: string, formData: FormData) {
  const admin = await requireAdmin();
  const note = String(formData.get("note") ?? "").trim();

  if (!note) {
    redirect(`/admin/properties/${propertyId}?error=A%20note%20is%20required`);
  }

  const property = await propertyService.getById(propertyId);
  if (!property) {
    redirect("/admin/properties?error=Property%20not%20found");
  }

  await propertyService.updateStatus(propertyId, "changes_requested", {
    note,
    byAdminId: admin.id,
  });

  adminService.logAction({
    actorId: admin.id,
    actorRole: "admin",
    action: "property.changes_requested",
    targetType: "property",
    targetId: propertyId,
    metadata: { note },
  });

  redirect(`/admin/properties?success=Changes%20requested`);
}

export async function rejectProperty(propertyId: string, formData: FormData) {
  const admin = await requireAdmin();
  const note = String(formData.get("note") ?? "").trim();

  if (!note) {
    redirect(`/admin/properties/${propertyId}?error=A%20reason%20is%20required`);
  }

  const property = await propertyService.getById(propertyId);
  if (!property) {
    redirect("/admin/properties?error=Property%20not%20found");
  }

  await propertyService.updateStatus(propertyId, "rejected", {
    note,
    byAdminId: admin.id,
  });

  adminService.logAction({
    actorId: admin.id,
    actorRole: "admin",
    action: "property.rejected",
    targetType: "property",
    targetId: propertyId,
    metadata: { note },
  });

  redirect(`/admin/properties?success=Property%20rejected`);
}

export async function createOpportunityForProperty(
  propertyId: string,
  formData: FormData
) {
  const admin = await requireAdmin();

  const property = await propertyService.getById(propertyId);
  if (!property) {
    redirect("/admin/properties?error=Property%20not%20found");
  }
  if (property.status !== "approved") {
    redirect(`/admin/properties?error=Property%20must%20be%20approved%20first`);
  }

  // Tier is inherited from the property, not set here.
  const dbProperty = await prisma.property.findUniqueOrThrow({
    where: { id: propertyId },
    select: { tier: true },
  });
  if (!dbProperty.tier) {
    redirect(
      `/admin/properties/${propertyId}/list?error=Property%20has%20no%20tier.%20Set%20it%20via%20Add%20Property%20or%20edit%20the%20property%20first.`
    );
  }
  const propertyClass = await prisma.propertyClass.findUniqueOrThrow({
    where: { tier: dbProperty.tier },
  });

  const title = String(formData.get("title") ?? "").trim();
  const summary = String(formData.get("summary") ?? "").trim();
  const maxInvestmentRaw = formData.get("maxInvestment");
  const maxInvestment = maxInvestmentRaw
    ? Number(maxInvestmentRaw)
    : undefined;
  const openDate = String(formData.get("openDate") ?? "");
  const closeDate = String(formData.get("closeDate") ?? "");

  if (!title || !summary || !openDate || !closeDate) {
    redirect(
      `/admin/properties/${propertyId}/list?error=Please%20fill%20in%20all%20fields`
    );
  }

  // Min investment comes from the property's tier, not from the form.
  const minInvestment = Number(propertyClass.minInvestmentKobo) / 100;

  try {
    const opportunity = await investmentService.createOpportunity({
      propertyId,
      title,
      summary,
      minInvestment,
      maxInvestment,
      openDate: new Date(openDate).toISOString(),
      closeDate: new Date(closeDate).toISOString(),
    });

    await propertyService.updateStatus(propertyId, "live");

    adminService.logAction({
      actorId: admin.id,
      actorRole: "admin",
      action: "opportunity.created",
      targetType: "property",
      targetId: propertyId,
      metadata: {
        opportunityId: opportunity.id,
        tier: dbProperty.tier,
        minInvestment,
      },
    });
  } catch {
    redirect(
      `/admin/properties/${propertyId}/list?error=Could%20not%20create%20opportunity`
    );
  }

  redirect(`/admin/properties?success=Opportunity%20listed`);
}

export async function approveEarlyExitAction(requestId: string) {
  const admin = await requireAdmin();
  const { earlyExitService } = await import("@/lib/services/early-exit-service");
  try {
    await earlyExitService.approveEarlyExit(requestId, admin.id);
  } catch (err) {
    redirect(`/admin/early-exits?error=${encodeURIComponent(err instanceof Error ? err.message : "Approval failed")}`);
  }
  redirect("/admin/early-exits?success=Approved");
}

export async function rejectEarlyExitAction(requestId: string, formData: FormData) {
  const admin = await requireAdmin();
  const reason = String(formData.get("reason") ?? "").trim();
  if (!reason) {
    redirect(`/admin/early-exits/${requestId}?error=Reason+is+required`);
  }
  const { earlyExitService } = await import("@/lib/services/early-exit-service");
  try {
    await earlyExitService.rejectEarlyExit(requestId, admin.id, reason);
  } catch (err) {
    redirect(`/admin/early-exits?error=${encodeURIComponent(err instanceof Error ? err.message : "Rejection failed")}`);
  }
  redirect("/admin/early-exits?success=Rejected");
}

export async function closeAndRefundAction(opportunityId: string) {
  const admin = await requireAdmin();
  const { investmentService } = await import("@/lib/services/investment-service");
  try {
    const result = await investmentService.closeAndRefundOpportunity(opportunityId, admin.id);
    redirect(`/admin/properties?success=${encodeURIComponent(`Closed; ${result.refunded} investment(s) refunded`)}`);
  } catch (err) {
    redirect(`/admin/properties?error=${encodeURIComponent(err instanceof Error ? err.message : "Close failed")}`);
  }
}

// ---------------------------------------------------------------------------
// B4.3: deposit and withdrawal queues. Admin clicks from /admin/deposits or
// /admin/withdrawals. Services are idempotent; concurrent admin clicks are safe.
// ---------------------------------------------------------------------------

export async function confirmDepositAction(depositId: string) {
  const admin = await requireAdmin();
  const { paymentService } = await import("@/lib/services/payment-service");
  try {
    await paymentService.confirmDeposit(depositId, admin.id);
  } catch (err) {
    redirect(
      `/admin/deposits?error=${encodeURIComponent(
        err instanceof Error ? err.message : "Confirm failed"
      )}`
    );
  }
  redirect("/admin/deposits?success=Deposit+confirmed");
}

export async function rejectDepositAction(depositId: string) {
  const admin = await requireAdmin();
  const { paymentService } = await import("@/lib/services/payment-service");
  try {
    await paymentService.rejectDeposit(depositId, admin.id);
  } catch (err) {
    redirect(
      `/admin/deposits?error=${encodeURIComponent(
        err instanceof Error ? err.message : "Reject failed"
      )}`
    );
  }
  redirect("/admin/deposits?success=Deposit+rejected");
}

export async function completeWithdrawalAction(withdrawalId: string) {
  const admin = await requireAdmin();
  const { withdrawalService } = await import(
    "@/lib/services/withdrawal-service"
  );
  try {
    await withdrawalService.completeWithdrawal(withdrawalId, admin.id);
  } catch (err) {
    redirect(
      `/admin/withdrawals?error=${encodeURIComponent(
        err instanceof Error ? err.message : "Complete failed"
      )}`
    );
  }
  redirect("/admin/withdrawals?success=Withdrawal+completed");
}

export async function rejectWithdrawalAction(
  withdrawalId: string,
  formData: FormData
) {
  const admin = await requireAdmin();
  const reason = String(formData.get("reason") ?? "").trim();
  const { withdrawalService } = await import(
    "@/lib/services/withdrawal-service"
  );
  try {
    await withdrawalService.rejectWithdrawal(
      withdrawalId,
      admin.id,
      reason || undefined
    );
  } catch (err) {
    redirect(
      `/admin/withdrawals?error=${encodeURIComponent(
        err instanceof Error ? err.message : "Reject failed"
      )}`
    );
  }
  redirect("/admin/withdrawals?success=Withdrawal+rejected");
}
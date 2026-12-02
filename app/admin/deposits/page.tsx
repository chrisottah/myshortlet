import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { paymentService } from "@/lib/services/payment-service";
import { AdminDepositsQueueClient } from "@/components/admin/deposits-queue-client";

export default async function AdminDepositsPage() {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") redirect("/login");

  const pending = await paymentService.getPending();
  const all = await paymentService.getAll();
  const recent = all.filter((d) => d.status !== "pending").slice(0, 20);

  return <AdminDepositsQueueClient pending={pending} recent={recent} />;
}
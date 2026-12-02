import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { withdrawalService } from "@/lib/services/withdrawal-service";
import { AdminWithdrawalsQueueClient } from "@/components/admin/withdrawals-queue-client";

export default async function AdminWithdrawalsPage() {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") redirect("/login");

  const pending = await withdrawalService.getPending();
  const all = await withdrawalService.getAll();
  const recent = all
    .filter((w) => w.status === "completed" || w.status === "rejected")
    .slice(0, 20);

  return <AdminWithdrawalsQueueClient pending={pending} recent={recent} />;
}
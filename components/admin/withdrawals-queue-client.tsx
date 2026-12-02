"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, XCircle, Clock } from "lucide-react";
import { formatDate } from "@/lib/format";
import { formatCurrencyKobo } from "@/lib/money";
import {
  completeWithdrawalAction,
  rejectWithdrawalAction,
} from "@/lib/admin/actions";
import type { Withdrawal } from "@prisma/client";

function Banner() {
  const params = useSearchParams();
  const error = params.get("error");
  const success = params.get("success");
  if (!error && !success) return null;
  return (
    <div
      className={`rounded-card px-4 py-3 text-sm flex items-center gap-2 mb-6 ${
        error ? "bg-red-50 text-red-700" : "bg-emerald/10 text-emerald"
      }`}
    >
      {error ? <XCircle size={16} /> : <CheckCircle2 size={16} />}
      {error ?? success}
    </div>
  );
}

function destinationLabel(w: Withdrawal): string {
  const snap = w.destinationSnapshot as
    | { bankName?: string; walletAddress?: string; asset?: string }
    | null;
  if (w.method === "crypto") {
    return `${snap?.asset ?? "Crypto"} · ${snap?.walletAddress ?? "—"}`;
  }
  return snap?.bankName ?? "Bank transfer";
}

function WithdrawalRow({ withdrawal }: { withdrawal: Withdrawal }) {
  return (
    <div className="rounded-card border border-charcoal/10 bg-white p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-medium text-charcoal">
            {formatCurrencyKobo(withdrawal.amountKobo)}{" "}
            <span className="text-sm font-normal text-charcoal/50">
              · {withdrawal.method === "crypto" ? "Crypto" : "Bank transfer"}
            </span>
          </p>
          <p className="mt-1 truncate text-sm text-charcoal/60">
            To: {destinationLabel(withdrawal)}
          </p>
          <p className="mt-1 text-xs text-charcoal/40">
            User {withdrawal.userId.slice(0, 10)}… · Requested{" "}
            {formatDate(withdrawal.createdAt.toISOString())}
          </p>
          {withdrawal.status !== "requested" && (
            <p className="mt-1 text-xs text-charcoal/50 capitalize">
              Status: {withdrawal.status}
            </p>
          )}
        </div>
        <div className="flex flex-col items-end gap-2">
          <div className="flex gap-2">
            <form
              action={rejectWithdrawalAction.bind(null, withdrawal.id)}
              className="flex gap-2"
            >
              <input
                type="text"
                name="reason"
                placeholder="Reason (optional)"
                className="rounded-card border border-charcoal/20 px-2 py-1.5 text-xs"
              />
              <button
                type="submit"
                className="rounded-card border border-charcoal/20 bg-white px-3 py-1.5 text-xs font-medium text-charcoal"
              >
                Reject
              </button>
            </form>
            <form action={completeWithdrawalAction.bind(null, withdrawal.id)}>
              <button
                type="submit"
                className="rounded-card bg-emerald text-white px-3 py-1.5 text-xs font-medium"
              >
                Complete
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}

export function AdminWithdrawalsQueueClient({
  pending,
  recent,
}: {
  pending: Withdrawal[];
  recent: Withdrawal[];
}) {
  return (
    <div className="space-y-8 max-w-4xl">
      <div>
        <h1 className="font-display text-2xl text-charcoal">Withdrawal Queue</h1>
        <p className="text-charcoal/60 text-sm mt-1">
          {pending.length} withdrawal{pending.length === 1 ? "" : "s"} awaiting processing.
        </p>
      </div>

      <Suspense fallback={null}>
        <Banner />
      </Suspense>

      {pending.length === 0 ? (
        <div className="rounded-card border border-charcoal/10 bg-white p-10 text-center">
          <Clock className="mx-auto text-charcoal/30 mb-3" size={28} />
          <p className="text-charcoal/60 text-sm">No withdrawals waiting on processing.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {pending.map((w) => (
            <WithdrawalRow key={w.id} withdrawal={w} />
          ))}
        </div>
      )}

      {recent.length > 0 && (
        <div>
          <h2 className="font-display text-lg text-charcoal mb-3">Recent Activity</h2>
          <div className="space-y-3">
            {recent.map((w) => (
              <div
                key={w.id}
                className="rounded-card border border-charcoal/10 bg-ivory-muted/50 p-4 flex items-center justify-between"
              >
                <div>
                  <p className="text-sm text-charcoal">
                    {formatCurrencyKobo(w.amountKobo)}{" "}
                    <span className="text-charcoal/50">
                      · {w.method === "crypto" ? "Crypto" : "Bank transfer"}
                    </span>
                  </p>
                  <p className="text-xs text-charcoal/50">
                    {formatDate(w.updatedAt.toISOString())}
                  </p>
                </div>
                <span
                  className={`text-xs px-2 py-1 rounded-full capitalize ${
                    w.status === "completed"
                      ? "bg-emerald/10 text-emerald"
                      : "bg-charcoal/10 text-charcoal/60"
                  }`}
                >
                  {w.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
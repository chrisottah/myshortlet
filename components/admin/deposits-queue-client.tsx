"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, XCircle, Clock, AlertTriangle } from "lucide-react";
import { formatDate } from "@/lib/format";
import { formatCurrencyKobo } from "@/lib/money";
import {
  confirmDepositAction,
  rejectDepositAction,
} from "@/lib/admin/actions";
import type { Deposit } from "@prisma/client";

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

function isExpired(d: Deposit): boolean {
  return d.expiresAt !== null && d.expiresAt.getTime() < Date.now();
}

function DepositRow({ deposit }: { deposit: Deposit }) {
  const expired = isExpired(deposit);
  return (
    <div className="rounded-card border border-charcoal/10 bg-white p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-medium text-charcoal">
            {formatCurrencyKobo(deposit.amountKobo)}{" "}
            <span className="text-sm font-normal text-charcoal/50">
              · {deposit.method === "crypto" ? "Crypto" : "Bank transfer"}
            </span>
          </p>
          <p className="mt-1 text-sm text-charcoal/60">
            User {deposit.userId.slice(0, 10)}…
          </p>
          {deposit.bankReference && (
            <p className="mt-1 text-xs text-charcoal/50">
              Ref: <span className="font-mono">{deposit.bankReference}</span>
            </p>
          )}
          {deposit.cryptoTxHash && (
            <p className="mt-1 break-all text-xs text-charcoal/50">
              Tx: <span className="font-mono">{deposit.cryptoTxHash}</span>
              {deposit.cryptoAsset && ` (${deposit.cryptoAsset}/${deposit.cryptoNetwork})`}
            </p>
          )}
          <p className="mt-1 text-xs text-charcoal/40">
            Submitted {formatDate(deposit.createdAt.toISOString())}
            {deposit.expiresAt && (
              <>
                {" · "}
                {expired
                  ? `Expired ${formatDate(deposit.expiresAt.toISOString())}`
                  : `Expires ${formatDate(deposit.expiresAt.toISOString())}`}
              </>
            )}
          </p>
        </div>
        <div className="flex flex-col items-end gap-2">
          {expired && (
            <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-1 text-xs font-medium text-red-700">
              <AlertTriangle size={12} /> Expired
            </span>
          )}
          <div className="flex gap-2">
            <form action={rejectDepositAction.bind(null, deposit.id)}>
              <button
                type="submit"
                className="rounded-card border border-charcoal/20 bg-white px-3 py-1.5 text-xs font-medium text-charcoal"
              >
                Reject
              </button>
            </form>
            <form action={confirmDepositAction.bind(null, deposit.id)}>
              <button
                type="submit"
                disabled={expired}
                className="rounded-card bg-emerald text-white px-3 py-1.5 text-xs font-medium disabled:opacity-40"
              >
                Confirm
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}

export function AdminDepositsQueueClient({
  pending,
  recent,
}: {
  pending: Deposit[];
  recent: Deposit[];
}) {
  return (
    <div className="space-y-8 max-w-4xl">
      <div>
        <h1 className="font-display text-2xl text-charcoal">Deposit Queue</h1>
        <p className="text-charcoal/60 text-sm mt-1">
          {pending.length} deposit{pending.length === 1 ? "" : "s"} awaiting confirmation.
        </p>
      </div>

      <Suspense fallback={null}>
        <Banner />
      </Suspense>

      {pending.length === 0 ? (
        <div className="rounded-card border border-charcoal/10 bg-white p-10 text-center">
          <Clock className="mx-auto text-charcoal/30 mb-3" size={28} />
          <p className="text-charcoal/60 text-sm">No deposits waiting on confirmation.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {pending.map((d) => (
            <DepositRow key={d.id} deposit={d} />
          ))}
        </div>
      )}

      {recent.length > 0 && (
        <div>
          <h2 className="font-display text-lg text-charcoal mb-3">Recent Activity</h2>
          <div className="space-y-3">
            {recent.map((d) => (
              <div
                key={d.id}
                className="rounded-card border border-charcoal/10 bg-ivory-muted/50 p-4 flex items-center justify-between"
              >
                <div>
                  <p className="text-sm text-charcoal">
                    {formatCurrencyKobo(d.amountKobo)}{" "}
                    <span className="text-charcoal/50">
                      · {d.method === "crypto" ? "Crypto" : "Bank transfer"}
                    </span>
                  </p>
                  <p className="text-xs text-charcoal/50">
                    {d.confirmedAt
                      ? formatDate(d.confirmedAt.toISOString())
                      : formatDate(d.createdAt.toISOString())}
                  </p>
                </div>
                <span
                  className={`text-xs px-2 py-1 rounded-full capitalize ${
                    d.status === "confirmed"
                      ? "bg-emerald/10 text-emerald"
                      : "bg-charcoal/10 text-charcoal/60"
                  }`}
                >
                  {d.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
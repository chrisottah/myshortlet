import { Building2, Wallet } from "lucide-react";
import type { PaymentInstructions } from "@/lib/payments/payment-instructions";

export function PaymentInstructionsCard({
  instructions,
}: {
  instructions: PaymentInstructions;
}) {
  const { bank, crypto } = instructions;
  const hasAnything = bank !== null || crypto.length > 0;

  if (!hasAnything) {
    return (
      <div className="rounded-card border border-charcoal/10 bg-ivory-muted p-4 text-sm text-charcoal/60">
        Deposit instructions are not configured yet. Please contact support
        before sending any funds.
      </div>
    );
  }

  return (
    <div className="rounded-card border border-charcoal/10 bg-white p-5">
      <p className="font-display text-base font-semibold text-charcoal">
        Where to send your deposit
      </p>
      <p className="mt-1 text-xs text-charcoal/50">
        Submit the deposit form below, then transfer to one of these destinations.
        Reference your submission so we can match it.
      </p>

      {bank && (
        <div className="mt-4 rounded-lg border border-charcoal/10 bg-ivory-muted/50 p-4">
          <div className="flex items-center gap-2 text-sm font-medium text-charcoal">
            <Building2 className="h-4 w-4" /> Bank transfer
          </div>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-charcoal/50">Bank</dt>
            <dd className="text-charcoal">{bank.bankName}</dd>
            <dt className="text-charcoal/50">Account</dt>
            <dd className="font-mono text-charcoal">{bank.accountNumber}</dd>
            <dt className="text-charcoal/50">Name</dt>
            <dd className="text-charcoal">{bank.accountName}</dd>
          </dl>
        </div>
      )}

      {crypto.length > 0 && (
        <div className="mt-3 rounded-lg border border-charcoal/10 bg-ivory-muted/50 p-4">
          <div className="flex items-center gap-2 text-sm font-medium text-charcoal">
            <Wallet className="h-4 w-4" /> Crypto
          </div>
          <ul className="mt-2 space-y-2 text-sm">
            {crypto.map((c) => (
              <li key={`${c.asset}-${c.network}`}>
                <span className="font-medium text-charcoal">
                  {c.asset} ({c.network})
                </span>
                <span className="ml-2 break-all font-mono text-xs text-charcoal/70">
                  {c.address}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
// lib/payments/provider.ts
// Payment provider abstraction. Both providers today are "manual" stubs —
// no external API calls. When a real gateway (Paystack, Flutterwave, Onfido
// for KYC, etc.) is wired in, only this file changes.
//
// Interface is deliberately small: confirm a deposit, initiate a payout.
// Fee math, ledger posting, expiry, idempotency — all live in the service
// layer, not here.
//
// IMPORTANT for future integrators: the manual providers never fail. That's
// because the admin's click IS the verification (they've checked the bank
// statement / blockchain explorer manually). When a real provider arrives:
//   1. Provider calls become async network requests that can timeout.
//   2. "Payout sent but response lost" becomes possible — needs a saga/outbox
//      pattern: store an intent row, call provider, reconcile from provider
//      webhooks. The current withIdempotency wrapper cannot cover that alone
//      (a provider call inside the tx has no rollback).
//   3. Keep the interface stable. Services should not change.

export interface DepositConfirmInput {
  depositId: string;
  amountKobo: bigint;
  method: "bank_transfer" | "crypto";
  reference: string;
}

export interface WithdrawalPayoutInput {
  withdrawalId: string;
  amountKobo: bigint;
  feeKobo: bigint;
  method: "bank_transfer" | "crypto";
  destination: Record<string, unknown> | null;
}

export interface ProviderResult {
  success: boolean;
  /** Provider's own reference for this operation. Stored on the row. */
  providerRef: string;
  /** Only set when success === false. */
  error?: string;
}

export interface PaymentProvider {
  name: string;
  confirmDeposit(input: DepositConfirmInput): Promise<ProviderResult>;
  payoutWithdrawal(input: WithdrawalPayoutInput): Promise<ProviderResult>;
}

class ManualBankProvider implements PaymentProvider {
  name = "manual-bank";

  async confirmDeposit(input: DepositConfirmInput): Promise<ProviderResult> {
    // The admin clicked Confirm — that IS the bank-statement verification.
    return {
      success: true,
      providerRef: `manual-bank:deposit:${input.depositId}`,
    };
  }

  async payoutWithdrawal(
    input: WithdrawalPayoutInput
  ): Promise<ProviderResult> {
    // The admin has already transferred the money externally; clicking
    // Complete records that. Real provider: POST to bank transfer API here.
    return {
      success: true,
      providerRef: `manual-bank:withdrawal:${input.withdrawalId}`,
    };
  }
}

class ManualCryptoProvider implements PaymentProvider {
  name = "manual-crypto";

  async confirmDeposit(input: DepositConfirmInput): Promise<ProviderResult> {
    // Real provider: verify txHash on-chain. Today: admin eyeballs it.
    return {
      success: true,
      providerRef: `manual-crypto:deposit:${input.depositId}`,
    };
  }

  async payoutWithdrawal(
    input: WithdrawalPayoutInput
  ): Promise<ProviderResult> {
    // Real provider: broadcast the transaction, capture txHash. Today:
    // admin does it from their wallet app.
    return {
      success: true,
      providerRef: `manual-crypto:withdrawal:${input.withdrawalId}`,
    };
  }
}

const PROVIDERS: Record<"bank_transfer" | "crypto", PaymentProvider> = {
  bank_transfer: new ManualBankProvider(),
  crypto: new ManualCryptoProvider(),
};

export function getPaymentProvider(
  method: "bank_transfer" | "crypto"
): PaymentProvider {
  return PROVIDERS[method];
}
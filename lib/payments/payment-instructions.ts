// lib/payments/payment-instructions.ts
// Where users send money for a deposit. Config lives in SystemConfig:
//   payments.bankAccount    { bankName, accountNumber, accountName }
//   payments.cryptoWallets  [{ asset, network, address }, ...]
//
// Missing/invalid config returns null / empty array. The wallet page shows a
// "contact support" fallback. Config is edited via SQL now, via /admin/config
// once that ships in B6.

import { getConfigValue } from "@/lib/config/server-config";

export type CryptoAsset = "USDT" | "USDC" | "BTC" | "ETH";

export interface BankAccountInfo {
  bankName: string;
  accountNumber: string;
  accountName: string;
}

export interface CryptoWalletInfo {
  asset: CryptoAsset;
  network: string;
  address: string;
}

export interface PaymentInstructions {
  bank: BankAccountInfo | null;
  crypto: CryptoWalletInfo[];
}

const VALID_ASSETS: ReadonlySet<string> = new Set([
  "USDT",
  "USDC",
  "BTC",
  "ETH",
]);

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

function isBankInfo(v: unknown): v is BankAccountInfo {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return (
    isNonEmptyString(o.bankName) &&
    isNonEmptyString(o.accountNumber) &&
    isNonEmptyString(o.accountName)
  );
}

function isCryptoWallet(v: unknown): v is CryptoWalletInfo {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return (
    isNonEmptyString(o.asset) &&
    VALID_ASSETS.has(o.asset) &&
    isNonEmptyString(o.network) &&
    isNonEmptyString(o.address)
  );
}

export async function getPaymentInstructions(): Promise<PaymentInstructions> {
  const [bankRaw, cryptoRaw] = await Promise.all([
    getConfigValue<unknown>("payments.bankAccount"),
    getConfigValue<unknown>("payments.cryptoWallets"),
  ]);

  const bank = isBankInfo(bankRaw) ? bankRaw : null;
  const crypto = Array.isArray(cryptoRaw)
    ? cryptoRaw.filter(isCryptoWallet)
    : [];

  return { bank, crypto };
}
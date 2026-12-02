import { describe, it, expect } from "vitest";
import {
  getPaymentProvider,
  type DepositConfirmInput,
  type WithdrawalPayoutInput,
} from "@/lib/payments/provider";

const DEPOSIT: DepositConfirmInput = {
  depositId: "dep_test",
  amountKobo: 500_000n,
  method: "bank_transfer",
  reference: "REF123",
};

const WITHDRAWAL: WithdrawalPayoutInput = {
  withdrawalId: "wd_test",
  amountKobo: 500_000n,
  feeKobo: 5_000n,
  method: "bank_transfer",
  destination: { bankName: "GTB" },
};

describe("payment provider — manual stubs", () => {
  it("bank provider confirms a deposit", async () => {
    const p = getPaymentProvider("bank_transfer");
    expect(p.name).toBe("manual-bank");
    const r = await p.confirmDeposit(DEPOSIT);
    expect(r.success).toBe(true);
    expect(r.providerRef).toBe("manual-bank:deposit:dep_test");
  });

  it("bank provider pays out a withdrawal", async () => {
    const p = getPaymentProvider("bank_transfer");
    const r = await p.payoutWithdrawal(WITHDRAWAL);
    expect(r.success).toBe(true);
    expect(r.providerRef).toBe("manual-bank:withdrawal:wd_test");
  });

  it("crypto provider confirms a deposit", async () => {
    const p = getPaymentProvider("crypto");
    expect(p.name).toBe("manual-crypto");
    const r = await p.confirmDeposit({ ...DEPOSIT, method: "crypto" });
    expect(r.success).toBe(true);
    expect(r.providerRef).toBe("manual-crypto:deposit:dep_test");
  });

  it("crypto provider pays out a withdrawal", async () => {
    const p = getPaymentProvider("crypto");
    const r = await p.payoutWithdrawal({ ...WITHDRAWAL, method: "crypto" });
    expect(r.success).toBe(true);
    expect(r.providerRef).toBe("manual-crypto:withdrawal:wd_test");
  });
});
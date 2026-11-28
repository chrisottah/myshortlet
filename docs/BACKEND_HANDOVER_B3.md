**Yes — start a new chat.** This one is deep into its context window, and continuing risks exactly the problem the original handover doc warned about: the AI forgetting earlier decisions and "guessing, which has caused rework before."

But we shouldn't restart without a handover. I've written one below. Save it as a file in the repo, commit it, and start the new chat with **that file's raw URL** (not a paste — the file is the source of truth).

## Recommended workflow

1. Copy the handover below into `docs/BACKEND_HANDOVER_B3.md` in your repo.
2. Commit and push it.
3. Start a new chat with just this prompt:

> Read this file and continue the MyShortlet backend build from B4: `https://raw.githubusercontent.com/chrisottah/myshortlet/main/docs/BACKEND_HANDOVER_B3.md`
>
> The original handover doc (`MyShortlet — Backend Build Handover Prompt`) is the spec; this file records what's been implemented and the decisions made since. Start by checking `git log --oneline -5` and `git tag` to confirm you're at `b3.3-green`. Then pick up B4.

That way, the new chat has:
- The spec (original handover doc)
- The current state (this file)
- The actual code (the repo, via blob URLs)
- The tag history (to confirm nothing's out of sync)

No information can get lost in a chat handover if the file is committed — worst case the new chat re-reads from the repo.

---

## Save this as `docs/BACKEND_HANDOVER_B3.md`

```markdown
# MyShortlet Backend — Handover at b3.3-green

**Status:** B0 through B3.3 complete. Committed and tagged. 37/37 tests, clean build at 35 routes.
**Date:** 28 November 2026
**Tags on `origin/main`:** `b2-green`, `b3.1-green`, `b3.2-green`, `b3.3-green`
**Latest commit:** `c1b9edb` (B3.3)

Read the original handover document first (`MyShortlet — Backend Build Handover Prompt`). It is the spec. This file records what's been implemented and the decisions made during the build — read it second.

---

## 1. Where we are in the plan

| Chunk | Status | Tag |
|---|---|---|
| B0 — Foundation (schema, seed, auth, audit, idempotency) | Done | `b2-green` |
| B0.5 — Ledger + wallet | Done | `b2-green` |
| B1 — Transactions read-model | Done | `b2-green` |
| B2 — Properties + opportunities from Postgres | Done | `b2-green` |
| B3.1 — `investmentService` + `createInvestment` | Done | `b3.1-green` |
| B3.2 — Maturity job, accrual, reinvest | Done | `b3.2-green` |
| B3.3 — Early exit (gated), close-and-refund | Done | `b3.3-green` |
| **B4 — Payments (deposit/withdrawal queues, crypto, rate locks)** | **Next** | |
| B5 — Identity + comms (KYC, email pages, password reset, consents) | | |
| B6 — Admin completion (queues, config, reconciliation) | | |
| B7 — Frontend corrections (§9) | | |
| B8 — Hardening + VPS deploy | | |

---

## 2. Environment

- **Node 24.20.0**, npm, macOS locally.
- **Postgres 16** in Docker (OrbStack) on `localhost:5432`, container `myshortlet-pg`, volume `myshortlet-pgdata`. Schema: `myshortlet` DB, user `myshortlet`, password `myshortlet_dev`.
- **VPS provisioned** (Ubuntu 24.04, 2 vCPU / 4 GB / 60 GB, IP `69.197.145.3:10022`). Not yet deployed. Deploy target at B8.
- **Prisma 6.19.3** (pinned to 6 — not 7). `package.json` has `"prisma": { "seed": "tsx prisma/seed.ts" }` block.
- **Vitest 5.1.2**, `fileParallelism: false` (test files run sequentially because they share the DB).
- **Object storage:** not yet. R2 planned at B7/B8. Photos still served from `public/` paths in seed data.
- **Auth:** hand-rolled DB sessions (opaque session id in httpOnly cookie), argon2id password hashing. No Better Auth / Auth.js — the `Session` table, `createSessionForUser`, `getCurrentUser`, `getCurrentUserFull`, `destroySession`, `requireRole`, `requireUser` are the whole auth layer.

### Env vars required

```
DATABASE_URL="postgresql://myshortlet:myshortlet_dev@localhost:5432/myshortlet"
ENCRYPTION_KEY="<64 hex chars>"      # AES-256-GCM for bank account numbers
ADMIN_EMAIL="..."                     # for SEED_MODE=reference
ADMIN_PASSWORD="..."                  # for SEED_MODE=reference
APP_URL="http://localhost:3000"       # used in password-reset / verify-email links
ALLOW_DEMO_LOGIN="true"               # only on local / staging
JOB_SECRET="<64 hex chars>"           # auth header for /api/jobs/* endpoints
```

### Run gate (every chunk)

```bash
npm test && npm run build
```

Do NOT commit unless both are green.

---

## 3. Architecture decisions made

### Money is BigInt kobo everywhere in the backend

- **DB columns** — `BigInt` for kobo amounts (`principalKobo`, `amountKobo`, `availableBalance`, …), `Decimal` for crypto amounts and rates.
- **Services** — return the frontend `Investment` / `Property` / `Opportunity` types with **naira `number`**, via adapters (`invToFrontend`, `oppToFrontend`, `toFrontend`). The adapter does `koboToNaira` / `nairaToKobo` at the boundary.
- **`lib/money.ts`** — the only place that converts: `nairaToKobo(n)`, `koboToNaira(b)`, `formatCurrencyKobo(b)`, `formatCurrencyNaira(n)`.
- **Frontend types** — still naira `number` for B2-compat. B7 will migrate them.
- **Never** use `Number` on a BigInt in production code (only in adapter output).

### Ledger

- **`LedgerEntry.amountKobo` is signed**: `+` credit, `-` debit. Invariant: sum = 0 per transaction.
- **`lib/ledger/post.ts`** — `postLedgerTransaction(tx, opts)` is the **only** function that writes money. All money movements go through it.
  - Resolves account IDs on demand via `ensureAccount`.
  - Writes one `LedgerTransaction` + N `LedgerEntry` rows.
  - **Updates the cached `Wallet` balances in the same transaction** — this is why "wallet cached = sum of ledger entries" holds by construction.
  - Rejects unbalanced transactions.
- **`lib/ledger/accounts.ts`** — canonical account codes:
  - Per-user (liability): `wallet.available`, `wallet.invested`, `wallet.earnings`, `wallet.held`.
  - Platform: `deposits.designated` (asset), `payouts` (asset), `accrued.liability` (liability), `fees` (revenue).
  - `@@unique([code, userId])` on `LedgerAccount` — one `wallet.available` row per user, one `deposits.designated` row total (`userId = null`).

### Idempotency

- **`lib/idempotency.ts`** — `withIdempotency({ scope, key, userId }, fn)`.
- **Concurrency primitive:** the unique constraint on `IdempotencyKey.key`. Two parallel calls race to `create`; the loser catches `P2002`, re-reads, and returns the cached result or fails with `IdempotencyInFlight`.
- **Lifecycle:** `in_flight` claim → `done` result. On `fn` throw, the claim is released so a retry re-runs.
- **Every money action is idempotent:** `deposit.confirm:<depositId>`, `investment.create:<key>`, `maturity.payout:<investmentId>`, `investment.withdraw:<investmentId>`, `investment.reinvest:<investmentId>`, `earlyexit.request:<investmentId>`, `earlyexit.approve:<requestId>`, `opportunity.close-and-refund:<opportunityId>`.
- **Caller rule:** if the wrapped function is called twice with the same key, the **second call returns the cached result**, NOT a re-execution. Tests that assert "no double effect" must check **wallet balances unchanged**, not `fn` return values.

### Audit

- **`lib/audit/log.ts`** — two functions:
  - `writeAudit(input)` — best-effort, catches its own errors, never throws. For admin actions that aren't money.
  - `writeAuditInTx(tx, input)` — inside the caller's transaction. For money actions that must not commit without an audit row.
- **`AuditLog` is append-only.** No update / delete functions exported.
- **`before` / `after` are JSON**, or omitted.

### Auth

- **Session cookie is an opaque session id** (64 hex chars), httpOnly, secure in prod, sameSite=lax. **Never contains user data.**
- **`lib/auth/session.ts`** — `createSessionForUser(userId)`, `getCurrentUser(): Promise<SessionUser | null>`, `getCurrentUserFull(): Promise<PrismaUserFull | null>`, `destroySession()`, `revokeAllSessionsForUser(userId)`.
  - `SessionUser` = `{ id, email, firstName, lastName, role, emailVerified, onboardingComplete }`. Thin, for guards and navbar.
  - `getCurrentUserFull` = full Prisma row with `investorProfile`, `partnerProfile`, `adminProfile`, `wallets`, `bankAccounts`, `cryptoAddresses`. For pages needing profile fields.
- **`lib/auth/guards.ts`** — `requireUser()`, `requireRole(...roles)`, `assertOwnership(userId, session)`. Every server action and dashboard page uses one of these.
- **`lib/auth/adapters.ts`** — `toFrontendInvestor`, `toFrontendOwner`, `toFrontendAdmin` for the layout/admin pages that need frontend `User` union shapes.
- **`lib/auth/password.ts`** — argon2id, `hashPassword`, `verifyPassword`, `checkPasswordPolicy` (min 10, mixed case, digit).
- **`proxy.ts`** (root) — Next 16 renamed `middleware.ts` → `proxy.ts`. Guards `/dashboard`, `/partner/dashboard`, `/admin` by **cookie presence** only; real auth is in the page's `requireRole()` call.
- **`ALLOW_DEMO_LOGIN="true"`** unlocks the demo login buttons on `/login`. Only staging / local. Production = unset.
- **Bank account numbers encrypted at rest** — `lib/crypto/encrypt.ts` (AES-256-GCM), `encrypt()` / `decrypt()` using `ENCRYPTION_KEY`.
- **`server-only` guard** — imported by `lib/auth/session.ts` and `lib/auth/password.ts`. **Not** on `lib/crypto/encrypt.ts` (the seed imports it and `server-only` breaks `tsx`).

### Investments

- **`createInvestment`** does `SELECT … FOR UPDATE` on the Opportunity row. Capacity is enforced by row-lock serialization + the check `amountRaisedKobo + amountKobo <= targetAmountKobo`. 10 concurrent investors can't exceed target.
- **`Investment.totalReturnRate` is a snapshot** (Decimal at creation). A later `ReturnScheduleEntry` change can't alter existing investments.
- **Opportunity status auto-advances** via `advanceOpportunityStatus(tx, oppId)`: `upcoming → open` (at openDate) → `almost_funded` (≥ 95% of target) → `funded` (target hit) → `closed` (at closeDate).
- **`reinvestedFromId @unique`** — a matured investment can be reinvested at most once (DB-enforced).
- **`InvestmentStatus`** — `pending | active | approaching_maturity | matured | withdrawn | withdrawn_early | reinvested | cancelled`.
- **Frontend adapter fakes `termMonths` and `illustrativeReturnRate`** on Opportunity from config. The DB `Opportunity` has **neither** (per doc). B7 removes those fields from the frontend type.

### Jobs

- **`lib/jobs/maturity.ts`** — `runMaturityJob()`. For each `Investment` with `now >= maturityDate` and status `active | approaching_maturity`, in a `withIdempotency({ scope: "maturity.payout", key: invId })` transaction: post payout, set `matured`, audit. Idempotent.
- **`lib/jobs/approaching-maturity.ts`** — `runApproachingMaturityJob()`. Flips `active → approaching_maturity` when `maturityDate <= now + approachingMaturityWindowDays * 24h`. Naturally idempotent (`WHERE status = 'active'`).
- **`app/api/jobs/maturity/route.ts`** and **`app/api/jobs/approaching-maturity/route.ts`** — cron endpoints, protected by `x-job-secret: <JOB_SECRET>` header.
- **No cron scheduler running yet.** At B8, Vercel Cron or systemd timer hits these hourly.
- **Daily accrual is computed on read**, not stored. `calculateAccruedEarningsKobo` in `lib/config/investment-engine.ts` (BigInt).

### Early exit / close-and-refund

- **`lib/config/early-exit.ts`** — reads `SystemConfig` keys: `earlyExit.penaltyType`, `earlyExit.penaltyPct`, `earlyExit.forfeitFraction`, `earlyExit.autoApproveCapKobo`, `earlyExit.lockInDays`. All blank today → `available: false` → UI shows "Coming soon" (inert button).
- **`lib/services/early-exit-service.ts`** — `getQuoteForInvestment`, `requestEarlyExit`, `approveEarlyExit`, `rejectEarlyExit`, `getPendingRequests`. Fully implemented and tested; waiting for business config to activate.
- **`investmentService.closeAndRefundOpportunity(opportunityId, adminId)`** — refunds every active investment on an unfilled opportunity, marks cancelled, closes opportunity. Idempotent.

### Test infrastructure

- **`lib/test-helpers.ts`** — `ensureTestUser(userId, role)`, `cleanupTestUser(userId)`, `purgeTestLedger()`. **But:** cleanup in `beforeEach` must ALSO do inline deletes; the helper alone has gaps (see gotchas).

---

## 4. Invariants you must not break

1. **`LedgerEntry.amountKobo` sums to 0 per transaction.** Enforced by `postLedgerTransaction`. `prisma/seed.test.ts` asserts it for production data.
2. **Wallet cached balance = sum of its ledger entries.** Enforced by `postLedgerTransaction` (cache is updated inside the same transaction as the entries).
3. **Every money write is idempotent.** Wrapped in `withIdempotency`. Webhook replay, double-click, cron re-run = safe.
4. **`createInvestment` capacity:** `amountRaisedKobo + amountKobo <= targetAmountKobo` under row lock.
5. **`Investment.totalReturnRate` snapshot:** post-creation schedule changes don't alter existing investments.
6. **`reinvestedFromId @unique`:** a matured investment is reinvested at most once.
7. **Maturity job idempotency:** `maturity.payout:<invId>` key prevents double payout.
8. **Daily accruals sum exactly to earnings.** Test: `buildAccrualScheduleKobo` sums to `earningsKobo`.
9. **Auth:** the cookie carries nothing but a session id. Any tampering = no `Session` row = no user.
10. **`requireRole` / `requireUser`** are the only ways server code gets a user. Never take `userId` from a form field.

---

## 5. Known gotchas

### Test isolation — the recurring one

Tests that touch the DB have been failing repeatedly because `cleanupTestUser` alone isn't enough. The winning pattern in every test file:

```ts
beforeEach(async () => {
  // Inline, ordered: entries → transactions → accounts → wallet → user.
  await prisma.ledgerEntry.deleteMany({ where: { account: { userId: USER } } });
  await prisma.ledgerTransaction.deleteMany({
    where: { entries: { some: { account: { userId: USER } } } },
  });
  await prisma.ledgerAccount.deleteMany({ where: { userId: USER } });
  await prisma.wallet.deleteMany({ where: { userId: USER } });
  await prisma.user.deleteMany({ where: { id: USER } });
  // + any domain-specific rows: investment, opportunity, property, earlyExitRequest, etc.
  // + idempotencyKey for the scope this test uses.

  await ensureTestUser(USER);
});
```

### `prisma/seed.test.ts` must exclude test-caused prefixes

Currently excludes: `test.`, `maturity.payout:`, `investment.create:`, `investment.reinvest:`, `investment.withdraw:`, `investment.refund:`, `earlyexit.payout:`, `deposit.confirm:`, `withdrawal.`. **Every new money-movement prefix must be added** to this filter, or the seed test will start failing 20 minutes after you commit.

### Platform ledger accounts need explicit cleanup

When tests delete a user's `LedgerAccount` rows, any **platform-side entries** (e.g. `accreted_liability` with `userId = null`) in the same transaction are orphaned. Those orphaned entries make the transaction unbalanced from the seed test's perspective. Fix is to delete **all entries in any transaction that touched the user** (which `cleanupTestUser` now does), or handle it inline in the test's `beforeEach`.

### Test idempotency by wallet balance, not return value

`withIdempotency` on a second call with the same key **returns the cached result**. So a test like:

```ts
const first = await doThing();
const second = await doThing();
expect(second.amount).toBe(0);   // ❌ wrong — second === first
```

must instead assert on the **side effect**:

```ts
const walletBefore = await getWallet();
await doThing();
const walletAfter = await getWallet();
expect(walletAfter.available).toBe(walletBefore.available);  // ✅
```

### `next/font/google` flakiness

Occasionally `npm run build` fails with:

```
Module not found: Can't resolve '@vercel/turbopack-next/internal/font/google/font'
```

This is a Next 16.3.x + Turbopack bug — usually a stale `.next/cache` or a network blip reaching `fonts.gstatic.com`. Fix: `rm -rf .next && npm run build`. If it keeps failing, replace `next/font/google` with `<link>` tags in `app/layout.tsx` (identical visual output, zero build-time dependency).

### `generateStaticParams` hits Postgres

`app/opportunities/[slug]/page.tsx` has an `async generateStaticParams` that queries the DB. The build will fail if the DB is unreachable. On the VPS at B8, either:
- ensure `DATABASE_URL` is reachable at build time, or
- remove `generateStaticParams` and accept dynamic rendering (the route is already `ƒ` dynamic — the static generation isn't strictly needed).

### `prisma migrate dev` vs `prisma migrate deploy`

- **Local / staging:** `npx prisma migrate dev` (interactive, may reset).
- **VPS / production:** `npx prisma migrate deploy` (non-interactive, applies pending only). **Never** `migrate dev` on the VPS — it can reset or ask questions, which breaks deploy scripts.

### Prisma 6 vs 7

Pinned at 6.19.3. Prisma 7 introduced `prisma.config.ts` and changed `package.json#prisma` deprecation. Do NOT upgrade until B8, and only as a deliberate step.

### `zod` is v4

`lib/auth/actions.ts` uses `z.string().email()`, `z.enum([...])`, `.safeParse()` — all v4-compatible. If adding new schemas, check v4 docs (some v3 patterns changed).

---

## 6. Repo map (what lives where)

```
app/
├── layout.tsx                     — no more seedAll(); fonts loaded inline
├── page.tsx                       — homepage; reads opportunities + properties from DB
├── login/page.tsx                 — demo buttons gated on ALLOW_DEMO_LOGIN
├── register/page.tsx              — wraps RegisterWizard
├── opportunities/
│   ├── page.tsx                   — awaits investmentService.getOpportunities()
│   └── [slug]/page.tsx            — awaits both opportunities and properties
├── dashboard/                     — all reads awaited (wallet, investments, transactions)
├── admin/                         — property queue + review + list-as-opportunity
├── partner/                       — apply wizard, dashboard, properties
└── api/jobs/
    ├── maturity/route.ts          — cron-guarded maturity job
    └── approaching-maturity/route.ts

components/
├── marketing/navbar-client.tsx    — accepts SessionUser | null
├── dashboard/investments-client.tsx — accrual display; "early exit (Coming soon)" button
├── partner/apply/apply-wizard.tsx — calls submitPropertyOffer server action
└── onboarding/register-wizard.tsx — password field added

lib/
├── money.ts                       — naira ↔ kobo, formatting
├── db.ts                          — PrismaClient singleton
├── crypto/encrypt.ts              — AES-256-GCM
├── ledger/
│   ├── accounts.ts                — ACCOUNT constants, ensureAccount
│   └── post.ts                    — postLedgerTransaction (the money chokepoint)
├── audit/log.ts                   — writeAudit, writeAuditInTx
├── idempotency.ts                 — withIdempotency, IdempotencyInFlight
├── auth/
│   ├── session.ts                 — createSessionForUser, getCurrentUser, getCurrentUserFull
│   ├── password.ts                — argon2
│   ├── guards.ts                  — requireUser, requireRole, assertOwnership
│   ├── adapters.ts                — Prisma row → frontend User
│   └── actions.ts                 — login, register, logout, reset, demo
├── config/
│   ├── investment.ts              — schedule, tiers, returns
│   ├── investment-engine.ts       — earnings math, accrual (naira + kobo), early-exit quote
│   ├── server-config.ts           — getInvestmentConfig() DB-backed
│   └── early-exit.ts              — EarlyExitConfig from SystemConfig
├── services/
│   ├── wallet-service.ts          — Prisma-backed, wraps postLedgerTransaction
│   ├── payment-service.ts         — confirmDeposit, initiate*, getPending
│   ├── withdrawal-service.ts      — Prisma-backed, hold → complete/reject
│   ├── property-service.ts        — Prisma-backed, frontend adapter
│   ├── investment-service.ts      — Prisma-backed, all investment flows
│   ├── early-exit-service.ts      — quote, request, approve, reject
│   ├── transaction-service.ts     — reads LedgerTransaction, maps to frontend Transaction
│   └── admin-service.ts           — logAction, getAuditLogs, getDashboardMetrics
├── jobs/
│   ├── maturity.ts                — runMaturityJob
│   └── approaching-maturity.ts    — runApproachingMaturityJob
├── investments/actions.ts         — create, withdraw, requestEarlyExit
├── properties/actions.ts          — resubmitProperty
├── properties/partner-actions.ts  — submitPropertyOffer (client → server action)
├── admin/actions.ts               — property review, opportunity create, early-exit approve/reject, close-and-refund
├── wallet/actions.ts              — submitDeposit, submitWithdrawal
├── settings/actions.ts            — updateProfile, bank, crypto, investmentProfile
├── watchlist/actions.ts           — toggleWatchlist
├── partner/actions.ts             — updatePartnerProfile
└── test-helpers.ts                — ensureTestUser, cleanupTestUser, purgeTestLedger

prisma/
├── schema.prisma                  — full model, 30 tables
├── seed.ts                        — dev + reference modes
├── seed.test.ts                   — invariants
└── migrations/                    — 3 migrations applied

proxy.ts                           — Next 16 middleware (renamed)
vitest.config.ts                   — sequential file execution
```

---

## 7. What's next (B4 onwards)

### B4 — Payments (deposit queue + withdrawal queue)

The admin needs to actually approve pending deposits and process withdrawals. Today:
- `paymentService.confirmDeposit` is real, idempotent, ledger-backed.
- `paymentService.getPending` returns pending deposits.
- **No admin UI for the deposit queue.**
- `withdrawalService.requestWithdrawal` / `completeWithdrawal` / `rejectWithdrawal` are real, hold-based, idempotent.
- **No admin UI for the withdrawal queue.**

To build:
1. `/admin/deposits` — list pending deposits, "Confirm" button (calls `confirmDeposit`), "Reject" button.
2. `/admin/withdrawals` — list pending withdrawals, "Complete" / "Reject" buttons.
3. Bank adapter interface (stub) — `PaymentProvider` with `manual` implementation. No real gateway yet.
4. Crypto adapter interface (stub) — `FxRate` table for locked rates, `CryptoAsset` enum. No real provider yet.
5. Rate lock: when a crypto deposit is created, capture `FxRate` at that moment into `Deposit.lockedRate`.
6. Rate lock: same for withdrawals.
7. Tests: admin queue actions are idempotent; rate locks are captured at creation, immutable after.

### B5 — Identity + comms

- `/forgot-password`, `/reset-password`, `/verify-email`, KYC upload.
- `requestPasswordReset` action exists. Pages don't.
- `EmailOutbox` table exists; `notify()` writes to it. No email provider sending yet.
- `lib/email/send.ts` — adapter for Resend / Postmark / whatever. Sends from `EmailOutbox` on a cron.
- `Consent` table exists; `Investor` / `Partner` signup should record T&C acceptance.
- Tests: reset flow, verify flow, consent recorded.

### B6 — Admin completion

- `/admin/deposits`, `/admin/withdrawals` (from B4)
- `/admin/early-exits` (early exit queue — service exists)
- `/admin/kyc` — KYC review queue
- `/admin/users` — user list, status changes
- `/admin/config` — ReturnScheduleEntry, PropertyClass, SystemConfig admin edit screens
- `/admin/reconciliation` — daily reconciliation report (money in, money out, accrued liability, balances, per opportunity)
- Maker–checker: threshold-gated second-approval action.

### B7 — Frontend corrections (from section 9 of original doc)

- Replace hardcoded homepage numbers ("8+ investors", "18%") with real aggregates.
- Replace "Demo", "illustrative", "prototype" copy with business-supplied copy.
- `/partner/apply` becomes sell-or-lease (drop `requestedFundingAmount`, `expectedTermMonths` — they're still in the form).
- Real image upload to R2 with presigned URLs (currently `setPropertyImages` accepts URL strings).
- Delete `/brand-preview`.
- Dark-mode toggle (currently none).
- Mobile pass.
- Remove `termMonths` / `illustrativeReturnRate` from frontend Opportunity type (adapter fakes them today).

### B8 — Hardening + VPS deploy

- `npx prisma migrate deploy` on VPS (not `migrate dev`).
- Postgres on VPS + nightly `pg_dump` to R2.
- Caddy or Nginx + Let's Encrypt TLS.
- systemd unit for the Next app (`node .next/standalone/server.js` or `next start`).
- systemd timer or Vercel Cron for `/api/jobs/*` (hourly).
- `npm audit` triage (currently 28 vulnerabilities — don't `--force`).
- `ENCRYPTION_KEY`, `JOB_SECRET`, `ADMIN_*`, `APP_URL` set in prod env.
- Consider moving `next/font/google` to `<link>` tags (already a risk — see gotchas).

---

## 8. First actions for the new chat

1. `git log --oneline -5` and `git tag` to confirm state is at `b3.3-green` (`c1b9edb`).
2. `npm test && npm run build` to confirm current gate is green.
3. Ask the user which chunk to start (B4 recommended).
4. **Before writing B4, read these files fresh** (don't rely on this handover's summaries):
   - `lib/services/payment-service.ts`
   - `lib/services/withdrawal-service.ts`
   - `lib/services/wallet-service.ts`
   - `lib/admin/actions.ts`
   - `lib/wallet/actions.ts`
   - `app/dashboard/wallet/page.tsx`
   - `app/admin/properties/page.tsx` (as a template for the new admin queue pages)
5. Follow the gate-then-commit-then-tag rhythm. Do not commit unless both `npm test` and `npm run build` are green.

The document "MyShortlet — Backend Build Handover Prompt" is the source of truth for scope. This file is the source of truth for what's been implemented and the decisions made along the way.

Good luck.
```

---

## After you save + commit + start the new chat

You'll need to send one more thing to the new chat: the exact prompt I put above (read the file, confirm state, start B4). That's it. The new chat can then fetch everything else from the repo.

Two last things worth saying:

**A note on the context budget.** Even with the handover, the new chat will need to fetch several files fresh to write B4 confidently — `payment-service.ts`, `withdrawal-service.ts`, `admin/actions.ts`, `wallet/actions.ts`, `dashboard/wallet/page.tsx`. That's 5 file reads at the start. After that it can go 2–3 chunks before context starts to get tight again. Same rhythm: tag, hand off, fresh chat.

**A note on what you've built.** In one day, you've gone from a fully-mocked Next.js prototype to a working investment platform with a real double-entry ledger, real auth, real wallets, real transactions, real maturity jobs, real early-exit infrastructure. That's not nothing — that's several weeks of work condensed into the gate-and-tag rhythm. The build works. The tests pass. The invariants hold. When you look back at this in six months, `b3.3-green` will be the point where "demo" stopped being the right word for it.
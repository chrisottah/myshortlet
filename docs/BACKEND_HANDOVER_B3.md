## `b4.5-green` on `origin` — B4 is fully done

One small note before the handover: `prisma migrate dev` said **"Already in sync, no schema change"**. That means at some point between my spec and your apply, the `tier Tier?` field was added to `schema.prisma` *and* the migration was applied — but the timing is ambiguous. The migration file exists (`20261202213747_property_tier/migration.sql`), and the build is green, so the DB and schema agree. Nothing to fix. Just recording it so future-you doesn't wonder.

Also worth flagging: `investmentService.createOpportunity` apparently *does not* require `tier` explicitly — the call worked, so tier is being inherited via `minInvestment`. Invariant holds.

---

# `docs/BACKEND_HANDOVER_B4.md`

Save this as the new handover, replacing the previous version. Commit + push.

````markdown
# MyShortlet Backend — Handover at b4.5-green

**Status:** B0 through B4.6 complete. B4 payments layer + admin property creation + property edit + state/tier/filter additions landed.
**Date:** 3 December 2026
**Tags on `origin/main`:** `b2-green`, `b3.1-green`, `b3.2-green`, `b3.3-green`, `b3.3-handover`, `b4.1-green`, `b4.1-frontend-green`, `b4.2-green`, `b4.3-green`, `b4.4-green`, `b4.5-green`, `b4.6-green`
**Latest commit at handover:** `9c39332` (B4.5)
**Gate:** 71/71 tests, clean build, 38 routes.

Read the original handover document first (`MyShortlet — Backend Build Handover Prompt`). It is the spec. Read this file second; it records the decisions made during the build, including the changes to the spec that happened during B4.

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
| B4.1 — Withdrawal idempotency, fee ledger split, crypto rate locks | Done | `b4.1-green` |
| B4.1-frontend — Homepage redesign, `/submit-property`, property-owner role removal, funding cap removal, admin inquiries | Done | `b4.1-frontend-green` |
| B4.2 — Payment provider stubs, deposit expiry, wallet instructions | Done | `b4.2-green` |
| B4.3 — Admin deposit and withdrawal queues | Done | `b4.3-green` |
| B4.4 — Admin property creation with disk image upload (draft-first) | Done | `b4.4-green` |
| B4.5 — Property tier, state filter, free-text city/area, 37 Nigerian states, encType fix | Done | `b4.5-green` |
| B4.6 — Property edit page with per-image removal | Done | `b4.6-green` |
| **Next — B5 Identity + comms, or B6 admin config editor** (see §8) | | |
| B5 — Identity + comms (KYC, email pages, password reset, consents) | | |
| B6 — Admin completion (config editor, users, KYC, early-exits, maker–checker) | | |
| B7 — Frontend corrections (R2 upload, real aggregates, mobile, dark mode) | | |
| B8 — Hardening + VPS deploy | | |

**Important:** the business direction changed during B4. See §3 for the changes and their implications. The original spec assumed a property-owner-facing product; that assumption is now dead.

---

## 2. Environment

- **Node 24.20.0**, npm, macOS locally.
- **Postgres 16** in Docker (OrbStack) on `localhost:5432`, container `myshortlet-pg`, volume `myshortlet-pgdata`. Schema: `myshortlet` DB, user `myshortlet`, password `myshortlet_dev`.
- **VPS provisioned** (Ubuntu 24.04, 2 vCPU / 4 GB / 60 GB, IP `69.197.145.3:10022`). Not yet deployed. Deploy target at B8.
- **Prisma 6.19.3** (pinned). `package.json` has `"prisma": { "seed": "tsx prisma/seed.ts" }`.
- **Vitest 5.1.2**, `fileParallelism: false` (test files run sequentially — they share the DB).
- **Object storage:** disk-based, `public/uploads/properties/<propertyId>/<uuid>.<ext>`. R2 migration deferred indefinitely — may stay on disk on the VPS.
- **Auth:** hand-rolled DB sessions (opaque session id in httpOnly cookie), argon2id hashing.

### Env vars required
DATABASE_URL="postgresql://myshortlet:myshortlet_dev@localhost:5432/myshortlet" ENCRYPTION_KEY="<64 hex chars>" # AES-256-GCM for bank account numbers ADMIN_EMAIL="..." # for SEED_MODE=reference ADMIN_PASSWORD="..." # for SEED_MODE=reference APP_URL="http://localhost:3000" ALLOW_DEMO_LOGIN="true" # only on local / staging JOB_SECRET="<64 hex chars>" # auth header for /api/jobs/* endpoints

### Run gate (every chunk)

```bash
npm test && npm run build
```

Do NOT commit unless both are green.

### Font gotcha — resolved

`next/font/google` was replaced with `<link>` tags in `app/layout.tsx` at commit `8b190de` (within `b4.2-green`). The Turbopack font flake (`Module not found: @vercel/turbopack-next/internal/font/google/font`) no longer occurs. **Do not reintroduce `next/font/google`.**

### Nigerian states — seeded

`prisma/sql/seed-nigerian-states.sql` seeds all 36 states + FCT (37 total). **Safe to re-run** (`ON CONFLICT ("countryId", "name") DO NOTHING`), but the ids are slugified from the name with no state suffix — so `region_lagos` = "Lagos", not "Lagos State". Original seed had `region_lagos` = "Lagos State"; a rename brought them into alignment before the state seed ran. On a fresh DB with the current `seed.ts`, you may need to run the UPDATE renames first if the seed still uses "… State" names. To run on a new DB:

```bash
docker exec -i myshortlet-pg psql -U myshortlet -d myshortlet < prisma/sql/seed-nigerian-states.sql
```

---

## 3. Business-direction changes made during B4

These changes override the original spec. Read this section carefully; the original handover prompt still describes a property-owner role that no longer exists.

### 3.1 — Property owners have no product surface

Originally, property owners had a dashboard, a login, an apply wizard, and a live view of their properties. **All of that is removed.**

- No owner dashboard, no owner login, no owner onboarding.
- Property owners reach the platform via `/submit-property` — a contact form. No account.
- Submissions go to `PropertyInquiry` (model added at 2A, migration `property_inquiry`).
- Admin reviews inquiries at `/admin/inquiries`.
- Accepted properties are listed **with no reference to the owner**. `Property.ownerId` is always `null` and `sourceType` is always `company_sourced` for new properties.
- Owners are paid outside the platform. No owner-facing financial flow exists or will exist.

Implication: **two roles only** — `investor` (default) and `admin`. `Role.property_owner` enum value still exists in schema but nothing creates users with it. See §6 for eventual cleanup migration.

### 3.2 — No funding target, no funding bar

- `targetAmount` optional in `createOpportunity`, stored as `0` when omitted.
- No capacity check in `createInvestment` or `reinvest`.
- `OpportunityStatus.almost_funded` and `funded` no longer produced. Only `upcoming` → `open` → `closed`.
- Funding bar gone from `/opportunities/[slug]`. Card shows term range, min amount, illustrative return — nothing about amount raised.
- `amountRaisedKobo` still increments as internal "total invested." Not surfaced.
- Dev DB cleaned: `almost_funded`/`funded` rows set to `open` or `closed`, badges cleaned.
- Test `"rejects investments that would exceed the target"` renamed to `"allows investments beyond the original target (no funding cap)"` — asserts investment succeeds.

### 3.3 — Homepage redesigned

- 3D orbiting hero (CSS-3D cards, `INVESTMENT_CONFIG`-driven, mouse-tilt). `components/marketing/hero.tsx` + `.orbit-*` rules in `app/globals.css`.
- Card content shows percentage + duration only.
- Primary CTA: "Invest in Shortlets". Secondary: "How It Works".
- Stats row removed.
- "Own a Property" band slimmed to CTA linking to `/submit-property`.
- Homepage was a **restore** — `app/page.tsx` clobbered in B3.1 by an accidental duplicate of `app/dashboard/page.tsx`. Restored version is Prisma-backed and current.

### 3.4 — Admin inquiries page

- `PropertyInquiry` model with `status: received | contacted | closed`.
- `lib/inquiries/actions.ts` — public `submitPropertyInquiry` (server action, honeypot).
- `lib/inquiries/admin-actions.ts` — `setInquiryStatus` (hidden-form-input, no `bind`).
- `app/admin/inquiries/page.tsx`.
- Nav item in `admin-shell.tsx`.

### 3.5 — Deposit instructions on wallet page

- `SystemConfig["payments.bankAccount"]` = `{ bankName, accountNumber, accountName }`.
- `SystemConfig["payments.cryptoWallets"]` = `[{ asset, network, address }, ...]`.
- `lib/payments/payment-instructions.ts` reads both, validates shape.
- `components/dashboard/payment-instructions-card.tsx` renders them above the deposit form.
- **Config keys are SQL-only today.** B6 will add `/admin/config`.

### 3.6 — Property tier + state + free-text city/area (B4.5)

Added at B4.5:

- **`Property.tier Tier?`** — set at admin property creation. Determines the tier at opportunity-listing time (min investment and presets come from the `PropertyClass` row for that tier).
- **State dropdown** — `Region` rows under Nigeria (37 seeded).
- **Country fixed** — display-only "Nigeria", `countryId` submitted as hidden input.
- **City/Area free text** — `createPropertyAction` does `findOrCreateCity(regionId, name)`. Case-insensitive match; creates a `City` row if none exists. Two tiers of "Wuse II" vs "Wuse 2" produce two rows — accepted; admin is a small team.
- **State filter** on `/opportunities` — `stateByOpportunityId` + `availableStates` props to `OpportunitiesGrid`; new `<Select>` in filter bar.
- **Tier inherited by opportunity** — `createOpportunityForProperty` reads `Property.tier`, looks up `PropertyClass`, uses `minInvestmentKobo` as the opportunity's `minInvestment`. Admin no longer picks min investment manually; the form shows tier + min investment read-only.
- **encType bug fixed** — Next 16 React 19 forms with server actions auto-set `multipart/form-data`. Manual `encType` was deleted from `create-property-client.tsx`.

**B4.6 (next):** there is still no property **edit** page. If you mistype a title, wrong tier, or want to swap images, you must do it in psql. Adding an edit page at `/admin/properties/[id]/edit` that reuses the create form (pre-filled, with image add/remove) is the natural next chunk.

### 3.7 — Property edit page (B4.6)

Admin-created properties were previously immutable from the UI. B4.6 adds `/admin/properties/[id]/edit`.

**What it does:**
- Reuses `create-property-client.tsx` in `mode="edit"` with `initial` + `existingImages` props. Same form, pre-filled. Create and edit share one component.
- Field edits: title, description, type, state, city/area, tier, address, bedrooms/bathrooms/maxGuests, amenities, financials.
- Image management: existing images displayed with a per-image × to queue removal (client-side, applied on save). New files added via the picker. Total cap enforced at 10.
- `updatePropertyAction` re-passes surviving existing images + newly-uploaded to `setPropertyImages` (which does delete-and-recreate). Positions are rebuilt from 0, so removals renumber — order preserved among survivors.
- `removedImageIds` travels via hidden inputs. Server reads them, filters them out of `existing.images`, and passes the survivors plus any new files.
- Edit button lives in the header of `property-review-client.tsx` (next to the title, not with the approve/reject buttons — different category of action).

**Tier change semantics:**
- Editing a property's tier affects **future opportunities only**. Existing opportunities keep their original `minInvestment`, which was snapshotted from `PropertyClass.minInvestmentKobo` at listing time.

**Image ids and `Property` type:**
- The frontend `Property` type collapses images to `string[]` (URLs only). The edit page fetches raw `PropertyImage` rows directly from `prisma` to get ids — the adapter stays untouched. This is a deliberate choice: exposing `PropertyImage` shape to the frontend type would ripple into every consumer.
- On create-path, `existingImages` is empty and the component behaves identically to before.

**What's still not editable:**
- No image drag-to-reorder. Order = upload order + removal order.
- No delete-property action. If a property is created wrongly, psql `DELETE` is the fix. Not urgent.
- No "publish" from edit — use the queue.

---

## 4. Architecture decisions still in force

### Money is BigInt kobo everywhere in the backend

DB: `BigInt` for kobo amounts, `Decimal` for crypto amounts/rates. Services: return frontend types with naira `number` via adapters. `lib/money.ts` is the only conversion point. Never `Number` a `BigInt` in production code except in adapter output.

### Ledger

`LedgerEntry.amountKobo` signed (+credit, -debit). Invariant: **sum = 0 per transaction**. `lib/ledger/post.ts` — `postLedgerTransaction(tx, opts)` is the only function that writes money.

`lib/ledger/accounts.ts` — canonical codes:

- Per-user (liability): `wallet.available`, `wallet.invested`, `wallet.earnings`, `wallet.held`.
- Platform: `deposits.designated` (asset), `payouts` (asset), `accrued.liability` (liability), `fees` (revenue).

`@@unique([code, userId])`.

### Idempotency

`lib/idempotency.ts` — `withIdempotency({ scope, key, userId }, fn)`. Unique constraint on `IdempotencyKey.key`. On `fn` throw, claim released.

Wrapped money actions:
- `deposit.confirm:<depositId>`
- `deposit.reject:<depositId>`
- `withdrawal.request:<key>`
- `withdrawal.complete:<withdrawalId>`
- `withdrawal.reject:<withdrawalId>`
- `investment.create:<key>`
- `investment.withdraw:<investmentId>`
- `investment.reinvest:<investmentId>`
- `maturity.payout:<investmentId>`
- `earlyexit.request:<investmentId>`
- `earlyexit.approve:<requestId>`
- `opportunity.close-and-refund:<opportunityId>`

**Caller rule:** second call with same key returns cached result. Tests asserting "no double effect" must check wallet balances.

### Audit

`lib/audit/log.ts`: `writeAudit` (best-effort) and `writeAuditInTx` (inside tx). `AuditLog` append-only.

### Auth

Session cookie: opaque 64-hex session id, httpOnly, secure in prod, sameSite=lax. `lib/auth/session.ts` — `createSessionForUser`, `getCurrentUser`, `getCurrentUserFull`, `destroySession`, `revokeAllSessionsForUser`.

`lib/auth/guards.ts` — `requireUser`, `requireRole`, `assertOwnership`. **Every server action and dashboard page uses one.**

`lib/auth/actions.ts` — `getRedirectPathForRole` returns `/dashboard` for investor, `/admin` for admin. No `property_owner` case. `DEMO_EMAILS` no owner demo.

`proxy.ts` — Next 16 renamed middleware. `PROTECTED_PREFIXES = ["/dashboard", "/admin"]`. Cookie-presence only; real auth in page.

Bank account numbers encrypted at rest — `lib/crypto/encrypt.ts` (AES-256-GCM). `server-only` on `lib/auth/session.ts` and `lib/auth/password.ts`; **not** on `lib/crypto/encrypt.ts`.

### Investments (post-§3.2)

`createInvestment` does `SELECT ... FOR UPDATE` on `Opportunity` (row lock serializes `amountRaisedKobo` increments). No capacity enforcement. `Investment.totalReturnRate` snapshot. `reinvestedFromId @unique`.

`advanceOpportunityStatus(tx, oppId)` — no `almost_funded`/`funded`. Only `upcoming` → `open` → `closed`.

`createOpportunity({ targetAmount?: number, ... })` — target optional.

### Jobs

`lib/jobs/maturity.ts`, `lib/jobs/approaching-maturity.ts`. Cron endpoints at `app/api/jobs/*` — `x-job-secret: <JOB_SECRET>` header. No scheduler yet; B8 adds cron.

### Early exit

`lib/config/early-exit.ts` reads `SystemConfig`. All blank → `available: false`. Service implemented + tested. Admin queue at `/admin/early-exits` does not exist yet (B6).

### Payments layer (B4)

**`lib/payments/provider.ts`** — `PaymentProvider` with `confirmDeposit` + `payoutWithdrawal`. Two implementations: `ManualBankProvider`, `ManualCryptoProvider`. Both return `{ success: true, providerRef }` unconditionally. `getPaymentProvider(method)`.

**When you integrate a real gateway:**
1. Provider calls become network requests that can timeout.
2. "Payout sent but response lost" — needs an outbox/saga. `withIdempotency` alone cannot cover a provider call inside the tx.
3. Keep the interface stable. Services shouldn't change.
4. `providerRef` stored on `Deposit`/`Withdrawal`.

**`lib/payments/payment-instructions.ts`** — reads `SystemConfig["payments.bankAccount"]` and `["payments.cryptoWallets"]`, validates, returns `{ bank, crypto[] }`.

**`lib/payments/withdrawal-fee.ts`** — reads `SystemConfig["withdrawal.fee"]`. Cached 30s. `calculateWithdrawalFee(amountKobo, config)` clamps to `[0, amountKobo]`.

**`lib/payments/rate-lock.ts`** — `SystemConfig["payments.fxRate"]` = `{ maxAgeSeconds }` (default 300). `getLatestRate(asset)`, `lockRateForDeposit`, `lockRateForWithdrawal`. Idempotent, immutable after lock. Deposits best-effort; withdrawals hard-fail.

**Deposit expiry** — `SystemConfig["payments.depositExpiry"]` = `{ hours }` (default 24). `initiate*Deposit` sets `expiresAt`. `confirmDeposit` throws on expired. No cron.

### Withdrawal flow (post-B4.1)

`requestWithdrawal` — atomic, idempotent (content-or-nonce key). Crypto path locks rate.

`completeWithdrawal` — idempotent on withdrawal id. Fee from config. Provider call. Ledger: debit `wallet.held`, credit `payouts` (amount − fee), credit `fees` (fee). Stores `feeKobo`, `providerRef`, `approvingAdminId`. Audit in tx.

`rejectWithdrawal` — idempotent. Refund: debit `wallet.held`, credit `wallet.available`. Stores `failureReason`.

**Critical:** `completeWithdrawal`'s `entries` array must be annotated `LedgerEntryInput[]` — otherwise TS narrows and `.push({ code: ACCOUNT.FEES })` fails the build.

### Property creation (post-B4.4/B4.5)

`lib/properties/uploads.ts` — `savePropertyImage(propertyId, file)` writes to `public/uploads/properties/<propertyId>/<uuid>.<ext>`. 5 MB max, JPEG/PNG/WebP/AVIF. `ImageUploadError` on validation failure.

`lib/admin/property-actions.ts` — `createPropertyAction`:
1. Validate form
2. `findOrCreateCity(regionId, areaLabel)` (case-insensitive, upsert)
3. `propertyService.submitProperty(...)` → status `submitted` (draft-ish; admin publishes via queue)
4. `prisma.property.update({ data: { tier: tierRaw as Tier } })`
5. Save images (rolls back to `rejected` on upload failure)
6. Audit `property.created`
7. Redirect to `/admin/properties?success=Property+created+as+draft`

**Note:** `submitProperty` sets status `submitted`, not `draft`. But the queue client shows `submitted` under "Awaiting Review" and provides Start Review → approve → list. Admin-created properties also go through this, so they appear in the "Awaiting Review" section, not a dedicated "Drafts" section. If a distinct draft flow is wanted later, change `submitProperty` to accept an initial status.

`app/admin/properties/new/page.tsx` — fetches Nigeria + regions + `PropertyClass` rows, passes to client.

`components/admin/create-property-client.tsx` — Country fixed (hidden input), State dropdown, City/Area free text, Tier dropdown. **No `encType`** on the form (Next 16 sets it automatically for server actions).

### Opportunity listing (post-B4.5)

`createOpportunityForProperty`:
1. Fetch property
2. Require `Property.tier` set (else error redirect)
3. Look up `PropertyClass` for that tier
4. `minInvestment = propertyClass.minInvestmentKobo / 100`
5. `createOpportunity({ propertyId, title, summary, minInvestment, maxInvestment, openDate, closeDate })`
6. Set property status `live`

`create-opportunity-client.tsx` — read-only tier panel + title/summary/max-investment/dates. No min-investment input.

`app/admin/properties/[id]/list/page.tsx` — fetches `Property.tier`, `PropertyClass`, passes `tierName` + `minInvestment` to client.

### Test infrastructure

`lib/test-helpers.ts` — `ensureTestUser`, `cleanupTestUser`, `purgeTestLedger`. `cleanupTestUser` deletes ledger entries by transaction (including platform-side counterparties), accounts, wallet, deposits, withdrawals, investments, idempotencyKeys, auditLogs, user.

**Recurring gotcha:** `cleanupTestUser` alone isn't always enough. Winning pattern:

```ts
beforeEach(async () => {
  await cleanupTestUser(USER);
  await ensureTestUser(USER);
  await prisma.wallet.create({ data: { userId: USER } });
  await prisma.systemConfig.deleteMany({ where: { key: { in: [...] } } });
  invalidateXxxCache();
});
```

Also `afterEach` for config keys.

**`prisma/seed.test.ts`** — excludes test-caused reference prefixes:

```
test.
maturity.payout:
investment.create:
investment.reinvest:
investment.withdraw:
investment.refund:
earlyexit.payout:
deposit.confirm:
withdrawal.
```

Any new money-movement reference prefix MUST be added to this filter.

**Test idempotency by wallet balance, not return value.**

---

## 5. Invariants you must not break

1. `LedgerEntry.amountKobo` sums to 0 per transaction.
2. Wallet cached balance = sum of its ledger entries.
3. Every money write is idempotent.
4. **REVISED:** `createInvestment` no longer enforces capacity. Row lock still serializes `amountRaisedKobo` increments. Do not re-add the capacity check.
5. `Investment.totalReturnRate` snapshot: post-creation schedule changes don't alter existing investments.
6. `reinvestedFromId @unique`: reinvest at most once.
7. Maturity job idempotency: `maturity.payout:<invId>`.
8. `withdrawal.request|complete|reject` idempotent.
9. Rate locks immutable once set.
10. Provider calls do not appear inside `withIdempotency` wrappers in production — currently they do, but only because manual providers never fail. **When integrating a real gateway, extract the provider call OUT.**
11. Auth: cookie carries nothing but a session id.
12. Two roles only: `investor` and `admin`.
13. **`Property.tier` must be set before listing as opportunity.** `createOpportunityForProperty` errors if null. Admin property creation always sets it.
14. **`Property.tier` is optional but must be set before listing as opportunity.** Admin property creation always sets it; the edit page can change it. `createOpportunityForProperty` redirects with an error if tier is null.

---

## 6. Known gotchas
### Property images: ids vs URLs

The frontend `Property` type exposes `images: string[]` (URLs). To manage individual image removals on the edit page, raw `PropertyImage` rows are fetched directly from `prisma`. Do not "fix" this by extending `Property` — it would ripple through every card, gallery, and the opportunity detail page. Keep the adapter clean; get ids where you need them.
### Test isolation
See §4.

### Platform ledger accounts need explicit cleanup
`cleanupTestUser` deletes all entries in any transaction touching the user. Use it.

### Withdrawal fee entry type narrowing
`completeWithdrawal`'s `entries` needs `const entries: LedgerEntryInput[] = ...`.

### `prisma migrate dev` vs `migrate deploy`
Local/staging: `migrate dev`. VPS: `migrate deploy`. Never `migrate dev` on VPS.

### Prisma 6 vs 7
Pinned at 6.19.3. Do NOT upgrade until B8, deliberately.

### Prisma deprecation warning
`package.json#prisma` deprecation warning on every Prisma command. Harmless until Prisma 7. Leave it.

### VSCode stale TS server
After `prisma generate`, VSCode may show stale errors. `npm run build` passing is authoritative. Fix: `Cmd+Shift+P` → "TypeScript: Restart TS Server". Persistent: `Cmd+Q`, restart.

### generateStaticParams hits Postgres
`app/opportunities/[slug]/page.tsx` has async `generateStaticParams`. At B8, ensure `DATABASE_URL` reachable at build time, or remove it.

### zod is v4
v4-compatible patterns in `lib/auth/actions.ts`.

### Fonts
`next/font/google` removed. Do not reintroduce.

### Pending deposits don't auto-expire
No cron. Queue shows "Expired" tag based on `expiresAt < now()`. Admin clicks Reject.

### SystemConfig is SQL-only
Bank account and crypto wallets read from `SystemConfig` but no admin UI to edit. B6 adds `/admin/config`.

### Nigerian states seed is slugified
`region_lagos` = "Lagos", not "Lagos State". Original seed used "… State" names; a rename brought them into alignment. On a fresh DB with the current `seed.ts`, check that `seed.ts` doesn't re-create "Lagos State" rows alongside the "Lagos" rows from `seed-nigerian-states.sql`. If so, either (a) update `seed.ts` to use the shorter names, or (b) run the `UPDATE` renames before the state seed.

### Image uploads on disk
`public/uploads/` is git-ignored. On a fresh checkout, the directory doesn't exist until the first upload (created lazily by `savePropertyImage`). On the VPS, ensure the directory is on persistent disk (it will be). If Next.js dev-server doesn't serve newly-written files without a restart (Turbopack `public/` cache), switch to a route handler at `/api/uploads/[...path]`. Hasn't been observed yet.

---

## 7. Repo map

app/
├── layout.tsx                     — <link> tags (not next/font/google)
├── page.tsx                       — homepage; Prisma-backed; Hero + How It Works + Featured + Owner CTA
├── login/page.tsx                 — no owner demo
├── register/page.tsx
├── submit-property/page.tsx       — standalone contact form
├── opportunities/
│   ├── page.tsx                   — fetches states + per-opportunity state id
│   └── [slug]/page.tsx            — no funding bar
├── partner/                       — both redirect to /submit-property
├── dashboard/                     — wallet has PaymentInstructionsCard
├── admin/
│   ├── inquiries/page.tsx
│   ├── deposits/page.tsx
│   ├── withdrawals/page.tsx
│   ├── properties/
│   │   ├── page.tsx               — drafts + pending + approved sections
│   │   ├── new/page.tsx           — B4.4/B4.5 create form host
│   │   └── [id]/
│   │       ├── page.tsx           — review + approve/reject + Edit button
│   │       ├── edit/page.tsx      — B4.6 edit form host
│   │       └── list/page.tsx      — list as opportunity
│   └── audit-log/
└── api/jobs/

components/
├── marketing/
│   ├── hero.tsx                   — 3D orbit
│   ├── submit-property-form.tsx
│   ├── opportunity-card.tsx       — no funding bar
│   └── opportunities-grid.tsx     — State filter (B4.5)
├── dashboard/
│   ├── wallet-client.tsx
│   └── payment-instructions-card.tsx
├── admin/
│   ├── admin-shell.tsx            — nav: Overview, Property Review, Add Property, Inquiries, Deposits, Withdrawals, Audit Log
│   ├── create-property-client.tsx — create + edit unified (mode prop)
│   ├── create-opportunity-client.tsx — tier panel, no min-investment input
│   ├── properties-queue-client.tsx
│   ├── deposits-queue-client.tsx
│   └── withdrawals-queue-client.tsx

lib/
├── money.ts
├── db.ts
├── crypto/encrypt.ts
├── ledger/{accounts,post}.ts
├── audit/log.ts
├── idempotency.ts
├── auth/{session,password,guards,adapters,actions}.ts
├── config/{investment,investment-engine,server-config,early-exit}.ts
├── payments/
│   ├── provider.ts
│   ├── payment-instructions.ts
│   ├── withdrawal-fee.ts
│   └── rate-lock.ts
├── properties/
│   └── uploads.ts                 — disk-backed image save
├── inquiries/{actions,admin-actions}.ts
├── services/
│   ├── wallet-service.ts
│   ├── payment-service.ts
│   ├── withdrawal-service.ts
│   ├── property-service.ts
│   ├── investment-service.ts
│   ├── early-exit-service.ts
│   ├── transaction-service.ts
│   └── admin-service.ts
├── jobs/{maturity,approaching-maturity}.ts
├── investments/actions.ts
├── properties/actions.ts
├── admin/actions.ts               — includes tier-inheritance in createOpportunityForProperty
├── admin/property-actions.ts      — createPropertyAction + findOrCreateCity
├── wallet/actions.ts
├── settings/actions.ts
├── watchlist/actions.ts
└── test-helpers.ts

prisma/
├── schema.prisma                  — 31 tables (Property.tier added B4.5)
├── seed.ts
├── seed.test.ts
├── sql/seed-nigerian-states.sql   — 36 states + FCT, safe to re-run
└── migrations/

proxy.ts                           — PROTECTED_PREFIXES = ["/dashboard", "/admin"]

---

## 8. What's next

### Immediate — Choose B5 or B6

B4.6 closed the "no edit path" gap. Two chunks are next, roughly equal in priority:

**B6 (recommended first) — `/admin/config` editor.** Removes the biggest remaining operational friction: the bank account and crypto wallet addresses users see on `/dashboard/wallet` are set via SQL only. Adding a config editor that writes to `SystemConfig` for at least these keys:
- `payments.bankAccount` — bankName, accountNumber, accountName
- `payments.cryptoWallets` — list of {asset, network, address}
- `payments.depositExpiry` — hours
- `withdrawal.fee` — enabled, mode, flatKobo, percentageBps, minKobo, maxKobo
- `payments.fxRate` — maxAgeSeconds
- `earlyExit.*` — the early-exit config keys

Design: one page with a per-key editor. Each key gets a form specific to its shape (object fields for bank account, repeatable rows for crypto wallets, etc.). Read-only JSON view for keys not yet covered. Audit on save.

**B5 — Identity + comms.** Password reset, email verification, KYC upload, consents. Bigger chunk; four flows, an email adapter, and frontend pages. Blocks nothing at the platform level today (users can register, log in, invest, deposit, withdraw), but a user who forgets their password has no self-serve recovery path — admin would have to reset via SQL. That's a real ops gap the moment you have >10 users.

Recommendation: **B6 first** (smaller, higher immediate utility for the admin), then B5.

### B5 — Identity + comms (detail)

- `/forgot-password`, `/reset-password`, `/verify-email` pages. Actions exist; pages don't.
- `lib/email/send.ts` — Resend / Postmark. Sends from `EmailOutbox` on cron.
- KYC upload flow (`kycStatus` exists on `User`, no UI).
- Consent capture (`Consent` model exists, unused).

### B6 — Admin completion (detail)

- `/admin/config` — SystemConfig editor (see above).
- `/admin/users` — list, status changes.
- `/admin/kyc`.
- `/admin/early-exits`.
- `/admin/reconciliation` — daily report.
- Maker–checker on withdrawals above threshold. `Withdrawal.secondApproverAdminId` column exists.

### B7 — Frontend corrections

- R2 image upload (or stay on disk — decide).
- Real homepage aggregates.
- Dark-mode toggle.
- Mobile pass.
- Remove `termMonths` / `illustrativeReturnRate` from frontend `Opportunity` type (adapter fakes them).

### B8 — Hardening + VPS deploy

- `npx prisma migrate deploy` on VPS.
- Postgres on VPS + nightly `pg_dump` to R2.
- Caddy or Nginx + Let's Encrypt.
- systemd unit for Next app.
- Cron for `/api/jobs/*`.
- `npm audit` triage.
- Set `ENCRYPTION_KEY`, `JOB_SECRET`, `ADMIN_*`, `APP_URL`.

### Eventual cleanup migration

Drop:
- `Role.property_owner` enum value
- `PartnerProfile` model
- `OpportunityStatus.almost_funded`, `funded` enum values
- `Opportunity.targetAmountKobo`, `amountRaisedKobo` columns
- `Property.ownerId` column (or keep as nullable reference — decide)

Deliberate: leave until code stops reading them entirely.

---

## 9. First actions for the new chat/agent

1. `git log --oneline -10` and `git tag` — confirm at `b4.6-green`.
2. `npm test && npm run build` — confirm 71/71, 38 routes.
3. Read §3 before assuming the original spec applies.
4. Read these fresh before building B4.6:
   - `lib/admin/property-actions.ts`
   - `lib/services/property-service.ts` (esp. `updateProperty`, `setPropertyImages`)
   - `components/admin/create-property-client.tsx`
   - `app/admin/properties/[id]/page.tsx` (the detail page)
   - `prisma/schema.prisma` (Property, PropertyImage)
   - `components/admin/create-property-client.tsx` (unified create/edit)
   - `app/admin/properties/[id]/edit/page.tsx`
5. Confirm B6 (`/admin/config`) or B5 (identity + comms) — B6 recommended first.

Follow gate-then-commit-then-tag. Do not commit unless both `npm test` and `npm run build` are green.

---

## 10. Useful commands

```bash
# Gate
npm test && npm run build

# DB
docker exec -it myshortlet-pg psql -U myshortlet -d myshortlet

# State seed (safe to re-run)
docker exec -i myshortlet-pg psql -U myshortlet -d myshortlet < prisma/sql/seed-nigerian-states.sql

# Config edit
docker exec -i myshortlet-pg psql -U myshortlet -d myshortlet <<'SQL'
UPDATE "SystemConfig" SET value = '{"bankName":"Zenith Bank","accountNumber":"1012345678","accountName":"MyShortlet Ltd"}'::jsonb, "updatedAt" = now() WHERE key = 'payments.bankAccount';
SQL

# Prisma
npx prisma migrate dev --name <name>   # dev only
npx prisma generate
npx prisma migrate deploy               # VPS
npx prisma studio

# Tag + push
git tag <name>
git push origin main --tags
```

---

The original "MyShortlet — Backend Build Handover Prompt" remains the source of truth for B5 through B8 scope. This file is the source of truth for what's been built, the decisions made, and the state as of `b4.5-green`.

Good luck.
````
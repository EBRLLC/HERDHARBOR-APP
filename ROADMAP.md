# HerdHarbor Product Roadmap — Post 2.0.2

Updated: 2026-12-05 (production is 2.0.2; 2.0.4 in draft [PR #545](https://github.com/EBRLLC/HERDHARBOR-APP/pull/545); prior roadmap superseded where versions conflict)

## Current status

- **Production: 2.0.2** — live since 2026-11-25 via manual Pages verification run #83 on `main` commit `51bd762` (build `v2.0.2-release-1`); see `RELEASE_NOTES-v2.0.2.md`.
- 2.0.1 ([#505](https://github.com/EBRLLC/HERDHARBOR-APP/pull/505)) merged 2026-10-26; superseded as the production identity by 2.0.2.
- 2.0.2 ([#506](https://github.com/EBRLLC/HERDHARBOR-APP/pull/506)) merged 2026-10-29.
- 2.0.3: B01–B14 code merged 2026-11-17, identity never activated (`prepared-not-activated`).
- 2.0.4: draft [PR #545](https://github.com/EBRLLC/HERDHARBOR-APP/pull/545), not merged or deployed.

The sections below keep the original release plans for history; where a section's state line says merged, the release gates it lists were the pre-merge contract.

Phase 0 status: a branch ruleset on `main` (pull request required, force pushes and deletion blocked, repository-admin bypass) was enabled on 2026-12-05. Required status checks are not yet configured.

## Baseline

This roadmap started from the production `main` branch after HerdHarbor 2.0.0, Stack E ownership-transfer hardening, and owner-only admin-promotion enforcement.

The 2.0.0 baseline already includes the core farm-management application, rabbit-specialized breeding/litter/pedigree/genetics workflows, protected cloud sync, subscriptions/referrals, document export, ownership transfer, installable PWA support, Android packaging, and production monitoring.

This roadmap replaces older planning that treated 1.8.x as the active product line.

## Delivery rules

1. Phase 1 of a release starts from the reviewed current `main`.
2. Each later phase branches from the final reviewed head of the immediately previous phase.
3. A red phase is never a valid base.
4. If an earlier phase changes, all dependent phases must be rebuilt/rebased before merge.
5. Existing canonical engines must be reused. No duplicate pedigree, transfer, sync, billing, document, marketplace, or AI persistence engines.
6. Every release requires repository regression, security, account-boundary, state-integrity, PWA/update, and production acceptance gates appropriate to the touched systems.
7. User data must never be deleted or downgraded merely because a subscription, rollout stage, device, or release changes.
8. Hidden/controlled features are not advertised as public until their release gate explicitly opens them.

---

## Phase 0 — Repository and Release Governance

**Goal:** make the delivery process enforce the same safety rules the codebase expects.

### Work
- Protect `main` in both the application and public-site repositories.
- Require pull requests for code changes to `main`.
- Require the current CI/release checks before merge.
- Prevent direct production commits except an explicitly documented emergency path.
- Keep the stacked-PR ancestry rule for multi-phase work.
- Add a small release-status document that identifies current stable version, active development version, and next planned version.
- Keep duplicate-engine acceptance checks as a permanent release gate.

### Done when
- normal feature work cannot bypass PR review/checks;
- the exact commit promoted to production has green required checks;
- production release identity is unambiguous.

---

# Release 2.0.1 — Canine Foundation + Optional AI Public Release

**Priority:** highest product feature release. **State:** merged 2026-10-26 as [PR #505](https://github.com/EBRLLC/HERDHARBOR-APP/pull/505); superseded as the production identity by 2.0.2 (never deployed on its own). Public AI and canine feature flags remain controlled-access.

**Goal:** add canine identities, breeder-maintained registrations, titles and safe pedigrees to the shared animal-first application, while independently preparing existing optional paper-pedigree/photo/voice AI for public readiness. Neither feature may be silently enabled in production.

### Required review stack
K0 audit/governance → K1 canine catalog/registry/title model → K2 animal-first dog profile → K3 protected dog pedigree links → K4 canine print/export → A1 AI entitlements/controls → A2 paper reader → A3 photo/voice → K5 mixed-species Today/tasks → R1 final acceptance.

- Every branch must descend from its immediate predecessor and PRs must target their immediate predecessor's branch.
- Preserve existing rabbits/livestock, canonical records, existing cloud/CAS/outbox boundaries and the current-farm species hardlock.
- Canine 2.0.1 is **manual registration/title/pedigree management**, not a canine reproduction or official AKC document/verification service.
- Support 3-/4-generation breeder-maintained pedigrees with explicit unofficial document labels; never fabricate registry confirmation.
- Canine AI scanning may remain disabled if a verified image corpus does not meet quality gates.
- Human-confirmed draft AI only; manual entry works with AI disabled, out of quota or unavailable.
- Separate canine feature control and AI operation-level server-authoritative gates; public entitlement matrix requires owner approval.
- Any missing owner approval leaves public flags off, without blocking safe review of complete implementation.

### Exit and stop contract (historical)
The 2.0.1 release gate was **PR #505** (merged 2026-10-26), branched at the S17 stabilization boundary. It contains K0–K5, A1–A3, and S1–S17 safety fixes but **no S18–S22 normalized-primary migration**. Automated tests must be green at the exact head and owner/device/2.0.0 PWA-upgrade acceptance must be completed before the PR can be marked merge-ready. Do not merge, enable public AI, publish, or change production cloud authority from CI alone.
---

# Release 2.0.2 — Normalized Cloud Replacement and Account Cutover

**Priority:** after an accepted 2.0.1 release; **state:** merged 2026-10-29 as [Release PR #506](https://github.com/EBRLLC/HERDHARBOR-APP/pull/506) and live in production since 2026-11-25 (Pages run #83, `main` commit `51bd762`). See `RELEASE_NOTES-v2.0.2.md`.

**Goal:** make the normalized per-record store the verified source of truth while protecting every existing device and all ten known Auth accounts. Never treat missing cloud data as proof of an empty offline device. Keep the legacy snapshots available for recovery until their retirement is independently approved.

### Required review stack
- S18: normalized-primary record CAS/outbox, cloud authority and account-boundary safeguards.
- S19: encrypted, readback-verified off-host recovery plan; serializable, digest-guarded account cutover tools.
- S20: controlled sign-in/update migration, normalized-only signup initialization, server readiness/compatibility checks, first-save protection.
- S21: fail-closed authority reads, update consent and cross-account/session fencing.
- S22: old-client signup compatibility, stale authority response protection, normalized-only downgrade prevention and explicit reconciliation of pre-existing Auth-only accounts.

### 2.0.2 hard release gates (historical pre-merge contract; completion evidence lives in PR #506 and `docs/2.0.2-*`)
- [ ] Explicit owner authorization for any paid isolated Supabase staging resources; no cost incurred without approval.
- [ ] Actual staging Auth-trigger, RLS, first-record, dual-write-to-normalized, rollback and downgrade tests on a disposable, isolated database.
- [ ] Independently exported and restored backups of each account before any promotion, with digest/readback verification and tested recovery.
- [ ] Reconcile all **ten** known Auth users (five original migration cohort, five previously Auth-only) and device-local unsynced work before provisioning or promotion.
- [ ] Old 2.0.0/2.0.1 PWA and real iOS/Android upgrade acceptance; verify changes made during hydration, account A→B→A, offline outbox, conflict recovery and cross-device sync.
- [ ] Rename S18–S22 version-specific source/test/migration identifiers to 2.0.2 as appropriate and update release isolation tests; no deploy or automatic migration based only on green CI.

### Exit criteria
- New accounts use normalized authority after validated server initializer deployment; existing accounts move only after recoverable, individually verified migrations.
- Cloud saves and refreshes remain accurate across offline, dirty drafts, two devices and changed accounts; no successful-save claims while uncommitted work exists.
- Legacy snapshots remain intact until an independent later deprecation decision. (#506 was merged after #505, as required.)

---

# Release 2.0.3 — Distribution and Install Quality

**State:** the 2.0.3 B01–B14 development stack (rabbit genetics, breeding integrity, canine/feline/cavy identity and reproduction, breeder dashboard, integration hardening) was merged into `main` on 2026-11-17, but the 2.0.3 release identity was never activated (`docs/2.0.3-release-candidate.json`: `prepared-not-activated`); production reports 2.0.2. The distribution/install scope below is still planned.

**Goal:** finish platform distribution without mixing store work into feature or storage migration releases.

### Stack 2.0.3-A — Android production release
- Final Play Console production package review.
- Validate signing, package/version identity, deep links, install/update behavior, notification/permission behavior, and PWA/TWA fallback.
- Publish only after store-side production confirmation.

### Stack 2.0.3-B — iOS distribution path
- Define the iOS packaging strategy.
- Add the required iOS project/package and store metadata.
- Verify sign-in, camera/photo access, file export, offline/update behavior, and account switching on iOS.
- Do not claim App Store availability before store confirmation.

### Stack 2.0.3-C — Install/update reliability
- Harden PWA update prompts and stale-cache retirement.
- Verify recovery does not require clearing browser/site data.
- Add production install/update smoke tests for desktop, Android, and iOS-supported web install paths.

### 2.0.3 exit criteria
- Store availability claims match actual store status.
- App updates preserve user data/session boundaries.
- PWA and packaged-app release identities remain traceable to reviewed commits.

---

# Release 2.0.4 — Shared Pedigree Integrity and Species Genetics Foundation

**State:** draft [PR #545](https://github.com/EBRLLC/HERDHARBOR-APP/pull/545); not merged, not deployed, version identity not bumped. It must pass its own release gates (exact-head CI, staging and upgrade acceptance, owner approval) and a separate manual Pages dispatch.

---

# Release 2.1.0 — Marketplace Production Completion

**Goal:** turn the Marketplace from a feature set into a complete production transaction workflow while keeping it a web Marketplace connected to HerdHarbor accounts.

### Stack 2.1-A — Listing and discovery hardening
- Finalize public browse, filters, listing detail, pedigree preview, seller profile, listing states, and responsive UX.
- Verify no public phone/email leakage.
- Keep public photo paths free of authentication UUID exposure.

### Stack 2.1-B — Messaging reliability
- Make buyer-to-seller conversations reliable across reconnect, refresh, and account switching.
- Enforce one canonical conversation for the same buyer/listing pair.
- Enforce exactly-once unread counting semantics.
- Add message delivery/recovery acceptance tests.

### Stack 2.1-C — Moderation and owner controls
- Preserve separate seller suspension and Marketplace suspension.
- Verify owner/admin moderation boundaries.
- Add auditable moderation actions.
- Keep ordinary members isolated from other members' listings-management/messages data.

### Stack 2.1-D — Sale-to-transfer continuity
- Reuse the existing Marketplace listing linkage and canonical ownership-transfer engine.
- Make sold-listing → transfer → buyer acceptance → new-owner package one coherent workflow.
- Do not create another transfer table or transfer lifecycle.

### Stack 2.1-E — Marketplace operations
- Notification preferences and useful transaction notifications.
- Abuse/report handling.
- Operational metrics that do not expose private message content.
- Final end-to-end Marketplace production acceptance.

### 2.1.0 exit criteria
- listing, messaging, moderation, sold-state, transfer, and buyer acceptance work as one tested lifecycle;
- account isolation is preserved;
- no duplicate transfer or messaging persistence path exists.

---

# Release 2.1.1 — Business Membership

**Goal:** release Business only when it has a real product boundary instead of exposing an unfinished tier.

### Work
- Define Business entitlements separately from Member.
- Define business account ownership and staff roles.
- Keep only the owner able to promote another member to admin unless a later explicit security model supersedes that rule.
- Define seat/member limits, billing behavior, role removal, ownership transfer, and audit history.
- Protect herd/account data when staff access changes.
- Add Business signup, billing, downgrade, and cancellation behavior without deleting farm records.

### Exit criteria
- role escalation cannot occur client-side;
- billing/role changes cannot orphan or expose herd data;
- Business has enough differentiated workflow value to justify public release.

---

# Release 2.2.0 — Farm Operations and Decision Support

**Goal:** improve daily utility after the platform, AI, Marketplace, and Business foundations are stable.

### Work
- Consolidated today/this-week farm dashboard.
- Breeding/litter next-action improvements.
- Health follow-up and recurring care workflow improvements.
- Production and profitability reporting refinements.
- Better customer/reservation/sale status visibility.
- Export/report bundles using the shared document engine.
- Performance work on large herds and long record histories.

### Guardrails
- reuse existing analytics, breeding, health, task, sales, and document engines;
- no parallel dashboard-specific stores;
- derived insights must remain traceable to canonical records.

---

# Release 2.3.0 — Legacy Retirement and Sync Scale

**Goal:** measure 2.0.2's normalized production authority at scale and consider a later independent legacy-deprecation release only after extensive recovery evidence supports it.

### Work
- Measure reconciliation, conflict, rollback, and recovery behavior following verified 2.0.2 cutover.
- Add scale/performance limits, account-restore testing and recovery drills.
- Evaluate retirement of legacy recovery/full-state paths only after an explicit reviewed deprecation plan and recovery evidence prove they are no longer needed.

### Exit criteria
- no account requires manual local-storage clearing as normal recovery;
- cross-device conflicts remain safe;
- rollback remains available until the retained path is formally retired;
- migration does not create a second long-term sync authority.

---

## Explicitly deferred

These are not allowed to silently enter an earlier release:

- public multi-photo pedigree merge before deterministic provenance/conflict handling is complete;
- public Business tier before roles, billing, data ownership, and audit behavior are complete;
- retirement of legacy sync recovery solely because normalized sync appears stable for a small cohort;
- a second Marketplace, transfer, pedigree, billing, document, sync, or AI persistence engine;
- public claims of Google Play or Apple App Store availability before the stores confirm production publication.

## Priority order

1. Phase 0 — repository/release governance
2. 2.0.1 — canine pedigrees, optional AI and S1–S17 stability (merged 2026-10-26)
3. 2.0.2 — normalized cloud primary, account migration and recovery (merged 2026-10-29; production)
4. 2.0.3 — distribution/install quality (B01–B14 code on `main`, identity not activated); 2.0.4 — pedigree integrity and species genetics (draft #545)
5. 2.1.0 — Marketplace production completion
6. 2.1.1 — Business membership
7. 2.2.0 — farm operations/decision support
8. 2.3.0 — legacy retirement decision and sync scale

This order intentionally keeps high-risk infrastructure, AI, Marketplace, billing/roles, and sync changes in separate releases so failures can be isolated and rolled back without unwinding unrelated product work.

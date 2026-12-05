# HerdHarbor 2.0.2 — Release Notes

**Status: live in production.** HerdHarbor 2.0.2 (build `v2.0.2-release-1`) was deployed to `https://app.herdharbor.com` on 2026-11-25 by the manually dispatched [production Pages verification run #83](https://github.com/EBRLLC/HERDHARBOR-APP/actions/runs/45749904984) against `main` commit `51bd762`. Merging to `main` does not deploy; production changes only through that manual workflow. Android `versionName` is `2.0.2` (`versionCode` 21). Google Play and the Apple App Store are not yet production-published.

These notes are compiled from the merged pull requests and repository documents listed below. They do not add claims beyond those sources.

## What 2.0.2 is

- **Normalized-primary cloud storage** — [PR #506](https://github.com/EBRLLC/HERDHARBOR-APP/pull/506), merged 2026-10-29 (S18–S22): normalized per-record cloud store with compare-and-swap (CAS) and outbox, a controlled sign-in/update migration, normalized-only signup initialization, fail-closed authority reads with update consent and cross-account/session fencing, and explicit handling for Auth-only accounts that have no server-side cloud save (owner-approved first-login reconciliation; never initialised empty).
- **Recovery protections** — a recovery/rollback guard that blocks an unsafe normalized-to-legacy downgrade without fresh recovery materialization, and in-database release escrow of original account cloud state. Legacy snapshots are retained for recovery until their retirement is separately approved.
- **Separated merge and deploy** — the production Pages workflow has no `main` push trigger. It runs only from a manual dispatch with explicit approval and the exact reviewed `main` SHA.
- **Includes 2.0.1** — canine breeder-managed identities and unofficial pedigrees, optional AI access controls and S1–S17 stability/security/PWA safeguards, merged earlier as [PR #505](https://github.com/EBRLLC/HERDHARBOR-APP/pull/505) on 2026-10-26 (see `RELEASE_NOTES-v2.0.1.md`). 2.0.1 itself was never a separate production deployment.

Technical evidence and operator procedure: `docs/2.0.2-staging-execution-evidence.md` and `docs/2.0.2-controlled-tester-release-runbook.md`.

## Changes merged to `main` after #506 and included in the deployed commit

The deployed commit `51bd762` is the `main` tip at deploy time, so it also contains these merged changes (the release identity stayed 2.0.2):

- Rabbit Genetics screens: outdated Alpha branding removed ([#518](https://github.com/EBRLLC/HERDHARBOR-APP/pull/518)); rabbit genetics inheritance work ([#519](https://github.com/EBRLLC/HERDHARBOR-APP/pull/519)).
- Dashboard: fix for a TypeError after verified cloud hydration (commit `0262e397`).
- Canine: dog breeding and whelping profile actions restored ([#521](https://github.com/EBRLLC/HERDHARBOR-APP/pull/521)).
- Subscription iOS responsive layout fix ([#522](https://github.com/EBRLLC/HERDHARBOR-APP/pull/522)).
- 2.0.2 stability, performance, AI and UI hardening ([#523](https://github.com/EBRLLC/HERDHARBOR-APP/pull/523)).
- Full portrait rabbit photos preserved in printed documents (commit `1dc0d867`).
- 2.0.3 B01–B14 stack merged 2026-11-17 (rabbit genetics, breeding integrity, canine/feline/cavy identity and reproduction, breeder dashboard, integration hardening). The 2.0.3 release identity was **not** activated: `docs/2.0.3-release-candidate.json` is `prepared-not-activated`, so production reports 2.0.2.
- Hotfix [#541](https://github.com/EBRLLC/HERDHARBOR-APP/pull/541): block legacy writes after normalized cutover and repair sync indicators.
- Cavy genetics scientific inheritance ([#540](https://github.com/EBRLLC/HERDHARBOR-APP/pull/540)), sales payment and button reliability hotfix ([#542](https://github.com/EBRLLC/HERDHARBOR-APP/pull/542)), button reliability audit with guarded UI actions ([#543](https://github.com/EBRLLC/HERDHARBOR-APP/pull/543)) and rabbit "learn from recorded offspring" kit inheritance ([#544](https://github.com/EBRLLC/HERDHARBOR-APP/pull/544)).

## Not part of 2.0.2

- Release 2.0.4 ([draft PR #545](https://github.com/EBRLLC/HERDHARBOR-APP/pull/545)) is not merged or deployed.
- Android/iOS store publication, public AI enablement, Business tier and Marketplace completion remain gated by their own releases (see `ROADMAP.md`).

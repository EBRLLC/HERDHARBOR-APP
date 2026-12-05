# HerdHarbor Release Status

Updated: 2026-12-05

- Stable production version: 2.0.2 (build `v2.0.2-release-1`, `main` commit `51bd762`)
- Stable production channel: web / installable PWA (`https://app.herdharbor.com`)
- Production deployed: 2026-11-25 by the manually dispatched [Pages verification run #83](https://github.com/EBRLLC/HERDHARBOR-APP/actions/runs/45749904984); merging to `main` does not deploy
- Active development version: 2.0.4 — shared pedigree integrity and species genetics (draft [PR #545](https://github.com/EBRLLC/HERDHARBOR-APP/pull/545), not merged, version identity not bumped)
- 2.0.1 — canine pedigrees, optional AI and S1–S17 stabilization ([PR #505](https://github.com/EBRLLC/HERDHARBOR-APP/pull/505)): merged 2026-10-26; superseded as the production identity by 2.0.2
- 2.0.2 — normalized-primary cloud storage, signup migration, recovery and account cutover ([PR #506](https://github.com/EBRLLC/HERDHARBOR-APP/pull/506)): merged 2026-10-29; live in production since 2026-11-25
- 2.0.3 — B01–B14 work merged into `main` on 2026-11-17 but the release identity was never activated (`docs/2.0.3-release-candidate.json`: `prepared-not-activated`); production still reports 2.0.2. The Android/iOS distribution scope previously planned for 2.0.3 is still listed under Release 2.0.3 in `ROADMAP.md`
- Release gate: a new release requires a reviewed PR, green exact-head CI, owner acceptance and a separate manual Pages dispatch for the exact `main` SHA; green CI does not authorize publication
- Google Play: not yet production-published
- Apple App Store: not yet production-published
- AI-assisted paper pedigree, photo entry, and voice entry: deployed behind controlled access; not yet generally public

## Production authority

The normalized-primary cloud code (S18–S22) and its Auth trigger were merged through [PR #506](https://github.com/EBRLLC/HERDHARBOR-APP/pull/506); per-account promotion remains controlled and owner-approved, and legacy snapshots are retained for recovery until their retirement is separately approved. Any further change to production cloud authority, SQL or Edge Functions (including the 2.0.4 signup-plan provisioning SQL) needs its own owner approval and must not be assumed from a merge.


Production code must originate from a reviewed pull request with green required CI. Direct commits to `main` are not an approved release path.

Emergency production changes must:
1. use a dedicated hotfix branch;
2. open a pull request to `main`;
3. pass the same required CI as normal changes;
4. document the incident and rollback path in the PR.

The exact production commit must remain traceable to its pull request and release checks.

## Canonical architecture guardrail

The duplicate-engine audit is a permanent release gate. New work must reuse the established canonical transfer, pedigree, document, sync, billing, Marketplace, and AI persistence authorities instead of introducing parallel lifecycle or persistence engines.

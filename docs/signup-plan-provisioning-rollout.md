# Staging signup plan rollout

Keep registration gated until the migration and staging checks pass. Use only the isolated staging project. The checked-in migration must run inside one transaction; the smoke test can run in the same transaction before commit. It verifies Free and Junior membership rows, normalized cloud initialization, referral-choice persistence, and rejection of any metadata request for administrative access. All synthetic rows roll back.

Next deploy the matching `registration-referral` and `subscription-billing` Edge Functions to staging, followed by a staging-configured client build. Verify two different new email addresses, one default Free and one explicitly Junior, through email confirmation, the label and five-active-animal limit, and loading the first cloud save in a fresh session. Two simultaneous Supabase email identities cannot share one exact email address. Do not delete or modify an existing identity just to reuse its address.

The 2.0.5 client explicitly sends Free by default and requires herdharbor_signup_plan_ready() before creating an account. Old 2.0.4 clients that omit the plan field retain the previous Junior provisioning during the rolling upgrade. The trigger gives only Free or Junior; no paid entitlement is granted from signup metadata. A verified provider subscription or a verified separately selected Member trial still takes precedence. Existing account_access rows are unchanged. Coordinate SQL, Edge Functions, and the client as a release; do not deploy this change in isolation to production.

## Release identity and pre-release checks

- Keep the current release identity until cutover. In the release commit, align the shared build/release descriptor, package and PWA manifests, offline cache and generated asset manifest, deployment workflow defaults, Android version, and monitoring/acceptance labels. Cloud-sync telemetry reads the shared build version and retains its separate component build identifier.
- Generate and verify the staged asset manifest; record the required offline shell count and review budget before adding mandatory modules.
- Before treating imported pedigree changes as production-safe, test a sanitized copy of a representative messy import in a non-production environment. Verify unrelated edits still save, existing errors can be corrected, and net-new invalid links are rejected without changing the original records. Do not use production records directly.
- Track skipped hosted Auth and Pages gates separately from local browser or SQL results. Document any explicitly waived acceptance test without marking it as passed.

### 2.0.5 release workflow

- Current candidate branch: `release/2.0.5-coordinated`; source PR #561. The release identity is 2.0.5 (native versionCode 23).
- Run the hosted staging authentication workflow with membership acceptance on the exact owner-controlled release branch. It generates and removes synthetic Free, Junior and Member accounts; checks authenticated billing snapshots, referral isolation, and normalized storage; no Stripe checkout or actual email delivery is attempted.
- The original S20 negative compatibility check remains independently required. Do not count generic GoTrue failures as a pass.
- Do not deploy production until an independently verified encrypted backup is available, exact candidate regression CI and hosted membership acceptance pass, and a coordinated SQL, Edge Function, and Pages cutover is ready. Production Pages remains manual and exact-SHA approved.

### Recovery regression checks

- Restore a backup with an existing pedigree issue into a clean, empty workspace. The restore should warn before replacing records, preserve the original links for review and repair, and still enforce the plan limit. Ordinary edits must continue rejecting new invalid links. Also try a malformed record collection and confirm the original workspace reloads unchanged, with no restore or attachment migration started.
- Migrate a legacy pedigree with whitespace in its saved ID, then confirm the source can be opened and included in a backup. Attachment writes and reads must use the exact same ID.
- Simulate a stalled password sign-in. A retry should start after the timeout, and a late credential response from the expired request must not take over the persistent session. The cancelable credential exchange does not create a second Supabase client.

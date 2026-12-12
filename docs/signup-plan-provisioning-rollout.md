# Staging signup plan rollout

Keep registration gated until the migration and staging checks pass. Use only the isolated staging project. The checked-in migration must run inside one transaction; the smoke test can run in the same transaction before commit. It verifies Free and Junior membership rows, normalized cloud initialization, referral-choice persistence, and rejection of any metadata request for administrative access. All synthetic rows roll back.

Next deploy the matching `registration-referral` and `subscription-billing` Edge Functions to staging, followed by a staging-configured client build. Verify two different new email addresses, one default Free and one explicitly Junior, through email confirmation, the label and five-active-animal limit, and loading the first cloud save in a fresh session. Two simultaneous Supabase email identities cannot share one exact email address. Do not delete or modify an existing identity just to reuse its address.

The 2.0.5 client explicitly sends Free by default and requires herdharbor_signup_plan_ready() before creating an account. Old 2.0.4 clients that omit the plan field retain the previous Junior provisioning during the rolling upgrade. The trigger gives only Free or Junior; no paid entitlement is granted from signup metadata. A verified provider subscription or a verified separately selected Member trial still takes precedence. Existing account_access rows are unchanged. Coordinate SQL, Edge Functions, and the client as a release; do not deploy this change in isolation to production.

## Release identity and pre-release checks

- Keep the current release identity until cutover. In the release commit, align the shared build/release descriptor, package and PWA manifests, offline cache and generated asset manifest, deployment workflow defaults, Android version, and monitoring/acceptance labels. Cloud-sync telemetry reads the shared build version and retains its separate component build identifier.
- Generate and verify the staged asset manifest; record the required offline shell count and review budget before adding mandatory modules.
- Before treating imported pedigree changes as production-safe, test a sanitized copy of a representative messy import in a non-production environment. Verify unrelated edits still save, existing errors can be corrected, and net-new invalid links are rejected without changing the original records. Do not use production records directly.
- Track skipped hosted Auth and Pages gates separately from local browser or SQL results. Document any explicitly waived acceptance test without marking it as passed.

### 2.0.4 release workflow

- The 2.0.4 PR runs the read-only Pages source check. It does not publish.
- To run hosted Auth/REST/RPC against the isolated synthetic staging users, manually dispatch the release-candidate CI on `feature/2.0.4-shared-pedigree-integrity` with `run_staging_auth` enabled. This does not send signup emails or verify the inbox confirmation flow.
- Production Pages remains manual and requires approval, the exact merged main SHA, and the approved app version. The generated build, PWA manifest and monitoring release must agree with that version; monitoring also has to match the approved SHA. Keep the checked-in release at 2.0.2 until the separate coordinated cutover.

### Recovery regression checks

- Restore a backup with an existing pedigree issue into a clean, empty workspace. The restore should warn before replacing records, preserve the original links for review and repair, and still enforce the plan limit. Ordinary edits must continue rejecting new invalid links. Also try a malformed record collection and confirm the original workspace reloads unchanged, with no restore or attachment migration started.
- Migrate a legacy pedigree with whitespace in its saved ID, then confirm the source can be opened and included in a backup. Attachment writes and reads must use the exact same ID.
- Simulate a stalled password sign-in. A retry should start after the timeout, and a late credential response from the expired request must not take over the persistent session. The cancelable credential exchange does not create a second Supabase client.

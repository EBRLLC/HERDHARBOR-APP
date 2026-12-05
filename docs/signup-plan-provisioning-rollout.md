# Staging signup plan rollout

Keep registration gated until the migration and staging checks pass. Use only the isolated staging project. The checked-in migration must run inside one transaction; the smoke test can run in the same transaction before commit. It verifies Free and Junior membership rows, normalized cloud initialization, referral-choice persistence, and rejection of any metadata request for administrative access. All synthetic rows roll back.

Next deploy the matching `registration-referral` and `subscription-billing` Edge Functions to staging, followed by a staging-configured client build. Verify two different new email addresses, one default Free and one explicitly Junior, through email confirmation, the label and five-active-animal limit, and loading the first cloud save in a fresh session. Two simultaneous Supabase email identities cannot share one exact email address. Do not delete or modify an existing identity just to reuse its address.

The default trigger gives only Free or Junior; no paid entitlement is granted from signup metadata. A verified provider subscription or a verified separately selected Member trial still takes precedence. Existing account_access rows are unchanged. Coordinate SQL, Edge Functions, and the client as a release; do not deploy this change in isolation to production.

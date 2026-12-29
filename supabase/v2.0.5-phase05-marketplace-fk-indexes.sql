-- HerdHarbor 2.0.5 / Phase 05 F006 — marketplace foreign-key indexes.
-- Production catalog preflight: all nine named FKs exist, no valid full
-- covering index starts with their FK column (2026-12-29).
-- REVIEW REQUIRED: do not apply until the owner approves this PR.
-- Execute with psql autocommit ON, one CREATE INDEX CONCURRENTLY statement
-- per transaction. Do not use BEGIN/COMMIT, psql --single-transaction,
-- a transaction-wrapping migration runner, or a multi-statement SQL request.
-- Example after approval: psql -X -v ON_ERROR_STOP=1 -f <this-file>
-- Recheck FK coverage and index validity immediately before and after apply.
-- IF NOT EXISTS does not repair a same-name invalid index: stop and inspect
-- any such index before retrying. Do not drop it automatically.
-- No table, data, constraint, permission, or RLS changes.

CREATE INDEX CONCURRENTLY IF NOT EXISTS marketplace_account_suspensions_lifted_by_idx
  ON public.marketplace_account_suspensions USING btree (lifted_by);

CREATE INDEX CONCURRENTLY IF NOT EXISTS marketplace_account_suspensions_suspended_by_idx
  ON public.marketplace_account_suspensions USING btree (suspended_by);

CREATE INDEX CONCURRENTLY IF NOT EXISTS marketplace_blocks_blocked_id_idx
  ON public.marketplace_blocks USING btree (blocked_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS marketplace_conversations_created_by_idx
  ON public.marketplace_conversations USING btree (created_by);

CREATE INDEX CONCURRENTLY IF NOT EXISTS marketplace_listing_photos_seller_id_idx
  ON public.marketplace_listing_photos USING btree (seller_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS marketplace_moderation_actions_moderator_id_idx
  ON public.marketplace_moderation_actions USING btree (moderator_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS marketplace_reports_reported_user_id_idx
  ON public.marketplace_reports USING btree (reported_user_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS marketplace_user_warnings_issued_by_idx
  ON public.marketplace_user_warnings USING btree (issued_by);

CREATE INDEX CONCURRENTLY IF NOT EXISTS marketplace_user_warnings_report_id_idx
  ON public.marketplace_user_warnings USING btree (report_id);

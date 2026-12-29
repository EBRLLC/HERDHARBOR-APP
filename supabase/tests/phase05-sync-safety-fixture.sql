-- Synthetic fixture only. The runner relocates the actual migration into pg_temp.
-- No auth.users, hosted accounts, or public application rows are used.
create temp table herdharbor_sync_manifest(
 user_id uuid primary key, cutover_stage text not null default 'legacy', sync_generation bigint not null default 0,
 metadata jsonb not null default '{}', normalized_verified_at timestamptz, legacy_snapshot_updated_at timestamptz,
 schema_version integer not null default 2,last_backfill_at timestamptz);
create temp table herdharbor_sync_records(
 user_id uuid, namespace text, record_id text, payload jsonb, payload_checksum text,
 record_version bigint not null default 1, deleted_at timestamptz,
 primary key(user_id,namespace,record_id));
create temp table herdharbor_sync_cohort(user_id uuid,enabled boolean,cohort text);
create temp table herdharbor_user_data(user_id uuid primary key,app_state jsonb not null,updated_at timestamptz not null default now());
-- HH_PHASE05_MIGRATION
create trigger herdharbor_legacy_write_cutover_guard
before insert or update or delete on pg_temp.herdharbor_user_data
for each row execute function pg_temp.herdharbor_block_legacy_write_after_normalized();

do $phase05$
declare
 u uuid := '00000000-0000-4000-8000-000000000051';
 v uuid := '00000000-0000-4000-8000-000000000052';
 base_meta jsonb := jsonb_build_object('normalized_authority_ready',true,'normalized_authority_version','record-authority-v1',
   'normalized_writer_ready',true,'normalized_writer_version','record-cas-v1','normalized_namespace','legacy-state',
   'normalized_format_version',2,'source_checksum','verified','verified_checksum','verified',
   'normalized_record_count',1,'verification_record_count',1,'legacy_recovery_lock',false);
 rev timestamptz;
 next_rev timestamptz;
 result jsonb;
begin
 perform set_config('herdharbor.phase05_fixture_uid',u::text,true);
 insert into pg_temp.herdharbor_sync_manifest values(u,'normalized',4,base_meta||'{"s20_signup_normalized_only":true}',now(),null);
 insert into pg_temp.herdharbor_sync_records(user_id,namespace,record_id,payload,payload_checksum)
 values(u,'legacy-state','a','{"value":1}','one'),(v,'legacy-state','a','{"value":99}','other');
 begin
   perform pg_temp.herdharbor_sync_materialize_legacy_recovery('{}',4);
   raise exception 'TEST_NORMALIZED_ONLY_RECOVERY_ALLOWED';
 exception when sqlstate '55000' then
   if SQLERRM<>'HH_S20_NORMALIZED_ONLY_ROLLBACK_FORBIDDEN' then raise; end if;
 end;
 if exists(select 1 from pg_temp.herdharbor_user_data where user_id=u)
   or exists(select 1 from pg_temp.herdharbor_sync_manifest where user_id=u and (metadata->>'legacy_recovery_lock')::boolean)
 then raise exception 'TEST_RECOVERY_SIDE_EFFECT'; end if;
 result:=pg_temp.herdharbor_sync_apply_record_group_internal_v184(
   '[{"namespace":"legacy-state","record_id":"a","expected_version":1,"payload":{"value":2},"payload_checksum":"two"}]',
   'record-cas-v1');
 if not (result->>'ok')::boolean or (result->>'generation')::bigint<>5
   or (select payload->>'value' from pg_temp.herdharbor_sync_records where user_id=v and record_id='a')<>'99'
 then raise exception 'TEST_GROUP_WRITE_FAILED'; end if;
 -- Atomic failure must leave the first put and generation unchanged.
 begin
   perform pg_temp.herdharbor_sync_apply_record_group_internal_v184(
     '[{"namespace":"legacy-state","record_id":"a","expected_version":1,"payload":{"value":3},"payload_checksum":"three"},{"namespace":"legacy-state","record_id":"missing","expected_version":9,"payload":{"value":3},"payload_checksum":"bad"}]',
     'record-cas-v1');
   raise exception 'TEST_GROUP_CONFLICT_ALLOWED';
 exception when sqlstate '40001' then
   if SQLERRM<>'HH_SYNC_CONFLICT' then raise; end if;
 end;
 if (select payload->>'value' from pg_temp.herdharbor_sync_records where user_id=u and record_id='a')<>'2'
   or (select sync_generation from pg_temp.herdharbor_sync_manifest where user_id=u)<>5
 then raise exception 'TEST_PARTIAL_GROUP'; end if;
 perform set_config('herdharbor.phase05_fixture_uid',v::text,true);
 insert into pg_temp.herdharbor_sync_manifest values(v,'dual_write',3,base_meta,clock_timestamp(),null);
 insert into pg_temp.herdharbor_sync_cohort values(v,true,'internal_test');
 insert into pg_temp.herdharbor_user_data(user_id,app_state,updated_at) values(v,'{"animals":[]}',now()-interval '5 years') returning updated_at into rev;
 if rev<now() then raise exception 'TEST_CALLER_REVISION_ACCEPTED'; end if;
 update pg_temp.herdharbor_sync_manifest set legacy_snapshot_updated_at=rev,normalized_verified_at=clock_timestamp() where user_id=v;
 update pg_temp.herdharbor_user_data set app_state='{"animals":[{"id":"later"}]}',updated_at=rev where user_id=v returning updated_at into next_rev;
 if next_rev<=rev then raise exception 'TEST_REVISION_NOT_ADVANCED'; end if;
 begin
   perform pg_temp.herdharbor_sync_activate_normalized_authority(3,'record-cas-v1','legacy-state',2,'record-authority-v1');
   raise exception 'TEST_STALE_ACTIVATION_ALLOWED';
 exception when sqlstate '40001' then
   if SQLERRM<>'HH_SYNC_LEGACY_REVISION_CHANGED' then raise; end if;
 end;
 if (select cutover_stage from pg_temp.herdharbor_sync_manifest where user_id=v)<>'dual_write'
 then raise exception 'TEST_STALE_ACTIVATION_SIDE_EFFECT'; end if;
 begin
   perform pg_temp.herdharbor_sync_apply_batch('[]','[]',jsonb_build_object('expected_generation',3,'legacy_snapshot_updated_at',rev));
   raise exception 'TEST_STALE_BATCH_ALLOWED';
 exception when sqlstate '40001' then
   if SQLERRM<>'HH_SYNC_LEGACY_REVISION_CHANGED' then raise; end if;
 end;
 begin
   perform pg_temp.herdharbor_sync_mark_verified(3,'verified',1);
   raise exception 'TEST_STALE_VERIFICATION_ALLOWED';
 exception when sqlstate '40001' then
   if SQLERRM<>'HH_SYNC_LEGACY_REVISION_CHANGED' then raise; end if;
 end;
 result:=pg_temp.herdharbor_sync_apply_batch('[]','[]',jsonb_build_object('expected_generation',3,'legacy_snapshot_updated_at',next_rev));
 if (result->>'generation')::bigint<>4 or (select normalized_verified_at from pg_temp.herdharbor_sync_manifest where user_id=v) is not null
 then raise exception 'TEST_REVISION_ONLY_BATCH_FAILED'; end if;
 result:=pg_temp.herdharbor_sync_mark_verified(4,'verified',1);
 if (result->>'verified_at')::timestamptz<next_rev then raise exception 'TEST_VERIFICATION_CLOCK_STALE'; end if;
 result:=pg_temp.herdharbor_sync_activate_normalized_authority(4,'record-cas-v1','legacy-state',2,'record-authority-v1');
 if not (result->>'ok')::boolean then raise exception 'TEST_FRESH_ACTIVATION_FAILED'; end if;
 begin
   update pg_temp.herdharbor_user_data set app_state='{}' where user_id=v;
   raise exception 'TEST_LEGACY_WRITE_AFTER_ACTIVATION_ALLOWED';
 exception when sqlstate '55000' then
   if SQLERRM<>'HH_SYNC_LEGACY_WRITE_BLOCKED_AFTER_CUTOVER' then raise; end if;
 end;
 result:=pg_temp.herdharbor_sync_materialize_legacy_recovery('{"animals":[{"id":"later"}]}',5);
 if not (result->>'ok')::boolean or not (select (metadata->>'legacy_recovery_lock')::boolean from pg_temp.herdharbor_sync_manifest where user_id=v)
 then raise exception 'TEST_MIGRATED_RECOVERY_FAILED'; end if;
end $phase05$;

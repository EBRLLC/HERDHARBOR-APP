-- S20 / 2.0.1: accounts created AFTER deployment start normalized-only.
-- No backfill, no production cohort change, no legacy cloud row is created.
-- Apply this migration on staging BEFORE publishing the matching 2.0.1 client.
-- Existing users remain unchanged until their individually verified S18 cutover.
begin;

create or replace function public.herdharbor_initialize_normalized_signup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $s20$
declare
  v_empty_checksum constant text := 'hh64:5465b825fabc98ff';
  v_checkpoint_payload constant jsonb := jsonb_build_object(
    'kind', 'snapshot_manifest',
    'format_version', 2,
    'snapshot_checksum', 'hh64:5465b825fabc98ff',
    'entry_count', 0,
    'entries', '[]'::jsonb
  );
  v_checkpoint_checksum constant text := 'hh64:976db5f570268d3b';
begin
  if new.id is null or tg_op <> 'INSERT' then
    raise exception using errcode='22023',message='HH_S20_SIGNUP_INSERT_REQUIRED';
  end if;

  -- Old cached clients do not understand the normalized record writer.
  -- Protect them at the Auth transaction boundary, not just via a new
  -- browser preflight that old PWAs never received. This is a client
  -- compatibility assertion ONLY; never use user metadata for permissions.
  -- Admin/invitation/SSO creation paths must be deliberately upgraded to
  -- provide this capability before enabling the trigger.
  if coalesce(new.raw_user_meta_data ->> 'hh_normalized_signup_client', '')
       <> 'record-cas-v1' then
    raise exception using errcode='23514', message='HH_S20_CLIENT_UPDATE_REQUIRED';
  end if;

  if not public.herdharbor_normalized_signup_ready() then
    raise exception using errcode='55000', message='HH_S20_SIGNUP_PROVISIONING_UNAVAILABLE';
  end if;

  -- This trigger runs in the same transaction that creates auth.users.
  -- Never initialize an account over pre-existing farm data.
  if exists (select 1 from public.herdharbor_user_data where user_id=new.id)
     or exists (select 1 from public.herdharbor_sync_manifest where user_id=new.id)
     or exists (select 1 from public.herdharbor_sync_records where user_id=new.id) then
    raise exception using errcode='23514',message='HH_S20_SIGNUP_ALREADY_HAS_DATA';
  end if;

  insert into public.herdharbor_sync_cohort(user_id,enabled,cohort)
  values(new.id,true,'internal_test');

  -- Existing guarded manifest trigger mandates adjacent transitions.
  -- These transient states are private to this ONE uncommitted transaction.
  -- No legacy application state is written at any point.
  insert into public.herdharbor_sync_manifest (
    user_id,schema_version,cutover_stage,sync_generation,
    normalized_verified_at,metadata
  ) values (
    new.id,2,'legacy',0,now(),
    jsonb_build_object(
      'source_checksum',v_empty_checksum,
      'verified_checksum',v_empty_checksum,
      'normalized_record_count',1,
      'verification_record_count',1,
      'normalized_namespace','legacy-state',
      'normalized_format_version',2,
      'normalized_writer_ready',true,
      'normalized_writer_version','record-cas-v1',
      'normalized_authority_ready',true,
      'normalized_authority_version','record-authority-v1',
      'legacy_recovery_lock',false,
      's20_signup_normalized_only',true,
      'normalized_authority_activated_at',now()
    )
  );

  insert into public.herdharbor_sync_records(
    user_id,namespace,record_id,payload,payload_checksum
  ) values (
    new.id,'legacy-state','snapshot-manifest',
    v_checkpoint_payload,v_checkpoint_checksum
  );

  update public.herdharbor_sync_manifest
    set cutover_stage='shadow'
    where user_id=new.id and cutover_stage='legacy';
  if not found then raise exception 'HH_S20_SIGNUP_SHADOW_FAILED'; end if;

  update public.herdharbor_sync_manifest
    set cutover_stage='dual_write'
    where user_id=new.id and cutover_stage='shadow';
  if not found then raise exception 'HH_S20_SIGNUP_DUAL_WRITE_FAILED'; end if;

  update public.herdharbor_sync_manifest
    set cutover_stage='normalized'
    where user_id=new.id and cutover_stage='dual_write';
  if not found then raise exception 'HH_S20_SIGNUP_AUTHORITY_FAILED'; end if;

  -- A normalized-only signup is NOT in the internal legacy migration cohort.
  delete from public.herdharbor_sync_cohort where user_id=new.id;

  if exists (select 1 from public.herdharbor_user_data where user_id=new.id) then
    raise exception 'HH_S20_UNEXPECTED_LEGACY_ROW';
  end if;
  return new;
end;
$s20$;

revoke all on function public.herdharbor_initialize_normalized_signup()
  from public, anon, authenticated;

drop trigger if exists hh_s20_initialize_normalized_account on auth.users;
create trigger hh_s20_initialize_normalized_account
  after insert on auth.users
  for each row execute function public.herdharbor_initialize_normalized_signup();

-- Normalized-only accounts have NO authoritative legacy snapshot. The existing
-- authenticated stage RPC supports normalized -> dual_write for older breeder
-- recovery. That rollback must never be available to normalized-only signups:
-- otherwise a client could re-enable the legacy full-snapshot writer even
-- though no legacy recovery source was ever recorded.
--
-- This trigger is intentionally restricted to manifests ALREADY normalized.
-- Initial signup's transactional legacy -> shadow -> dual_write -> normalized
-- path remains permitted and invisible to all other transactions.
create or replace function public.herdharbor_guard_normalized_only_signup()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $s20_rollback_guard$
begin
  if old.cutover_stage = 'normalized'
     and old.metadata ->> 's20_signup_normalized_only' = 'true'
     and (
       new.cutover_stage is distinct from 'normalized'
       or new.metadata ->> 's20_signup_normalized_only' is distinct from 'true'
     ) then
    raise exception using errcode = '55000',
      message = 'HH_S20_NORMALIZED_ONLY_ROLLBACK_FORBIDDEN';
  end if;
  return new;
end;
$s20_rollback_guard$;

revoke all on function public.herdharbor_guard_normalized_only_signup()
  from public, anon, authenticated;

drop trigger if exists hh_s20_guard_normalized_only_signup
  on public.herdharbor_sync_manifest;
create trigger hh_s20_guard_normalized_only_signup
  before update on public.herdharbor_sync_manifest
  for each row execute function public.herdharbor_guard_normalized_only_signup();

comment on function public.herdharbor_guard_normalized_only_signup() is
  'S22 safety: forbid a normalized-only signup from downgrading to an unbacked legacy writer or erasing its normalized-only marker.';

-- Anonymous callers receive only a boolean readiness signal.
-- The catalog-only probe needs no elevated privileges; SECURITY INVOKER
-- avoids exposing an unnecessary SECURITY DEFINER RPC to anonymous users. Never expose
-- auth.users, the cohort, or any account identifiers through this endpoint.
-- This prevents a newer client from creating accounts through a legacy
-- registration path if the database migration was not installed first.
create or replace function public.herdharbor_normalized_signup_ready()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $s20_signup_ready$
  select exists (
    select 1
      from pg_catalog.pg_trigger t
     where t.tgrelid in (
       select c.oid from pg_catalog.pg_class c
       join pg_catalog.pg_namespace n on n.oid=c.relnamespace
       where n.nspname='auth' and c.relname='users'
     )
       and t.tgname = 'hh_s20_initialize_normalized_account'
       and t.tgenabled in ('O', 'A')
       and not t.tgisinternal
  ) and exists (
    select 1 from pg_catalog.pg_trigger t
     where t.tgrelid = to_regclass('public.herdharbor_sync_manifest')
       and t.tgname = 'hh_s20_guard_normalized_only_signup'
       and t.tgenabled in ('O', 'A')
       and not t.tgisinternal
  ) and to_regprocedure('public.herdharbor_initialize_normalized_signup()') is not null
    and to_regclass('public.herdharbor_sync_records') is not null
    and to_regclass('public.herdharbor_sync_manifest') is not null
    and to_regclass('public.herdharbor_sync_cohort') is not null
    and to_regclass('public.account_access') is not null
    and exists (
      select 1 from pg_catalog.pg_trigger t
      where t.tgrelid in (
       select c.oid from pg_catalog.pg_class c
       join pg_catalog.pg_namespace n on n.oid=c.relnamespace
       where n.nspname='auth' and c.relname='users'
     )
        and t.tgname='on_herdharbor_user_created'
        and t.tgenabled in ('O','A') and not t.tgisinternal
    )
    and exists (
      select 1 from pg_catalog.pg_trigger t
      where t.tgrelid=to_regclass('public.herdharbor_user_data')
        and t.tgname='herdharbor_legacy_write_cutover_guard'
        and t.tgenabled in ('O','A') and not t.tgisinternal
    )
    and exists (
      select 1 from pg_catalog.pg_trigger t
      where t.tgrelid=to_regclass('public.herdharbor_sync_manifest')
        and t.tgname='herdharbor_sync_manifest_touch'
        and t.tgenabled in ('O','A') and not t.tgisinternal
    )
    and (select count(*) from pg_catalog.pg_class c
         where c.oid in (to_regclass('public.herdharbor_sync_records'),to_regclass('public.herdharbor_sync_manifest'))
           and c.relrowsecurity)=2
    and coalesce(has_table_privilege('authenticated',to_regclass('public.herdharbor_sync_records'),'SELECT'),false)
    and coalesce(has_table_privilege('authenticated',to_regclass('public.herdharbor_sync_manifest'),'SELECT'),false)
    and coalesce(has_function_privilege('authenticated',to_regprocedure('public.herdharbor_sync_cohort_status()'),'EXECUTE'),false)
    and coalesce(has_function_privilege('authenticated',to_regprocedure('public.herdharbor_sync_apply_record(text,text,jsonb,text,bigint,boolean,text)'),'EXECUTE'),false)
    and coalesce(has_function_privilege('authenticated',to_regprocedure('public.herdharbor_sync_apply_record_group(jsonb,text)'),'EXECUTE'),false);
$s20_signup_ready$;

revoke all on function public.herdharbor_normalized_signup_ready()
  from public, anon, authenticated;
grant execute on function public.herdharbor_normalized_signup_ready()
  to anon, authenticated;

-- Do not install a partially functioning registration trigger. If any
-- dependency is missing, abort this migration as one transaction.
do $s20_preflight$
begin
  if not public.herdharbor_normalized_signup_ready() then
    raise exception using errcode='55000',message='HH_S20_SIGNUP_PREREQUISITES_MISSING';
  end if;
end
$s20_preflight$;

-- PostgREST must see the new RPC before the corresponding client build ships.
notify pgrst, 'reload schema';

comment on function public.herdharbor_initialize_normalized_signup() is
  'S20: create a canonical normalized empty record checkpoint and authoritative manifest for each NEW auth user; no legacy data row. Fail the signup transaction on any verification failure.';

commit;

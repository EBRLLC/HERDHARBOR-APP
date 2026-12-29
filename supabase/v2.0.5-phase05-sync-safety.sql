-- HerdHarbor 2.0.5 Phase 05 — additive synchronization integrity repair.
-- Apply after v1.8.4 normalized authority/CAS and v2.0.2 recovery rollback guard.
-- Does not migrate, reset, delete, or rewrite customer records.
-- P05-F002: lock the manifest first for all record writers.
-- P05-F003: reject rollback materialization for normalized-only signups.
-- P05-F004: serialize legacy edits with authority activation and require
-- the exact server legacy revision; contested edits fail closed for retry.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create or replace function public.herdharbor_sync_apply_record_group_internal_v184(
  p_operations jsonb,
  p_writer_version text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_stage text;
  v_metadata jsonb;
  v_writer_version text := nullif(btrim(p_writer_version), '');
  v_operation jsonb;
  v_namespace text;
  v_record_id text;
  v_payload jsonb;
  v_checksum text;
  v_expected bigint;
  v_delete boolean;
  v_rows integer;
  v_record_version bigint;
  v_deleted_at timestamptz;
  v_generation bigint;
  v_operation_count integer;
  v_results jsonb := '[]'::jsonb;
  v_seen text[] := array[]::text[];
  v_key text;
begin
  if v_user is null then
    raise exception using errcode = '42501', message = 'HH_SYNC_AUTH_REQUIRED';
  end if;

  if p_operations is null or jsonb_typeof(p_operations) <> 'array' then
    raise exception using errcode = '22023', message = 'HH_SYNC_INVALID_RECORD_GROUP';
  end if;

  v_operation_count := jsonb_array_length(p_operations);
  if v_operation_count < 1 or v_operation_count > 16 then
    raise exception using errcode = '54000', message = 'HH_SYNC_RECORD_GROUP_LIMIT';
  end if;

  select cutover_stage, metadata
  into v_stage, v_metadata
  from public.herdharbor_sync_manifest
  where user_id = v_user
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'HH_SYNC_MANIFEST_MISSING';
  end if;
  if v_stage not in ('shadow', 'dual_write', 'normalized') then
    raise exception using errcode = '55000', message = 'HH_SYNC_RECORD_WRITER_STAGE_REQUIRED';
  end if;
  if v_metadata -> 'legacy_recovery_lock' = 'true'::jsonb then
    raise exception using errcode = '55000', message = 'HH_SYNC_RECOVERY_IN_PROGRESS';
  end if;

  if v_stage in ('dual_write', 'normalized') then
    if v_metadata -> 'normalized_writer_ready' is distinct from 'true'::jsonb
       or nullif(btrim(v_metadata ->> 'normalized_writer_version'), '') is null then
      raise exception using errcode = '55000', message = 'HH_SYNC_NORMALIZED_WRITER_REQUIRED';
    end if;
    if v_writer_version is null
       or btrim(v_metadata ->> 'normalized_writer_version') <> v_writer_version then
      raise exception using errcode = '55000', message = 'HH_SYNC_WRITER_VERSION_MISMATCH';
    end if;
  end if;

  if v_stage = 'normalized'
     and v_metadata -> 'normalized_authority_ready' is distinct from 'true'::jsonb then
    raise exception using errcode = '55000', message = 'HH_SYNC_NORMALIZED_AUTHORITY_REQUIRED';
  end if;

  for v_operation in select value from jsonb_array_elements(p_operations)
  loop
    if jsonb_typeof(v_operation) <> 'object' then
      raise exception using errcode = '22023', message = 'HH_SYNC_INVALID_RECORD_GROUP';
    end if;

    v_namespace := nullif(btrim(v_operation ->> 'namespace'), '');
    v_record_id := nullif(v_operation ->> 'record_id', '');
    v_checksum := nullif(btrim(v_operation ->> 'payload_checksum'), '');
    v_payload := v_operation -> 'payload';

    if v_operation ? 'deleted' and jsonb_typeof(v_operation -> 'deleted') <> 'boolean' then
      raise exception using errcode = '22023', message = 'HH_SYNC_INVALID_RECORD_GROUP';
    end if;
    v_delete := coalesce((v_operation ->> 'deleted')::boolean, false);

    if v_namespace is null
       or char_length(v_namespace) > 64
       or v_namespace !~ '^[a-z0-9][a-z0-9_-]*$'
       or v_record_id is null
       or char_length(v_record_id) > 160 then
      raise exception using errcode = '22023', message = 'HH_SYNC_INVALID_RECORD_MUTATION';
    end if;

    v_key := v_namespace || ':' || v_record_id;
    if v_key = any(v_seen) then
      raise exception using errcode = '22023', message = 'HH_SYNC_DUPLICATE_RECORD_MUTATION';
    end if;
    v_seen := array_append(v_seen, v_key);

    v_expected := null;
    if v_operation ? 'expected_version' and v_operation ->> 'expected_version' is not null then
      if (v_operation ->> 'expected_version') !~ '^[1-9][0-9]*$' then
        raise exception using errcode = '22023', message = 'HH_SYNC_INVALID_VERSION';
      end if;
      v_expected := (v_operation ->> 'expected_version')::bigint;
    end if;

    if v_delete then
      if v_expected is null then
        raise exception using errcode = '22023', message = 'HH_SYNC_RECORD_VERSION_REQUIRED';
      end if;

      update public.herdharbor_sync_records
      set deleted_at = now()
      where user_id = v_user
        and namespace = v_namespace
        and record_id = v_record_id
        and record_version = v_expected
        and deleted_at is null;
      get diagnostics v_rows = row_count;
    else
      if v_payload is null
         or jsonb_typeof(v_payload) <> 'object'
         or v_checksum is null
         or char_length(v_checksum) > 128 then
        raise exception using errcode = '22023', message = 'HH_SYNC_INVALID_RECORD_MUTATION';
      end if;

      if v_expected is null then
        insert into public.herdharbor_sync_records (
          user_id, namespace, record_id, payload, payload_checksum, deleted_at
        ) values (
          v_user, v_namespace, v_record_id, v_payload, v_checksum, null
        )
        on conflict (user_id, namespace, record_id) do nothing;
        get diagnostics v_rows = row_count;
      else
        update public.herdharbor_sync_records
        set payload = v_payload,
            payload_checksum = v_checksum,
            deleted_at = null
        where user_id = v_user
          and namespace = v_namespace
          and record_id = v_record_id
          and record_version = v_expected
          and deleted_at is null;
        get diagnostics v_rows = row_count;
      end if;
    end if;

    if v_rows <> 1 then
      raise exception using errcode = '40001', message = 'HH_SYNC_CONFLICT';
    end if;

    select record_version, deleted_at
    into v_record_version, v_deleted_at
    from public.herdharbor_sync_records
    where user_id = v_user
      and namespace = v_namespace
      and record_id = v_record_id;

    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'namespace', v_namespace,
      'record_id', v_record_id,
      'record_version', v_record_version,
      'deleted', v_deleted_at is not null
    ));
  end loop;

  update public.herdharbor_sync_manifest
  set
    normalized_verified_at = null,
    metadata = metadata || jsonb_build_object(
      'verified_checksum', null,
      'last_shadow_verified_at', null,
      'verification_record_count', null,
      'last_record_write_at', now()
    ),
    sync_generation = sync_generation + 1
  where user_id = v_user
    and cutover_stage = v_stage
    and coalesce(metadata -> 'legacy_recovery_lock' = 'true'::jsonb, false) = false
    and (
      v_stage = 'shadow'
      or (
        metadata -> 'normalized_writer_ready' = 'true'::jsonb
        and btrim(coalesce(metadata ->> 'normalized_writer_version', '')) = v_writer_version
      )
    )
    and (
      v_stage <> 'normalized'
      or metadata -> 'normalized_authority_ready' = 'true'::jsonb
    )
  returning sync_generation into v_generation;

  if v_generation is null then
    raise exception using errcode = '40001', message = 'HH_SYNC_STAGE_CHANGED';
  end if;

  return jsonb_build_object(
    'ok', true,
    'stage', v_stage,
    'generation', v_generation,
    'operations', v_results
  );
end;
$$;

create or replace function public.herdharbor_sync_materialize_legacy_recovery(
  p_app_state jsonb,
  p_expected_generation bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_stage text;
  v_generation bigint;
  v_metadata jsonb;
  v_updated_at timestamptz;
  v_lock_rows integer;
begin
  if v_user is null then
    raise exception using errcode = '42501', message = 'HH_SYNC_AUTH_REQUIRED';
  end if;
  if p_expected_generation is null or p_expected_generation < 0 then
    raise exception using errcode = '22023', message = 'HH_SYNC_INVALID_GENERATION';
  end if;
  if p_app_state is null or jsonb_typeof(p_app_state) <> 'object' then
    raise exception using errcode = '22023', message = 'HH_SYNC_INVALID_RECOVERY_SNAPSHOT';
  end if;

  select cutover_stage, sync_generation, metadata
  into v_stage, v_generation, v_metadata
  from public.herdharbor_sync_manifest
  where user_id = v_user
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'HH_SYNC_MANIFEST_MISSING';
  end if;
  if v_stage <> 'normalized'
     or v_metadata -> 'normalized_authority_ready' is distinct from 'true'::jsonb then
    raise exception using errcode = '55000', message = 'HH_SYNC_NORMALIZED_AUTHORITY_REQUIRED';
  end if;
  if v_generation <> p_expected_generation then
    raise exception using errcode = '40001', message = 'HH_SYNC_CONFLICT';
  end if;

  -- Normalized-only signups cannot downgrade; do not put them into a
  -- rollback-only lock or create a legacy snapshot that cannot be adopted.
  if v_metadata ->> 's20_signup_normalized_only' = 'true' then
    raise exception using errcode = '55000', message = 'HH_S20_NORMALIZED_ONLY_ROLLBACK_FORBIDDEN';
  end if;

  update public.herdharbor_sync_manifest
  set metadata = metadata || jsonb_build_object(
    'legacy_recovery_lock', true,
    'legacy_recovery_materialized_at', now()
  )
  where user_id = v_user
    and sync_generation = p_expected_generation;
  get diagnostics v_lock_rows = row_count;

  if v_lock_rows <> 1 then
    raise exception using errcode = '40001', message = 'HH_SYNC_CONFLICT';
  end if;

  perform pg_catalog.set_config('herdharbor.normalized_recovery_write', 'on', true);

  insert into public.herdharbor_user_data (user_id, app_state)
  values (v_user, p_app_state)
  on conflict (user_id) do update
    set app_state = excluded.app_state;

  select updated_at
  into v_updated_at
  from public.herdharbor_user_data
  where user_id = v_user;

  return jsonb_build_object(
    'ok', true,
    'stage', v_stage,
    'generation', v_generation,
    'updated_at', v_updated_at
  );
end;
$$;

create or replace function public.herdharbor_block_legacy_write_after_normalized()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_stage text;
  v_recovery_lock boolean := false;
  v_recovery_write boolean := false;
begin
  v_user := case when tg_op = 'DELETE' then old.user_id else new.user_id end;

  if v_user is null then
    raise exception using errcode = '22023', message = 'HH_SYNC_LEGACY_GUARD_USER_REQUIRED';
  end if;

  v_recovery_write := coalesce(
    current_setting('herdharbor.normalized_recovery_write', true),
    ''
  ) = 'on';

  -- UPDATE/DELETE may already own the legacy row. Never wait for
  -- the manifest in the opposite order to CAS, activation or recovery.
  -- NOWAIT converts a contested legacy edit into a retryable conflict.
  begin
    select
      cutover_stage,
      coalesce(metadata -> 'legacy_recovery_lock' = 'true'::jsonb, false)
    into v_stage, v_recovery_lock
    from public.herdharbor_sync_manifest
    where user_id = v_user
    for update nowait;
  exception when lock_not_available then
    raise exception using errcode = '40001', message = 'HH_SYNC_LEGACY_WRITE_RETRY';
  end;

  if (v_stage = 'normalized' or v_recovery_lock) and not v_recovery_write then
    raise exception using
      errcode = '55000',
      message = 'HH_SYNC_LEGACY_WRITE_BLOCKED_AFTER_CUTOVER';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create or replace function public.herdharbor_sync_activate_normalized_authority(
  p_expected_generation bigint,
  p_writer_version text,
  p_namespace text,
  p_format_version integer,
  p_authority_version text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_stage text;
  v_generation bigint;
  v_verified_at timestamptz;
  v_source_revision timestamptz;
  v_live_revision timestamptz;
  v_metadata jsonb;
  v_guard_ready boolean := false;
  v_cohort_ready boolean := false;
  v_activated_at timestamptz := now();
begin
  if v_user is null then
    raise exception using errcode = '42501', message = 'HH_SYNC_AUTH_REQUIRED';
  end if;
  if p_expected_generation is null or p_expected_generation < 0 then
    raise exception using errcode = '22023', message = 'HH_SYNC_INVALID_GENERATION';
  end if;
  if nullif(btrim(p_writer_version), '') is null
     or char_length(btrim(p_writer_version)) > 80
     or nullif(btrim(p_namespace), '') is null
     or char_length(btrim(p_namespace)) > 64
     or p_format_version is null
     or p_format_version < 1
     or nullif(btrim(p_authority_version), '') is null
     or char_length(btrim(p_authority_version)) > 80 then
    raise exception using errcode = '22023', message = 'HH_SYNC_INVALID_AUTHORITY_ACTIVATION';
  end if;

  select exists (
    select 1
    from public.herdharbor_sync_cohort c
    where c.user_id = v_user
      and c.enabled
      and c.cohort = 'internal_test'
  ) into v_cohort_ready;

  if not v_cohort_ready then
    raise exception using errcode = '42501', message = 'HH_SYNC_COHORT_REQUIRED';
  end if;

  select exists (
    select 1
    from pg_catalog.pg_trigger t
    join pg_catalog.pg_class c on c.oid = t.tgrelid
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'herdharbor_user_data'
      and t.tgname = 'herdharbor_legacy_write_cutover_guard'
      and not t.tgisinternal
      and t.tgenabled <> 'D'
  ) into v_guard_ready;

  if not v_guard_ready then
    raise exception using errcode = '55000', message = 'HH_SYNC_LEGACY_GUARD_REQUIRED';
  end if;

  select cutover_stage, sync_generation, normalized_verified_at, metadata, legacy_snapshot_updated_at
  into v_stage, v_generation, v_verified_at, v_metadata, v_source_revision
  from public.herdharbor_sync_manifest
  where user_id = v_user
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'HH_SYNC_MANIFEST_MISSING';
  end if;
  if v_stage <> 'dual_write' then
    raise exception using errcode = '23514', message = 'HH_SYNC_DUAL_WRITE_STAGE_REQUIRED';
  end if;
  if v_generation <> p_expected_generation then
    raise exception using errcode = '40001', message = 'HH_SYNC_CONFLICT';
  end if;
  if v_verified_at is null
     or nullif(btrim(v_metadata ->> 'verified_checksum'), '') is null
     or nullif(btrim(v_metadata ->> 'source_checksum'), '') is null
     or btrim(v_metadata ->> 'verified_checksum') <> btrim(v_metadata ->> 'source_checksum')
     or nullif(btrim(v_metadata ->> 'verification_record_count'), '') is null
     or nullif(btrim(v_metadata ->> 'normalized_record_count'), '') is null
     or (v_metadata ->> 'verification_record_count') !~ '^[0-9]+$'
     or (v_metadata ->> 'normalized_record_count') !~ '^[0-9]+$'
     or (v_metadata ->> 'verification_record_count')::bigint
        <> (v_metadata ->> 'normalized_record_count')::bigint then
    raise exception using errcode = '55000', message = 'HH_SYNC_STAGE_VERIFICATION_REQUIRED';
  end if;
  if v_metadata -> 'normalized_writer_ready' is distinct from 'true'::jsonb
     or btrim(coalesce(v_metadata ->> 'normalized_writer_version', '')) <> btrim(p_writer_version) then
    raise exception using errcode = '55000', message = 'HH_SYNC_NORMALIZED_WRITER_REQUIRED';
  end if;
  if btrim(coalesce(v_metadata ->> 'normalized_namespace', '')) <> btrim(p_namespace)
     or nullif(btrim(v_metadata ->> 'normalized_format_version'), '') is null
     or (v_metadata ->> 'normalized_format_version') !~ '^[1-9][0-9]*$'
     or (v_metadata ->> 'normalized_format_version')::integer <> p_format_version then
    raise exception using errcode = '23514', message = 'HH_SYNC_WRITER_FORMAT_MISMATCH';
  end if;

  -- A matching checkpoint alone is not proof of the latest legacy data.
  -- Lock the legacy row while holding the manifest and reject contention
  -- instead of waiting on a legacy transaction that owns the row first.
  begin
    select d.updated_at into v_live_revision
    from public.herdharbor_user_data d
    where d.user_id = v_user
    for update nowait;
  exception when lock_not_available then
    raise exception using errcode = '40001', message = 'HH_SYNC_LEGACY_WRITE_RETRY';
  end;
  if v_live_revision is null or v_source_revision is null
     or v_live_revision is distinct from v_source_revision
     or v_verified_at < v_live_revision then
    raise exception using errcode = '40001', message = 'HH_SYNC_LEGACY_REVISION_CHANGED';
  end if;

  update public.herdharbor_sync_manifest
  set
    cutover_stage = 'normalized',
    metadata = metadata || jsonb_build_object(
      'normalized_authority_ready', true,
      'normalized_authority_version', btrim(p_authority_version),
      'normalized_authority_activated_at', v_activated_at,
      'legacy_recovery_lock', false
    ),
    sync_generation = sync_generation + 1
  where user_id = v_user
    and sync_generation = p_expected_generation
  returning sync_generation into v_generation;

  if v_generation is null then
    raise exception using errcode = '40001', message = 'HH_SYNC_CONFLICT';
  end if;

  return jsonb_build_object(
    'ok', true,
    'stage', 'normalized',
    'generation', v_generation,
    'authority_version', btrim(p_authority_version),
    'activated_at', v_activated_at
  );
end;
$$;

create or replace function public.set_herdharbor_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- A revision is server-owned and changes even within one transaction.
  -- Recovery timestamps use transaction time, so this also remains newer
  -- than the recovery materialization timestamp.
  if tg_op = 'UPDATE' then
    new.updated_at := greatest(pg_catalog.clock_timestamp(), old.updated_at + interval '1 microsecond');
  else
    new.updated_at := pg_catalog.clock_timestamp();
  end if;
  return new;
end;
$$;

drop trigger if exists set_herdharbor_user_data_updated_at on public.herdharbor_user_data;
create trigger set_herdharbor_user_data_updated_at
before insert or update on public.herdharbor_user_data
for each row execute function public.set_herdharbor_updated_at();

create or replace function public.herdharbor_sync_apply_record_internal_v184(
  p_namespace text,
  p_record_id text,
  p_payload jsonb,
  p_payload_checksum text,
  p_expected_version bigint,
  p_delete boolean,
  p_writer_version text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_namespace text := nullif(btrim(p_namespace), '');
  v_record_id text := nullif(p_record_id, '');
  v_checksum text := nullif(btrim(p_payload_checksum), '');
  v_stage text;
  v_metadata jsonb;
  v_rows integer;
  v_record_version bigint;
  v_generation bigint;
  v_deleted_at timestamptz;
  v_writer_version text := nullif(btrim(p_writer_version), '');
begin
  if v_user is null then
    raise exception using errcode = '42501', message = 'HH_SYNC_AUTH_REQUIRED';
  end if;

  if v_namespace is null
     or char_length(v_namespace) > 64
     or v_namespace !~ '^[a-z0-9][a-z0-9_-]*$'
     or v_record_id is null
     or char_length(v_record_id) > 160 then
    raise exception using errcode = '22023', message = 'HH_SYNC_INVALID_RECORD_MUTATION';
  end if;
  if p_expected_version is not null and p_expected_version < 1 then
    raise exception using errcode = '22023', message = 'HH_SYNC_INVALID_VERSION';
  end if;

  if coalesce(p_delete, false) then
    if p_expected_version is null then
      raise exception using errcode = '22023', message = 'HH_SYNC_RECORD_VERSION_REQUIRED';
    end if;
  else
    if p_payload is null
       or jsonb_typeof(p_payload) <> 'object'
       or v_checksum is null
       or char_length(v_checksum) > 128 then
      raise exception using errcode = '22023', message = 'HH_SYNC_INVALID_RECORD_MUTATION';
    end if;
  end if;

  select cutover_stage, metadata
  into v_stage, v_metadata
  from public.herdharbor_sync_manifest
  where user_id = v_user
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'HH_SYNC_MANIFEST_MISSING';
  end if;
  if v_stage not in ('shadow', 'dual_write', 'normalized') then
    raise exception using errcode = '55000', message = 'HH_SYNC_RECORD_WRITER_STAGE_REQUIRED';
  end if;

  if v_metadata -> 'legacy_recovery_lock' = 'true'::jsonb then
    raise exception using errcode = '55000', message = 'HH_SYNC_RECOVERY_IN_PROGRESS';
  end if;

  if v_stage in ('dual_write', 'normalized') then
    if v_metadata -> 'normalized_writer_ready' is distinct from 'true'::jsonb
       or nullif(btrim(v_metadata ->> 'normalized_writer_version'), '') is null then
      raise exception using errcode = '55000', message = 'HH_SYNC_NORMALIZED_WRITER_REQUIRED';
    end if;
    if v_writer_version is null
       or btrim(v_metadata ->> 'normalized_writer_version') <> v_writer_version then
      raise exception using errcode = '55000', message = 'HH_SYNC_WRITER_VERSION_MISMATCH';
    end if;
  end if;

  if v_stage = 'normalized'
     and v_metadata -> 'normalized_authority_ready' is distinct from 'true'::jsonb then
    raise exception using errcode = '55000', message = 'HH_SYNC_NORMALIZED_AUTHORITY_REQUIRED';
  end if;

  if coalesce(p_delete, false) then
    update public.herdharbor_sync_records
    set deleted_at = now()
    where user_id = v_user
      and namespace = v_namespace
      and record_id = v_record_id
      and record_version = p_expected_version
      and deleted_at is null;
    get diagnostics v_rows = row_count;

    if v_rows <> 1 then
      raise exception using errcode = '40001', message = 'HH_SYNC_CONFLICT';
    end if;
  elsif p_expected_version is null then
    insert into public.herdharbor_sync_records (
      user_id,
      namespace,
      record_id,
      payload,
      payload_checksum,
      deleted_at
    )
    values (
      v_user,
      v_namespace,
      v_record_id,
      p_payload,
      v_checksum,
      null
    )
    on conflict (user_id, namespace, record_id) do nothing;
    get diagnostics v_rows = row_count;

    if v_rows <> 1 then
      raise exception using errcode = '40001', message = 'HH_SYNC_CONFLICT';
    end if;
  else
    update public.herdharbor_sync_records
    set
      payload = p_payload,
      payload_checksum = v_checksum,
      deleted_at = null
    where user_id = v_user
      and namespace = v_namespace
      and record_id = v_record_id
      and record_version = p_expected_version
      and deleted_at is null;
    get diagnostics v_rows = row_count;

    if v_rows <> 1 then
      raise exception using errcode = '40001', message = 'HH_SYNC_CONFLICT';
    end if;
  end if;

  select record_version, deleted_at
  into v_record_version, v_deleted_at
  from public.herdharbor_sync_records
  where user_id = v_user
    and namespace = v_namespace
    and record_id = v_record_id;

  update public.herdharbor_sync_manifest
  set
    normalized_verified_at = null,
    metadata = metadata || jsonb_build_object(
      'verified_checksum', null,
      'last_shadow_verified_at', null,
      'verification_record_count', null,
      'last_record_write_at', now()
    ),
    sync_generation = sync_generation + 1
  where user_id = v_user
    and cutover_stage = v_stage
    and coalesce(metadata -> 'legacy_recovery_lock' = 'true'::jsonb, false) = false
    and (
      v_stage = 'shadow'
      or (
        metadata -> 'normalized_writer_ready' = 'true'::jsonb
        and btrim(coalesce(metadata ->> 'normalized_writer_version', '')) = v_writer_version
      )
    )
    and (
      v_stage <> 'normalized'
      or metadata -> 'normalized_authority_ready' = 'true'::jsonb
    )
  returning sync_generation into v_generation;

  if v_generation is null then
    raise exception using errcode = '40001', message = 'HH_SYNC_STAGE_CHANGED';
  end if;

  return jsonb_build_object(
    'ok', true,
    'stage', v_stage,
    'namespace', v_namespace,
    'record_id', v_record_id,
    'record_version', v_record_version,
    'deleted', v_deleted_at is not null,
    'generation', v_generation
  );
end;
$$;

create or replace function public.herdharbor_sync_apply_batch(
  p_puts jsonb default '[]'::jsonb,
  p_tombstones jsonb default '[]'::jsonb,
  p_manifest_patch jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_item jsonb;
  v_namespace text;
  v_record_id text;
  v_checksum text;
  v_expected bigint;
  v_rows integer;
  v_put_count integer := 0;
  v_tombstone_count integer := 0;
  v_generation bigint;
  v_current_generation bigint;
  v_current_stage text;
  v_requested_stage text;
  v_stage_changed boolean := false;
  v_metadata jsonb;
  v_current_metadata jsonb;
  v_previous_revision timestamptz;
  v_source_revision timestamptz;
  v_live_revision timestamptz;
  v_source_changed boolean := false;
begin
  if v_user is null then
    raise exception using errcode = '42501', message = 'HH_SYNC_AUTH_REQUIRED';
  end if;

  p_puts := coalesce(p_puts, '[]'::jsonb);
  p_tombstones := coalesce(p_tombstones, '[]'::jsonb);
  p_manifest_patch := coalesce(p_manifest_patch, '{}'::jsonb);

  if jsonb_typeof(p_puts) <> 'array'
     or jsonb_typeof(p_tombstones) <> 'array'
     or jsonb_typeof(p_manifest_patch) <> 'object' then
    raise exception using errcode = '22023', message = 'HH_SYNC_INVALID_BATCH';
  end if;

  if jsonb_array_length(p_puts) + jsonb_array_length(p_tombstones) > 10000 then
    raise exception using errcode = '54000', message = 'HH_SYNC_BATCH_LIMIT';
  end if;

  insert into public.herdharbor_sync_manifest (user_id)
  values (v_user)
  on conflict (user_id) do nothing;

  select sync_generation, cutover_stage, legacy_snapshot_updated_at, metadata
  into v_current_generation, v_current_stage, v_previous_revision, v_current_metadata
  from public.herdharbor_sync_manifest
  where user_id = v_user
  for update;

  if v_current_stage = 'normalized' then
    raise exception using errcode = '40001', message = 'HH_SYNC_ALREADY_NORMALIZED';
  end if;

  if not (p_manifest_patch ? 'expected_generation')
     or (p_manifest_patch ->> 'expected_generation') !~ '^[0-9]+$' then
    raise exception using errcode = '22023', message = 'HH_SYNC_EXPECTED_GENERATION_REQUIRED';
  end if;
  if (p_manifest_patch ->> 'expected_generation')::bigint <> v_current_generation then
    raise exception using errcode = '40001', message = 'HH_SYNC_CONFLICT';
  end if;

  if v_current_metadata -> 'legacy_recovery_lock' = 'true'::jsonb then
    raise exception using errcode = '55000', message = 'HH_SYNC_RECOVERY_IN_PROGRESS';
  end if;

  -- Hold the manifest and legacy row while checking source revision.
  -- A stale device read cannot overwrite a newer checkpoint.
  begin
    select d.updated_at into v_live_revision
    from public.herdharbor_user_data d where d.user_id = v_user
    for update nowait;
  exception when lock_not_available then
    raise exception using errcode = '40001', message = 'HH_SYNC_LEGACY_WRITE_RETRY';
  end;
  v_source_revision := case when p_manifest_patch ? 'legacy_snapshot_updated_at'
    then nullif(p_manifest_patch ->> 'legacy_snapshot_updated_at', '')::timestamptz
    else v_previous_revision end;
  if v_live_revision is not null and
      (not (p_manifest_patch ? 'legacy_snapshot_updated_at') or v_source_revision is distinct from v_live_revision) then
    raise exception using errcode = '40001', message = 'HH_SYNC_LEGACY_REVISION_CHANGED';
  end if;
  v_source_changed := v_source_revision is distinct from v_previous_revision;

  v_requested_stage := v_current_stage;
  if p_manifest_patch ? 'cutover_stage' then
    v_requested_stage := p_manifest_patch ->> 'cutover_stage';
    if v_requested_stage not in ('legacy', 'shadow', 'dual_write') then
      raise exception using errcode = '22023', message = 'HH_SYNC_INVALID_BATCH_STAGE';
    end if;
    if v_requested_stage <> v_current_stage
       and not (v_current_stage = 'legacy' and v_requested_stage = 'shadow') then
      raise exception using errcode = '40001', message = 'HH_SYNC_STAGE_CHANGE_REQUIRES_RPC';
    end if;
    v_stage_changed := v_requested_stage <> v_current_stage;
  end if;

  if p_manifest_patch ? 'schema_version'
     and (p_manifest_patch ->> 'schema_version') !~ '^[1-9][0-9]*$' then
    raise exception using errcode = '22023', message = 'HH_SYNC_INVALID_SCHEMA_VERSION';
  end if;
  if p_manifest_patch ? 'metadata' then
    v_metadata := p_manifest_patch -> 'metadata';
    if jsonb_typeof(v_metadata) <> 'object' then
      raise exception using errcode = '22023', message = 'HH_SYNC_INVALID_MANIFEST_METADATA';
    end if;
  end if;

  for v_item in select value from jsonb_array_elements(p_puts)
  loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception using errcode = '22023', message = 'HH_SYNC_INVALID_PUT';
    end if;
    v_namespace := nullif(btrim(v_item ->> 'namespace'), '');
    v_record_id := nullif(v_item ->> 'record_id', '');
    v_checksum := nullif(btrim(v_item ->> 'payload_checksum'), '');
    if v_namespace is null
       or char_length(v_namespace) > 64
       or v_namespace !~ '^[a-z0-9][a-z0-9_-]*$'
       or v_record_id is null
       or char_length(v_record_id) > 160
       or v_checksum is null
       or char_length(v_checksum) > 128
       or jsonb_typeof(v_item -> 'payload') <> 'object' then
      raise exception using errcode = '22023', message = 'HH_SYNC_INVALID_PUT';
    end if;

    v_expected := null;
    if v_item ? 'expected_version' and v_item ->> 'expected_version' is not null then
      if (v_item ->> 'expected_version') !~ '^[1-9][0-9]*$' then
        raise exception using errcode = '22023', message = 'HH_SYNC_INVALID_VERSION';
      end if;
      v_expected := (v_item ->> 'expected_version')::bigint;
    end if;

    if v_expected is null then
      insert into public.herdharbor_sync_records (
        user_id, namespace, record_id, payload, payload_checksum, deleted_at
      ) values (
        v_user, v_namespace, v_record_id, v_item -> 'payload', v_checksum, null
      )
      on conflict (user_id, namespace, record_id) do nothing;
      get diagnostics v_rows = row_count;
      if v_rows <> 1 then
        raise exception using errcode = '40001', message = 'HH_SYNC_CONFLICT';
      end if;
    else
      update public.herdharbor_sync_records
      set payload = v_item -> 'payload', payload_checksum = v_checksum, deleted_at = null
      where user_id = v_user
        and namespace = v_namespace
        and record_id = v_record_id
        and record_version = v_expected;
      get diagnostics v_rows = row_count;
      if v_rows <> 1 then
        raise exception using errcode = '40001', message = 'HH_SYNC_CONFLICT';
      end if;
    end if;
    v_put_count := v_put_count + 1;
  end loop;

  for v_item in select value from jsonb_array_elements(p_tombstones)
  loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception using errcode = '22023', message = 'HH_SYNC_INVALID_TOMBSTONE';
    end if;
    v_namespace := nullif(btrim(v_item ->> 'namespace'), '');
    v_record_id := nullif(v_item ->> 'record_id', '');
    if v_namespace is null
       or char_length(v_namespace) > 64
       or v_namespace !~ '^[a-z0-9][a-z0-9_-]*$'
       or v_record_id is null
       or char_length(v_record_id) > 160
       or not (v_item ? 'expected_version')
       or (v_item ->> 'expected_version') !~ '^[1-9][0-9]*$' then
      raise exception using errcode = '22023', message = 'HH_SYNC_INVALID_TOMBSTONE';
    end if;
    v_expected := (v_item ->> 'expected_version')::bigint;

    update public.herdharbor_sync_records
    set deleted_at = now()
    where user_id = v_user
      and namespace = v_namespace
      and record_id = v_record_id
      and record_version = v_expected;
    get diagnostics v_rows = row_count;
    if v_rows <> 1 then
      raise exception using errcode = '40001', message = 'HH_SYNC_CONFLICT';
    end if;
    v_tombstone_count := v_tombstone_count + 1;
  end loop;

  update public.herdharbor_sync_manifest
  set
    schema_version = case
      when p_manifest_patch ? 'schema_version' then (p_manifest_patch ->> 'schema_version')::integer
      else schema_version
    end,
    cutover_stage = v_requested_stage,
    legacy_snapshot_updated_at = case
      when p_manifest_patch ? 'legacy_snapshot_updated_at'
        then nullif(p_manifest_patch ->> 'legacy_snapshot_updated_at', '')::timestamptz
      else legacy_snapshot_updated_at
    end,
    last_backfill_at = case
      when p_manifest_patch ? 'last_backfill_at'
        then nullif(p_manifest_patch ->> 'last_backfill_at', '')::timestamptz
      else last_backfill_at
    end,
    normalized_verified_at = case
      when v_put_count + v_tombstone_count > 0 or v_source_changed then null
      when p_manifest_patch ? 'normalized_verified_at'
        then nullif(p_manifest_patch ->> 'normalized_verified_at', '')::timestamptz
      else normalized_verified_at
    end,
    metadata = (
      case
        when p_manifest_patch ? 'metadata' then p_manifest_patch -> 'metadata'
        else metadata
      end
    ) || (
      case
        when v_put_count + v_tombstone_count > 0 or v_source_changed then
          jsonb_build_object(
            'verified_checksum', null,
            'last_shadow_verified_at', null,
            'verification_record_count', null
          )
        else '{}'::jsonb
      end
    ),
    sync_generation = sync_generation + case
      when v_put_count + v_tombstone_count > 0 or v_stage_changed or v_source_changed then 1
      else 0
    end
  where user_id = v_user
  returning sync_generation into v_generation;

  return jsonb_build_object(
    'ok', true,
    'generation', v_generation,
    'puts', v_put_count,
    'tombstones', v_tombstone_count,
    'stage_changed', v_stage_changed
  );
end;
$$;

create or replace function public.herdharbor_sync_mark_verified(
  p_expected_generation bigint,
  p_checksum text,
  p_record_count integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_verified_at timestamptz;
  v_source_revision timestamptz;
  v_live_revision timestamptz;
  v_rows integer;
  v_actual_count integer;
begin
  if v_user is null then
    raise exception using errcode = '42501', message = 'HH_SYNC_AUTH_REQUIRED';
  end if;
  if p_expected_generation is null or p_expected_generation < 0
     or p_checksum is null or char_length(p_checksum) not between 1 and 128
     or p_record_count is null or p_record_count < 0 then
    raise exception using errcode = '22023', message = 'HH_SYNC_INVALID_VERIFICATION';
  end if;

  -- Sample the verification clock after taking both locks, not at
  -- transaction start, which may precede the actual source revision.
  select legacy_snapshot_updated_at into v_source_revision
  from public.herdharbor_sync_manifest
  where user_id = v_user and sync_generation = p_expected_generation
    and cutover_stage in ('shadow','dual_write')
    and coalesce(metadata -> 'legacy_recovery_lock' = 'true'::jsonb,false) = false
  for update;
  if not found then
    raise exception using errcode = '40001', message = 'HH_SYNC_VERIFY_STALE';
  end if;
  begin
    select d.updated_at into v_live_revision
    from public.herdharbor_user_data d where d.user_id = v_user
    for update nowait;
  exception when lock_not_available then
    raise exception using errcode = '40001', message = 'HH_SYNC_LEGACY_WRITE_RETRY';
  end;
  if v_live_revision is not null and v_live_revision is distinct from v_source_revision then
    raise exception using errcode = '40001', message = 'HH_SYNC_LEGACY_REVISION_CHANGED';
  end if;
  v_verified_at := greatest(pg_catalog.clock_timestamp(), v_live_revision);

  select count(*)::integer
  into v_actual_count
  from public.herdharbor_sync_records
  where user_id = v_user
    and namespace = 'legacy-state'
    and deleted_at is null;

  if v_actual_count <> p_record_count then
    raise exception using errcode = '40001', message = 'HH_SYNC_RECORD_COUNT_MISMATCH';
  end if;

  update public.herdharbor_sync_manifest
  set
    normalized_verified_at = v_verified_at,
    metadata = metadata || jsonb_build_object(
      'verified_checksum', p_checksum,
      'last_shadow_verified_at', v_verified_at,
      'verification_record_count', p_record_count
    )
  where user_id = v_user
    and sync_generation = p_expected_generation
    and cutover_stage in ('shadow', 'dual_write')
    and nullif(btrim(metadata ->> 'source_checksum'), '') = p_checksum
    and nullif(btrim(metadata ->> 'normalized_record_count'), '') ~ '^[0-9]+$'
    and (metadata ->> 'normalized_record_count')::integer = p_record_count;
  get diagnostics v_rows = row_count;

  if v_rows <> 1 then
    raise exception using errcode = '40001', message = 'HH_SYNC_VERIFY_STALE';
  end if;

  return jsonb_build_object(
    'ok', true,
    'generation', p_expected_generation,
    'verified_at', v_verified_at,
    'checksum', p_checksum,
    'record_count', p_record_count
  );
end;
$$;

-- CREATE OR REPLACE preserves ACLs; state the intended privileges explicitly.
revoke all on function public.herdharbor_sync_apply_record_internal_v184(text,text,jsonb,text,bigint,boolean,text) from public,anon,authenticated;
revoke all on function public.herdharbor_sync_apply_batch(jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.herdharbor_sync_apply_batch(jsonb,jsonb,jsonb) to authenticated;
revoke all on function public.herdharbor_sync_mark_verified(bigint,text,integer) from public,anon,authenticated;
grant execute on function public.herdharbor_sync_mark_verified(bigint,text,integer) to authenticated;
revoke all on function public.herdharbor_sync_apply_record_group_internal_v184(jsonb,text) from public,anon,authenticated;
revoke all on function public.herdharbor_block_legacy_write_after_normalized() from public,anon,authenticated;
revoke all on function public.set_herdharbor_updated_at() from public,anon,authenticated;
revoke all on function public.herdharbor_sync_materialize_legacy_recovery(jsonb,bigint) from public,anon,authenticated;
grant execute on function public.herdharbor_sync_materialize_legacy_recovery(jsonb,bigint) to authenticated;
revoke all on function public.herdharbor_sync_activate_normalized_authority(bigint,text,text,integer,text) from public,anon,authenticated;
grant execute on function public.herdharbor_sync_activate_normalized_authority(bigint,text,text,integer,text) to authenticated;
commit;

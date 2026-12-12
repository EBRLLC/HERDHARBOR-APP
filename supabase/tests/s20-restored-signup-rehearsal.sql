-- Disposable restored database only. All test mutations roll back.
begin;
set local role anon;
do $test$ begin
  if not public.herdharbor_normalized_signup_ready() then
    raise exception 'S20 anonymous readiness check failed';
  end if;
end $test$;
reset role;
set local role supabase_auth_admin;
do $test$
begin
  begin
    insert into auth.users(id,email,aud,role,raw_user_meta_data,created_at,updated_at)
    values ('cfc2895a-7231-4d5b-bf52-2ad2f15e0fa1','old-client-rehearsal@example.invalid',
      'authenticated','authenticated','{}',now(),now());
    raise exception 'Old client incorrectly accepted';
  exception when check_violation then
    if sqlerrm <> 'HH_S20_CLIENT_UPDATE_REQUIRED' then raise; end if;
  end;
end $test$;
insert into auth.users(id,email,aud,role,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('cfc2895a-7231-4d5b-bf52-2ad2f15e0fa2','normalized-rehearsal@example.invalid',
  'authenticated','authenticated','{"provider":"email","providers":["email"]}',
  '{"hh_normalized_signup_client":"record-cas-v1","hh_signup_plan":"enterprise"}',now(),now());
reset role;
do $test$
declare
  uid constant uuid := 'cfc2895a-7231-4d5b-bf52-2ad2f15e0fa2';
begin
  if exists(select 1 from auth.users where id='cfc2895a-7231-4d5b-bf52-2ad2f15e0fa1') then
    raise exception 'Rejected signup left auth row';
  end if;
  if not exists(select 1 from public.account_access where user_id=uid
    and account_role='user' and membership_tier='junior' and membership_source='default'
    and account_status='active' and subscription_status='not_configured') then
    raise exception 'Existing signup membership policy changed';
  end if;
  if not exists(select 1 from public.herdharbor_sync_manifest where user_id=uid
    and cutover_stage='normalized' and metadata->>'s20_signup_normalized_only'='true') then
    raise exception 'New signup is not normalized';
  end if;
  if (select count(*) from public.herdharbor_sync_records where user_id=uid)<>1
    or not exists(select 1 from public.herdharbor_sync_records where user_id=uid
      and namespace='legacy-state' and record_id='snapshot-manifest'
      and payload_checksum='hh64:976db5f570268d3b') then
    raise exception 'Canonical checkpoint missing';
  end if;
  if exists(select 1 from public.herdharbor_user_data where user_id=uid)
    or exists(select 1 from public.herdharbor_sync_cohort where user_id=uid) then
    raise exception 'New account unexpectedly has legacy/cohort data';
  end if;
  begin
    update public.herdharbor_sync_manifest set cutover_stage='dual_write' where user_id=uid;
    raise exception 'Normalized-only downgrade was accepted';
  exception when object_not_in_prerequisite_state then
    if sqlerrm <> 'HH_S20_NORMALIZED_ONLY_ROLLBACK_FORBIDDEN' then raise; end if;
  end;
end $test$;
-- Simulate the PostgREST authenticated database role and JWT subject.
select set_config('request.jwt.claim.sub','cfc2895a-7231-4d5b-bf52-2ad2f15e0fa2',true);
select set_config('request.jwt.claims','{"sub":"cfc2895a-7231-4d5b-bf52-2ad2f15e0fa2","role":"authenticated"}',true);
set local role authenticated;
do $test$
declare uid constant uuid := 'cfc2895a-7231-4d5b-bf52-2ad2f15e0fa2';
begin
  if (select count(*) from public.herdharbor_sync_manifest where user_id=uid)<>1
    or (select count(*) from public.herdharbor_sync_records where user_id=uid)<>1 then
    raise exception 'New account cannot read own normalized data';
  end if;
  if exists(select 1 from public.herdharbor_sync_manifest where user_id<>uid)
    or exists(select 1 from public.herdharbor_sync_records where user_id<>uid) then
    raise exception 'Cross-account normalized data visibility';
  end if;
end $test$;
reset role;
rollback;

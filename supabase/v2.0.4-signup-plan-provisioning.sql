-- Provision explicitly selected Junior or regular Free in the Auth transaction.
-- Existing access rows and their defaults are not rewritten. Apply in staging first.
set local lock_timeout = '5s';

alter table public.account_access
  drop constraint account_access_membership_tier_check,
  add constraint account_access_membership_tier_check
    check (membership_tier in ('free','junior','founder','member','business'));

alter table public.registration_choices
  drop constraint registration_choices_requested_plan_check,
  add constraint registration_choices_requested_plan_check
    check (requested_plan in ('free','junior','member'));

create or replace function public.herdharbor_provision_signup_membership()
returns trigger
language plpgsql
security definer
set search_path = ''
as $membership$
declare
  chosen text := lower(trim(coalesce(new.raw_user_meta_data ->> 'hh_signup_plan', '')));
  legacy_client boolean := not coalesce(new.raw_user_meta_data ? 'hh_signup_plan', false);
begin
  -- Both plans are free. Never derive roles, paid access, or overrides from user metadata.
  insert into public.account_access
    (user_id, account_role, membership_tier, membership_source, account_status, subscription_status)
  values
    (new.id, 'user', case when chosen = 'junior' or legacy_client then 'junior' else 'free' end,
     'default', 'active', case when legacy_client then 'not_configured' when chosen = 'junior' then 'free_junior' else 'free_adult' end)
  on conflict (user_id) do nothing;
  return new;
end;
$membership$;

revoke all on function public.herdharbor_provision_signup_membership() from public, anon, authenticated;
drop trigger if exists on_herdharbor_user_created on auth.users;
create trigger on_herdharbor_user_created after insert on auth.users
  for each row execute function public.herdharbor_provision_signup_membership();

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
        and t.tgfoid=to_regprocedure('public.herdharbor_provision_signup_membership()')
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

create or replace function public.complete_registration_choice(
  target_user uuid,
  requested_plan_input text,
  referral_code_input text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  normalized_plan text := lower(trim(coalesce(requested_plan_input,'')));
  normalized_referral text := upper(trim(coalesce(referral_code_input,'')));
  existing_choice public.registration_choices%rowtype;
  referrer uuid;
  own_code text;
begin
  if target_user is null then raise exception 'A user id is required.'; end if;

  select * into existing_choice from public.registration_choices where user_id = target_user;
  if found then
    own_code := public.ensure_referral_code(target_user);
    return jsonb_build_object(
      'complete', true,
      'requestedPlan', existing_choice.requested_plan,
      'referralCode', own_code,
      'referredBy', existing_choice.referral_code
    );
  end if;

  if normalized_plan not in ('free','junior','member') then
    if normalized_plan = 'business' then raise exception 'HerdHarbor Business is coming soon.'; end if;
    raise exception 'Choose Free, Junior, or Member.';
  end if;

  own_code := public.ensure_referral_code(target_user);

  if normalized_referral <> '' then
    select user_id into referrer from public.referral_codes where code = normalized_referral;
    if referrer is null then raise exception 'Invalid referral ID. Check the code or remove it to continue.'; end if;
    if referrer = target_user then raise exception 'You cannot refer your own HerdHarbor account.'; end if;
  end if;

  insert into public.registration_choices(user_id,requested_plan,referral_code)
  values(target_user,normalized_plan,nullif(normalized_referral,''));

  update public.account_access a
  set membership_tier = case when normalized_plan='junior' then 'junior' else 'free' end,
      subscription_status = case when normalized_plan='junior' then 'free_junior' else 'free_adult' end,
      updated_at = now()
  where a.user_id = target_user and a.account_role='user'
    and a.membership_source='default' and a.membership_tier in ('free','junior')
    and a.subscription_status in ('free_adult','free_junior')
    and not exists (select 1 from public.subscriptions s where s.user_id=target_user and s.provider_subscription_id is not null);

  if referrer is not null then
    insert into public.subscription_referrals(referrer_user_id,referred_user_id,referral_code,status,metadata)
    values(referrer,target_user,normalized_referral,'pending',jsonb_build_object('attached_at_signup',true))
    on conflict (referred_user_id) where referred_user_id is not null do nothing;
  end if;

  return jsonb_build_object(
    'complete', true,
    'requestedPlan', normalized_plan,
    'referralCode', own_code,
    'referredBy', nullif(normalized_referral,'')
  );
end;
$$;
revoke all on function public.complete_registration_choice(uuid,text,text) from public, anon, authenticated;
grant execute on function public.complete_registration_choice(uuid,text,text) to service_role;



-- Distinct capability gate: a 2.0.5 browser must not send plan metadata to a
-- 2.0.4 backend which only implements the original normalized readiness RPC.
create or replace function public.herdharbor_signup_plan_ready()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $plan_ready$
  select public.herdharbor_normalized_signup_ready()
    and exists (
      select 1 from pg_catalog.pg_trigger t
      where t.tgfoid = to_regprocedure('public.herdharbor_provision_signup_membership()')
        and t.tgname = 'on_herdharbor_user_created'
        and t.tgenabled in ('O','A') and not t.tgisinternal
        and t.tgrelid = to_regclass('auth.users')
    )
    and exists (
      select 1 from pg_catalog.pg_constraint c
      where c.conrelid = to_regclass('public.account_access')
        and c.conname = 'account_access_membership_tier_check'
        and c.convalidated
        and pg_catalog.pg_get_constraintdef(c.oid) like '%''free''%'
    )
    and exists (
      select 1 from pg_catalog.pg_constraint c
      where c.conrelid = to_regclass('public.registration_choices')
        and c.conname = 'registration_choices_requested_plan_check'
        and c.convalidated
        and pg_catalog.pg_get_constraintdef(c.oid) like '%''free''%'
    );
$plan_ready$;
revoke all on function public.herdharbor_signup_plan_ready() from public, anon, authenticated;
grant execute on function public.herdharbor_signup_plan_ready() to anon, authenticated;

do $preflight$
begin
  if not public.herdharbor_signup_plan_ready() then
    raise exception 'HH_SIGNUP_PLAN_PROVISIONING_NOT_READY';
  end if;
end;
$preflight$;

notify pgrst, 'reload schema';

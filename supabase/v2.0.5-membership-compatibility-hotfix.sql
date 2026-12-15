-- Additive 2.0.5 signup compatibility hotfix; preserves existing rows.
set local lock_timeout='5s';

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
    and a.account_status='active'
    and a.subscription_status in ('not_configured','free_adult','free_junior')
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
        and t.tgrelid in (
          select c.oid from pg_catalog.pg_class c
          join pg_catalog.pg_namespace n on n.oid=c.relnamespace
          where n.nspname='auth' and c.relname='users'
        )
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


notify pgrst, 'reload schema';

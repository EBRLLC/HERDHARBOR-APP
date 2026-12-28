-- 2.0.5 signup follow-up: allow correcting an unfinished registration's plan only.
-- No change to completed profiles, referrals, paid subscriptions or overrides.
begin;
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

  if normalized_plan not in ('free','junior','member') then
    raise exception 'Choose Free, Junior, or Member.';
  end if;
  -- Serialize retries, and serialize against the FK check of a new verified profile.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('hh-signup-choice:' || target_user::text,0));
  perform 1 from auth.users where id=target_user for update;
  if not found then raise exception 'Account not found.'; end if;
  select * into existing_choice from public.registration_choices where user_id = target_user for update;
  if found then
    if existing_choice.requested_plan is distinct from normalized_plan
      and exists (select 1 from public.registration_policy p join auth.users u on u.id=target_user
        where p.singleton and p.enabled and u.created_at >= p.enforcement_started_at)
      and not exists (select 1 from public.registration_profiles p where p.user_id=target_user and p.age_verified_at is not null) then
      -- Only untouched default accounts, never a paid plan or manual grant.
      update public.account_access a
        set membership_tier=case when normalized_plan='junior' then 'junior' else 'free' end,
            subscription_status=case when normalized_plan='junior' then 'free_junior' else 'free_adult' end,
            updated_at=now()
        where a.user_id=target_user and a.account_role='user' and a.membership_source='default'
          and a.membership_tier in ('free','junior') and a.account_status='active'
          and a.subscription_status in ('not_configured','free_adult','free_junior','trialing')
          and not exists (select 1 from public.subscriptions s where s.user_id=target_user and s.provider_subscription_id is not null);
      if found then
        update public.registration_choices set requested_plan=normalized_plan
          where user_id=target_user returning * into existing_choice;
      end if;
    end if;
    own_code := public.ensure_referral_code(target_user);
    return jsonb_build_object(
      'complete', true,
      'requestedPlan', existing_choice.requested_plan,
      'referralCode', own_code,
      'referredBy', existing_choice.referral_code
    );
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
commit;

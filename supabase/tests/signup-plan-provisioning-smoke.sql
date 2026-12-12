-- Synthetic users and their writes are rolled back in a subtransaction.
-- Run against staging only; this does not test hosted email or real sign-in.
do $verify$
declare uid uuid; plan text; expected text; actual text;
begin
  begin
    foreach plan in array array['free','junior','owner'] loop
      uid := gen_random_uuid();
      expected := case when plan='junior' then 'junior' else 'free' end;
      insert into auth.users (id,email,aud,role,raw_user_meta_data)
      values(uid, 'hh-stage-'||uid||'@example.invalid','authenticated','authenticated',
        jsonb_build_object('hh_normalized_signup_client','record-cas-v1','hh_signup_plan',plan,'account_role','owner'));
      if not exists (select 1 from public.account_access where user_id=uid and account_role='user'
          and membership_tier=expected and membership_source='default' and account_status='active') then
        raise exception 'HH_ACCESS_NOT_PROVISIONED_%', plan;
      end if;
      if not exists (select 1 from public.herdharbor_sync_manifest where user_id=uid and cutover_stage='normalized')
        or exists(select 1 from public.herdharbor_user_data where user_id=uid) then
        raise exception 'HH_WRONG_SYNC_STAGE_%', plan;
      end if;
      if plan in ('free','junior') then
        actual := public.complete_registration_choice(uid,plan,null)->>'requestedPlan';
        if actual is distinct from plan then raise exception 'HH_PLAN_CHOICE_NOT_SAVED_%', plan; end if;
      end if;
    end loop;
    raise exception using errcode='HH001',message='ROLL_BACK_SYNTHETIC_SIGNUP_ROWS';
  exception when sqlstate 'HH001' then
    null;
  end;
end;
$verify$;

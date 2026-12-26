-- Additive 2.0.5 transfer acceptance guard. Apply before the matching Edge
-- Function; old clients remain compatible. No table or customer data changes.
begin;
create or replace function public.herdharbor_direct_transfer_accept_checked(
  p_transfer_id uuid, p_recipient_id uuid, p_limit integer,
  p_independent_count integer, p_stage text, p_generation bigint,
  p_legacy_updated_at timestamptz, p_imported_receipts jsonb
) returns jsonb
language plpgsql security invoker
set search_path = pg_catalog, public, pg_temp
as $function$
declare
  v_transfer public.herdharbor_direct_animal_transfers%rowtype;
  v_stage text;
  v_generation bigint;
  v_legacy_updated_at timestamptz;
  v_reserved bigint := 0;
begin
  if p_transfer_id is null or p_recipient_id is null then
    return jsonb_build_object('status','invalid');
  end if;
  -- Serialize different pending receipts for the same recipient. The lock is
  -- released automatically on commit or rollback, including lost HTTP replies.
  perform pg_advisory_xact_lock(hashtextextended('hh-transfer-capacity:' || p_recipient_id::text, 0));
  select * into v_transfer from public.herdharbor_direct_animal_transfers
    where id=p_transfer_id and recipient_id=p_recipient_id for update;
  if not found then return jsonb_build_object('status','not_found'); end if;
  if v_transfer.status='accepted' then
    return jsonb_build_object('status','accepted','transfer',to_jsonb(v_transfer),'existing',true);
  end if;
  if v_transfer.status<>'pending' or (v_transfer.expires_at is not null and v_transfer.expires_at<=now()) then
    return jsonb_build_object('status','not_pending');
  end if;

  -- Only the authenticated Edge Function's trusted service role supplies the
  -- verified billing limit and shared-policy count. Never trust buyer input.
  if p_limit is not null then
    if p_limit<0 or p_independent_count is null or p_independent_count<0
       or p_stage is null or p_stage not in ('legacy','shadow','dual_write','normalized')
       or jsonb_typeof(p_imported_receipts) is distinct from 'array' then
      return jsonb_build_object('status','invalid');
    end if;
    -- The normalized record CAS writers increment this generation in the same
    -- transaction as their writes. Lock the manifest through acceptance.
    select cutover_stage, sync_generation into v_stage,v_generation
      from public.herdharbor_sync_manifest where user_id=p_recipient_id for update;
    v_stage:=coalesce(v_stage,'legacy');
    if v_stage is distinct from p_stage or v_generation is distinct from p_generation then
      return jsonb_build_object('status','state_changed');
    end if;
    if v_stage<>'normalized' then
      select updated_at into v_legacy_updated_at from public.herdharbor_user_data
        where user_id=p_recipient_id for update;
      if v_legacy_updated_at is distinct from p_legacy_updated_at then
        return jsonb_build_object('status','state_changed');
      end if;
    end if;

    -- An accepted receipt consumes allowance until its complete import is
    -- visible in the authoritative snapshot. An incomplete normalized import
    -- may be conservatively counted twice; syncing resolves that condition.
    select coalesce(sum(t.subject_count),0) into v_reserved
      from public.herdharbor_direct_animal_transfers t
      where t.recipient_id=p_recipient_id and t.status='accepted'
        and not exists (
          select 1 from jsonb_array_elements(p_imported_receipts) r
          where r->>'id'=t.id::text and r->>'count'=t.subject_count::text
        );
    if p_independent_count::bigint+v_reserved+v_transfer.subject_count>p_limit then
      return jsonb_build_object('status','capacity');
    end if;
  end if;

  update public.herdharbor_direct_animal_transfers
    set status='accepted', accepted_at=now(), updated_at=now()
    where id=p_transfer_id and recipient_id=p_recipient_id and status='pending'
      and (expires_at is null or expires_at>now())
    returning * into v_transfer;
  if not found then return jsonb_build_object('status','not_pending'); end if;
  return jsonb_build_object('status','accepted','transfer',to_jsonb(v_transfer),'existing',false);
end;
$function$;
revoke all on function public.herdharbor_direct_transfer_accept_checked(uuid,uuid,integer,integer,text,bigint,timestamptz,jsonb) from public,anon,authenticated;
grant execute on function public.herdharbor_direct_transfer_accept_checked(uuid,uuid,integer,integer,text,bigint,timestamptz,jsonb) to service_role;
commit;

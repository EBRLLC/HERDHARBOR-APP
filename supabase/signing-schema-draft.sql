-- Development schema candidate; not an applied migration.
begin;
create table public.hh_signing_requests (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references auth.users(id),
 signer_email text not null,
 source_path text not null,
 source_hash text not null check(source_hash ~ '^[a-f0-9]{64}$'),
 fields jsonb not null check(jsonb_typeof(fields)='array'),
 consent_version text not null,
 token_hash text unique check(token_hash ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz not null,
 status text not null default 'sent' check(status in ('sent','accepted','completed','cancelled')),
 accepted_at timestamptz,
 submission jsonb,
 final_path text,
 final_hash text check(final_hash ~ '^[a-f0-9]{64}$'),
 created_at timestamptz not null default now(),
 check(source_path like owner_id::text || '/' || id::text || '/%'),
 check(final_path is null or final_path like owner_id::text || '/' || id::text || '/%')
);
create index hh_signing_owner_idx on public.hh_signing_requests(owner_id,created_at desc);
create table public.hh_signing_events (
 request_id uuid not null references public.hh_signing_requests(id),
 sequence integer not null check(sequence>0),
 event jsonb not null,
 created_at timestamptz not null default now(),
 primary key(request_id,sequence)
);
create table public.hh_signing_jobs (
 request_id uuid not null references public.hh_signing_requests(id),
 kind text not null check(kind in ('finalize','email_owner','email_signer')),
 attempts integer not null default 0 check(attempts>=0),
 available_at timestamptz not null default now(),
 completed_at timestamptz,
 primary key(request_id,kind)
);
alter table public.hh_signing_requests enable row level security;
alter table public.hh_signing_events enable row level security;
alter table public.hh_signing_jobs enable row level security;
revoke all on public.hh_signing_requests,public.hh_signing_events,public.hh_signing_jobs from public,anon,authenticated,service_role;
grant select,insert,update on public.hh_signing_requests,public.hh_signing_jobs to service_role;
grant select,insert on public.hh_signing_events to service_role;
-- Only a trusted server may invoke this after verifying identity, document bytes,
-- consent and field values. A single transaction consumes the token and queues work.
create function public.hh_accept_signature(p_id uuid,p_token_hash text,p_verified_email text,p_source_hash text,p_consent_version text,p_submission jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
declare r public.hh_signing_requests%rowtype;
begin
 if p_submission is null or jsonb_typeof(p_submission)<>'object' or octet_length(p_submission::text)>500000 then return false; end if;
 update public.hh_signing_requests set status='accepted',token_hash=null,accepted_at=clock_timestamp(),submission=p_submission
 where id=p_id and status='sent' and expires_at>clock_timestamp() and token_hash=p_token_hash
 and signer_email=p_verified_email and source_hash=p_source_hash and consent_version=p_consent_version
 returning * into r;
 if not found then return false; end if;
 insert into public.hh_signing_events(request_id,sequence,event)
 values(r.id,coalesce((select max(sequence) from public.hh_signing_events where request_id=r.id),0)+1,
 jsonb_build_object('type','signature_accepted','at',r.accepted_at,'source_hash',r.source_hash,'consent_version',r.consent_version,'signer_email',r.signer_email));
 insert into public.hh_signing_jobs(request_id,kind) values(r.id,'finalize');
 return true;
end;
$$;
revoke all on function public.hh_accept_signature(uuid,text,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.hh_accept_signature(uuid,text,text,text,text,jsonb) to service_role;
commit;

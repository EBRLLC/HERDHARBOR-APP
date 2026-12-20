-- 2.0.6: isolated signing persistence. Apply only after staging acceptance.
-- No changes to legacy profile storage, normalized sync, billing or existing records.
begin;
create table public.hh_signing_templates (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references auth.users(id),
 title text not null check (length(btrim(title)) between 1 and 200),
 description text not null default '' check (length(description)<=2000),
 category text not null default 'general' check (length(category) between 1 and 80),
 archived_at timestamptz,
 created_at timestamptz not null default now(),
 unique(owner_id,id)
);
create table public.hh_signing_revisions (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null,
 template_id uuid not null,
 revision integer not null check(revision>0),
 source_path text not null unique,
 source_hash text not null check(source_hash ~ '^[0-9a-f]{64}$'),
 layout_hash text not null check(layout_hash ~ '^[0-9a-f]{64}$'),
 page_count integer not null check(page_count between 1 and 200),
 fields jsonb not null check(jsonb_typeof(fields)='array' and jsonb_array_length(fields) between 1 and 200 and octet_length(fields::text)<=200000),
 created_at timestamptz not null default now(),
 foreign key(owner_id,template_id) references public.hh_signing_templates(owner_id,id),
 unique(template_id,revision), unique(owner_id,id),
 check(source_path=owner_id::text||'/templates/'||template_id::text||'/'||id::text||'.pdf')
);
create table public.hh_signing_requests (
 id uuid primary key,
 owner_id uuid not null,
 revision_id uuid not null,
 signer_email text not null check(length(signer_email) between 3 and 254 and signer_email=lower(btrim(signer_email))),
 token_hash text unique check(token_hash ~ '^[0-9a-f]{64}$'),
 consent_version text not null check(length(consent_version) between 1 and 80),
 consent_text text not null check(length(consent_text) between 1 and 10000),
 context_snapshot jsonb not null check(jsonb_typeof(context_snapshot)='object' and octet_length(context_snapshot::text)<=100000),
 context_hash text not null check(context_hash ~ '^[0-9a-f]{64}$'),
 expires_at timestamptz not null,
 created_at timestamptz not null default clock_timestamp(),
 status text not null default 'sent' check(status in ('sent','accepted','completed','cancelled','expired')),
 accepted_at timestamptz,
 completed_at timestamptz,
 archived_at timestamptz,
 final_path text,
 final_hash text check(final_hash ~ '^[0-9a-f]{64}$'),
 foreign key(owner_id,revision_id) references public.hh_signing_revisions(owner_id,id),
 unique(owner_id,id),
 check(expires_at>created_at and expires_at<=created_at+interval '30 days'),
 check((status='sent')=(token_hash is not null)),
 check((status in ('accepted','completed'))=(accepted_at is not null)),
 check((status='completed')=(completed_at is not null and final_path is not null and final_hash is not null)),
 check(final_path is null or final_path=owner_id::text||'/requests/'||id::text||'/completed.pdf')
);
create index hh_signing_request_owner_idx on public.hh_signing_requests(owner_id,created_at desc,id);
create index hh_signing_request_expiry_idx on public.hh_signing_requests(expires_at) where status='sent';
create table public.hh_signing_links (
 request_id uuid not null,
 owner_id uuid not null,
 namespace text not null check(namespace ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
 record_id text not null check(length(record_id) between 1 and 160),
 foreign key(owner_id,request_id) references public.hh_signing_requests(owner_id,id),
 primary key(request_id,namespace,record_id)
);
create index hh_signing_links_lookup on public.hh_signing_links(owner_id,namespace,record_id);
create table public.hh_signing_challenges (
 request_id uuid primary key references public.hh_signing_requests(id),
 challenge_id uuid not null unique,
 code_hash text not null check(code_hash ~ '^[0-9a-f]{64}$'),
 created_at timestamptz not null,
 expires_at timestamptz not null,
 attempts integer not null default 0 check(attempts between 0 and 5),
 issued_count integer not null default 1 check(issued_count between 1 and 10),
 verified_at timestamptz,
 session_hash text unique check(session_hash ~ '^[0-9a-f]{64}$'),
 session_expires_at timestamptz,
 check(expires_at>created_at and expires_at<=created_at+interval '10 minutes')
);
create table public.hh_signing_submissions (
 request_id uuid primary key references public.hh_signing_requests(id),
 values_json jsonb not null check(jsonb_typeof(values_json)='object' and octet_length(values_json::text)<=500000),
 submission_hash text not null check(submission_hash ~ '^[0-9a-f]{64}$'),
 consent_version text not null,
 signer_email text not null,
 challenge_id uuid not null,
 verified_at timestamptz not null,
 accepted_at timestamptz not null
);
create table public.hh_signing_events (
 request_id uuid not null references public.hh_signing_requests(id),
 sequence integer not null check(sequence>0),
 previous_hash text check(previous_hash ~ '^[0-9a-f]{64}$'),
 event_hash text not null check(event_hash ~ '^[0-9a-f]{64}$'),
 event jsonb not null check(jsonb_typeof(event)='object' and octet_length(event::text)<=100000),
 created_at timestamptz not null default clock_timestamp(),
 primary key(request_id,sequence)
);
create table public.hh_signing_jobs (
 id uuid primary key default gen_random_uuid(),
 request_id uuid not null references public.hh_signing_requests(id),
 kind text not null check(kind in ('invite','verify','reminder','finalize','email_owner','email_signer')),
 dedupe_key text not null unique check(length(dedupe_key) between 1 and 200),
 -- Only authenticated-encrypted secrets may be stored in this envelope.
 secret_envelope text check(length(secret_envelope)<=4000),
 state text not null default 'queued' check(state in ('queued','leased','done','failed','cancelled')),
 attempts integer not null default 0 check(attempts between 0 and 8),
 available_at timestamptz not null default clock_timestamp(),
 lease_id uuid,
 lease_until timestamptz,
 last_error text check(length(last_error)<=200),
 provider_id text,
 created_at timestamptz not null default now(),
 completed_at timestamptz,
 check((state='leased')=(lease_id is not null and lease_until is not null)),
 check(state not in ('done','failed','cancelled') or secret_envelope is null)
);
create index hh_signing_job_ready on public.hh_signing_jobs(available_at,lease_until) where state in ('queued','leased');

-- Every API-facing table is private; browser requests must go through a verified
-- server endpoint. Events and accepted submissions cannot be updated/deleted
-- by the normal service role. The database owner remains a privileged actor.
do $$
declare tbl text;
begin
 foreach tbl in array array['templates','revisions','requests','links','challenges','submissions','events','jobs'] loop
  execute format('alter table public.hh_signing_%I enable row level security',tbl);
  execute format('revoke all on public.hh_signing_%I from public, anon, authenticated, service_role',tbl);
  execute format('grant select, insert on public.hh_signing_%I to service_role',tbl);
  execute format('create policy hh_signing_service_access on public.hh_signing_%I for all to service_role using (true) with check (true)',tbl);
 end loop;
end $$;
grant update on public.hh_signing_templates,public.hh_signing_requests,public.hh_signing_challenges,public.hh_signing_jobs to service_role;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('herdharbor-signing','herdharbor-signing',false,41943040,array['application/pdf'])
on conflict(id) do nothing;
-- A preexisting broad storage policy cannot grant access to this new bucket.
create policy hh_signing_private_objects on storage.objects as restrictive for all to anon, authenticated
using(bucket_id<>'herdharbor-signing') with check(bucket_id<>'herdharbor-signing');
do $$ begin
 if exists(select 1 from storage.buckets where id='herdharbor-signing' and public) then
  raise exception 'Signing bucket must be private';
 end if;
end $$;

-- Audit chain is computed by PostgreSQL over canonical jsonb representation,
-- serialized by a request row lock. This is not a certificate-based signature.
create function public.hh_signing_append_event(p_id uuid,p_event jsonb)
returns text language plpgsql security invoker set search_path='' as $$
declare prev text; seq integer; h text; payload jsonb;
begin
 perform 1 from public.hh_signing_requests where id=p_id for update;
 if not found then raise exception 'Request unavailable'; end if;
 select sequence,event_hash into seq,prev from public.hh_signing_events where request_id=p_id order by sequence desc limit 1;
 seq:=coalesce(seq,0)+1;
 payload:=p_event||jsonb_build_object('at',clock_timestamp(),'request_id',p_id);
 h:=encode(sha256(convert_to(jsonb_build_object('sequence',seq,'previous',prev,'event',payload)::text,'UTF8')),'hex');
 insert into public.hh_signing_events(request_id,sequence,previous_hash,event_hash,event) values(p_id,seq,prev,h,payload);
 return h;
end $$;

create function public.hh_signing_issue(p_id uuid,p_owner uuid,p_revision uuid,p_email text,p_token_hash text,p_consent_version text,p_consent_text text,p_snapshot jsonb,p_context_hash text,p_expires timestamptz,p_links jsonb,p_invite_envelope text)
returns uuid language plpgsql security invoker set search_path='' as $$
declare rev public.hh_signing_revisions%rowtype; link jsonb;
begin
 if p_invite_envelope is null or length(p_invite_envelope)<40 or jsonb_typeof(p_links) is distinct from 'array' or jsonb_array_length(p_links)>20 then raise exception 'Invalid request'; end if;
 select r.* into rev from public.hh_signing_revisions r join public.hh_signing_templates t on t.id=r.template_id and t.owner_id=r.owner_id
 where r.id=p_revision and r.owner_id=p_owner and t.archived_at is null;
 if not found then raise exception 'Template unavailable'; end if;
 -- Serialize invitation abuse limits per owner. Technical rate limit, not billing.
 perform pg_advisory_xact_lock(hashtextextended(p_owner::text,206));
 if (select count(*) from public.hh_signing_requests where owner_id=p_owner and created_at>clock_timestamp()-interval '1 hour')>=30 then raise exception 'Invitation rate limit'; end if;
 insert into public.hh_signing_requests(id,owner_id,revision_id,signer_email,token_hash,consent_version,consent_text,context_snapshot,context_hash,expires_at)
 values(p_id,p_owner,p_revision,lower(btrim(p_email)),p_token_hash,p_consent_version,p_consent_text,p_snapshot,p_context_hash,p_expires);
 for link in select value from jsonb_array_elements(p_links) loop
  if not exists(select 1 from public.herdharbor_sync_records where user_id=p_owner and namespace=link->>'namespace' and record_id=link->>'record_id' and deleted_at is null) then
   raise exception 'Related record unavailable';
  end if;
  insert into public.hh_signing_links(request_id,owner_id,namespace,record_id) values(p_id,p_owner,link->>'namespace',link->>'record_id');
 end loop;
 perform public.hh_signing_append_event(p_id,jsonb_build_object('type','request_created','source_hash',rev.source_hash,'layout_hash',rev.layout_hash,'context_hash',p_context_hash,'revision_id',p_revision,'signer_email',lower(btrim(p_email)),'consent_version',p_consent_version,'expires_at',p_expires));
 insert into public.hh_signing_jobs(request_id,kind,dedupe_key,secret_envelope) values(p_id,'invite',p_id::text||':invite',p_invite_envelope);
 return p_id;
end $$;

create function public.hh_signing_challenge(p_id uuid,p_token_hash text,p_challenge uuid,p_code_hash text,p_envelope text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare r public.hh_signing_requests%rowtype; c public.hh_signing_challenges%rowtype; ts timestamptz;
begin
 select * into r from public.hh_signing_requests where id=p_id for update;
 ts:=clock_timestamp();
 if not found or r.status<>'sent' or r.expires_at<=ts or r.token_hash is distinct from p_token_hash then return false; end if;
 if p_envelope is null or length(p_envelope)<40 then return false; end if;
 select * into c from public.hh_signing_challenges where request_id=p_id;
 if found and (c.created_at>ts-interval '60 seconds' or c.issued_count>=10) then return false; end if;
 insert into public.hh_signing_challenges(request_id,challenge_id,code_hash,created_at,expires_at,issued_count)
 values(p_id,p_challenge,p_code_hash,ts,least(ts+interval '10 minutes',r.expires_at),coalesce(c.issued_count,0)+1)
 on conflict(request_id) do update set challenge_id=excluded.challenge_id,code_hash=excluded.code_hash,created_at=excluded.created_at,expires_at=excluded.expires_at,issued_count=excluded.issued_count,attempts=0,verified_at=null,session_hash=null,session_expires_at=null;
 update public.hh_signing_jobs set state='cancelled',secret_envelope=null,lease_id=null,lease_until=null where request_id=p_id and kind='verify' and state='queued';
 insert into public.hh_signing_jobs(request_id,kind,dedupe_key,secret_envelope) values(p_id,'verify',p_id::text||':verify:'||p_challenge::text,p_envelope);
 return true;
end $$;

create function public.hh_signing_verify(p_id uuid,p_token_hash text,p_challenge uuid,p_code_hash text,p_session_hash text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare r public.hh_signing_requests%rowtype; c public.hh_signing_challenges%rowtype; ts timestamptz;
begin
 select * into r from public.hh_signing_requests where id=p_id for update;
 ts:=clock_timestamp();
 if not found or r.status<>'sent' or r.expires_at<=ts or r.token_hash is distinct from p_token_hash then return false; end if;
 select * into c from public.hh_signing_challenges where request_id=p_id for update;
 if not found or c.challenge_id<>p_challenge or c.verified_at is not null or c.expires_at<=ts or c.attempts>=5 then return false; end if;
 update public.hh_signing_challenges set attempts=attempts+1 where request_id=p_id;
 if c.code_hash is distinct from p_code_hash then return false; end if;
 if p_session_hash is null or p_session_hash !~ '^[0-9a-f]{64}$' then return false; end if;
 update public.hh_signing_challenges set verified_at=ts,session_hash=p_session_hash,session_expires_at=least(ts+interval '30 minutes',r.expires_at) where request_id=p_id;
 perform public.hh_signing_append_event(p_id,jsonb_build_object('type','email_verified','challenge_id',p_challenge));
 return true;
end $$;

create function public.hh_signing_accept(p_id uuid,p_token_hash text,p_session_hash text,p_source_hash text,p_layout_hash text,p_context_hash text,p_consent_version text,p_consent boolean,p_values jsonb,p_submission_hash text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare r public.hh_signing_requests%rowtype; c public.hh_signing_challenges%rowtype; rev public.hh_signing_revisions%rowtype; ts timestamptz;
begin
 select * into r from public.hh_signing_requests where id=p_id for update;
 ts:=clock_timestamp();
 if not found or r.status<>'sent' or r.expires_at<=ts or r.token_hash is distinct from p_token_hash or p_consent is distinct from true or r.consent_version is distinct from p_consent_version or r.context_hash is distinct from p_context_hash then return false; end if;
 select * into c from public.hh_signing_challenges where request_id=p_id for update;
 if not found or c.verified_at is null or c.session_hash is null or c.session_hash is distinct from p_session_hash or c.session_expires_at is null or c.session_expires_at<=ts then return false; end if;
 select * into rev from public.hh_signing_revisions where id=r.revision_id and owner_id=r.owner_id;
 if not found or rev.source_hash is distinct from p_source_hash or rev.layout_hash is distinct from p_layout_hash or jsonb_typeof(p_values) is distinct from 'object' or octet_length(p_values::text)>500000 then return false; end if;
 -- Full field/content/cryptographic digest validation is mandatory in the trusted caller.
 insert into public.hh_signing_submissions(request_id,values_json,submission_hash,consent_version,signer_email,challenge_id,verified_at,accepted_at)
 values(p_id,p_values,p_submission_hash,r.consent_version,r.signer_email,c.challenge_id,c.verified_at,ts);
 update public.hh_signing_requests set status='accepted',token_hash=null,accepted_at=ts where id=p_id;
 update public.hh_signing_challenges set session_hash=null,session_expires_at=null where request_id=p_id;
 perform public.hh_signing_append_event(p_id,jsonb_build_object('type','signature_accepted','submission_hash',p_submission_hash,'consent_version',r.consent_version,'source_hash',rev.source_hash,'signer_email',r.signer_email,'challenge_id',c.challenge_id));
 insert into public.hh_signing_jobs(request_id,kind,dedupe_key) values(p_id,'finalize',p_id::text||':finalize');
 update public.hh_signing_jobs set state='cancelled',secret_envelope=null,lease_id=null,lease_until=null where request_id=p_id and kind in ('invite','verify','reminder') and state='queued';
 return true;
end $$;

create function public.hh_signing_cancel(p_id uuid,p_owner uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 update public.hh_signing_requests set status='cancelled',token_hash=null where id=p_id and owner_id=p_owner and status='sent' and expires_at>clock_timestamp();
 if not found then return false; end if;
 perform public.hh_signing_append_event(p_id,jsonb_build_object('type','cancelled'));
 update public.hh_signing_jobs set state='cancelled',secret_envelope=null,lease_id=null,lease_until=null where request_id=p_id and state='queued';
 return true;
end $$;

create function public.hh_signing_expire(p_limit integer default 100)
returns integer language plpgsql security invoker set search_path='' as $$
declare rid uuid; n integer:=0;
begin
 for rid in select id from public.hh_signing_requests where status='sent' and expires_at<=clock_timestamp() order by expires_at limit greatest(1,least(coalesce(p_limit,100),500)) for update skip locked loop
  update public.hh_signing_requests set status='expired',token_hash=null where id=rid;
  perform public.hh_signing_append_event(rid,jsonb_build_object('type','expired'));
  update public.hh_signing_jobs set state='cancelled',secret_envelope=null,lease_id=null,lease_until=null where request_id=rid and state='queued';
  n:=n+1;
 end loop;
 return n;
end $$;

create function public.hh_signing_claim(p_limit integer default 5)
returns setof public.hh_signing_jobs language plpgsql security invoker set search_path='' as $$
begin
 update public.hh_signing_jobs set state='failed',secret_envelope=null,lease_id=null,lease_until=null,last_error='retry_exhausted' where state='leased' and lease_until<=clock_timestamp() and attempts>=8;
 return query with ready as (
  select id from public.hh_signing_jobs
  where attempts<8 and ((state='queued' and available_at<=clock_timestamp()) or (state='leased' and lease_until<=clock_timestamp()))
  order by available_at,id limit greatest(1,least(coalesce(p_limit,5),20)) for update skip locked
 ) update public.hh_signing_jobs j set state='leased',attempts=j.attempts+1,lease_id=gen_random_uuid(),lease_until=clock_timestamp()+interval '5 minutes'
 from ready where j.id=ready.id returning j.*;
end $$;

create function public.hh_signing_job_finish(p_job uuid,p_lease uuid,p_success boolean,p_provider_id text default null,p_retryable boolean default true)
returns boolean language plpgsql security invoker set search_path='' as $$
declare j public.hh_signing_jobs%rowtype;
begin
 select * into j from public.hh_signing_jobs where id=p_job;
 if not found then return false; end if;
 perform 1 from public.hh_signing_requests where id=j.request_id for update;
 select * into j from public.hh_signing_jobs where id=p_job for update;
 if not found or j.state<>'leased' or j.lease_id is distinct from p_lease or j.lease_until<=clock_timestamp() then return false; end if;
 -- Finalization must use hh_signing_complete to commit the artifact and both emails.
 if p_success is null or p_retryable is null or (j.kind='finalize' and p_success) then return false; end if;
 update public.hh_signing_jobs set
  state=case when p_success then 'done' when not p_retryable or attempts>=8 then 'failed' else 'queued' end,
  secret_envelope=case when p_success or not p_retryable or attempts>=8 then null else secret_envelope end,
  completed_at=case when p_success then clock_timestamp() else null end,
  provider_id=case when p_success then left(p_provider_id,200) else null end,
  last_error=case when p_success then null when p_retryable then 'delivery_retry' else 'delivery_terminal' end,
  available_at=clock_timestamp()+make_interval(secs=>least(3600,30*(2^attempts)::integer)),
  lease_id=null,lease_until=null where id=p_job;
 if p_success then perform public.hh_signing_append_event(j.request_id,jsonb_build_object('type','email_provider_accepted','kind',j.kind,'provider_id',left(p_provider_id,200)));
 elsif not p_retryable or j.attempts>=8 then perform public.hh_signing_append_event(j.request_id,jsonb_build_object('type','processing_failed','kind',j.kind)); end if;
 return true;
end $$;

create function public.hh_signing_complete(p_job uuid,p_lease uuid,p_final_hash text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare j public.hh_signing_jobs%rowtype; r public.hh_signing_requests%rowtype; v_path text;
begin
 -- Lock order matches request transitions: request before job.
 select * into j from public.hh_signing_jobs where id=p_job;
 if not found then return false; end if;
 select * into r from public.hh_signing_requests where id=j.request_id for update;
 if not found or r.status<>'accepted' then return false; end if;
 select * into j from public.hh_signing_jobs where id=p_job for update;
 if not found or j.kind<>'finalize' or j.state<>'leased' or j.lease_id is distinct from p_lease or j.lease_until<=clock_timestamp() then return false; end if;
 v_path:=r.owner_id::text||'/requests/'||r.id::text||'/completed.pdf';
 if not exists(select 1 from storage.objects where bucket_id='herdharbor-signing' and name=v_path) then return false; end if;
 update public.hh_signing_requests set status='completed',completed_at=clock_timestamp(),final_path=v_path,final_hash=p_final_hash where id=r.id;
 perform public.hh_signing_append_event(r.id,jsonb_build_object('type','document_finalized','final_hash',p_final_hash));
 insert into public.hh_signing_jobs(request_id,kind,dedupe_key) values(r.id,'email_owner',r.id::text||':email_owner'),(r.id,'email_signer',r.id::text||':email_signer');
 update public.hh_signing_jobs set state='done',completed_at=clock_timestamp(),lease_id=null,lease_until=null where id=p_job;
 return true;
end $$;

-- Create a revision only after the private source was uploaded. No existing
-- revision may be edited; template archive state does not change issued requests.
create function public.hh_signing_save_template(p_owner uuid,p_template uuid,p_revision uuid,p_title text,p_description text,p_category text,p_source_hash text,p_layout_hash text,p_pages integer,p_fields jsonb,p_new boolean)
returns uuid language plpgsql security invoker set search_path='' as $$
declare v_path text; n integer;
begin
 v_path:=p_owner::text||'/templates/'||p_template::text||'/'||p_revision::text||'.pdf';
 if not exists(select 1 from storage.objects where bucket_id='herdharbor-signing' and name=v_path) then raise exception 'Source unavailable'; end if;
 if p_new then
  insert into public.hh_signing_templates(id,owner_id,title,description,category) values(p_template,p_owner,btrim(p_title),p_description,p_category);
 else
  perform 1 from public.hh_signing_templates where id=p_template and owner_id=p_owner and archived_at is null for update;
  if not found then raise exception 'Template unavailable'; end if;
  update public.hh_signing_templates set title=btrim(p_title),description=p_description,category=p_category where id=p_template and owner_id=p_owner;
 end if;
 select coalesce(max(revision),0)+1 into n from public.hh_signing_revisions where owner_id=p_owner and template_id=p_template;
 insert into public.hh_signing_revisions(id,owner_id,template_id,revision,source_path,source_hash,layout_hash,page_count,fields)
 values(p_revision,p_owner,p_template,n,v_path,p_source_hash,p_layout_hash,p_pages,p_fields);
 return p_revision;
end $$;

-- Read only authoritative normalized rows, never the whole-profile JSON.
-- Membership in the live array manifest prevents orphan rows from being used.
create function public.hh_signing_lookup(p_owner uuid,p_key text,p_id text)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare answer jsonb; n integer;
begin
 select count(*), jsonb_agg(jsonb_build_object('record_id',r.record_id,'value',r.payload->'value'))->0 into n,answer
 from public.herdharbor_sync_records r
 where r.user_id=p_owner and r.namespace='legacy-state' and r.deleted_at is null
 and r.payload->>'kind'='array_item' and r.payload->>'key'=p_key and r.payload->'value'->>'id'=p_id
 and exists(select 1 from public.herdharbor_sync_records m where m.user_id=r.user_id and m.namespace=r.namespace and m.deleted_at is null and m.payload->>'kind'='array_manifest' and m.payload->>'key'=p_key and (m.payload->'item_record_ids') ? r.record_id);
 if n<>1 then raise exception 'Related record unavailable or ambiguous'; end if;
 return answer;
end $$;

create function public.hh_signing_load_context(p_owner uuid,p_sale text default null,p_customer text default null,p_animal text default null)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare s jsonb; c jsonb; a jsonb; profile jsonb; animals jsonb:='[]'; payments jsonb:='[]'; item jsonb; selected boolean:=false;
begin
 if not exists(select 1 from public.herdharbor_sync_manifest where user_id=p_owner and cutover_stage='normalized') then
  if p_sale is not null or p_customer is not null or p_animal is not null then raise exception 'Sync records before sending a linked agreement'; end if;
  return jsonb_build_object('profile','{}'::jsonb,'sale',null,'customer',null,'animals','[]'::jsonb,'payments','[]'::jsonb);
 end if;
 select r.payload->'value' into profile from public.herdharbor_sync_records r
 where r.user_id=p_owner and r.namespace='legacy-state' and r.deleted_at is null and r.payload->>'kind'='root_value' and r.payload->>'key'='profile' limit 1;
 if p_sale is not null then
  s:=public.hh_signing_lookup(p_owner,'sales',p_sale);
  if nullif(s->'value'->>'customerId','') is null then raise exception 'Sale customer unavailable'; end if;
  if p_customer is not null and p_customer<>s->'value'->>'customerId' then raise exception 'Customer does not match sale'; end if;
  p_customer:=s->'value'->>'customerId';
  if jsonb_typeof(s->'value'->'items') is distinct from 'array' or jsonb_array_length(s->'value'->'items')>18 then raise exception 'Sale items unavailable or too numerous'; end if;
  for item in select value from jsonb_array_elements(s->'value'->'items') loop
   if nullif(item->>'animalId','') is null then continue; end if;
   a:=public.hh_signing_lookup(p_owner,'animals',item->>'animalId');
   if not exists(select 1 from jsonb_array_elements(animals) x where x->>'record_id'=a->>'record_id') then animals:=animals||jsonb_build_array(a); end if;
   if p_animal is not null and item->>'animalId'=p_animal then selected:=true; end if;
  end loop;
  if p_animal is not null and not selected then raise exception 'Animal does not match sale'; end if;
  select coalesce(jsonb_agg(r.payload->'value'),'[]'::jsonb) into payments from public.herdharbor_sync_records r
  where r.user_id=p_owner and r.namespace='legacy-state' and r.deleted_at is null and r.payload->>'kind'='array_item' and r.payload->>'key'='payments' and r.payload->'value'->>'saleId'=p_sale
  and exists(select 1 from public.herdharbor_sync_records m where m.user_id=r.user_id and m.namespace=r.namespace and m.deleted_at is null and m.payload->>'kind'='array_manifest' and m.payload->>'key'='payments' and (m.payload->'item_record_ids') ? r.record_id);
 elsif p_animal is not null then
  animals:=jsonb_build_array(public.hh_signing_lookup(p_owner,'animals',p_animal));
 end if;
 if p_customer is not null then c:=public.hh_signing_lookup(p_owner,'customers',p_customer); end if;
 return jsonb_build_object('profile',coalesce(profile,'{}'::jsonb),'sale',s,'customer',c,'animals',animals,'payments',payments);
end $$;

-- Verification of the SQL-native chain is deliberately separate from the older
-- JavaScript draft chain (which used a different canonical serialization).
create function public.hh_signing_verify_chain(p_id uuid)
returns boolean language sql stable security invoker set search_path='' as $$
 select count(*)>0 and min(sequence)=1 and max(sequence)=count(*) and bool_and(previous_hash is not distinct from previous_expected and event_hash=encode(sha256(convert_to(jsonb_build_object('sequence',sequence,'previous',previous_hash,'event',event)::text,'UTF8')),'hex'))
 from (select sequence,previous_hash,event_hash,event,lag(event_hash) over(order by sequence) previous_expected from public.hh_signing_events where request_id=p_id) chain;
$$;

create function public.hh_signing_open(p_id uuid,p_token_hash text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare r public.hh_signing_requests%rowtype;
begin
 select * into r from public.hh_signing_requests where id=p_id for update;
 if not found or r.status<>'sent' or r.expires_at<=clock_timestamp() or r.token_hash is distinct from p_token_hash then return false; end if;
 if not exists(select 1 from public.hh_signing_events where request_id=p_id and event->>'type'='document_opened') then
  perform public.hh_signing_append_event(p_id,jsonb_build_object('type','document_opened'));
 end if;
 return true;
end $$;

-- Reissue rotates the bearer token and invalidates old verification sessions.
-- The new secret is encrypted in the durable mail job, not stored in cleartext.
create function public.hh_signing_resend(p_id uuid,p_owner uuid,p_hash text,p_envelope text,p_kind text,p_nonce uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
declare r public.hh_signing_requests%rowtype;
begin
 if p_kind not in ('invite','reminder') or p_envelope is null or length(p_envelope)<40 then return false; end if;
 select * into r from public.hh_signing_requests where id=p_id and owner_id=p_owner for update;
 if not found or r.status<>'sent' or r.expires_at<=clock_timestamp() then return false; end if;
 if exists(select 1 from public.hh_signing_jobs where request_id=p_id and kind in ('invite','reminder') and created_at>clock_timestamp()-interval '60 seconds') or
 (select count(*) from public.hh_signing_jobs where request_id=p_id and kind in ('invite','reminder') and created_at>clock_timestamp()-interval '24 hours')>=10 then return false; end if;
 update public.hh_signing_requests set token_hash=p_hash where id=p_id;
 update public.hh_signing_challenges set attempts=5,session_hash=null,session_expires_at=null,expires_at=least(expires_at,clock_timestamp()) where request_id=p_id and created_at<clock_timestamp();
 update public.hh_signing_jobs set state='cancelled',secret_envelope=null,lease_id=null,lease_until=null where request_id=p_id and kind in ('invite','verify','reminder') and state='queued';
 perform public.hh_signing_append_event(p_id,jsonb_build_object('type','invitation_reissued','kind',p_kind));
 insert into public.hh_signing_jobs(request_id,kind,dedupe_key,secret_envelope) values(p_id,p_kind,p_id::text||':'||p_kind||':'||p_nonce::text,p_envelope);
 return true;
end $$;

-- Revoke default PUBLIC execute on every new function (including invoker RPCs).
do $$
declare fn record;
begin
 for fn in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'hh_signing_%' loop
  execute format('revoke all on function %s from public, anon, authenticated',fn.sig);
  execute format('grant execute on function %s to service_role',fn.sig);
 end loop;
end $$;
commit;

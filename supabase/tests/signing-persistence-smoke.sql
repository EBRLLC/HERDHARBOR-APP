\set ON_ERROR_STOP on
-- Disposable database only. Minimal Supabase ownership and object catalog fixtures.
do $$ begin
 if not exists(select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
 if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
 if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema auth;
create table auth.users(id uuid primary key);
create schema storage;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(bucket_id text references storage.buckets(id),name text,primary key(bucket_id,name));
alter table storage.objects enable row level security;
grant usage on schema storage to service_role,authenticated,anon;
grant select,insert on storage.objects to service_role,authenticated,anon;
create policy fixture_service_access on storage.objects for all to service_role using(true) with check(true);
create policy fixture_broad_access on storage.objects for all to authenticated using(true) with check(true);
create table public.herdharbor_sync_records(user_id uuid,namespace text,record_id text,payload jsonb not null default '{}'::jsonb,deleted_at timestamptz,primary key(user_id,namespace,record_id));
create table public.herdharbor_sync_manifest(user_id uuid primary key,cutover_stage text not null);
grant select on public.herdharbor_sync_records,public.herdharbor_sync_manifest to service_role;
\ir ../v2.0.6-electronic-signatures.sql
insert into auth.users values('00000000-0000-4000-8000-000000000001'),('00000000-0000-4000-8000-000000000002');
insert into public.herdharbor_sync_records(user_id,namespace,record_id,deleted_at) values('00000000-0000-4000-8000-000000000001','animals','a',null);
do $$
begin
 if has_table_privilege('authenticated','public.hh_signing_requests','SELECT') or has_table_privilege('anon','public.hh_signing_submissions','SELECT') or has_table_privilege('service_role','public.hh_signing_events','UPDATE') or has_table_privilege('service_role','public.hh_signing_events','DELETE') or has_table_privilege('service_role','public.hh_signing_submissions','UPDATE') then raise exception 'unsafe signing grant'; end if;
 if exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'hh_signing_%' and (has_function_privilege('anon',p.oid,'EXECUTE') or has_function_privilege('authenticated',p.oid,'EXECUTE'))) then raise exception 'unsafe public RPC grant'; end if;
end $$;
set role service_role;
insert into public.hh_signing_templates(id,owner_id,title) values('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000001','Policy');
insert into public.hh_signing_revisions(id,owner_id,template_id,revision,source_path,source_hash,layout_hash,page_count,fields)
 values('00000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003',1,'00000000-0000-4000-8000-000000000001/templates/00000000-0000-4000-8000-000000000003/00000000-0000-4000-8000-000000000004.pdf',repeat('a',64),repeat('b',64),1,'[{"id":"sig","kind":"signature"}]');
do $$
declare rid uuid:='00000000-0000-4000-8000-000000000005'; own uuid:='00000000-0000-4000-8000-000000000001'; rev uuid:='00000000-0000-4000-8000-000000000004'; cid uuid:='00000000-0000-4000-8000-000000000006'; job public.hh_signing_jobs%rowtype;
begin
 perform public.hh_signing_issue(rid,own,rev,'buyer@example.invalid',repeat('d',64),'1','I consent','{}',repeat('c',64),clock_timestamp()+interval '1 hour','[{"namespace":"animals","record_id":"a"}]',repeat('x',60));
 if public.hh_signing_verify(rid,repeat('d',64),cid,repeat('e',64),repeat('f',64)) then raise exception 'unissued code accepted'; end if;
 if not public.hh_signing_challenge(rid,repeat('d',64),cid,repeat('e',64),repeat('x',60)) then raise exception 'challenge unavailable'; end if;
 if public.hh_signing_challenge(rid,repeat('d',64),gen_random_uuid(),repeat('e',64),repeat('x',60)) then raise exception 'cooldown bypass'; end if;
 if public.hh_signing_verify(rid,repeat('d',64),cid,repeat('0',64),repeat('f',64)) then raise exception 'incorrect code accepted'; end if;
 if not public.hh_signing_verify(rid,repeat('d',64),cid,repeat('e',64),repeat('f',64)) then raise exception 'correct code rejected'; end if;
 if public.hh_signing_accept(rid,repeat('d',64),repeat('0',64),repeat('a',64),repeat('b',64),repeat('c',64),'1',true,'{"sig":"Buyer"}',repeat('1',64)) then raise exception 'wrong session accepted'; end if;
 if public.hh_signing_accept(rid,repeat('d',64),repeat('f',64),repeat('a',64),repeat('b',64),repeat('c',64),'1',false,'{"sig":"Buyer"}',repeat('1',64)) then raise exception 'missing consent accepted'; end if;
 if not public.hh_signing_accept(rid,repeat('d',64),repeat('f',64),repeat('a',64),repeat('b',64),repeat('c',64),'1',true,'{"sig":"Buyer"}',repeat('1',64)) then raise exception 'acceptance failed'; end if;
 if public.hh_signing_accept(rid,repeat('d',64),repeat('f',64),repeat('a',64),repeat('b',64),repeat('c',64),'1',true,'{"sig":"Buyer"}',repeat('1',64)) then raise exception 'duplicate accepted'; end if;
 if (select count(*) from public.hh_signing_submissions where request_id=rid)<>1 then raise exception 'submission not unique'; end if;
 select * into job from public.hh_signing_claim(5) where kind='finalize';
 if not found then raise exception 'finalization not queued'; end if;
 if public.hh_signing_complete(job.id,gen_random_uuid(),repeat('2',64)) then raise exception 'wrong lease completed'; end if;
 if public.hh_signing_complete(job.id,job.lease_id,repeat('2',64)) then raise exception 'completed absent PDF'; end if;
 insert into storage.objects(bucket_id,name) values('herdharbor-signing',own::text||'/requests/'||rid::text||'/completed.pdf');
 if not public.hh_signing_complete(job.id,job.lease_id,repeat('2',64)) then raise exception 'completion failed'; end if;
 if (select count(*) from public.hh_signing_jobs where request_id=rid and kind in ('email_owner','email_signer'))<>2 then raise exception 'completion emails not queued'; end if;
 if exists(select 1 from public.hh_signing_events e left join public.hh_signing_events p on p.request_id=e.request_id and p.sequence=e.sequence-1 where e.request_id=rid and (e.previous_hash is distinct from p.event_hash or e.event_hash<>encode(sha256(convert_to(jsonb_build_object('sequence',e.sequence,'previous',e.previous_hash,'event',e.event)::text,'UTF8')),'hex'))) then raise exception 'broken audit chain'; end if;
end $$;
reset role;
set role authenticated;
do $$ begin
 if exists(select 1 from storage.objects where bucket_id='herdharbor-signing') then raise exception 'private storage bypass'; end if;
end $$;
reset role;

"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),{spawnSync}=require("node:child_process");
const normalizer=require("../cloud-state-normalizer-v1.8.3.js");
const read=p=>fs.readFileSync(path.join(__dirname,"../supabase",p),"utf8");
const signup=read("v2.0.1-s20-normalized-only-signup.sql");
test("signup provisioning demands writer, legacy guard, membership and RLS readiness",()=>{
 for(const token of ["HH_S20_SIGNUP_PREREQUISITES_MISSING","HH_S20_SIGNUP_PROVISIONING_UNAVAILABLE","herdharbor_legacy_write_cutover_guard","herdharbor_sync_apply_record_group","on_herdharbor_user_created","relrowsecurity"])assert.ok(signup.includes(token),token);
});
test("disposable PostgreSQL provisions new signup atomically, preserves Junior default and blocks legacy writes",{skip:process.env.HH_RECOVERY_POSTGRES_CI!=="1"},()=>{
 const strip=s=>s.replace(/^begin;\s*/im,"").replace(/\ncommit;\s*$/i,"");
 const migrations=["v1.8.3-cloud-sync-normalized-records.sql","v1.8.4-normalized-sync-internal-cohort.sql","v1.8.3-cloud-sync-cutover-legacy-guard.sql","v1.8.4-normalized-record-cas.sql","v1.8.4-normalized-record-group-cas.sql","v1.8.4-normalized-authority-cutover.sql","v1.8.4-normalized-cas-nonaborting-conflicts.sql","v2.0.1-s20-normalized-only-signup.sql"].map(p=>strip(read(p))).join("\n");
 const sql=`BEGIN;
 CREATE ROLE anon;
 CREATE ROLE authenticated;
 CREATE SCHEMA auth;
 CREATE TABLE auth.users(id uuid primary key,raw_user_meta_data jsonb not null default '{}'::jsonb);
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 GRANT USAGE ON SCHEMA auth TO authenticated;
 CREATE TABLE public.herdharbor_user_data(user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE, app_state jsonb NOT NULL,updated_at timestamptz NOT NULL DEFAULT now());
 CREATE TABLE public.account_access(user_id uuid PRIMARY KEY REFERENCES auth.users(id),membership_tier text NOT NULL);
 CREATE FUNCTION public.handle_new_herdharbor_user() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN INSERT INTO public.account_access VALUES(new.id,'junior');RETURN new;END $$;
 CREATE TRIGGER on_herdharbor_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_herdharbor_user();
 INSERT INTO auth.users(id) VALUES('00000000-0000-4000-8000-000000000001');
 ${migrations}
 SET LOCAL ROLE anon;
 DO $signup_anon$ BEGIN
 IF has_schema_privilege('anon','auth','USAGE') THEN RAISE EXCEPTION 'AUTH_SCHEMA_EXPOSED';END IF;
 IF NOT public.herdharbor_normalized_signup_ready() THEN RAISE EXCEPTION 'ANON_PREFLIGHT_FAILED';END IF;
 END $signup_anon$;
 RESET ROLE;
 DO $hh$
 DECLARE
  a uuid:='00000000-0000-4000-8000-000000000002';
  b uuid:='00000000-0000-4000-8000-000000000003';
  c uuid:='00000000-0000-4000-8000-000000000004';
  row_data jsonb;
 BEGIN
  BEGIN INSERT INTO auth.users(id) VALUES(b);RAISE EXCEPTION 'OLD_CLIENT_ACCEPTED';
  EXCEPTION WHEN check_violation THEN IF SQLERRM <> 'HH_S20_CLIENT_UPDATE_REQUIRED' THEN RAISE; END IF;END;
  INSERT INTO auth.users(id,raw_user_meta_data) VALUES(a,'{"hh_normalized_signup_client":"record-cas-v1"}');
  IF NOT EXISTS(SELECT 1 FROM public.herdharbor_sync_manifest WHERE user_id=a AND cutover_stage='normalized' AND metadata->>'s20_signup_normalized_only'='true')
   OR NOT EXISTS(SELECT 1 FROM public.herdharbor_sync_records WHERE user_id=a AND namespace='legacy-state' AND record_id='snapshot-manifest' AND payload_checksum='hh64:976db5f570268d3b')
   OR NOT EXISTS(SELECT 1 FROM public.account_access WHERE user_id=a AND membership_tier='junior')
   OR EXISTS(SELECT 1 FROM public.herdharbor_user_data WHERE user_id=a)
   OR EXISTS(SELECT 1 FROM public.herdharbor_sync_cohort WHERE user_id=a)
   OR EXISTS(SELECT 1 FROM public.herdharbor_sync_manifest WHERE user_id='00000000-0000-4000-8000-000000000001')
   THEN RAISE EXCEPTION 'INVALID_SIGNUP_PROVISIONING'; END IF;
  PERFORM set_config('request.jwt.claim.sub',a::text,true);
  row_data:=public.herdharbor_sync_cohort_status();
  IF row_data->>'stage'<>'normalized' OR row_data->>'authority_active'<>'true' OR row_data->>'schema_verified'<>'true' THEN RAISE EXCEPTION 'INVALID_SIGNUP_AUTHORITY:%',row_data;END IF;
  BEGIN INSERT INTO public.herdharbor_user_data(user_id,app_state) VALUES(a,'{}');RAISE EXCEPTION 'LEGACY_WRITE_ALLOWED';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN IF SQLERRM <> 'HH_SYNC_LEGACY_WRITE_BLOCKED_AFTER_CUTOVER' THEN RAISE;END IF;END;
  BEGIN UPDATE public.herdharbor_sync_manifest SET cutover_stage='dual_write' WHERE user_id=a;RAISE EXCEPTION 'DOWNGRADE_ALLOWED';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN IF SQLERRM <> 'HH_S20_NORMALIZED_ONLY_ROLLBACK_FORBIDDEN' THEN RAISE;END IF;END;
  ALTER TABLE public.herdharbor_user_data DISABLE TRIGGER herdharbor_legacy_write_cutover_guard;
  IF public.herdharbor_normalized_signup_ready() THEN RAISE EXCEPTION 'UNSAFE_PREFLIGHT';END IF;
  BEGIN INSERT INTO auth.users(id,raw_user_meta_data) VALUES(c,'{"hh_normalized_signup_client":"record-cas-v1"}');RAISE EXCEPTION 'UNSAFE_DIRECT_SIGNUP';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN IF SQLERRM <> 'HH_S20_SIGNUP_PROVISIONING_UNAVAILABLE' THEN RAISE;END IF;END;
  IF EXISTS(SELECT 1 FROM auth.users WHERE id IN(b,c)) OR EXISTS(SELECT 1 FROM public.account_access WHERE user_id IN(b,c)) THEN RAISE EXCEPTION 'PARTIAL_AUTH_IDENTITY';END IF;
 END $hh$;
 ROLLBACK;`;
 const result=spawnSync("psql",["-X","-v","ON_ERROR_STOP=1","-q"],{input:sql,encoding:"utf8",timeout:45000,env:process.env});
 assert.equal(result.error,undefined,result.error?.message);
 assert.equal(result.status,0,[result.stderr,result.stdout].join("\n").slice(-6500));
 const checkpoint=normalizer.mapLegacySnapshot({}).records.find(r=>r.record_id==="snapshot-manifest");
 assert.equal(checkpoint.payload_checksum,"hh64:976db5f570268d3b");
});

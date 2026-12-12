import crypto from "node:crypto";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const normalizer=require("../cloud-state-normalizer-v1.8.3.js");
const PROJECT="vaxsrkhiidoxctrtzkug";
const ORIGIN="https://"+PROJECT+".supabase.co";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function check(value,message){if(!value)throw new Error(message);}
function serviceKey(value){
  check(typeof value==="string"&&value.startsWith("eyJ"),"Missing staging service_role JWT: configure HH_STAGE_SERVICE_ROLE_KEY");
  let payload;
  try{payload=JSON.parse(Buffer.from(value.split(".")[1],"base64url").toString());}catch{throw new Error("Invalid staging service_role JWT");}
  check(payload.role==="service_role"&&payload.ref===PROJECT,"Refusing a non-staging or non-service-role JWT");
  return value;
}
function target(value){
  let url;
  try{url=new URL(value);}catch{throw new Error("Invalid staging URL");}
  check(url.origin===ORIGIN&&!url.username&&!url.password&&!url.search&&!url.hash&&(url.pathname==="/"||url.pathname===""),"Refusing non-staging target");
  return url.origin;
}
// GoTrue may deliberately redact the underlying PostgreSQL error. An
// opaque HTTP error is NOT evidence that the S20 compatibility gate fired.
function classifyObsoleteSignup(response){
  if(response?.ok)return "accepted";
  const status=response?.status;
  if(![400,422,500].includes(status))return "unrelated";
  const data=response.data;
  if(!data||typeof data!=="object"||Array.isArray(data))return "inconclusive";
  const marker=/(?:^|[^A-Za-z0-9_])HH_S20_CLIENT_UPDATE_REQUIRED(?:$|[^A-Za-z0-9_])/;
  const fields=["code","error_code","message","msg","error_description","error"];
  return fields.some(key=>typeof data[key]==="string"&&marker.test(data[key]))?"verified":"inconclusive";
}
if(process.argv.includes("--self-test")){
  const fake=(ref,role)=>"eyJhbGciOiJIUzI1NiJ9."+Buffer.from(JSON.stringify({ref,role})).toString("base64url")+".synthetic";
  check(serviceKey(fake(PROJECT,"service_role")).endsWith(".synthetic"),"Synthetic key validation failed");
  for(const bad of [fake("okynebbksifqppwicghj","service_role"),fake(PROJECT,"anon"),"sb_secret_synthetic",""]){
    let rejected=false;try{serviceKey(bad);}catch{rejected=true;}check(rejected,"Unsafe key accepted");
  }
  for(const bad of ["https://okynebbksifqppwicghj.supabase.co","http://"+PROJECT+".supabase.co",ORIGIN+"/other"]){
    let rejected=false;try{target(bad);}catch{rejected=true;}check(rejected,"Unsafe target accepted");
  }
  for(const status of [400,422,500]){
    for(const data of [null,{}, {message:"Database error saving new user"},{error_code:"unexpected_failure"},{message:"temporarily unavailable"},{message:"HH_S20_CLIENT_UPDATE_REQUIRED_OTHER"}]){
      check(classifyObsoleteSignup({ok:false,status,data})==="inconclusive","Generic or misleading HTTP error falsely proved rejection");
    }
    check(classifyObsoleteSignup({ok:false,status,data:{message:"HH_S20_CLIENT_UPDATE_REQUIRED"}})==="verified","Exact S20 rejection not recognized");
  }
  for(const status of [401,403,429,502,503,526]){
    check(classifyObsoleteSignup({ok:false,status,data:{message:"HH_S20_CLIENT_UPDATE_REQUIRED"}})==="unrelated","Unrelated status falsely proved rejection");
  }
  check(classifyObsoleteSignup({ok:true,status:200,data:{message:"HH_S20_CLIENT_UPDATE_REQUIRED"}})==="accepted","Successful obsolete signup falsely proved rejection");
  console.log("Staging-only origin/key and exact obsolete-signup rejection evidence tests passed.");
}else{
  let stage="configuration";
  const created=[];
  const sessions=[];
  let failure=false;
  const positiveOnly=process.argv.includes("--positive-only");
  const membershipPlans=process.argv.includes("--membership-plans");
  const expectedPlan=label=>({a:"free",b:"junior",c:"member",d:"member",e:"free"})[label];
  let rejectionEvidence="not-tested";
  let request;
  try{
    const origin=target(process.env.HH_STAGE_SUPABASE_URL);
    const publicKey=process.env.HH_STAGE_PUBLISHABLE_KEY;
    check(publicKey?.startsWith("sb_publishable_"),"Staging publishable key required");
    const admin=serviceKey(process.env.HH_STAGE_SERVICE_ROLE_KEY);
    request=async function(path,{method="GET",body,token,privileged=false}={}){
      const headers={apikey:privileged?admin:publicKey,Accept:"application/json","Content-Type":"application/json"};
      if(privileged)headers.Authorization="Bearer "+admin;
      else if(token)headers.Authorization="Bearer "+token;
      const response=await fetch(origin+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(25000)});
      const data=await response.json().catch(()=>null);
      return {ok:response.ok,status:response.status,data};
    };
    function ok(r){check(r.ok,"HTTP "+r.status);return r.data;}
    stage="S20 readiness RPC";
    check(ok(await request("/rest/v1/rpc/herdharbor_normalized_signup_ready",{method:"POST",body:{}}))===true,"Hosted S20 readiness is not true");
    if(membershipPlans){
      stage="2.0.5 plan readiness RPC";
      check(ok(await request("/rest/v1/rpc/herdharbor_signup_plan_ready",{method:"POST",body:{}}))===true,"Hosted 2.0.5 readiness is not true");
    }
    const tag=crypto.randomUUID();
    async function generate(label,compatible){
      const email="hh-stage-"+tag+"-"+label+"@example.com";
      const password=crypto.randomBytes(32).toString("base64url")+"!aA1";
      const metadata=compatible?{hh_normalized_signup_client:"record-cas-v1",hh_ephemeral_test:tag}:{hh_ephemeral_test:tag};
      if(compatible&&membershipPlans&&label!=="d")metadata.hh_signup_plan=expectedPlan(label);
      const r=await request("/auth/v1/admin/generate_link",{method:"POST",privileged:true,body:{type:"signup",email,password,data:metadata}});
      if(r.ok){
        const user=r.data?.user??r.data;
        check(uuid.test(user?.id??"")&&user.email===email,"Unexpected generated account identity");
        created.push({id:user.id,email});
        return {id:user.id,email,password,plan:membershipPlans?expectedPlan(label):null,label,hash:r.data?.hashed_token??r.data?.properties?.hashed_token};
      }
      if(!compatible)return {rejection:classifyObsoleteSignup(r),status:r.status};
      throw new Error("Generate signup link HTTP "+r.status);
    }

    async function login(fixture){
      const data=ok(await request("/auth/v1/token?grant_type=password",{method:"POST",body:{email:fixture.email,password:fixture.password}}));
      check(data?.user?.id===fixture.id&&data.access_token&&data.refresh_token,"Unexpected password login identity");
      sessions.push(data.access_token);
      return {id:fixture.id,token:data.access_token,refresh:data.refresh_token,fixture};
    }
    const accounts=[];
    for(const label of (membershipPlans?["a","b","c","d","e"]:["a","b"])){
      stage="generate signup link "+label;
      const fixture=await generate(label,true);
      check(fixture.hash,"Missing generated confirmation token");
      stage="verify signup token "+label;
      const verified=ok(await request("/auth/v1/verify",{method:"POST",body:{token_hash:fixture.hash,type:"email"}}));
      check(verified?.user?.id===fixture.id&&verified.access_token,"Unexpected verified signup identity");
      sessions.push(verified.access_token);
      stage="password login "+label;
      accounts.push(await login(fixture));
      // Run the negative probe between successful compatible signups, so a
      // general outage cannot be mistaken for an isolated compatibility result.
      if(label==="a"&&!positiveOnly){
        stage="reject incompatible signup";
        const obsolete=await generate("old",false);
        check(obsolete.rejection!==undefined,"Obsolete signup unexpectedly accepted");
        rejectionEvidence=obsolete.rejection;
        check(rejectionEvidence!=="unrelated","Unexpected obsolete signup HTTP "+obsolete.status);
        console.log("S20 obsolete signup HTTP "+obsolete.status+"; exact rejection evidence: "+rejectionEvidence);
      }
    }
    const [A,B,C,D,E]=accounts;
    const read=async(owner,table,filter)=>ok(await request("/rest/v1/"+table+"?"+filter,{token:owner.token}));
    const query=id=>"select=*&user_id=eq."+id;
    stage="normalized provisioning and cross-account RLS";
    for(const [owner,other] of (membershipPlans?[[A,B],[B,A],[C,A],[D,A],[E,A]]:[[A,B],[B,A]])){
      const m=await read(owner,"herdharbor_sync_manifest",query(owner.id));
      check(m.length===1&&m[0].cutover_stage==="normalized"&&m[0].metadata?.s20_signup_normalized_only===true,"New account did not start normalized");
      const records=await read(owner,"herdharbor_sync_records",query(owner.id));
      check(records.some(r=>r.record_id==="snapshot-manifest"&&r.payload_checksum==="hh64:976db5f570268d3b"),"Canonical checkpoint absent");
      check((await read(owner,"herdharbor_user_data",query(owner.id))).length===0,"New account has unexpected legacy state");
      check((await read(owner,"herdharbor_sync_manifest",query(other.id))).length===0,"Cross-account manifest visibility");
      check((await read(owner,"herdharbor_sync_records",query(other.id))).length===0,"Cross-account record visibility");
      const membership=await read(owner,"account_access",query(owner.id));
      check(membership.length===1&&membership[0].account_role==="user","Account access provisioning failed");
      if(membershipPlans)check(membership[0].membership_tier===(owner.fixture.plan==="junior"||owner.fixture.label==="d"?"junior":"free")&&membership[0].membership_source==="default","Plan trigger granted wrong initial access");
      check((await read(owner,"account_access",query(other.id))).length===0,"Cross-account access profile visibility");
    }

    if(membershipPlans){
      const fn=(owner,name,body)=>request("/functions/v1/"+name,{method:"POST",body,token:owner?.token});
      const choice=(owner,body)=>fn(owner,"registration-referral",body);
      const snapshot=owner=>fn(owner,"subscription-billing",{action:"snapshot"});
      stage="anonymous registration and billing authorization";
      check((await choice(null,{action:"complete",requestedPlan:"member"})).status===401,"Anonymous plan completion was accepted");
      check((await snapshot(null)).status===401,"Anonymous billing snapshot was accepted");
      stage="pre-registration Member snapshot and legacy compatibility";
      const beforeMember=ok(await snapshot(C));
      check(beforeMember.plan==="free"&&beforeMember.maxActiveAnimals===5,"Unconfirmed Member choice prematurely granted trial");
      const legacyBefore=ok(await snapshot(D));
      check(legacyBefore.plan==="junior","Legacy signup did not preserve Junior until choice");
      stage="Free, Junior and Member registration choices";
      const a=ok(await choice(A,{action:"status"}));
      check(!a.complete&&/^HH-[A-Z0-9]{8}$/.test(a.referralCode),"Free referral code not provisioned");
      const own=await choice(A,{action:"complete",requestedPlan:"free",referralCode:a.referralCode});
      check(!own.ok&&own.status===400,"Self-referral was accepted");
      const invalid=await choice(A,{action:"complete",requestedPlan:"business"});
      check(!invalid.ok&&invalid.status===409,"Unavailable Business plan accepted");
      const publicCheck=ok(await choice(null,{action:"validate",referralCode:a.referralCode}));
      check(publicCheck.valid===true&&Object.keys(publicCheck).every(k=>k==="valid"||k==="blank"),"Public referral exposed private data");
      for(const owner of accounts){
        const plan=owner.fixture.plan;
        const complete=ok(await choice(owner,{action:"complete",requestedPlan:plan,referralCode:owner===B?a.referralCode:null,userId:owner===A?B.id:A.id}));
        check(complete.complete===true&&complete.requestedPlan===plan,"Plan completion failed");
        const status=ok(await choice(owner,{action:"status"}));
        check(status.complete===true&&status.requestedPlan===plan,"Persisted plan mismatch");
        check(owner!==B||status.referredBy===a.referralCode,"Referral not attached to the intended user");
        const retry=ok(await choice(owner,{action:"complete",requestedPlan:plan==="junior"?"free":"junior"}));
        check(retry.requestedPlan===plan,"Repeated registration overwrote immutable choice");
      }
      stage="Authenticated billing snapshots";
      const free=ok(await snapshot(A)),junior=ok(await snapshot(B)),member=ok(await snapshot(C)),legacy=ok(await snapshot(D));
      check(free.plan==="free"&&free.status==="free_adult"&&free.maxActiveAnimals===5&&free.initialTrial===false&&free.priceCents===0,"Incorrect Free entitlement");
      check(junior.plan==="junior"&&junior.status==="free_junior"&&junior.maxActiveAnimals===5&&junior.priceCents===0,"Incorrect Junior entitlement");
      check(member.plan==="member"&&member.status==="trialing"&&member.initialTrial===true&&member.maxActiveAnimals===null&&!member.providerSubscriptionId,"Member trial missing or incorrectly charged");
      check(legacy.plan==="member"&&legacy.status==="trialing"&&legacy.maxActiveAnimals===null,"Legacy Junior choice did not activate Member trial");
      stage="missing access row fallback";
      // E is an ephemeral verified fixture from this run, never a pre-existing user.
      check(created.some(x=>x.id===E.id&&x.email===E.fixture.email),"Missing-profile test fixture not owned by this run");
      ok(await request("/rest/v1/account_access?user_id=eq."+E.id,{method:"DELETE",privileged:true}));
      const missing=ok(await snapshot(E));
      check(missing.plan==="free"&&missing.status==="free_adult"&&missing.maxActiveAnimals===5&&!missing.providerSubscriptionId,"Missing access row did not recover safely");
      check(free.referral.pendingReferrals===1&&free.referral.qualifiedReferrals===0&&free.referral.freeMonthsEarned===0,"Referral incorrectly granted credit before renewal");
      console.log("Hosted Free, Junior, Member trial, authenticated billing, immutable registration and pending referral verification PASSED (no Stripe charges).");
    }

    stage="normalized record compare-and-swap";
    const recordId="signup-"+tag;
    const payload={kind:"integration-marker",value:{synthetic:true,recordId}};
    const checksum=normalizer.checksumValue(payload);
    const args={p_namespace:"integration-test",p_record_id:recordId,p_payload:payload,p_payload_checksum:checksum,p_expected_version:null,p_delete:false,p_writer_version:"record-cas-v1"};
    const rpc=async(body)=>request("/rest/v1/rpc/herdharbor_sync_apply_record",{method:"POST",token:A.token,body});
    const saved=ok(await rpc(args));
    check(saved?.ok!==false&&Number(saved?.record_version)>=1,"Normalized create not committed");
    const filter="select=user_id,record_id,record_version,payload_checksum,deleted_at&namespace=eq.integration-test&record_id=eq."+recordId;
    const own=await read(A,"herdharbor_sync_records",filter);
    check(own.length===1&&own[0].payload_checksum===checksum,"Normalized readback mismatch");
    check((await read(B,"herdharbor_sync_records",filter)).length===0,"Cross-owner normalized record exposure");
    const stale=await rpc({...args,p_expected_version:Number(saved.record_version)-1});
    check(!stale.ok||stale.data?.ok===false,"Stale write accepted");
    const deleted=ok(await rpc({...args,p_payload:null,p_payload_checksum:null,p_expected_version:Number(saved.record_version),p_delete:true}));
    check(deleted?.ok!==false&&(await read(A,"herdharbor_sync_records",filter))[0]?.deleted_at,"Versioned tombstone failed");
    stage="refresh and logout";
    const refreshed=ok(await request("/auth/v1/token?grant_type=refresh_token",{method:"POST",body:{refresh_token:A.refresh}}));
    check(refreshed?.user?.id===A.id&&refreshed.access_token,"Refresh identity mismatch");
    sessions.push(refreshed.access_token);
    ok(await request("/auth/v1/logout",{method:"POST",token:refreshed.access_token}));
    await login(A.fixture);
    console.log("Hosted signup link generation, token verification, password login, normalized provisioning, RLS, CAS, refresh and logout PASSED.");
    stage="obsolete signup evidence";
    if(!positiveOnly){
      check(rejectionEvidence==="verified","S20 rejection cause inconclusive: verify HH_S20_CLIENT_UPDATE_REQUIRED in staging Auth/Postgres logs");
    } else {
      console.log("POSITIVE ONLY: obsolete-client rejection was not tested; exact database/log verification is a separate gate.");
    }
  }catch(e){
    failure=true;
    const message=e instanceof Error?e.message:"Unknown failure";
    const safe=/^(Missing staging service_role JWT: configure HH_STAGE_SERVICE_ROLE_KEY|Refusing a non-staging or non-service-role JWT|Invalid staging service_role JWT|HTTP [0-9]{3}|Generate signup link HTTP [0-9]{3}|Unexpected obsolete signup HTTP [0-9]{3}|Obsolete signup unexpectedly accepted|S20 rejection cause inconclusive: verify HH_S20_CLIENT_UPDATE_REQUIRED in staging Auth\/Postgres logs)$/.test(message);
    console.error("HOSTED STAGING AUTH FAILED at "+stage+(safe?": "+message:" (details withheld)"));
  }finally{
    if(request){
      for(const token of sessions){try{await request("/auth/v1/logout",{method:"POST",token});}catch{failure=true;}}
      for(const user of created){
        try{
          const current=await request("/auth/v1/admin/users/"+user.id,{privileged:true});
          const found=current.data?.user??current.data;
          check(current.ok&&found?.id===user.id&&found.email===user.email,"Fixture cleanup ownership check failed");
          const del=await request("/auth/v1/admin/users/"+user.id,{method:"DELETE",privileged:true,body:{should_soft_delete:false}});
          check(del.ok,"Fixture deletion failed");
        }catch{failure=true;console.error("Synthetic fixture cleanup failed; inspect staging only.");}
      }
      if(created.length&&!failure)console.log("All generated staging test accounts removed.");
    }
  }
  if(failure)process.exitCode=1;
  else console.log((positiveOnly?"HOSTED STAGING POSITIVE SIGNUP/AUTH PASSED. Obsolete-client rejection not tested.":"HOSTED STAGING SIGNUP/AUTH AND EXACT OBSOLETE-CLIENT REJECTION PASSED.")+" Actual SMTP delivery and production signup remain unverified.");
}

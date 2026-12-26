// Real staging Auth/REST/RPC acceptance, NEVER an emulated PostgreSQL JWT session.
// Requires three confirmed, synthetic staging Auth users configured as protected
// GitHub Actions environment secrets. No customer data, billing, or migrations.
// Refuses the production Supabase project even if credentials are misconfigured.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const normalizer = require("../cloud-state-normalizer-v1.8.3.js");

const expectedProject = "vaxsrkhiidoxctrtzkug";
// Fail with safe, actionable configuration diagnostics before attempting any
// network requests. Never print secret values or use production as fallback.
const requiredSettings = [
  "HH_STAGE_SUPABASE_URL", "HH_STAGE_PUBLISHABLE_KEY",
  "HH_STAGE_USER_A_EMAIL", "HH_STAGE_USER_A_PASSWORD",
  "HH_STAGE_USER_B_EMAIL", "HH_STAGE_USER_B_PASSWORD",
  "HH_STAGE_USER_C_EMAIL", "HH_STAGE_USER_C_PASSWORD"
];
const missingSettings = requiredSettings.filter(key => !String(process.env[key] || "").trim());
assert.deepEqual(missingSettings, [],
  "GitHub staging environment has missing required variables/secrets; configure the named settings before running this isolated Auth/RLS gate");
let url;
try {
  url = new URL(process.env.HH_STAGE_SUPABASE_URL);
} catch {
  throw new Error("HH_STAGE_SUPABASE_URL is invalid; expected the exact isolated staging HTTPS project URL");
}
const apiKey = process.env.HH_STAGE_PUBLISHABLE_KEY || "";
assert.equal(url.origin, "https://" + expectedProject + ".supabase.co",
  "2.0.2 staging Auth acceptance refuses any non-staging Supabase target");
assert.ok(apiKey.startsWith("sb_publishable_") || apiKey.startsWith("eyJ"),
  "Missing staging publishable key");
const accounts = [
  [process.env.HH_STAGE_USER_A_EMAIL, process.env.HH_STAGE_USER_A_PASSWORD],
  [process.env.HH_STAGE_USER_B_EMAIL, process.env.HH_STAGE_USER_B_PASSWORD],
  [process.env.HH_STAGE_USER_C_EMAIL, process.env.HH_STAGE_USER_C_PASSWORD]
];
for (const [email,password] of accounts) {
  assert.ok(email && password && password.length >= 12,
    "Three preprovisioned confirmed synthetic staging users are required");
}
assert.equal(new Set(accounts.map(([email])=>email)).size,3,
  "All three synthetic Auth owner emails must be distinct");

async function request(path,{method="GET",accessToken="",body}={}) {
  const headers = {apikey:apiKey,Accept:"application/json"};
  if (accessToken) headers.Authorization="Bearer "+accessToken;
  if (body !== undefined) headers["Content-Type"]="application/json";
  const response=await fetch(url.origin+path,{
    method, headers, body:body===undefined?undefined:JSON.stringify(body),
    redirect:"error", signal:AbortSignal.timeout(15000)
  });
  const raw=await response.text();
  let data;
  try { data=raw?JSON.parse(raw):null; } catch { data={unexpectedResponse:true}; }
  return {ok:response.ok,status:response.status,data};
}
function requireOk(result,phase) {
  assert.ok(result.ok,phase+" HTTP status "+result.status+" (response body intentionally withheld)");
  return result.data;
}
async function signIn(email,password) {
  const response=await request("/auth/v1/token?grant_type=password",{
    method:"POST",body:{email,password}
  });
  const data=requireOk(response,"real GoTrue password login");
  assert.ok(data?.access_token && data?.refresh_token && data?.user?.id,
    "GoTrue did not issue an authenticated session");
  const verify=requireOk(await request("/auth/v1/user",{accessToken:data.access_token}),
    "real GoTrue user lookup");
  assert.equal(verify.id,data.user.id,"JWT owner and Auth user must match");
  return {...data,userId:data.user.id};
}
function headersFor(subject){return subject.access_token}
async function table(subject,table,query) {
  return requireOk(await request("/rest/v1/"+table+"?"+query,{
    accessToken:headersFor(subject)
  }),table+" authenticated read");
}
async function rpc(subject,name,args={}) {
  return requireOk(await request("/rest/v1/rpc/"+name,{
    method:"POST",accessToken:headersFor(subject),body:args
  }),name+" authenticated RPC");
}
const [A,B,C]=await Promise.all(accounts.map(([email,password])=>signIn(email,password)));
assert.equal(new Set([A.userId,B.userId,C.userId]).size,3,
  "Three synthetic owners must have different signed-in JWT subjects");
const manifestQuery=id=>"select=user_id,cutover_stage,sync_generation,metadata&user_id=eq."+encodeURIComponent(id);
const [aManifest,bManifest,bCannotReadA,aCannotReadB]=await Promise.all([
  table(A,"herdharbor_sync_manifest",manifestQuery(A.userId)),
  table(B,"herdharbor_sync_manifest",manifestQuery(B.userId)),
  table(B,"herdharbor_sync_manifest",manifestQuery(A.userId)),
  table(A,"herdharbor_sync_manifest",manifestQuery(B.userId))
]);
assert.equal(aManifest.length,1,"Signed-in owner A cannot read its own server manifest");
assert.equal(bManifest.length,1,"Signed-in owner B cannot read its own server manifest");
assert.equal(bCannotReadA.length,0,"B can read A's manifest: CROSS-ACCOUNT DISCLOSURE");
assert.equal(aCannotReadB.length,0,"A can read B's manifest: CROSS-ACCOUNT DISCLOSURE");
for (const owner of [A,B]) {
  const status=await rpc(owner,"herdharbor_sync_cohort_status");
  assert.ok(status && ["legacy","shadow","dual_write","normalized"].includes(status.stage),
    "Current owner is missing its signed-in authority status");
}

// Existing owners (legacy or normalized) MUST NOT be able to claim a new
// Auth-only recovery baseline. Exercise the real authenticated REST/RPC
// privilege boundary; SQL auth.uid emulation is not equivalent.
for (const owner of [A,B]) {
  const overwrite = await request("/rest/v1/rpc/herdharbor_claim_auth_only_local_recovery",{
    method:"POST",accessToken:owner.access_token,
    body:{p_app_state:{profile:{operationName:"Synthetic attempted overwrite"}}}
  });
  assert.ok(!overwrite.ok,
    "Existing cloud owner could overwrite its cloud baseline through Auth-only recovery RPC");
}

// Owner C is a deliberately provisioned pre-existing Auth-only synthetic
// identity. Exercise the positive one-time recovery claim through real GoTrue
// and PostgREST rather than merely simulating auth.uid() in PostgreSQL.
// Re-runs are idempotent: a prior synthetic claim must be readable and exact.
const cQuery = "select=user_id,app_state,updated_at&user_id=eq."+
  encodeURIComponent(C.userId);
const recoveryState={
  profile:{operationName:"HH 2.0.2 synthetic Auth-only recovery fixture"},
  animals:[{id:"synthetic-http-recovery-rabbit",species:"rabbit"}]
};
const [preLegacy,preManifest,preRecords]=await Promise.all([
  table(C,"herdharbor_user_data",cQuery),
  table(C,"herdharbor_sync_manifest",manifestQuery(C.userId)),
  table(C,"herdharbor_sync_records","select=record_id&user_id=eq."+
    encodeURIComponent(C.userId)+"&limit=1")
]);
if (preLegacy.length===0 && preManifest.length===0 && preRecords.length===0) {
  const claimed=await rpc(C,"herdharbor_claim_auth_only_local_recovery",{
    p_app_state:recoveryState
  });
  assert.equal(claimed?.ok,true,"Real JWT first owner recovery claim failed");
} else {
  assert.equal(preLegacy.length,1,
    "Synthetic recovery account already has cloud authority without its expected recovery baseline");
  assert.deepEqual(preLegacy[0].app_state,recoveryState,
    "Existing owner-C staging records differ from the exact recovery fixture; do not overwrite");
}
const [cReadback,aCannotReadRecovery,bCannotReadRecovery]=await Promise.all([
  table(C,"herdharbor_user_data",cQuery),
  table(A,"herdharbor_user_data",cQuery),
  table(B,"herdharbor_user_data",cQuery)
]);
assert.equal(cReadback.length,1,"Recovery owner cannot read the first cloud snapshot");
assert.deepEqual(cReadback[0].app_state,recoveryState,
  "Recovery cloud JSON differs from exact owner-approved synthetic records");
assert.ok(cReadback[0].updated_at,"Recovered cloud baseline has no server version");
assert.equal(aCannotReadRecovery.length,0,
  "Owner A could read C's recovered operation: cross-owner disclosure");
assert.equal(bCannotReadRecovery.length,0,
  "Owner B could read C's recovered operation: cross-owner disclosure");
const duplicateClaim=await request("/rest/v1/rpc/herdharbor_claim_auth_only_local_recovery",{
  method:"POST",accessToken:C.access_token,
  body:{p_app_state:{profile:{operationName:"Attempted second-device overwrite"}}}
});
assert.ok(!duplicateClaim.ok,
  "Second-device recovery claim unexpectedly overwrote the first cloud baseline");
const cCohort=await rpc(C,"herdharbor_sync_cohort_status");
assert.equal(cCohort?.eligible,true,
  "Recovered Auth-only account was not admitted to guarded normalized migration");


// Only the explicitly authorized 2.0.5 stabilization PR runs this additional
// gate. Use the exact existing synthetic recovery animal, never a customer
// herd. Keep a single deterministic accepted receipt for repeatable retries.
if (process.env.HH_STAGE_STABILIZATION === "true") {
  const transferCore = require("../direct-transfer-core-v1.8.2.js");
  const transferPath = "/functions/v1/animal-transfer";
  const call = (subject,action,body={}) => request(transferPath,{
    method:"POST",accessToken:subject?.access_token || "",body:{action,...body}
  });
  const unauth = await call(null,"inbox");
  assert.ok([401,403].includes(unauth.status),"Transfer endpoint accepted an unauthenticated caller");
  for (const user of [A,B,C]) {
    const identity = requireOk(await call(user,"identity"),"signed-in transfer identity");
    assert.ok(identity.identity?.memberCode,"Transfer identity missing");
    const denied = await request("/rest/v1/rpc/herdharbor_direct_transfer_owned_animals",{
      method:"POST",accessToken:user.access_token,body:{owner_user_id:C.userId}
    });
    assert.ok(!denied.ok,"Authenticated user can invoke the service-role transfer ownership RPC");
    const direct = await request("/rest/v1/herdharbor_direct_animal_transfers?select=id&limit=1",{
      accessToken:user.access_token
    });
    assert.ok(!direct.ok,"Authenticated user can directly read transfer table");
  }
  const fixtureId = "hh205-stabilization-synthetic-recovery-transfer-v1";
  let receipt;
  for (let page=0;;page++) {
    const result=requireOk(await call(A,"inbox",{page}),"synthetic buyer inbox");
    receipt=result.transfers.find(t=>t.transferId===fixtureId);
    if(receipt || !result.more)break;
  }
  const sourceId = "synthetic-http-recovery-rabbit";
  const payload={type:"herdharbor-direct-animal-transfer",payloadVersion:1,
    transferId:fixtureId,subjectIds:[sourceId],
    animals:[{id:sourceId,species:"rabbit"}],
    sale:{saleNumber:fixtureId,saleDate:"2026-12-26"},
    categories:{identity:true,pedigree:true,genetics:false,ownershipHistory:true}};
  if (!receipt || !["pending","accepted"].includes(receipt.status)) {
    const created=requireOk(await call(C,"create",{recipient:accounts[0][0],payload}),"synthetic transfer creation");
    receipt=created.transfer;
  }
  assert.ok(receipt?.id,"Synthetic transfer receipt missing");
  assert.equal(receipt.subjectCount,1);
  for (const other of [B,C]) {
    for (const action of ["prepare_accept","complete_accept"]) {
      const denied=await call(other,action,{transferId:receipt.id});
      assert.equal(denied.status,404,"Nonrecipient accessed or accepted a transfer");
    }
  }
  const prepared=requireOk(await call(A,"prepare_accept",{transferId:receipt.id}),"buyer preparation");
  assert.deepEqual(prepared.transfer.payload.subjectIds,[sourceId],"Authoritative subject changed");
  assert.equal(prepared.transfer.payload.animals[0].species,"rabbit");
  assert.equal(prepared.transfer.payload.animals[0].genetics,null);
  const first=requireOk(await call(A,"complete_accept",{transferId:receipt.id}),"buyer acceptance with membership preflight");
  assert.equal(first.transfer.status,"accepted");
  const recovered=requireOk(await call(A,"prepare_accept",{transferId:receipt.id}),"accepted transfer recovery");
  const replay=requireOk(await call(A,"complete_accept",{transferId:receipt.id}),"acceptance replay");
  assert.equal(replay.transfer.id,receipt.id);
  assert.equal(replay.transfer.status,"accepted");
  const imported=transferCore.applyIncomingTransfer({animals:[],transfers:[]},recovered.transfer.payload,{serverTransferId:receipt.id});
  const repeated=transferCore.applyIncomingTransfer(imported.state,recovered.transfer.payload,{serverTransferId:receipt.id});
  assert.equal(imported.state.animals.length,1);
  assert.equal(imported.state.transfers.length,1);
  assert.equal(repeated.alreadyImported,true);
  assert.deepEqual(repeated.state,imported.state);
  console.log("2.0.5 hosted synthetic transfer: authenticated create, recipient-only prepare/accept, recovery, replay and local import PASS");
}

const writable = [[A,aManifest[0]],[B,bManifest[0]]].find(([,m])=>
  m.cutover_stage==="normalized" &&
  m.metadata?.normalized_authority_ready===true &&
  m.metadata?.normalized_writer_ready===true &&
  typeof m.metadata?.normalized_writer_version==="string");
assert.ok(writable,"Requires at least one confirmed synthetic normalized-authority test account");
const [writer,manifest]=writable;
const other=writer.userId===A.userId?B:A;
const ns="integration-test";
const recordId="http-"+crypto.randomUUID();
const payload={kind:"integration-marker",value:{synthetic:true,run:"2.0.2",recordId}};
const checksum=normalizer.checksumValue(payload);
const args={
  p_namespace:ns,p_record_id:recordId,p_payload:payload,
  p_payload_checksum:checksum,p_expected_version:null,p_delete:false,
  p_writer_version:manifest.metadata.normalized_writer_version
};
const created=await rpc(writer,"herdharbor_sync_apply_record",args);
assert.ok(created && created.ok!==false && created.record_version>=1,
  "Real JWT normalized CAS create did not commit");
const q="select=user_id,namespace,record_id,payload_checksum,record_version,deleted_at&namespace=eq."+
  encodeURIComponent(ns)+"&record_id=eq."+encodeURIComponent(recordId);
const [ownRecords,foreignRecords]=await Promise.all([
  table(writer,"herdharbor_sync_records",q),table(other,"herdharbor_sync_records",q)
]);
assert.equal(ownRecords.length,1,"Owner cannot read its own confirmed normalized CAS write");
assert.equal(ownRecords[0].payload_checksum,checksum,"Server checksum differs from client record");
assert.equal(foreignRecords.length,0,"Other JWT can read fresh owner record");
const stale=await request("/rest/v1/rpc/herdharbor_sync_apply_record",{
  method:"POST",accessToken:writer.access_token,
  body:{...args,p_expected_version:Number(created.record_version)-1}
});
assert.ok(!stale.ok || stale.data?.ok===false,
  "Stale record update unexpectedly succeeded without conflict");
const deleted=await rpc(writer,"herdharbor_sync_apply_record",{
  ...args,p_payload:null,p_payload_checksum:null,
  p_expected_version:Number(created.record_version),p_delete:true
});
assert.ok(deleted && deleted.ok!==false,"Owner's versioned tombstone mutation failed");
const [ownTombstone,otherTombstone]=await Promise.all([
  table(writer,"herdharbor_sync_records",q),table(other,"herdharbor_sync_records",q)
]);
assert.equal(ownTombstone.length,1);
assert.ok(ownTombstone[0].deleted_at,"Versioned delete did not create a tombstone");
assert.equal(otherTombstone.length,0,"Other JWT can read tombstoned owner record");
const refreshed=requireOk(await request("/auth/v1/token?grant_type=refresh_token",{
  method:"POST",body:{refresh_token:A.refresh_token}
}),"Auth returning session refresh");
assert.equal(refreshed.user?.id,A.userId,"Refresh changed account ownership");
const logout=await request("/auth/v1/logout",{method:"POST",accessToken:refreshed.access_token});
assert.ok(logout.ok,"GoTrue logout failed");
const relogin=await signIn(...accounts[0]);
assert.equal(relogin.userId,A.userId,"Returning login resolved different account");
console.log(JSON.stringify({
  status:"PASS",environment:"synthetic staging",project:expectedProject,
  authentication:"GoTrue password JWT, user lookup, refresh, logout and re-login",
  ownerIsolation:"two signed-in users; cross-owner manifest/record access denied",
  normalizedCAS:"create, own read, stale rejection, tombstone, cross-owner denial",
  authOnlyRecovery:"third JWT owner, consented claim fixture, exact readback, cohort, replay denial, cross-owner denial",
  customerDataUsed:false
}));

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const read = (name) => fs.readFileSync(name, "utf8");
const policy = read("subscription-referral-policy-v1.8.1.js");
const adminCredits = read("subscription-admin-credits-v1.8.1.js");
const registrationFn = read("supabase/functions/registration-referral/index.ts");
const billing = read("supabase/functions/subscription-billing/index.ts");
const webhook = read("supabase/functions/subscription-webhook/index.ts");
const schema = read("supabase/v1.8.1-referrals-credits.sql");
const readPolicy = read("supabase/v1.8.1-referral-code-read-policy.sql");
const config = read("supabase/config.toml");
const build = read("herdharbor-build.js");
const sw = read("service-worker.js");

test("authenticated plan selection exposes Free, Junior and Member only", () => {
  assert.match(policy, /<strong>Junior<\/strong>/);
  assert.match(policy, /<strong>Member<\/strong><small>1 month free[\s\S]*no card required[\s\S]*\$14\.99\/month/);
  assert.doesNotMatch(policy, /<strong>Business<\/strong><small>Coming Soon<\/small>/);
  assert.match(policy, /managed by a parent or responsible adult/);
  assert.doesNotMatch(policy, /<strong>Founder<\/strong>/);
  assert.match(policy, /data-hh-plan="founder"/);
  assert.match(policy, /founderPlan\.hidden = !founderEligible/);
  assert.match(policy, /button\.disabled\s*=\s*true/);
  assert.match(policy, /localStorage\.setItem\(INTERVAL_KEY, "month"\)/);
});

test("referral ID is optional: blank never performs validation or stalls signup", () => {
  assert.match(policy, /Optional — leave this blank if nobody referred you/);
  assert.match(policy, /if \(!normalized\) return \{ valid: true, blank: true \}/);
  assert.match(policy, /Have a referral ID\?/);
  assert.match(policy, /referralCode: choice.referralCode \|\| null/);
  assert.match(policy, /Invalid referral ID\. Check it or clear the field to continue\./);
  assert.doesNotMatch(policy, /window\.alert\(/);
  assert.match(policy, /Referral ID verified\./);
});

test("signup referral layer does not create or replace the proven browser Supabase auth client", () => {
  assert.doesNotMatch(policy, /createClient\s*\(/);
  assert.match(policy, /HerdHarborCloud\.invokeFunctionWithDiagnostics\("registration-referral"/);
  assert.match(policy, /functions\/v1\/registration-referral/);
  assert.doesNotMatch(policy, /signOut\s*\(/);
  assert.doesNotMatch(policy, /setSession\s*\(/);
});

test("email-confirmation signout cannot erase the pending signup choice", () => {
  const signedOut = policy.match(/herdharbor:auth-session[\s\S]{0,700}?registration-profile/)?.[0] || "";
  assert.match(signedOut, /signedIn === false/);
  assert.doesNotMatch(signedOut, /clearChoice\s*\(\)/);
  assert.match(policy, /herdharbor:registration-profile[\s\S]*event\.detail\?\.complete === true[\s\S]{0,160}?clearChoice\(\)/);
  assert.match(policy, /CHOICE_MAX_AGE_MS\s*=\s*24 \* 60 \* 60 \* 1000/);
});

test("referral choice attachment is event-driven instead of polling for 30 seconds", () => {
  assert.doesNotMatch(policy, /setInterval\s*\(/);
  assert.match(policy, /herdharbor:registration-profile/);
  assert.match(policy, /complete === true[\s\S]*clearChoice\(\)[\s\S]*setTimeout\(installGate, 0\)/);
  assert.doesNotMatch(policy, /function installSignup\(/);
  assert.match(policy, /installGate, completeChoice/);
  assert.match(build, /subscription-referral-policy-v1\.8\.1\.js\?v=3/);
  assert.match(sw, /subscription-referral-policy-v1\.8\.1\.js\?v=3/);
});

test("public referral validation is privacy-minimal while secure completion authenticates the member", () => {
  assert.match(registrationFn, /action === "validate"/);
  assert.match(registrationFn, /return json\(\{ valid: Boolean\(data\?\.code\) \}\)/);
  assert.doesNotMatch(registrationFn, /valid:[^\n]*(email|name|user_id)/i);
  assert.match(registrationFn, /admin\.auth\.getUser\(token\)/);
  assert.match(registrationFn, /action === "complete"/);
  assert.match(registrationFn, /complete_registration_choice/);
  assert.match(config, /\[functions\.registration-referral\][\s\S]*verify_jwt\s*=\s*false/);
});

test("referrals are immutable per referred account and use a separate public HH code", () => {
  assert.match(schema, /create table if not exists public\.referral_codes/);
  assert.match(schema, /code text not null unique check \(code ~ '\^HH-\[A-Z0-9\]\{8\}\$'\)/);
  assert.match(schema, /subscription_referrals_referred_user_uq/);
  assert.match(schema, /on public\.subscription_referrals\(referred_user_id\)/);
  assert.match(schema, /You cannot refer your own HerdHarbor account/);
  assert.match(readPolicy, /users read own referral code/);
  assert.match(readPolicy, /user_id = auth\.uid\(\)/);
});

test("first monthly renewal qualifies a referral; initial subscription does not", () => {
  assert.match(webhook, /billingReason === "subscription_create"/);
  assert.match(webhook, /status:\s*"subscribed"/);
  assert.match(webhook, /billingReason !== "subscription_cycle"/);
  assert.match(webhook, /status:\s*"qualified"/);
  assert.match(webhook, /first_renewal_paid_at/);
  assert.match(webhook, /qualifying_invoice_id/);
  assert.match(webhook, /\.in\("status", \["pending", "subscribed"\]\)/);
  assert.match(webhook, /customer\.subscription\.deleted[\s\S]*expireUnqualifiedReferral/);
});

test("every five qualified referrals produces exactly one stackable Member month credit", () => {
  assert.match(schema, /generate_series\(5, greatest\(coalesce\(active_referrals,0\),0\), 5\)/);
  assert.match(webhook, /for \(let milestone = 5; milestone <= qualified; milestone \+= 5\)/);
  assert.match(webhook, /source:\s*"referral_reward"/);
  assert.match(webhook, /quantity:\s*1/);
  assert.match(webhook, /sourceReference = `qualified:\$\{milestone\}`/);
  assert.match(policy, /Every 5 qualified referrals = 1 Member subscription month credit/);
  assert.match(policy, /qualified % 5/);
});

test("free-month renewal becomes $0 only after a credit has been reserved", () => {
  assert.match(webhook, /event\.type === "invoice\.upcoming"/);
  assert.match(webhook, /reserveMemberCredit/);
  assert.match(webhook, /status:\s*"reserved"/);
  assert.match(webhook, /eventType:\s*"upcoming_free_renewal"/);
  assert.match(webhook, /amountCents:\s*0/);
  assert.match(webhook, /creditsRemainingAfterRenewal:\s*balance\.available/);
  assert.match(schema, /reserved_at timestamptz/);
  assert.match(schema, /reservation_reference text/);
});

test("reserved credit applies to one draft renewal invoice without moving billing cycle", () => {
  assert.match(webhook, /event\.type === "invoice\.created"/);
  assert.match(webhook, /stripe\.invoices\.retrieve\(invoice\.id\)/);
  assert.match(webhook, /duration:\s*"once"/);
  assert.match(webhook, /percent_off:\s*100/);
  assert.match(webhook, /stripe\.invoices\.update\(invoice\.id/);
  assert.match(webhook, /herdharbor_credit_id/);
  assert.doesNotMatch(webhook, /billing_cycle_anchor/);
  assert.match(webhook, /markCreditApplied/);
  assert.match(webhook, /status:\s*"applied"/);
});

test("subscription notification outbox is provider-neutral for the separate email integration", () => {
  assert.match(schema, /create table if not exists public\.subscription_notification_outbox/);
  assert.match(schema, /event_type text not null/);
  assert.match(schema, /dedupe_key text not null unique/);
  assert.match(schema, /not_before timestamptz/);
  assert.match(schema, /provider_message_id text/);
  assert.match(webhook, /upcoming_paid_renewal/);
  assert.match(webhook, /upcoming_free_renewal/);
  assert.match(webhook, /referral_reward_earned/);
  assert.match(webhook, /free_month_applied/);
  assert.match(webhook, /payment_failed/);
  assert.doesNotMatch(webhook, /api\.resend\.com|RESEND_API_KEY/);
  assert.doesNotMatch(billing, /api\.resend\.com|RESEND_API_KEY/);
});

test("admin can add auditable stackable Member credits without assigning Founder", () => {
  assert.match(adminCredits, /Add Member month credit/);
  assert.match(adminCredits, /admin_credit_snapshot/);
  assert.match(adminCredits, /admin_credit/);
  assert.match(adminCredits, /window\.confirm/);
  assert.match(billing, /Owner or Admin access is required for subscription credits/);
  assert.match(billing, /months < 1 \|\| months > 60/);
  assert.match(billing, /source:\s*"admin"/);
  assert.match(billing, /action:\s*"subscription_credit_added"/);
  assert.match(billing, /eventType:\s*"admin_credit_added"/);
  assert.doesNotMatch(adminCredits, /MutationObserver/);
});

test("checkout keeps Founder private at $7.99, Member public at $14.99, Junior free and Business coming soon", () => {
  assert.match(billing, /planId === "business"/);
  assert.match(billing, /planId === "junior"/);
  assert.match(billing, /\["founder", "member"\]\.includes\(planId\)/);
  assert.match(billing, /planId === "founder" && !founderEligible/);
  assert.match(billing, /price_1ULUrdGlRukEX5RKGGNnLYR5/);
  assert.match(billing, /price_1UCOjrGlRukEX5RK9my06yUP/);
  assert.match(billing, /cents:\s*799/);
  assert.match(billing, /cents:\s*1499/);
});

test("new policy assets load in the build and remain network-first in the PWA", () => {
  for (const asset of ["subscription-referral-policy-v1.8.1.js", "subscription-admin-credits-v1.8.1.js"]) {
    assert.match(build, new RegExp(asset.replaceAll(".", "\\.")));
    assert.match(sw, new RegExp(asset.replaceAll(".", "\\.")));
  }
  assert.match(sw, /herdharbor-shell-v2\.0\.5-release-1/);
  assert.match(sw, /NETWORK_FIRST_PATHS/);
});

test("pending referral choices and remote referral data belong to the initiating account",()=>{
  assert.match(policy,/value\.email !== emailKey\(email\)/);
  assert.match(policy,/saveChoice\(choice, email\)/);
  assert.match(policy,/generation !== snapshotGeneration \|\| owner !== sessionUser\(\)\?\.id/);
  assert.match(policy,/snapshotOwner === sessionUser\(\)\?\.id/);
});

test("legacy pending referral choice is restored only at the matching authenticated gate",async()=>{
  const vm=require("node:vm"),key="herdharbor_registration_choice_v181";
  const cache=new Map([[key,JSON.stringify({createdAt:Date.now(),email:"member@example.invalid",choice:{requestedPlan:"member",referralCode:"HH-1234ABCD"}})]]);
  let user={id:"owner",email:"member@example.invalid",user_metadata:{hh_signup_plan:"free"}},form=null,selected="free",input,toggle,status,events,inserted=false,validations=0,calls=[],reply=null,defer=null,statusReply={complete:false},statusDeferred=null,handlers={};
  const document={
    readyState:"loading",addEventListener(){},dispatchEvent(){},getElementById(id){return id==="hh-registration-gate-form"?form:id==="hh-referral-policy-style"?{}:null},
    createElement(){return {firstElementChild:{}};}
  };
  const window={HerdHarborCloud:{getSession:()=>({user}),invokeFunctionWithDiagnostics:async(name,body)=>{
    calls.push(body);
    if(body.action==="status"){if(statusDeferred) return statusDeferred;return statusReply;}
    if(defer)await defer;
    if(reply instanceof Error)throw reply;
    return reply||{complete:true,requestedPlan:body.requestedPlan,referredBy:body.referralCode};
  }}};
  vm.runInNewContext(policy,{document,window,localStorage:{getItem:k=>cache.get(k)||null,setItem:(k,v)=>cache.set(k,v),removeItem:k=>cache.delete(k)},CustomEvent:class{},setTimeout(){},fetch:async()=>{validations++;return {ok:true,json:async()=>({valid:true})}}});
  const api=window.HerdHarborReferralPolicy;
  function newGate(){
    inserted=false;selected="free";input={value:"",dataset:{},addEventListener(){}};toggle={open:false};status={textContent:"",dataset:{}};events=[];handlers={};
    form={isConnected:true,dataset:{},querySelector(s){
      if(s==='[data-hh-registration-choice="gate"]')return inserted?{}:null;
      if(s==="[data-hh-referral-input]")return input;
      if(s==="[data-hh-referral-toggle]")return toggle;
      if(s==="[data-hh-referral-status]")return status;
      if(s==="[data-hh-signup-plan]:checked")return {value:selected};
      const match=s.match(/^\[data-hh-signup-plan\]\[value="([^"]+)"\]$/);
      return match?{set checked(v){if(v)selected=match[1]}}:null;
    },insertBefore(){inserted=true;},addEventListener(name,fn){events.push(name);handlers[name]=fn;}};
    api.installGate();return form;
  }
  const original=newGate();await Promise.resolve();
  assert.equal(selected,"member");assert.equal(input.value,"HH-1234ABCD");assert.equal(toggle.open,true);
  api.installGate();assert.deepEqual(events,["input","change"]);
  selected="junior";input.value="";
  await api.completeChoice(original,user.id);assert.equal(calls.at(-1).requestedPlan,"junior");assert.equal(calls.at(-1).referralCode,null);assert.equal(validations,0);
  assert.equal(JSON.parse(cache.get(key)).choice.requestedPlan,"junior");
  user={id:"other",email:"other@example.invalid"};original.isConnected=false;const other=newGate();await Promise.resolve();
  assert.equal(selected,"free");assert.equal(input.value,"");assert.equal(toggle.open,false);
  input.value="HH-1234ABCD";reply=new Error("Invalid referral ID");await assert.rejects(api.completeChoice(other,user.id),/Invalid referral ID/);
  assert.equal(status.textContent,"Invalid referral ID");assert.equal(toggle.open,true);
  reply={complete:true,requestedPlan:"junior",referredBy:null};input.value="";await assert.rejects(api.completeChoice(other,user.id),/saved plan is junior/);
  reply=null;let release;defer=new Promise(r=>release=r);const pending=api.completeChoice(other,user.id);user={id:"third",email:"third@example.invalid"};other.isConnected=false;release();await assert.rejects(pending,/account changed|Saved plan and referral/);
  defer=null;
  const flush=()=>new Promise(r=>setImmediate(r));
  const edit=(field,type="input")=>handlers[type]({target:{matches:s=>s===field}});
  // A different device resumes a saved plan. Profile input must not cancel it.
  user={id:"saved",email:"saved@example.invalid"};
  cache.set(key,JSON.stringify({createdAt:Date.now(),email:user.email,choice:{requestedPlan:"free",referralCode:"HH-1234ABCD"}}));
  let finish;statusDeferred=new Promise(r=>finish=r);const saved=newGate();await flush();
  edit("[data-hh-reg-first]");edit("[data-hh-reg-usage]","change");
  const before=calls.filter(c=>c.action==="complete").length;
  const earlySubmit=api.completeChoice(saved,user.id);await flush();
  assert.equal(calls.filter(c=>c.action==="complete").length,before,"no default write before status");
  finish({complete:true,requestedPlan:"member",referredBy:null});
  await earlySubmit;
  assert.equal(selected,"member");assert.equal(input.value,"");
  assert.equal(calls.at(-1).requestedPlan,"member");assert.equal(calls.at(-1).referralCode,null);
  saved.isConnected=false;
  // Intentional edits are independent: changing a plan must not keep stale referral.
  statusDeferred=new Promise(r=>finish=r);const changed=newGate();await flush();
  selected="junior";edit("[data-hh-signup-plan]","change");
  finish({complete:true,requestedPlan:"member",referredBy:"HH-ABCDEFGH"});await flush();
  assert.equal(selected,"junior");assert.equal(input.value,"HH-ABCDEFGH");
  changed.isConnected=false;
  // Conversely, editing the referral does not discard the saved plan.
  statusDeferred=new Promise(r=>finish=r);const referred=newGate();await flush();
  input.value="HH-87654321";edit("[data-hh-referral-input]");
  finish({complete:true,requestedPlan:"member",referredBy:null});await flush();
  assert.equal(selected,"member");assert.equal(input.value,"HH-87654321");
  referred.isConnected=false;
  // A pending response for a detached gate must never overwrite the next owner.
  statusDeferred=new Promise(r=>finish=r);const prior=newGate();await flush();
  const finishPrior=finish;prior.isConnected=false;user={id:"next",email:"next@example.invalid"};
  statusDeferred=null;statusReply={complete:false};newGate();await flush();
  finishPrior({complete:true,requestedPlan:"junior",referredBy:"HH-ABCDEFGH"});await flush();
  assert.equal(selected,"free");assert.equal(input.value,"");
  // A failed status read can retry, but must never silently save Free.
  statusDeferred=Promise.reject(new Error("offline"));statusDeferred.catch(()=>{});const offline=newGate();await flush();
  const count=calls.filter(c=>c.action==="complete").length;
  await assert.rejects(api.completeChoice(offline,user.id),/could not be checked/);
  assert.equal(calls.filter(c=>c.action==="complete").length,count);
  statusDeferred=null;statusReply={complete:true,requestedPlan:"member",referredBy:null};
  await api.completeChoice(offline,user.id);assert.equal(calls.at(-1).requestedPlan,"member");
});

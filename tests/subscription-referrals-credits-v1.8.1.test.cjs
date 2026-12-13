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

test("public signup exposes Junior, Member and Business Coming Soon but never Founder", () => {
  assert.match(policy, /<strong>Junior<\/strong>/);
  assert.match(policy, /<strong>Member<\/strong><small>\$14\.99\/month/);
  assert.match(policy, /<strong>Business<\/strong><small>Coming Soon<\/small>/);
  assert.doesNotMatch(policy, /<strong>Founder<\/strong>/);
  assert.match(policy, /data-hh-plan="founder"/);
  assert.match(policy, /founderPlan\.hidden = !founderEligible/);
  assert.match(policy, /button\.disabled\s*=\s*true/);
  assert.match(policy, /localStorage\.setItem\(INTERVAL_KEY, "month"\)/);
});

test("referral ID is optional: blank never performs validation or stalls signup", () => {
  assert.match(policy, /Optional — leave this blank if nobody referred you/);
  assert.match(policy, /if \(!choice\.referralCode\) return; \/\/ Blank referral must never delay signup\./);
  assert.match(policy, /Invalid referral ID\. Check the code or remove it to continue signup/);
  assert.match(policy, /window\.alert\("Invalid referral ID/);
  assert.match(policy, /Referral ID verified\./);
});

test("signup referral layer does not create or replace the proven browser Supabase auth client", () => {
  assert.doesNotMatch(policy, /createClient\s*\(/);
  assert.match(policy, /HerdHarborCloud\.invokeFunction\("registration-referral"/);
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
  assert.match(policy, /#hh-signup-tab[\s\S]*setTimeout\(installSignup, 0\)/);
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

test("signup choice restores only when the entered email matches the stored choice",()=>{
  assert.match(policy,/const saved = readChoice\(email\)/);
  assert.match(policy,/if \(saved \|\| restoredEmail\) fillChoice\(form, true\)/);
  assert.match(policy,/emailInput\?\.addEventListener\("input", restore\)/);
  assert.match(policy,/herdharbor:registration-choice/);
});


test("sign-in tab silent email prefill restores the matching pending plan without rebinding or overwriting edits", async () => {
  const vm = require("node:vm");
  const key = "herdharbor_registration_choice_v181";
  const cache = new Map([[key, JSON.stringify({createdAt: Date.now(), email: "member@example.invalid", choice: {requestedPlan:"member",referralCode:"HH-1234ABCD"}})]]);
  const timers = [];
  const docEvents = new Map();
  const formEvents = new Map();
  let inserted = false;
  let selected = "free";
  const email = {value:"",addEventListener(){}};
  const referralInput = {value:"",dataset:{},addEventListener(){}};
  const status = {textContent:"",dataset:{}};
  let validations = 0;
  let submitted = null;
  const form = {
    dataset:{},
    querySelector(selector) {
      if (selector === '[data-hh-registration-choice="signup"]') return inserted ? {} : null;
      if (selector === "#hh-signup-email") return email;
      if (selector === "[data-hh-referral-input]") return referralInput;
      if (selector === "[data-hh-referral-status]") return status;
      if (selector === "[data-hh-signup-plan]:checked") return {value:selected};
      const match = selector.match(/^\[data-hh-signup-plan\]\[value="([^"]+)"\]$/);
      return match ? {set checked(v){if(v)selected=match[1]}} : null;
    },
    prepend(){inserted=true},
    addEventListener(name, fn){const list=formEvents.get(name)||[];list.push(fn);formEvents.set(name,list)},
    requestSubmit(){return submit()}
  };
  async function submit() {
    let blocked=false;
    for(const fn of formEvents.get("submit")||[]) await fn({currentTarget:form,preventDefault(){blocked=true},stopImmediatePropagation(){blocked=true}});
    if(!blocked) submitted={plan:selected,referral:referralInput.value};
  }
  const document = {
    readyState:"complete",
    getElementById(id){return id==="hh-signup-form"?form:id==="hh-referral-policy-style"?{}:null},
    createElement(){return {firstElementChild:{}}},
    addEventListener(name,fn){docEvents.set(name,fn)}
  };
  vm.runInNewContext(policy,{
    document,window:{},localStorage:{getItem:k=>cache.get(k)||null,setItem:(k,v)=>cache.set(k,v),removeItem:k=>cache.delete(k)},
    setTimeout:fn=>timers.push(fn),
    fetch:async()=>{validations++;return {ok:true,json:async()=>({valid:true})}}
  });
  assert.equal(selected,"free");
  email.value=" MEMBER@example.invalid "; // Programmatic assignment, no input/change.
  docEvents.get("click")({target:{closest:selector=>selector==="#hh-signup-tab"}});
  while(timers.length) timers.shift()();
  assert.equal(selected,"member");
  assert.equal(referralInput.value,"HH-1234ABCD");
  assert.equal(formEvents.get("submit").length,1);
  selected="junior"; // Explicit same-email edit must survive revisiting the tab.
  referralInput.value="";
  docEvents.get("click")({target:{closest:selector=>selector==="#hh-signup-tab"}});
  while(timers.length) timers.shift()();
  assert.equal(selected,"junior");
  assert.equal(referralInput.value,"");
  await submit();
  assert.equal(submitted.plan,"junior");
  assert.equal(JSON.parse(cache.get(key)).choice.requestedPlan,"junior");
  assert.equal(validations,0);
  email.value="other@example.invalid";
  for(const fn of formEvents.get("focusin"))fn();
  assert.equal(selected,"free");
  assert.equal(referralInput.value,"");
  // Submission itself also handles a prefill that occurs before the tab callback.
  cache.set(key,JSON.stringify({createdAt:Date.now(),email:"member@example.invalid",choice:{requestedPlan:"member",referralCode:"HH-1234ABCD"}}));
  email.value="member@example.invalid";
  await submit();
  assert.equal(submitted.plan,"member");
  assert.equal(submitted.referral,"HH-1234ABCD");
  assert.equal(validations,1);
  assert.equal(JSON.parse(cache.get(key)).email,"member@example.invalid");
});

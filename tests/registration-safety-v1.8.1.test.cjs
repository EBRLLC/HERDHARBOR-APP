"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const ui = fs.readFileSync("registration-safety-v1.8.1.js", "utf8");
const edge = fs.readFileSync("supabase/functions/registration-profile/index.ts", "utf8");
const sql = fs.readFileSync("supabase/v1.8.1-registration-safety.sql", "utf8");
const build = fs.readFileSync("herdharbor-build.js", "utf8");
const sw = fs.readFileSync("service-worker.js", "utf8");
const config = fs.readFileSync("supabase/config.toml", "utf8");

test("authenticated registration collects the minimum identity and contact fields for fraud review", () => {
  for (const marker of [
    "Legal first name",
    "Legal last name",
    "Date of birth",
    "Phone number",
    "Country",
    "State / province / region",
    "ZIP / postal code",
    "Farm, rabbitry, club, or business name",
    "Who will primarily use this account?"
  ]) assert.match(ui, new RegExp(marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(ui, /data-hh-reg-website/);
  assert.doesNotMatch(ui, /social security|\bssn\b|driver'?s license|passport number|government id/i);
});

test("signup country selector defaults to United States while storing ISO codes", () => {
  assert.match(ui, /const COUNTRY_OPTIONS = Object\.freeze/);
  assert.match(ui, /\["US", "United States"\]/);
  assert.match(ui, /\["CA", "Canada"\]/);
  assert.match(ui, /\["GB", "United Kingdom"\]/);
  assert.match(ui, /countryOptionsMarkup\("US"\)/);
  assert.match(ui, /data-hh-reg-country autocomplete="country" required/);
  assert.match(ui, /countryCode:\s*countryCodeFrom\(form\)/);
  assert.match(ui, /return String\(form\.querySelector\("\[data-hh-reg-country\]"\)\?\.value \|\| "US"\)\.trim\(\)\.toUpperCase\(\)/);
  assert.match(edge, /clean\(profile\.countryCode, 2\)\.toUpperCase\(\)/);
});

test("signup never asks users to type a two-letter country code", () => {
  assert.doesNotMatch(ui, /2-letter country code/i);
  assert.doesNotMatch(ui, /data-hh-reg-country-other/);
  assert.doesNotMatch(ui, /value="OTHER"/);
  assert.match(ui, /Choose a valid country\./);
});

test("country selector restores saved ISO values and remains responsive", () => {
  assert.match(ui, /savedCountryCode = String\(profile\.countryCode \|\| "US"\)/);
  assert.match(ui, /country\.value = savedCountryCode/);
  assert.match(ui, /savedOption\.textContent = "Saved country"/);
  assert.match(ui, /#hh-registration-fields select[\s\S]*max-width:\s*100%/);
  assert.match(ui, /@media \(max-width: 620px\)[\s\S]*grid-template-columns: 1fr/);
});

test("under-18 users are blocked and directed to a parent or legal guardian", () => {
  assert.match(ui, /const MINIMUM_AGE = 18/);
  assert.match(ui, /age < MINIMUM_AGE/);
  assert.match(ui, /parent or legal guardian/i);
  assert.match(ui, /guardian_for_minor/);
  assert.match(ui, /guardianAttestation/);
  assert.match(edge, /age < policy\.minimum_account_holder_age/);
  assert.match(edge, /parent or legal guardian/i);
});

test("registration uses the existing authenticated cloud transport", () => {
  assert.match(ui, /HerdHarborCloud\.invokeFunctionWithDiagnostics\("registration-profile"/);
  assert.doesNotMatch(ui, /createClient\s*\(/);
  assert.match(edge, /admin\.auth\.getUser\(token\)/);
  assert.match(config, /\[functions\.registration-profile\][\s\S]*verify_jwt = true/);
});

test("registration PII is server-only and full date of birth is not retained", () => {
  assert.match(sql, /create table if not exists public\.registration_profiles/);
  assert.match(sql, /alter table public\.registration_profiles enable row level security/);
  assert.match(sql, /revoke all on table public\.registration_profiles from anon, authenticated/);
  assert.match(sql, /age_at_registration/);
  assert.doesNotMatch(sql, /date_of_birth\s+(date|text|timestamp)/i);
  assert.match(edge, /age_at_registration:\s*age/);
  assert.doesNotMatch(edge, /date_of_birth:/);
});

test("new-account enforcement is rollout-controlled so legacy members are grandfathered", () => {
  assert.match(sql, /registration_policy/);
  assert.match(sql, /enabled boolean not null default false/);
  assert.match(edge, /Date\.parse\(userCreatedAt\) >= Date\.parse\(policy\.enforcement_started_at\)/);
  assert.match(edge, /legacy:\s*true/);
});

test("registration safety asset is loaded and refreshed by the current PWA shell", () => {
  assert.match(build, /registration-safety-v1\.8\.1\.js\?v=1/);
  assert.match(sw, /\.\/registration-safety-v1\.8\.1\.js\?v=1/);
  assert.match(sw, /"\/registration-safety-v1\.8\.1\.js"/);
});

test("registration gate owns both palettes and bounds mobile controls", () => {
  assert.match(ui, /--hh-reg-surface: #FFFFFF/);
  assert.match(ui, /html\[data-theme="dark"\] #hh-registration-gate \{[\s\S]*--hh-reg-surface: #102A41/);
  assert.match(ui, /#hh-registration-gate label \{[\s\S]*color: var\(--hh-reg-heading\)/);
  assert.match(ui, /#hh-registration-gate input:not\(\[type="checkbox"\]\),[\s\S]*background: var\(--hh-reg-input\)/);
  assert.match(ui, /100dvh/);
  assert.match(ui, /#hh-registration-gate \.hh-registration-check\[hidden\],[\s\S]*display: none !important/);
  assert.match(ui, /#hh-registration-gate \.hh-registration-honeypot \{ display: none !important/);
  assert.match(ui, /aria-labelledby", "hh-registration-gate-title"/);
  assert.match(ui, /focus\?\.\(\{ preventScroll: true \}\)/);
});

test("pending registration identity and asynchronous profile responses cannot cross accounts", () => {
  const vm = require("node:vm"), data = new Map();
  const localStorage = {getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
  const document={readyState:"loading",addEventListener(){}},window={document};
  vm.runInNewContext(ui,{document,window,localStorage,Date,Set,Object,String,Number,JSON,Boolean,console});
  const safety=window.HerdHarborRegistrationSafety.__test;
  safety.writePending({firstName:"First",phone:"123",website:"ignore"},"First@Example.invalid");
  assert.equal(safety.readPending("first@example.invalid").firstName,"First");
  assert.equal(safety.readPending("second@example.invalid"),null);
  safety.clearPending("second@example.invalid");
  assert.equal(safety.readPending("first@example.invalid").phone,"123");
  safety.clearPending("FIRST@example.invalid");
  assert.equal(safety.readPending("first@example.invalid"),null);
  assert.match(ui,/registrationGeneration === generation && registrationUser\(\)\?\.id === userId/);
  assert.match(ui,/herdharbor:auth-boundary", resetRegistrationBoundary/);
});


test("credential-only signup collects no duplicate profile fields before confirmation",()=>{
  const signup=ui.slice(ui.indexOf("function installSignupFields()"),ui.indexOf("function ensureGate()"));
  assert.doesNotMatch(signup,/registrationMarkup\(|writePending\(|validateProfile\(/);
  assert.match(signup,/Adult account holders only \(18\+\)/);
  assert.match(ui,/registrationMarkup\(\{ gate: true \}\)/);
  assert.match(ui,/data-hh-registration-signout/);
  assert.match(ui,/HerdHarborCloud\.signOutSafely\(\)/);
  assert.match(ui,/herdharbor\.com\/terms\//);
  assert.match(ui,/herdharbor\.com\/privacy\//);
});

test("registration validation matches server phone, name, postal, adult and guardian rules",()=>{
  const vm=require("node:vm"),document={readyState:"loading",addEventListener(){}},window={document};
  vm.runInNewContext(ui,{document,window,localStorage:{},Date,Set,Object,String,Number,JSON,Boolean,console});
  const validate=window.HerdHarborRegistrationSafety.__test.validateProfile;
  const fields={first:{value:"Anne-Marie"},last:{value:"O’Neill"},dob:{value:"1980-01-01"},phone:{value:"(502) 555-0123"},country:{value:"US"},region:{value:"KY"},postal:{value:"40475"},usage:{value:"adult_self"},adult:{checked:true},accuracy:{checked:true},guardian:{checked:false},warning:{dataset:{}},website:{value:""}};
  const form={querySelector(s){return fields[s.match(/data-hh-reg-([\w-]+)/)?.[1]]||null;}};
  assert.equal(validate(form).ok,true);
  for(const [key,value,re] of [["phone","123",/phone/],["phone","1234567890123456",/phone/],["first","Anne123",/name/],["postal","!@#",/postal/],["dob",new Date().toISOString().slice(0,10),/at least 18/],["dob","1850-01-01",/valid date/],["usage","guardian_for_minor",/guardian/]]){
    const before=fields[key].value;fields[key].value=value;assert.match(validate(form).error,re);fields[key].value=before;
  }
  fields.usage.value="guardian_for_minor";fields.guardian.checked=true;assert.equal(validate(form).ok,true);
});

test("one authenticated submission validates profile before plan and gates first workspace",()=>{
  const handler=ui.slice(ui.indexOf("async function submitGateProfile"),ui.indexOf("function showGate"));
  assert.ok(handler.indexOf("validateProfile(form)")<handler.indexOf("completeChoice(form, user.id)"));
  assert.ok(handler.indexOf("completeChoice(form, user.id)")<handler.indexOf('invokeFunctionWithDiagnostics("registration-profile"'));
  assert.match(handler,/if \(!current\(\)\) return/);
  assert.match(handler,/verifiedRegistrationOwner = user.id/);
  assert.match(ui,/getOnboardingPrefill:.*registrationPrefill.userId === registrationUser/);
  assert.match(edge,/onboardingPrefill: data\?\.age_verified_at/);
  const app=fs.readFileSync("herdharbor-app-runtime.js","utf8");
  assert.match(app,/canStartWorkspace\?\.\(\) === false/);
  assert.match(app,/fields.ownerName.value = prefill.ownerName/);
  assert.match(app,/fields.operationName.value = prefill.operationName/);
  assert.match(app,/state.animals.length \? .<section class="dashboard-release-panel"/);
  assert.doesNotMatch(app,/work together together/);
  const animal=fs.readFileSync("animal-profile-runtime-v1.8.3.js","utf8");
  assert.match(animal,/Choose the species you raise/);
  assert.match(animal,/firstAnimal \? /);
});


test("unknown status does not block established offline workspace setup; known incomplete status survives outages and is account scoped",async()=>{
  const vm=require("node:vm");
  let user={id:"existing",email:"existing@example.invalid"},answer=Error("offline"),gate=null;
  const events={};
  const document={readyState:"loading",addEventListener:(name,fn)=>events[name]=fn,getElementById:id=>id==="hh-registration-gate"?gate:null,documentElement:{dataset:{}},body:{appendChild(node){gate=node;}},dispatchEvent(){},createElement(){
    const form={querySelector:()=>null,addEventListener(){}};
    return {dataset:{},setAttribute(){},querySelector:s=>s==="#hh-registration-gate-form"?form:null,remove(){gate=null;}};
  }};
  const window={document,HerdHarborCloud:{getSession:()=>user?{user}:null,invokeFunction:async()=>{if(answer instanceof Error)throw answer;return answer;}},setInterval(){return 1;},clearInterval(){},addEventListener(){}};
  // Use the real status logic and account boundary with only DOM rendering stubbed.
  const source=ui.replace(/  function showGate\(\) \{[\s\S]*?\n  \}\n\n  function hideGate\(\)/,"  function showGate() {}\n\n  function hideGate()");
  const localStorage={getItem:()=>null,removeItem(){},setItem(){}};
  vm.runInNewContext(source,{document,window,localStorage,Date,Set,Object,String,Number,JSON,Boolean,console:{warn(){}},CustomEvent:class{},setTimeout(){}});
  const api=window.HerdHarborRegistrationSafety;
  assert.equal(api.canStartWorkspace(),true);
  await api.check();assert.equal(api.canStartWorkspace(),true);assert.equal(api.registrationVerified(),false);
  answer={required:true,complete:false};await api.check();assert.equal(api.canStartWorkspace(),false);
  answer=Error("offline");await api.check();assert.equal(api.canStartWorkspace(),false);
  answer={required:true,complete:true};await api.check();assert.equal(api.canStartWorkspace(),true);assert.equal(api.registrationVerified(),true);
  answer=Error("offline");await api.check();assert.equal(api.registrationVerified(),true);
  user={id:"other",email:"other@example.invalid"};assert.equal(api.registrationVerified(),false);assert.equal(api.canStartWorkspace(),true);
  answer={required:true,complete:false};await api.check();assert.equal(api.canStartWorkspace(),false);
  answer={required:false,complete:true};await api.check();assert.equal(api.canStartWorkspace(),true);
});

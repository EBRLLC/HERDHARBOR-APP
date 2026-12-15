const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync("subscription-engine-v1.8.0.js", "utf8");
function loadEngine(){const document={readyState:"loading",documentElement:{dataset:{},classList:{add(){},remove(){}}},addEventListener(){},dispatchEvent(){},getElementById(){return null},querySelector(){return null},querySelectorAll(){return[]},visibilityState:"hidden"};const localStorage={length:0,getItem(){return null},setItem(){},key(){return null}};const window={document,localStorage,setTimeout,clearTimeout,setInterval(){return 1},clearInterval(){},addEventListener(){},getComputedStyle(){return{display:"none",visibility:"hidden"}},HerdHarborRelease:{plans:{junior:{label:"Junior",priceMonthly:0,maxActiveAnimals:5},founder:{label:"Founder",priceMonthly:7.99},member:{label:"Member",priceMonthly:14.99},business:{label:"Business",priceMonthly:49.99}}}};window.window=window;const context=vm.createContext({window,document,localStorage,CustomEvent:class CustomEvent{constructor(name,options){this.type=name;this.detail=options?.detail}},MutationObserver:class MutationObserver{observe(){} disconnect(){}},Intl,URL,Date,Number,Math,JSON,String,Set,Object,Array,Boolean,console,structuredClone});vm.runInContext(source,context,{filename:"subscription-engine-v1.8.0.js"});return window.HerdHarborSubscriptionEngine}
test("v1.8.0 subscription engine remains standalone",()=>{const e=loadEngine();assert.equal(e.version,"1.8.0");assert.equal(typeof e.configureProvider,"function");assert.equal(typeof e.runDiagnostics,"function");assert.equal(typeof e.open,"function")});
test("normalization accepts only known plans and safe status fields",()=>{const r=loadEngine().__test.normalizeState({plan:"MEMBER",status:"ACTIVE",priceCents:1499.4,billingInterval:"year",referral:{successfulReferrals:5.9}});assert.equal(r.plan,"member");assert.equal(r.status,"active");assert.equal(r.priceCents,1499);assert.equal(r.billingInterval,"year");assert.equal(r.referral.successfulReferrals,5)});
test("unknown plan does not become an entitlement",()=>assert.equal(loadEngine().__test.normalizeState({plan:"super-admin"}).plan,null));
test("referral milestones match HerdHarbor v1.8.0 rules",()=>{const e=loadEngine(),four=e.referralProjection(4),five=e.referralProjection(5),twenty=e.referralProjection(20);assert.equal(four.achieved.length,0);assert.equal(four.next.threshold,5);assert.equal(four.next.remaining,1);assert.equal(five.achieved[0].freeMonths,1);assert.equal(five.next.threshold,20);assert.equal(twenty.achieved.length,2);assert.equal(twenty.next,null)});
test("engine never aliases the legacy billing namespace",()=>{assert.match(source,/window\.HerdHarborSubscriptionEngine/);assert.doesNotMatch(source,/window\.HerdHarborBilling\s*=/)});
test("engine does not collect raw payment credentials",()=>{assert.doesNotMatch(source,/cardNumber\s*[:=]/i);assert.doesNotMatch(source,/cvc\s*[:=]/i);assert.doesNotMatch(source,/cvv\s*[:=]/i);assert.doesNotMatch(source,/stripeSecret\s*[:=]/i)});
test("subscription nav uses an isolated attribute rather than native app routing",()=>{assert.match(source,/data-hh-subscription-engine-tab/);assert.doesNotMatch(source,/data-route=["']subscription["']/)});
test("v1.8.4 web build preserves and bootstraps the standalone v1.8.0 engine",()=>{const b=fs.readFileSync("herdharbor-build.js","utf8");assert.match(b,/version:\s*"2\.0\.5"/);assert.match(b,/subscription-launch-v1\.8\.1\.js\?v=3/);assert.match(b,/subscription-engine-v1\.8\.0\.js\?v=5/);assert.match(b,/subscription-engine-v1\.8\.0\.css\?v=2/)});
test("legacy billing remains disabled while carried-forward v1.8.1 launch policy owns rollout",()=>assert.match(fs.readFileSync("herdharbor-release-v1.6.1.js","utf8"),/billingEnabled:\s*false/));
test("current service worker rolls the shell and keeps carried-forward subscription assets network-first",()=>{const w=fs.readFileSync("service-worker.js","utf8");assert.match(w,/herdharbor-shell-v2\.0\.5-release-1/);assert.match(w,/"\.\/subscription-launch-v1\.8\.1\.js\?v=3"/);assert.match(w,/"\/subscription-launch-v1\.8\.1\.js"/);assert.match(w,/"\.\/subscription-engine-v1\.8\.0\.js\?v=5"/);assert.match(w,/"\/subscription-engine-v1\.8\.0\.js"/);assert.match(w,/"\/subscription-engine-v1\.8\.0\.css"/)});
test("subscription header presentation is member-facing and cache-busted",()=>{const h=fs.readFileSync("subscription-header-copy-v1.8.0.js","utf8");const b=fs.readFileSync("herdharbor-build.js","utf8");const w=fs.readFileSync("service-worker.js","utf8");assert.match(h,/Manage your plan, billing, referral rewards, and subscription credits\./);assert.match(h,/textContent !== "Subscriptions"/);assert.match(h,/Your subscription and billing are ready to manage\./);assert.match(b,/subscription-header-copy-v1\.8\.0\.js\?v=3/);assert.match(w,/subscription-header-copy-v1\.8\.0\.js\?v=3/);assert.match(w,/herdharbor-shell-v2\.0\.5-release-1/)});


test("core subscription UI always exposes pre-checkout billing controls",()=>{assert.match(source,/Set up Founder billing — \$7\.99\/mo/);assert.match(source,/Subscribe to Member — \$14\.99\/mo/);assert.match(source,/data-hh-subscription-select="founder"/);assert.match(source,/data-hh-subscription-select="member"/)});

test("subscription panel renders concise member-facing header directly", () => {
  assert.match(source, /<h2 id="hh-subscription-title">Subscriptions<\/h2>/);
  assert.match(source, /Manage your plan, billing, referral rewards, and subscription credits\./);
  assert.doesNotMatch(source, /Standalone subscription management that reads your HerdHarbor account/);
});

test("late-loading subscription module checks an established auth session", () => {
  assert.match(source, /if \(window\.HerdHarborCloud\?\.getSession\?\.\(\)\?\.user\?\.id\) signedIn = true/);
  assert.match(source, /signedIn,/);
});

test("iOS subscription layout constrains the modal, grid children, and actions", () => {
  const css = fs.readFileSync("subscription-engine-v1.8.0.css", "utf8");
  assert.match(css, /\.hh-subscription-content\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(css, /\.hh-subscription-content\s*>\s*\*/);
  assert.match(css, /\.hh-subscription-shell\s*\{[^}]*overflow-x:\s*hidden/);
  assert.match(css, /@media \(max-width:\s*680px\)\s*\{[\s\S]*?\.hh-subscription-shell\s*\{[^}]*width:\s*100%/);
  assert.match(css, /\.hh-subscription-actions \.button\s*\{[^}]*width:\s*100%/);
  assert.match(css, /\.hh-subscription-table-wrap\s*\{[^}]*overflow-x:\s*auto/);
});

test("Free is retained as a known subscription snapshot plan, without exposing an unsupported checkout",()=>assert.equal(loadEngine().__test.normalizeState({plan:"free",status:"free_adult"}).plan,"free"));
test("billing cache is scoped and in-flight account switches cannot publish previous user data",async()=>{
  let id="a",release;
  const rows=new Map([["herdharbor_subscription_engine_v1",JSON.stringify({plan:"founder",paymentHistory:[{id:"old"}]})]]);
  const localStorage={length:0,getItem:k=>rows.get(k)||null,setItem:(k,v)=>rows.set(k,v),removeItem:k=>rows.delete(k),key:()=>null};
  const document={readyState:"loading",documentElement:{dataset:{},classList:{contains:()=>false}},addEventListener(){},dispatchEvent(){},getElementById(){return null},querySelector(){return null},querySelectorAll(){return[]},visibilityState:"hidden"};
  const window={document,localStorage,HerdHarborCloud:{getSession:()=>({user:{id}})},setTimeout,clearTimeout,setInterval(){return 1},clearInterval(){},addEventListener(){}};
  const c=vm.createContext({window,document,localStorage,CustomEvent:class{constructor(type,o){this.type=type;this.detail=o?.detail}},MutationObserver:class{},Intl,URL,Date,Number,Math,JSON,String,Set,Object,Array,Boolean,console,structuredClone});
  vm.runInContext(source,c);
  const e=window.HerdHarborSubscriptionEngine;
  assert.equal(e.getState().plan,null,"legacy unscoped snapshot must never be loaded");
  e.configureProvider({name:"stripe",getSubscriptionSnapshot:()=>new Promise(r=>{release=r})});
  const first=e.refresh({force:true});await Promise.resolve();
  id="b";e.__test.switchBillingOwner("b",true);
  assert.equal(e.getState().plan,null);
  release({plan:"member",status:"active",paymentHistory:[{id:"private-a"}]});
  await first;
  assert.equal(e.getState().plan,null);
  assert.equal(e.getState().paymentHistory.length,0);
  assert.equal(rows.has("herdharbor_subscription_engine_v1:b"),false);
  e.applySnapshot({plan:"free",status:"free_adult"});
  assert.equal(JSON.parse(rows.get("herdharbor_subscription_engine_v1:b")).plan,"free");
});

test("registration waits out an older Free response and refreshes confirmed Member access",async()=>{
  let resolveFirst, reads=0, accessRefreshes=0;
  const data=new Map();
  const localStorage={length:0,getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k),key:()=>null};
  const document={readyState:"loading",documentElement:{dataset:{},classList:{contains:()=>false}},addEventListener(){},dispatchEvent(){},getElementById(){return null},querySelector(){return null},querySelectorAll(){return[]},visibilityState:"hidden"};
  const window={document,localStorage,HerdHarborCloud:{getSession:()=>({user:{id:"member-test"}}),refreshAccess:async()=>{accessRefreshes++}},setTimeout,clearTimeout,setInterval(){return 1},clearInterval(){},addEventListener(){}};
  const c=vm.createContext({window,document,localStorage,CustomEvent:class{constructor(type,o){this.type=type;this.detail=o?.detail}},MutationObserver:class{},Intl,URL,Date,Number,Math,JSON,String,Set,Object,Array,Boolean,console,structuredClone});
  vm.runInContext(source,c);
  const e=window.HerdHarborSubscriptionEngine;
  e.configureProvider({name:"stripe",getSubscriptionSnapshot:()=>{
    reads++;
    if(reads===1)return new Promise(r=>{resolveFirst=r});
    return Promise.resolve({plan:"member",status:"trialing",requestedPlan:"member",initialTrial:true,maxActiveAnimals:null});
  }});
  const first=e.refresh({force:true});await Promise.resolve();
  const after=e.refreshAfterRegistration();
  assert.equal(reads,1,"must not mistake the old in-flight request for a fresh one");
  resolveFirst({plan:"free",status:"free_adult",maxActiveAnimals:5});
  await first;
  const result=await after;
  assert.equal(reads,2);
  assert.equal(accessRefreshes,1);
  assert.equal(result.plan,"member");
  assert.equal(result.requestedPlan,"member");
  assert.equal(e.getState().maxActiveAnimals,null);
});

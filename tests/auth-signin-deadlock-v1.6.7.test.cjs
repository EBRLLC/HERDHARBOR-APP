"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.resolve(__dirname, "..", "herdharbor-release-v1.6.1.js"), "utf8");
let registeredCallback = null;
let createCalls = 0;

const client = {
  auth: {
    onAuthStateChange(callback) {
      registeredCallback = callback;
      return { data: { subscription: { unsubscribe() {} } } };
    }
  }
};

const context = {
  console,
  setTimeout,
  clearTimeout,
  localStorage: { getItem() { return null; } },
  document: {
    readyState: "loading",
    documentElement: { dataset: {} },
    addEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    createElement() { return null; }
  }
};
context.window = context;
context.window.supabase = {
  createClient(...args) {
    createCalls += 1;
    assert.equal(args[0], "url");
    return client;
  }
};

vm.createContext(context);
vm.runInContext(source, context, { filename: "herdharbor-release-v1.6.1.js" });

assert.equal(context.window.__HH_SUPABASE_AUTH_DEADLOCK_GUARD__, true, "the auth deadlock guard installs before cloud startup");

const guardedClient = context.window.supabase.createClient("url", "key");
assert.equal(createCalls, 1, "the wrapped createClient delegates exactly once");
assert.equal(guardedClient, client, "the wrapped createClient preserves the original client");

const observations = [];
let insideAuthNotification = true;
guardedClient.auth.onAuthStateChange((event, session) => {
  observations.push({ event, userId: session.user.id, insideAuthNotification });
});

assert.equal(typeof registeredCallback, "function", "the underlying Supabase auth listener is registered");
registeredCallback("SIGNED_IN", { user: { id: "user-1" } });
assert.deepEqual(observations, [], "HerdHarbor does not run application hydration inside the Supabase auth callback");
insideAuthNotification = false;

setTimeout(() => {
  assert.deepEqual(observations, [
    { event: "SIGNED_IN", userId: "user-1", insideAuthNotification: false }
  ], "the SIGNED_IN work runs on the next task after Supabase releases its auth lock");
  console.log("Alpha v1.6.7 sign-in auth deadlock regression test passed");
}, 10);


// Exercise the actual cloud verifier in isolation (no real auth or storage).
const cloud = fs.readFileSync(path.resolve(__dirname, "..", "herdharbor-cloud.js"), "utf8");
const start=cloud.indexOf("  let serverSessionCheck = null;");
const end=cloud.indexOf("  async function refreshAuthenticatedAccountData()",start);
assert.ok(start>=0&&end>start);
const verifier=cloud.slice(start,end);
async function runVerifierTests(){
  let calls=0,signouts=0,locked=0,ended=0;
  const session={user:{id:"a"},access_token:"jwt-a"};
  const ctx={session,navigator:{onLine:true},Date,Promise,Boolean,String,Number,setTimeout,clearTimeout,
    FOREGROUND_CLOUD_CHECK_INTERVAL_MS:30000,
    captureAccountOperation:id=>id,
    isAccountOperationCurrent:(id,user)=>id===user&&ctx.session?.user?.id===user,
    showAccountBoundaryRecovery:()=>locked++,
    handleAuthStateChange:(event)=>{assert.equal(event,"SIGNED_OUT");ended++;ctx.session=null;},
    client:{auth:{getUser:async()=>{calls++;return {data:{user:{id:"a"}},error:null}},signOut:async options=>{assert.equal(options.scope,"local");signouts++}}}};
  vm.createContext(ctx);vm.runInContext(verifier+";globalThis.verify=verifyServerSession;",ctx);
  assert.equal(await ctx.verify(session,{force:true}),true);
  assert.equal(await ctx.verify(session),true);assert.equal(calls,1);
  ctx.client.auth.getUser=async()=>({error:{status:503,code:"unexpected_failure"}});
  assert.equal(await ctx.verify(session,{force:true}),true);assert.equal(ended,0);
  ctx.navigator.onLine=false;ctx.client.auth.getUser=async()=>{throw Error("should not contact offline")};
  assert.equal(await ctx.verify(session,{force:true}),true);assert.equal(ended,0);
  ctx.navigator.onLine=true;
  let release;ctx.client.auth.getUser=()=>new Promise(resolve=>{release=resolve});
  const pending=ctx.verify(session,{force:true});ctx.session={user:{id:"b"},access_token:"jwt-b"};
  release({error:{status:401,code:"user_not_found"}});
  assert.equal(await pending,false);assert.equal(ended,0);
  ctx.session=session;ctx.client.auth.getUser=async()=>({error:{status:404,code:"user_not_found"}});
  assert.equal(await ctx.verify(session,{force:true}),false);
  assert.equal(ended,1);assert.equal(locked,1);assert.equal(signouts,1);
  console.log("Cached session verification: online revocation, offline preservation, transient failure and stale response isolation passed");
}
runVerifierTests().catch(error=>{console.error(error);process.exitCode=1});


// Exercise the real account-generation fence and the actual three auth entry
// points. A permissive mock of isAccountOperationCurrent cannot catch this.
const test = require("node:test");
const {createGenerationFence} = require("../account-boundary-core-v1.8.4.js");
const entryPoints = cloud.slice(
  cloud.indexOf("  async function refreshAuthenticatedAccountData()"),
  cloud.indexOf("  client.auth.onAuthStateChange(handleAuthStateChange);")
);
assert.ok(entryPoints.includes("function handleAuthStateChange"));

function makeEntryContext() {
  const accountBoundaryFence = createGenerationFence();
  const authenticated = {user:{id:"a"},access_token:"jwt-a"};
  const observations = [];
  const ctx = {
    accountBoundaryFence, session:null, recoveryMode:false,
    navigator:{onLine:true}, Date, Promise, Boolean, String, Number,
    setTimeout, clearTimeout, FOREGROUND_CLOUD_CHECK_INTERVAL_MS:30000,
    captureAccountOperation:id=>accountBoundaryFence.capture(id),
    isAccountOperationCurrent:(token,id)=>accountBoundaryFence.isCurrent(token,ctx.session?.user?.id),
    client:{auth:{
      getSession:async()=>({data:{session:authenticated},error:null}),
      getUser:async()=>{observations.push("verified");return {data:{user:{id:"a"}},error:null}}
    }},
    installStateStoreBridge(){}, ensureStyles(){}, buildAuthRoot(){}, authMessage(){},
    resetAccountBoundaryRuntime(){}, clearAccountSessionMarkers(){},
    showAccountBoundaryRecovery(){}, showRecovery(){}, showAuth(){},
    ensureAuthenticatedAccountBoundary:async()=>{observations.push("boundary");return {ok:true}},
    runLegacyAccountBoundaryRecovery:async()=>{observations.push("boundary");return {ok:true}},
    hydrateUserData:async()=>{observations.push("hydrated");return {ok:true}},
    document:{dispatchEvent(){},documentElement:{classList:{add(){},contains(){return true}}}},
    CustomEvent:class {}, lastHydratedUserId:"", window:{}
  };
  vm.createContext(ctx);
  vm.runInContext(verifier+entryPoints+
    ";globalThis.entries={initialize,refreshAuthenticatedAccountData,handleAuthStateChange};",ctx);
  return {ctx,authenticated,observations,accountBoundaryFence};
}

test("fresh sign-in initializes the real fence before verification and hydration",async()=>{
  const h=makeEntryContext();
  h.ctx.entries.handleAuthStateChange("SIGNED_IN",h.authenticated);
  await new Promise(resolve=>setTimeout(resolve,10));
  assert.deepEqual(h.observations,["verified","boundary","hydrated"]);
});

test("restored session initializes the real fence before verification and hydration",async()=>{
  const h=makeEntryContext();
  await h.ctx.entries.initialize();
  assert.deepEqual(h.observations,["verified","boundary","hydrated"]);
});

test("authenticated refresh reestablishes the fence after invalidation",async()=>{
  const h=makeEntryContext();
  h.ctx.session=h.authenticated;
  h.accountBoundaryFence.advance("a");
  const old=h.accountBoundaryFence.capture("a");
  assert.equal(await h.ctx.entries.refreshAuthenticatedAccountData(),true);
  assert.deepEqual(h.observations,["verified","boundary","hydrated"]);
  assert.equal(h.accountBoundaryFence.isCurrent(old,"a"),false);
});

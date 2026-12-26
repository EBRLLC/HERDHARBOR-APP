"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const app = read("herdharbor-app-runtime.js");
const settings = read("settings-runtime-v1.8.3.js");
const html = read("index.html");
const worker = read("service-worker.js");
const pkg = JSON.parse(read("package.json"));
const Runtime = require("../settings-runtime-v1.8.3.js");

function deps() {
  const noop = () => {};
  return {
    getState: () => ({ profile: {}, settings: {}, activity: [] }),
    getDefaultSettings: () => ({ marketAnalyticsConsent: {} }),
    getCurrentRoute: () => "settings",
    getAppVersion: () => "1.8.2",
    $: () => null,
    $$: () => [],
    esc: (value) => String(value ?? ""),
    headerHtml: () => "",
    detailField: () => "",
    activeAnimals: () => [],
    currentSyncDetails: () => ({ online: true, unsynced: false }),
    formatSyncTimestamp: () => "Never",
    refreshSyncStatus: noop,
    openModal: noop,
    closeModal: noop,
    field: () => "",
    selectField: () => "",
    textareaField: () => "",
    toast: noop,
    applyTheme: noop,
    saveState: () => true,
    showApp: noop,
    prepareProfileImage: async () => ({}),
    recordActivity: noop,
    loadDemoData: noop,
    exportData: noop,
    importData: noop,
    handleSpreadsheetImport: noop,
    clearData: noop,
    ensureSpreadsheetToolsReady: async () => ({}),
    navigate: noop,
    refreshDeviceStorageSummary: noop
  };
}

test("Settings domain has one extracted runtime owner", () => {
  assert.equal(Runtime.VERSION, "1.8.3");
  assert.equal(typeof Runtime.create, "function");
  const api = Runtime.create(deps());
  assert.equal(typeof api.renderSettings, "function");
  assert.equal(typeof api.openFeedbackForm, "function");
  assert.match(settings, /root\.HerdHarborSettingsRuntime = api/);
});

test("composition runtime delegates Settings instead of retaining a second implementation", () => {
  assert.match(app, /HerdHarborSettingsRuntime\?\.create/);
  assert.match(app, /function ensureSettingsRuntimeLoaded\(\)/);
  assert.match(app, /"settings-runtime-v1\.8\.3\.js\?v=1"/);
  assert.match(app, /renderLazyRoute\([\s\S]*"settings"[\s\S]*ensureSettingsRuntimeLoaded/);
  assert.match(app, /ensureSettingsRuntimeLoaded\(\)[\s\S]*settingsRuntime\(\)\.openFeedbackForm\(\)/);
  assert.doesNotMatch(app, /id="market-analytics-consent-form"/);
  assert.doesNotMatch(app, /id="request-account-deletion"/);
  assert.doesNotMatch(app, /id="rabbitry-logo-file"/);
  assert.match(settings, /id="market-analytics-consent-form"/);
  assert.match(settings, /id="request-account-deletion"/);
  assert.match(settings, /id="rabbitry-logo-file"/);
});

test("cross-domain state and import/export services remain composition-owned", () => {
  for (const name of ["handleSpreadsheetImport", "loadDemoData", "exportData", "importData", "clearData"]) {
    assert.match(app, new RegExp("function " + name + "\\("));
  }
  assert.doesNotMatch(settings, /function handleSpreadsheetImport\(/);
  assert.doesNotMatch(settings, /function loadDemoData\(/);
  assert.doesNotMatch(settings, /function exportData\(/);
  assert.doesNotMatch(settings, /function importData\(/);
  assert.doesNotMatch(settings, /function clearData\(/);
  assert.doesNotMatch(settings, /localStorage|indexedDB|STORAGE_KEY/);
});

test("existing extracted runtime public APIs remain intact", () => {
  for (const owner of [
    "HerdHarborAnimalProfileRuntime",
    "HerdHarborBreedingLitterRuntime",
    "HerdHarborHealthRuntime",
    "HerdHarborTaskRuntime",
    "HerdHarborSalesCustomerRuntime",
    "HerdHarborProductionReportingRuntime",
    "HerdHarborSettingsRuntime"
  ]) assert.ok(app.includes(owner + "?.create"), owner + " factory remains composed");
});

test("Settings runtime is lazy-loaded while remaining offline/runtime-cache safe", () => {
  assert.doesNotMatch(html, /<script[^>]+settings-runtime-v1\.8\.3\.js/);
  assert.match(app, /"settings-runtime-v1\.8\.3\.js\?v=1"/);
  const runtimeStart = worker.indexOf("const RUNTIME_CACHE_PATHS = [");
  const runtimeEnd = worker.indexOf("];", runtimeStart);
  const requiredStart = worker.indexOf("const REQUIRED_SHELL = [");
  const requiredEnd = worker.indexOf("];", requiredStart);
  assert.ok(runtimeStart >= 0 && runtimeEnd > runtimeStart);
  assert.ok(requiredStart >= 0 && requiredEnd > requiredStart);
  assert.match(worker.slice(runtimeStart, runtimeEnd), /settings-runtime-v1\.8\.3\.js\?v=1/);
  assert.doesNotMatch(worker.slice(requiredStart, requiredEnd), /settings-runtime-v1\.8\.3\.js/);
  assert.match(worker, /"\/settings-runtime-v1\.8\.3\.js"/);
});

test("Phase 6H preserves lazy optional tools under the formal v2.0.0 identity", () => {
  assert.match(settings, /await ensureSpreadsheetToolsReady\(\)/);
  assert.doesNotMatch(html, /<script[^>]+(?:exceljs|jszip|spreadsheet-import)/i);
  assert.equal(pkg.version, "2.0.5");
  assert.match(read("herdharbor-build.js"), /version:\s*"2\.0\.5"/);
  assert.doesNotMatch(html, /cloud-sync-rollout-control-v1\.8\.3\.js/);
});


test("settings profile rollback, shared capacity display and stale async workspace protection", async () => {
  const original={profile:{operationName:"A",ownerName:"Owner"},settings:{preferredWeightDisplay:"lb"},animals:[{id:"dam"},{id:"kit"}],activity:[]};
  const other={profile:{operationName:"B"},settings:{preferredWeightDisplay:"g"},animals:[],activity:[]};
  let state=original,owner="a",durable=false,saves=0,closes=0,exports=0,resolveLogo,resolveTools,deletions=0;
  const nodes=new Map();
  function node(selector){
    if(!nodes.has(selector))nodes.set(selector,{value:"",innerHTML:"",handlers:{},addEventListener(event,fn){this.handlers[event]=fn;},reportValidity(){return true;}});
    return nodes.get(selector);
  }
  const oldCloud=global.HerdHarborCloud,oldMembership=global.HerdHarborMembership,oldFormData=global.FormData;
  try{
    global.HerdHarborCloud={getSession:()=>({user:{id:owner}}),getSyncDetails:()=>({email:owner+"@example.invalid"}),requestAccountDeletion:async()=>{deletions++;return {ok:true};}};
    global.HerdHarborMembership={getAccount:()=>({effectiveMembershipTier:"free",maxActiveAnimals:5}),activeAnimalCount:(animals,full)=>{assert.equal(full,original);return 1;}};
    global.FormData=class{*[Symbol.iterator](){yield* Object.entries({operationName:"Edited"});}};
    const api=Runtime.create({...deps(),getState:()=>state,$:node,
      detailField:(label,value)=>label+":"+value,saveState:()=>{saves++;return durable;},closeModal:()=>closes++,
      recordActivity:text=>state.activity.push({text}),
      prepareProfileImage:()=>new Promise(resolve=>{resolveLogo=resolve;}),
      ensureSpreadsheetToolsReady:()=>new Promise(resolve=>{resolveTools=resolve;})
    });
    api.renderSettings();
    assert.match(node("#view-settings").innerHTML,/Independent active-animal allowance:1 \/ 5/);
    node("#edit-profile").handlers.click();
    const submit=()=>node("#profile-form").handlers.submit({preventDefault(){},currentTarget:node("#profile-form")});
    submit();
    assert.equal(original.profile.operationName,"A");
    assert.equal(closes,0);
    durable=true;
    submit();
    assert.equal(original.profile.operationName,"Edited");
    assert.equal(closes,1);
    durable=false;
    const weight=node("#preferred-weight-display");weight.value="kg";weight.handlers.change({currentTarget:weight});
    assert.equal(original.settings.preferredWeightDisplay,"lb");
    assert.equal(weight.value,"lb");
    durable=true;
    node("#edit-profile").handlers.click();
    node("#request-account-deletion").handlers.click();
    const logo=node("#rabbitry-logo-file").handlers.change({target:{files:[{}]}});
    const exporting=node("#export-excel").handlers.click({currentTarget:node("#export-excel")});
    const before=saves;
    state=other;owner="b";
    resolveLogo({dataUrl:"private-a",fileName:"a.webp"});
    resolveTools({downloadExport:async()=>{exports++;}});
    await Promise.all([logo,exporting]);
    submit();
    await node("#account-deletion-form").handlers.submit({preventDefault(){},currentTarget:node("#account-deletion-form")});
    assert.equal(saves,before);
    assert.equal(exports,0);
    assert.equal(deletions,0);
    assert.equal(other.profile.operationName,"B");
    assert.deepEqual(other.activity,[]);
    assert.equal(original.profile.logoData,undefined);
  }finally{global.HerdHarborCloud=oldCloud;global.HerdHarborMembership=oldMembership;global.FormData=oldFormData;}
});

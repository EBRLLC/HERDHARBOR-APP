"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const runtimeSource = read("herdharbor-app-runtime.js");
const extractedSource = read("breeding-litter-runtime-v1.8.3.js");
const lifecycleSource = read("flow-phase2-lifecycle-v1.8.2.js");
const workspaceSource = read("breeding-litter-workspace-v1.8.2.js");
const workspaceIntegrationSource = read("breeding-litter-workspace-integration-v1.8.2.js");
const routerSource = read("animal-action-router-v1.8.3.js");
const packageJson = JSON.parse(read("package.json"));
const extracted = require(path.join(root, "breeding-litter-runtime-v1.8.3.js"));

function stubDeps(state) {
  const noop = () => {};
  const html = () => "";
  return {
    getState: () => state,
    $: () => null,
    $$: () => [],
    esc: (value) => String(value ?? ""),
    headerHtml: html,
    statCard: html,
    emptyState: html,
    animalName: (id) => state.animals.find((animal) => animal.id === id)?.name || "Unknown animal",
    formatDate: (value) => String(value || ""),
    daysFromNow: () => null,
    ensureSpreadsheetToolsReady: async () => ({ downloadBreedingReport: async () => true }),
    openModal: noop,
    closeModal: noop,
    selectAnimalField: html,
    field: html,
    selectField: html,
    textareaField: html,
    todayISO: () => "2026-09-21",
    toast: noop,
    navigate: noop,
    uid: (prefix) => prefix + "-test",
    recordActivity: noop,
    saveState: () => true,
    renderCurrentView: noop,
    addDays: (iso, days) => {
      const date = new Date(iso + "T00:00:00Z");
      date.setUTCDate(date.getUTCDate() + days);
      return date.toISOString().slice(0, 10);
    },
    allowsAnimalTransition: () => true,
    rememberBreed: noop,
    completeWorkflowTasks: noop
  };
}

function stateFixture() {
  return {
    profile: { operationName: "Test Farm" },
    animals: [
      { id: "doe", name: "Daisy", species: "Rabbit", breed: "Holland Lop", sex: "Female", status: "Active" },
      { id: "buck", name: "Blue", species: "Rabbit", breed: "Holland Lop", sex: "Male", status: "Active" }
    ],
    breedings: [],
    litters: [],
    tasks: [],
    activity: []
  };
}

test("Breeding/Litter domain has one extracted runtime owner", () => {
  assert.equal(extracted.VERSION, "1.8.3");
  assert.equal(typeof extracted.create, "function");
  assert.match(extractedSource, /root\.HerdHarborBreedingLitterRuntime = api/);
  assert.match(extractedSource, /function renderBreedings\(\)/);
  assert.match(extractedSource, /function openBreedingForm\(id = "", defaults = \{\}\)/);
  assert.match(extractedSource, /function renderLitters\(\)/);
  assert.match(extractedSource, /function openLitterForm\(id = "", breedingId = ""\)/);
  assert.match(extractedSource, /function openOffspringCreator\(litterId\)/);
  assert.match(extractedSource, /function syncBreedingReminders\(/);
  assert.match(extractedSource, /function syncBirthReminder\(/);
});

test("composition runtime delegates breeding and litter behavior instead of retaining a second implementation", () => {
  assert.match(runtimeSource, /function breedingLitterRuntime\(\)/);
  assert.match(runtimeSource, /HerdHarborBreedingLitterRuntime\?\.create/);
  assert.match(runtimeSource, /function renderBreedings\(\) \{\s*return breedingLitterRuntime\(\)\.renderBreedings\(\);\s*\}/);
  assert.match(runtimeSource, /function renderLitters\(\) \{\s*return breedingLitterRuntime\(\)\.renderLitters\(\);\s*\}/);
  assert.match(runtimeSource, /function openBreedingForm\(id = "", defaults = \{\}\) \{\s*return breedingLitterRuntime\(\)\.openBreedingForm\(id, defaults\);\s*\}/);
  assert.match(runtimeSource, /function openLitterForm\(id = "", breedingId = ""\) \{\s*return breedingLitterRuntime\(\)\.openLitterForm\(id, breedingId\);\s*\}/);
  assert.doesNotMatch(runtimeSource, /let breedingViewYear =/);
  assert.doesNotMatch(runtimeSource, /const GESTATION_RULES =/);
  assert.doesNotMatch(runtimeSource, /function openOffspringCreator\(/);
  assert.doesNotMatch(runtimeSource, /function birthLiveRemaining\(/);
  assert.match(runtimeSource, /function completeWorkflowTasks\(/, "shared task completion remains composition-owned");
});

test("extracted runtime uses the canonical injected state and no parallel persistence/cloud owner", () => {
  assert.match(extractedSource, /const stateNow = \(\) => deps\.getState\(\) \|\| \{\}/);
  assert.match(extractedSource, /stateNow\(\)\.breedings\.push\(saved\)/);
  assert.match(extractedSource, /stateNow\(\)\.litters\.push\(saved\)/);
  assert.match(extractedSource, /stateNow\(\)\.animals\.push\(\.\.\.created\)/);
  assert.match(extractedSource, /completeWorkflowTasks/);
  assert.doesNotMatch(extractedSource, /localStorage|sessionStorage|indexedDB|STORAGE_KEY|herdharbor_pre_alpha_v1/);
  assert.doesNotMatch(extractedSource, /HerdHarborCloud|Supabase|supabase|cloud-sync-/);
});

test("species schedule and report math remain behavior-compatible", () => {
  const state = stateFixture();
  const api = extracted.create(stubDeps(state));
  assert.equal(api.normalizeBreedingStatus("Confirmed"), "Confirmed pregnant");
  assert.equal(api.normalizeBreedingStatus("Completed"), "Delivered");
  assert.deepEqual(api.breedingSchedule("doe", "2026-09-01"), {
    species: "Rabbit",
    rule: extracted.GESTATION_RULES.Rabbit,
    pregnancyCheckDate: "2026-09-15",
    preparationDate: "2026-09-29",
    dueDate: "2026-10-02"
  });

  state.breedings.push({
    id: "b1",
    femaleId: "doe",
    maleId: "buck",
    breedingDate: "2026-09-01",
    pregnancyCheckStatus: "Positive",
    status: "Confirmed pregnant"
  });
  state.litters.push({
    id: "l1",
    breedingId: "b1",
    damId: "doe",
    sireId: "buck",
    bornAlive: "4",
    stillborn: "1",
    fosteredIn: "1",
    fosteredOut: "1",
    lostBeforeWeaning: "1",
    weaned: "3"
  });
  const report = api.breedingReportSnapshot();
  assert.equal(report.attempts, 1);
  assert.equal(report.positive, 1);
  assert.equal(report.bornAlive, 4);
  assert.equal(report.stillborn, 1);
  assert.equal(report.lost, 1);
  assert.equal(report.weaned, 3);
  assert.equal(api.birthLiveRemaining(state.litters[0]), 3);
});

test("breeding/litter reminders stay canonical task mutations and deletion cleanup remains shared", () => {
  const state = stateFixture();
  const api = extracted.create(stubDeps(state));
  const breeding = {
    id: "b1",
    femaleId: "doe",
    maleId: "buck",
    pregnancyCheckDate: "2026-09-15",
    nestBoxDate: "2026-09-29",
    dueDate: "2026-10-02",
    pregnancyCheckStatus: "Not checked",
    status: "Bred"
  };
  assert.equal(api.syncBreedingReminders(breeding, { now: "2026-09-01T12:00:00.000Z" }), true);
  assert.equal(state.tasks.length, 3);
  assert.deepEqual(new Set(state.tasks.map((task) => task.sourceType)), new Set(["breeding"]));

  const litter = {
    id: "l1",
    damId: "doe",
    expectedWeanDate: "2026-11-13",
    bornAlive: "4",
    fosteredIn: "0",
    fosteredOut: "0",
    lostBeforeWeaning: "0",
    weaned: "0"
  };
  assert.equal(api.syncBirthReminder(litter, { now: "2026-10-02T12:00:00.000Z" }), true);
  assert.equal(state.tasks.some((task) => task.sourceType === "birth" && task.reminderType === "weaning"), true);
  assert.match(extractedSource, /completeWorkflowTasks\("breeding", id, now\)/);
  assert.match(extractedSource, /completeWorkflowTasks\("birth", id, now\)/);
});

test("offspring creation keeps canonical parent links and animal-limit gate", () => {
  assert.match(extractedSource, /allowsAnimalTransition\(stateNow\(\)\.animals, \[\.\.\.stateNow\(\)\.animals, \.\.\.created\]\)/);
  assert.match(extractedSource, /sireId: litter\.sireId \|\| ""/);
  assert.match(extractedSource, /damId: litter\.damId \|\| ""/);
  assert.match(extractedSource, /sourceBirthId: litter\.id/);
  assert.match(extractedSource, /currentLitter\.offspringIds = \[\.\.\.new Set/);
  assert.match(extractedSource, /rememberBreed\(dam\?\.species \|\| sire\?\.species \|\| "", breed\)/);
});

test("existing lifecycle/workspace engines and animal-first action routing remain authoritative", () => {
  assert.match(lifecycleSource, /function autoCreateBornOffspring\(/);
  assert.match(lifecycleSource, /function reconcileSubmittedBirth\(/);
  assert.match(lifecycleSource, /herdharbor:offspring-auto-created/);
  assert.match(lifecycleSource, /function breedingStage\(/);
  assert.match(workspaceSource, /function weanSelected\(/);
  assert.match(workspaceSource, /function setDisposition\(/);
  assert.match(workspaceIntegrationSource, /create\.removeAttribute\("data-create-offspring"\)/);
  assert.match(workspaceIntegrationSource, /create\.dataset\.hhBwManageLitter=litterId/);
  assert.match(workspaceIntegrationSource, /root\.HerdHarborBreedingWorkspace\?\.open\?\.\(litterId\)/);
  assert.match(routerSource, /#add-breeding/);
  assert.match(routerSource, /#breeding-form/);
  assert.doesNotMatch(extractedSource, /function breedingStage\(|function weanSelected\(|function setDisposition\(/);
});

test("manual offspring creator remains compatibility fallback behind canonical lifecycle/workspace integration", () => {
  assert.match(extractedSource, /function openOffspringCreator\(litterId\)/);
  assert.match(extractedSource, /allowsAnimalTransition\(stateNow\(\)\.animals, \[\.\.\.stateNow\(\)\.animals, \.\.\.created\]\)/);
  assert.match(extractedSource, /sireId: litter\.sireId \|\| ""/);
  assert.match(extractedSource, /damId: litter\.damId \|\| ""/);
  assert.match(extractedSource, /sourceBirthId: litter\.id/);
  assert.match(workspaceIntegrationSource, /create\.removeAttribute\("data-create-offspring"\)/);
  assert.match(lifecycleSource, /autoCreateBornOffspring\(state,litter\)/);
});

test("shell loads and caches Breeding/Litter runtime before application composition", () => {
  const html = read("index.html");
  const worker = read("service-worker.js");
  const animal = html.indexOf("animal-profile-runtime-v1.8.3.js?v=7");
  const breeding = html.indexOf("breeding-litter-runtime-v1.8.3.js?v=1");
  const composition = html.indexOf("herdharbor-app-runtime.js?v=6");
  assert.ok(animal >= 0 && breeding > animal && composition > breeding);
  assert.match(worker, /\.\/breeding-litter-runtime-v1\.8\.3\.js\?v=1/);
  assert.match(worker, /"\/breeding-litter-runtime-v1\.8\.3\.js"/);
});

test("Phase 6C extraction remains compatible with formal v1.8.4 and does not activate normalized-sync authority", () => {
  assert.equal(packageJson.version, "2.0.5");
  assert.match(read("herdharbor-build.js"), /version:\s*"2\.0\.5"/);
  for (const asset of [
    "cloud-sync-cohort-gate-v1.8.3.js",
    "cloud-sync-reconciliation-v1.8.3.js",
    "cloud-sync-rollout-control-v1.8.3.js"
  ]) assert.doesNotMatch(read("index.html"), new RegExp(asset.replace(/[.]/g, "\\.")));
  assert.match(packageJson.scripts["test:v1.8.3"], /runtime-breeding-litter-extraction-v1\.8\.3\.test\.cjs/);
});


test("breeding render indexes animal and birth lookups and summarizes active rows in one pass", () => {
  const start = extractedSource.indexOf("    function renderBreedings() {");
  const end = extractedSource.indexOf("\n    function openBreedingForm", start);
  assert.ok(start >= 0 && end > start);
  const body = extractedSource.slice(start, end);

  assert.match(body, /const snapshot = stateNow\(\)/);
  assert.match(body, /const animalsById = new Map\(snapshot\.animals\.map/);
  assert.match(body, /const linkedBirthByBreedingId = new Map/);
  assert.match(body, /for \(const record of rows\)/);
  assert.match(body, /animalsById\.get\(record\.femaleId\)/);
  assert.match(body, /linkedBirthByBreedingId\.get\(record\.id\)/);
  assert.doesNotMatch(body, /stateNow\(\)\.animals\.find\(/);
  assert.doesNotMatch(body, /stateNow\(\)\.litters\.find\(/);
  assert.doesNotMatch(body, /const active = rows\.filter/);
  assert.doesNotMatch(body, /const dueSoon = rows\.filter/);
});


test("litter render indexes offspring membership instead of scanning all animals per card", () => {
  const start = extractedSource.indexOf("    function renderLitters() {");
  const end = extractedSource.indexOf("\n    function openLitterForm", start);
  assert.ok(start >= 0 && end > start);
  const body = extractedSource.slice(start, end);

  assert.match(body, /const offspringIdsByLitterId = new Map/);
  assert.match(body, /const litterIdsByAnimalId = new Map/);
  assert.match(body, /for \(const animal of snapshot\.animals\)/);
  assert.match(body, /offspringIdsByLitterId\.get\(litter\.id\)\?\.size \|\| 0/);
  assert.doesNotMatch(body, /offspringForLitter\(litter\)/);
  assert.doesNotMatch(body, /stateNow\(\)\.animals\.filter/);
});


// Exercise the real initial birth form submit handler with a minimal DOM adapter.
// Capture the candidate at saveState to prove it is already internally consistent.
function submitInitialBirth(counts={},options={}){
  const state=stateFixture();
  state.breedings.push({id:"b1",femaleId:"doe",maleId:"buck",status:"Due soon",breedingDate:"2026-11-01",dueDate:"2026-12-02"});
  const before=structuredClone(state);
  let submitted,closed=0,rendered=0;
  const commits=[],messages=[];
  const form={dataset:{},addEventListener(type,handler){if(type==="submit")submitted=handler;}};
  const inputs=new Map();
  const values={breedingId:"b1",damId:"doe",sireId:"buck",birthDate:"2026-12-02",
    expectedWeanDate:"2027-01-13",bornAlive:"3",stillborn:"0",fosteredIn:"0",
    fosteredOut:"0",lostBeforeWeaning:"3",weaned:"0",offspringPrefix:"WT",...counts};
  const deps=stubDeps(state);
  deps.$=(selector)=>{
    if(selector==="#litter-form")return form;
    if(selector==="#delete-litter")return null;
    if(!inputs.has(selector))inputs.set(selector,{value:"",addEventListener(){}});
    return inputs.get(selector);
  };
  deps.saveState=()=>{commits.push(structuredClone(state));return options.save!==false;};
  deps.closeModal=()=>closed++;
  deps.renderCurrentView=()=>rendered++;
  deps.toast=(message)=>messages.push(message);
  deps.allowsAnimalTransition=()=>options.allow!==false;
  const api=extracted.create(deps);
  const original=global.FormData;
  try{
    global.FormData=class {constructor(){return Object.entries(values);}};
    api.openLitterForm("","b1");
    assert.equal(form.dataset.hhInitialBirth,"1");
    assert.equal(typeof submitted,"function");
    submitted({preventDefault(){},currentTarget:form});
  }finally{global.FormData=original;}
  return {state,before,commits,messages,closed,rendered};
}
test("initial birth records three deceased profiles and all birth metadata in one durable transaction",()=>{
  const h=submitInitialBirth();
  assert.equal(h.commits.length,1);
  assert.equal(h.closed,1);
  assert.equal(h.rendered,1);
  const saved=h.commits[0],litter=saved.litters[0];
  assert.equal(litter.bornAlive,"3");
  assert.equal(litter.lostBeforeWeaning,"3");
  assert.equal(litter.offspringIds.length,3);
  assert.equal(saved.animals.filter(a=>a.sourceBirthId===litter.id&&a.status==="Deceased").length,3);
  assert.equal(saved.animals.filter(a=>a.sourceBirthId===litter.id&&a.status!=="Deceased").length,0);
  assert.equal(saved.breedings[0].status,"Delivered");
  assert.equal(saved.breedings[0].litterId,litter.id);
  assert.equal(saved.tasks.filter(t=>t.sourceType==="birth"&&!t.completed).length,0);
});
test("partial loss saves exactly the remaining live offspring and a weaning reminder",()=>{
  const h=submitInitialBirth({bornAlive:"5",lostBeforeWeaning:"2",stillborn:"1"});
  assert.equal(h.commits.length,1);
  const saved=h.commits[0],litter=saved.litters[0];
  assert.equal(saved.animals.filter(a=>a.sourceBirthId===litter.id&&a.status==="Active").length,3);
  assert.equal(saved.animals.filter(a=>a.sourceBirthId===litter.id&&a.status==="Deceased").length,2);
  assert.equal(litter.stillborn,"1");
  assert.equal(saved.tasks.filter(t=>t.sourceType==="birth"&&!t.completed).length,1);
});
test("invalid counts, animal-limit denial and storage failure cannot leave half-saved births or offspring",()=>{
  for(const h of [
    submitInitialBirth({lostBeforeWeaning:"4"}),
    submitInitialBirth({lostBeforeWeaning:"1"},{allow:false}),
    submitInitialBirth({lostBeforeWeaning:"1"},{save:false})
  ]){
    assert.deepEqual(h.state,h.before);
    assert.equal(h.closed,0);
    assert.equal(h.rendered,0);
  }
});
test("initial birth capture hook never schedules the legacy second offspring commit",()=>{
  assert.match(lifecycleSource,/if\(form\.dataset\?\.hhInitialBirth==="1"\)return;/);
});


test("reminder cancellation and lifecycle reversal reopen same-date reviews without reopening manually completed work", () => {
  const state=stateFixture(),api=extracted.create(stubDeps(state));
  const litter={id:"review",damId:"doe",bornAlive:2,weaned:0,expectedWeanDate:"2026-11-13"};
  const opts={now:"2026-10-02T12:00:00Z"};
  api.syncBirthReminder(litter,opts);
  const task=state.tasks[0];
  api.syncBirthReminder({...litter,expectedWeanDate:""},opts);
  assert.equal(task.completed,true);
  assert.equal(task.completionReason,"workflow_reminder_removed");
  api.syncBirthReminder(litter,opts);
  assert.equal(task.completed,false);
  api.syncBirthReminder({...litter,weaned:2},opts);
  assert.equal(task.completionReason,"workflow_lifecycle_complete");
  api.syncBirthReminder(litter,opts);
  assert.equal(task.completed,false);
  task.completed=true; task.completedAt=opts.now;
  api.syncBirthReminder(litter,opts);
  assert.equal(task.completed,true);
  assert.equal(task.completedAt,opts.now);
  assert.equal(state.tasks.length,1);
});

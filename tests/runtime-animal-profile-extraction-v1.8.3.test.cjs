"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const extractedSource = read("animal-profile-runtime-v1.8.3.js");
const runtimeSource = read("herdharbor-app-runtime.js");
const flowSource = read("flow-phase2-v1.8.2.js");
const routerSource = read("animal-action-router-v1.8.3.js");
const packageJson = JSON.parse(read("package.json"));
const extracted = require(path.join(root, "animal-profile-runtime-v1.8.3.js"));

function stubDeps(state) {
  const noop = () => {};
  const html = () => "";
  return {
    getState: () => state,
    getCurrentRoute: () => "animals",
    scheduleUiWork: (_key, work) => work?.(),
    $: () => null,
    $$: () => [],
    esc: (value) => String(value ?? ""),
    headerHtml: html,
    emptyState: html,
    animalVisualHtml: html,
    ageText: () => "",
    openPedigreeImport: noop,
    openModal: noop,
    closeModal: noop,
    field: html,
    selectField: html,
    breedComboboxField: html,
    selectAnimalField: html,
    textareaField: html,
    speciesIcon: () => "",
    breedOptionsFor: () => [],
    prepareProfileImage: async () => ({}),
    toast: noop,
    allowsAnimalTransition: () => true,
    uid: () => "animal-test",
    rememberBreed: noop,
    recordActivity: noop,
    saveState: () => true,
    renderCurrentView: noop,
    completeWorkflowTasks: noop,
    formatDate: (value) => String(value || ""),
    formatMoney: (value) => String(value || ""),
    detailField: html,
    navigate: noop,
    openPrintPedigreeForm: noop,
    openBirthCertificateForm: noop,
    openNewOwnerPackageForm: noop,
    ensureQrToolsReady: async () => true,
    getPedigreeCustomization: () => ({ generations: 3 }),
    getPedigreeDocumentContext: (config) => ({ config, branding: null })
  };
}

test("Animals/Profile domain has one extracted runtime owner", () => {
  assert.equal(extracted.VERSION, "1.8.3");
  assert.equal(typeof extracted.create, "function");
  assert.match(extractedSource, /root\.HerdHarborAnimalProfileRuntime = api/);
  assert.match(extractedSource, /function renderAnimals\(\)/);
  assert.match(extractedSource, /function renderAnimalResults\(\)/);
  assert.match(extractedSource, /function openAnimalForm\(id = "", defaults = \{\}\)/);
  assert.match(extractedSource, /function openAnimalDetail\(id\)/);
  assert.match(extractedSource, /function openAnimalQrCardForm\(/);
  assert.match(extractedSource, /function printAnimalQrCards\(/);
  assert.match(extractedSource, /function pedigreeRecordPreviewHtml\(/);
  assert.match(extractedSource, /HerdHarborAnimalDocuments\?\.centerHtml/);
  assert.match(extractedSource, /id="detail-birth-certificate">Create Birth Certificate<\/button>/);
  assert.match(extractedSource, /#detail-birth-certificate"\)\?\.addEventListener\("click", \(\) => deps\.openBirthCertificateForm\(id\)\)/);
  assert.match(extractedSource, /openBirthCertificate: \(\) => deps\.openBirthCertificateForm\(id\)/);
  assert.match(extractedSource, /openNewOwnerPackage: \(\) => deps\.openNewOwnerPackageForm\(id\)/);
});

test("composition runtime delegates animal behavior instead of retaining a second implementation", () => {
  assert.match(runtimeSource, /function animalProfileRuntime\(\)/);
  assert.match(runtimeSource, /HerdHarborAnimalProfileRuntime\?\.create/);
  assert.match(runtimeSource, /function renderAnimals\(\) \{\s*return animalProfileRuntime\(\)\.renderAnimals\(\);\s*\}/);
  assert.match(runtimeSource, /function openAnimalForm\(id = "", defaults = \{\}\) \{\s*return animalProfileRuntime\(\)\.openAnimalForm\(id, defaults\);\s*\}/);
  assert.match(runtimeSource, /function openAnimalDetail\(id\) \{\s*return animalProfileRuntime\(\)\.openAnimalDetail\(id\);\s*\}/);
  assert.match(runtimeSource, /function pedigreeRecordPreviewHtml\(subject, record = null\) \{\s*return animalProfileRuntime\(\)\.pedigreeRecordPreviewHtml\(subject, record\);\s*\}/);
  assert.doesNotMatch(runtimeSource, /let animalView =/);
  assert.doesNotMatch(runtimeSource, /let qrToolActionPending =/);
  assert.doesNotMatch(runtimeSource, /function renderAnimalResults\(/);
  assert.doesNotMatch(runtimeSource, /function animalCardHtml\(/);
  assert.doesNotMatch(runtimeSource, /function animalDeepLink\(/);
  assert.doesNotMatch(runtimeSource, /function animalQrSvg\(/);
  assert.doesNotMatch(runtimeSource, /function qrCardCandidates\(/);
  assert.doesNotMatch(runtimeSource, /function printAnimalQrCards\(/);
});

test("extracted runtime uses injected canonical state and creates no parallel persistence store", () => {
  assert.match(extractedSource, /const stateNow = \(\) => deps\.getState\(\) \|\| \{\}/);
  assert.match(extractedSource, /liveState\.animals\.push\(newAnimal\)/);
  assert.match(extractedSource, /liveState\.animals = previousAnimals\.filter/);
  assert.match(extractedSource, /liveState\.animals = previousAnimals;/);
  assert.match(extractedSource, /liveState\.activity = previousActivity;/);
  assert.match(extractedSource, /deps\.saveState\("Animal added\."\)/);
  assert.match(extractedSource, /deps\.saveState\("Animal updated\."\)/);
  assert.match(extractedSource, /deps\.saveState\("Animal deleted\."\)/);
  assert.doesNotMatch(extractedSource, /localStorage|sessionStorage|indexedDB|STORAGE_KEY|herdharbor_pre_alpha_v1/);
  assert.doesNotMatch(extractedSource, /commitState\(/);
  assert.match(extractedSource, /deps\.getPedigreeCustomization\(\)/);
  assert.match(extractedSource, /deps\.getPedigreeDocumentContext\(config\)/);
});

test("animal filter behavior remains search/species/sex/status compatible", () => {
  const state = {
    animals: [
      { id: "a1", name: "Daisy", species: "Rabbit", sex: "Female", status: "Active", breed: "Holland Lop", location: "A1" },
      { id: "a2", name: "Buckley", species: "Rabbit", sex: "Male", status: "Active", breed: "Holland Lop", location: "A2" },
      { id: "a3", name: "Maple", species: "Goat", sex: "Female", status: "Sold", breed: "Nigerian Dwarf", location: "Pasture" }
    ]
  };
  const api = extracted.create(stubDeps(state));
  assert.deepEqual(api.filterAnimals(state.animals, { search: "", species: "", sex: "", status: "Active" }).map((a) => a.id), ["a1", "a2"]);
  assert.deepEqual(api.filterAnimals(state.animals, { search: "daisy", species: "", sex: "", status: "" }).map((a) => a.id), ["a1"]);
  assert.deepEqual(api.filterAnimals(state.animals, { search: "holland", species: "Rabbit", sex: "Male", status: "Active" }).map((a) => a.id), ["a2"]);
  assert.deepEqual(api.filterAnimals(state.animals, { search: "pasture", species: "Goat", sex: "Female", status: "Sold" }).map((a) => a.id), ["a3"]);
});

test("animal create/edit/delete still pass through membership and integrity contracts", () => {
  assert.match(extractedSource, /deps\.allowsAnimalTransition\(liveState\.animals, nextAnimals\)/);
  assert.match(extractedSource, /const nextAnimals = \[\.\.\.\(liveState\.animals \|\| \[\]\), newAnimal\];\s*if \(!checkSharedIntegrity\(nextAnimals\) \|\| !deps\.allowsAnimalTransition\(liveState\.animals \|\| \[\], nextAnimals\)\) return;/);
  // The old destructive cascade is replaced by dependency-preserving deletion.
  assert.match(extractedSource, /canineLineage\?\.validateDeletion\?\.\(liveState\.animals \|\| \[\], id, liveState\)/);
  assert.match(extractedSource, /if \(!deps\.saveState\("Animal deleted\."\)\)/);
  assert.match(extractedSource, /liveState\.animals = previousAnimals;/);
  assert.doesNotMatch(extractedSource, /liveState\.health = .*record\.animalId !== id/);
  assert.doesNotMatch(extractedSource, /liveState\.pedigrees = .*record\.subjectAnimalId !== id/);
});

test("Phase 3 modern profile and shared animal-action router remain authoritative", () => {
  assert.match(flowSource, /function openAnimalProfile\(animalId,tab="overview",options=\{\}\)/);
  assert.match(flowSource, /HerdHarborAnimalActionRouter\?\.open\?\./);
  assert.match(flowSource, /#view-animal-profile/);
  assert.match(routerSource, /HerdHarborApp\?\.openAnimalEditor/);
  assert.match(routerSource, /HerdHarborApp\?\.openAnimalPedigreePrint/);
  assert.match(runtimeSource, /openAnimalEditor:\s*\(animalId\) => animalProfileRuntime\(\)\.openEditor\(animalId\)/);
  assert.match(runtimeSource, /openAnimalPedigreePrint:\s*\(animalId\) => animalProfileRuntime\(\)\.openPedigreePrint\(animalId\)/);
  assert.doesNotMatch(extractedSource, /function renderProfile\(|function profileHash\(|data-hh-p2-tab/);
});

test("shell loads and caches extracted runtime before application composition", () => {
  const html = read("index.html");
  const worker = read("service-worker.js");
  const domainIndex = html.indexOf("animal-profile-runtime-v1.8.3.js?v=7");
  const compositionIndex = html.indexOf("herdharbor-app-runtime.js?v=6");
  assert.ok(domainIndex >= 0 && compositionIndex > domainIndex);
  assert.match(worker, /\.\/animal-profile-runtime-v1\.8\.3\.js\?v=7/);
  assert.match(worker, /"\/animal-profile-runtime-v1\.8\.3\.js"/);
});

test("Phase 6B extraction remains compatible with formal v1.8.4 and does not activate normalized-sync authority", () => {
  assert.equal(packageJson.version, "2.0.4");
  const build = read("herdharbor-build.js");
  assert.match(build, /version:\s*"2\.0\.4"/);
  for (const asset of [
    "cloud-sync-cohort-gate-v1.8.3.js",
    "cloud-sync-reconciliation-v1.8.3.js",
    "cloud-sync-rollout-control-v1.8.3.js"
  ]) {
    assert.doesNotMatch(read("index.html"), new RegExp(asset.replace(/[.]/g, "\\.")));
  }
  assert.match(packageJson.scripts["test:v1.8.3"], /runtime-animal-profile-extraction-v1\.8\.3\.test\.cjs/);
});


test("animal photo save waits for pending preparation before reading form data", () => {
  assert.match(extractedSource, /let photoPreparationPromise = null;/);
  assert.match(extractedSource, /const preparation = \(async \(\) => \{/);
  assert.match(extractedSource, /photoPreparationPromise = preparation;/);
  assert.match(
    extractedSource,
    /addEventListener\("submit", async \(event\) => \{[\s\S]*if \(photoPreparationPromise\) \{[\s\S]*const prepared = await photoPreparationPromise;[\s\S]*if \(!prepared\) return;[\s\S]*new FormData\(form\)/
  );
});

test("clearing an animal photo invalidates stale in-flight photo preparation", () => {
  assert.match(extractedSource, /let photoPreparationToken = 0;/);
  assert.match(extractedSource, /const token = \+\+photoPreparationToken;/);
  assert.match(extractedSource, /if \(token !== photoPreparationToken\) return false;/);
  assert.match(extractedSource, /photoPreparationToken \+= 1;[\s\S]*photoPreparationPromise = null;[\s\S]*pendingPhotoData = "";/);
});


test("animal filtering skips search haystack work when search is empty", () => {
  const start = extractedSource.indexOf("    function filterAnimals(");
  const end = extractedSource.indexOf("\n    function animalCardHtml", start);
  assert.ok(start >= 0 && end > start);
  const body = extractedSource.slice(start, end);

  assert.match(body, /if \(!query\) return true;/);
  const fastPath = body.indexOf("if (!query) return true;");
  const haystack = body.indexOf("const haystack =", fastPath);
  assert.ok(haystack > fastPath, "animal search haystack must be created only for an actual query");
});

test("animal search still covers identity breed breeder location and color fields", () => {
  const state = {
    settings: { species: ["Rabbit"] },
    animals: [{
      id: "a1", name: "Daisy", tag: "T-22", earTagNumber: "44", earTagColor: "Blue",
      registrationNumber: "REG123", tattoo: "D44", breeder: "Bluegrass Farm",
      breed: "Holland Lop", location: "Barn A", color: "Harlequin",
      species: "Rabbit", sex: "Female", status: "Active"
    }]
  };
  const api = extracted.create(stubDeps(state));
  for (const search of ["daisy", "t-22", "44", "blue", "reg123", "d44", "bluegrass", "holland", "barn a", "harlequin"]) {
    assert.equal(api.filterAnimals(state.animals, { search, species: "", sex: "", status: "" }).length, 1, search);
  }
});

test("Add Animal opens without crashing when there are no cattle ear-tag fields mounted", () => {
  // Reproduces the 2.0.1 production regression: single-node $() returned null
  // and refreshCattleEarFields tried to call null.forEach() on form open.
  const state = { settings: { species: ["Rabbit", "Dog", "Cattle"] }, animals: [], activity: [] };
  const api = extracted.create(stubDeps(state));
  assert.equal(api.openAnimalForm(), true);
  assert.equal(state.animals.length, 0, "opening the form must not mutate records");
});

test("Add Animal handles all cattle ear-tag fields as a collection when species changes", () => {
  const state = { settings: { species: ["Rabbit", "Dog", "Cattle"] }, animals: [], activity: [] };
  const first = { hidden: false, classList: { toggle(name, hidden) { assert.equal(name, "hidden"); first.isHidden = hidden; } } };
  const second = { hidden: false, classList: { toggle(name, hidden) { assert.equal(name, "hidden"); second.isHidden = hidden; } } };
  const tagInputs = new Map([[first, { disabled: false }], [second, { disabled: false }]]);
  const handlers = {};
  const species = { value: "Rabbit", addEventListener(event, handler) { handlers[event] = handler; } };
  const deps = stubDeps(state);
  deps.$ = (selector, context) => {
    if (selector === '[name="species"]') return species;
    if (selector === "input") return tagInputs.get(context) || null;
    return null;
  };
  deps.$$ = (selector) => selector === ".cattle-ear-field" ? [first, second] : [];
  const api = extracted.create(deps);
  assert.equal(api.openAnimalForm(), true);
  assert.equal(first.hidden, true);
  assert.equal(second.hidden, true);
  assert.equal(tagInputs.get(first).disabled, true);
  assert.equal(tagInputs.get(second).disabled, true);
  assert.equal(typeof handlers.change, "function", "species selector must update the form");
  species.value = "Cattle";
  handlers.change();
  assert.equal(first.hidden, false);
  assert.equal(second.hidden, false);
  assert.equal(tagInputs.get(first).disabled, false);
  assert.equal(tagInputs.get(second).disabled, false);
  species.value = "Dog";
  handlers.change();
  assert.equal(first.hidden, true);
  assert.equal(second.hidden, true);
  assert.equal(tagInputs.get(first).disabled, true);
  assert.equal(tagInputs.get(second).disabled, true);
});

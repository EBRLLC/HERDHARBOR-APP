"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = name => fs.readFileSync(path.join(__dirname, "..", name), "utf8");
const source = read("animal-profile-runtime-v1.8.3.js");
const app = read("herdharbor-app-runtime.js");
const start = app.indexOf("  function captureAnimalDialogContext()");
const end = app.indexOf("  function animalProfileRuntime()", start);
assert.ok(start >= 0 && end > start);
const captureSource = app.slice(start, end);
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((r, j) => { resolve = r; reject = j; });
  return { promise, resolve, reject };
};
function harness(initial = []) {
  const A = { animals: structuredClone(initial), activity: [], settings: { species: ["Rabbit"] } };
  const B = { animals: [], activity: [], settings: { species: ["Rabbit"] } };
  let workspace = A, session = "A", epoch = 0, intent = 0, route = "animals", raw = "initial";
  let visible = false, nodes = {}, saves = 0, rendered = 0, accepted = true, nextId = 0;
  const toasts = [], pending = [];
  const node = (extra = {}) => ({
    isConnected: true, handlers: {}, disabled: false,
    addEventListener(type, fn) { this.handlers[type] = fn; },
    ...extra
  });
  function close() {
    for (const n of Object.values(nodes)) n.isConnected = false;
    nodes = {}; visible = false; intent++;
  }
  function openModal() {
    close(); visible = true;
    const submit = node();
    nodes = {
      "#animal-form": node({
        fields: { name: "New rabbit", species: "Rabbit", breed: "Mini Rex",
          askingPrice: "", birthWeight: "", birthWeightOunces: "", birthWeightUnit: "lb" },
        querySelector: sel => sel === 'button[type="submit"]' ? submit : null,
        submit
      }),
      "#animal-photo-file": node({ files: [] }),
      "#animal-photo-status": node(),
      "#animal-photo-preview": node(),
      "#use-default-animal-photo": node(),
      "#cancel-modal": node()
    };
  }
  const context = {
    get state() { return workspace; },
    get accountEpoch() { return epoch; },
    get dialogIntent() { return intent; },
    get lastSavedRaw() { return raw; },
    get currentRoute() { return route; },
    dialogIntentCurrent: token => token === intent,
    modalVisible: () => visible,
    window: { HerdHarborCloud: { getSession: () => ({ user: { id: session } }) } }
  };
  const capture = vm.runInNewContext(captureSource + ";captureAnimalDialogContext", context);
  const scope = {
    FormData: class { constructor(form) { this.fields = form.fields; } *[Symbol.iterator]() { yield* Object.entries(this.fields); } },
    HerdHarborCanineLineage: { validateMutation: () => ({ valid: true }) },
    HerdHarborBreedingIntegrity203: require("../breeding-integrity-v2.0.3.js")
  };
  vm.runInNewContext(source, scope);
  const noop = () => {}, html = () => "";
  const deps = {
    captureAnimalDialogContext: capture,
    getState: () => workspace, getCurrentRoute: () => route, scheduleUiWork: noop,
    $: s => nodes[s] || null, $$: () => [], esc: String, headerHtml: html,
    emptyState: html, animalVisualHtml: html, ageText: html, openPedigreeImport: noop,
    openModal, closeModal: close, field: html, selectField: html, breedComboboxField: html,
    selectAnimalField: html, textareaField: html, speciesIcon: html, breedOptionsFor: () => [],
    prepareProfileImage: () => { const d = deferred(); pending.push(d); return d.promise; },
    toast: msg => toasts.push(msg), allowsAnimalTransition: () => true,
    uid: () => "new-" + (++nextId), rememberBreed: noop,
    recordActivity: msg => workspace.activity.push(msg),
    saveState: () => { saves++; return accepted; }, renderCurrentView: () => rendered++,
    completeWorkflowTasks: noop, formatDate: html, formatMoney: html, detailField: html,
    navigate: noop, openPrintPedigreeForm: noop, openBirthCertificateForm: noop,
    openNewOwnerPackageForm: noop, ensureQrToolsReady: async () => true,
    getPedigreeCustomization: () => ({}), getPedigreeDocumentContext: () => ({})
  };
  const api = scope.HerdHarborAnimalProfileRuntime.create(deps);
  function photo() {
    const input = nodes["#animal-photo-file"];
    input.files = [{ name: "animal.jpg" }];
    input.handlers.change();
    return pending.at(-1);
  }
  function submit(form = nodes["#animal-form"]) {
    return form.handlers.submit({ preventDefault() {}, currentTarget: form });
  }
  function switchAccount(id, replace = true) {
    session = id; epoch++; intent++;
    if (replace) { close(); workspace = id === "A" ? A : B; }
  }
  return { A, B, api, photo, submit, close, switchAccount, toasts,
    get form() { return nodes["#animal-form"]; }, get saves() { return saves; },
    get rendered() { return rendered; }, setAccepted: v => { accepted = v; },
    routeChange: () => { route = "tasks"; intent++; },
    replaceState: () => { workspace = structuredClone(workspace); intent++; },
    changeRaw: () => { raw = "new"; },
    clearPhoto: () => nodes["#use-default-animal-photo"].handlers.click()
  };
}
const image = { dataUrl: "data:image/jpeg;base64,AA==", fileName: "animal.jpg" };
test("P07-F001 stale photo save cannot cross close, replacement, navigation or authentication boundaries", async () => {
  for (const cancel of [
    h => h.close(),
    h => h.api.openAnimalForm(),
    h => h.switchAccount("B"),
    h => { h.switchAccount("B"); h.switchAccount("A"); },
    h => { h.switchAccount("B", false); h.switchAccount("A", false); },
    h => h.routeChange(),
    h => h.replaceState(),
    h => h.changeRaw()
  ]) {
    for (const failure of [false, true]) {
      const h = harness(); h.api.openAnimalForm(); const d = h.photo();
      const save = h.submit(); cancel(h);
      failure ? d.reject(new Error("late photo")) : d.resolve(image);
      await save;
      assert.equal(h.saves, 0); assert.equal(h.rendered, 0);
      assert.equal(h.A.animals.length + h.B.animals.length, 0);
      assert.equal(h.A.activity.length + h.B.activity.length, 0);
      assert.deepEqual(h.toasts, []);
    }
  }
});
test("P07-F001 stale edit cannot change matching IDs in another workspace", async () => {
  const h = harness([{ id: "same", name: "Original", species: "Rabbit" }]);
  h.B.animals.push({ id: "same", name: "Other account", species: "Rabbit" });
  h.api.openAnimalForm("same"); const d = h.photo(); const save = h.submit();
  h.switchAccount("B"); d.resolve(image); await save;
  assert.equal(h.A.animals[0].name, "Original");
  assert.equal(h.B.animals[0].name, "Other account");
  assert.equal(h.saves, 0);
});
test("P07-F002 overlapping submissions persist exactly once and old handlers stay inert", async () => {
  const h = harness(); h.api.openAnimalForm(); const d = h.photo(), form = h.form;
  const first = h.submit(form); assert.equal(form.submit.disabled, true);
  const second = h.submit(form); d.resolve(image); await Promise.all([first, second]);
  await h.submit(form);
  assert.equal(h.saves, 1); assert.equal(h.rendered, 1);
  assert.equal(h.A.animals.length, 1); assert.equal(h.A.activity.length, 1);
  assert.equal(h.A.animals[0].photoData, image.dataUrl);
});
test("photo failure, replacement, and durable-save failure release the lock for a valid retry", async () => {
  const h = harness(); h.api.openAnimalForm();
  let d = h.photo(), save = h.submit(); d.reject(Error("bad photo")); await save;
  assert.equal(h.form.submit.disabled, false); assert.equal(h.saves, 0);
  d = h.photo(); save = h.submit(); const replacement = h.photo();
  d.resolve(image); await save;
  assert.equal(h.saves, 0); assert.equal(h.form.submit.disabled, false);
  replacement.resolve(image);
  h.setAccepted(false); await h.submit();
  assert.equal(h.saves, 1); assert.equal(h.A.animals.length, 0);
  assert.equal(h.A.activity.length, 0); assert.equal(h.form.submit.disabled, false);
  h.setAccepted(true); await h.submit();
  assert.equal(h.saves, 2); assert.equal(h.A.animals.length, 1);
});
test("normal photo-free save and intentional clear remain available", async () => {
  const h = harness(); h.api.openAnimalForm(); await h.submit();
  assert.equal(h.saves, 1); assert.equal(h.A.animals[0].photoData, "");
  h.api.openAnimalForm(); const d = h.photo(), save = h.submit();
  h.clearPhoto(); d.resolve(image); await save; assert.equal(h.saves, 1);
  await h.submit(); assert.equal(h.saves, 2); assert.equal(h.A.animals[1].photoData, "");
});

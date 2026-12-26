"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Runtime = require("../breeding-litter-runtime-v1.8.3.js");

function makeState(litterCount = 0) {
  return {
    animals: [
      { id: "dam", name: "Willow", species: "Rabbit", sex: "Female" },
      { id: "sire", name: "Atlas", species: "Rabbit", sex: "Male" }
    ],
    breedings: [],
    litters: Array.from({ length: litterCount }, (_, index) => ({
      id: `litter-${index + 1}`, damId: "dam", sireId: "sire", birthDate: `2026-09-${String(index + 1).padStart(2, "0")}`,
      bornAlive: 2, stillborn: 0, fosteredIn: 0, fosteredOut: 0, lostBeforeWeaning: 0, weaned: 0,
      offspringIds: []
    })),
    tasks: [],
    health: [],
    activity: []
  };
}

function baseDeps(state, overrides = {}) {
  const noop = () => {};
  const html = (title, description) => title ? `HEADER:${title}` : `EMPTY:${description || ""}`;
  return {
    getState: () => state,
    $: () => null,
    $$: () => [],
    esc: value => String(value ?? ""),
    headerHtml: html,
    statCard: html,
    emptyState: html,
    animalName: id => state.animals.find(animal => animal.id === id)?.name || "Unknown",
    formatDate: value => value || "—",
    daysFromNow: () => null,
    ensureSpreadsheetToolsReady: async () => ({}),
    openModal: noop,
    closeModal: noop,
    selectAnimalField: html,
    field: html,
    selectField: html,
    textareaField: html,
    todayISO: () => "2026-10-01",
    toast: noop,
    navigate: noop,
    uid: prefix => `${prefix}-new`,
    recordActivity: noop,
    saveState: () => true,
    renderCurrentView: noop,
    addDays: (date, days) => {
      const result = new Date(`${date}T12:00:00Z`);
      result.setUTCDate(result.getUTCDate() + Number(days));
      return result.toISOString().slice(0, 10);
    },
    allowsAnimalTransition: () => true,
    rememberBreed: noop,
    completeWorkflowTasks: noop,
    ...overrides
  };
}

for (const litterCount of [0, 1, 3]) {
  test(`Births/Litters renderer handles ${litterCount} litter record(s) using collection selectors`, () => {
    const state = makeState(litterCount);
    const view = { innerHTML: "" };
    const addButton = { addEventListener() {} };
    const selectors = [];
    const collections = [];
    const matches = (selector, count) => Array.from({ length: count }, (_, index) => ({
      dataset: selector.includes("edit") ? { editLitter: `litter-${index + 1}` } : { createOffspring: `litter-${index + 1}` },
      addEventListener() {}
    }));
    const api = Runtime.create(baseDeps(state, {
      $: selector => selector === "#view-litters" ? view : selector === "#add-litter" ? addButton : null,
      $$: (selector, parent) => {
        selectors.push(selector);
        assert.equal(parent, view);
        const result = matches(selector, state.litters.length);
        collections.push(result.length);
        return result;
      }
    }));

    assert.doesNotThrow(() => api.renderLitters());
    assert.match(view.innerHTML, /HEADER:Births and litters/);
    if (litterCount === 0) assert.match(view.innerHTML, /No births recorded/);
    else assert.equal((view.innerHTML.match(/class="animal-card"/g) || []).length, litterCount);
    assert.deepEqual(collections, Array(7).fill(litterCount));
    assert.deepEqual(selectors, [
      "[data-cavy-placement]", "[data-cavy-pup-care]", "[data-kitten-placement]", "[data-kitten-care]", "[data-rabbit-kit-growth]",
      "[data-edit-litter]", "[data-create-offspring]"
    ]);
  });
}

test("failed local persistence restores breeding, litter, task, and activity mutations", () => {
  const state = makeState(1);
  const initial = JSON.stringify(state);
  const errors = [];
  const api = Runtime.create(baseDeps(state, {
    saveState: () => false,
    toast: (message, kind) => errors.push({ message, kind })
  }));

  const saved = api.persistMutation("Should not report success", () => {
    state.breedings.push({ id: "b-new" });
    state.litters[0].breedingId = "b-new";
    state.tasks.push({ id: "task-new" });
    state.activity.push({ id: "activity-new" });
  });

  assert.equal(saved, false);
  assert.equal(JSON.stringify(state), initial);
  assert.deepEqual(errors, [], "saveState owns the local durability error message; transaction emits no success toast");
});

test("failed mutation preparation restores state if a dependent helper throws", () => {
  const state = makeState(1);
  const initial = JSON.stringify(state);
  const errors = [];
  const api = Runtime.create(baseDeps(state, { toast: (message, kind) => errors.push({ message, kind }) }));

  const saved = api.persistMutation("Not saved", () => {
    state.litters[0].bornAlive = 99;
    throw new Error("injected mutation failure");
  });

  assert.equal(saved, false);
  assert.equal(JSON.stringify(state), initial);
  assert.equal(errors[0].kind, "error");
});

test("legacy generic workflow does not assign an exact canine due date from mating date alone", () => {
  const state = makeState();
  state.animals = [
    { id: "dam", name: "Willow", species: "Dog", sex: "Female" },
    { id: "sire", name: "Atlas", species: "Dog", sex: "Male" }
  ];
  const api = Runtime.create(baseDeps(state));
  assert.equal(api.breedingSchedule("dam", "2026-10-01").rule, null);
  assert.equal(api.breedingSchedule("dam", "2026-10-01").dueDate, "");
  const priorPlanner = global.HerdHarborBreedingSchedule203;
  try {
    global.HerdHarborBreedingSchedule203 = require("../breeding-scheduling-v2.0.3.js");
    const planned = api.breedingSchedule("dam", "2026-10-01");
    assert.equal(planned.rule, null, "loaded shared scheduler must not bypass canine evidence rules");
    assert.equal(planned.dueDate, "");
  } finally {
    if (priorPlanner === undefined) delete global.HerdHarborBreedingSchedule203;
    else global.HerdHarborBreedingSchedule203 = priorPlanner;
  }
  assert.ok(Runtime.GESTATION_RULES.Rabbit, "established rabbit timing remains unchanged");
  const importer = fs.readFileSync(path.join(__dirname, "..", "spreadsheet-import.js"), "utf8");
  assert.doesNotMatch(importer, /gestationDays\s*=\s*\{[^}]*Dog\s*:/);
});

test("all breeding/litter CRUD and puppy generation paths use the transactional persistence boundary", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "breeding-litter-runtime-v1.8.3.js"), "utf8");
  assert.equal((source.match(/persistMutation\(/g) || []).length, 13,
    "Original CRUD and all species care/generation operations must preserve transactions.");
  for (const pattern of [
    /persistMutation\("Rabbit kit growth measurement saved\."/,
    /persistMutation\("Kitten observation saved\."/,
    /persistMutation\("Cavy pup record saved\."/
  ]) assert.match(source, pattern);
  const start = source.indexOf("    function renderLitters() {");
  const end = source.indexOf("\n    function openLitterForm", start);
  const renderer = source.slice(start, end);
  assert.doesNotMatch(renderer, /(?<!\$)\$\s*\('\[data-(?:edit-litter|create-offspring)\]'/);
  assert.match(renderer, /\$\$\('\[data-edit-litter\]'/);
  assert.match(renderer, /\$\$\('\[data-create-offspring\]'/);
});

for (const kind of ["breeding", "litter"]) {
  test(`retrying an existing ${kind} after a rejected write saves the live record and reminder`, () => {
    const state = makeState(1);
    const dam = state.animals[0], sire = state.animals[1];
    state.breedings.push({ id: "breeding-1", femaleId: dam.id, maleId: sire.id, notes: "original" });
    state.litters[0].notes = "original";
    const record = kind === "breeding" ? () => state.breedings[0] : () => state.litters[0];
    const nodes = new Map();
    const $ = selector => {
      if (!nodes.has(selector)) nodes.set(selector, {
        value: "",
        addEventListener(type, handler) { this[type] = handler; }
      });
      return nodes.get(selector);
    };
    const persisted = [];
    let attempts = 0, closed = 0;
    const api = Runtime.create(baseDeps(state, {
      $,
      saveState: () => {
        if (++attempts === 1) return false;
        persisted.push(structuredClone(state));
        return true;
      },
      closeModal: () => { closed++; }
    }));
    if (kind === "breeding") api.openBreedingForm(record().id);
    else api.openLitterForm(record().id);
    const form = $(`#${kind}-form`);
    const data = kind === "breeding"
      ? { femaleId: dam.id, maleId: sire.id, dueDate: "2026-11-01", notes: "corrected", status: "Bred" }
      : { damId: dam.id, sireId: sire.id, breedingId: "", bornAlive: "2", expectedWeanDate: "2026-11-01", notes: "corrected" };
    const OriginalFormData = global.FormData;
    try {
      global.FormData = class {
        constructor(target) { assert.equal(target, form); }
        *[Symbol.iterator]() { yield* Object.entries(data); }
      };
      const submit = () => form.submit({ currentTarget: form, preventDefault() {} });
      submit();
      assert.equal(record().notes, "original");
      assert.equal(closed, 0);
      assert.equal(state.tasks.length, 0);
      submit();
      assert.equal(record().notes, "corrected");
      assert.equal(closed, 1);
      assert.equal(persisted[0][kind === "breeding" ? "breedings" : "litters"][0].notes, "corrected");
      const reminder = persisted[0].tasks.find(row => row.sourceRecordId === record().id);
      assert.equal(reminder?.dueDate, "2026-11-01");
    } finally {
      global.FormData = OriginalFormData;
    }
  });
}

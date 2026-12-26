"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const taskSource = read("task-runtime-v1.8.3.js");
const appSource = read("herdharbor-app-runtime.js");
const packageJson = JSON.parse(read("package.json"));
const TaskRuntime = require(path.join(root, "task-runtime-v1.8.3.js"));

function addDays(dateString, days) {
  const date = new Date(dateString + "T12:00:00");
  date.setDate(date.getDate() + Number(days));
  return date.toISOString().slice(0, 10);
}

function createApi(state, today = "2026-09-21", overrides = {}) {
  const noop = () => {};
  const html = () => "";
  return TaskRuntime.create({
    getState: () => state,
    getCurrentRoute: () => "tasks",
    $: () => null,
    $$: () => [],
    esc: (value) => String(value ?? ""),
    headerHtml: html,
    statCard: html,
    emptyState: html,
    animalName: (id) => state.animals?.find((a) => a.id === id)?.name || "Unknown",
    formatDate: (value) => String(value || ""),
    daysFromNow: (date) => Math.round((new Date(date + "T12:00:00") - new Date(today + "T12:00:00")) / 86400000),
    scheduleUiWork: (_key, work) => work?.(),
    openModal: noop,
    closeModal: noop,
    field: html,
    selectField: html,
    selectAnimalField: html,
    textareaField: html,
    todayISO: () => today,
    addDays,
    uid: (prefix) => prefix + "-test",
    recordActivity: noop,
    saveState: () => true,
    renderCurrentView: noop,
    ...overrides
  });
}

test("Task domain has one extracted runtime owner", () => {
  assert.equal(TaskRuntime.VERSION, "1.8.3");
  assert.deepEqual(TaskRuntime.TASK_RECURRENCE_OPTIONS, ["None", "Daily", "Weekly", "Every 2 weeks", "Monthly", "Custom"]);
  assert.match(taskSource, /root\.HerdHarborTaskRuntime = api/);
  assert.match(taskSource, /function ensureNextRecurringTask\(/);
  assert.match(taskSource, /function setTaskCompleted\(/);
  assert.match(taskSource, /function renderTasks\(/);
  assert.match(taskSource, /function openTaskForm\(/);
});

test("composition runtime delegates task behavior while preserving dashboard callers", () => {
  assert.match(appSource, /HerdHarborTaskRuntime\?\.create/);
  assert.match(appSource, /function setTaskCompleted\(task, completed, now = new Date\(\)\.toISOString\(\)\) \{\s*return taskRuntime\(\)\.setTaskCompleted/);
  assert.match(appSource, /function taskSort\(left, right\) \{\s*return taskRuntime\(\)\.taskSort/);
  assert.match(appSource, /function taskRecurrenceLabel\(task = \{\}\) \{\s*return taskRuntime\(\)\.taskRecurrenceLabel/);
  assert.match(appSource, /function renderTasks\(\) \{\s*return taskRuntime\(\)\.renderTasks\(\)/);
  assert.match(appSource, /function openTaskForm\(id = ""\) \{\s*return taskRuntime\(\)\.openTaskForm\(id\)/);
  assert.match(appSource, /taskRuntime\(\)\.setFilterStatus\("Today"\)/);
  assert.doesNotMatch(appSource, /let taskView =/);
  assert.doesNotMatch(appSource, /id="task-status-filter"/);
  assert.doesNotMatch(appSource, /function renderTaskResults\(\)[\s\S]{0,300}matching task/);
});

test("canonical task state remains the only task state owner", () => {
  assert.match(taskSource, /const stateNow = \(\) => deps\.getState\(\) \|\| \{\}/);
  assert.match(taskSource, /stateNow\(\)\.tasks\.push\(next\)/);
  assert.match(taskSource, /stateNow\(\)\.tasks\.push\(savedTask\)/);
  assert.match(taskSource, /stateNow\(\)\.tasks = stateNow\(\)\.tasks\.filter/);
  assert.doesNotMatch(taskSource, /localStorage|sessionStorage|indexedDB|STORAGE_KEY/);
  assert.doesNotMatch(taskSource, /HerdHarborCloud|cloud-sync-|Supabase|supabase/);
});

test("recurring completion creates exactly one deterministic next occurrence", () => {
  const task = {
    id: "task-feed",
    title: "Feed rabbits",
    category: "Feeding",
    dueDate: "2026-09-21",
    recurrence: "Daily",
    completed: false
  };
  const state = { tasks: [task], animals: [] };
  const api = createApi(state);
  const next = api.setTaskCompleted(task, true, "2026-09-21T15:00:00.000Z");
  assert.equal(next.id, "task_occurrence_task-feed_20260922");
  assert.equal(next.dueDate, "2026-09-22");
  assert.equal(next.generatedFromTaskId, "task-feed");
  assert.equal(next.seriesId, "task-feed");
  assert.equal(state.tasks.length, 2);
  api.setTaskCompleted(task, true, "2026-09-21T15:01:00.000Z");
  assert.equal(state.tasks.length, 2);
});

test("monthly recurrence preserves month-end anchor including leap years", () => {
  const api = createApi({ tasks: [], animals: [] });
  assert.equal(api.taskNextDueDate({ dueDate: "2026-01-31", recurrence: "Monthly" }), "2026-02-28");
  assert.equal(api.taskNextDueDate({ dueDate: "2026-02-28", recurrence: "Monthly", recurrenceAnchorDay: 31 }), "2026-03-31");
  assert.equal(api.taskNextDueDate({ dueDate: "2028-01-31", recurrence: "Monthly" }), "2028-02-29");
});

test("Today filter keeps overdue work visible and supports animal/search filtering", () => {
  const state = {
    animals: [{ id: "a1", name: "Daisy" }],
    tasks: [
      { id: "late", title: "Clean pen", category: "Cleaning", dueDate: "2026-09-20", completed: false },
      { id: "today", title: "Weigh Daisy", category: "Health", dueDate: "2026-09-21", animalId: "a1", completed: false },
      { id: "future", title: "Trim nails", category: "Health", dueDate: "2026-09-22", animalId: "a1", completed: false },
      { id: "done", title: "Feed", category: "Feeding", dueDate: "2026-09-21", completed: true }
    ]
  };
  const api = createApi(state);
  assert.deepEqual(api.filterTasks(state.tasks, { status: "Today", category: "", animalId: "", search: "" }).map(t => t.id), ["late", "today"]);
  assert.deepEqual(api.filterTasks(state.tasks, { status: "Upcoming", category: "", animalId: "a1", search: "daisy" }).map(t => t.id), ["future"]);
  assert.deepEqual(api.filterTasks(state.tasks, { status: "Completed", category: "", animalId: "", search: "" }).map(t => t.id), ["done"]);
});

test("existing breeding and birth reminder producers remain outside Task runtime", () => {
  const breeding = read("breeding-litter-runtime-v1.8.3.js");
  assert.match(breeding, /function syncBreedingReminders\(/);
  assert.match(breeding, /function syncBirthReminder\(/);
  assert.match(breeding, /stateNow\(\)\.tasks/);
  assert.doesNotMatch(taskSource, /function syncBreedingReminders\(|function syncBirthReminder\(/);
});

test("shell loads and caches Task runtime before application composition", () => {
  const html = read("index.html");
  const worker = read("service-worker.js");
  const health = html.indexOf("health-runtime-v1.8.3.js?v=1");
  const task = html.indexOf("task-runtime-v1.8.3.js?v=2");
  const composition = html.indexOf("herdharbor-app-runtime.js?v=6");
  assert.ok(health >= 0 && task > health && composition > task);
  assert.match(worker, /\.\/task-runtime-v1\.8\.3\.js\?v=2/);
  assert.match(worker, /"\/task-runtime-v1\.8\.3\.js"/);
});

test("Phase 6E extraction remains compatible with formal v2.0.0 and changes no normalized-sync authority", () => {
  assert.equal(packageJson.version, "2.0.5");
  assert.match(read("herdharbor-build.js"), /version:\s*"2\.0\.5"/);
  assert.match(packageJson.scripts["test:v1.8.3"], /runtime-task-extraction-v1\.8\.3\.test\.cjs/);
  for (const asset of [
    "cloud-sync-cohort-gate-v1.8.3.js",
    "cloud-sync-reconciliation-v1.8.3.js",
    "cloud-sync-rollout-control-v1.8.3.js"
  ]) assert.doesNotMatch(read("index.html"), new RegExp(asset.replace(/[.]/g, "\\.")));
});





test("task filtering skips search-only formatting when the search box is empty", () => {
  const start = taskSource.indexOf("    function filterTasks(");
  const end = taskSource.indexOf("\n    function taskStatusMeta", start);
  assert.ok(start >= 0 && end > start);
  const body = taskSource.slice(start, end);

  assert.match(body, /const animalNames = query[\s\S]*new Map/);
  assert.match(body, /if \(!query\) return true;/);
  const queryFastPath = body.indexOf("if (!query) return true;");
  const haystack = body.indexOf("const haystack =", queryFastPath);
  assert.ok(haystack > queryFastPath, "search haystack is created only after the empty-query fast path");
  assert.match(body, /animalNames\.get\(task\.animalId\)/);
  assert.doesNotMatch(body, /task\.animalId \? animalName\(task\.animalId\)/);
});

test("task search still matches title, notes, category, animal name and recurrence", () => {
  const state = {
    animals: [{ id: "a1", name: "Daisy" }],
    tasks: [{
      id: "t1",
      title: "Check nest box",
      notes: "Morning round",
      category: "Breeding",
      dueDate: "2026-09-21",
      animalId: "a1",
      recurrence: "Weekly",
      completed: false
    }]
  };
  const api = createApi(state);

  for (const search of ["nest", "morning", "breeding", "daisy", "weekly"]) {
    const rows = api.filterTasks(state.tasks, {
      status: "Today",
      category: "",
      animalId: "",
      search
    });
    assert.deepEqual(rows.map((task) => task.id), ["t1"], search);
  }
});


test("rapid task toggles save durably before debouncing the expensive task-page render", () => {
  const toggleIndex = taskSource.indexOf('$$("[data-toggle-task]"');
  const saveIndex = taskSource.indexOf("saveState(message);", toggleIndex);
  const scheduleIndex = taskSource.indexOf("scheduleTaskToggleRender();", toggleIndex);

  assert.ok(toggleIndex >= 0, "task toggle handler must exist");
  assert.ok(saveIndex > toggleIndex, "task toggle must persist the state");
  assert.ok(scheduleIndex > saveIndex, "render batching must happen only after the durable save");
  assert.doesNotMatch(
    taskSource.slice(saveIndex, scheduleIndex),
    /renderTasks\(\)/,
    "task toggle must not synchronously rebuild the entire task page after each save"
  );

  const helperStart = taskSource.indexOf("function scheduleTaskToggleRender()");
  const helperEnd = taskSource.indexOf("\n    function renderTasks()", helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart);
  const helper = taskSource.slice(helperStart, helperEnd);
  assert.match(helper, /clearTimeout\(taskToggleRenderTimer\)/);
  assert.match(helper, /setTimeout\(\(\) => \{/);
  assert.match(helper, /\}, 120\)/);
  assert.match(helper, /if \(getCurrentRoute\(\) === "tasks"\) renderTasks\(\)/);
});


test("dashboard summarizes tasks and breedings in single passes", () => {
  const start = appSource.indexOf("  function renderDashboard()");
  const end = appSource.indexOf("\n  function ", start + 30);
  assert.ok(start >= 0 && end > start);
  const body = appSource.slice(start, end);

  assert.match(body, /for \(const task of state\.tasks\)/);
  assert.match(body, /for \(const breeding of state\.breedings\)/);
  assert.doesNotMatch(body, /state\.tasks\.filter\(/);
  assert.doesNotMatch(body, /state\.breedings\.filter\(/);
  assert.match(body, /task\.dueDate === today/);
  assert.match(body, /task\.dueDate && task\.dueDate < today/);
  assert.match(body, /task\.dueDate && task\.dueDate <= today/);
  assert.match(body, /task\.dueDate > today/);
  assert.match(body, /daysUntilDue >= 0 && daysUntilDue <= 14/);
  assert.match(body, /todaysWorkCandidates\.sort\(taskSort\)\.slice\(0, 6\)/);
  assert.match(body, /upcomingCandidates[\s\S]*\.slice\(0, 6\)/);
});


test("failed recurring task form save restores tasks and activity, keeps form open, and retries once", () => {
  const state={tasks:[{id:"t1",title:"Feed",category:"Feeding",dueDate:"2026-09-21",recurrence:"Daily",completed:false}],animals:[],activity:[]};
  const before=structuredClone(state);
  const handlers={};
  const node={addEventListener(){}};
  const form={addEventListener(type,fn){handlers[type]=fn;}};
  const recurrence={value:"Daily",addEventListener(){}};
  const interval={classList:{toggle(){}}};
  let durable=false,closed=0,rendered=0;
  const api=createApi(state,"2026-09-21",{
    $: selector => ({"#task-form":form,"#cancel-modal":node,"#task-custom-interval":interval,'[name="recurrence"]':recurrence,'[name="recurrenceDays"]':node})[selector] || null,
    saveState:()=>durable,
    recordActivity:text=>state.activity.push({text}),
    closeModal:()=>closed++,
    renderCurrentView:()=>rendered++
  });
  const fields={title:"Feed updated",category:"Feeding",dueDate:"2026-09-21",recurrence:"Daily",completed:"true"};
  const originalFormData=global.FormData;
  try{
    global.FormData=class{
      *[Symbol.iterator](){yield* Object.entries(fields);}
      get(key){return fields[key];}
    };
    api.openTaskForm("t1");
    const event={preventDefault(){},currentTarget:form};
    handlers.submit(event);
    assert.deepEqual(state,before);
    assert.equal(closed,0);
    assert.equal(rendered,0);
    durable=true;
    handlers.submit(event);
    assert.equal(state.tasks[0].title,"Feed updated");
    assert.equal(state.tasks[0].completed,true);
    assert.equal(state.tasks.length,2);
    const completedDate=state.tasks[0].completedAt.slice(0,10);
    const anchor=completedDate>state.tasks[0].dueDate?completedDate:state.tasks[0].dueDate;
    assert.equal(state.tasks[1].dueDate,addDays(anchor,1));
    assert.equal(state.activity.length,1);
    assert.equal(closed,1);
    assert.equal(rendered,1);
  }finally{global.FormData=originalFormData;}
});


test("manual task completion clears a prior automatic closure marker",()=>{
  const task={id:"review",title:"Review litter",dueDate:"2026-09-21",completed:true,completionReason:"workflow_reminder_removed"};
  const api=createApi({tasks:[task],animals:[]});
  api.setTaskCompleted(task,false,"2026-09-21T12:00:00Z");
  assert.equal(task.completionReason,undefined);
  api.setTaskCompleted(task,true,"2026-09-21T12:00:01Z");
  assert.equal(task.completed,true);
  assert.equal(task.completionReason,undefined);
});


test("task animal links open existing profiles and ignore missing or stale records",()=>{
  let state={animals:[{id:"a1",name:"Daisy"}],tasks:[{id:"t1",title:"Feed",animalId:"a1",dueDate:"2026-09-21"},{id:"t2",title:"Review",animalId:"gone",dueDate:"2026-09-21"}]};
  const view={},opened=[];let handler,editHandler;const button={dataset:{taskAnimal:"a1"},addEventListener(type,fn){handler=fn;}};
  const editButton={dataset:{editTask:"t1"},addEventListener(type,fn){editHandler=fn;}};
  const api=createApi(state,"2026-09-21",{getState:()=>state,$:s=>s==="#task-results"?view:null,$$:s=>s==="[data-task-animal]"?[button]:s==="[data-edit-task]"?[editButton]:[],openAnimalDetail:id=>opened.push(id)});
  api.renderTaskResults();assert.match(view.innerHTML,/data-task-animal="a1"/);assert.doesNotMatch(view.innerHTML,/data-task-animal="gone"/);
  assert.equal(typeof editHandler,"function","existing edit action remains bound");
  handler();assert.deepEqual(opened,["a1"]);
  state.animals=[];handler();assert.equal(opened.length,1);
  state={...state,animals:[{id:"a1",name:"Other"}]};handler();assert.equal(opened.length,1);
});

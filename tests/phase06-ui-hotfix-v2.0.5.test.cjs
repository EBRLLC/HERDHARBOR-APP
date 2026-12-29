"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const read=name=>fs.readFileSync(path.join(__dirname,"..",name),"utf8");
const app=read("herdharbor-app-runtime.js"), animals=read("animal-profile-runtime-v1.8.3.js"),
  tasks=read("task-runtime-v1.8.3.js"), worker=read("service-worker.js");
function slice(src,start,end){
 const i=src.indexOf(start),j=src.indexOf(end,i+start.length);
 assert.ok(i>=0&&j>i,"missing source section "+start);
 return src.slice(i,j);
}
function cls(...names){
 const set=new Set(names);
 return {contains:k=>set.has(k),add:k=>set.add(k),remove:k=>set.delete(k),
 toggle(k,force){const v=force===undefined?!set.has(k):force;if(v)set.add(k);else set.delete(k);return v;}};
}
const classification=slice(app,"  const coreRoutes =","  const requestedRoute =");
const navigation=slice(app,"  function observeExternalRoute(","  function renderCurrentView(");
function routeHarness(){
 const routes=["dashboard","analytics","animals","pedigrees","breeding","litters","health","symptoms","tasks","budget","sales","settings","admin"];
 const views=routes.map(route=>({route,classList:cls(route==="dashboard"?"active":"")}));
 const navs=routes.map(route=>({dataset:{route},classList:cls(route==="dashboard"?"active":"")}));
 const renders=[],history=[],toasts=[],doc={documentElement:{classList:cls()}};
 let visible=false,discard=true,closeAttempts=0;
 const location={hash:"#dashboard"};
 const window={location,history:{state:null,replaceState(_s,_t,h){history.push(["replace",h]);location.hash=h;}},HerdHarborMembership:{canAccessAdmin:()=>false}};
 const sidebar={classList:cls()},subtitle={};
 const ctx={document:doc,window,state:{profile:{}},invalidateDialogIntent:()=>{},toast:m=>toasts.push(m),
 modalVisible:()=>visible,closeModal:()=>{closeAttempts++;if(!discard)return false;visible=false;return true;},
 $:selector=>selector==="#sidebar"?sidebar:selector==="#page-subtitle"?subtitle:views.find(v=>selector==="#view-"+v.route),
 $$:selector=>selector===".view"?views:navs};
 const api=vm.runInNewContext(classification+"let currentRoute='dashboard',lazyRenderRequest=0;function renderCurrentView(){renders.push(currentRoute);}\n"+navigation+"\n({navigate,reconcileLocation,beforeHistoryRoute,route:()=>currentRoute,request:()=>lazyRenderRequest,classifyRoute})",{...ctx,renders});
 return {api,views,location,window,renders,history,toasts,doc,
 modal:(open,allow)=>{visible=open;discard=allow;},visible:()=>visible,closeAttempts:()=>closeAttempts};
}
test("F002 core routes, invalid fallback, and Back/Forward use one transition",()=>{
 const h=routeHarness();
 for(const route of ["analytics","animals","pedigrees","breeding","litters","health","symptoms","tasks","budget","sales","settings","dashboard"]){
   h.location.hash="#"+route;h.api.reconcileLocation();
   assert.equal(h.api.route(),route);assert.equal(h.views.filter(v=>v.classList.contains("active")).length,1);
 }
 h.location.hash="#animals";h.api.reconcileLocation();const count=h.renders.length;
 h.api.reconcileLocation();h.api.navigate("animals");
 assert.equal(h.renders.length,count);
 h.location.hash="#tasks";h.api.reconcileLocation();assert.equal(h.api.route(),"tasks");
 h.location.hash="#animals";h.api.reconcileLocation();assert.equal(h.api.route(),"animals");
 h.api.navigate("missing");assert.equal(h.api.route(),"dashboard");assert.equal(h.location.hash,"#dashboard");
 h.location.hash="#admin";h.api.reconcileLocation();assert.equal(h.api.route(),"dashboard");assert.equal(h.location.hash,"#dashboard");
 assert.equal(h.history.at(-1)[0],"replace");
});
test("F002 external routes and recovery fragments are preserved; locked history is ignored",()=>{
 const h=routeHarness();
 for(const hash of ["#animal/a1/health","#shows","#standards","#access_token=test&type=recovery","#type=recovery","#error_description=failed"]){
   h.location.hash=hash;h.api.reconcileLocation();assert.equal(h.location.hash,hash);
 }
 h.doc.documentElement.classList.add("hh-auth-locked");
 h.location.hash="#animals";const before=h.api.route();h.api.reconcileLocation();assert.equal(h.api.route(),before);
 assert.match(read("flow-phase2-v1.8.2.js"),/herdharbor:external-route/);
 assert.match(read("shows-v1.6.1.js"),/herdharbor:external-route/);
 assert.match(read("standards-ui-v1.7.0.js"),/herdharbor:external-route/);
});
test("F002 history transition closes a pristine modal or restores URL when dirty dismissal is rejected",()=>{
 const h=routeHarness();h.modal(true,false);h.location.hash="#animals";h.api.reconcileLocation();
 assert.equal(h.api.route(),"dashboard");assert.equal(h.location.hash,"#dashboard");assert.equal(h.visible(),true);
 h.location.hash="#shows";h.api.reconcileLocation();assert.equal(h.location.hash,"#dashboard");assert.equal(h.visible(),true);
 h.modal(true,true);h.location.hash="#animals";h.api.reconcileLocation();
 assert.equal(h.api.route(),"animals");assert.equal(h.visible(),false);assert.equal(h.closeAttempts(),3);
});
function deferred(){let resolve,reject;const promise=new Promise((r,j)=>{resolve=r;reject=j});return {promise,resolve,reject};}
test("F002 lazy completion cannot render after route leaves",async()=>{
 const src=slice(app,"  function renderLazyRoute(","  function ensureAnalyticsRuntime("), d=deferred();
 let renders=0;
 const api=vm.runInNewContext("let accountEpoch=0,lazyRenderRequest=0,currentRoute='analytics';"+src+";({start:()=>renderLazyRoute('analytics','Analytics',()=>pending,render),leave:()=>{currentRoute='tasks';lazyRenderRequest++;}})",
 {pending:d.promise,render:()=>renders++,$:()=>({innerHTML:""}),lazyRouteLoadingMarkup:()=>"",console});
 api.start();api.leave();d.resolve();await d.promise;await Promise.resolve();assert.equal(renders,0);
});
function pedigreeHarness(){
 const record=slice(app,"  async function openPedigreeRecord(id)","  async function deletePedigreeRecord(");
 const intent=slice(app,"  let dialogIntent =","  let symptomView");
 const pending={p1:deferred(),p2:deferred()},opens=[],toasts=[];
 const state={pedigrees:["p1","p2"].map((id,i)=>({id,subjectAnimalId:"a"+i,attachmentStored:true,ancestorIds:{},fileName:"A.pdf"})),animals:[{id:"a0",name:"A"},{id:"a1",name:"B"}]};
 const dummy={addEventListener(){},classList:{add(){}}};
 const ctx={state,window:{},PEDIGREE_SLOTS:[],getPedigreeAttachment:id=>pending[id].promise,
  openModal:title=>opens.push(title),esc:String,detailField:()=>"",pedigreeRecordPreviewHtml:()=>"",
  $:()=>dummy,closeModal:()=>{},openPrintPedigreeForm:()=>{},openAnimalDetail:()=>{},toast:m=>toasts.push(m)};
 const api=vm.runInNewContext(intent+"let accountEpoch=0,lastSavedRaw='same';"+record+";({openPedigreeRecord,invalidateDialogIntent,account:()=>{accountEpoch++;invalidateDialogIntent();}})",ctx);
 return {api,pending,opens,toasts};
}
test("F003 reverse completion only opens latest pedigree",async()=>{
 const h=pedigreeHarness(), a=h.api.openPedigreeRecord("p1"),b=h.api.openPedigreeRecord("p2");
 h.pending.p2.resolve({dataUrl:"data:image/png;base64,AA=="});await b;
 h.pending.p1.resolve(null);await a;assert.deepEqual(h.opens,["B"]);
});
test("F003 intent cancellation and account epoch prevent stale opens and stale failures",async()=>{
 for(const reason of ["new editor","close","route","A-B-A","replacement"]){
  const h=pedigreeHarness(),a=h.api.openPedigreeRecord("p1");
  if(reason==="A-B-A"){h.api.account();h.api.account();}else h.api.invalidateDialogIntent();
  h.pending.p1.reject(Error("late"));await a;assert.deepEqual(h.opens,[]);assert.deepEqual(h.toasts,[]);
 }
 const h=pedigreeHarness(),a=h.api.openPedigreeRecord("p1");h.pending.p1.resolve(null);await a;assert.deepEqual(h.opens,["A"]);
 const w=pedigreeHarness(),b=w.api.openPedigreeRecord("p1");w.api.invalidateDialogIntent("workspace");w.pending.p1.resolve(null);await b;
 assert.deepEqual(w.opens,[]);assert.equal(w.toasts.length,1);assert.match(w.toasts[0],/Records changed/);
 const later=pedigreeHarness(),c=later.api.openPedigreeRecord("p1");later.api.invalidateDialogIntent("workspace");later.api.invalidateDialogIntent();later.pending.p1.reject(Error("late"));await c;assert.deepEqual(later.toasts,[]);
});
test("F003 deferred feedback success or failure is silent after superseding intent",async()=>{
 const src=slice(app,"  function openFeedbackForm()","  let voiceAssistedEntryInstance");
 for(const failure of [false,true]){
   const d=deferred(),opens=[],toasts=[];
   const api=vm.runInNewContext(slice(app,"  let dialogIntent =","  let symptomView")+"let accountEpoch=0,lastSavedRaw='raw';const state={};"+src+";({openFeedbackForm,cancel:()=>invalidateDialogIntent()})",
   {window:{},ensureSettingsRuntimeLoaded:()=>d.promise,settingsRuntime:()=>({openFeedbackForm:()=>opens.push(1)}),toast:t=>toasts.push(t),console});
   api.openFeedbackForm();api.cancel();failure?d.reject(Error("late")):d.resolve();await d.promise.catch(()=>{});await Promise.resolve();await Promise.resolve();
   assert.equal(opens.length+toasts.length,0);
 }
 assert.match(app,/const intent=beginDialogIntent\(\);[\s\S]{0,1000}openedState/);
 const importer=slice(app,"  async function openPedigreeImport(","    let currentStep");
 assert.ok(importer.indexOf("if(!dialogRequestCurrent(intent,sameWorkspace()))return;")>importer.indexOf("await getPedigreeAttachment"));
});
test("F004 shared avatar is an absolute print-safe URL and precached, bounded list stays small",()=>{
 const image=slice(app,"  function greatPyreneesOutline()","  function defaultHerdHarborLogo()");
 const funcs=vm.runInNewContext(image+";({animalVisualHtml,speciesIcon})",{URL,document:{baseURI:"https://example.test/app/index.html"},window:{},esc:String});
 assert.match(funcs.speciesIcon("Dog"),/https:\/\/example\.test\/app\/great-pyrenees-avatar-v1\.png/);
 assert.doesNotMatch(funcs.speciesIcon("Dog"),/base64/);
 assert.match(worker,/const REQUIRED_SHELL = \[\s*"\.\/great-pyrenees-avatar-v1\.png"/);
 const png=fs.readFileSync(path.join(__dirname,"..","great-pyrenees-avatar-v1.png"));
 assert.equal(png.subarray(0,8).toString("hex"),"89504e470d0a1a0a");
 const filter=slice(animals,"    function filterAnimals(","    function renderAnimals()");
 const render=slice(animals,"    function renderAnimalResults()","    function openAnimalForm(");
 const species=slice(animals,"  function canonicalSpeciesLabel(","  function create(");
 for(const size of [25,100,500,1000,5000])for(const kind of ["Dog","Rabbit","mixed"]){
   const records=Array.from({length:size},(_,i)=>({id:"a"+i,name:"Animal "+i,species:kind==="mixed"?(i%2?"Dog":"Rabbit"):kind,status:"Active",sex:"Female"}));
   const host={innerHTML:""};
   const api=vm.runInNewContext(species+"const ANIMAL_PAGE_SIZE=50;let animalPage=1;const animalView={status:'Active',search:'',species:'',sex:''};const animalsNow=()=>records;const stateNow=()=>({animals:records});"+filter+render+";({renderAnimalResults,page:n=>animalPage=n,filter:s=>{animalView.search=s;animalPage=1;}})",
    {records,$:()=>host,deps:{animalVisualHtml:funcs.animalVisualHtml,ageText:()=>"",emptyState:()=>""},esc:String});
   api.renderAnimalResults();assert.equal((host.innerHTML.match(/data-view-animal=/g)||[]).length,Math.min(50,size));
   assert.ok(host.innerHTML.length<60000);assert.match(host.innerHTML,new RegExp("of "+size+" animals"));
   if(size>50){api.page(2);api.renderAnimalResults();assert.match(host.innerHTML,/data-view-animal="a50"/);}
   api.filter("Animal 0");api.renderAnimalResults();assert.equal((host.innerHTML.match(/data-view-animal=/g)||[]).length,1);
 }
 assert.match(animals,/results\?\.addEventListener\("click"/);
});
test("F007 task labels use per-render lookup and preserve missing and Dog semantics",()=>{
 const label=slice(tasks,"    function taskAnimalLabel(","    const confirm");
 const fn=vm.runInNewContext(label+";taskAnimalLabel");
 const animals=Array.from({length:5000},(_,i)=>({id:"a"+i,name:"Animal "+i,species:i%2?"Dog":"Rabbit"}));
 const index=new Map(animals.map(a=>[a.id,a]));
 assert.equal(fn("a1",index),"Animal 1 · Dog");assert.equal(fn("a0",index),"Animal 0");assert.equal(fn("missing",index),"Unknown");
 const labels=animals.map(a=>fn(a.id,index));assert.equal(labels.length,5000);
 assert.equal(fn("a1",new Map([["a1",{name:"Renamed",species:"Rabbit"}]])),"Renamed");
 assert.match(tasks,/const animalIndex = new Map\(\(renderedState\.animals/);
 assert.doesNotMatch(label,/\.find\(/);
});
function modalHarness(){
 const timers=new Map();let seq=0,confirmed=true,prompts=0,adopted=0;
 const doc={body:{classList:cls()},activeElement:null};
 const node=(name,classes=[])=>({name,classList:cls(...classes),tabIndex:0,isConnected:true,inert:false,
   getClientRects:()=>[{}],closest:()=>null,matches:s=>s.includes("input")&&name==="input",
   setAttribute(){},focus(){doc.activeElement=this;}});
 const backdrop=node("backdrop",["hidden"]),modal=node("modal"),shell=node("app-shell"),onboard=node("onboarding"),
  opener=node("opener"),close=node("close"),input=node("input"),last=node("last"),view=node("view");
 const content={innerHTML:""};
 modal.contains=n=>[modal,close,input,last].includes(n);shell.contains=onboard.contains=()=>false;
 doc.activeElement=opener;onboard.inert=true;
 const ctx={document:doc,window:{clearTimeout:id=>timers.delete(id),setTimeout:fn=>{timers.set(++seq,fn);return seq;},confirm:()=>{prompts++;return confirmed;}},
  $:s=>({"#modal-backdrop":backdrop,".modal":modal,"#app-shell":shell,"#onboarding":onboard,"#modal-content":content,"#modal-title":{},"#modal-kicker":{},"#modal-close":close,".view.active":view})[s],
  $$:()=>content.innerHTML==="read-only"?[close]:[close,input,last],
  adoptSameTabCloudReplacement:()=>{adopted++;return false;},runtimeInitialized:true,renderCurrentView(){}};
 const code=slice(app,"  let dialogIntent =","  let symptomView")+slice(app,"  function modalVisible()","  function field(");
 const api=vm.runInNewContext(code+";({openModal,closeModal,handleModalKeydown,dirty:()=>{modalOwner.dirty=true;}})",ctx);
 return {api,doc,shell,onboard,opener,close,input,last,content,backdrop,timers,flush:()=>{for(const [id,f] of [...timers]){timers.delete(id);f();}},setConfirm:v=>confirmed=v,prompts:()=>prompts,adopted:()=>adopted};
}
function key(h,key,shiftKey=false){let prevented=false;h.api.handleModalKeydown({key,shiftKey,preventDefault(){prevented=true;}});return prevented;}
test("F005 focus trapping, restoration, prior inert state and cancelled initial focus",()=>{
 const h=modalHarness();h.api.openModal("Form","editor");assert.equal(h.shell.inert,true);assert.equal(h.doc.activeElement,h.close);
 h.flush();assert.equal(h.doc.activeElement,h.input);
 h.last.focus();assert.equal(key(h,"Tab"),true);assert.equal(h.doc.activeElement,h.close);
 assert.equal(key(h,"Tab",true),true);assert.equal(h.doc.activeElement,h.last);
 h.api.closeModal("saved");assert.equal(h.doc.activeElement,h.opener);assert.equal(h.shell.inert,false);assert.equal(h.onboard.inert,true);
 h.api.openModal("Read","read-only");h.flush();assert.equal(h.doc.activeElement,h.close);
 h.api.closeModal("cancel");h.api.openModal("A","editor");h.api.closeModal("saved");h.flush();assert.equal(h.doc.activeElement,h.opener);
});
test("F006 dirty cancel/Escape preserve editor if rejected; saved and forced account close silent",()=>{
 const h=modalHarness();h.api.openModal("Edit","unsaved text");h.api.dirty();h.setConfirm(false);
 assert.equal(key(h,"Escape"),true);assert.equal(h.prompts(),1);assert.equal(h.content.innerHTML,"unsaved text");
 assert.equal(h.api.closeModal("cancel"),false);assert.equal(h.content.innerHTML,"unsaved text");
 h.api.closeModal("saved");assert.equal(h.prompts(),2);assert.equal(h.content.innerHTML,"");
 h.api.openModal("Edit","secret draft");h.api.dirty();h.api.closeModal("account-boundary");assert.equal(h.prompts(),2);assert.equal(h.content.innerHTML,"");
 h.api.openModal("Read","read-only");h.api.closeModal("dismiss");assert.equal(h.prompts(),2);
 assert.equal(key(h,"Escape"),false);
 assert.match(read("shows-v1.6.1.js"),/closeSharedDialog\(reason\)/);
 assert.match(read("shows-v1.6.1.js"),/addEventListener\('click',\(\)=>closeModal\("cancel"\)\)/);
 assert.match(app,/event.target.id === "modal-backdrop"\) closeModal\("dismiss"\)/);
});

test("F002 extension deep link is re-dispatched after hydration unlock",()=>{
 const classes=cls("hh-auth-locked"),events=[];
 let callback,options;
 const doc={documentElement:{classList:classes},addEventListener(){}};
 const win={location:{hash:"#shows"},addEventListener(){},dispatchEvent:e=>events.push(e.type),
   MutationObserver:class {constructor(fn){callback=fn;}observe(_element,opts){options=opts;}}};
 const code=classification+slice(app,"  function bindRouteHistory()","  function observeExternalRoute(");
 vm.runInNewContext(code+";bindRouteHistory();",{document:doc,window:win,state:{profile:{}},reconcileLocation(){},Event:class{constructor(type){this.type=type;}}});
 assert.deepEqual(Array.from(options.attributeFilter),["class"]);
 callback(); assert.deepEqual(events,[]);
 classes.remove("hh-auth-locked");callback();assert.deepEqual(events,["hashchange"]);
 callback();assert.deepEqual(events,["hashchange"]);
});
test("F003 draft resume preflight allows uncontested attachments and rejects obsolete intent",async()=>{
 const code=slice(app,"  let dialogIntent =","  let symptomView")+slice(app,"  async function openPedigreeImport(","    let currentStep")+"return sourceDocument; }";
 for (const superseded of [false,true]) {
   const wait=deferred(),toasts=[];
   const state={animals:[{id:"a"}],pedigreeDrafts:[{id:"draft",sourceDocument:{attachmentStored:true}}]};
   const api=vm.runInNewContext(code+";({openPedigreeImport,invalidateDialogIntent})",{state,accountEpoch:0,lastSavedRaw:"saved",window:{},toast:m=>toasts.push(m),getPedigreeAttachment:()=>wait.promise});
   const result=api.openPedigreeImport("a","draft");
   if(superseded)api.invalidateDialogIntent();
   const attachment={dataUrl:"data:image/png;base64,abc"};wait.resolve(attachment);
   assert.equal(await result,superseded?undefined:attachment);assert.deepEqual(toasts,[]);
 }
});

test("F002 profile history guard runs before deactivation even when extension listener runs first",()=>{
 const h=routeHarness();h.location.hash="#animal/a1/overview";h.api.reconcileLocation();
 h.modal(true,false);h.location.hash="#animals";
 assert.equal(h.api.beforeHistoryRoute(),false);
 assert.equal(h.location.hash,"#animal/a1/overview");assert.equal(h.api.route(),"animal/a1/overview");
 assert.equal(h.visible(),true);
 h.modal(true,true);h.location.hash="#animals";
 assert.equal(h.api.beforeHistoryRoute(),true);assert.equal(h.visible(),false);
 h.api.reconcileLocation();assert.equal(h.api.route(),"animals");
 const profile=read("flow-phase2-v1.8.2.js");
 assert.match(profile,/if\(activeProfile\)\{if\(root\.HerdHarborApp\?\.beforeHistoryRoute\?\.\(\)===false\)return;deactivateProfile\(\)/);
});
test("F006 hidden shared modal account close preserves another overlay's scroll lock",()=>{
 const h=modalHarness();h.doc.body.classList.add("modal-open");h.content.innerHTML="old hidden content";
 h.api.closeModal("account-boundary");
 assert.equal(h.doc.body.classList.contains("modal-open"),true);
 assert.equal(h.content.innerHTML,"");assert.equal(h.prompts(),0);
});

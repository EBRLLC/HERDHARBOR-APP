
(() => {
  "use strict";

  // The release identity comes from herdharbor-build.js; this fallback must match the current public release.
  const APP_VERSION = window.HerdHarborBuild?.version || "2.0.5";
  const STORAGE_KEY = "herdharbor_pre_alpha_v1";
  const ATTACHMENT_DB = "herdharbor_attachments_v1";
  const ATTACHMENT_STORE = "pedigreeDocuments";

  async function ensureSpreadsheetToolsReady(options = {}) {
    const ensure = window.HerdHarborOptionalTools?.ensureSpreadsheetTools;
    if (typeof ensure !== "function") {
      throw new Error("The Excel tool loader is unavailable. Reload HerdHarbor and try again.");
    }
    const spreadsheet = await ensure(options);
    if (!spreadsheet) throw new Error("The Excel tools did not finish loading. Check your connection and try again.");
    return spreadsheet;
  }

  async function ensureQrToolsReady() {
    const ensure = window.HerdHarborOptionalTools?.ensureQrTools;
    if (typeof ensure !== "function") {
      throw new Error("The QR tool loader is unavailable. Reload HerdHarbor and try again.");
    }
    const qrcode = await ensure();
    if (typeof qrcode !== "function") throw new Error("The QR tool did not finish loading. Check your connection and try again.");
    return qrcode;
  }

  const defaultState = {
    profile: null,
    animals: [],
    breedings: [],
    litters: [],
    pedigrees: [],
    pedigreeDrafts: [],
    health: [],
    tasks: [],
    customers: [],
    sales: [],
    payments: [],
    transfers: [],
    transactions: [],
    productionRecords: [],
    budgetPlans: [],
    annualBudgetPlans: [],
    budgetMonthSettings: {},
    activity: [],
    settings: {
      species: ["Rabbit", "Chicken", "Duck", "Turkey", "Dog", "Cat", "Cavy", "Horse", "Goat", "Sheep", "Cattle", "Pig", "Other"],
      breedsBySpecies: {},
      analyticsColors: {},
      preferredWeightDisplay: "lb",
      pedigreeDocuments: {
        templates: [],
        defaults: { pedigree: "", birthCertificate: "" },
        branding: {
          rabbitryName: "",
          rabbitryText: "",
          logoData: "",
          logoFileName: "",
          accent: "#2e7d7b",
          website: "",
          social: "",
          contact: {
            includeEmail: false,
            email: "",
            includePhone: false,
            phone: "",
            includeAddress: false,
            address: ""
          }
        }
      },
      marketAnalyticsConsent: {
        enabled: false,
        consentVersion: "",
        enabledAt: "",
        disabledAt: "",
        includeHistorical: false,
        regionCountry: "US",
        regionCode: "",
        broadRegion: ""
      },
      theme: "system",
      sidebarCollapsed: false
    }
  };

  const canonicalStateStore = window.HerdHarborStateStore || null;
  let localStateLoadError = null;
  let runtimeInitialized = false;
  let state = loadState();
  let lastSavedRaw = "";
  try { lastSavedRaw = canonicalStateStore?.getRaw?.() || localStorage.getItem(STORAGE_KEY) || ""; }
  catch (error) { localStateLoadError = error; }
  const requestedRoute = String(window.location.hash || "").replace(/^#/, "");
  let currentRoute = ["dashboard", "analytics", "animals", "pedigrees", "breeding", "litters", "health", "symptoms", "tasks", "budget", "sales", "settings", "admin"].includes(requestedRoute)
    ? requestedRoute
    : "dashboard";
  let symptomView = {
    animalId: "",
    species: "",
    search: "",
    urgency: "All"
  };
  let deepLinkHandled = false;

  const PAYMENT_TYPE_OPTIONS = ["Deposit", "Payment"];
  const PAYMENT_METHOD_OPTIONS = ["Cash", "Check", "Card", "Bank transfer", "PayPal / Venmo", "Other"];
  const COMMON_BREEDS = {
    Rabbit: ["American", "American Chinchilla", "American Fuzzy Lop", "Belgian Hare", "Beveren", "Californian", "Champagne d’Argent", "Checkered Giant", "Dutch", "English Angora", "English Lop", "Flemish Giant", "French Angora", "French Lop", "Harlequin", "Havana", "Himalayan", "Holland Lop", "Jersey Wooly", "Lionhead", "Mini Lop", "Mini Rex", "Netherland Dwarf", "New Zealand", "Polish", "Rex", "Satin", "Silver Fox"],
    Chicken: ["Ameraucana", "Australorp", "Brahma", "Cochin", "Cornish", "Easter Egger", "Leghorn", "Marans", "New Hampshire", "Orpington", "Plymouth Rock", "Rhode Island Red", "Silkie", "Sussex", "Wyandotte"],
    Duck: ["American Pekin", "Ancona", "Cayuga", "Indian Runner", "Khaki Campbell", "Mallard", "Muscovy", "Rouen", "Swedish"],
    Turkey: ["Beltsville Small White", "Black", "Blue Slate", "Bourbon Red", "Broad Breasted White", "Bronze", "Narragansett", "Royal Palm"],
    Dog: ["Australian Cattle Dog", "Australian Shepherd", "Beagle", "Belgian Malinois", "Bernese Mountain Dog", "Border Collie", "Boston Terrier", "Boxer", "Bulldog", "Cane Corso", "Chihuahua", "Dachshund", "Doberman Pinscher", "English Shepherd", "German Shepherd Dog", "Golden Retriever", "Great Dane", "Great Pyrenees", "Labrador Retriever", "Mastiff", "Miniature Schnauzer", "Poodle", "Rottweiler", "Siberian Husky", "Yorkshire Terrier"],
    Horse: ["American Paint Horse", "American Quarter Horse", "American Saddlebred", "Andalusian", "Appaloosa", "Arabian", "Belgian", "Clydesdale", "Friesian", "Gypsy Vanner", "Haflinger", "Hanoverian", "Icelandic Horse", "Kentucky Mountain Saddle Horse", "Miniature Horse", "Missouri Fox Trotter", "Morgan", "Mustang", "Paso Fino", "Percheron", "Shetland Pony", "Standardbred", "Tennessee Walking Horse", "Thoroughbred", "Welsh Pony"],
    Goat: ["Alpine", "Angora", "Boer", "Kiko", "LaMancha", "Myotonic", "Nigerian Dwarf", "Nubian", "Pygmy", "Saanen", "Spanish", "Toggenburg"],
    Sheep: ["Cheviot", "Corriedale", "Dorper", "Dorset", "Finnsheep", "Hampshire", "Katahdin", "Lincoln", "Merino", "Rambouillet", "Shetland", "Southdown", "Suffolk"],
    Cattle: ["Angus", "Beefmaster", "Belted Galloway", "Brahman", "Brown Swiss", "Charolais", "Dexter", "Gelbvieh", "Guernsey", "Hereford", "Highland", "Holstein", "Jersey", "Limousin", "Red Angus", "Shorthorn", "Simmental"],
    Pig: ["American Guinea Hog", "Berkshire", "Chester White", "Duroc", "Gloucestershire Old Spots", "Hampshire", "Hereford", "Kunekune", "Landrace", "Large Black", "Mangalitsa", "Poland China", "Tamworth", "Yorkshire"]
  };

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const uid = (prefix = "id") => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const todayISO = () => new Date().toISOString().slice(0, 10);
  const addDays = (dateString, days) => {
    const d = new Date(`${dateString}T12:00:00`);
    d.setDate(d.getDate() + Number(days));
    return d.toISOString().slice(0, 10);
  };
  const esc = (value = "") =>
    String(value).replace(/[&<>"']/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
    })[char]);

  const scheduledUiWork = new Map();
  function scheduleUiWork(key, callback) {
    if (scheduledUiWork.has(key)) {
      scheduledUiWork.set(key, callback);
      return;
    }
    scheduledUiWork.set(key, callback);
    const run = window.requestAnimationFrame || ((next) => setTimeout(next, 16));
    run(() => {
      const next = scheduledUiWork.get(key);
      scheduledUiWork.delete(key);
      next?.();
    });
  }

  const lazyScriptPromises = new Map();
  let accountEpoch = 0;
  let lazyRenderRequest = 0;
  document.addEventListener("herdharbor:auth-boundary", () => { accountEpoch += 1; pendingSameTabCloudReplacement = null; });

  function loadScriptOnce(src, ready = () => false) {
    if (ready()) return Promise.resolve(true);
    if (lazyScriptPromises.has(src)) return lazyScriptPromises.get(src);

    let existing = [...document.scripts].find((script) => {
      try {
        return new URL(script.src, window.location.href).pathname === new URL(src, window.location.href).pathname;
      } catch {
        return false;
      }
    });
    if (existing?.dataset?.hhLazyState === "failed") {
      existing.remove();
      existing = null;
    }

    const promise = new Promise((resolve, reject) => {
      const script = existing || document.createElement("script");
      let settled = false;
      let timer;
      const settle = (error) => {
        if (settled) return;
        settled = true;
        window.clearTimeout?.(timer);
        script.removeEventListener?.("load", finish);
        script.removeEventListener?.("error", fail);
        script.dataset.hhLazyState = error ? "failed" : "loaded";
        if (error) {
          if (script.dataset.hhLazyAsset) script.remove();
          reject(error);
        } else resolve(true);
      };
      const finish = () => {
        if (ready()) settle();
        else settle(new Error(`Lazy feature asset loaded without registering: ${src}`));
      };
      const fail = () => settle(new Error(`Lazy feature asset could not load: ${src}`));

      script.addEventListener("load", finish, { once: true });
      script.addEventListener("error", fail, { once: true });
      timer = window.setTimeout?.(() => settle(new Error(`Lazy feature asset timed out: ${src}`)), 20_000);
      timer?.unref?.();

      if (!existing) {
        script.src = src;
        script.async = true;
        script.dataset.hhLazyAsset = "true";
        script.dataset.hhLazyState = "loading";
        document.head.appendChild(script);
      } else if (ready()) {
        settle();
      }
    }).catch((error) => {
      lazyScriptPromises.delete(src);
      throw error;
    });

    lazyScriptPromises.set(src, promise);
    return promise;
  }

  function lazyRouteLoadingMarkup(title) {
    return `${headerHtml(title, "Loading this feature only when you need it.")}
      <div class="panel"><p class="muted">Loading…</p></div>`;
  }

  function renderLazyRoute(route, title, loader, render) {
    const epoch = accountEpoch;
    const request = ++lazyRenderRequest;
    const target = $(`#view-${route}`);
    if (target) target.innerHTML = lazyRouteLoadingMarkup(title);

    void loader()
      .then(() => {
        if (currentRoute === route && epoch === accountEpoch && request === lazyRenderRequest) render();
      })
      .catch((error) => {
        console.error(`HerdHarbor could not lazy-load ${route}:`, error);
        if (currentRoute !== route || epoch !== accountEpoch || request !== lazyRenderRequest || !target) return;
        target.innerHTML = `${headerHtml(title, "This feature could not finish loading.")}
          ${emptyState("Feature unavailable right now.", "Check your connection and try opening this section again.")}`;
      });
  }

  function ensureAnalyticsRuntime() {
    return loadScriptOnce(
      "analytics-v1.6.1.js?v=2",
      () => typeof window.HerdHarborAnalytics?.render === "function"
    );
  }

  function ensureSymptomGuide() {
    return loadScriptOnce(
      "symptom-guide.js?v=1",
      () => Boolean(window.HERDHARBOR_SYMPTOM_GUIDE?.entries?.length)
    );
  }

  function ensureSettingsRuntimeLoaded() {
    return loadScriptOnce(
      "settings-runtime-v1.8.3.js?v=1",
      () => typeof window.HerdHarborSettingsRuntime?.create === "function"
    );
  }

  function ensureProfitabilityAnalyticsLoaded() {
    return loadScriptOnce(
      "profitability-analytics-v1.8.3.js?v=1",
      () => typeof window.HerdHarborProfitabilityAnalytics?.operationSummary === "function"
    );
  }

  function loadState() {
    try {
      const storedState = canonicalStateStore?.load?.();
      const parsed = storedState && typeof storedState === "object"
        ? storedState
        : JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      const next = materializeWorkspace(parsed);
      localStateLoadError = null;
      return next;
    } catch (error) {
      localStateLoadError = error;
      return structuredClone(defaultState);
    }
  }

  function materializeWorkspace(parsed) {
      if (parsed === null) return structuredClone(defaultState);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("The saved workspace is invalid.");
      for (const key of Object.keys(defaultState)) {
        if (Array.isArray(defaultState[key]) && parsed[key] !== undefined && !Array.isArray(parsed[key])) {
          throw new Error("A saved record collection requires recovery.");
        }
      }
      return {
        ...structuredClone(defaultState),
        ...parsed,
        breedings: Array.isArray(parsed.breedings) ? parsed.breedings : [],
        litters: Array.isArray(parsed.litters) ? parsed.litters : [],
        pedigreeDrafts: Array.isArray(parsed.pedigreeDrafts) ? parsed.pedigreeDrafts : [],
        tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
        customers: Array.isArray(parsed.customers) ? parsed.customers : [],
        sales: Array.isArray(parsed.sales) ? parsed.sales : [],
        payments: Array.isArray(parsed.payments) ? parsed.payments : [],
        transfers: Array.isArray(parsed.transfers) ? parsed.transfers : [],
        productionRecords: Array.isArray(parsed.productionRecords) ? parsed.productionRecords : [],
        settings: {
          ...defaultState.settings,
          ...(parsed.settings || {}),
          marketAnalyticsConsent: {
            ...defaultState.settings.marketAnalyticsConsent,
            ...(parsed.settings?.marketAnalyticsConsent || {})
          }
        }
      };
  }

  // Compare JSON values, not insertion order. Initialization, theme settings
  // and canonical cloud payloads can reorder object keys without editing a
  // record. Array order remains significant, including record membership.
  function sameWorkspaceJson(left, right) {
    if (left === right) return true;
    if (left === null || right === null || typeof left !== "object" || typeof right !== "object") return false;
    if (Array.isArray(left) !== Array.isArray(right)) return false;
    if (Array.isArray(left)) return left.length === right.length &&
      left.every((value, index) => sameWorkspaceJson(value, right[index]));
    const keys = Object.keys(left);
    return keys.length === Object.keys(right).length && keys.every(key =>
      Object.prototype.hasOwnProperty.call(right, key) && sameWorkspaceJson(left[key], right[key]));
  }

  // Only a verified same-tab replacement can advance the in-memory baseline.
  // External-tab writes and account changes must still fail the save fence.
  let pendingSameTabCloudReplacement = null;
  function adoptSameTabCloudReplacement() {
    const detail = pendingSameTabCloudReplacement;
    if (!detail) return false;
    const owner = window.HerdHarborCloud?.getSession?.()?.user?.id;
    if (!owner || owner !== detail.ownerId || canonicalStateStore?.activeOwnerId?.() !== owner) {
      pendingSameTabCloudReplacement = null;
      return false;
    }
    if (localStateLoadError || lastSavedRaw !== detail.previousRaw ||
        canonicalStateStore.getRaw() !== detail.rawValue ||
        document.body?.classList.contains("modal-open")) return false;
    try {
      const previousRawState = JSON.parse(detail.previousRaw);
      const previous = materializeWorkspace(previousRawState);
      // Compare the JSON representation (the same values the store persists)
      // without letting object-key order masquerade as an unsaved edit.
      const currentRaw = JSON.stringify(state);
      if (currentRaw !== detail.previousRaw && currentRaw !== JSON.stringify(previous)) {
        const current = JSON.parse(currentRaw);
        if (!sameWorkspaceJson(current, previous) && !sameWorkspaceJson(current, previousRawState)) return false;
      }
      const next = materializeWorkspace(JSON.parse(detail.rawValue));
      if (!next.profile || !String(next.profile.operationName || "").trim()) return false;
      state = next;
      lastSavedRaw = detail.rawValue;
      pendingSameTabCloudReplacement = null;
      return true;
    } catch { return false; }
  }

  function onSameTabCloudReplacement(detail) {
    if (detail?.source !== "cloud" || !["record-cas-compatible-merge", "legacy-auto-merge", "legacy-rebased-merge"].includes(detail.reason)) return;
    const owner = window.HerdHarborCloud?.getSession?.()?.user?.id;
    if (!owner || owner !== detail.ownerId || canonicalStateStore?.activeOwnerId?.() !== owner) return;
    if (pendingSameTabCloudReplacement?.ownerId === owner && pendingSameTabCloudReplacement.rawValue === detail.previousRaw) {
      pendingSameTabCloudReplacement = {...detail, previousRaw: pendingSameTabCloudReplacement.previousRaw};
    } else if (detail.previousRaw === lastSavedRaw) {
      pendingSameTabCloudReplacement = detail;
    } else return;
    if (adoptSameTabCloudReplacement()) {
      // Keep active inline inputs intact; the next navigation renders the
      // adopted data. Never replace an open editor's unsaved form.
      if (runtimeInitialized && !document.activeElement?.matches?.("input, textarea, select, [contenteditable=true]")) renderCurrentView();
    }
  }


  let lastInheritanceInput = null;
  let lastInheritanceEngine = null;
  let lastCavyInput = null;
  let lastCavyEngine = null;
  let lastDogInput = null, lastDogEngine = null;
  let lastCatInput = null, lastCatEngine = null;
  const geneticIdentityInput = value => (value.animals || []).map(a => [a?.id, a?.species, a?.sireId, a?.damId]);
  // An absent species has no inferred records to retract. Avoid serializing
  // the entire herd or traversing another species' ancestry for that case.
  const speciesInheritanceInput=(value,pattern,project)=>{
    const animals=(value.animals||[]).filter(a=>pattern.test(String(a?.species||"").trim()));
    return animals.length?JSON.stringify([geneticIdentityInput(value),animals.map(project)]):"[]";
  };
  const rabbitInheritanceInput = value => speciesInheritanceInput(value,/^(rabbit|rabbits)$/i,
    ({ id, species, sex, sireId, damId, sourceBirthId, paternityStatus,
      potentialSireIds, ownerId, userId, accountId, color, variety, genetics, viennaStatus, vienna }) =>
      ({ id, species, sex, sireId, damId, sourceBirthId, paternityStatus,
        potentialSireIds, ownerId, userId, accountId, color, variety, genetics, viennaStatus, vienna }));
  const cavyInheritanceInput = value => speciesInheritanceInput(value,/^(cavy|cavies|guinea pigs?|guinea-pigs?)$/i,
    a => [a.id,a.sex,a.ownerId,a.userId,a.accountId,a.sourceBirthId,a.paternityStatus,a.potentialSireIds,
      a.paternityEvidence,a.parentageEvidenceRef,a.genetics,a.cavy?.genetics]);

  function prepareRabbitInheritance(value) {
    const inheritance = window.HerdHarborRabbitInheritance;
    const genetics = window.HerdHarborBreedingIntelligenceCore;
    if (!inheritance?.reconcile || !genetics?.possiblePairsForLocus || !genetics?.crossLocus || !(genetics?.RABBIT_LOCI || genetics?.LOCI)) return value;
    const input = rabbitInheritanceInput(value);
    if (input==="[]" || (lastInheritanceEngine === genetics && input === lastInheritanceInput)) return value;
    const candidate = { ...value, animals: value.animals.map(animal =>
      /^(rabbit|rabbits)$/i.test(String(animal?.species || "").trim()) ? { ...animal } : animal) };
    const update = inheritance.reconcile(candidate, genetics);
    return update.changed > 0 ? candidate : value;
  }

  function prepareCavyInheritance(value) {
    const genetics = window.HerdHarborCavyGenetics;
    if (!genetics?.reconcile) return value;
    const input = cavyInheritanceInput(value);
    if (input==="[]" || (lastCavyEngine === genetics && input === lastCavyInput)) return value;
    const update = genetics.reconcile(value);
    return update?.changed > 0 && update?.state ? update.state : value;
  }

  const canineInheritanceInput = value => speciesInheritanceInput(value,/^(dog|dogs|canine)$/i,
    a=>[a.id,a.sex,a.ownerId,a.userId,a.accountId,a.sourceBirthId,a.paternityStatus,a.potentialSireIds,a.canineParentage,a.externalStudId,a.genetics]);
  function prepareCanineInheritance(value) {
    const genetics = window.HerdHarborCanineGenetics;
    if (!genetics?.reconcile) return value;
    const input=canineInheritanceInput(value);
    if (input==="[]" || (lastDogEngine===genetics && input===lastDogInput)) return value;
    const update = genetics.reconcile(value);
    return update?.changed>0 && update.state ? update.state : value;
  }

  const felineInheritanceInput = value => speciesInheritanceInput(value,/^(cat|cats|feline)$/i,
    a=>[a.id,a.sex,a.ownerId,a.userId,a.accountId,a.sourceBirthId,a.paternityStatus,a.potentialSireIds,a.paternityEvidence,a.parentageEvidenceRef,a.genetics]);
  function prepareFelineInheritance(value) {
    const genetics = window.HerdHarborFelineGenetics;
    if (!genetics?.reconcile) return value;
    const input=felineInheritanceInput(value);
    if (input==="[]" || (lastCatEngine===genetics && input===lastCatInput)) return value;
    const update = genetics.reconcile(value);
    return update?.changed>0 && update.state ? update.state : value;
  }

  function scheduleLoadedGenetics() {
    const epoch = accountEpoch;
    const loadedState = state;
    window.setTimeout(() => {
      if (epoch !== accountEpoch || loadedState !== state || localStateLoadError || !state.profile) return;
      try {
        // Never race a newer durable cloud/local replacement.
        if (canonicalStateStore?.getRaw?.() !== lastSavedRaw) return;
        let candidate = state;
        try { candidate = prepareRabbitInheritance(candidate); }
        catch (error) { console.warn("Rabbit genetic inference needs another attempt.", error); }
        try { candidate = prepareCavyInheritance(candidate); }
        catch (error) { console.warn("Cavy genetic inference needs another attempt.", error); }
        try { candidate = prepareCanineInheritance(candidate); }
        catch (error) { console.warn("Canine genetic inference needs another attempt.", error); }
        try { candidate = prepareFelineInheritance(candidate); }
        catch (error) { console.warn("Feline genetic inference needs another attempt.", error); }
        if (candidate !== state && window.HerdHarborApp.commitState(candidate)) renderCurrentView();
      } catch (error) { console.warn("Loaded genetic reconciliation needs another attempt.", error); }
    }, 0);
  }
  window.addEventListener("herdharbor:genetics-ready", scheduleLoadedGenetics);

  function saveState(message = "") {
    let durable=false;
    try {
      if (localStateLoadError) throw localStateLoadError;
      if (!canonicalStateStore?.commit) {
        throw new Error("The canonical HerdHarbor state store is unavailable.");
      }
      if (canonicalStateStore.getRaw?.() !== lastSavedRaw) {
        toast("The workspace changed while you were editing. Close this editor and reopen the record before saving.", "error");
        return false;
      }
      // Recalculate only reversible, evidence-backed rabbit genetics in a
      // private candidate. Never mutate the live in-memory state if storage fails.
      let nextState = state;
      let inferenceFailed = false;
      let cavyInferenceFailed = false;
      let canineInferenceFailed = false;
      let felineInferenceFailed = false;
      if (Array.isArray(state.animals)) {
        try {
          // Shallow-copy only rabbit records; the reconciler creates new
          // genetics objects and never mutates existing nested animal records.
          // Avoid doubling the full account snapshot and attachment metadata.
          nextState = prepareRabbitInheritance(state);
        } catch (error) {
          inferenceFailed = true;
          // Genetics is additive; a recalculation failure must never block
          // saving the breeder's primary animal or litter records.
          console.warn("Rabbit genetic inference was skipped for this save.", error);
        }
        try {
          nextState = prepareCavyInheritance(nextState);
        } catch (error) {
          cavyInferenceFailed = true;
          console.warn("Cavy genetic inference was skipped for this save.", error);
        }
      }
      if (Array.isArray(nextState.animals)) try { nextState = prepareCanineInheritance(nextState); }
      catch (error) { canineInferenceFailed = true; console.warn("Canine genetic inference was skipped for this save.", error); }
      if (Array.isArray(nextState.animals)) try { nextState = prepareFelineInheritance(nextState); }
      catch (error) { felineInferenceFailed = true; console.warn("Feline genetic inference was skipped for this save.", error); }
      const result = canonicalStateStore.commit(nextState, {
        source: "local",
        expectedRaw: lastSavedRaw,
        ownerId: window.HerdHarborCloud?.getSession?.()?.user?.id || undefined,
        reason: message || "state-save"
      });
      if (!result?.ok) throw result?.error || new Error("The local state commit failed.");
      durable=true;
      if (nextState !== state) state = nextState;
      lastSavedRaw = result.rawValue || JSON.stringify(state);
      if (!inferenceFailed && window.HerdHarborRabbitInheritance?.reconcile &&
          window.HerdHarborBreedingIntelligenceCore?.possiblePairsForLocus &&
          window.HerdHarborBreedingIntelligenceCore?.crossLocus &&
          (window.HerdHarborBreedingIntelligenceCore?.RABBIT_LOCI || window.HerdHarborBreedingIntelligenceCore?.LOCI)) {
        lastInheritanceInput = rabbitInheritanceInput(state);
        lastInheritanceEngine = window.HerdHarborBreedingIntelligenceCore;
      }
      if (!cavyInferenceFailed && window.HerdHarborCavyGenetics?.reconcile) {
        lastCavyInput = cavyInheritanceInput(state);
        lastCavyEngine = window.HerdHarborCavyGenetics;
      }
      if (!canineInferenceFailed && window.HerdHarborCanineGenetics?.reconcile) {
        lastDogInput = canineInheritanceInput(state);
        lastDogEngine = window.HerdHarborCanineGenetics;
      }
      if (!felineInferenceFailed && window.HerdHarborFelineGenetics?.reconcile) {
        lastCatInput = felineInheritanceInput(state);
        lastCatEngine = window.HerdHarborFelineGenetics;
      }
      if (result.outboxRecoveryPending) {
        toast("Saved on this device, but pending cloud edits require recovery. Export a safety backup before continuing.", "error");
      } else if (message) toast(message, "success");
      return true;
    } catch (error) {
      // The canonical transaction is authoritative. A post-commit cache
      // or notification exception cannot turn a durable success into a
      // failed save (which would roll back the UI or delete attachments).
      if(durable){
        lastInheritanceInput=lastCavyInput=lastDogInput=lastCatInput=null;
        console.warn("Post-save bookkeeping needs another attempt.",error);
        return true;
      }
      toast("This device could not durably save the change. Download a safety backup before adding more records or photos.", "error");
      return false;
    }
  }

  function openAttachmentDb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error("This browser does not support attachment storage."));
      const request = indexedDB.open(ATTACHMENT_DB, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(ATTACHMENT_STORE)) {
          request.result.createObjectStore(ATTACHMENT_STORE);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Attachment storage could not open."));
    });
  }

  async function attachmentRequest(mode, action) {
    const db = await openAttachmentDb();
    try {
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction(ATTACHMENT_STORE, mode);
        const store = transaction.objectStore(ATTACHMENT_STORE);
        const request = action(store);
        // Request success is not durability. A later transaction abort
        // must reject instead of allowing canonical data to drop the source.
        request.onerror = () => reject(request.error || new Error("Attachment storage failed."));
        transaction.oncomplete = () => resolve(request.result);
        transaction.onerror = () => reject(transaction.error || new Error("Attachment storage failed."));
        transaction.onabort = () => reject(transaction.error || new Error("Attachment storage was interrupted."));
      });
    } finally {
      db.close();
    }
  }

  const putPedigreeAttachment = (id, document) =>
    attachmentRequest("readwrite", (store) => store.put(document, id));
  const addPedigreeAttachment = (id, document) =>
    attachmentRequest("readwrite", (store) => store.add(document, id));
  const getPedigreeAttachment = (id) =>
    attachmentRequest("readonly", (store) => store.get(id));
  const deletePedigreeAttachment = (id) =>
    attachmentRequest("readwrite", (store) => store.delete(id));

  async function migratePedigreeAttachments() {
    const original=state, epoch=accountEpoch, raw=lastSavedRaw;
    const current=()=>state===original&&accountEpoch===epoch&&lastSavedRaw===raw&&canonicalStateStore?.getRaw?.()===raw;
    const pending = [];
    const pedigrees=(original.pedigrees||[]).map(record=>({...record}));
    const pedigreeDrafts=(original.pedigreeDrafts||[]).map(record=>({...record}));
    for(const record of pedigrees){
      if(!record.sourceDataUrl)continue;
      pending.push({record,document:{dataUrl:record.sourceDataUrl,fileName:record.fileName||"Pedigree source",mimeType:record.mimeType||"",size:record.fileSize||0}});
    }
    for(const record of pedigreeDrafts){
      if(!record.sourceDocument?.dataUrl)continue;
      pending.push({record,document:record.sourceDocument,draft:true});
    }
    if(!pending.length)return true;
    try{
      if(!current())throw new Error("Attachment migration state changed.");
      const seen=new Set();
      for(const item of pending){
        const key=item.record.id;
        // Use the exact IndexedDB key read by the viewer, exporter and delete.
        // A trimmed identity is only useful for detecting ambiguous imports.
        const normalizedKey=typeof key==="string"?key.trim():Number.isFinite(key)?String(key):"";
        if(!normalizedKey||seen.has(normalizedKey))throw new Error("Ambiguous attachment identity. Inline source retained.");
        seen.add(normalizedKey);
        // Do not overwrite an existing different document under a legacy ID.
        const existing=await getPedigreeAttachment(key);
        if(!current())throw new Error("Attachment migration state changed.");
        if(existing!==undefined&&existing?.dataUrl!==item.document.dataUrl)throw new Error("Conflicting stored attachment. Inline source retained.");
        // add() is atomic: another tab winning this key between get and add
        // rejects the transaction rather than overwriting its document.
        if(existing===undefined)await addPedigreeAttachment(key,item.document);
        if(!current())throw new Error("Attachment migration state changed.");
        if(item.draft)item.record.sourceDocument={...item.document,dataUrl:"",attachmentStored:true};
        else{item.record.sourceDataUrl="";item.record.attachmentStored=true;}
      }
      if(!current())throw new Error("Attachment migration state changed.");
      const candidate={...original,pedigrees,pedigreeDrafts};
      if(window.HerdHarborApp.commitState(candidate)!==true)throw new Error("Attachment migration metadata could not be stored.");
    }catch(error){
      // Keep the original inline data and any successfully written copy.
      // Never delete a legacy key that another saved snapshot may reference.
      console.warn("Pedigree attachment migration was safely paused:",error);
      return false;
    }
    if(accountEpoch===epoch){
      if(currentRoute==="pedigrees")renderPedigrees();
      toast(`${pending.length} pedigree attachment${pending.length===1?" was":"s were"} moved to expanded device storage.`,"success");
    }
    return true;
  }

  async function requestDurableDeviceStorage() {
    try {
      if (navigator.storage?.persist) await navigator.storage.persist();
    } catch (error) {
      console.warn("Persistent device storage was not granted:", error);
    }
  }

  async function stateWithPedigreeAttachments() {
    const copy = structuredClone(state);
    for (const record of copy.pedigrees || []) {
      if (!record.attachmentStored || record.sourceDataUrl) continue;
      // Do not silently export a safety backup with a missing document.
      // A cloud JSON pointer is not a recoverable copy of an IndexedDB blob.
      const document = await getPedigreeAttachment(record.id);
      if (!document?.dataUrl) throw new Error("A stored pedigree source document is missing from this device. Backup was stopped.");
      record.sourceDataUrl = document.dataUrl;
    }
    for (const draft of copy.pedigreeDrafts || []) {
      if (!draft.sourceDocument?.attachmentStored || draft.sourceDocument.dataUrl) continue;
      const document = await getPedigreeAttachment(draft.id);
      if (!document?.dataUrl) throw new Error("A stored pedigree draft attachment is missing from this device. Backup was stopped.");
      draft.sourceDocument = document;
    }
    return copy;
  }

  window.HerdHarborAttachments = { stateWithPedigreeAttachments };

  function toast(message, type = "") {
    const region = $("#toast-region");
    const node = document.createElement("div");
    node.className = `toast ${type}`;
    node.textContent = message;
    region.appendChild(node);
    setTimeout(() => node.remove(), 3200);
  }

  function formatDate(dateString) {
    if (!dateString) return "—";
    const date = new Date(`${dateString}T12:00:00`);
    return new Intl.DateTimeFormat("en-US", {
      month: "short", day: "numeric", year: "numeric"
    }).format(date);
  }


  function formatMoney(value) {
    const amount = Number(value || 0);
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(Number.isFinite(amount) ? amount : 0);
  }

  function currentMonthKey() {
    return todayISO().slice(0, 7);
  }

  function monthLabel(monthKey) {
    if (!monthKey || !/^\d{4}-\d{2}$/.test(monthKey)) return "All time";
    const [year, month] = monthKey.split("-").map(Number);
    return new Intl.DateTimeFormat("en-US", {
      month: "long",
      year: "numeric"
    }).format(new Date(year, month - 1, 1));
  }

  function budgetPeriodLabel(periodKey) {
    return /^\d{4}$/.test(String(periodKey || ""))
      ? `Full year ${periodKey}`
      : monthLabel(periodKey);
  }

  function activeAnimals() {
    const membership = typeof window !== "undefined" ? window.HerdHarborMembership : null;
    return state.animals.filter((animal) => membership?.isActiveAnimal?.(animal)
      ?? !["Sold", "Deceased", "Archived", "Ancestor Only"].includes(animal.status));
  }

  function allowsAnimalTransition(beforeAnimals, afterAnimals, next = state) {
    const policy = typeof window !== "undefined" ? window.HerdHarborMembership?.enforceAnimalTransition : null;
    return typeof policy === "function" ? policy(beforeAnimals, afterAnimals, state, next) : true;
  }

  function transactionSpecies(transaction) {
    if (transaction.species) return transaction.species;
    if (transaction.animalId) {
      return state.animals.find((animal) => animal.id === transaction.animalId)?.species || "";
    }
    return "";
  }

  function transactionScopeLabel(transaction) {
    if (transaction.scope === "Animal") return animalName(transaction.animalId);
    if (transaction.scope === "Species") return transaction.species || "Species";
    return "Whole operation";
  }

  function monthTransactions(monthKey = currentMonthKey()) {
    const key = String(monthKey || "");
    const length = /^\d{4}$/.test(key) ? 4 : 7;
    return state.transactions.filter((transaction) =>
      !key || String(transaction.date || "").slice(0, length) === key
    );
  }

  function operatingExpenseTransactions(monthKey = currentMonthKey()) {
    return monthTransactions(monthKey).filter((transaction) =>
      transaction.type === "Expense" && transaction.classification !== "Capital"
    );
  }

  function budgetSummary(monthKey = currentMonthKey(), speciesFilter = "") {
    const all = monthTransactions(monthKey);
    const active = activeAnimals();
    const totalCount = active.length;
    const speciesCount = speciesFilter
      ? active.filter((animal) => animal.species === speciesFilter).length
      : totalCount;

    const amountForView = (transaction) => {
      const amount = Number(transaction.amount || 0);
      if (!speciesFilter) return amount;
      if (transaction.scope === "Operation") {
        return totalCount > 0 ? amount * (speciesCount / totalCount) : 0;
      }
      return transactionSpecies(transaction) === speciesFilter ? amount : 0;
    };

    const income = all
      .filter((transaction) => transaction.type === "Income")
      .reduce((sum, transaction) => sum + amountForView(transaction), 0);
    const operating = all
      .filter((transaction) => transaction.type === "Expense" && transaction.classification !== "Capital")
      .reduce((sum, transaction) => sum + amountForView(transaction), 0);
    const capital = all
      .filter((transaction) => transaction.type === "Expense" && transaction.classification === "Capital")
      .reduce((sum, transaction) => sum + amountForView(transaction), 0);
    return {
      income,
      operating,
      capital,
      totalExpenses: operating + capital,
      net: income - operating - capital
    };
  }

  function effectiveHeadCount(monthKey = currentMonthKey()) {
    if (/^\d{4}$/.test(String(monthKey || ""))) {
      const yearlyOverrides = Object.entries(state.budgetMonthSettings || {})
        .filter(([key]) => key.startsWith(`${monthKey}-`))
        .map(([, setting]) => Number(setting?.averageHeadCount || 0))
        .filter((count) => count > 0);
      if (yearlyOverrides.length) {
        return yearlyOverrides.reduce((sum, count) => sum + count, 0) / yearlyOverrides.length;
      }
    }
    const override = Number(state.budgetMonthSettings?.[monthKey]?.averageHeadCount || 0);
    return override > 0 ? override : activeAnimals().length;
  }

  function operationCostPerHead(monthKey = currentMonthKey()) {
    const count = effectiveHeadCount(monthKey);
    const expenses = operatingExpenseTransactions(monthKey)
      .reduce((sum, transaction) => sum + Number(transaction.amount || 0), 0);
    return count > 0 ? expenses / count : 0;
  }

  function daysFromNow(dateString) {
    if (!dateString) return null;
    const today = new Date(`${todayISO()}T12:00:00`);
    const target = new Date(`${dateString}T12:00:00`);
    return Math.round((target - today) / 86400000);
  }

  let animalIndexSource = null;
  let animalIndexSize = -1;
  let animalIndex = new Map();

  function animalById(id) {
    if (animalIndexSource !== state.animals || animalIndexSize !== state.animals.length) {
      animalIndexSource = state.animals;
      animalIndexSize = state.animals.length;
      animalIndex = new Map(state.animals.map((animal) => [animal.id, animal]));
    }
    return animalIndex.get(id) || null;
  }

  function animalName(id) {
    return animalById(id)?.name || "Unknown";
  }

  function greatPyreneesOutline() {
    return `<img class="species-outline species-outline-dog" src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAgAAAAIACAMAAADDpiTIAAADAFBMVEVMaXEQNSEfSyYPMRj///8iTB4CHz0PFj4AAEEXVkIcRBwPNiwLNC8FJj4KLTkCFzS6wdEIIhfT1+QDITgBFTsBFTwEGhucorwEJDkNODABFz8ONDYHLjQGKj5hrTcAESWjrMMBEyEJFUcKMjcDI0QBEiMCExgBEy6OlrMBFSEEJkcFJjcJMjoHKz0HKThocJkBERQBEisBCgoBESMAEjsDJksBES4FJkwBEhciXkHf4e7///8DHUsgPFISMEyDiK4HKjkKJj2XmL0kQFNBV2kpRVsqRFWsq9MfNk08VGRxdqs3UV1QX3lJXHE3Zmpofo3Qz9yKn6u8x9Ctu8BcboaFkaJ+l5z3/ff8/Pz9/fz8/Pv8/fz9/Pz9/fv9/f3////9/Pv8/fv8/P37+/v+/v77/Pz///37/Pr8+/v7+/34+fr////8/f3+/f7+/P739/j6+vz6+fv9/Pr7+vr3+Pr19vj9//35+Pj6+fn6+/r9+/309fYDIk/7+/z29vbm6O37+vjv8fTu7/Lj5evp6u/r7fH//v///fzy8/Ty8/bh4+gBE0YBDkIBDky/ws/d4OfJzdn59/UDGUzAxNI2QmsCHEXT1d7Y2+MABULHy9a2usfEyNPQ09sCFTy6vssADDkAAjixtsbN0NnW2OCrr8NFT3TZ3OUNIFNcZIQvOmeCiaQFFlIdK1locI2NlKgFHFY9R22ip76ts8bd3uRUYYZ6f5iHj6okNmakqblzfJSBh56eo7WRmKwXI1KanrLO0d9vd5dibIclMGEPIEmIjaQ2SHaVmrBQV3sRKlgcMGBHVX2Lk6+ussBYYH52f53+/v+nq70+SXZATXz8/vxkapAsOl+2u88ABS1caYxMWYRpdZOyt8v+//8VI1zDyNgHJFxYZI9vdZAwQHdQX315hp4lMliSnLZ8gKErQWqpr76fqLp7hqUQJWYbMGyXoLVecJNxfJ0BDlVMV3MFGWAlN3L///yWn61CUIZoeJ78/v9LYIp/kqP//vqXp7dOWZSBlrnB6oInAAAA/HRSTlMAHxMX/Q3HAQMDCCs6pHm4/iT+rdPjQ/6YMu1EWI8Iwv55/VDhmFzm/oa9bmmEX/5O1jKp9NT162sd/vry+/3+1/z+0ejzr/7e+/7R0Khp4D7EnMtF4qDS/////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////v///////////////////////////v///////////////////////////////////////v////////4lefyZAAAACXBIWXMAAAsTAAALEwEAmpwYAAAgAElEQVR42uy9CXxUdZY2XGAg7IuAIIgoirjgDi6NbdvbvLN0fzPv8s13939V3Zuqon6hiyLJVFVCZU8mIYFASNjDDmHfJYKyiSCbqMgqsriDu62tttP9vt9zzv9W0B6dt+22u0Hr3w1CyFJ177lnec5znuPxpE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6pE/6fEfPvU//8q62nkz5l44dOnR0/+jpJP/QsWPH9EX67p6OnjY/OzPln/+p1y0P3HTPtdfyxzI7dMjEP9z1SNcHrrpCfiDz0nzxHWGwOJk4/Ad8IDN9T7+xBfx0Rkbu1L47j+4aPvTeW27q2ZY+TDZw+7jDDffdPeSatpeeCWR+wVP98f+UPl95wTxXtL95ZMbIkQVXntr0/uF94/p3v71LO7qQnptW/rcrf/T5voduhQ3gGbt0br68wZ3adLnhjtv79bq1PU6vXr1uv+2GAZ07ei5ln3Vp3fnMTPKguLFt258rD1TFAiIjY+QPpvzo85VNQ4d06ejp4LnrxzNHjiy77vO9ffp1hlfoeCm8aLbDa6++Y2D3PsObGlesad67d18Lzr69zeMaG4f3fqTfsC4UyjqkU5f/8jJ26PAFH3Btr5ZjIpqXTCYtIcTIskU7V869exiywGt+PF+Excgly1uaul/9N3+uMvlFX3t1t15Dmxp3/XD/idfeW9RjwZK6ooqK0oqiJdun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" alt="Great Pyrenees default image">`;
  }

  function speciesIcon(species = "") {
    const icons = {
      Rabbit: "🐇", Chicken: "🐔", Duck: "🦆", Turkey: "🦃",
      Dog: greatPyreneesOutline(), Horse: "🐎", Goat: "🐐", Sheep: "🐑",
      Cattle: "🐄", Pig: "🐖", Other: "◈"
    };
    return icons[species] || "◈";
  }

  function animalVisualHtml(animal, compact = false) {
    if (animal?.photoData) {
      return `<img src="${animal.photoData}" alt="${esc(animal.name || "Animal")} photo">`;
    }
    return `<span aria-hidden="true">${speciesIcon(animal?.species)}</span>`;
  }

  function defaultHerdHarborLogo() {
    return $(".brand img")?.src || "";
  }


  function ageText(dob) {
    if (!dob) return "Age unknown";
    const diff = Math.max(0, Math.floor((new Date() - new Date(`${dob}T12:00:00`)) / 86400000));
    if (diff < 60) return `${diff} days`;
    if (diff < 730) return `${Math.floor(diff / 30.44)} months`;
    const years = Math.floor(diff / 365.25);
    return `${years} year${years === 1 ? "" : "s"}`;
  }

  function recordActivity(text, type = "record") {
    state.activity.unshift({
      id: uid("activity"),
      text,
      type,
      date: new Date().toISOString()
    });
    state.activity = state.activity.slice(0, 30);
  }


  function resolvedTheme(mode = state.settings?.theme || "system") {
    if (mode === "system") {
      return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }
    return mode === "dark" ? "dark" : "light";
  }

  function applyTheme(mode = "system", persist = true) {
    state.settings = { ...defaultState.settings, ...(state.settings || {}), theme: mode };
    const resolved = resolvedTheme(mode);
    document.documentElement.dataset.theme = resolved;
    localStorage.setItem("herdharbor_theme", mode);
    const button = $("#theme-toggle");
    if (button) {
      button.textContent = resolved === "dark" ? "☀" : "☾";
      button.title = resolved === "dark" ? "Switch to light mode" : "Switch to dark mode";
      button.setAttribute("aria-label", button.title);
    }
    if (persist) saveState();
  }

  function toggleTheme() {
    applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
  }

  function applySidebarState(persist = false) {
    const collapsed = Boolean(state.settings?.sidebarCollapsed);
    document.body.classList.toggle("sidebar-collapsed", collapsed);
    const button = $("#sidebar-collapse");
    if (button) {
      button.title = collapsed ? "Expand navigation" : "Collapse navigation";
      button.setAttribute("aria-label", button.title);
    }
    if (persist) saveState();
  }

  function toggleSidebarCollapse() {
    state.settings.sidebarCollapsed = !state.settings.sidebarCollapsed;
    applySidebarState(true);
  }

  function currentSyncDetails() {
    return window.HerdHarborCloud?.getSyncDetails?.() || {
      message: navigator.onLine === false
        ? "Offline; records remain protected on this device."
        : "Checking cloud sync…",
      type: "working",
      signedIn: false,
      online: navigator.onLine !== false,
      unsynced: false,
      syncing: true,
      conflict: false,
      lastSyncedAt: ""
    };
  }

  function formatSyncTimestamp(value) {
    if (!value) return "Not confirmed yet";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "Not confirmed yet";
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit"
    }).format(date);
  }

  function refreshSyncStatus(details = currentSyncDetails()) {
    const sidebar = $("#sidebar-sync-status");
    const sidebarLabel = $("#sidebar-sync-label");
    const sidebarDetail = $("#sidebar-sync-detail");
    const stateType = details.conflict ? "error" : details.syncing ? "working" : details.type || "info";
    const statusLabel = details.conflict
      ? "Action required"
      : details.syncing
        ? "Syncing"
        : details.unsynced
          ? "Waiting to sync"
          : details.signedIn
            ? "Protected"
            : "Checking";
    const lastSynced = formatSyncTimestamp(details.lastSyncedAt);
    const topbar = $("#topbar-sync");
    const topbarLabel = $("#topbar-sync-label");
    const topbarDetail = $("#topbar-sync-detail");
    if (topbar) topbar.dataset.state = stateType;
    if (topbarLabel) topbarLabel.textContent = details.conflict
      ? "Attention"
      : details.syncing
        ? "Syncing"
        : details.unsynced
          ? "Pending"
          : details.online
            ? "Synced"
            : "Offline";
    if (topbarDetail) topbarDetail.textContent = details.conflict
      ? "Sync needs review"
      : details.unsynced
        ? "Changes pending"
        : details.lastSyncedAt
          ? lastSynced
          : "Cloud Sync";

    if (sidebar) sidebar.dataset.state = stateType;
    if (sidebarLabel) {
      sidebarLabel.textContent = details.conflict
        ? "Sync needs attention"
        : details.unsynced
          ? "Changes waiting to sync"
          : details.online
            ? "Cloud copy protected"
            : "Offline copy protected";
    }
    if (sidebarDetail) {
      sidebarDetail.textContent = details.online
        ? (details.lastSyncedAt ? `Last synced ${lastSynced}` : "Protected account storage")
        : "Will sync after reconnection";
    }

    const message = $("#settings-sync-message");
    const summary = $("#settings-sync-summary");
    const status = $("#settings-sync-status");
    const last = $("#settings-last-synced");
    const connection = $("#settings-sync-connection");
    const pending = $("#settings-sync-pending");
    if (message) message.textContent = details.message || "Checking cloud sync…";
    if (summary) summary.dataset.state = stateType;
    if (status) status.textContent = statusLabel;
    if (last) last.textContent = lastSynced;
    if (connection) connection.textContent = details.online ? "Online" : "Offline";
    if (pending) pending.textContent = details.conflict
      ? "Conflict protected"
      : details.unsynced
        ? "Yes"
        : "No";
  }

  function initialize() {
    if (localStateLoadError) { showLocalStateRecovery(); return; }
    if (runtimeInitialized) return;
    runtimeInitialized = true;
    state.settings = { ...defaultState.settings, ...(state.settings || {}) };
    state.settings.marketAnalyticsConsent = {
      ...defaultState.settings.marketAnalyticsConsent,
      ...(state.settings.marketAnalyticsConsent || {})
    };
    if (!["lb", "lb+oz", "oz", "kg", "g"].includes(state.settings.preferredWeightDisplay)) {
      state.settings.preferredWeightDisplay = "lb";
    }
    state.settings.species = Array.isArray(state.settings.species)
      ? [...state.settings.species]
      : [...defaultState.settings.species];
    let settingsMigrated = false;
    // Normalize built-in aliases, preserving unrelated imported species and user additions.
    const canonicalSpecies = (label) => {
      const value = String(label || "").trim();
      if (/^(cat|cats|feline)$/i.test(value)) return "Cat";
      if (/^(cavy|cavies|guinea[ -]?pigs?)$/i.test(value)) return "Cavy";
      return value;
    };
    const migratedSpecies = [];
    const speciesKeys = new Set();
    state.settings.species.forEach((label) => {
      const normalized = canonicalSpecies(label);
      const key = normalized.toLowerCase();
      if (!key || speciesKeys.has(key)) { settingsMigrated = true; return; }
      migratedSpecies.push(normalized);
      speciesKeys.add(key);
      if (normalized !== label) settingsMigrated = true;
    });
    state.settings.species = migratedSpecies;
    ["Dog", "Horse", "Cat", "Cavy"].forEach((requiredSpecies) => {
      if (state.settings.species.some((species) => String(species).toLowerCase() === requiredSpecies.toLowerCase())) return;
      const otherIndex = state.settings.species.findIndex((species) => String(species).toLowerCase() === "other");
      if (otherIndex >= 0) state.settings.species.splice(otherIndex, 0, requiredSpecies);
      else state.settings.species.push(requiredSpecies);
      settingsMigrated = true;
    });
    state.settings.breedsBySpecies = state.settings.breedsBySpecies && typeof state.settings.breedsBySpecies === "object"
      ? state.settings.breedsBySpecies
      : {};
    state.animals.forEach((animal) => {
      const species = String(animal.species || "").trim();
      const breed = String(animal.breed || "").trim();
      if (!species || !breed) return;
      const remembered = Array.isArray(state.settings.breedsBySpecies[species])
        ? state.settings.breedsBySpecies[species]
        : [];
      if (!remembered.some((item) => item.toLowerCase() === breed.toLowerCase())) {
        state.settings.breedsBySpecies[species] = [...remembered, breed].sort((a, b) => a.localeCompare(b));
        settingsMigrated = true;
      }
    });
    state.breedings = Array.isArray(state.breedings) ? state.breedings : [];
    state.litters = Array.isArray(state.litters) ? state.litters : [];
    state.tasks = Array.isArray(state.tasks) ? state.tasks : [];
    state.customers = Array.isArray(state.customers) ? state.customers : [];
    state.sales = Array.isArray(state.sales) ? state.sales : [];
    let salePricingMigrated = false;
    state.sales.forEach((sale) => {
      if (!Array.isArray(sale.items)) return;
      sale.items.forEach((item) => {
        if (item.salePrice === undefined && item.unitPrice !== undefined) {
          item.salePrice = item.unitPrice;
          salePricingMigrated = true;
        }
        if (item.listedPriceAtSale === undefined) {
          item.listedPriceAtSale = null;
          salePricingMigrated = true;
        }
      });
    });
    state.payments = Array.isArray(state.payments) ? state.payments : [];
    state.transfers = Array.isArray(state.transfers) ? state.transfers : [];
    state.pedigreeDrafts = Array.isArray(state.pedigreeDrafts) ? state.pedigreeDrafts : [];
    state.transactions = Array.isArray(state.transactions) ? state.transactions : [];
    state.productionRecords = Array.isArray(state.productionRecords) ? state.productionRecords : [];
    state.budgetPlans = Array.isArray(state.budgetPlans) ? state.budgetPlans : [];
    state.annualBudgetPlans = Array.isArray(state.annualBudgetPlans) ? state.annualBudgetPlans : [];
    state.budgetMonthSettings = state.budgetMonthSettings && typeof state.budgetMonthSettings === "object"
      ? state.budgetMonthSettings
      : {};
    const workflowMigrated = [
      ...state.breedings.map((breeding) => syncBreedingReminders(breeding, { migration: true })),
      ...state.litters.map((litter) => syncBirthReminder(litter, { migration: true }))
    ].some(Boolean);
    if (settingsMigrated || salePricingMigrated || workflowMigrated) saveState();
    applyTheme(state.settings.theme || localStorage.getItem("herdharbor_theme") || "system", false);
    applySidebarState(false);

    $("#onboarding-form").addEventListener("submit", handleOnboarding);
    $("#menu-button").addEventListener("click", () => $("#sidebar").classList.toggle("open"));
    $("#modal-close").addEventListener("click", closeModal);
    $("#modal-backdrop").addEventListener("click", (event) => {
      if (event.target.id === "modal-backdrop") closeModal();
    });
    $("#theme-toggle").addEventListener("click", toggleTheme);
    $("#sidebar-collapse").addEventListener("click", toggleSidebarCollapse);
    $("#feedback-button").addEventListener("click", openFeedbackForm);
    $("#quick-add-button").addEventListener("click", openQuickAdd);
    $("#profile-button").addEventListener("click", () => navigate("settings"));
    $("#topbar-sync").addEventListener("click", () => navigate("settings"));
    document.addEventListener("herdharbor:sync-status", (event) => {
      refreshSyncStatus(event.detail);
    });
    document.addEventListener("herdharbor:membership-change", () => {
      if (currentRoute === "settings") renderSettings();
      if (currentRoute === "admin") window.HerdHarborAdmin?.render?.();
    });
    document.addEventListener("herdharbor:request-upgrade", () => {
      if (window.HerdHarborBilling?.enabled?.()) {
        toast("Member upgrade options are loading. Your current records remain unchanged.", "info");
      } else {
        toast("Member upgrades are temporarily unavailable. Your current records remain safe and available.", "info");
      }
    });

    $$(".nav-item, .brand").forEach((item) => {
      item.addEventListener("click", (event) => {
        event.preventDefault();
        navigate(item.dataset.route);
      });
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closeModal();
    });

    window.matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", () => {
      if (state.settings.theme === "system") applyTheme("system", false);
    });

    if (state.profile) showApp();
    else showOnboarding();
    refreshSyncStatus();
    requestDurableDeviceStorage();
    migratePedigreeAttachments();
    scheduleLoadedGenetics();

  }

  // Cloud hydration can complete after this runtime has already rendered its
  // first paint. In that case the persisted cloud profile must be adopted into
  // the in-memory state; a storage update alone cannot change onboarding.
  function applyVerifiedCloudState() {
    const next = loadState();
    if (localStateLoadError) { showLocalStateRecovery(); return false; }
    if (!next?.profile || !String(next.profile.operationName || "").trim()) return false;
    state = next;
    lastSavedRaw = canonicalStateStore?.getRaw?.() || "";
    pendingSameTabCloudReplacement = null;
    document.getElementById("hh-local-state-recovery")?.remove();
    if (!runtimeInitialized) initialize();
    showApp();
    refreshSyncStatus();
    scheduleLoadedGenetics();
    return true;
  }

  function showLocalStateRecovery() {
    $("#onboarding")?.classList.add("hidden");
    $("#app-shell")?.classList.add("hidden");
    if (document.getElementById("hh-local-state-recovery")) return;
    const panel = document.createElement("section");
    panel.id = "hh-local-state-recovery";
    panel.className = "panel";
    panel.setAttribute("role", "alert");
    panel.innerHTML = '<h1>Saved workspace needs recovery</h1><p>This device could not read its saved records. Editing is paused to protect existing records and pending edits. Retry after restoring storage access, or contact support for recovery.</p><button id="hh-local-state-retry" type="button" class="button">Retry loading</button>';
    panel.querySelector("#hh-local-state-retry").addEventListener("click", () => window.location.reload());
    document.body.appendChild(panel);
  }

  document.addEventListener("herdharbor:registration-profile", event => {
    if (event.detail?.complete && !state.profile && !localStateLoadError) prefillOnboarding();
  });
  document.addEventListener("herdharbor:auth-boundary", () => $("#onboarding-form")?.reset?.());

  function prefillOnboarding() {
    const email=$("#onboarding-form")?.elements?.email;
    const verifiedEmail=window.HerdHarborCloud?.getSession?.()?.user?.email;
    if(email&&verifiedEmail&&!email.value)email.value=verifiedEmail;
    const fields = $("#onboarding-form")?.elements;
    const prefill = window.HerdHarborRegistrationSafety?.getOnboardingPrefill?.();
    if (prefill && fields) {
      if (!fields.ownerName.value) fields.ownerName.value = prefill.ownerName.slice(0,80);
      if (!fields.operationName.value) fields.operationName.value = prefill.operationName.slice(0,80);
    }
  }

  function showOnboarding() {
    prefillOnboarding();
    $("#onboarding").classList.remove("hidden");
    $("#app-shell").classList.add("hidden");
  }

  function showApp() {
    $("#onboarding").classList.add("hidden");
    $("#app-shell").classList.remove("hidden");
    $("#operation-name").textContent = state.profile.operationName;
    $("#profile-initials").textContent = initials(state.profile.ownerName);
    const operationLogo = $("#operation-logo");
    if (state.profile?.logoData) {
      operationLogo.src = state.profile.logoData;
      operationLogo.alt = `${state.profile.operationName || "Rabbitry"} logo`;
      operationLogo.classList.remove("hidden");
    } else {
      operationLogo.removeAttribute("src");
      operationLogo.alt = "";
      operationLogo.classList.add("hidden");
    }
    navigate(currentRoute);
    if (!deepLinkHandled) {
      const animalId = new URLSearchParams(window.location.search).get("animal") || "";
      if (animalId) {
        deepLinkHandled = true;
        navigate("animals");
        setTimeout(() => {
          if (state.animals.some((animal) => animal.id === animalId)) openAnimalDetail(animalId);
          else toast("That animal is not available in this signed-in farm account.", "error");
        }, 0);
      }
    }
  }

  function initials(name = "") {
    return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "HH";
  }

  function handleOnboarding(event) {
    event.preventDefault();
    if(state.profile||document.documentElement.classList.contains("hh-auth-locked"))return false;
    if (window.HerdHarborCloud?.getSession?.()?.user?.id && window.HerdHarborRegistrationSafety?.canStartWorkspace?.() === false) {
      toast("Complete or verify your account registration before setting up your operation.", "error");
      void window.HerdHarborRegistrationSafety?.check?.();
      return false;
    }
    const data=new FormData(event.currentTarget);
    const operationName=String(data.get("operationName")||"").trim(),ownerName=String(data.get("ownerName")||"").trim();
    const email=String(data.get("email")||"").trim();
    if(!operationName||!ownerName||operationName.length>80||ownerName.length>80||!email){
      toast("Enter your operation name, your name and a contact email.","error");return false;
    }
    const candidate={...state,profile:{operationName,ownerName,email,createdAt:new Date().toISOString()},
      activity:[{id:uid("activity"),text:"Created the HerdHarbor workspace.",type:"setup",date:new Date().toISOString()},...(state.activity||[])].slice(0,30)};
    if(window.HerdHarborApp.commitState(candidate,"Workspace created.")!==true)return false;
    showApp();
    return true;
  }

  function navigate(route) {
    if (route === "admin" && window.HerdHarborMembership?.canAccessAdmin?.() !== true) {
      currentRoute = "dashboard";
      toast("Admin Members is available only to authorized Owner and Admin accounts.", "error");
      route = "dashboard";
    }
    currentRoute = route || "dashboard";
    $$(".view").forEach((view) => view.classList.remove("active"));
    $$(".nav-item").forEach((item) => item.classList.toggle("active", item.dataset.route === currentRoute));
    const target = $(`#view-${currentRoute}`);
    if (target) target.classList.add("active");
    $("#page-subtitle").textContent = routeTitle(currentRoute);
    $("#sidebar").classList.remove("open");
    renderCurrentView();
    location.hash = currentRoute;
  }

  function routeTitle(route) {
    return ({
      dashboard: "Overview",
      analytics: "Analytics",
      animals: "Animal records",
      breeding: "Breeding and pregnancy",
      litters: "Birth and litter records",
      pedigrees: "Pedigree imports",
      health: "Health and weights",
      symptoms: "Educational symptom guide",
      tasks: "Tasks and reminders",
      budget: "Budget and cost per head",
      sales: "Sales, customers, and transfers",
      settings: "Workspace settings",
      admin: "Admin · Members"
    })[route] || "Overview";
  }

  function renderCurrentView() {
    const renderers = {
      dashboard: renderDashboard,
      analytics: () => {
        if (typeof window.HerdHarborAnalytics?.render === "function") {
          window.HerdHarborAnalytics.render({ state, saveState, navigate, toast });
          return;
        }
        renderLazyRoute(
          "analytics",
          "Analytics",
          ensureAnalyticsRuntime,
          () => window.HerdHarborAnalytics?.render?.({ state, saveState, navigate, toast })
        );
      },
      animals: renderAnimals,
      breeding: renderBreedings,
      litters: renderLitters,
      pedigrees: renderPedigrees,
      health: renderHealth,
      symptoms: () => {
        if (window.HERDHARBOR_SYMPTOM_GUIDE?.entries?.length) {
          renderSymptoms();
          return;
        }
        renderLazyRoute("symptoms", "Symptom guide", ensureSymptomGuide, renderSymptoms);
      },
      tasks: renderTasks,
      budget: renderBudget,
      sales: renderSales,
      settings: renderSettings,
      admin: () => window.HerdHarborAdmin?.render?.()
    };
    renderers[currentRoute]?.();
  }

  function headerHtml(title, description, actions = "") {
    return `
      <div class="page-header">
        <div>
          <p class="eyebrow">HerdHarbor</p>
          <h2>${esc(title)}</h2>
          <p>${esc(description)}</p>
        </div>
        <div class="header-actions">${actions}</div>
      </div>`;
  }

  function openDashboardRecord(kind,id) {
    if (kind === "task") {
      const task = state.tasks.find(row => row.id === id);
      if (task) {
        if (task.sourceType === "birth" && state.litters.some(l => l.id === task.sourceRecordId)) return openLitterForm(task.sourceRecordId);
        if (task.sourceType === "breeding" && state.breedings.some(b => b.id === task.sourceRecordId)) return openBreedingForm(task.sourceRecordId);
        if (/health/i.test(task.category || "") && animalById(task.animalId)) return openAnimalDetail(task.animalId);
        return openTaskForm(id);
      }
    }
    if (kind === "animal" && animalById(id)) return openAnimalDetail(id);
    if (kind === "breeding" && state.breedings.some(b=>b.id===id)) return openBreedingForm(id);
    toast("This record is no longer available. Refresh the dashboard.", "info");
  }

  function renderDashboard() {
    taskRuntime().syncDerivedAutomation();
    const activeAnimalCount = activeAnimals().length;
    const today = todayISO();
    let openTasks = 0;
    let overdueTasks = 0;
    let dueTodayTasks = 0;
    let openBreedings = 0;
    let dueSoon = 0;
    const todaysWorkCandidates = [];
    const upcomingCandidates = [];

    for (const task of state.tasks) {
      if (task.completed) continue;
      openTasks += 1;
      if (task.dueDate === today) dueTodayTasks += 1;
      else if (task.dueDate && task.dueDate < today) overdueTasks += 1;

      if (task.dueDate && task.dueDate <= today) {
        todaysWorkCandidates.push(task);
      } else if (task.dueDate > today) {
        const recurrence = taskRecurrenceLabel(task);
        upcomingCandidates.push({
          recordKind:"task", recordKey: task.id,
          title: task.title,
          subtitle: `${task.category || "Task"} · ${formatDate(task.dueDate)}${recurrence ? ` · ${recurrence}` : ""}`,
          date: task.dueDate,
          icon: "✓",
          tone: "teal"
        });
      }
    }

    for (const breeding of state.breedings) {
      const status = normalizeBreedingStatus(breeding.status);
      if (["Not pregnant", "Delivered", "Cancelled"].includes(status)) continue;
      openBreedings += 1;
      const daysUntilDue = daysFromNow(breeding.dueDate);
      if (daysUntilDue !== null && daysUntilDue >= 0 && daysUntilDue <= 14) {
        dueSoon += 1;
      }
      upcomingCandidates.push({
        recordKind:"breeding", recordKey:breeding.id,
        title: `${animalName(breeding.femaleId)} × ${animalName(breeding.maleId)}`,
        subtitle: `Due ${formatDate(breeding.dueDate)}`,
        date: breeding.dueDate,
        icon: "♡",
        tone: "green"
      });
    }

    const todaysWork = todaysWorkCandidates.sort(taskSort).slice(0, 6);
    const upcoming = upcomingCandidates
      .sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999"))
      .slice(0, 6);

    const activity = state.activity.slice(0, 6);
    const finance = budgetSummary(currentMonthKey());
    const monthlyCostPerHead = operationCostPerHead(currentMonthKey());

    $("#view-dashboard").innerHTML = `
      ${headerHtml(
        `Good ${greeting()}, ${String(state.profile?.ownerName || "").trim().split(/\s+/)[0] || "breeder"}.`,
        "Here is the current picture of your operation.",
        `<button class="button button-ghost" data-action="add-task">+ Add task</button>
         <button class="button button-primary" data-action="add-animal">+ Add animal</button>`
      )}
      ${state.animals.length ? `<section class="dashboard-release-panel" aria-label="HerdHarbor release highlights">
        <div class="dashboard-release-copy">
          <p class="eyebrow">What’s new</p>
          <h3>One connected workflow across HerdHarbor</h3>
          <p>Animal profiles, breeding and litters, Health, tasks, sales, reporting, and analytics now work together to create a smoother stream from one record to the next.</p>
        </div>
        <div class="dashboard-release-points">
          <span>Animal-first workflows</span>
          <span>Smarter tasks &amp; reminders</span>
          <span>Growth, litter &amp; profitability analytics</span>
          <span>Improved mobile &amp; offline use</span>
        </div>
        <div class="dashboard-ai-soon">
          <strong>More tools on the way</strong>
          <span>Additional assisted workflows are being prepared for a future release.</span>
        </div>
      </section>` : `<section class="panel"><h3>Add your first animal</h3><p>Start with one animal. Breeding, health, pedigrees and reminders will use that same record.</p><button type="button" class="button button-primary" data-action="add-animal">Add your first animal</button></section>`}
      <div class="stats-grid">
        ${statCard("Animals", activeAnimalCount, `${state.animals.length} total records`)}
        ${statCard("Active breedings", openBreedings, `${dueSoon} due within 14 days`)}
        ${statCard("Open tasks", openTasks, `${dueTodayTasks} today · ${overdueTasks} overdue`)}
        ${statCard("Births & litters", state.litters.length, `${state.litters.reduce((sum, l) => sum + Number(l.bornAlive || 0), 0)} live births recorded`)}
      </div>
      <button class="finance-snapshot" id="dashboard-budget-snapshot" type="button" aria-label="Open budget">
        <div><small>${monthLabel(currentMonthKey())} income</small><strong>${formatMoney(finance.income)}</strong></div>
        <div><small>Operating expenses</small><strong>${formatMoney(finance.operating)}</strong></div>
        <div><small>Net after all expenses</small><strong>${formatMoney(finance.net)}</strong></div>
        <div><small>Operating cost per head</small><strong>${formatMoney(monthlyCostPerHead)}</strong></div>
      </button>
      <div class="panel task-today-panel">
        <div class="panel-header">
          <div><h3>Today’s work</h3><small>Overdue tasks stay here until they are finished or rescheduled</small></div>
          <button class="button button-ghost button-small" id="dashboard-view-tasks">View tasks</button>
        </div>
        ${todaysWork.length ? `<div class="list">${todaysWork.map((task) => `
          <div class="list-item">
            <input class="task-check" type="checkbox" data-dashboard-task="${task.id}" aria-label="Complete ${esc(task.title)}">
            <div class="list-item-main">
              <button type="button" class="button button-ghost button-small" data-record-kind="task" data-record-key="${esc(encodeURIComponent(task.id))}">${esc(task.title)}</button>
              <span>${esc(task.category || "Task")} · ${formatDate(task.dueDate)}${task.animalId ? ` · ${esc(animalName(task.animalId))}` : ""}${taskRecurrenceLabel(task) ? ` · ${esc(taskRecurrenceLabel(task))}` : ""}</span>
            </div>
            <span class="badge ${task.dueDate < today ? "danger" : "green"}">${task.dueDate < today ? "Overdue" : "Today"}</span>
          </div>`).join("")}</div>` : emptyState("Today is clear.", "New and recurring work due today will appear here.")}
      </div>
      ${globalThis.HerdHarborBreederDashboard203?.panelHtml?.(state, esc, formatDate, today) || ""}
      <div class="dashboard-grid">
        <div class="panel">
          <div class="panel-header">
            <h3>Upcoming</h3>
            <small>Tasks and breeding dates</small>
          </div>
          ${upcoming.length ? `<div class="list">${upcoming.map((item) => item.recordKind ? `<button type="button" class="button button-ghost" data-record-kind="${item.recordKind}" data-record-key="${esc(encodeURIComponent(item.recordKey))}">${esc(item.title)} · ${esc(item.subtitle)}</button>` : listItemHtml(item)).join("")}</div>` : emptyState("Nothing is due yet.", "Add a breeding record or task to see upcoming dates.")}
        </div>
        <div class="panel">
          <div class="panel-header">
            <h3>Recent activity</h3>
            <small>Last ${activity.length}</small>
          </div>
          ${activity.length ? `<div class="list activity-list">${activity.map((item) => `
            <div class="list-item">
              <div class="list-icon navy">•</div>
              <div class="list-item-main">
                <strong>${esc(item.text)}</strong>
                <span>${new Date(item.date).toLocaleString()}</span>
              </div>
            </div>`).join("")}</div>` : emptyState("No activity yet.", "Your recent changes will appear here.")}
        </div>
      </div>`;

    $('[data-action="add-animal"]', $("#view-dashboard"))?.addEventListener("click", () => openAnimalForm());
    $('[data-action="add-task"]', $("#view-dashboard"))?.addEventListener("click", () => openTaskForm());
    $$("[data-record-kind]", $("#view-dashboard")).forEach(button => button.addEventListener("click", () =>
      openDashboardRecord(button.dataset.recordKind, button.closest("[data-hh-breeder-dashboard]") ? button.dataset.recordKey : decodeURIComponent(button.dataset.recordKey))));
    $("#dashboard-view-tasks")?.addEventListener("click", () => {
      taskRuntime().setFilterStatus("Today");
      navigate("tasks");
    });
    $$("[data-dashboard-task]", $("#view-dashboard")).forEach((box) => box.addEventListener("change", () => {
      const task = state.tasks.find((item) => item.id === box.dataset.dashboardTask);
      if (!task) return;
      const previousTasks = structuredClone(state.tasks);
      const previousActivity = structuredClone(state.activity);
      const priorCompleted = Boolean(task.completed);
      const next = setTaskCompleted(task, box.checked);
      recordActivity(`${box.checked ? "Completed" : "Reopened"} task: ${task.title}.`, "task");
      if (!saveState(next ? `Task completed. Next task scheduled for ${formatDate(next.dueDate)}.` : box.checked ? "Task completed." : "Task reopened.")) {
        state.tasks = previousTasks;
        state.activity = previousActivity;
        box.checked = priorCompleted;
        return;
      }
      renderDashboard();
    }));
    $("#dashboard-budget-snapshot")?.addEventListener("click", () => navigate("budget"));
  }

  function greeting() {
    const hour = new Date().getHours();
    if (hour < 12) return "morning";
    if (hour < 18) return "afternoon";
    return "evening";
  }

  function statCard(label, value, note) {
    return `<article class="stat-card">
      <span class="label">${esc(label)}</span>
      <strong class="value">${esc(value)}</strong>
      <span class="note">${esc(note)}</span>
    </article>`;
  }

  function listItemHtml(item) {
    return `<div class="list-item">
      <div class="list-icon ${item.tone === "green" ? "green" : item.tone === "warning" ? "warning" : ""}">${item.icon}</div>
      <div class="list-item-main">
        <strong>${esc(item.title)}</strong>
        <span>${esc(item.subtitle)}</span>
      </div>
    </div>`;
  }

  function emptyState(title, text) {
    return `<div class="empty-state"><strong>${esc(title)}</strong><p>${esc(text)}</p></div>`;
  }

  let animalProfileRuntimeInstance = null;

  function animalProfileRuntime() {
    if (animalProfileRuntimeInstance) return animalProfileRuntimeInstance;
    const create = window.HerdHarborAnimalProfileRuntime?.create;
    if (typeof create !== "function") {
      throw new Error("The Animals/Profile runtime module did not load.");
    }
    animalProfileRuntimeInstance = create({
      getState: () => state,
      getCurrentRoute: () => currentRoute,
      scheduleUiWork,
      $,
      $$,
      esc,
      headerHtml,
      emptyState,
      animalVisualHtml,
      ageText,
      openPedigreeImport,
      openModal,
      closeModal,
      field,
      selectField,
      breedComboboxField,
      selectAnimalField,
      textareaField,
      speciesIcon,
      breedOptionsFor,
      prepareProfileImage,
      toast,
      allowsAnimalTransition,
      uid,
      rememberBreed,
      recordActivity,
      saveState,
      renderCurrentView,
      completeWorkflowTasks,
      formatDate,
      formatMoney,
      detailField,
      navigate,
      openPrintPedigreeForm,
      openBirthCertificateForm,
      openNewOwnerPackageForm,
      ensureQrToolsReady,
      getPedigreeCustomization: () => window.HerdHarborPedigreeCustomization?.loadPreferences?.(localStorage) || { generations: 3 },
      getPedigreeDocumentContext: (fallbackConfig) => window.HerdHarborPedigreeDocuments?.resolveDocumentContext?.(
        state.settings?.pedigreeDocuments,
        "pedigree",
        state.profile || {},
        fallbackConfig || {}
      ) || { config: fallbackConfig || {}, branding: null }
    });
    return animalProfileRuntimeInstance;
  }

  function renderAnimals() {
    return animalProfileRuntime().renderAnimals();
  }

  function openAnimalForm(id = "", defaults = {}) {
    return animalProfileRuntime().openAnimalForm(id, defaults);
  }

  function openAnimalDetail(id) {
    return animalProfileRuntime().openAnimalDetail(id);
  }

  function pedigreeRecordPreviewHtml(subject, record = null) {
    return animalProfileRuntime().pedigreeRecordPreviewHtml(subject, record);
  }

  function detailField(label, value) {
    return `<div class="detail-field"><small>${esc(label)}</small><strong>${esc(value || "—")}</strong></div>`;
  }

  function completeWorkflowTasks(sourceType, sourceRecordId, now = new Date().toISOString()) {
    let changed = false;
    state.tasks.forEach((task) => {
      if (task.sourceType !== sourceType || task.sourceRecordId !== sourceRecordId || task.completed) return;
      task.completed = true;
      task.completedAt = now;
      task.updatedAt = now;
      changed = true;
    });
    return changed;
  }

  let breedingLitterRuntimeInstance = null;

  function breedingLitterRuntime() {
    if (breedingLitterRuntimeInstance) return breedingLitterRuntimeInstance;
    const create = window.HerdHarborBreedingLitterRuntime?.create;
    if (typeof create !== "function") {
      throw new Error("The Breeding/Litter runtime module did not load.");
    }
    breedingLitterRuntimeInstance = create({
      getState: () => state,
      $,
      $$,
      esc,
      headerHtml,
      statCard,
      emptyState,
      animalName,
      formatDate,
      daysFromNow,
      ensureSpreadsheetToolsReady,
      openModal,
      closeModal,
      selectAnimalField,
      field,
      selectField,
      textareaField,
      todayISO,
      toast,
      navigate,
      uid,
      recordActivity,
      saveState,
      renderCurrentView,
      addDays,
      allowsAnimalTransition,
      rememberBreed,
      completeWorkflowTasks
    });
    return breedingLitterRuntimeInstance;
  }

  function normalizeBreedingStatus(value = "") {
    return breedingLitterRuntime().normalizeBreedingStatus(value);
  }

  function syncBreedingReminders(breeding, options = {}) {
    return breedingLitterRuntime().syncBreedingReminders(breeding, options);
  }

  function syncBirthReminder(litter, options = {}) {
    return breedingLitterRuntime().syncBirthReminder(litter, options);
  }

  function renderBreedings() {
    return breedingLitterRuntime().renderBreedings();
  }

  function openBreedingForm(id = "", defaults = {}) {
    return breedingLitterRuntime().openBreedingForm(id, defaults);
  }

  function renderLitters() {
    return breedingLitterRuntime().renderLitters();
  }

  function openLitterForm(id = "", breedingId = "") {
    return breedingLitterRuntime().openLitterForm(id, breedingId);
  }

  function openRecordBirth(breedingId) {
    return breedingLitterRuntime().openRecordBirth(breedingId);
  }

  const PEDIGREE_SLOTS = [
    { key: "sire", label: "Sire", sex: "Male", generation: "Parents" },
    { key: "dam", label: "Dam", sex: "Female", generation: "Parents" },
    { key: "sireSire", label: "Sire's sire", sex: "Male", generation: "Grandparents" },
    { key: "sireDam", label: "Sire's dam", sex: "Female", generation: "Grandparents" },
    { key: "damSire", label: "Dam's sire", sex: "Male", generation: "Grandparents" },
    { key: "damDam", label: "Dam's dam", sex: "Female", generation: "Grandparents" },
    { key: "sireSireSire", label: "Sire's sire's sire", sex: "Male", generation: "Great-grandparents" },
    { key: "sireSireDam", label: "Sire's sire's dam", sex: "Female", generation: "Great-grandparents" },
    { key: "sireDamSire", label: "Sire's dam's sire", sex: "Male", generation: "Great-grandparents" },
    { key: "sireDamDam", label: "Sire's dam's dam", sex: "Female", generation: "Great-grandparents" },
    { key: "damSireSire", label: "Dam's sire's sire", sex: "Male", generation: "Great-grandparents" },
    { key: "damSireDam", label: "Dam's sire's dam", sex: "Female", generation: "Great-grandparents" },
    { key: "damDamSire", label: "Dam's dam's sire", sex: "Male", generation: "Great-grandparents" },
    { key: "damDamDam", label: "Dam's dam's dam", sex: "Female", generation: "Great-grandparents" }
  ];

  const PEDIGREE_RELATIONS = [
    ["subject", "sireId", "sire"],
    ["subject", "damId", "dam"],
    ["sire", "sireId", "sireSire"],
    ["sire", "damId", "sireDam"],
    ["dam", "sireId", "damSire"],
    ["dam", "damId", "damDam"],
    ["sireSire", "sireId", "sireSireSire"],
    ["sireSire", "damId", "sireSireDam"],
    ["sireDam", "sireId", "sireDamSire"],
    ["sireDam", "damId", "sireDamDam"],
    ["damSire", "sireId", "damSireSire"],
    ["damSire", "damId", "damSireDam"],
    ["damDam", "sireId", "damDamSire"],
    ["damDam", "damId", "damDamDam"]
  ];

  function existingPedigreeAncestry(subjectId) {
    const engine = globalThis.HerdHarborPedigreeEngine;
    if (!engine?.legacyAncestorIds) return {};
    return engine.legacyAncestorIds({
      animals: state.animals,
      subjectId,
      generations: 4
    });
  }

  function renderPedigrees() {
    const imports = state.pedigrees.slice().sort((a,b) => (b.importedAt || "").localeCompare(a.importedAt || ""));
    const drafts = (state.pedigreeDrafts || []).slice().sort((a,b) => (b.savedAt || "").localeCompare(a.savedAt || ""));
    $("#view-pedigrees").innerHTML = `
      ${headerHtml(
        "Pedigrees",
        "Build pedigrees one generation at a time, save unfinished work, and print a professional pedigree when an animal is sold.",
        `<button class="button button-primary" id="import-pedigree">+ Build or import pedigree</button>`
      )}
      <div class="pedigree-intro">
        <div class="pedigree-intro-card"><strong>1. Choose the animal</strong><span>Select an existing animal and optionally add a source photo or PDF.</span></div>
        <div class="pedigree-intro-card"><strong>2. Work generation by generation</strong><span>Parents, grandparents, and great-grandparents are separated into clear steps.</span></div>
        <div class="pedigree-intro-card"><strong>3. Save or print</strong><span>Save drafts for later and print a clean sale pedigree from any completed record.</span></div>
      </div>
      ${drafts.length ? `<div class="panel draft-panel">
        <div class="panel-header"><h3>Unfinished pedigree drafts</h3><small>${drafts.length} saved</small></div>
        <div class="list">${drafts.map((draft) => {
          const subject = state.animals.find((a) => a.id === draft.subjectAnimalId);
          return `<div class="list-item draft-card">
            <div class="list-icon warning">✎</div>
            <div class="list-item-main">
              <strong>${esc(subject?.name || "Untitled pedigree")}</strong>
              <span>Step ${Number(draft.step || 1)} of 5 · Saved ${new Date(draft.savedAt).toLocaleString()}</span>
            </div>
            <div class="list-item-actions">
              <button class="button button-primary button-small" data-resume-pedigree-draft="${draft.id}">Resume</button>
              <button class="button button-danger button-small" data-delete-pedigree-draft="${draft.id}">Delete</button>
            </div>
          </div>`;
        }).join("")}</div>
      </div>` : ""}
      ${imports.length ? `<div class="panel">
        <div class="panel-header"><h3>Completed pedigrees</h3><small>${imports.length} records</small></div>
        <div class="list">${imports.map((p) => {
          const subject = state.animals.find((a) => a.id === p.subjectAnimalId);
          const ancestorCount = Object.values(p.ancestorIds || {}).filter(Boolean).length;
          return `<div class="list-item pedigree-document-card">
            <div class="pedigree-document-icon">${p.mimeType === "application/pdf" ? "PDF" : (p.sourceDataUrl || p.attachmentStored) ? "▧" : "⌘"}</div>
            <div class="list-item-main">
              <strong>${esc(subject?.name || "Deleted animal")}</strong>
              <span>${esc(p.fileName || "Manual pedigree")} · ${ancestorCount} ancestors · ${new Date(p.importedAt).toLocaleString()}</span>
            </div>
            <div class="list-item-actions">
              <button type="button" class="button button-ghost button-small" data-view-pedigree="${p.id}">View</button>
              <button type="button" class="button button-ghost button-small" data-print-pedigree="${p.subjectAnimalId}">Print</button>
              <button type="button" class="button button-danger button-small" data-delete-pedigree="${p.id}">Delete</button>
            </div>
          </div>`;
        }).join("")}</div>
      </div>` : emptyState("No completed pedigrees yet.", "Start the guided builder and save a completed pedigree.")}`;

    $("#import-pedigree").addEventListener("click", () => openPedigreeImport());
    $$('[data-resume-pedigree-draft]', $("#view-pedigrees")).forEach((button) =>
      button.addEventListener("click", () => openPedigreeImport("", button.dataset.resumePedigreeDraft)));
    $$('[data-delete-pedigree-draft]', $("#view-pedigrees")).forEach((button) =>
      button.addEventListener("click", () => deletePedigreeDraft(button.dataset.deletePedigreeDraft)));
    const completedList = $("#view-pedigrees");
    completedList.addEventListener("click", (event) => {
      const viewButton = event.target.closest("[data-view-pedigree]");
      const printButton = event.target.closest("[data-print-pedigree]");
      const deleteButton = event.target.closest("[data-delete-pedigree]");
      if (viewButton) openPedigreeRecord(viewButton.dataset.viewPedigree);
      else if (printButton) openPrintPedigreeForm(printButton.dataset.printPedigree);
      else if (deleteButton) deletePedigreeRecord(deleteButton.dataset.deletePedigree);
    });
  }

  function ancestorCardHtml(slot, initial = {}) {
    const existingId = initial.existingId || "";
    const manual = initial.manual || {};
    const hasManual = Boolean(manual.name || manual.tag || manual.registrationNumber || manual.breed || manual.color || manual.breeder);
    const options = state.animals
      .filter((animal) => !slot.sex || animal.sex === slot.sex || animal.sex === "Unknown")
      .sort((a,b) => (a.name || "").localeCompare(b.name || ""))
      .map((animal) => `<option value="${animal.id}" ${animal.id === existingId ? "selected" : ""}>${esc(animal.name)}${animal.earTagNumber || animal.tag ? ` · ${esc(animal.earTagNumber || animal.tag)}` : ""}</option>`)
      .join("");

    return `<article class="ancestor-card ${existingId ? "linked" : ""}" data-ancestor-card="${slot.key}">
      <div class="ancestor-card-header">
        <strong>${esc(slot.label)}</strong>
        <span class="badge ${slot.sex === "Male" ? "" : "green"}">${slot.sex}</span>
      </div>
      <label>Use an animal already in HerdHarbor
        <select name="${slot.key}_existingId" data-existing-select="${slot.key}">
          <option value="">Unknown or enter a new ancestor</option>
          ${options}
        </select>
      </label>
      <details class="ancestor-manual" ${hasManual ? "open" : ""}>
        <summary>Enter a new ancestor instead</summary>
        <div class="ancestor-fields">
          ${field("Name", `${slot.key}_name`, manual.name || "")}
          ${field("ID / tattoo", `${slot.key}_tag`, manual.tag || "")}
          ${field("Registration", `${slot.key}_registrationNumber`, manual.registrationNumber || "")}
          ${field("Breed", `${slot.key}_breed`, manual.breed || "")}
          ${field("Color / variety", `${slot.key}_color`, manual.color || "")}
          ${field("Breeder", `${slot.key}_breeder`, manual.breeder || "")}
        </div>
      </details>
      <div class="match-hint" data-match-hint="${slot.key}"></div>
      <div class="ancestor-tools"><button type="button" class="text-button" data-clear-ancestor="${slot.key}">Clear / mark unknown</button></div>
    </article>`;
  }

  async function openPedigreeImport(subjectAnimalId = "", draftId = "") {
    const openedState=state,openedEpoch=accountEpoch,openedRaw=lastSavedRaw;
    const session=()=>String(window.HerdHarborCloud?.getSession?.()?.user?.id||"");
    const openedAccount=session();
    const sameWorkspace=()=>state===openedState&&accountEpoch===openedEpoch&&session()===openedAccount&&lastSavedRaw===openedRaw;
    if (!state.animals.some((animal) => animal.status !== "Ancestor Only")) {
      toast("Add the animal receiving the pedigree before building it.", "error");
      navigate("animals");
      return;
    }

    const storedDraft = (state.pedigreeDrafts || []).find((draft) => draft.id === draftId) || null;
    const initial = storedDraft?.data || {};
    let sourceDocument = storedDraft?.sourceDocument || null;
    if (storedDraft && sourceDocument?.attachmentStored && !sourceDocument.dataUrl) {
      sourceDocument = await getPedigreeAttachment(storedDraft.id).catch(() => sourceDocument);
    }
    if(!sameWorkspace())return toast("Account or records changed. Reopen the pedigree builder.","error");
    let currentStep = Math.min(5, Math.max(1, Number(storedDraft?.step || 1)));
    const selectedSubjectId = subjectAnimalId || initial.subjectAnimalId || "";

    const subjectOptions = state.animals
      .filter((animal) => animal.status !== "Ancestor Only")
      .sort((a,b) => (a.name || "").localeCompare(b.name || ""))
      .map((animal) => `<option value="${animal.id}" ${animal.id === selectedSubjectId ? "selected" : ""}>${esc(animal.name)}${animal.earTagNumber || animal.tag ? ` · ${esc(animal.earTagNumber || animal.tag)}` : ""}</option>`)
      .join("");

    const slotsFor = (generation) => PEDIGREE_SLOTS
      .filter((slot) => slot.generation === generation)
      .map((slot) => ancestorCardHtml(slot, initial.ancestors?.[slot.key] || {}))
      .join("");

    openModal(storedDraft ? "Resume pedigree draft" : "Build or import pedigree", `
      <form id="pedigree-import-form">
        <div class="pedigree-stepper" aria-label="Pedigree builder steps">
          ${[
            [1, "Animal & source"],
            [2, "Parents"],
            [3, "Grandparents"],
            [4, "Great-grandparents"],
            [5, "Review & save"]
          ].map(([step, label]) => `<button type="button" class="pedigree-step-button" data-wizard-step="${step}"><span>${step}</span><span>${label}</span></button>`).join("")}
        </div>

        <section class="wizard-panel" data-pedigree-step="1">
          <div class="wizard-heading"><h3>Choose the animal and source</h3><p>Start with the animal receiving this pedigree. A source photo or PDF is optional.</p></div>
          <div class="pedigree-warning">Images larger than the browser limit are compressed automatically. PDF files must be 1.25 MB or smaller.</div>
          <div class="form-grid two">
            <label>Animal receiving this pedigree
              <select name="subjectAnimalId" id="pedigree-subject" required>
                <option value="">Choose an animal</option>
                ${subjectOptions}
              </select>
            </label>
            ${field("Source or breeder notes", "sourceNotes", initial.sourceNotes || "")}
          </div>
          <div class="form-grid two" id="pedigree-subject-details">
            ${field("Tattoo / ear number", "subjectTattoo", initial.subjectTattoo || "")}
            ${field("Registration number", "subjectRegistrationNumber", initial.subjectRegistrationNumber || "")}
            ${field("Breeder name", "subjectBreeder", initial.subjectBreeder || "")}
            ${field("Color / variety", "subjectColor", initial.subjectColor || "")}
          </div>
          <div class="pedigree-source-box">
            <input id="pedigree-file" class="hidden" type="file" accept="image/jpeg,image/png,application/pdf">
            <div id="pedigree-drop" class="file-drop" role="button" tabindex="0">
              <div>
                <strong>Drop a pedigree here or choose a file</strong>
                <small>JPG, PNG, or PDF. Large photos will be resized for easier upload.</small>
                <div class="file-actions"><span class="button button-ghost button-small">Choose file</span></div>
              </div>
            </div>
            <div id="pedigree-source-preview" class="pedigree-source-preview" style="margin-top:12px"></div>
          </div>
        </section>

        <section class="wizard-panel" data-pedigree-step="2" hidden>
          <div class="wizard-heading"><h3>Add the parents</h3><p>Select an existing animal, enter a new ancestor, or leave the position unknown.</p></div>
          <div class="ancestor-grid">${slotsFor("Parents")}</div>
        </section>

        <section class="wizard-panel" data-pedigree-step="3" hidden>
          <div class="wizard-heading"><h3>Add the grandparents</h3><p>Work through the sire side and dam side without seeing the entire pedigree at once.</p></div>
          <div class="ancestor-grid">${slotsFor("Grandparents")}</div>
        </section>

        <section class="wizard-panel" data-pedigree-step="4" hidden>
          <div class="wizard-heading"><h3>Add the great-grandparents</h3><p>Unknown ancestors may be left blank. You can save this pedigree as a draft at any time.</p></div>
          <div class="ancestor-grid">${slotsFor("Great-grandparents")}</div>
        </section>

        <section class="wizard-panel" data-pedigree-step="5" hidden>
          <div class="wizard-heading"><h3>Review and confirm</h3><p>Check what will be linked or created before saving the pedigree.</p></div>
          <div id="pedigree-review"></div>
          ${textareaField("Pedigree notes", "notes", initial.notes || "")}
        </section>

        <div class="wizard-footer">
          <button type="button" class="button button-ghost" id="cancel-pedigree-import">Cancel</button>
          <button type="button" class="button button-ghost" id="save-pedigree-draft">Save draft & exit</button>
          <span class="wizard-spacer"></span>
          <button type="button" class="button button-ghost" id="pedigree-previous">Previous</button>
          <button type="button" class="button button-primary" id="pedigree-next">Next</button>
          <button type="submit" class="button button-primary hidden" id="pedigree-confirm">Confirm & save pedigree</button>
        </div>
      </form>`, `Guided pedigree builder`);

    $(".modal").classList.add("modal-wide");
    const form = $("#pedigree-import-form");
    const subjectSelect = $("#pedigree-subject");
    const fileInput = $("#pedigree-file");
    const dropZone = $("#pedigree-drop");
    const preview = $("#pedigree-source-preview");
    let applyingInheritedAncestry = false;
    let saving=false,fileSequence=0;
    const current=()=>sameWorkspace()&&form.isConnected;
    const busy=value=>{saving=value;$("#save-pedigree-draft").disabled=value;$("#pedigree-confirm").disabled=value;};
    const requireCurrent=()=>{if(current())return true;toast("Account or records changed. Reopen the pedigree builder.","error");return false;};

    const applyExistingAncestry = (animalId, ownerKey = "subject", replaceBranch = false) => {
      const inherited = existingPedigreeAncestry(animalId);
      const branchRelations = PEDIGREE_RELATIONS.filter(([key]) => key === ownerKey);
      const descendantKeys = new Set();
      const queue = branchRelations.map(([, , key]) => key);
      while (queue.length) {
        const key = queue.shift();
        if (descendantKeys.has(key)) continue;
        descendantKeys.add(key);
        PEDIGREE_RELATIONS
          .filter(([parentKey]) => parentKey === key)
          .forEach(([, , childKey]) => queue.push(childKey));
      }

      applyingInheritedAncestry = true;
      descendantKeys.forEach((slotKey) => {
        const select = form.elements[`${slotKey}_existingId`];
        if (!select) return;
        const inheritedId = ownerKey === "subject"
          ? inherited[slotKey]
          : inherited[slotKey.slice(ownerKey.length).replace(/^./, (letter) => letter.toLowerCase())];
        if (replaceBranch || select.dataset.inherited === "true" || !select.value) {
          select.value = inheritedId || "";
          select.dataset.inherited = inheritedId ? "true" : "";
          select.dispatchEvent(new Event("change"));
        }
      });
      applyingInheritedAncestry = false;
    };

    const populateSubjectDetails = (force = false) => {
      const subject = state.animals.find((a) => a.id === subjectSelect.value);
      if (!subject) return;
      const values = {
        subjectTattoo: subject.tattoo || "",
        subjectRegistrationNumber: subject.registrationNumber || "",
        subjectBreeder: subject.breeder || "",
        subjectColor: subject.color || ""
      };
      Object.entries(values).forEach(([name, value]) => {
        const input = form.elements[name];
        if (input && (force || !input.value)) input.value = value;
      });
    };
    subjectSelect.addEventListener("change", () => {
      populateSubjectDetails(true);
      applyExistingAncestry(subjectSelect.value, "subject", true);
    });
    populateSubjectDetails(false);

    const renderSource = () => {
      if (!sourceDocument?.dataUrl) {
        preview.innerHTML = `<p class="muted" style="margin:0">No document attached. You can build the pedigree manually.</p>`;
        return;
      }
      preview.innerHTML = `
        <div class="panel-header"><div><strong>${esc(sourceDocument.fileName)}</strong><small>${formatFileSize(sourceDocument.size)}</small></div><button type="button" class="button button-danger button-small" id="remove-pedigree-source">Remove</button></div>
        ${sourceDocument.mimeType === "application/pdf"
          ? `<object data="${sourceDocument.dataUrl}" type="application/pdf"><a href="${sourceDocument.dataUrl}" download="${esc(sourceDocument.fileName)}">Open PDF</a></object>`
          : `<img src="${sourceDocument.dataUrl}" alt="Uploaded pedigree preview">`}`;
      $("#remove-pedigree-source")?.addEventListener("click", () => {
        fileSequence++;
        sourceDocument = null;
        fileInput.value = "";
        renderSource();
      });
    };
    renderSource();

    const handleFile = async (file) => {
      if (!file||saving||!requireCurrent()) return;
      const attempt=++fileSequence;
      dropZone.classList.add("busy");
      dropZone.querySelector("strong").textContent = "Preparing pedigree document…";
      try {
        const prepared=await preparePedigreeDocument(file);
        if(!current()||attempt!==fileSequence||saving)return;
        sourceDocument=prepared;
        renderSource();
        toast(sourceDocument.compressed ? "Large photo compressed and attached." : "Pedigree source attached.", "success");
      } catch (error) {
        toast(error.message || "The pedigree document could not be prepared.", "error");
      } finally {
        if(current()&&attempt===fileSequence){
          dropZone.classList.remove("busy", "dragging");
          dropZone.querySelector("strong").textContent = "Drop a pedigree here or choose a file";
        }
      }
    };

    dropZone.addEventListener("click", () => fileInput.click());
    dropZone.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        fileInput.click();
      }
    });
    ["dragenter", "dragover"].forEach((name) => dropZone.addEventListener(name, (event) => {
      event.preventDefault();
      dropZone.classList.add("dragging");
    }));
    ["dragleave", "drop"].forEach((name) => dropZone.addEventListener(name, (event) => {
      event.preventDefault();
      dropZone.classList.remove("dragging");
    }));
    dropZone.addEventListener("drop", (event) => handleFile(event.dataTransfer?.files?.[0]));
    fileInput.addEventListener("change", (event) => handleFile(event.target.files?.[0]));

    PEDIGREE_SLOTS.forEach((slot) => {
      const card = $(`[data-ancestor-card="${slot.key}"]`);
      const existingSelect = $(`[data-existing-select="${slot.key}"]`);
      const manualDetails = $(".ancestor-manual", card);
      const manualInputs = $$(`input[name^="${slot.key}_"]`, card);
      const updateCardMode = () => {
        const linked = Boolean(existingSelect.value);
        card.classList.toggle("linked", linked);
        if (linked) {
          const animal = state.animals.find((a) => a.id === existingSelect.value);
          manualDetails.open = false;
          $(`[data-match-hint="${slot.key}"]`).textContent = animal ? `Using existing record: ${animal.name}` : "";
        } else {
          updateDuplicateHint(slot.key);
        }
      };
      existingSelect.addEventListener("change", () => {
        if (!applyingInheritedAncestry) {
          existingSelect.dataset.inherited = "";
          applyExistingAncestry(existingSelect.value, slot.key, true);
        }
        updateCardMode();
      });
      manualInputs.forEach((input) => input.addEventListener("input", () => updateDuplicateHint(slot.key)));
      $(`[data-clear-ancestor="${slot.key}"]`).addEventListener("click", () => {
        existingSelect.value = "";
        existingSelect.dataset.inherited = "";
        manualInputs.forEach((input) => input.value = "");
        manualDetails.open = false;
        $(`[data-match-hint="${slot.key}"]`).textContent = "";
        existingSelect.dispatchEvent(new Event("change"));
      });
      updateCardMode();
    });
    if (!storedDraft && selectedSubjectId) applyExistingAncestry(selectedSubjectId, "subject", false);

    const validateStep = (step) => {
      if (step === 1 && !subjectSelect.value) {
        toast("Choose the animal receiving the pedigree before continuing.", "error");
        subjectSelect.focus();
        return false;
      }
      return true;
    };

    const showStep = (step) => {
      currentStep = Math.min(5, Math.max(1, Number(step)));
      $$('[data-pedigree-step]', form).forEach((panel) => panel.hidden = Number(panel.dataset.pedigreeStep) !== currentStep);
      $$('[data-wizard-step]', form).forEach((button) => {
        const buttonStep = Number(button.dataset.wizardStep);
        button.classList.toggle("active", buttonStep === currentStep);
        button.classList.toggle("complete", buttonStep < currentStep);
      });
      $("#pedigree-previous").classList.toggle("hidden", currentStep === 1);
      $("#pedigree-next").classList.toggle("hidden", currentStep === 5);
      $("#pedigree-confirm").classList.toggle("hidden", currentStep !== 5);
      if (currentStep === 5) renderPedigreeWizardReview(form, sourceDocument);
      $(".modal").scrollTo({ top: 0, behavior: "smooth" });
    };

    $$('[data-wizard-step]', form).forEach((button) => button.addEventListener("click", () => {
      const nextStep = Number(button.dataset.wizardStep);
      if (nextStep > currentStep && !validateStep(currentStep)) return;
      showStep(nextStep);
    }));
    $("#pedigree-previous").addEventListener("click", () => showStep(currentStep - 1));
    $("#pedigree-next").addEventListener("click", () => {
      if (!validateStep(currentStep)) return;
      showStep(currentStep + 1);
    });
    $("#cancel-pedigree-import").addEventListener("click", closeModal);

    $("#save-pedigree-draft").addEventListener("click", async () => {
      if(saving||!requireCurrent())return;
      if (!subjectSelect.value) return toast("Choose an animal before saving the draft.", "error");
      busy(true);fileSequence++;
      const data = collectPedigreeFormData(form);
      const draft = {
        // Use a new attachment key so a failed replacement cannot overwrite
        // the previously committed draft or its source document.
        id: uid("pedigreeDraft"),
        subjectAnimalId: data.subjectAnimalId,step:currentStep,data,sourceDocument,
        savedAt:new Date().toISOString()
      };
      let stored=false;
      try{
        if(sourceDocument?.attachmentStored&&!sourceDocument.dataUrl)throw new Error("The previous draft attachment is missing. Recover it before replacing this draft.");
        if (sourceDocument?.dataUrl) {
          await putPedigreeAttachment(draft.id, sourceDocument);
          stored=true;
          draft.sourceDocument={...sourceDocument,dataUrl:"",attachmentStored:true};
        }
        if(!current())throw new Error("Account or records changed. No draft was saved.");
        const candidate={...openedState,pedigreeDrafts:[...(openedState.pedigreeDrafts||[]).filter(item=>item.id!==storedDraft?.id),draft],
          activity:[{id:uid("activity"),text:`Saved a pedigree draft for ${animalName(data.subjectAnimalId)}.`,type:"pedigree",date:new Date().toISOString()},...(openedState.activity||[])].slice(0,30)};
        if(window.HerdHarborApp.commitState(candidate,"Pedigree draft saved.")!==true)throw new Error("Draft storage failed.");
        stored=false;
        if(storedDraft?.id)await deletePedigreeAttachment(storedDraft.id).catch(error=>console.warn("Old draft attachment cleanup failed.",error));
        if(accountEpoch===openedEpoch&&session()===openedAccount&&form.isConnected){closeModal();navigate("pedigrees");}
      }catch(error){
        if(stored)await deletePedigreeAttachment(draft.id).catch(cleanup=>console.warn("Uncommitted draft attachment cleanup failed.",cleanup));
        toast(error.message||"The pedigree draft could not be saved.","error");
      }finally{if(form.isConnected)busy(false);}
    });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if(saving||!requireCurrent()||!validateStep(1))return;
      const data = collectPedigreeFormData(form);
      const subject = state.animals.find((a) => a.id === data.subjectAnimalId);
      if (!subject) return toast("Choose the animal receiving this pedigree.", "error");
      busy(true);fileSequence++;
      try{
        await savePedigreeImport({
          fd: new FormData(form),subject,draft:data.ancestors,sourceDocument,draftId:storedDraft?.id||""
        });
      }finally{if(form.isConnected)busy(false);}
    });

    showStep(currentStep);
  }


  function collectPedigreeFormData(form) {
    const value = (name) => String(form.elements[name]?.value || "").trim();
    const ancestors = {};
    PEDIGREE_SLOTS.forEach((slot) => {
      ancestors[slot.key] = {
        existingId: value(`${slot.key}_existingId`),
        manual: {
          name: value(`${slot.key}_name`),
          tag: value(`${slot.key}_tag`),
          registrationNumber: value(`${slot.key}_registrationNumber`),
          breed: value(`${slot.key}_breed`),
          color: value(`${slot.key}_color`),
          breeder: value(`${slot.key}_breeder`),
          sex: slot.sex
        }
      };
    });
    return {
      subjectAnimalId: value("subjectAnimalId"),
      sourceNotes: value("sourceNotes"),
      subjectTattoo: value("subjectTattoo"),
      subjectRegistrationNumber: value("subjectRegistrationNumber"),
      subjectBreeder: value("subjectBreeder"),
      subjectColor: value("subjectColor"),
      notes: value("notes"),
      ancestors
    };
  }

  function renderPedigreeWizardReview(form, sourceDocument) {
    const data = collectPedigreeFormData(form);
    const subject = state.animals.find((animal) => animal.id === data.subjectAnimalId);
    let linkCount = 0;
    let createCount = 0;
    let unknownCount = 0;
    const duplicateWarnings = [];
    const rows = PEDIGREE_SLOTS.map((slot) => {
      const entry = data.ancestors[slot.key];
      if (entry.existingId) {
        linkCount += 1;
        const animal = state.animals.find((item) => item.id === entry.existingId);
        return `<tr><td>${esc(slot.label)}</td><td><span class="badge green">Existing</span></td><td><strong>${esc(animal?.name || "Unknown")}</strong></td><td>${esc(animal?.earTagNumber || animal?.tag || animal?.tattoo || "—")}</td></tr>`;
      }
      const manual = entry.manual;
      if (manual.name || manual.tag || manual.registrationNumber) {
        createCount += 1;
        const matches = findPedigreeMatches(manual);
        if (matches.length) duplicateWarnings.push(`${slot.label}: ${matches.map((item) => item.name).join(", ")}`);
        return `<tr><td>${esc(slot.label)}</td><td><span class="badge warning">New ancestor</span></td><td><strong>${esc(manual.name || manual.tag || manual.registrationNumber)}</strong></td><td>${esc(manual.tag || "—")}</td></tr>`;
      }
      unknownCount += 1;
      return `<tr><td>${esc(slot.label)}</td><td><span class="badge gray">Unknown</span></td><td>—</td><td>—</td></tr>`;
    }).join("");

    $("#pedigree-review").innerHTML = `
      <div class="review-summary-grid">
        <div class="review-summary-card"><small>Animal</small><strong>${esc(subject?.name || "Not selected")}</strong></div>
        <div class="review-summary-card"><small>Source</small><strong>${esc(sourceDocument?.fileName || "Manual entry")}</strong></div>
        <div class="review-summary-card"><small>Existing links</small><strong>${linkCount}</strong></div>
        <div class="review-summary-card"><small>New / unknown</small><strong>${createCount} new · ${unknownCount} unknown</strong></div>
      </div>
      ${duplicateWarnings.length ? `<div class="pedigree-warning" style="margin-top:14px"><strong>Possible duplicate records:</strong><br>${duplicateWarnings.map(esc).join("<br>")}</div>` : ""}
      <div class="data-table-wrap" style="margin-top:14px"><table class="data-table"><thead><tr><th>Position</th><th>Action</th><th>Animal</th><th>ID / tattoo</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  async function deletePedigreeDraft(id) {
    const draft = state.pedigreeDrafts.find((item) => item.id === id);
    if (!draft) return;
    if (!confirm(`Delete the unfinished pedigree draft for ${animalName(draft.subjectAnimalId)}?`)) return;
    const epoch=accountEpoch;
    const candidate={...state,pedigreeDrafts:state.pedigreeDrafts.filter(item=>item.id!==id)};
    if(window.HerdHarborApp.commitState(candidate,"Pedigree draft deleted.")!==true)return false;
    if(!(state.pedigrees||[]).some(p=>p.id===id)&&!(state.pedigreeDrafts||[]).some(d=>d.id===id)){
      await deletePedigreeAttachment(id).catch(error=>console.warn("Deleted draft attachment cleanup failed.",error));
    }
    if(accountEpoch===epoch)renderPedigrees();
    return true;
  }

  async function preparePedigreeDocument(file) {
    const type = file.type || "";
    const allowed = ["image/jpeg", "image/png", "application/pdf"];
    if (!allowed.includes(type)) throw new Error("Use a JPG, PNG, or PDF pedigree.");

    if (type === "application/pdf") {
      if (file.size > 1_250_000) throw new Error("PDF pedigrees must be 1.25 MB or smaller in this browser.");
      return {
        fileName: file.name,
        mimeType: type,
        size: file.size,
        dataUrl: await readFileAsDataURL(file),
        compressed: false
      };
    }

    if (file.size <= 900_000) {
      return {
        fileName: file.name,
        mimeType: type,
        size: file.size,
        dataUrl: await readFileAsDataURL(file),
        compressed: false
      };
    }

    const originalUrl = await readFileAsDataURL(file);
    const image = await loadPedigreeImage(originalUrl);
    let width = image.naturalWidth;
    let height = image.naturalHeight;
    const maxDimension = 2000;
    const scale = Math.min(1, maxDimension / Math.max(width, height));
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { alpha: false });
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);

    let quality = .88;
    let blob = await canvasToBlob(canvas, quality);
    while (blob.size > 900_000 && quality > .58) {
      quality -= .08;
      blob = await canvasToBlob(canvas, quality);
    }
    if (blob.size > 1_100_000) throw new Error("This photo is still too large after compression. Crop it closer to the pedigree and try again.");

    return {
      fileName: file.name.replace(/\.(png|jpe?g)$/i, "") + "-compressed.jpg",
      mimeType: "image/jpeg",
      size: blob.size,
      dataUrl: await readFileAsDataURL(blob),
      compressed: true
    };
  }

  function loadPedigreeImage(dataUrl) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("The image could not be opened."));
      image.src = dataUrl;
    });
  }

  function canvasToBlob(canvas, quality) {
    return new Promise((resolve, reject) => canvas.toBlob(
      (blob) => blob ? resolve(blob) : reject(new Error("The photo could not be compressed.")),
      "image/jpeg",
      quality
    ));
  }

  async function prepareProfileImage(file, options = {}) {
    const allowed = ["image/jpeg", "image/png", "image/webp"];
    if (!allowed.includes(file.type)) throw new Error("Use a JPG, PNG, or WebP image.");

    const maxDimension = Number(options.maxDimension || 720);
    const targetBytes = Number(options.targetBytes || 120000);
    const outputType = options.outputType || "image/jpeg";
    const background = Object.prototype.hasOwnProperty.call(options, "background")
      ? options.background
      : "#ffffff";

    const originalUrl = await readFileAsDataURL(file);
    const image = await loadPedigreeImage(originalUrl);
    let width = image.naturalWidth;
    let height = image.naturalHeight;
    let scale = Math.min(1, maxDimension / Math.max(width, height));
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));

    let quality = .84;
    let blob = null;
    let attempts = 0;

    while (attempts < 10) {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d", { alpha: outputType !== "image/jpeg" });
      if (background) {
        context.fillStyle = background;
        context.fillRect(0, 0, width, height);
      } else {
        context.clearRect(0, 0, width, height);
      }
      context.drawImage(image, 0, 0, width, height);
      blob = await canvasToImageBlob(canvas, outputType, quality);

      if (blob.size <= targetBytes) break;
      if (quality > .5) {
        quality -= .08;
      } else {
        width = Math.max(240, Math.round(width * .84));
        height = Math.max(240, Math.round(height * .84));
        quality = .72;
      }
      attempts += 1;
    }

    if (!blob || blob.size > Math.max(targetBytes * 1.5, 220000)) {
      throw new Error("The image is still too large after compression. Crop it closer and try again.");
    }

    const extension = outputType === "image/webp" ? "webp" : "jpg";
    return {
      fileName: file.name.replace(/\.[^.]+$/, "") + `-profile.${extension}`,
      mimeType: outputType,
      size: blob.size,
      dataUrl: await readFileAsDataURL(blob),
      compressed: blob.size < file.size || width !== image.naturalWidth || height !== image.naturalHeight
    };
  }

  function canvasToImageBlob(canvas, type, quality) {
    return new Promise((resolve, reject) => canvas.toBlob(
      (blob) => blob ? resolve(blob) : reject(new Error("The image could not be compressed.")),
      type,
      quality
    ));
  }

  function formatFileSize(bytes = 0) {
    if (!bytes) return "0 KB";
    if (bytes < 1_000_000) return `${Math.max(1, Math.round(bytes / 1000))} KB`;
    return `${(bytes / 1_000_000).toFixed(2)} MB`;
  }

  function formatStorageBytes(bytes = 0) {
    if (!Number.isFinite(bytes) || bytes < 0) return "Unavailable";
    if (bytes < 1_000) return `${Math.round(bytes)} B`;
    if (bytes < 1_000_000) return `${(bytes / 1_000).toFixed(bytes < 10_000 ? 1 : 0)} KB`;
    if (bytes < 1_000_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
    return `${(bytes / 1_000_000_000).toFixed(2)} GB`;
  }

  async function refreshDeviceStorageSummary() {
    const stateSize = $("#settings-state-size");
    const used = $("#settings-storage-used");
    const available = $("#settings-storage-available");
    const persistence = $("#settings-storage-persistence");
    if (stateSize) stateSize.textContent = formatStorageBytes(new Blob([lastSavedRaw]).size);

    try {
      const estimate = await navigator.storage?.estimate?.();
      const persistent = await navigator.storage?.persisted?.();
      if (used) used.textContent = estimate ? formatStorageBytes(estimate.usage || 0) : "Unavailable";
      if (available) {
        available.textContent = estimate?.quota
          ? formatStorageBytes(Math.max(0, estimate.quota - (estimate.usage || 0)))
          : "Unavailable";
      }
      if (persistence) persistence.textContent = persistent ? "Protected from routine cleanup" : "Browser managed";
    } catch {
      if (used) used.textContent = "Unavailable";
      if (available) available.textContent = "Unavailable";
      if (persistence) persistence.textContent = "Browser managed";
    }
  }

  function updateDuplicateHint(slotKey) {
    const hint = $(`[data-match-hint="${slotKey}"]`);
    const card = $(`[data-ancestor-card="${slotKey}"]`);
    if (!hint || !card) return;
    const manual = {
      name: $(`[name="${slotKey}_name"]`, card)?.value || "",
      tag: $(`[name="${slotKey}_tag"]`, card)?.value || "",
      registrationNumber: $(`[name="${slotKey}_registrationNumber"]`, card)?.value || ""
    };
    const candidates = findPedigreeMatches(manual);
    if (!candidates.length) {
      hint.textContent = "";
      return;
    }
    const candidate = candidates[0];
    hint.innerHTML = `Possible match: ${esc(candidate.name)}${candidate.tag ? ` · ${esc(candidate.tag)}` : ""}
      <button type="button" data-use-pedigree-match="${candidate.id}" data-slot="${slotKey}">Use existing</button>`;
    $(`[data-use-pedigree-match="${candidate.id}"]`, hint)?.addEventListener("click", () => {
      const select = $(`[data-existing-select="${slotKey}"]`);
      select.value = candidate.id;
      select.dispatchEvent(new Event("change"));
    });
  }

  function normalizePedigreeValue(value = "") {
    return String(value).toLowerCase().replace(/[^a-z0-9]/g, "");
  }

  function findPedigreeMatches(manual) {
    const name = normalizePedigreeValue(manual.name);
    const tag = normalizePedigreeValue(manual.tag);
    const registration = normalizePedigreeValue(manual.registrationNumber);
    if (!name && !tag && !registration) return [];
    return state.animals.filter((animal) => {
      return (name && normalizePedigreeValue(animal.name) === name) ||
        (tag && (normalizePedigreeValue(animal.earTagNumber) === tag || normalizePedigreeValue(animal.tag) === tag || normalizePedigreeValue(animal.tattoo) === tag)) ||
        (registration && normalizePedigreeValue(animal.registrationNumber) === registration);
    }).slice(0, 4);
  }

  async function savePedigreeImport({ fd, subject, draft, sourceDocument, draftId = "" }) {
    const original = state, epoch = accountEpoch, raw = lastSavedRaw;
    const session = () => String(window.HerdHarborCloud?.getSession?.()?.user?.id || "");
    const account = session();
    const current = () => state === original && accountEpoch === epoch && session() === account &&
      lastSavedRaw === raw && canonicalStateStore?.getRaw?.() === raw;
    const ancestorIds = {};
    const now = new Date().toISOString();
    let pedigreeId = "", attachmentWritten = false;
    const ownerOf = row => String(row?.ownerId || row?.userId || row?.accountId || "").trim();
    const speciesOf = row => {
      const v=String(row?.species||"").trim().toLowerCase();
      return /^(dog|dogs|canine)$/.test(v)?"dog":/^(cat|cats|feline)$/.test(v)?"cat":
        /^(rabbit|rabbits)$/.test(v)?"rabbit":/^(cavy|cavies|guinea pigs?|guinea-pigs?)$/.test(v)?"cavy":v;
    };

    try {
      if(!current())throw new Error("Account or records changed. Reopen the pedigree builder.");
      if(sourceDocument?.attachmentStored&&!sourceDocument.dataUrl)throw new Error("The stored draft attachment is missing. Recover it before completing the pedigree.");
      // Copy only the affected collections and animal records. Attachment
      // contents and unrelated farm records are not cloned or modified.
      const animals=(original.animals||[]).map(animal=>({...animal}));
      const byId=new Map(), ambiguous=new Set();
      for(const animal of animals){
        const key=String(animal.id||"").trim();
        if(byId.has(key))ambiguous.add(key);else byId.set(key,animal);
      }
      const target=byId.get(String(subject.id||"").trim());
      if(!target||ambiguous.has(String(subject.id||"").trim())||!speciesOf(target))throw new Error("The receiving animal must have a unique ID and recorded species.");
      const compatible=animal=>speciesOf(animal)===speciesOf(target)&&ownerOf(animal)===ownerOf(target);
      const stagedMatches=new Map();
      const keyFor=manual=>[manual.registrationNumber,manual.tag].map(normalizePedigreeValue).filter(Boolean);
      PEDIGREE_SLOTS.forEach((slot) => {
        const entry=draft[slot.key]||{}, manual=entry.manual||{};
        if(entry.existingId){
          const id=String(entry.existingId).trim(),record=byId.get(id);
          if(!record||ambiguous.has(id)||!compatible(record))throw new Error(slot.label+": choose a unique animal of the same species and account.");
          if(record.id===target.id)throw new Error(slot.label+": an animal cannot be its own ancestor.");
          ancestorIds[slot.key]=record.id;
          return;
        }
        if(!(manual.name||manual.tag||manual.registrationNumber)){ancestorIds[slot.key]="";return;}
        if(!manual.name)throw new Error(slot.label+": enter the ancestor's name.");
        const ids=keyFor(manual);
        const duplicate=animals.find(row=>compatible(row)&&ids.some(key=>[row.registrationNumber,row.tag,row.tattoo,row.earTagNumber].map(normalizePedigreeValue).includes(key)));
        if(duplicate){
          const staged=stagedMatches.get(duplicate.id);
          const same=staged&&["name","tag","registrationNumber","breed","color","breeder","sex"].every(field=>normalizePedigreeValue(staged[field])===normalizePedigreeValue(manual[field]));
          if(!same)throw new Error(slot.label+": an identifier matches an existing record. Select the existing animal or correct the conflicting draft fields.");
          ancestorIds[slot.key]=duplicate.id;return;
        }
        const id=uid("animal");
        const record={id,name:manual.name,tag:manual.tag,tattoo:manual.tag,registrationNumber:manual.registrationNumber,
          breeder:manual.breeder,species:target.species,breed:manual.breed||target.breed||"",sex:slot.sex,dob:"",
          color:manual.color,location:"",status:"Ancestor Only",isAncestorOnly:true,sireId:"",damId:"",
          ...(ownerOf(target)?{ownerId:ownerOf(target)}:{}),
          notes:`Created from pedigree import for ${target.name}.`,createdAt:now};
        animals.push(record);byId.set(id,record);stagedMatches.set(id,manual);ancestorIds[slot.key]=id;
      });

      // This is an explicit reviewed edit of the subject's identity, not
      // permission to overwrite existing recorded ancestry elsewhere.
      Object.assign(target,{
        tattoo:String(fd.get("subjectTattoo")||"").trim(),registrationNumber:String(fd.get("subjectRegistrationNumber")||"").trim(),
        breeder:String(fd.get("subjectBreeder")||"").trim(),color:String(fd.get("subjectColor")||"").trim(),updatedAt:now
      });
      const allIds={subject:target.id,...ancestorIds};
      PEDIGREE_RELATIONS.forEach(([ownerKey,relationField,parentKey])=>{
        const ownerId=allIds[ownerKey],parentId=allIds[parentKey];
        if (!ownerId || !parentId) return;
        const record=byId.get(String(ownerId).trim());
        if(!record)throw new Error("An ancestor record could not be found.");
        if(record[relationField]&&String(record[relationField]).trim()!==String(parentId).trim())throw new Error((record.name||record.id)+": existing "+relationField+" conflicts with this draft. Correct the source animal record first.");
        record[relationField]=parentId;
      });
      if(!allowsAnimalTransition(original.animals,animals))return false;
      pedigreeId=uid("pedigree");
      const candidate={...original,animals,pedigrees:[...(original.pedigrees||[]),{
        id:pedigreeId,subjectAnimalId:target.id,ancestorIds,sourceNotes:String(fd.get("sourceNotes")||"").trim(),
        notes:String(fd.get("notes")||"").trim(),fileName:sourceDocument?.fileName||"Manual pedigree",
        mimeType:sourceDocument?.mimeType||"",fileSize:sourceDocument?.size||0,sourceDataUrl: "",
        attachmentStored: Boolean(sourceDocument?.dataUrl),
        importedAt:now,mode:"guided-manual-review",builderVersion:"0.2.1"
      }],pedigreeDrafts:(original.pedigreeDrafts||[]).filter(item=>item.id!==draftId),
        activity:[{id:uid("activity"),text:`Completed a pedigree for ${target.name}.`,type:"pedigree",date:now},...(original.activity||[])].slice(0,30)};
      const integrity=window.HerdHarborBreedingIntegrity203?.validateMutation?.(original,candidate);
      if(!integrity?.ok)throw new Error(integrity?.errors?.[0]?.detail||"Pedigree validation is unavailable.");
      if (sourceDocument?.dataUrl) {
        await putPedigreeAttachment(pedigreeId, sourceDocument);
        attachmentWritten=true;
      }
      if(!current())throw new Error("Account or records changed while storing the attachment. No pedigree was saved.");
      if(window.HerdHarborApp.commitState(candidate,"Pedigree saved.")!==true)throw new Error("The pedigree could not be stored.");
      attachmentWritten=false;
      if(draftId)await deletePedigreeAttachment(draftId).catch(error=>console.warn("Completed draft attachment cleanup failed.",error));
    }catch(error){
      // Do not restore an old account snapshot or save again on failure.
      // The candidate was never active unless its durable commit succeeded.
      if(attachmentWritten)try{await deletePedigreeAttachment(pedigreeId);}catch(cleanupError){console.warn("Uncommitted pedigree attachment cleanup failed.",cleanupError);}
      toast(error.message||"The pedigree could not be saved.","error");
      return false;
    }
    if(accountEpoch===epoch&&session()===account){closeModal();navigate("pedigrees");}
    return true;
  }

  async function openPedigreeRecord(id) {
    const original=state,epoch=accountEpoch,raw=lastSavedRaw;
    const record = state.pedigrees.find((p) => p.id === id);
    if (!record) return;
    const subject = state.animals.find((a) => a.id === record.subjectAnimalId);
    const ancestorRows = PEDIGREE_SLOTS.map((slot) => {
      const animal = state.animals.find((a) => a.id === record.ancestorIds?.[slot.key]);
      return animal ? `<tr><td>${esc(slot.label)}</td><td><strong>${esc(animal.name)}</strong></td><td>${esc(animal.earTagNumber || animal.tag || animal.tattoo || "—")}</td><td>${esc(animal.registrationNumber || "—")}</td></tr>` : "";
    }).filter(Boolean).join("");

    const storedSource = record.sourceDataUrl || (record.attachmentStored
      ? (await getPedigreeAttachment(record.id).catch(() => null))?.dataUrl || ""
      : "");
    if(state!==original||accountEpoch!==epoch||lastSavedRaw!==raw)return;
    const sourcePreview = storedSource
      ? record.mimeType === "application/pdf"
        ? `<div class="pedigree-source-action panel-header"><div><strong>PDF source attached</strong><small>${esc(record.fileName || "Pedigree source.pdf")}</small></div><a class="button button-ghost" href="${storedSource}" download="${esc(record.fileName || "pedigree-source.pdf")}">Open or download PDF</a></div>`
        : `<img loading="lazy" decoding="async" src="${storedSource}" alt="Pedigree source document">`
      : record.attachmentStored
        ? `<p class="pedigree-warning">This source attachment is not stored on this device. The reviewed ancestry record remains available.</p>`
        : `<p>No source document was attached. This pedigree was entered manually.</p>`;

    openModal(subject?.name || "Pedigree record", `
      <div class="pedigree-warning">Imported with manual review. Automatic OCR was not used.</div>
      <div class="detail-grid" style="margin-top:14px">
        ${detailField("Animal", subject?.name)}
        ${detailField("Imported", new Date(record.importedAt).toLocaleString())}
        ${detailField("Source", record.fileName)}
        ${detailField("Linked ancestors", Object.values(record.ancestorIds || {}).filter(Boolean).length)}
      </div>
      <h3 style="margin-top:22px">Pedigree chart</h3>
      ${pedigreeRecordPreviewHtml(subject, record)}
      <h3 style="margin-top:22px">Pedigree source</h3>
      <div class="pedigree-source-preview">${sourcePreview}</div>
      <h3 style="margin-top:22px">Reviewed ancestry</h3>
      ${ancestorRows ? `<div class="data-table-wrap"><table class="data-table"><thead><tr><th>Position</th><th>Name</th><th>ID / tattoo</th><th>Registration</th></tr></thead><tbody>${ancestorRows}</tbody></table></div>` : `<p class="muted">No ancestors were entered.</p>`}
      <h3 style="margin-top:22px">Notes</h3>
      <p class="muted">${esc(record.notes || record.sourceNotes || "No notes recorded.")}</p>
      <div class="modal-actions">
        <button class="button button-ghost" id="close-pedigree-record">Close</button>
        <button class="button button-ghost" id="print-pedigree-record">Print sale pedigree</button>
        <button class="button button-primary" id="open-pedigree-animal">View animal</button>
      </div>`, "Pedigree import record");

    $(".modal").classList.add("modal-wide");
    $("#close-pedigree-record").addEventListener("click", closeModal);
    $("#print-pedigree-record").addEventListener("click", () => openPrintPedigreeForm(record.subjectAnimalId));
    $("#open-pedigree-animal").addEventListener("click", () => openAnimalDetail(record.subjectAnimalId));
  }

  async function deletePedigreeRecord(id) {
    const record = state.pedigrees.find((p) => p.id === id);
    if (!record) return;
    if (!confirm("Delete this imported pedigree and its attached source document? Linked animal records will remain.")) return;
    const epoch=accountEpoch;
    const candidate={...state,pedigrees:state.pedigrees.filter(p=>p.id!==id),
      activity:[{id:uid("activity"),text:`Deleted a pedigree import for ${animalName(record.subjectAnimalId)}.`,type:"pedigree",date:new Date().toISOString()},...(state.activity||[])].slice(0,30)};
    if(window.HerdHarborApp.commitState(candidate,"Pedigree import deleted.")!==true)return false;
    // A legacy draft may share the same attachment key. Never remove a
    // document still referenced by another retained record.
    if(!(state.pedigreeDrafts||[]).some(d=>d.id===id)&&!(state.pedigrees||[]).some(p=>p.id===id)){
      await deletePedigreeAttachment(id).catch(error=>console.warn("Deleted pedigree attachment cleanup failed.",error));
    }
    if(accountEpoch===epoch)renderPedigrees();
    return true;
  }

  function readFileAsDataURL(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }


  function isMobilePedigreePrintEnvironment() {
    return window.matchMedia("(max-width: 760px)").matches ||
      window.matchMedia("(display-mode: standalone)").matches ||
      Boolean(window.navigator.standalone);
  }

  function pedigreeExportContext(animalId, overrideConfig = null) {
    const subject = state.animals.find((item) => item.id === animalId);
    if (!subject) return null;

    const engine = window.HerdHarborPedigreeEngine;
    const customization = window.HerdHarborPedigreeCustomization;
    const documents = window.HerdHarborPedigreeDocuments;
    const standardPrint = window.HerdHarborStandardPedigreePrint;
    if (!engine?.buildGraph || !standardPrint?.buildHtml) return null;

    const savedPedigree = state.pedigrees
      .filter((record) => record.subjectAnimalId === animalId)
      .sort((left, right) => String(right.importedAt || "").localeCompare(String(left.importedAt || "")))[0] || null;

    const standardConfig = customization?.templateConfig?.("Standard") || {
      template: "Standard",
      generations: 4,
      rootFields: ["name", "sex", "dob", "breed", "color", "registrationNumber", "prefix"],
      ancestorFields: ["name", "sex", "dob", "breed", "color", "registrationNumber", "prefix"],
      photos: true,
      unknownDisplay: "label"
    };
    const branding = documents?.resolveBranding?.(
      state.settings?.pedigreeDocuments,
      state.profile || {}
    ) || null;

    const config = overrideConfig && customization?.normalize
      ? customization.normalize(overrideConfig)
      : (overrideConfig || standardConfig);

    const graph = engine.buildGraph({
      animals: state.animals || [],
      subject,
      subjectId: subject.id,
      ancestorIds: savedPedigree?.ancestorIds || {},
      generations: config.generations || 4
    });

    return {
      subject,
      graph,
      config,
      branding,
      standardPrint
    };
  }

  function buildPedigreePrintableHtml(animalId, sale = {}, overrideConfig = null) {
    const context = pedigreeExportContext(animalId, overrideConfig);
    if (!context) return "";

    return context.standardPrint.buildHtml({
      subject: context.subject,
      graph: context.graph,
      config: context.config,
      branding: context.branding || null,
      operationName: state.profile?.operationName || "HerdHarbor Breeder",
      defaultLogo: state.profile?.logoData || defaultHerdHarborLogo(),
      sale,
      generatedDate: new Date().toLocaleDateString(),
      mobilePrint: isMobilePedigreePrintEnvironment(),
      formatDate,
      speciesIcon
    });
  }

  function openPrintPedigreeForm(animalId) {
    const animal = state.animals.find((item) => item.id === animalId);
    if (!animal) return toast("The animal record could not be found.", "error");

    // This is the shared print entry point for Animal cards, saved pedigree
    // records and the main Pedigrees page. Dog exports must never fall through
    // to the legacy rabbit/sale-pedigree customization form.
    if (window.HerdHarborCanineIdentity?.isDog(animal)) {
      const dogPrinter = window.HerdHarborCaninePedigreePrint;
      if (typeof dogPrinter?.openForAnimal !== "function") {
        toast("Dog pedigree printing is unavailable. No document was created.", "error");
        return false;
      }
      return dogPrinter.openForAnimal(animalId);
    }

    const customization = window.HerdHarborPedigreeCustomization;
    if (!customization?.printControlsHtml || !customization?.readPrintControls) {
      return toast("Pedigree customization did not finish loading.", "error");
    }

    const initialContext = pedigreeExportContext(animalId);
    if (!initialContext) return toast("The pedigree export tools did not finish loading.", "error");
    let config = initialContext.config;

    openModal("Customize pedigree", `
      <form id="print-pedigree-form">
        <div class="pedigree-warning">Customize this pedigree below. Changes here apply to this export only; Settings controls your default pedigree configuration.</div>
        <h3 style="margin-top:18px">Pedigree layout</h3>
        <div id="pedigree-export-customization">${customization.printControlsHtml(config)}</div>

        <h3 style="margin-top:18px">Sale / transfer details</h3>
        <div class="form-grid two" style="margin-top:10px">
          ${field("Seller name", "sellerName", state.profile?.ownerName || "", true)}
          ${field("Seller contact", "sellerContact", "")}
          ${field("Buyer name", "buyerName", "")}
          ${field("Sale / transfer date", "saleDate", todayISO(), false, "date")}
          ${field("Sale price (optional)", "salePrice", "")}
          ${field("Certificate or transfer number", "transferNumber", "")}
        </div>
        ${textareaField("Sale notes", "saleNotes", "")}

        <h3 style="margin-top:18px">Preview</h3>
        <iframe id="pedigree-export-preview" title="Pedigree export preview for ${esc(animal.name)}" style="width:100%;height:58dvh;border:1px solid var(--border);border-radius:10px;background:#fff"></iframe>

        <div class="modal-actions">
          <button type="button" class="button button-ghost" id="cancel-print-pedigree">Cancel</button>
          <button type="submit" class="button button-primary">Print / Save PDF</button>
        </div>
      </form>`, `${animal.name} · Pedigree`);

    $(".modal").classList.add("modal-wide");

    const form = $("#print-pedigree-form");
    const configHost = $("#pedigree-export-customization");
    const preview = $("#pedigree-export-preview");
    let previewTimer = 0;

    const saleValues = () => Object.fromEntries(new FormData(form));

    const renderPreview = () => {
      window.clearTimeout(previewTimer);
      previewTimer = window.setTimeout(() => {
        const html = buildPedigreePrintableHtml(animalId, saleValues(), config);
        const exporter = window.HerdHarborDocumentExport;
        if (!exporter?.loadFrame?.(preview, html)) preview.srcdoc = html;
      }, 60);
    };

    const bindCustomization = () => {
      configHost.querySelectorAll("input,select").forEach((control) => {
        control.addEventListener("change", (event) => {
          if (event.currentTarget?.name === "template") {
            config = customization.templateConfig(event.currentTarget.value);
            configHost.innerHTML = customization.printControlsHtml(config);
            bindCustomization();
          } else {
            config = customization.readPrintControls(configHost, config);
          }
          renderPreview();
        });
      });
    };

    bindCustomization();
    form.querySelectorAll('input[name],textarea[name]').forEach((control) => {
      control.addEventListener("input", renderPreview);
      control.addEventListener("change", renderPreview);
    });

    $("#cancel-print-pedigree").addEventListener("click", closeModal);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      config = customization.readPrintControls(configHost, config);
      printSalePedigree(animalId, saleValues(), config);
    });

    renderPreview();
  }

  function printSalePedigree(animalId, sale = {}, overrideConfig = null) {
    const context = pedigreeExportContext(animalId, overrideConfig);
    if (!context) return toast("The pedigree export tools did not finish loading.", "error");

    const printableHtml = buildPedigreePrintableHtml(animalId, sale, context.config);
    if (!printableHtml) return toast("The pedigree could not be prepared.", "error");

    const mobilePrint = isMobilePedigreePrintEnvironment();
    if (mobilePrint) {
      openMobilePrintPreview(printableHtml, context.subject.name);
    } else {
      const popup = window.open("", "_blank");
      if (!popup) {
        openMobilePrintPreview(printableHtml, context.subject.name);
      } else {
        popup.document.open();
        popup.document.write(printableHtml);
        popup.document.close();
        try {
          window.HerdHarborPedigreeGenetics?.enhanceDocument?.(popup.document, true, window);
        } catch {}
        closeModal();
        setTimeout(() => popup.focus(), 150);
      }
    }

    recordActivity(`Opened a printable pedigree for ${context.subject.name}.`, "pedigree");
    saveState();
  }

  function openMobilePrintPreview(printableHtml, animalName) {
    openModal(`${animalName} pedigree`, `
      <div class="pedigree-warning">Your pedigree is ready below. Tap Print / Save PDF to open your phone's print options.</div>
      <iframe id="pedigree-print-preview" title="Printable pedigree for ${esc(animalName)}" style="width:100%;height:58dvh;margin-top:12px;border:1px solid var(--border);border-radius:10px;background:#fff"></iframe>
      <div class="modal-actions">
        <button type="button" class="button button-ghost" id="close-mobile-print">Close</button>
        <button type="button" class="button button-primary" id="run-mobile-print">Print / Save PDF</button>
      </div>`, "Mobile print preview");
    $(".modal").classList.add("modal-wide");
    const frame = $("#pedigree-print-preview");
    const exporter = window.HerdHarborDocumentExport;
    if (!exporter?.loadFrame?.(frame, printableHtml)) frame.srcdoc = printableHtml;
    $("#close-mobile-print").addEventListener("click", closeModal);
    $("#run-mobile-print").addEventListener("click", () => {
      const exporter = window.HerdHarborDocumentExport;
      if (exporter?.printFrame?.(frame)) return;
      const printWindow = frame.contentWindow;
      if (!printWindow) return toast("The print preview is still loading. Try again.", "error");
      printWindow.focus();
      printWindow.print();
    });
  }

  function birthCertificateHtml(animalId, options = {}) {
    const animal = state.animals.find((item) => item.id === animalId);
    if (!animal) return "";
    const birthCertificate = window.HerdHarborBirthCertificate;
    const exporter = window.HerdHarborDocumentExport;
    const documents = window.HerdHarborPedigreeDocuments;
    if (!birthCertificate?.buildCertificateHtml || !exporter?.buildDocumentHtml) return "";

    const sire = state.animals.find((item) => item.id === animal.sireId) || null;
    const dam = state.animals.find((item) => item.id === animal.damId) || null;
    const latestWeight = (state.health || [])
      .filter((record) => record.animalId === animal.id && String(record.weight || "").trim())
      .sort((left, right) => {
        const leftKey = String(left.date || left.createdAt || "");
        const rightKey = String(right.date || right.createdAt || "");
        return rightKey.localeCompare(leftKey);
      })[0] || null;
    const certificateAnimal = latestWeight
      ? {
          ...animal,
          currentWeight: latestWeight.weight,
          currentWeightUnit: latestWeight.weightUnit || "lb",
          currentWeightOunces: latestWeight.weightOunces || ""
        }
      : animal;
    const documentContext = documents?.resolveDocumentContext?.(
      state.settings?.pedigreeDocuments,
      "birthCertificate",
      state.profile || {},
      {}
    ) || { branding: null };

    return birthCertificate.buildCertificateHtml({
      animal: certificateAnimal,
      sire,
      dam,
      branding: documentContext.branding || null,
      options,
      exporter,
      formatDate,
      generatedLabel: `Generated ${new Date().toLocaleDateString()}`
    });
  }

  function openDocumentBatchPreview(html, title = "Litter documents") {
    openModal(title, `
      <div class="pedigree-warning">These documents were generated from the current canonical animal records. Use Print / Save PDF to save the complete batch.</div>
      <iframe id="hh-document-batch-preview" title="${esc(title)}" style="width:100%;height:64dvh;margin-top:12px;border:1px solid var(--border);border-radius:10px;background:#fff"></iframe>
      <div class="modal-actions">
        <button type="button" class="button button-ghost" id="close-document-batch">Close</button>
        <button type="button" class="button button-primary" id="print-document-batch">Print / Save PDF</button>
      </div>
    `, "Litter document batch");
    $(".modal")?.classList.add("modal-wide");
    const frame = $("#hh-document-batch-preview");
    const exporter = window.HerdHarborDocumentExport;
    if (!exporter?.loadFrame?.(frame, html)) frame.srcdoc = html;
    $("#close-document-batch")?.addEventListener("click", closeModal);
    $("#print-document-batch")?.addEventListener("click", () => {
      if (!exporter?.printFrame?.(frame)) toast("The document batch is still loading. Try again.", "error");
    });
  }

  function openAnimalDocumentBatch(animalIds = [], documentType = "pedigree") {
    const ids = [...new Set((Array.isArray(animalIds) ? animalIds : []).map(String).filter(Boolean))]
      .filter((id) => state.animals.some((animal) => animal.id === id));
    if (!ids.length) {
      toast("Select at least one offspring first.", "error");
      return false;
    }

    const exporter = window.HerdHarborDocumentExport;
    if (!exporter?.buildBatchHtml) {
      toast("Batch document tools did not finish loading.", "error");
      return false;
    }

    let documents = [];
    let label = "";
    if (documentType === "pedigree") {
      label = "Pedigrees";
      documents = ids
        .map((animalId) => buildPedigreePrintableHtml(animalId, { sellerName: state.profile?.ownerName || "" }))
        .filter(Boolean);
    } else if (documentType === "birthCertificate") {
      label = "Birth Certificates";
      const birthCertificate = window.HerdHarborBirthCertificate;
      if (!birthCertificate?.normalizeOptions) {
        toast("Birth certificate tools did not finish loading.", "error");
        return false;
      }
      const options = birthCertificate.normalizeOptions({});
      documents = ids.map((animalId) => birthCertificateHtml(animalId, options)).filter(Boolean);
    } else {
      toast("That document type is not available for litter generation.", "error");
      return false;
    }

    if (!documents.length) {
      toast("No documents could be generated for the selected offspring.", "error");
      return false;
    }

    const title = `${label} · ${documents.length} offspring`;
    const html = exporter.buildBatchHtml(documents, { title });
    if (!html) {
      toast("The document batch could not be prepared.", "error");
      return false;
    }

    const popup = isMobilePedigreePrintEnvironment() ? null : exporter.openPrintWindow?.(html);
    if (!popup) openDocumentBatchPreview(html, title);

    recordActivity(`Generated ${documents.length} litter ${documentType === "pedigree" ? "pedigree" : "birth certificate"} document${documents.length === 1 ? "" : "s"}.`, "document");
    saveState();
    return true;
  }

  function openBirthCertificateForm(animalId) {
    const animal = state.animals.find((item) => item.id === animalId);
    const birthCertificate = window.HerdHarborBirthCertificate;
    const exporter = window.HerdHarborDocumentExport;
    if (!animal) return toast("The animal record could not be found.", "error");
    if (!birthCertificate?.controlsHtml || !exporter?.loadFrame || !exporter?.printFrame) {
      return toast("The birth certificate tools did not finish loading.", "error");
    }

    let options = birthCertificate.normalizeOptions({});
    openModal("Birth Certificate", `
      <form id="birth-certificate-form">
        <div class="pedigree-warning">Preview shows exactly what will print. Email, phone, and exact address are excluded unless you explicitly enabled document branding contact in Settings.</div>
        <div id="birth-certificate-controls" style="margin-top:14px">${birthCertificate.controlsHtml(options)}</div>
        <div class="hh-birth-preview-wrap">
          <h3>Preview</h3>
          <iframe id="birth-certificate-preview" title="Birth Certificate preview for ${esc(animal.name)}"></iframe>
        </div>
        <div class="modal-actions">
          <button type="button" class="button button-ghost" id="close-birth-certificate">Close</button>
          <button type="submit" class="button button-primary">Print / Save PDF</button>
        </div>
      </form>
    `, `${animal.name} · Birth Certificate`);
    $(".modal")?.classList.add("modal-wide");

    const form = $("#birth-certificate-form");
    const controls = $("#birth-certificate-controls");
    const frame = $("#birth-certificate-preview");

    const updatePreview = () => {
      options = birthCertificate.readControls(controls, options);
      const html = birthCertificateHtml(animalId, options);
      if (!html) return;
      exporter.loadFrame(frame, html);
    };

    controls?.querySelectorAll("input,textarea,select").forEach((control) => {
      control.addEventListener("input", updatePreview);
      control.addEventListener("change", updatePreview);
    });
    $("#close-birth-certificate")?.addEventListener("click", closeModal);
    form?.addEventListener("submit", (event) => {
      event.preventDefault();
      updatePreview();
      if (!exporter.printFrame(frame)) {
        toast("The certificate preview is still loading. Try again.", "error");
        return;
      }
      recordActivity(`Opened a Birth Certificate for ${animal.name}.`, "document");
    });
    updatePreview();
  }

  function newOwnerPackageHtml(animalId, options = {}) {
    const animal = state.animals.find((item) => item.id === animalId);
    const packageBuilder = window.HerdHarborNewOwnerPackage;
    const documents = window.HerdHarborPedigreeDocuments;
    if (!animal || !packageBuilder?.buildPackageHtml) return "";

    const sire = state.animals.find((item) => item.id === animal.sireId) || null;
    const dam = state.animals.find((item) => item.id === animal.damId) || null;
    const savedPedigree = (state.pedigrees || [])
      .filter((record) => record.subjectAnimalId === animalId)
      .sort((left, right) => String(right.importedAt || "").localeCompare(String(left.importedAt || "")))[0] || null;
    const branding = documents?.resolveBranding?.(
      state.settings?.pedigreeDocuments,
      state.profile || {}
    ) || null;

    return packageBuilder.buildPackageHtml({
      animal,
      animals: state.animals || [],
      sire,
      dam,
      ancestorIds: savedPedigree?.ancestorIds || {},
      branding,
      generations: options.generations || 4,
      sections: options.sections || {},
      transfer: {
        buyerName: options.buyerName || "",
        sellerName: state.profile?.operationName || state.profile?.ownerName || "Seller",
        transferNumber: options.transferNumber || "",
        transferDate: options.transferDate || ""
      },
      birthOptions: {
        fields: {
          photo: true, dob: true, sex: true, breed: true, color: true, identity: true,
          birthWeight: true, currentWeight: true, sire: true, dam: true, breeder: true,
          newOwner: true, goHomeDate: true, breederNote: false, signature: true
        }
      },
      publicReference: { enabled: false },
      formatDate,
      generatedLabel: `Generated ${new Date().toLocaleDateString()}`
    });
  }

  function openNewOwnerPackageForm(animalId) {
    const animal = state.animals.find((item) => item.id === animalId);
    const packageBuilder = window.HerdHarborNewOwnerPackage;
    const exporter = window.HerdHarborDocumentExport;
    if (!animal) return toast("The animal record could not be found.", "error");
    if (!packageBuilder?.buildPackageHtml || !exporter?.loadFrame || !exporter?.printFrame) {
      return toast("The New Owner Package tools did not finish loading.", "error");
    }

    openModal("New Owner Package", `
      <form id="new-owner-package-form">
        <div class="pedigree-warning">This package uses the existing HerdHarbor document engines. Private notes, health notes, customer records, billing data, and Marketplace messages are excluded.</div>
        <div class="form-grid two" style="margin-top:14px">
          ${field("Buyer name", "buyerName", "")}
          ${field("Transfer number", "transferNumber", "")}
          ${field("Transfer / go-home date", "transferDate", todayISO(), false, "date")}
          <label>Pedigree generations
            <select name="generations">
              <option value="3">3 generations</option>
              <option value="4" selected>4 generations</option>
              <option value="5">5 generations</option>
            </select>
          </label>
        </div>
        <fieldset style="margin-top:14px">
          <legend>Package sections</legend>
          <div class="form-grid two">
            <label><input type="checkbox" name="summary" checked> Animal information summary</label>
            <label><input type="checkbox" name="transferReceipt" checked> Transfer handoff summary</label>
            <label><input type="checkbox" name="birthCertificate" checked> Birth Certificate</label>
            <label><input type="checkbox" name="pedigree" checked> Buyer-safe Pedigree</label>
          </div>
        </fieldset>
        <h3 style="margin-top:18px">Preview</h3>
        <iframe id="new-owner-package-preview" title="New Owner Package preview for ${esc(animal.name)}" style="width:100%;height:58dvh;border:1px solid var(--border);border-radius:10px;background:#fff"></iframe>
        <div class="modal-actions">
          <button type="button" class="button button-ghost" id="close-new-owner-package">Close</button>
          <button type="submit" class="button button-primary">Print / Save PDF</button>
        </div>
      </form>
    `, `${animal.name} · New Owner Package`);
    $(".modal")?.classList.add("modal-wide");

    const form = $("#new-owner-package-form");
    const frame = $("#new-owner-package-preview");
    const values = () => {
      const data = Object.fromEntries(new FormData(form));
      return {
        buyerName: data.buyerName || "",
        transferNumber: data.transferNumber || "",
        transferDate: data.transferDate || "",
        generations: Number(data.generations || 4),
        sections: {
          summary: form.elements.summary?.checked === true,
          transferReceipt: form.elements.transferReceipt?.checked === true,
          birthCertificate: form.elements.birthCertificate?.checked === true,
          pedigree: form.elements.pedigree?.checked === true
        }
      };
    };
    const updatePreview = () => {
      const html = newOwnerPackageHtml(animalId, values());
      if (html) exporter.loadFrame(frame, html);
    };

    form?.querySelectorAll("input,select").forEach((control) => {
      control.addEventListener("input", updatePreview);
      control.addEventListener("change", updatePreview);
    });
    $("#close-new-owner-package")?.addEventListener("click", closeModal);
    form?.addEventListener("submit", (event) => {
      event.preventDefault();
      updatePreview();
      if (!exporter.printFrame(frame)) {
        toast("The package preview is still loading. Try again.", "error");
        return;
      }
      recordActivity(`Opened a New Owner Package for ${animal.name}.`, "document");
    });
    updatePreview();
  }

  let healthRuntimeInstance = null;

  function healthRuntime() {
    if (healthRuntimeInstance) return healthRuntimeInstance;
    const create = window.HerdHarborHealthRuntime?.create;
    if (typeof create !== "function") {
      throw new Error("The Health runtime module did not load.");
    }
    healthRuntimeInstance = create({
      getState: () => state,
      openAnimalDetail,
      $,
      $$,
      esc,
      headerHtml,
      emptyState,
      formatDate,
      animalName,
      openModal,
      closeModal,
      selectAnimalField,
      field,
      selectField,
      textareaField,
      todayISO,
      toast,
      navigate,
      uid,
      recordActivity,
      saveState,
      renderCurrentView,
      setSymptomSearch: (value) => { symptomView.search = String(value || ""); }
    });
    return healthRuntimeInstance;
  }

  function renderHealth() {
    return healthRuntime().renderHealth();
  }

  function symptomUrgencyClass(urgency = "") {
    if (urgency === "Emergency now") return "emergency";
    if (urgency === "Contact a vet soon") return "soon";
    return "monitor";
  }

  function symptomEntryMatches(entry, species, search, urgency) {
    const speciesMatch = !species || entry.species.includes("All") || entry.species.includes(species);
    const urgencyMatch = urgency === "All" || entry.urgency === urgency;
    const tokens = String(search || "").toLowerCase().split(/\s+/).filter(Boolean);
    if (!speciesMatch || !urgencyMatch) return false;
    if (!tokens.length) return true;
    const searchable = [
      entry.title,
      entry.urgency,
      ...(entry.species || []),
      ...(entry.signs || []),
      ...(entry.concerns || []),
      ...(entry.keywords || [])
    ].join(" ").toLowerCase();
    return tokens.every((token) => searchable.includes(token));
  }

  function renderSymptoms() {
    const guide = window.HERDHARBOR_SYMPTOM_GUIDE;
    if (!guide?.entries?.length) {
      $("#view-symptoms").innerHTML = `${headerHtml("Symptom guide", "Educational animal-health lookup.")}${emptyState("The symptom guide could not load.", "Refresh the app. If the problem continues, contact support and use a veterinarian for health guidance.")}`;
      return;
    }

    const animals = state.animals.slice().sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
    const selectedAnimal = animals.find((animal) => animal.id === symptomView.animalId);
    if (selectedAnimal?.species && symptomView.species !== selectedAnimal.species) symptomView.species = selectedAnimal.species;
    const speciesOptions = [...new Set([
      ...(state.settings.species || []),
      ...animals.map((animal) => animal.species).filter(Boolean)
    ])].sort((a, b) => String(a).localeCompare(String(b)));
    const urgencyOrder = { "Emergency now": 0, "Contact a vet soon": 1, "Monitor and call": 2 };
    const matches = guide.entries
      .filter((entry) => symptomEntryMatches(entry, symptomView.species, symptomView.search, symptomView.urgency))
      .slice()
      .sort((a, b) => (urgencyOrder[a.urgency] ?? 9) - (urgencyOrder[b.urgency] ?? 9) || a.title.localeCompare(b.title));
    const hasSpeciesSpecificGuidance = !symptomView.species || guide.entries.some((entry) => entry.species.includes(symptomView.species));
    const selectedAnimalLabel = selectedAnimal ? `${selectedAnimal.name || "Unnamed animal"} · ${selectedAnimal.species || "Species not recorded"}` : "Choose an animal (optional)";

    $("#view-symptoms").innerHTML = `
      ${headerHtml(
        "Symptom guide",
        "Search common signs, see possible concerns, and decide how quickly to call a veterinarian.",
        `<button class="button button-ghost" type="button" id="symptom-back-health">Back to health records</button>`
      )}
      <section class="symptom-safety-banner" role="alert" aria-labelledby="symptom-safety-title">
        <span class="symptom-safety-icon" aria-hidden="true">!</span>
        <div>
          <strong id="symptom-safety-title">This is not veterinary advice or a diagnosis.</strong>
          <p>${esc(guide.disclaimer)} Contact a licensed veterinarian for every health concern. If an animal has trouble breathing, collapses, has a seizure, is bleeding heavily, may be poisoned, has severe bloat/colic, cannot stand, or is rapidly getting worse, seek emergency veterinary help now.</p>
        </div>
      </section>
      <section class="panel symptom-guide-filters" aria-label="Symptom guide filters">
        <label>
          <span>Animal</span>
          <select id="symptom-animal">
            <option value="">${esc(selectedAnimalLabel)}</option>
            ${animals.map((animal) => `<option value="${esc(animal.id)}" ${animal.id === symptomView.animalId ? "selected" : ""}>${esc(animal.name || "Unnamed animal")} · ${esc(animal.species || "No species")}</option>`).join("")}
          </select>
        </label>
        <label>
          <span>Species</span>
          <select id="symptom-species">
            <option value="">All species</option>
            ${speciesOptions.map((species) => `<option value="${esc(species)}" ${species === symptomView.species ? "selected" : ""}>${esc(species)}</option>`).join("")}
          </select>
        </label>
        <label class="symptom-search-field">
          <span>Symptom or sign</span>
          <input id="symptom-search" type="search" autocomplete="off" value="${esc(symptomView.search)}" placeholder="Search not eating, coughing, diarrhea, bloat, limping…">
        </label>
        <label>
          <span>Urgency</span>
          <select id="symptom-urgency">
            ${["All", "Emergency now", "Contact a vet soon", "Monitor and call"].map((urgency) => `<option ${urgency === symptomView.urgency ? "selected" : ""}>${esc(urgency)}</option>`).join("")}
          </select>
        </label>
        <div style="display:flex;align-items:end">
          <button class="button button-ghost" type="button" id="clear-symptom-filters">Clear filters</button>
        </div>
      </section>
      <details class="panel symptom-red-flags" open>
        <summary>Emergency warning signs — contact a veterinarian now</summary>
        <ul>${guide.emergencyRedFlags.map((item) => `<li>${esc(item)}</li>`).join("")}</ul>
      </details>
      ${!hasSpeciesSpecificGuidance ? `<aside class="panel symptom-custom-note"><strong>${esc(symptomView.species)} does not have a species-specific guide yet.</strong><p class="muted">General emergency and observation guidance is shown below. Contact a veterinarian experienced with this species; do not rely on another species' guidance.</p></aside>` : ""}
      <div class="symptom-results-heading">
        <h3>Possible concerns — not a diagnosis</h3>
        <span class="muted">${matches.length} ${matches.length === 1 ? "result" : "results"}</span>
      </div>
      <section class="symptom-results" aria-live="polite">
        ${matches.length ? matches.map((entry) => `
          <article class="symptom-card">
            <div class="symptom-card-header">
              <div>
                <span class="symptom-species">${esc(entry.species.includes("All") ? "All species" : entry.species.join(" · "))}</span>
                <h3>${esc(entry.title)}</h3>
              </div>
              <span class="symptom-urgency ${symptomUrgencyClass(entry.urgency)}">${esc(entry.urgency)}</span>
            </div>
            <h4>Signs people may notice</h4>
            <ul>${entry.signs.map((sign) => `<li>${esc(sign)}</li>`).join("")}</ul>
            <h4>Possible concerns — not a diagnosis</h4>
            <ul>${entry.concerns.map((concern) => `<li>${esc(concern)}</li>`).join("")}</ul>
            <h4>What to do</h4>
            <p class="symptom-action">${esc(entry.action)}</p>
            <div class="symptom-card-footer">
              <a href="${esc(entry.source.url)}" target="_blank" rel="noopener noreferrer">${esc(entry.source.label)} ↗</a>
              ${animals.length ? `<button class="button button-ghost button-small" type="button" data-log-symptom="${esc(entry.id)}">Log observation</button>` : ""}
            </div>
          </article>`).join("") : emptyState("No guide entries match those filters.", "Try fewer search words, clear the urgency filter, or contact a veterinarian directly.")}
      </section>
      <p class="symptom-reference-note">HerdHarbor's guide is a static educational reference based on linked veterinary and animal-health sources. It does not use artificial intelligence to diagnose an animal, does not prescribe medication, and does not send symptom searches to HerdHarbor.</p>`;

    $("#symptom-back-health").addEventListener("click", () => navigate("health"));
    $("#symptom-animal").addEventListener("change", (event) => {
      symptomView.animalId = event.target.value;
      const animal = state.animals.find((item) => item.id === symptomView.animalId);
      symptomView.species = animal?.species || symptomView.species;
      renderSymptoms();
    });
    $("#symptom-species").addEventListener("change", (event) => {
      symptomView.species = event.target.value;
      if (selectedAnimal && symptomView.species !== selectedAnimal.species) symptomView.animalId = "";
      renderSymptoms();
    });
    $("#symptom-search").addEventListener("input", (event) => {
      symptomView.search = event.currentTarget.value;
      scheduleUiWork("symptom-search", () => {
        if (currentRoute !== "symptoms") return;
        renderSymptoms();
        $("#symptom-search")?.focus();
        $("#symptom-search")?.setSelectionRange(symptomView.search.length, symptomView.search.length);
      });
    });
    $("#symptom-urgency").addEventListener("change", (event) => {
      symptomView.urgency = event.target.value;
      renderSymptoms();
    });
    $("#clear-symptom-filters").addEventListener("click", () => {
      symptomView = { animalId: "", species: "", search: "", urgency: "All" };
      renderSymptoms();
    });
    $$("[data-log-symptom]", $("#view-symptoms")).forEach((button) => {
      button.addEventListener("click", () => {
        const entry = guide.entries.find((item) => item.id === button.dataset.logSymptom);
        if (!entry) return;
        openHealthForm("", {
          animalId: symptomView.animalId,
          type: "Observation",
          details: `Observed sign to discuss with a veterinarian: ${entry.title}. This note is not a diagnosis.`
        });
      });
    });
  }

  function openHealthForm(id = "", defaults = {}) {
    return healthRuntime().openHealthForm(id, defaults);
  }

  let taskRuntimeInstance = null;

  function taskRuntime() {
    if (taskRuntimeInstance) return taskRuntimeInstance;
    const create = window.HerdHarborTaskRuntime?.create;
    if (typeof create !== "function") {
      throw new Error("The Task runtime module did not load.");
    }
    taskRuntimeInstance = create({
      getState: () => state,
      openAnimalDetail,
      getCurrentRoute: () => currentRoute,
      $,
      $$,
      esc,
      headerHtml,
      statCard,
      emptyState,
      animalName,
      formatDate,
      daysFromNow,
      scheduleUiWork,
      openModal,
      closeModal,
      field,
      selectField,
      selectAnimalField,
      textareaField,
      todayISO,
      addDays,
      uid,
      recordActivity,
      saveState,
      renderCurrentView
    });
    return taskRuntimeInstance;
  }

  function normalizeTaskRecurrence(task = {}) {
    return taskRuntime().normalizeTaskRecurrence(task);
  }

  function taskRecurrenceDays(task = {}) {
    return taskRuntime().taskRecurrenceDays(task);
  }

  function taskNextDueDate(task = {}) {
    return taskRuntime().taskNextDueDate(task);
  }

  function taskRecurrenceLabel(task = {}) {
    return taskRuntime().taskRecurrenceLabel(task);
  }

  function recurringTaskId(seriesId, dueDate) {
    return taskRuntime().recurringTaskId(seriesId, dueDate);
  }

  function ensureNextRecurringTask(task, now = new Date().toISOString()) {
    return taskRuntime().ensureNextRecurringTask(task, now);
  }

  function setTaskCompleted(task, completed, now = new Date().toISOString()) {
    return taskRuntime().setTaskCompleted(task, completed, now);
  }

  function taskSort(left, right) {
    return taskRuntime().taskSort(left, right);
  }

  function filterTasks(tasks = state.tasks, filters = null) {
    return taskRuntime().filterTasks(tasks, filters || taskRuntime().getFilterState());
  }

  function taskStatusMeta(task) {
    return taskRuntime().taskStatusMeta(task);
  }

  function syncDerivedTaskAutomation(now = new Date().toISOString()) {
    return taskRuntime().syncDerivedAutomation(now);
  }

  function renderTasks() {
    return taskRuntime().renderTasks();
  }

  function renderTaskResults() {
    return taskRuntime().renderTaskResults();
  }

  function openTaskForm(id = "") {
    return taskRuntime().openTaskForm(id);
  }

  let productionReportingRuntimeInstance = null;

  function productionReportingRuntime() {
    if (productionReportingRuntimeInstance) return productionReportingRuntimeInstance;
    const create = window.HerdHarborProductionReportingRuntime?.create;
    if (typeof create !== "function") {
      throw new Error("The Production/Reporting runtime module did not load.");
    }
    productionReportingRuntimeInstance = create({
      getState: () => state,
      replaceState: (nextState) => { state = nextState; },
      $,
      $$,
      esc,
      headerHtml,
      statCard,
      emptyState,
      field,
      textareaField,
      selectField,
      formatDate,
      formatMoney,
      toast,
      currentMonthKey,
      budgetPeriodLabel,
      budgetSummary,
      activeAnimals,
      effectiveHeadCount,
      monthLabel,
      monthTransactions,
      operatingExpenseTransactions,
      transactionSpecies,
      transactionScopeLabel,
      animalName,
      todayISO,
      uid,
      recordActivity,
      saveState,
      openModal,
      closeModal,
      renderCurrentView,
      ensureSpreadsheetToolsReady,
      openPaymentForm
    });
    return productionReportingRuntimeInstance;
  }

  function renderBudget() {
    if (typeof window.HerdHarborProfitabilityAnalytics?.operationSummary === "function") {
      return productionReportingRuntime().renderBudget();
    }
    renderLazyRoute(
      "budget",
      "Budget and cost per head",
      ensureProfitabilityAnalyticsLoaded,
      () => productionReportingRuntime().renderBudget()
    );
  }

  function openProductionForm(id = "", options = {}) {
    return productionReportingRuntime().openProductionForm(id, options);
  }

  function openTransactionForm(id = "", defaultType = "Expense") {
    return productionReportingRuntime().openTransactionForm(id, defaultType);
  }

  function syncProductionIncome(record) {
    return productionReportingRuntime().syncProductionIncome(record);
  }

  let salesCustomerRuntimeInstance = null;

  function salesCustomerRuntime() {
    if (salesCustomerRuntimeInstance) return salesCustomerRuntimeInstance;
    const create = window.HerdHarborSalesCustomerRuntime?.create;
    if (typeof create !== "function") throw new Error("The Sales/Customer runtime module did not load.");
    salesCustomerRuntimeInstance = create({
      getState: () => state,
      replaceState: (nextState) => { state = nextState; },
      getCurrentRoute: () => currentRoute,
      getAppVersion: () => APP_VERSION,
      $,
      $$,
      esc,
      formatMoney,
      toast,
      headerHtml,
      statCard,
      emptyState,
      field,
      textareaField,
      selectField,
      detailField,
      formatDate,
      todayISO,
      uid,
      recordActivity,
      saveState,
      scheduleUiWork,
      openModal,
      closeModal,
      navigate,
      allowsAnimalTransition,
      rememberBreed
    });
    return salesCustomerRuntimeInstance;
  }

  function customerName(customerId) { return salesCustomerRuntime().customerName(customerId); }
  function saleItems(sale) { return salesCustomerRuntime().saleItems(sale); }
  function saleAnimals(sale) { return salesCustomerRuntime().saleAnimals(sale); }
  function saleSubtotal(sale) { return salesCustomerRuntime().saleSubtotal(sale); }
  function saleTotal(sale) { return salesCustomerRuntime().saleTotal(sale); }
  function salePayments(saleId) { return salesCustomerRuntime().salePayments(saleId); }
  function salePaid(saleId) { return salesCustomerRuntime().salePaid(saleId); }
  function saleBalance(sale) { return salesCustomerRuntime().saleBalance(sale); }
  function saleNumberForId(id, date = todayISO()) { return salesCustomerRuntime().saleNumberForId(id, date); }
  function saleAnimalLabel(sale) { return salesCustomerRuntime().saleAnimalLabel(sale); }
  function syncSalePaymentIncome(payment) { return salesCustomerRuntime().syncSalePaymentIncome(payment); }
  function applySaleAnimalStatuses(sale, previousSale = null) { return salesCustomerRuntime().applySaleAnimalStatuses(sale, previousSale); }
  function renderSales() { return salesCustomerRuntime().renderSales(); }
  function openCustomerForm(id = "") { return salesCustomerRuntime().openCustomerForm(id); }
  function openSaleForm(id = "") { return salesCustomerRuntime().openSaleForm(id); }
  function openSaleDetail(saleId) { return salesCustomerRuntime().openSaleDetail(saleId); }
  function openPaymentForm(saleId, paymentId = "") { return salesCustomerRuntime().openPaymentForm(saleId, paymentId); }
  function deleteSaleRecord(saleId) { return salesCustomerRuntime().deleteSaleRecord(saleId); }
  function printSaleDocument(saleId, documentType) { return salesCustomerRuntime().printSaleDocument(saleId, documentType); }
  function transferableAnimal(animal) { return salesCustomerRuntime().transferableAnimal(animal); }
  function transferRecordKey(value) { return salesCustomerRuntime().transferRecordKey(value); }
  function transferAnimalsForSale(sale) { return salesCustomerRuntime().transferAnimalsForSale(sale); }
  function exportAnimalTransfer(saleId) { return salesCustomerRuntime().exportAnimalTransfer(saleId); }
  function transferMatch(animal) { return salesCustomerRuntime().transferMatch(animal); }
  function handleTransferImport(event) { return salesCustomerRuntime().handleTransferImport(event); }

  let settingsRuntimeInstance = null;

  function settingsRuntime() {
    if (settingsRuntimeInstance) return settingsRuntimeInstance;
    const create = window.HerdHarborSettingsRuntime?.create;
    if (typeof create !== "function") throw new Error("The Settings runtime module did not load.");
    settingsRuntimeInstance = create({
      getState: () => state,
      getDefaultSettings: () => defaultState.settings,
      getCurrentRoute: () => currentRoute,
      getAppVersion: () => APP_VERSION,
      $,
      $$,
      esc,
      headerHtml,
      detailField,
      activeAnimals,
      currentSyncDetails,
      formatSyncTimestamp,
      refreshSyncStatus,
      openModal,
      closeModal,
      field,
      selectField,
      textareaField,
      toast,
      applyTheme,
      saveState,
      showApp,
      prepareProfileImage,
      recordActivity,
      loadDemoData,
      exportData,
      importData,
      handleSpreadsheetImport,
      clearData,
      ensureSpreadsheetToolsReady,
      navigate,
      refreshDeviceStorageSummary
    });
    return settingsRuntimeInstance;
  }

  function renderSettings() {
    if (typeof window.HerdHarborSettingsRuntime?.create === "function") {
      return settingsRuntime().renderSettings();
    }
    renderLazyRoute(
      "settings",
      "Settings",
      ensureSettingsRuntimeLoaded,
      () => settingsRuntime().renderSettings()
    );
  }

  function openFeedbackForm() {
    if (typeof window.HerdHarborSettingsRuntime?.create === "function") {
      return settingsRuntime().openFeedbackForm();
    }
    void ensureSettingsRuntimeLoaded()
      .then(() => settingsRuntime().openFeedbackForm())
      .catch((error) => {
        console.error("HerdHarbor could not load Settings for feedback:", error);
        toast("Feedback tools could not load. Check your connection and try again.", "error");
      });
  }

  let voiceAssistedEntryInstance = null;

  function voiceAssistedEntry() {
    if (voiceAssistedEntryInstance) return voiceAssistedEntryInstance;
    const create = window.HerdHarborVoiceAssistedEntry?.create;
    if (typeof create !== "function") throw new Error("The voice-assisted entry module did not load.");
    voiceAssistedEntryInstance = create({
      getState: () => state,
      openModal,
      closeModal,
      openHealthForm,
      openBreedingForm,
      todayISO,
      esc,
      toast
    });
    return voiceAssistedEntryInstance;
  }

  let photoAssistedEntryInstance = null;

  function photoAssistedEntry() {
    if (photoAssistedEntryInstance) return photoAssistedEntryInstance;
    const create = window.HerdHarborPhotoAssistedEntry?.create;
    if (typeof create !== "function") throw new Error("The photo-assisted entry module did not load.");
    photoAssistedEntryInstance = create({
      getState: () => state,
      openModal,
      closeModal,
      openAnimalForm,
      openHealthForm,
      esc,
      toast
    });
    return photoAssistedEntryInstance;
  }

  function openQuickAdd() {
    openModal("Quick add", `
      <div class="cards-grid" style="grid-template-columns:repeat(2,minmax(0,1fr))">
        ${quickCard("Animal", "Create a new animal profile.", "animal")}
        ${quickCard("Breeding", "Record a pairing and due dates.", "breeding")}
        ${quickCard("Birth / litter", "Record delivery, outcomes, weaning, and offspring.", "litter")}
        ${quickCard("Pedigree", "Use the guided builder, attach a source, or resume later.", "pedigree")}
        ${quickCard("Health", "Add a weight, treatment, or observation.", "health")}
        ${quickCard("Voice-assisted entry", "Speak or type a weight, medication, or breeding instruction for review.", "voice")}
        ${quickCard("Photo-assisted entry", "Create a reviewed draft from a registration, vet, weight, or medication image.", "photo")}
        ${quickCard("Task", "Create a chore or reminder.", "task")}
        ${quickCard("Customer", "Save a buyer and contact details.", "customer")}
        ${quickCard("Animal sale", "Reserve or sell animals and prepare documents.", "sale")}
        ${quickCard("Expense", "Record feed, veterinary, supplies, or another cost.", "expense")}
        ${quickCard("Income", "Record an animal sale or other farm income.", "income")}
      </div>`, "Create record");

    $$("[data-quick]").forEach((button) => button.addEventListener("click", () => {
      const type = button.dataset.quick;
      if (type === "animal") openAnimalForm();
      if (type === "breeding") openBreedingForm();
      if (type === "litter") openLitterForm();
      if (type === "pedigree") openPedigreeImport();
      if (type === "health") openHealthForm();
      if (type === "voice") voiceAssistedEntry().open();
      if (type === "photo") photoAssistedEntry().open();
      if (type === "task") openTaskForm();
      if (type === "customer") openCustomerForm();
      if (type === "sale") openSaleForm();
      if (type === "expense") openTransactionForm("", "Expense");
      if (type === "income") openTransactionForm("", "Income");
    }));
  }

  function quickCard(title, text, type) {
    return `<button class="animal-card" data-quick="${type}" style="text-align:left;border:1px solid var(--border)">
      <h3>${title}</h3><p class="muted">${text}</p>
    </button>`;
  }

  function openModal(title, content, kicker = "HerdHarbor") {
    $(".modal").classList.remove("modal-wide");
    $("#modal-title").textContent = title;
    $("#modal-kicker").textContent = kicker;
    $("#modal-content").innerHTML = content;
    $("#modal-backdrop").classList.remove("hidden");
    $("#modal-backdrop").setAttribute("aria-hidden", "false");
    document.body.classList.add("modal-open");
    $(".modal").scrollTop = 0;
    setTimeout(() => $("input, select, textarea", $("#modal-content"))?.focus(), 30);
  }

  function closeModal() {
    $(".modal").classList.remove("modal-wide");
    $("#modal-backdrop").classList.add("hidden");
    $("#modal-backdrop").setAttribute("aria-hidden", "true");
    document.body.classList.remove("modal-open");
    $("#modal-content").innerHTML = "";
    if (adoptSameTabCloudReplacement() && runtimeInitialized) renderCurrentView();
  }

  function field(label, name, value = "", required = false, type = "text") {
    const extra = type === "number" ? 'min="0" step="0.01"' : "";
    return `<label>${esc(label)}<input type="${type}" name="${name}" value="${esc(value ?? "")}" ${required ? "required" : ""} ${extra}></label>`;
  }

  function breedOptionsFor(species = "") {
    const catalog = String(species).trim().toLowerCase() === "dog"
      ? (window.HerdHarborCanineBreeds?.list?.() || []).map(row => row.name) : [];
    const common = [...(COMMON_BREEDS[species] || []), ...catalog];
    const remembered = Array.isArray(state.settings?.breedsBySpecies?.[species])
      ? state.settings.breedsBySpecies[species]
      : [];
    const existing = state.animals
      .filter((animal) => animal.species === species && animal.breed)
      .map((animal) => String(animal.breed).trim());
    return [...new Set([...common, ...remembered, ...existing].filter(Boolean))]
      .sort((a, b) => a.localeCompare(b));
  }

  function rememberBreed(species = "", breed = "") {
    species = String(species).trim();
    breed = String(breed).trim();
    if (!species || !breed) return;
    state.settings.breedsBySpecies = state.settings.breedsBySpecies && typeof state.settings.breedsBySpecies === "object"
      ? state.settings.breedsBySpecies
      : {};
    const remembered = Array.isArray(state.settings.breedsBySpecies[species])
      ? state.settings.breedsBySpecies[species]
      : [];
    if (!remembered.some((item) => item.toLowerCase() === breed.toLowerCase())) {
      state.settings.breedsBySpecies[species] = [...remembered, breed].sort((a, b) => a.localeCompare(b));
    }
  }

  function breedComboboxField(species = "", value = "") {
    return `<label>Breed
      <input type="text" name="breed" value="${esc(value ?? "")}" list="animal-breed-options" placeholder="Start typing a breed" autocomplete="off" aria-describedby="animal-breed-help">
      <datalist id="animal-breed-options">
        ${breedOptionsFor(species).map((breed) => `<option value="${esc(breed)}"></option>`).join("")}
      </datalist>
      <small id="animal-breed-help" class="muted">Choose a breed or type a new one. New breeds are remembered for this species.</small>
    </label>`;
  }

  function textareaField(label, name, value = "", required = false) {
    return `<label>${esc(label)}<textarea name="${name}" ${required ? "required" : ""}>${esc(value ?? "")}</textarea></label>`;
  }

  function selectField(label, name, options, selected = "", required = false) {
    return `<label>${esc(label)}<select name="${name}" ${required ? "required" : ""}>
      ${required ? "" : '<option value="">None / not set</option>'}
      ${options.map((option) => `<option value="${esc(option)}" ${option === selected ? "selected" : ""}>${esc(option)}</option>`).join("")}
    </select></label>`;
  }

  function selectAnimalField(label, name, selected = "", sex = "", required = false, preserveRecorded = false) {
    const animals = state.animals.filter((a) => !sex || a.sex === sex);
    const recorded = preserveRecorded && selected && !animals.some((a) => String(a.id) === String(selected));
    const recordedName = recorded ? state.animals.find((a) => String(a.id) === String(selected))?.name : "";
    return `<label>${esc(label)}<select name="${name}" ${required ? "required" : ""}>
      <option value="">${required ? "Choose an animal" : "None / not set"}</option>
      ${recorded ? `<option value="${esc(selected)}" selected>${esc(recordedName || selected)} · Existing parent (review)</option>` : ""}
      ${animals.map((a) => `<option value="${esc(a.id)}" ${String(a.id) === String(selected) ? "selected" : ""}>${esc(a.name)}${a.earTagNumber || a.tag ? ` · ${esc(a.earTagNumber || a.tag)}` : ""}</option>`).join("")}
    </select></label>`;
  }

  async function handleSpreadsheetImport(event) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    input.disabled = true;
    try {
      toast("Preparing Excel import…");
      const spreadsheet = await ensureSpreadsheetToolsReady({ importSupport: true });
      toast("Reading Excel workbook…");
      await spreadsheet.openImport({
        file,
        state,
        species: state.settings.species,
        openModal,
        closeModal,
        toast,
        commit: async (records, metadata) => {
          const previousState = structuredClone(state);
          const animalCount = records.animals.length;
          const breedingRecords = Array.isArray(records.breedings) ? records.breedings : [];
          const birthRecords = Array.isArray(records.litters) ? records.litters : [];
          const breedingCount = breedingRecords.length;
          const birthCount = birthRecords.length;
          const customerRecords = Array.isArray(records.customers) ? records.customers : [];
          const saleRecords = Array.isArray(records.sales) ? records.sales : [];
          const paymentRecords = Array.isArray(records.payments) ? records.payments : [];
          const customerCount = customerRecords.length;
          const saleCount = saleRecords.length;
          const paymentCount = paymentRecords.length;
          const transactionCount = records.transactions.length;
          const productionCount = records.productionRecords.length;
          const annualPlanCount = records.annualBudgetPlans.length;
          const healthCount = records.health.length;
          const total = animalCount + breedingCount + birthCount + customerCount + saleCount + paymentCount + transactionCount + productionCount + annualPlanCount + healthCount;

          const byBirth = new Map();
          for (const animal of records.animals) if (animal.sourceBirthId) {
            if (!byBirth.has(animal.sourceBirthId)) byBirth.set(animal.sourceBirthId, []);
            byBirth.get(animal.sourceBirthId).push(animal.id);
          }
          const candidateHerd = {...state, breedings:[...state.breedings,...breedingRecords],
            litters:[...state.litters,...birthRecords].map(l=>byBirth.has(l.id) ?
              {...l, offspringIds:[...new Set([...(l.offspringIds||[]),...byBirth.get(l.id)])]} : l)};
          if (!allowsAnimalTransition(state.animals, [...state.animals, ...records.animals], candidateHerd)) {
            throw new Error("The spreadsheet would exceed the current membership limit of 5 active animals. No spreadsheet records were imported.");
          }
          state.animals.push(...records.animals);
          state.breedings.push(...breedingRecords);
          state.litters.push(...birthRecords);
          state.customers.push(...customerRecords);
          state.sales.push(...saleRecords);
          saleRecords.forEach((sale) => applySaleAnimalStatuses(sale));
          state.payments.push(...paymentRecords);
          paymentRecords.forEach((payment) => syncSalePaymentIncome(payment));
          records.animals.forEach((animal) => {
            if (!animal.sourceBirthId) return;
            const birth = state.litters.find((record) => record.id === animal.sourceBirthId);
            if (!birth) return;
            birth.offspringIds = [...new Set([...(Array.isArray(birth.offspringIds) ? birth.offspringIds : []), animal.id])];
          });
          state.transactions.push(...records.transactions);
          state.productionRecords.push(...records.productionRecords);
          records.productionRecords.forEach((record) => syncProductionIncome(record));
          state.annualBudgetPlans.push(...records.annualBudgetPlans);
          state.health.push(...records.health);
          const importTime = new Date().toISOString();
          breedingRecords.forEach((record) => syncBreedingReminders(record, { now: importTime }));
          birthRecords.forEach((record) => {
            if (record.breedingId) {
              const breeding = state.breedings.find((item) => item.id === record.breedingId);
              if (breeding) {
                breeding.status = "Delivered";
                breeding.litterId = record.id;
                breeding.updatedAt = importTime;
                syncBreedingReminders(breeding, { now: importTime });
              }
            }
            syncBirthReminder(record, { now: importTime });
          });
          records.animals.forEach((animal) => rememberBreed(animal.species, animal.breed));
          recordActivity(
            `Imported ${total} spreadsheet record${total === 1 ? "" : "s"} from ${metadata.fileName}: ` +
            `${animalCount} animal${animalCount === 1 ? "" : "s"}, ` +
            `${breedingCount} breeding${breedingCount === 1 ? "" : "s"}, ` +
            `${birthCount} birth record${birthCount === 1 ? "" : "s"}, ` +
            `${customerCount} customer${customerCount === 1 ? "" : "s"}, ` +
            `${saleCount} sale${saleCount === 1 ? "" : "s"}, ` +
            `${paymentCount} payment${paymentCount === 1 ? "" : "s"}, ` +
            `${transactionCount} transaction${transactionCount === 1 ? "" : "s"}, ` +
            `${productionCount} production record${productionCount === 1 ? "" : "s"}, ` +
            `${annualPlanCount} annual budget plan${annualPlanCount === 1 ? "" : "s"}, and ` +
            `${healthCount} medical record${healthCount === 1 ? "" : "s"}.`,
            "import"
          );

          if (!saveState()) {
            state = previousState;
            throw new Error("The import was rolled back because this device could not safely save every record.");
          }

          closeModal();
          showApp();
          const skipped = Number(metadata.duplicateCount || 0) + Number(metadata.errorCount || 0);
          toast(
            `${total} spreadsheet record${total === 1 ? "" : "s"} imported` +
            `${skipped ? `; ${skipped} duplicate or invalid row${skipped === 1 ? "" : "s"} skipped` : ""}.`,
            "success"
          );
        }
      });
    } catch (error) {
      toast(error.message || "The Excel workbook could not be imported.", "error");
    } finally {
      input.value = "";
      input.disabled = false;
    }
  }

  function loadDemoData() {
    if (!confirm("Add sample rabbits, breeding records, health records, and tasks?")) return;
    const buckId = uid("animal");
    const doeId = uid("animal");
    const doe2Id = uid("animal");
    const now = new Date().toISOString();

    const demoAnimals = [
      { id: buckId, name: "Harbor's Atlas", tag: "HH-B01", species: "Rabbit", breed: "Holland Lop", sex: "Male", dob: addDays(todayISO(), -420), color: "Broken black", location: "Barn A · Cage 1", status: "Active", sireId: "", damId: "", notes: "Demo breeding buck.", createdAt: now },
      { id: doeId, name: "Harbor's Willow", tag: "HH-D04", species: "Rabbit", breed: "Holland Lop", sex: "Female", dob: addDays(todayISO(), -360), color: "Tort", location: "Barn A · Cage 4", status: "Active", sireId: "", damId: "", notes: "Demo breeding doe.", createdAt: now },
      { id: doe2Id, name: "Harbor's Clover", tag: "HH-D06", species: "Rabbit", breed: "Holland Lop", sex: "Female", dob: addDays(todayISO(), -300), color: "Blue", location: "Barn A · Cage 6", status: "Active", sireId: "", damId: "", notes: "Demo replacement doe.", createdAt: now }
    ];
    if (!allowsAnimalTransition(state.animals, [...state.animals, ...demoAnimals])) return;
    state.animals.push(...demoAnimals);

    const breedingId = uid("breeding");
    state.breedings.push({
      id: breedingId, femaleId: doeId, maleId: buckId,
      breedingDate: addDays(todayISO(), -20), nestBoxDate: addDays(todayISO(), 8),
      pregnancyCheckDate: addDays(todayISO(), -6), pregnancyCheckStatus: "Positive",
      confirmedDate: addDays(todayISO(), -6), method: "Natural service",
      dueDate: addDays(todayISO(), 11), status: "Confirmed pregnant", notes: "Demo breeding.", createdAt: now
    });

    state.health.push({
      id: uid("health"), animalId: doe2Id, date: addDays(todayISO(), -3),
      type: "Weight", weight: "3.4", weightUnit: "lb",
      followUpDate: addDays(todayISO(), 27), details: "Monthly development weight.", createdAt: now
    });

    syncBreedingReminders(state.breedings.find((record) => record.id === breedingId), { now });
    state.tasks.push(
      { id: uid("task"), title: "Monthly weight check for Clover", category: "Health", dueDate: addDays(todayISO(), 27), animalId: doe2Id, notes: "", completed: false, createdAt: now }
    );

    const demoCustomer = { id: uid("customer"), name: "Demo buyer", phone: "555-0100", email: "buyer@example.com", address: "", notes: "Sample customer record.", createdAt: now, updatedAt: now };
    const demoSaleId = uid("sale");
    const demoSale = {
      id: demoSaleId, saleNumber: saleNumberForId(demoSaleId, todayISO()), transferNumber: `TR-${saleNumberForId(demoSaleId, todayISO()).replace(/^HH-/, "")}`,
      customerId: demoCustomer.id, saleDate: todayISO(), dueDate: todayISO(), status: "Completed",
      items: [{ id: `saleitem_${demoSaleId}_${doe2Id}`, animalId: doe2Id, quantity: "1", unitPrice: "85.00" }],
      discount: "0.00", tax: "0.00", terms: "Paid in full.", notes: "Sample completed animal sale.", createdAt: now, updatedAt: now
    };
    const demoPayment = { id: uid("payment"), saleId: demoSaleId, type: "Payment", date: todayISO(), amount: "85.00", method: "Cash", reference: "", notes: "Demo payment.", transactionId: "", createdAt: now, updatedAt: now };
    state.customers.push(demoCustomer);
    state.sales.push(demoSale);
    state.payments.push(demoPayment);
    applySaleAnimalStatuses(demoSale);
    syncSalePaymentIncome(demoPayment);

    state.transactions.push(
      { id: uid("transaction"), date: todayISO(), type: "Expense", classification: "Operating", category: "Feed", scope: "Species", species: "Rabbit", animalId: "", amount: "42.50", party: "Farm supply store", description: "Rabbit pellets", notes: "Demo budget record.", createdAt: now },
      { id: uid("transaction"), date: todayISO(), type: "Expense", classification: "Operating", category: "Bedding", scope: "Operation", species: "", animalId: "", amount: "18.00", party: "Farm supply store", description: "Bedding", notes: "Demo budget record.", createdAt: now }
    );
    state.budgetPlans.push(
      { id: uid("budget"), month: currentMonthKey(), species: "", category: "Feed", amount: "100.00", createdAt: now },
      { id: uid("budget"), month: currentMonthKey(), species: "", category: "Bedding", amount: "45.00", createdAt: now }
    );

    recordActivity("Loaded HerdHarbor demo data.", "setup");
    saveState("Demo data loaded.");
    renderCurrentView();
  }

  async function exportData() {
    let exportState;
    try { exportState = await stateWithPedigreeAttachments(); }
    catch (error) {
      toast(error.message || "Could not read every pedigree attachment. Backup was stopped.", "error");
      return;
    }
    const payload = JSON.stringify({
      app: "HerdHarbor",
      version: APP_VERSION,
      exportedAt: new Date().toISOString(),
      data: exportState
    }, null, 2);
    const blob = new Blob([payload], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `herdharbor-backup-${todayISO()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast("Backup downloaded.", "success");
  }

  function commitReplacementState(next, message) {
    const previousState = state;
    state = next;
    try {
      if (saveState(message) === true) return true;
    } catch (error) {
      console.warn("Replacement state could not be saved.", error);
    }
    state = previousState;
    return false;
  }

  function validateBackupStructure(imported) {
    const record=value=>Boolean(value)&&typeof value==="object"&&!Array.isArray(value);
    if(!record(imported)||!record(imported.profile)||!Array.isArray(imported.animals)){
      throw new Error("Invalid backup structure. No records were restored.");
    }
    // Validate every supplied workspace collection before any durable write.
    // Omitted collections are allowed for older backup versions.
    for(const [key,defaults] of Object.entries(defaultState)){
      if(!Object.hasOwn(imported,key))continue;
      const value=imported[key];
      if(Array.isArray(defaults)&&(!Array.isArray(value)||value.some(row=>!record(row)))){
        throw new Error(`Invalid backup collection: ${key}. No records were restored.`);
      }
      if(record(defaults)&&!record(value)){
        throw new Error(`Invalid backup section: ${key}. No records were restored.`);
      }
    }
    // Settings contain nested arrays and objects consumed directly by UI.
    const checkSettings=(value,defaults,key)=>{
      if(Array.isArray(defaults)&&!Array.isArray(value))throw new Error(`Invalid backup setting: ${key}. No records were restored.`);
      if(!record(defaults))return;
      if(!record(value))throw new Error(`Invalid backup setting: ${key}. No records were restored.`);
      for(const [field,expected] of Object.entries(defaults)){
        if(Object.hasOwn(value,field))checkSettings(value[field],expected,key+"."+field);
      }
    };
    if(imported.settings)checkSettings(imported.settings,defaultState.settings,"settings");
  }

  async function importData(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    const original=state,epoch=accountEpoch,raw=lastSavedRaw;
    const current=()=>state===original&&accountEpoch===epoch&&lastSavedRaw===raw&&canonicalStateStore?.getRaw?.()===raw;
    try {
      const parsed = JSON.parse(await file.text());
      if(!current())throw new Error("Account or records changed while reading backup. Import cancelled.");
      const imported = parsed?.data ?? parsed;
      validateBackupStructure(imported);
      if (!allowsAnimalTransition(state.animals, imported.animals, imported)) {
        throw new Error("This backup would exceed your plan’s active-animal limit. No backup records were imported.");
      }
      const candidate = {
        ...structuredClone(defaultState),
        ...imported,
        pedigreeDrafts: Array.isArray(imported.pedigreeDrafts) ? imported.pedigreeDrafts : [],
        customers: Array.isArray(imported.customers) ? imported.customers : [],
        sales: Array.isArray(imported.sales) ? imported.sales : [],
        payments: Array.isArray(imported.payments) ? imported.payments : [],
        transfers: Array.isArray(imported.transfers) ? imported.transfers : [],
        transactions: Array.isArray(imported.transactions) ? imported.transactions : [],
        productionRecords: Array.isArray(imported.productionRecords) ? imported.productionRecords : [],
        budgetPlans: Array.isArray(imported.budgetPlans) ? imported.budgetPlans : [],
        annualBudgetPlans: Array.isArray(imported.annualBudgetPlans) ? imported.annualBudgetPlans : [],
        budgetMonthSettings: imported.budgetMonthSettings && typeof imported.budgetMonthSettings === "object"
          ? imported.budgetMonthSettings
          : {},
        settings: { ...defaultState.settings, ...(imported.settings || {}) }
      };
      const integrity = window.HerdHarborBreedingIntegrity203;
      if (!integrity?.validateMutation) throw new Error("Backup validation is unavailable.");
      const assessment = integrity.validateMutation({animals:[],breedings:[],litters:[]},candidate);
      const count = assessment.errors.length;
      const review = count ? ` This backup contains ${count} existing record issue${count===1?"":"s"}. Records will be preserved as-is. Review parent and breeding links after restoring.` : "";
      if (!confirm("Replace current local data with this backup?" + review)) return;
      if(!current())throw new Error("Account or records changed. Import cancelled.");
      // Commit inline backup bytes first. A quota error must preserve the
      // previously durable account rather than activate a partial restore.
      // A backup restores historical records, not prospective edits. Keep this
      // path private; the public mutation entry point still rejects new defects.
      if(!commitReplacementState(candidate,count ? "" : "Backup imported."))throw new Error("Backup could not be saved. Original records retained.");
      if(count)toast("Backup restored. Review existing parent and breeding record issues.", "info");
      await migratePedigreeAttachments();
      if(accountEpoch!==epoch)return;
      applyTheme(state.settings.theme || "system", false);
      applySidebarState(false);
      showApp();
    } catch (error) {
      toast(error.message || "Could not import backup.", "error");
    } finally {
      event.target.value = "";
    }
  }

  async function clearData() {
    // No local or cloud writes, no attachment deletion, and no account change.
    toast("Clear local data is temporarily disabled to protect your cloud records and pedigree documents.", "error");
    return false;
  }

  window.HerdHarborApp = Object.freeze({
    getState: () => state,
    applyVerifiedCloudState,
    workspaceCurrent: () => !localStateLoadError && lastSavedRaw === canonicalStateStore?.getRaw?.(),
    commitState: (next, message = "") => {
      if (!next || typeof next !== "object") return false;
      if (next === state) return saveState(message);
      if (Array.isArray(next.animals) && window.HerdHarborMembership?.enforceAnimalTransition?.(state.animals, next.animals, state, next) === false) return false;
      try {
        const assessment = window.HerdHarborBreedingIntegrity203?.validateMutation?.(state,next);
        if (!assessment?.ok) {
          toast(assessment?.errors?.[0]?.detail || "Breeding integrity safeguards are unavailable.", "error");
          return false;
        }
      } catch (error) {
        console.warn("Replacement state validation failed.", error);
        toast("Record validation failed. No changes were saved.", "error");
        return false;
      }
      return commitReplacementState(next,message);
    },
    refresh: () => renderCurrentView(),
    toast,
    openDashboardRecord,
    getAnimalById: animalById,
    getCurrentRoute: () => currentRoute,
    openAnimalEditor: (animalId) => animalProfileRuntime().openEditor(animalId),
    openAnimalPedigreePrint: (animalId) => animalProfileRuntime().openPedigreePrint(animalId),
    openAnimalBirthCertificate: (animalId) => openBirthCertificateForm(animalId),
    openAnimalDocumentBatch: (animalIds, documentType) => openAnimalDocumentBatch(animalIds, documentType),
    openAnimalNewOwnerPackage: (animalId) => openNewOwnerPackageForm(animalId),
    prepareDocumentImage: (file) => prepareProfileImage(file, { maxDimension: 900, targetBytes: 140000 }),
    openRecordBirth: (breedingId) => openRecordBirth(breedingId)
  });
  canonicalStateStore?.subscribe?.(onSameTabCloudReplacement);
  try { window.dispatchEvent(new CustomEvent("herdharbor:app-ready")); } catch {}

  initialize();
})();


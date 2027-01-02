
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
  const coreRoutes = new Set(["dashboard", "analytics", "animals", "pedigrees", "breeding", "litters", "health", "symptoms", "tasks", "budget", "sales", "settings", "admin"]);
  function classifyRoute(value) {
    const route = String(value || "").replace(/^#/, "");
    if (/^(?:animal\/[^/]+(?:\/[^/]+)?|shows|standards)$/.test(route)) return { route, external: true };
    // GoTrue / OAuth owns callback and recovery fragments. Never rewrite them.
    if (/(?:^|[?&])(?:access_token|refresh_token|token_hash|token|token_type|expires_at|expires_in|error|error_code|error_description|code|type|provider_token|provider_refresh_token)=/i.test(route) ||
        /^(?:recovery|reset-password|auth|callback)(?:$|[/?&])/i.test(route)) return { route, protected: true };
    return { route: coreRoutes.has(route) ? route : "dashboard", invalid: !coreRoutes.has(route) };
  }
  const requestedRoute = classifyRoute(window.location.hash);
  let currentRoute = requestedRoute.external || requestedRoute.protected ? "dashboard" : requestedRoute.route;
  let dialogIntent = 0;
  let lastUserDialogIntent = 0;
  let modalOwner = null;
  let modalFocusTimer = null;
  function invalidateDialogIntent(reason = "ui") {
    dialogIntent += 1;
    if (reason !== "workspace") lastUserDialogIntent = dialogIntent;
    return dialogIntent;
  }
  const beginDialogIntent = () => invalidateDialogIntent();
  const dialogIntentCurrent = token => token === dialogIntent;
  function dialogRequestCurrent(token, workspaceCurrent) {
    if (token !== lastUserDialogIntent) return false; // a newer UI intent owns the screen
    if (dialogIntentCurrent(token) && workspaceCurrent) return true;
    toast("Records changed while opening this dialog. Please reopen it.", "error");
    return false;
  }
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
  document.addEventListener("herdharbor:auth-boundary", () => {
    accountEpoch += 1;
    pendingSameTabCloudReplacement = null;
    closeModal("account-boundary");
  });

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
      invalidateDialogIntent("workspace");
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
      if (nextState !== state) { invalidateDialogIntent("workspace"); state = nextState; }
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
    // Absolute URL works in both the app and popup/srcdoc print documents.
    const src = new URL("great-pyrenees-avatar-v1.png", document.baseURI || window.location.href).href;
    return `<img class="species-outline species-outline-dog" src="${esc(src)}" alt="Great Pyrenees default image">`;
  }

  function speciesIcon(species = "") {
    if (species === "Dog") return greatPyreneesOutline();
    const icons = {
      Rabbit: "🐇", Chicken: "🐔", Duck: "🦆", Turkey: "🦃",
      Horse: "🐎", Goat: "🐐", Sheep: "🐑",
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
    bindSharedModalEvents();
    bindRouteHistory();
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
        if (!coreRoutes.has(item.dataset.route)) return;
        event.preventDefault();
        navigate(item.dataset.route);
      });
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
    invalidateDialogIntent("workspace");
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
    const locationRoute = classifyRoute(window.location.hash);
    if (locationRoute.external || locationRoute.protected) {
      // External modules render their own view; auth callbacks retain the URL.
      if (locationRoute.protected || !$(".view.active")?.innerHTML?.trim()) navigate("dashboard", { history: "none", force: true });
      if (locationRoute.external) {
        observeExternalRoute(locationRoute.route);
        // Hydration can finish after an extension's initial locked-state check.
        window.dispatchEvent(new Event("hashchange"));
      }
    } else {
      navigate(locationRoute.route, { history: "replace", force: true });
    }
    if (!deepLinkHandled && !locationRoute.external && !locationRoute.protected) {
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

  function bindRouteHistory() {
    window.addEventListener("hashchange", reconcileLocation);
    window.addEventListener("popstate", reconcileLocation);
    document.addEventListener("herdharbor:external-route", reconcileLocation);
    // Cloud hydration can show the shell before removing the auth lock.
    // Give the extension route owners another opportunity after unlock.
    if (typeof window.MutationObserver === "function") {
      const element = document.documentElement;
      let wasLocked = element.classList.contains("hh-auth-locked");
      const observer = new window.MutationObserver(() => {
        const locked = element.classList.contains("hh-auth-locked");
        const unlocked = wasLocked && !locked;
        wasLocked = locked;
        if (unlocked && state.profile && classifyRoute(window.location.hash).external) {
          window.dispatchEvent(new Event("hashchange"));
        }
      });
      observer.observe(element, { attributes: true, attributeFilter: ["class"] });
    }
  }

  function observeExternalRoute(route) {
    if (currentRoute !== route) {
      invalidateDialogIntent();
      lazyRenderRequest += 1;
      currentRoute = route;
    }
  }

  // Back/Forward already moved the browser before our hash listener runs.
  // Declining a dirty-dialog dismissal restores the accepted URL in place,
  // without adding history entries or calling navigate recursively.
  function allowRouteTransition(route, fromLocation = false) {
    if (route === currentRoute || !modalVisible()) return true;
    if (closeModal("dismiss")) return true;
    if (fromLocation && window.location.hash !== "#" + currentRoute) {
      window.history.replaceState(window.history.state, "", "#" + currentRoute);
    }
    return false;
  }

  function beforeExternalRoute(route) {
    const parsed = classifyRoute(route);
    if (!parsed.external || document.documentElement.classList.contains("hh-auth-locked") || !state.profile) return false;
    return allowRouteTransition(parsed.route, window.location.hash === "#" + parsed.route);
  }

  function beforeHistoryRoute() {
    const parsed = classifyRoute(window.location.hash);
    if (parsed.protected || document.documentElement.classList.contains("hh-auth-locked") || !state.profile) return false;
    return allowRouteTransition(parsed.route, true);
  }

  function reconcileLocation() {
    const parsed = classifyRoute(window.location.hash);
    if (parsed.protected) { invalidateDialogIntent(); lazyRenderRequest += 1; return; }
    if (document.documentElement.classList.contains("hh-auth-locked") || !state.profile) return;
    if (parsed.external) {
      if (allowRouteTransition(parsed.route, true)) observeExternalRoute(parsed.route);
      return;
    }
    navigate(parsed.route, { history: parsed.invalid ? "replace" : "none", fromLocation: true });
  }

  function navigate(route, options = {}) {
    const parsed = classifyRoute(route);
    if (parsed.protected) return false;
    if (parsed.external) return false;
    if (document.documentElement.classList.contains("hh-auth-locked") && !options.force) return false;
    route = parsed.route;
    let historyMode = parsed.invalid ? "replace" : (options.history || "push");
    if (route === "admin" && window.HerdHarborMembership?.canAccessAdmin?.() !== true) {
      toast("Admin Members is available only to authorized Owner and Admin accounts.", "error");
      route = "dashboard";
      historyMode = "replace";
    }
    const target = $(`#view-${route}`);
    if (!target) return false;
    const changed = currentRoute !== route || !target.classList.contains("active");
    if (changed && !allowRouteTransition(route, options.fromLocation === true)) return false;
    if (changed || options.force) {
      invalidateDialogIntent();
      lazyRenderRequest += 1;
      currentRoute = route;
      $$(".view").forEach(view => view.classList.toggle("active", view === target));
      $$(".nav-item").forEach(item => item.classList.toggle("active", item.dataset.route === route));
      $("#page-subtitle").textContent = routeTitle(route);
      renderCurrentView();
    }
    $("#sidebar").classList.remove("open");
    if (historyMode !== "none" && window.location.hash !== "#" + route) {
      if (historyMode === "replace") window.history.replaceState(window.history.state, "", "#" + route);
      else window.location.hash = route;
    }
    return true;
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

    $$('[data-action="add-animal"]', $("#view-dashboard")).forEach(button =>
      button.addEventListener("click", () => openAnimalForm()));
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

  // Capture the actual account and shared modal intent, not just the account ID.
  // A sign-out/sign-in of the same account must invalidate pending work too.
  function captureAnimalDialogContext() {
    const openedState = state, epoch = accountEpoch, intent = dialogIntent;
    const raw = lastSavedRaw, route = currentRoute;
    const account = () => String(window.HerdHarborCloud?.getSession?.()?.user?.id || "");
    const openedAccount = account();
    return () => state === openedState && accountEpoch === epoch &&
      dialogIntentCurrent(intent) && currentRoute === route &&
      lastSavedRaw === raw && account() === openedAccount && modalVisible();
  }

  function animalProfileRuntime() {
    if (animalProfileRuntimeInstance) return animalProfileRuntimeInstance;
    const create = window.HerdHarborAnimalProfileRuntime?.create;
    if (typeof create !== "function") {
      throw new Error("The Animals/Profile runtime module did not load.");
    }
    animalProfileRuntimeInstance = create({
      captureAnimalDialogContext,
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
    const intent=beginDialogIntent();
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
    if(!dialogRequestCurrent(intent,sameWorkspace()))return;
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
        if(current()&&attempt===fileSequence)toast(error.message || "The pedigree document could not be prepared.", "error");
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
    $("#cancel-pedigree-import").addEventListener("click", () => closeModal("cancel"));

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
        if(accountEpoch===openedEpoch&&session()===openedAccount&&form.isConnected){closeModal("saved");navigate("pedigrees");}
      }catch(error){
        if(stored)await deletePedigreeAttachment(draft.id).catch(cleanup=>console.warn("Uncommitted draft attachment cleanup failed.",cleanup));
        if(form.isConnected&&accountEpoch===openedEpoch&&session()===openedAccount)toast(error.message||"The pedigree draft could not be saved.","error");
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
    const dialogForm = $("#pedigree-import-form");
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
      if(dialogForm?.isConnected&&accountEpoch===epoch&&session()===account)toast(error.message||"The pedigree could not be saved.","error");
      return false;
    }
    if(dialogForm?.isConnected&&accountEpoch===epoch&&session()===account){closeModal("saved");navigate("pedigrees");}
    return true;
  }

  async function openPedigreeRecord(id) {
    const intent=beginDialogIntent();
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
    if(!dialogRequestCurrent(intent,state===original&&accountEpoch===epoch&&lastSavedRaw===raw))return;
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
    $("#close-pedigree-record").addEventListener("click", () => closeModal("cancel"));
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

    $("#cancel-print-pedigree").addEventListener("click", () => closeModal("cancel"));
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
        closeModal("saved");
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
    $("#close-mobile-print").addEventListener("click", () => closeModal("cancel"));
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
    $("#close-document-batch")?.addEventListener("click", () => closeModal("cancel"));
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
    $("#close-birth-certificate")?.addEventListener("click", () => closeModal("cancel"));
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
    $("#close-new-owner-package")?.addEventListener("click", () => closeModal("cancel"));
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
      replaceState: (nextState) => { invalidateDialogIntent("workspace"); state = nextState; },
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
      replaceState: (nextState) => { invalidateDialogIntent("workspace"); state = nextState; },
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
    const intent = beginDialogIntent(), openedState = state, epoch = accountEpoch, raw = lastSavedRaw;
    const current = () => dialogRequestCurrent(intent, state === openedState && accountEpoch === epoch && lastSavedRaw === raw);
    if (typeof window.HerdHarborSettingsRuntime?.create === "function") {
      return settingsRuntime().openFeedbackForm();
    }
    void ensureSettingsRuntimeLoaded()
      .then(() => { if (current()) settingsRuntime().openFeedbackForm(); })
      .catch((error) => {
        if (!current()) return;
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

  function bindSharedModalEvents() {
    $("#modal-close").addEventListener("click", () => closeModal("dismiss"));
    $("#modal-backdrop").addEventListener("click", (event) => {
      if (event.target.id === "modal-backdrop") closeModal("dismiss");
    });
    const markDialogDirty = event => {
      if (modalOwner && event.target?.matches?.("input, select, textarea, [contenteditable=true]") &&
          event.target.closest("#modal-content")) modalOwner.dirty = true;
    };
    $("#modal-content").addEventListener("input", markDialogDirty, true);
    $("#modal-content").addEventListener("change", markDialogDirty, true);
    // This action modifies a pending photo without emitting a form event.
    $("#modal-content").addEventListener("click", event => {
      if (modalOwner && event.target?.closest?.("#use-default-animal-photo:not(:disabled)")) modalOwner.dirty = true;
    }, true);
    document.addEventListener("keydown", handleModalKeydown);
  }

  function modalVisible() {
    const backdrop = $("#modal-backdrop");
    return Boolean(backdrop && !backdrop.classList.contains("hidden"));
  }

  function clearModalFocusTimer() {
    if (modalFocusTimer !== null) window.clearTimeout(modalFocusTimer);
    modalFocusTimer = null;
  }

  function modalFocusable() {
    const modal = $(".modal");
    return modal ? $$('a[href], button, input:not([type=hidden]), select, textarea, [tabindex], [contenteditable=true]', modal)
      .filter(node => !node.disabled && node.tabIndex >= 0 && !node.closest("[hidden], .hidden, [inert], [aria-hidden=true]") &&
        node.getClientRects().length > 0) : [];
  }

  function anotherDialogOwnsFocus() {
    const focused = document.activeElement;
    return Boolean(focused && !$(".modal")?.contains(focused) &&
      focused.closest?.('[role="dialog"], [aria-modal="true"], .hh-hi-overlay, .hh-membership-backdrop'));
  }

  function handleModalKeydown(event) {
    if (event.defaultPrevented || !modalVisible() || anotherDialogOwnsFocus()) return;
    if (event.key === "Escape") {
      event.preventDefault();
      closeModal("dismiss");
      return;
    }
    if (event.key !== "Tab") return;
    const nodes = modalFocusable(), first = nodes[0], last = nodes[nodes.length - 1];
    if (!first) { event.preventDefault(); $(".modal")?.focus(); return; }
    const inside = nodes.includes(document.activeElement);
    if (!inside || (event.shiftKey && document.activeElement === first) ||
        (!event.shiftKey && document.activeElement === last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  }

  function openModal(title, content, kicker = "HerdHarbor") {
    invalidateDialogIntent();
    clearModalFocusTimer();
    const modal = $(".modal"), backdrop = $("#modal-backdrop");
    if (!modal || !backdrop) return false;
    const opener = modalOwner?.opener || document.activeElement;
    const inert = modalOwner?.inert || new Map();
    // Do not make sibling overlay hosts inert: other modules own their focus.
    for (const node of [$("#app-shell"), $("#onboarding")]) {
      if (node && !node.contains(backdrop) && !inert.has(node)) {
        inert.set(node, node.inert);
        node.inert = true;
      }
    }
    const owner = modalOwner = { opener, inert, dirty: false };
    modal.classList.remove("modal-wide");
    $("#modal-title").textContent = title;
    $("#modal-kicker").textContent = kicker;
    $("#modal-content").innerHTML = content;
    backdrop.classList.remove("hidden");
    backdrop.setAttribute("aria-hidden", "false");
    document.body.classList.add("modal-open");
    modal.scrollTop = 0;
    modal.setAttribute("tabindex", "-1");
    const close = $("#modal-close");
    (close || modal).focus({ preventScroll: true });
    modalFocusTimer = window.setTimeout(() => {
      modalFocusTimer = null;
      if (modalOwner !== owner || !modalVisible() || anotherDialogOwnsFocus()) return;
      const firstInput = modalFocusable().find(node => node.matches("input, select, textarea") && !node.readOnly);
      if (firstInput && (document.activeElement === close || document.activeElement === modal)) firstInput.focus({ preventScroll: true });
    }, 30);
    return true;
  }

  function closeModal(reason = "saved") {
    // Legacy save paths call without arguments; bound DOM click handlers pass
    // an Event and are user cancellations, never successful saves.
    if (typeof reason !== "string") reason = "cancel";
    const visible = modalVisible();
    if (visible && (reason === "dismiss" || reason === "cancel") && modalOwner?.dirty &&
        !window.confirm("Discard unsaved changes?")) return false;
    invalidateDialogIntent();
    clearModalFocusTimer();
    if (!visible && !modalOwner) {
      // A different overlay may own the body scroll lock. Clear any hidden
      // shared content at sign-out without touching its class or focus.
      if (reason === "account-boundary" && $("#modal-content")) $("#modal-content").innerHTML = "";
      return true;
    }
    const owner = modalOwner;
    modalOwner = null;
    $(".modal")?.classList.remove("modal-wide");
    $("#modal-backdrop")?.classList.add("hidden");
    $("#modal-backdrop")?.setAttribute("aria-hidden", "true");
    document.body.classList.remove("modal-open");
    if ($("#modal-content")) $("#modal-content").innerHTML = "";
    for (const [node, prior] of owner?.inert || []) node.inert = prior;
    if (reason !== "account-boundary") {
      if (adoptSameTabCloudReplacement() && runtimeInitialized) renderCurrentView();
      const opener = owner?.opener;
      if (opener?.isConnected && !opener.closest?.("[inert], .hidden, [hidden]") && opener.getClientRects?.().length) {
        opener.focus?.({ preventScroll: true });
      } else {
        const view = $(".view.active");
        if (view) { view.setAttribute("tabindex", "-1"); view.focus({ preventScroll: true }); }
      }
    }
    return true;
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

          closeModal("saved");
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
    invalidateDialogIntent("workspace");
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
    openSharedDialog: openModal,
    closeSharedDialog: closeModal,
    beforeExternalRoute,
    beforeHistoryRoute,
    rememberAnimalListScroll: () => animalProfileRuntime().rememberListScroll(),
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


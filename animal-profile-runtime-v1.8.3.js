(function (root, factory) {
  "use strict";
  const api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.HerdHarborAnimalProfileRuntime = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  const VERSION = "1.8.3";
  const DEFAULT_VIEW = Object.freeze({
    search: "",
    species: "",
    sex: "",
    status: "Active"
  });

  function canonicalSpeciesLabel(value) {
    const raw = String(value || "").trim();
    if (/^(cat|cats|feline)$/i.test(raw)) return "Cat";
    if (/^(cavy|cavies|guinea[ -]?pigs?)$/i.test(raw)) return "Cavy";
    return raw;
  }

  function create(deps = {}) {
    const required = [
      "getState", "getCurrentRoute", "scheduleUiWork", "$", "$$", "esc", "headerHtml",
      "emptyState", "animalVisualHtml", "ageText", "openPedigreeImport", "openModal",
      "closeModal", "field", "selectField", "breedComboboxField", "selectAnimalField",
      "textareaField", "speciesIcon", "breedOptionsFor", "prepareProfileImage", "toast",
      "allowsAnimalTransition", "uid", "rememberBreed", "recordActivity", "saveState",
      "renderCurrentView", "completeWorkflowTasks", "formatDate", "formatMoney",
      "detailField", "navigate", "openPrintPedigreeForm", "openBirthCertificateForm", "openNewOwnerPackageForm", "ensureQrToolsReady", "getPedigreeCustomization", "getPedigreeDocumentContext"
    ];
    for (const name of required) {
      if (typeof deps[name] !== "function") throw new Error(`Animal/Profile runtime requires ${name}().`);
    }

    const $ = deps.$;
    const $$ = deps.$$;
    const esc = deps.esc;
    const animalView = { ...DEFAULT_VIEW };
    const ANIMAL_PAGE_SIZE = 50;
    let animalPage = 1;
    let resultScroll = 0;
    let rememberScroll = false;
    function rememberListScroll() {
      resultScroll = Number(root.scrollY || 0);
      rememberScroll = true;
    }
    let qrToolActionPending = false;

    const stateNow = () => deps.getState() || {};
    const animalsNow = () => Array.isArray(stateNow().animals) ? stateNow().animals : [];

    function filterAnimals(animals = animalsNow(), view = animalView) {
      const query = String(view.search || "").trim().toLowerCase();
      const species = String(view.species || "");
      const sex = String(view.sex || "");
      const status = String(view.status || "");
      return (Array.isArray(animals) ? animals : []).filter((animal) => {
        if (
          (species && canonicalSpeciesLabel(animal?.species) !== canonicalSpeciesLabel(species)) ||
          (sex && animal?.sex !== sex) ||
          (status && animal?.status !== status)
        ) return false;
        if (!query) return true;

        const haystack = [
          animal?.name, animal?.tag, animal?.earTagNumber, animal?.earTagColor,
          animal?.registrationNumber, animal?.tattoo, animal?.breeder, animal?.breed,
          animal?.location, animal?.color,
          animal?.canine?.callName, animal?.canine?.registeredName,
          ...(Array.isArray(animal?.canine?.registrations) ?
            animal.canine.registrations.flatMap(item => [item.registry, item.number, [item.registry,item.number].filter(Boolean).join(" ")]) : []),
          ...(Array.isArray(animal?.canine?.titles) ? animal.canine.titles.map(item => item.abbreviation) : [])
        ].join(" ").toLowerCase();
        return haystack.includes(query);
      });
    }

    function renderAnimals() {
      const state = stateNow();
      const view = $("#view-animals");
      if (!view) return false;
      view.innerHTML = `
        ${deps.headerHtml(
          "Animals",
          "Keep identity, lineage, location, status, and notes connected to each animal.",
          `<button class="button button-ghost" id="import-pedigree-from-animals">Import pedigree</button>
           <button class="button button-ghost" id="print-animal-qr-cards">Print QR cards</button>
           <button class="button button-primary" id="add-animal">+ Add animal</button>`
        )}
        <div class="toolbar">
          <input id="animal-search" type="search" value="${esc(animalView.search)}" placeholder="Search name, tag, registration, breeder, breed, or location">
          <select id="animal-species"><option value="">All species</option>${(state.settings?.species || []).map((species) => `<option ${species === animalView.species ? "selected" : ""}>${esc(species)}</option>`).join("")}</select>
          <select id="animal-sex"><option value="">Any sex</option>${["Female", "Male", "Unknown"].map((sex) => `<option ${sex === animalView.sex ? "selected" : ""}>${sex}</option>`).join("")}</select>
          <select id="animal-status"><option value="">Any status</option>${["Active", "Breeding", "Growing", "Retired", "For Sale", "Reserved", "Sold", "Deceased", "Archived", "Ancestor Only"].map((status) => `<option ${status === animalView.status ? "selected" : ""}>${status}</option>`).join("")}</select>
        </div>
        <div id="animal-results"></div>`;

      $("#add-animal")?.addEventListener("click", () => openAnimalForm());
      $("#import-pedigree-from-animals")?.addEventListener("click", () => deps.openPedigreeImport());
      $("#print-animal-qr-cards")?.addEventListener("click", (event) => openAnimalQrCardForm("", event.currentTarget));
      const results = $("#animal-results");
      results?.addEventListener("click", event => {
        const button = event.target.closest?.("[data-view-animal], [data-edit-animal], [data-animal-page]");
        if (!button || !results.contains(button)) return;
        if (button.dataset.animalPage) {
          animalPage = Number(button.dataset.animalPage);
          renderAnimalResults();
          $("#animal-results-count")?.focus?.({preventScroll:true});
          return;
        }
        rememberListScroll();
        if (button.dataset.viewAnimal) openAnimalDetail(button.dataset.viewAnimal);
        else if (button.dataset.editAnimal) openAnimalForm(button.dataset.editAnimal);
      });
      $("#animal-search")?.addEventListener("input", (event) => {
        animalView.search = event.currentTarget.value;
        animalPage = 1;
        rememberScroll = false;
        deps.scheduleUiWork("animal-search", () => {
          if (deps.getCurrentRoute() === "animals") renderAnimalResults();
        });
      });
      [["animal-species", "species"], ["animal-sex", "sex"], ["animal-status", "status"]].forEach(([id, fieldName]) => {
        $(`#${id}`)?.addEventListener("change", (event) => {
          animalView[fieldName] = event.currentTarget.value;
          animalPage = 1;
          rememberScroll = false;
          renderAnimalResults();
        });
      });
      renderAnimalResults();
      if (rememberScroll) {
        const y = resultScroll;
        rememberScroll = false;
        root.requestAnimationFrame?.(() => {
          if (deps.getCurrentRoute() === "animals") root.scrollTo?.(0, y);
        });
      }
      return true;
    }

    function renderAnimalResults() {
      const container = $("#animal-results");
      if (!container) return false;
      const animals = filterAnimals();
      const pages = Math.max(1, Math.ceil(animals.length / ANIMAL_PAGE_SIZE));
      animalPage = Math.min(pages, Math.max(1, animalPage));
      const start = (animalPage - 1) * ANIMAL_PAGE_SIZE;
      const visible = animals.slice(start, start + ANIMAL_PAGE_SIZE);
      const count = `<p id="animal-results-count" role="status" aria-live="polite" tabindex="-1">${animals.length ? `Showing ${start + 1}–${start + visible.length} of ${animals.length} animals` : "0 matching animals"}</p>`;
      const navigation = pages > 1 ? `<nav aria-label="Animal result pages" class="header-actions">
        <button type="button" class="button button-ghost" data-animal-page="${animalPage - 1}" ${animalPage === 1 ? "disabled" : ""}>Previous</button>
        <span>Page ${animalPage} of ${pages}</span>
        <button type="button" class="button button-ghost" data-animal-page="${animalPage + 1}" ${animalPage === pages ? "disabled" : ""}>Next</button></nav>` : "";
      container.innerHTML = count + (animals.length
        ? `<div class="cards-grid">${visible.map(animalCardHtml).join("")}</div>${navigation}`
        : (stateNow().animals || []).length ? deps.emptyState("No matching animals.", "Add a new animal or change the filters.") : deps.emptyState("Add your first animal.", "Select Add animal to create your first animal profile."));
      return true;
    }

    function animalCardHtml(animal) {
      return `<article class="animal-card">
        <div class="animal-card-top">
          <div class="animal-avatar ${animal.photoData ? "has-photo" : ""}">${deps.animalVisualHtml(animal, true)}</div>
          <span class="badge ${["Active", "Breeding", "Growing"].includes(animal.status) ? "green" : ["For Sale", "Reserved"].includes(animal.status) ? "warning" : "gray"}">${esc(animal.status || "Active")}</span>
        </div>
        <h3>${esc(animal.name || "Unnamed animal")}</h3>
        <div class="meta">${esc([animal.earTagNumber ? `Ear tag ${animal.earTagNumber}` : animal.tag, animal.earTagColor, animal.breed, animal.sex].filter(Boolean).join(" · "))}</div>
        <div class="meta">${esc(deps.ageText(animal.dob))}${animal.location ? ` · ${esc(animal.location)}` : ""}</div>
        <div class="animal-card-footer">
          <button class="button button-ghost button-small" data-view-animal="${esc(animal.id)}">View</button>
          <button class="button button-ghost button-small" data-edit-animal="${esc(animal.id)}">Edit</button>
        </div>
      </article>`;
    }

    function openAnimalForm(id = "", defaults = {}) {
      const state = stateNow();
      const existing = (state.animals || []).find((record) => record.id === id) || null;
      const animal = id ? { ...defaults, ...(existing || {}) } : { ...defaults };
      const firstAnimal = !id && !animal.species && !(state.animals || []).length;
      const speciesChoices = [...new Set([...(state.settings?.species || []), "Cat", "Cavy"])];
      const canineIdentity = root.HerdHarborCanineIdentity;
      const canineLineage = root.HerdHarborCanineLineage;
      let pendingPhotoData = animal.photoData || "";
      let pendingPhotoFileName = animal.photoFileName || "";
      let photoPreparationPromise = null;
      let photoPreparationToken = 0;

      deps.openModal(id ? "Edit animal" : "Add animal", `
        <form id="animal-form">
          <div class="photo-upload-card">
            <div class="photo-preview" id="animal-photo-preview">
              ${pendingPhotoData ? `<img src="${pendingPhotoData}" alt="${esc(animal.name || "Animal")} photo">` : `<span>${deps.speciesIcon(animal.species || "Rabbit")}</span>`}
            </div>
            <div class="photo-upload-copy">
              <strong>Animal photo</strong>
              <p>Upload a JPG, PNG, or WebP photo for this animal. HerdHarbor creates a small compressed profile image for cards and pedigrees. Leave it blank to use the default species icon.</p>
              <div class="photo-upload-actions">
                <label class="button button-primary button-small" for="animal-photo-file">${pendingPhotoData ? "Replace photo" : "Upload photo"}</label>
                <input id="animal-photo-file" class="hidden" type="file" accept="image/jpeg,image/png,image/webp">
                <button type="button" class="button button-ghost button-small" id="use-default-animal-photo" ${pendingPhotoData ? "" : "disabled"}>Use default icon</button>
              </div>
              <div class="brand-file-note" id="animal-photo-status">${pendingPhotoFileName ? esc(pendingPhotoFileName) : "No custom photo selected."}</div>
            </div>
          </div>

          <div class="form-grid two">
            ${deps.field("Name", "name", animal.name, true)}
            ${deps.field("ID or tag", "tag", animal.tag)}
            ${deps.field("Tattoo / ear number", "tattoo", animal.tattoo)}
            ${deps.field("Registration number", "registrationNumber", animal.registrationNumber)}
            ${deps.field("Breeder name", "breeder", animal.breeder)}
            ${firstAnimal ? `<label>Species<select name="species" required><option value="" selected disabled>Choose the species you raise</option>${speciesChoices.map(species => `<option value="${esc(species)}">${esc(species)}</option>`).join("")}</select></label>` : deps.selectField("Species", "species", speciesChoices, animal.species || "Rabbit", true)}
            <label class="cattle-ear-field ${String(animal.species || "Rabbit").toLowerCase() === "cattle" ? "" : "hidden"}" ${String(animal.species || "Rabbit").toLowerCase() === "cattle" ? "" : "hidden"}>Ear tag number<input name="earTagNumber" value="${esc(animal.earTagNumber || "")}" ${String(animal.species || "Rabbit").toLowerCase() === "cattle" ? "" : "disabled"}></label>
            <label class="cattle-ear-field ${String(animal.species || "Rabbit").toLowerCase() === "cattle" ? "" : "hidden"}" ${String(animal.species || "Rabbit").toLowerCase() === "cattle" ? "" : "hidden"}>Ear tag color<input name="earTagColor" value="${esc(animal.earTagColor || "")}" placeholder="Blue, yellow, green, or other" ${String(animal.species || "Rabbit").toLowerCase() === "cattle" ? "" : "disabled"}></label>
            ${deps.breedComboboxField(animal.species || "Rabbit", animal.breed)}
            ${root.HerdHarborCanineBreeds?.pickerHtml?.(animal.species || "Rabbit", animal.breed) || ""}
            ${deps.selectField("Sex", "sex", ["Female", "Male", "Unknown"], animal.sex || "Unknown", true)}
            ${deps.field("Date of birth", "dob", animal.dob, false, "date")}
            ${deps.field("Birth weight (optional)", "birthWeight", animal.birthWeight, false, "number")}
            ${deps.selectField("Birth weight unit", "birthWeightUnit", ["lb", "lb+oz", "oz", "kg", "g"], animal.birthWeightUnit || "lb")}
            <label class="birth-weight-ounces ${animal.birthWeightUnit === "lb+oz" ? "" : "hidden"}">Birth weight ounces<input name="birthWeightOunces" type="number" min="0" max="15.9" step="0.1" value="${esc(animal.birthWeightOunces || "")}" ${animal.birthWeightUnit === "lb+oz" ? "" : "disabled"}></label>
            ${deps.field("Color or variety", "color", animal.color)}
            ${root.HerdHarborCanineBreeds?.coatColorHtml?.(animal.species || "Rabbit", animal.breed, animal.color) || ""}
            ${root.HerdHarborCanineBreeds?.markingsHtml?.(animal.species || "Rabbit", animal.breed, animal.canine?.coatMarkings || "") || ""}
            ${deps.field("Location / cage / pen", "location", animal.location)}
            ${deps.selectField("Status", "status", ["Active", "Breeding", "Growing", "Retired", "For Sale", "Reserved", "Sold", "Deceased", "Archived", "Ancestor Only"], animal.status || "Active", true)}
            ${deps.field("Asking price (optional)", "askingPrice", animal.askingPrice, false, "number")}
            ${deps.selectAnimalField("Sire", "sireId", animal.sireId, "Male", false, true)}
            ${deps.selectAnimalField("Dam", "damId", animal.damId, "Female", false, true)}
          </div>
          ${canineIdentity?.editorHtml?.(animal) || ""}
          ${globalThis.HerdHarborFelineIdentity203?.editorHtml?.(animal) || ""}
          ${globalThis.HerdHarborCavyIdentity203?.editorHtml?.(animal) || ""}
          ${deps.textareaField("Notes", "notes", animal.notes)}
          <div class="modal-actions">
            ${id ? '<button type="button" class="button button-danger" id="delete-animal">Delete</button>' : ""}
            <button type="button" class="button button-ghost" id="cancel-modal">Cancel</button>
            <button type="submit" class="button button-primary">${id ? "Save changes" : "Add animal"}</button>
          </div>
        </form>
      `, "Animal record");

      // The initiating editor owns its async work. Never rebind it to the
      // workspace or form that happens to be active when preparation finishes.
      const editorForm = $("#animal-form");
      const dialogCurrent = deps.captureAnimalDialogContext?.() || (() => true);
      const editorCurrent = () => Boolean(editorForm && editorForm.isConnected !== false &&
        $("#animal-form") === editorForm && stateNow() === state && dialogCurrent());
      let saveInFlight = false;
      let saveCompleted = false;

      const photoInput = $("#animal-photo-file");
      const photoPreview = $("#animal-photo-preview");
      const photoStatus = $("#animal-photo-status");
      const defaultButton = $("#use-default-animal-photo");
      const speciesSelect = $('[name="species"]', $("#animal-form"));
      const birthWeightUnit = $('[name="birthWeightUnit"]', $("#animal-form"));
      const birthWeightOunces = $(".birth-weight-ounces", $("#animal-form"));
      const breedList = $("#animal-breed-options");
      const cattleEarFields = $$(".cattle-ear-field", $("#animal-form"));
      const refreshCanineParents = () => canineLineage?.filterParentSelectors?.($("#animal-form"),stateNow().animals || [],{...animal,species:speciesSelect?.value||animal.species,id:id||animal.id||""});

      const refreshBreedOptions = () => {
        if (!breedList) return;
        const breedSource = canineIdentity?.isDog(speciesSelect?.value) && root.HerdHarborCanineBreeds
          ? root.HerdHarborCanineBreeds.list().map((breed) => breed.name)
          : deps.breedOptionsFor(speciesSelect?.value || "Rabbit");
        breedList.innerHTML = breedSource
          .map((breed) => `<option value="${esc(breed)}"></option>`)
          .join("");
      };

      const refreshPhotoPreview = () => {
        const currentSpecies = speciesSelect?.value || animal.species || "Rabbit";
        if (photoPreview) {
          photoPreview.innerHTML = pendingPhotoData
            ? `<img src="${pendingPhotoData}" alt="Animal photo preview">`
            : `<span>${deps.speciesIcon(currentSpecies)}</span>`;
        }
        if (photoStatus) photoStatus.textContent = pendingPhotoFileName || "Using the default species icon.";
        if (defaultButton) defaultButton.disabled = !pendingPhotoData;
      };

      const refreshCattleEarFields = () => {
        const isCattle = String(speciesSelect?.value || "").trim().toLowerCase() === "cattle";
        cattleEarFields.forEach((label) => {
          label.hidden = !isCattle;
          label.classList.toggle("hidden", !isCattle);
          const input = $("input", label);
          if (input) input.disabled = !isCattle;
        });
      };

      const refreshBirthWeightFields = () => {
        const usesOunces = birthWeightUnit?.value === "lb+oz";
        birthWeightOunces?.classList.toggle("hidden", !usesOunces);
        const input = birthWeightOunces ? $("input", birthWeightOunces) : null;
        if (input) input.disabled = !usesOunces;
      };

      speciesSelect?.addEventListener("change", () => {
        refreshPhotoPreview();
        refreshBreedOptions();
        refreshCattleEarFields();
        refreshCanineParents();
      });
      canineIdentity?.bindEditor?.($("#animal-form"), speciesSelect);
      globalThis.HerdHarborFelineIdentity203?.bindEditor?.($("#animal-form"), speciesSelect);
      globalThis.HerdHarborCavyIdentity203?.bindEditor?.($("#animal-form"), speciesSelect);
      root.HerdHarborCanineBreeds?.bindPicker?.($("#animal-form"), speciesSelect);
      root.HerdHarborCanineBreeds?.bindCoatColor?.($("#animal-form"), speciesSelect);
      root.HerdHarborCanineBreeds?.bindMarkings?.($("#animal-form"), speciesSelect);
      refreshBreedOptions();
      refreshCattleEarFields();
      refreshCanineParents();
      birthWeightUnit?.addEventListener("change", refreshBirthWeightFields);
      refreshBirthWeightFields();

      photoInput?.addEventListener("change", () => {
        if (!editorCurrent() || saveCompleted) return;
        const file = photoInput.files?.[0];
        if (!file) return;
        const token = ++photoPreparationToken;
        if (photoStatus) photoStatus.textContent = "Preparing photo…";

        const preparation = (async () => {
          try {
            const prepared = await deps.prepareProfileImage(file, {
              maxDimension: 560,
              targetBytes: 65000,
              outputType: "image/jpeg",
              background: "#ffffff"
            });
            if (token !== photoPreparationToken) return false;
            if (!editorCurrent() || saveCompleted) return false;
            pendingPhotoData = prepared.dataUrl;
            pendingPhotoFileName = prepared.fileName;
            refreshPhotoPreview();
            deps.toast(prepared.compressed ? "Animal photo compressed and ready." : "Animal photo ready.", "success");
            return true;
          } catch (error) {
            if (token !== photoPreparationToken) return false;
            if (!editorCurrent() || saveCompleted) return false;
            photoInput.value = "";
            if (photoStatus) photoStatus.textContent = error.message || "The photo could not be prepared.";
            deps.toast(photoStatus?.textContent || "The photo could not be prepared.", "error");
            return false;
          } finally {
            if (token === photoPreparationToken && photoPreparationPromise === preparation) {
              photoPreparationPromise = null;
            }
          }
        })();

        photoPreparationPromise = preparation;
      });

      defaultButton?.addEventListener("click", () => {
        if (!editorCurrent() || saveCompleted) return;
        photoPreparationToken += 1;
        photoPreparationPromise = null;
        pendingPhotoData = "";
        pendingPhotoFileName = "";
        if (photoInput) photoInput.value = "";
        refreshPhotoPreview();
      });

      $("#cancel-modal")?.addEventListener("click", deps.closeModal);
      $("#animal-form")?.addEventListener("submit", async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        if (saveInFlight || saveCompleted || !editorCurrent() || form !== editorForm) return;
        saveInFlight = true;
        const submitButton = form.querySelector?.('button[type="submit"]');
        const wasDisabled = submitButton?.disabled;
        if (submitButton) submitButton.disabled = true;
        try {
          const submittedPhotoToken = photoPreparationToken;
          if (photoPreparationPromise) {
            if (photoStatus) photoStatus.textContent = "Finishing photo preparation before saving…";
            const prepared = await photoPreparationPromise;
            if (!prepared) return;
          }
          if (!editorCurrent() || submittedPhotoToken !== photoPreparationToken) return;

          const liveState = stateNow();
          const data = Object.fromEntries(new FormData(form));
          data.breed = String(data.breed || "").trim();
          if (globalThis.HerdHarborFelineIdentity203?.isCat(data.species)) {
            const checked = globalThis.HerdHarborFelineIdentity203.readEditor(form, animal.feline);
            if (!checked.valid) { deps.toast(checked.errors.join(" "), "error"); return; }
            data.feline = checked.value;
          }
          if (globalThis.HerdHarborCavyIdentity203?.isCavy(data.species)) {
            const checked = globalThis.HerdHarborCavyIdentity203.readEditor(form, animal.cavy);
            if (!checked.valid) { deps.toast(checked.errors.join(" "), "error"); return; }
            data.cavy = checked.value;
          }
          if (canineIdentity?.isDog(data.species)) {
            const checked = canineIdentity.readEditor(form, animal.canine);
            if (!checked?.valid) {
              deps.toast((checked?.errors || ["Dog registration/title fields could not be validated."]).join(" "), "error");
              return;
            }
            data.canine = checked.value;
            const candidate = { ...(id ? (liveState.animals || []).find(item => item.id === id) : {}), ...data, id: id || "__new_dog__" };
          }
          if (String(data.species || "").trim().toLowerCase() !== "cattle") {
            data.earTagNumber = "";
            data.earTagColor = "";
          } else {
            data.earTagNumber = String(data.earTagNumber || "").trim();
            data.earTagColor = String(data.earTagColor || "").trim();
          }
          const askingPrice = data.askingPrice === "" ? NaN : Number(data.askingPrice);
          if (data.askingPrice !== "" && (!Number.isFinite(askingPrice) || askingPrice < 0)) {
            deps.toast("Asking price must be a valid amount of zero or more.", "error");
            return;
          }
          data.askingPrice = Number.isFinite(askingPrice) ? askingPrice.toFixed(2) : "";
          const birthWeight = data.birthWeight === "" ? NaN : Number(data.birthWeight);
          const birthWeightOuncesValue = data.birthWeightOunces === "" ? 0 : Number(data.birthWeightOunces);
          if (data.birthWeight !== "" && (!Number.isFinite(birthWeight) || birthWeight < 0)) {
            deps.toast("Birth weight must be a valid amount of zero or more.", "error");
            return;
          }
          if (data.birthWeightUnit === "lb+oz" && (!Number.isFinite(birthWeightOuncesValue) || birthWeightOuncesValue < 0 || birthWeightOuncesValue >= 16)) {
            deps.toast("Birth weight ounces must be between 0 and less than 16.", "error");
            return;
          }
          data.birthWeight = Number.isFinite(birthWeight) ? String(birthWeight) : "";
          data.birthWeightUnit = ["lb", "lb+oz", "oz", "kg", "g"].includes(data.birthWeightUnit) ? data.birthWeightUnit : "lb";
          data.birthWeightOunces = data.birthWeight && data.birthWeightUnit === "lb+oz" ? String(birthWeightOuncesValue) : "";
          data.photoData = pendingPhotoData;
          data.photoFileName = pendingPhotoFileName;

          // Enforce child/parent integrity for every edit, not just Dog saves.
          const previousAnimal = id ? (liveState.animals || []).find((record) => record.id === id) : null;
          const proposedAnimal = { ...(previousAnimal || {}), ...data, id: id || "__new_dog__" };
          const mutationCheck = canineLineage?.validateMutation?.(liveState.animals || [], proposedAnimal);
          if (!mutationCheck?.valid) {
            deps.toast((mutationCheck?.issues || ["Animal relationship validation is unavailable."]).join(" "), "error");
            return;
          }

          const checkSharedIntegrity = nextAnimals => {
            const integrity = root?.HerdHarborBreedingIntegrity203 ||
              (typeof require === "function" ? require("./breeding-integrity-v2.0.3.js") : null);
            const assessment = integrity?.validateMutation?.(liveState, { ...liveState, animals: nextAnimals });
            if (assessment?.ok) return true;
            deps.toast(assessment?.errors?.[0]?.detail || "Breeding integrity safeguards are unavailable.", "error");
            return false;
          };

          // Breed suggestions and activity are also part of the attempted save.
          // Restore both when persistence fails, not just the animal record.
          const previousBreedMap = liveState.settings?.breedsBySpecies === undefined
            ? undefined : { ...liveState.settings.breedsBySpecies };
          const previousActivity = Array.isArray(liveState.activity)
            ? liveState.activity.slice() : liveState.activity;
          const rollbackAuxiliarySaveState = () => {
            if (liveState.settings) {
              if (previousBreedMap === undefined) delete liveState.settings.breedsBySpecies;
              else liveState.settings.breedsBySpecies = previousBreedMap;
            }
            liveState.activity = previousActivity;
          };

          if (id) {
            const currentAnimal = (liveState.animals || []).find((record) => record.id === id);
            if (!currentAnimal) return;
            const nextAnimal = { ...currentAnimal, ...data, updatedAt: new Date().toISOString() };
            const leavingDog = canineIdentity?.isDog(currentAnimal) && !canineIdentity?.isDog(nextAnimal);
            if (leavingDog) delete nextAnimal.canine;
            if (globalThis.HerdHarborFelineIdentity203?.isCat(currentAnimal) &&
                !globalThis.HerdHarborFelineIdentity203?.isCat(nextAnimal)) delete nextAnimal.feline;
            if (globalThis.HerdHarborCavyIdentity203?.isCavy(currentAnimal) &&
                !globalThis.HerdHarborCavyIdentity203?.isCavy(nextAnimal)) delete nextAnimal.cavy;
            const nextAnimals = liveState.animals.map((item) => item.id === id ? nextAnimal : item);
            if (!checkSharedIntegrity(nextAnimals) || !deps.allowsAnimalTransition(liveState.animals, nextAnimals)) return;
            const original = { ...currentAnimal };
            const originalAnimals = liveState.animals.slice();
            if (leavingDog) delete currentAnimal.canine;
            Object.assign(currentAnimal, nextAnimal);
            const cavyRefresh = globalThis.HerdHarborCavyGenetics?.reconcile?.(liveState);
            if (cavyRefresh?.state?.animals) liveState.animals = cavyRefresh.state.animals;
            deps.rememberBreed(data.species, data.breed);
            deps.recordActivity(`Updated ${data.name}.`, "animal");
            if (!deps.saveState("Animal updated.")) {
              Object.keys(currentAnimal).forEach((key) => delete currentAnimal[key]);
              Object.assign(currentAnimal, original);
              liveState.animals = originalAnimals;
              rollbackAuxiliarySaveState();
              return;
            }
          } else {
            const newAnimal = { id: deps.uid("animal"), ...data, createdAt: new Date().toISOString() };
            const nextAnimals = [...(liveState.animals || []), newAnimal];
            if (!checkSharedIntegrity(nextAnimals) || !deps.allowsAnimalTransition(liveState.animals || [], nextAnimals)) return;
            const originalAnimals = liveState.animals.slice();
            liveState.animals.push(newAnimal);
            const cavyRefresh = globalThis.HerdHarborCavyGenetics?.reconcile?.(liveState);
            if (cavyRefresh?.state?.animals) liveState.animals = cavyRefresh.state.animals;
            deps.rememberBreed(data.species, data.breed);
            deps.recordActivity(`Added ${data.name} to animal records.`, "animal");
            if (!deps.saveState("Animal added.")) {
              liveState.animals = originalAnimals;
              rollbackAuxiliarySaveState();
              return;
            }
          }
          saveCompleted = true;
          deps.closeModal();
          deps.renderCurrentView();
        } finally {
          saveInFlight = false;
          if (submitButton && editorCurrent() && !saveCompleted) submitButton.disabled = wasDisabled;
        }
      });

      $("#delete-animal")?.addEventListener("click", () => {
        const liveState = stateNow();
        const currentAnimal = (liveState.animals || []).find(record => record.id === id);
        if (!currentAnimal) return;
        // Reject deletion of a linked animal instead of silently removing
        // health, breeding, litter or pedigree history. Archive is available.
        const deleteCheck = canineLineage?.validateDeletion?.(liveState.animals || [], id, liveState);
        if (!deleteCheck?.valid) {
          deps.toast((deleteCheck?.issues || ["Animal dependency validation is unavailable."]).join(" "), "error");
          return;
        }
        if (!root.confirm?.(`Delete ${currentAnimal.name}? This cannot be undone.`)) return;
        // Only an unreferenced animal reaches this branch. Keep a snapshot so
        // failed durable writes cannot leave the active in-memory state deleted.
        const previousAnimals = liveState.animals;
        const previousActivity = Array.isArray(liveState.activity) ? liveState.activity.slice() : liveState.activity;
        liveState.animals = previousAnimals.filter(record => record.id !== id);
        deps.recordActivity(`Deleted ${currentAnimal.name}.`, "animal");
        if (!deps.saveState("Animal deleted.")) {
          liveState.animals = previousAnimals;
          liveState.activity = previousActivity;
          deps.toast("Deletion was not saved. The animal remains in your records.", "error");
          return;
        }
        deps.closeModal();
        deps.renderCurrentView();
      });
      return true;
    }

    function pedigreeRecordPreviewHtml(subject, record = null) {
      const state = stateNow();
      const engine = root.HerdHarborPedigreeEngine;
      const renderer = root.HerdHarborPedigreeRenderer;
      const customization = root.HerdHarborPedigreeCustomization;
      if (!engine?.buildGraph || !renderer?.render) {
        return '<p class="muted">Pedigree preview is unavailable until the pedigree tools finish loading.</p>';
      }
      const config = deps.getPedigreeCustomization() || { generations: 3 };
      const graph = engine.buildGraph({
        animals: state.animals || [],
        subject,
        subjectId: subject?.id,
        ancestorIds: record?.ancestorIds || {},
        generations: config.generations || 3
      });
      const rendererOptions = customization?.rendererOptions
        ? customization.rendererOptions(config, deps.formatDate)
        : { mode: "private-herd", formatDate: deps.formatDate };
      const documentContext = deps.getPedigreeDocumentContext(config) || {};
      return renderer.render({
        graph,
        ...rendererOptions,
        branding: documentContext.branding || null
      });
    }

    function openAnimalDetail(id) {
      const state = stateNow();
      const animal = (state.animals || []).find((item) => item.id === id);
      if (!animal) return false;
      const health = (state.health || []).filter((record) => record.animalId === id).sort((a, b) => (b.date || "").localeCompare(a.date || ""));
      const breedings = (state.breedings || []).filter((record) => record.femaleId === id || record.maleId === id);
      const pedigreeImports = (state.pedigrees || []).filter((record) => record.subjectAnimalId === id);
      const isCanine = root.HerdHarborCanineIdentity?.isDog(animal);
      const canineInfo = isCanine ? root.HerdHarborCanineIdentity.normalize(animal.canine) : null;
      const preferredCanineRegistration = isCanine ? root.HerdHarborCanineIdentity.preferredRegistration(animal) : null;

      deps.openModal(animal.name, `
        <div class="animal-detail-hero">
          <div class="animal-detail-photo ${animal.photoData ? "has-photo" : ""}">${deps.animalVisualHtml(animal)}</div>
          <div>
            <p class="eyebrow">${esc(animal.species || "Animal")} profile</p>
            <h2 style="margin-bottom:5px">${esc(animal.name)}</h2>
            <p class="muted">${esc([animal.earTagNumber ? `Ear tag ${animal.earTagNumber}` : animal.tag || animal.tattoo, animal.earTagColor, animal.breed, animal.color].filter(Boolean).join(" · ") || "No additional identity details")}</p>
            ${animal.ownershipScope === "external_reference" ? '<p class="muted"><strong>External pedigree reference only · not owned by this account</strong></p>' : ""}
          </div>
        </div>
        <div class="detail-grid">
          ${deps.detailField("Species", animal.species)}
          ${deps.detailField("Sire evidence", root.HerdHarborPedigreeEngine?.sireLabel?.(animal, deps.getState().animals.find(a=>a.id===animal.sireId) || null) || "Unresolved parentage")}
          ${deps.detailField("Breed", animal.breed)}
          ${deps.detailField("Sex", animal.sex)}
          ${deps.detailField("Tag", animal.tag)}
          ${String(animal.species || "").toLowerCase() === "cattle" ? deps.detailField("Ear tag number", animal.earTagNumber) : ""}
          ${String(animal.species || "").toLowerCase() === "cattle" ? deps.detailField("Ear tag color", animal.earTagColor) : ""}
          ${deps.detailField("Tattoo / ear number", animal.tattoo)}
          ${deps.detailField("Registration", isCanine && preferredCanineRegistration
             ? [preferredCanineRegistration.registry,preferredCanineRegistration.number].filter(Boolean).join(" ")
             : animal.registrationNumber)}
          ${deps.detailField("Breeder", animal.breeder)}
          ${deps.detailField("Born", deps.formatDate(animal.dob))}
          ${deps.detailField("Age", deps.ageText(animal.dob))}
          ${deps.detailField("Location", animal.location)}
          ${deps.detailField("Status", animal.status)}
          ${deps.detailField("Asking price", animal.askingPrice ? deps.formatMoney(animal.askingPrice) : "—")}
        </div>
        ${isCanine ? '<h3 style="margin-top:22px">Canine identity and pedigree</h3><p class="muted">Breeder-maintained; not independently registry verified.</p>'+
           '<p><strong>Registered name:</strong> '+esc(canineInfo.registeredName || animal.name)+'</p>'+
           '<p><strong>Titles:</strong> '+esc(canineInfo.titles.map(item=>item.abbreviation).join(" ") || "None recorded")+'</p>'+
           '<p><strong>Registrations:</strong> '+esc(canineInfo.registrations.map(item=>[item.registry,item.number].filter(Boolean).join(" ")).join(" · ") || "None recorded")+'</p>'
           : '<h3 style="margin-top:22px">Pedigree preview</h3>'+
           pedigreeRecordPreviewHtml(animal, pedigreeImports.slice().sort((left, right) => String(right.importedAt || "").localeCompare(String(left.importedAt || "")))[0] || null)+
           (root.HerdHarborAnimalDocuments?.centerHtml?.({animalName:animal.name,pedigreeCount:pedigreeImports.length}) || "")}
        <h3 style="margin-top:22px">Notes</h3>
        <p class="muted">${esc(animal.notes || "No notes recorded.")}</p>
        <h3 style="margin-top:22px">Record summary</h3>
        <p class="muted">${health.length} health record${health.length === 1 ? "" : "s"} · ${breedings.length} breeding record${breedings.length === 1 ? "" : "s"} · ${pedigreeImports.length} pedigree import${pedigreeImports.length === 1 ? "" : "s"}</p>
        <div class="modal-actions">
          <button class="button button-ghost" id="detail-close">Close</button>
          <button class="button button-ghost" id="detail-analytics">View analytics</button>
          <button class="button button-ghost" id="detail-print-qr">Print QR card</button>
          ${isCanine ?
            '<button class="button button-ghost" id="detail-print-canine">Print Dog Pedigree</button>' +
            '<button class="button button-primary" id="detail-dog-genetics">Dog genetics &amp; pair prediction</button>' +
            (String(animal.sex || "").toLowerCase() === "female" ? '<button class="button button-primary" id="detail-canine-repro">Heat cycles & breeding</button>' : '') :
            '<button class="button button-ghost" id="detail-import-pedigree">Build / import pedigree</button>' +
            '<button class="button button-ghost" id="detail-birth-certificate">Create Birth Certificate</button>' +
            '<button class="button button-ghost" id="detail-compare-pedigree">Linebreeding Coefficient</button>'}
          ${globalThis.HerdHarborFelineIdentity203?.isCat(animal) && String(animal.sex||"").toLowerCase()==="female" ?
            '<button class="button button-primary" id="detail-feline-repro">Cat heat & mating</button>' : ""}
          ${globalThis.HerdHarborCavyIdentity203?.isCavy(animal) && String(animal.sex||"").toLowerCase()==="female" ?
            '<button class="button button-primary" id="detail-cavy-repro">Cavy mating & exposure</button>' : ""}
          ${globalThis.HerdHarborFelineIdentity203?.isCat(animal)?'<button class="button button-ghost" id="detail-print-feline">Print Cat Pedigree</button><button class="button button-primary" id="detail-cat-genetics">Cat genetics &amp; pair prediction</button>':""}
          ${globalThis.HerdHarborCavyIdentity203?.isCavy(animal)?'<button class="button button-ghost" id="detail-print-cavy">Print Cavy Pedigree</button>':""}
          ${globalThis.HerdHarborCavyIdentity203?.isCavy(animal)?'<button class="button button-primary" id="detail-cavy-genetics">Cavy genetics &amp; pair prediction</button>':""}
          <button class="button button-primary" id="detail-edit">Edit animal</button>
        </div>
      `, `${animal.species || "Animal"} record`);

      // Optional feature modules may fail to initialize after an interrupted update.
      // Never leave a visible action silently inert when its module is missing.
      const launchAnimalFeature = (moduleApi, name) => {
        if (typeof moduleApi?.openForAnimal !== "function") {
          deps.toast(`${name} is unavailable. Reload HerdHarbor and try again.`, "error");
          return false;
        }
        try {
          const result = moduleApi.openForAnimal(id);
          if (result === false) {
            deps.toast(`${name} could not open for this animal. Check the animal details and try again.`, "error");
            return false;
          }
          return true;
        } catch (error) {
          root.HerdHarborMonitoring?.captureError?.(error, { module: "animal_profile", action: "open_feature", feature: name });
          deps.toast(`${name} failed to open. Reload HerdHarbor and try again.`, "error");
          return false;
        }
      };
      $("#detail-close")?.addEventListener("click", deps.closeModal);
      $("#detail-analytics")?.addEventListener("click", () => {
        if (typeof root.HerdHarborAnalytics?.openAnimal !== "function") {
          deps.toast("Animal analytics is unavailable. Reload HerdHarbor and try again.", "error");
          return;
        }
        try {
          const opened = root.HerdHarborAnalytics.openAnimal(id);
          if (opened === false) {
            deps.toast("Animal analytics could not open for this record.", "error");
            return;
          }
          deps.closeModal();
          deps.navigate("analytics");
        } catch (error) {
          deps.toast("Animal analytics failed to open. Reload HerdHarbor and try again.", "error");
        }
      });
      if (!isCanine) root.HerdHarborAnimalDocuments?.bindCenter?.(
        document.querySelector("[data-hh-animal-documents]"),
        {
          openPedigree: () => deps.openPrintPedigreeForm(id),
          openBirthCertificate: () => deps.openBirthCertificateForm(id),
          openNewOwnerPackage: () => deps.openNewOwnerPackageForm(id)
        }
      );
      $("#detail-print-qr")?.addEventListener("click", (event) => openAnimalQrCardForm(id, event.currentTarget));
      $("#detail-print-canine")?.addEventListener("click", () => launchAnimalFeature(root.HerdHarborCaninePedigreePrint, "Dog pedigree printing"));
      $("#detail-dog-genetics")?.addEventListener("click", () => launchAnimalFeature(root.HerdHarborCanineGenetics, "Dog genetics"));
      $("#detail-print-feline")?.addEventListener("click", () => deps.openPrintPedigreeForm(id));
      $("#detail-cat-genetics")?.addEventListener("click", () => launchAnimalFeature(root.HerdHarborFelineGenetics, "Cat genetics"));
      $("#detail-print-cavy")?.addEventListener("click", () => deps.openPrintPedigreeForm(id));
      $("#detail-canine-repro")?.addEventListener("click", () => launchAnimalFeature(root.HerdHarborCanineReproductiveWorkspace, "Dog breeding"));
      $("#detail-feline-repro")?.addEventListener("click", () => launchAnimalFeature(root.HerdHarborFelineReproduction203, "Cat breeding"));
      $("#detail-cavy-repro")?.addEventListener("click", () => launchAnimalFeature(root.HerdHarborCavyReproduction203, "Cavy breeding"));
      $("#detail-cavy-genetics")?.addEventListener("click", () => launchAnimalFeature(root.HerdHarborCavyGenetics, "Cavy genetics"));
      $("#detail-import-pedigree")?.addEventListener("click", () => deps.openPedigreeImport(id));
      $("#detail-birth-certificate")?.addEventListener("click", () => deps.openBirthCertificateForm(id));
      $("#detail-compare-pedigree")?.addEventListener("click", () => {
        const intelligence = window.HerdHarborBreedingIntelligence;
        if (typeof intelligence?.openLinebreedingCoefficient === "function") {
          intelligence.openLinebreedingCoefficient(id);
          return;
        }
        if (typeof intelligence?.openRelationshipComparison === "function") {
          intelligence.openRelationshipComparison(id);
          return;
        }
        deps.toast("Breeding Intelligence is still loading. Try again.", "error");
      });
      $("#detail-edit")?.addEventListener("click", () => openAnimalForm(id));
      return true;
    }

    function animalDeepLink(animalId) {
      const location = root.location || {};
      const base = location.hostname === "app.herdharbor.com"
        ? new URL(String(location.origin || "") + String(location.pathname || "/"))
        : new URL("https://app.herdharbor.com/");
      base.searchParams.set("animal", animalId);
      return base.toString();
    }

    function animalQrSvg(animalId) {
      if (typeof root.qrcode !== "function") throw new Error("The QR card tool did not load. Close and reopen HerdHarbor, then try again.");
      const code = root.qrcode(0, "M");
      code.addData(animalDeepLink(animalId));
      code.make();
      return code.createSvgTag({ cellSize: 4, margin: 4, scalable: true });
    }

    function qrCardCandidates() {
      return filterAnimals(animalsNow().filter((animal) => !["Deceased", "Ancestor Only"].includes(animal.status)));
    }

    async function openAnimalQrCardForm(animalId = "", triggerButton = null) {
      if (qrToolActionPending) return false;
      let candidates = animalId
        ? animalsNow().filter((animal) => animal.id === animalId)
        : qrCardCandidates();
      if (!candidates.length) {
        deps.toast("No animals are available for QR cards with the current filters.", "error");
        return false;
      }

      qrToolActionPending = true;
      const originalTriggerText = triggerButton?.textContent || "";
      if (triggerButton) {
        triggerButton.disabled = true;
        triggerButton.textContent = "Loading QR…";
      }
      try {
        await deps.ensureQrToolsReady();
      } catch (error) {
        deps.toast(error.message || "The QR card tool could not be loaded.", "error");
        return false;
      } finally {
        qrToolActionPending = false;
        if (triggerButton) {
          triggerButton.disabled = false;
          triggerButton.textContent = originalTriggerText;
        }
      }

      candidates = animalId
        ? animalsNow().filter((animal) => animal.id === animalId)
        : qrCardCandidates();
      if (!candidates.length) {
        deps.toast("No animals are available for QR cards with the current filters.", "error");
        return false;
      }

      deps.openModal("Print QR animal cards", `
        <form id="animal-qr-form">
          <div class="form-grid two">
            ${deps.selectField("Card layout", "layout", ["Animal card", "Cage / pen card"], "Animal card", true)}
            <label>Animals selected
              <strong id="qr-selected-count">${animalId ? 1 : candidates.length}</strong>
              <small class="muted">Each code opens the matching animal in the signed-in farm account.</small>
            </label>
          </div>
          <div class="sale-animal-picker">
            ${candidates.map((animal) => `
              <label class="sale-animal-choice">
                <input type="checkbox" data-qr-animal value="${animal.id}" checked>
                <span><strong>${esc(animal.name || "Unnamed animal")}</strong><small>${esc([animal.earTagNumber || animal.tag || animal.tattoo, animal.earTagColor, animal.location, animal.status].filter(Boolean).join(" · ") || animal.species || "Animal")}</small></span>
              </label>`).join("")}
          </div>
          <p class="budget-note">A phone camera can scan the printed code. HerdHarbor will ask the user to sign in before showing private farm records.</p>
          <div class="modal-actions">
            <button type="button" class="button button-ghost" id="cancel-modal">Cancel</button>
            <button type="submit" class="button button-primary">Print selected cards</button>
          </div>
        </form>
      `, "QR animal, cage, and pen cards");
      $(".modal")?.classList.add("modal-wide");
      const updateCount = () => {
        const count = $$('[data-qr-animal]:checked', $("#animal-qr-form")).length;
        const node = $("#qr-selected-count");
        if (node) node.textContent = String(count);
      };
      $$('[data-qr-animal]', $("#animal-qr-form")).forEach((box) => box.addEventListener("change", updateCount));
      $("#cancel-modal")?.addEventListener("click", deps.closeModal);
      $("#animal-qr-form")?.addEventListener("submit", (event) => {
        event.preventDefault();
        const ids = $$('[data-qr-animal]:checked', event.currentTarget).map((box) => box.value);
        if (!ids.length) {
          deps.toast("Choose at least one animal.", "error");
          return;
        }
        try {
          printAnimalQrCards(ids, new FormData(event.currentTarget).get("layout"));
        } catch (error) {
          deps.toast(error.message || "The QR cards could not be created.", "error");
        }
      });
      return true;
    }

    function printAnimalQrCards(animalIds, layout = "Animal card") {
      const state = stateNow();
      const animals = animalIds.map((id) => (state.animals || []).find((animal) => animal.id === id)).filter(Boolean);
      if (!animals.length) return false;
      const popup = root.open?.("", "_blank");
      if (!popup) {
        deps.toast("Allow pop-ups for HerdHarbor to print QR cards.", "error");
        return false;
      }
      popup.opener = null;
      const operationName = state.profile?.operationName || "HerdHarbor";
      const cageLayout = layout === "Cage / pen card";
      popup.document.write(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(operationName)} QR Cards</title><style>
        @page{size:letter;margin:.35in}*{box-sizing:border-box}body{margin:0;color:#142638;background:#fff;font:12px/1.35 Arial,sans-serif}.cards{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.18in}.card{display:grid;grid-template-columns:1.35in 1fr;gap:.16in;min-height:2.25in;padding:.18in;border:2px solid #0d2540;border-radius:12px;break-inside:avoid;page-break-inside:avoid}.qr{display:grid;place-items:center}.qr svg{width:1.3in;height:1.3in}.copy{min-width:0}.eyebrow{margin:0;color:#2e7d7b;font-size:9px;font-weight:800;letter-spacing:.08em;text-transform:uppercase}h1{margin:3px 0 5px;font-size:20px;line-height:1.05}.location{margin:0 0 7px;padding:6px 8px;color:#fff;background:#0d2540;border-radius:6px;font-size:14px;font-weight:800}.meta{margin:3px 0;color:#455764}.scan{grid-column:1/-1;margin:0;padding-top:5px;border-top:1px solid #ccd5dc;color:#5f6d78;font-size:8px;overflow-wrap:anywhere}.cage{grid-template-columns:1.1in 1fr;min-height:1.75in}.cage .qr svg{width:1.05in;height:1.05in}.cage h1{font-size:17px}@media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}@media(max-width:700px){.cards{grid-template-columns:1fr}}
      </style></head><body><main class="cards">${animals.map((animal) => `
        <article class="card ${cageLayout ? "cage" : ""}">
          <div class="qr">${animalQrSvg(animal.id)}</div>
          <div class="copy"><p class="eyebrow">${esc(operationName)} · ${cageLayout ? "Cage / pen" : "Animal"}</p><h1>${esc(animal.name || "Unnamed animal")}</h1>
            ${cageLayout ? `<p class="location">${esc(animal.location || "Location not recorded")}</p>` : ""}
            <p class="meta"><strong>${esc(animal.earTagNumber || animal.tag || animal.tattoo || "No ID recorded")}</strong> · ${esc([animal.earTagColor, animal.species || "Animal", animal.breed || "Breed not recorded"].filter(Boolean).join(" · "))}</p>
            <p class="meta">${esc([animal.sex, animal.dob ? deps.formatDate(animal.dob) : "", animal.status].filter(Boolean).join(" · "))}</p></div>
          <p class="scan">Scan to open this private HerdHarbor animal record: ${esc(animalDeepLink(animal.id))}</p>
        </article>`).join("")}</main><script>window.addEventListener('load',()=>setTimeout(()=>window.print(),120));<\/script></body></html>`);
      popup.document.close();
      deps.recordActivity(`Opened ${animals.length} printable QR card${animals.length === 1 ? "" : "s"}.`, "animal");
      return true;
    }

    function openEditor(animalId) {
      const id = String(animalId || "").trim();
      if (!id || !animalsNow().some((animal) => String(animal.id) === id)) return false;
      openAnimalForm(id);
      return true;
    }

    function openPedigreePrint(animalId) {
      const id = String(animalId || "").trim();
      if (!id || !animalsNow().some((animal) => String(animal.id) === id)) return false;
      deps.openPrintPedigreeForm(id);
      return true;
    }

    return Object.freeze({
      VERSION,
      renderAnimals,
      renderAnimalResults,
      openAnimalForm,
      openAnimalDetail,
      openAnimalQrCardForm,
      pedigreeRecordPreviewHtml,
      openEditor,
      openPedigreePrint,
      filterAnimals,
      rememberListScroll,
      getFilterState: () => ({ ...animalView })
    });
  }

  return Object.freeze({ VERSION, DEFAULT_VIEW, create });
});

(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.HerdHarborDirectTransferCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const PAYLOAD_TYPE = "herdharbor-direct-animal-transfer";
  const PAYLOAD_VERSION = 1;
  const MAX_ANIMAL_RECORDS = 100;
  const MAX_SUBJECTS = 25;
  const ACTIVE_STATUSES = new Set(["active", "breeding"]);
  const DEFAULT_TRANSFER_CATEGORIES = Object.freeze({ identity: true, pedigree: true, genetics: true, ownershipHistory: true });

  const clone = (value) => value == null ? value : JSON.parse(JSON.stringify(value));
  const clean = (value, max = 240) => String(value == null ? "" : value).trim().replace(/\s+/g, " ").slice(0, max);
  const norm = (value) => clean(value).toLowerCase();

  function stableKey(value) {
    const source = clean(value, 180) || "transfer";
    let hash = 2166136261;
    for (let index = 0; index < source.length; index += 1) {
      hash ^= source.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    const readable = source.replace(/[^a-z0-9_-]/gi, "").slice(0, 24) || "transfer";
    return `${readable}_${(hash >>> 0).toString(36)}`;
  }

  function sanitizeOwnershipHistory(history) {
    return (Array.isArray(history) ? history : [])
      .slice(-25)
      .map((row) => ({
        type: clean(row?.type, 32) || "transfer",
        date: clean(row?.date || row?.at, 32),
        transferId: clean(row?.transferId, 120),
        sourceSaleNumber: clean(row?.sourceSaleNumber, 120),
        from: clean(row?.from, 160),
        to: clean(row?.to, 160)
      }))
      .filter((row) => row.date || row.transferId || row.from || row.to);
  }

  function sanitizeGenetics(input) {
    if (!input || typeof input !== "object" || Array.isArray(input)) return null;
    const genetics = input;
    const loci = {};
    if (genetics.loci && typeof genetics.loci === "object" && !Array.isArray(genetics.loci)) {
      Object.entries(genetics.loci).slice(0, 80).forEach(([locus, raw]) => {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
        const alleles = Array.isArray(raw.alleles)
          ? raw.alleles.slice(0, 2).map((value) => clean(value, 32) || "_")
          : [];
        loci[clean(locus, 32)] = {
          alleles,
          status: clean(raw.status, 40),
          source: clean(raw.source, 80),
          confidence: Number.isFinite(raw.confidence) ? Math.max(0, Math.min(1, Number(raw.confidence))) : null,
          value: typeof raw.value === "string" || typeof raw.value === "number" || typeof raw.value === "boolean" ? raw.value : "",
          scientificStatus: clean(raw.scientificStatus, 80),
          predictionModel: clean(raw.predictionModel, 80)
        };
      });
    }
    const phenotype = genetics.phenotype && typeof genetics.phenotype === "object" ? genetics.phenotype : {};
    const registry = genetics.registry && typeof genetics.registry === "object" ? genetics.registry : {};
    const additionalTraits = (Array.isArray(genetics.additionalTraits) ? genetics.additionalTraits : [])
      .slice(0, 40)
      .map((row) => typeof row === "string"
        ? { label: clean(row, 120), status: "", source: "" }
        : {
            label: clean(row?.label || row?.name, 120),
            status: clean(row?.status, 40),
            source: clean(row?.source, 80),
            value: typeof row?.value === "string" || typeof row?.value === "number" || typeof row?.value === "boolean" ? row.value : ""
          })
      .filter((row) => row.label);
    return {
      schemaVersion: Number.isFinite(Number(genetics.schemaVersion)) ? Number(genetics.schemaVersion) : null,
      geneticsContractVersion: clean(genetics.geneticsContractVersion, 40),
      engineVersion: clean(genetics.engineVersion, 40),
      engineBuild: clean(genetics.engineBuild, 40),
      species: clean(genetics.species, 80),
      breedProfileId: clean(genetics.breedProfileId, 120),
      phenotype: {
        recorded: clean(phenotype.recorded || phenotype.recordedColor, 160),
        canonicalId: clean(phenotype.canonicalId, 120),
        canonical: clean(phenotype.canonical, 160),
        family: clean(phenotype.family, 120),
        breedTerm: clean(phenotype.breedTerm, 160),
        confidence: Number.isFinite(phenotype.confidence) ? Math.max(0, Math.min(1, Number(phenotype.confidence))) : null
      },
      loci,
      additionalTraits,
      registry: {
        authority: clean(registry.authority, 80),
        version: clean(registry.version, 80)
      },
      updatedAt: clean(genetics.updatedAt, 40) || null
    };
  }

  function normalizeTransferCategories(input = {}) {
    return Object.freeze({
      identity: true,
      pedigree: true,
      genetics: input?.genetics !== false,
      ownershipHistory: input?.ownershipHistory !== false
    });
  }

  function transferableAnimal(animal, categories = DEFAULT_TRANSFER_CATEGORIES) {
    if (!animal || typeof animal !== "object") return null;
    const parent = animal.canineParentage || {};
    const evidence = animal.paternityEvidence || {};
    const candidates = Array.isArray(animal.potentialSireIds) ? animal.potentialSireIds : [];
    const reference = clean(evidence.reference || evidence.evidenceRef, 500);
    const ref = parent.sireRef || {};
    return {
      id: clean(animal.id, 160),
      name: clean(animal.name, 160),
      tag: clean(animal.tag, 120),
      earTagNumber: clean(animal.earTagNumber, 120),
      earTagColor: clean(animal.earTagColor, 80),
      tattoo: clean(animal.tattoo, 120),
      registrationNumber: clean(animal.registrationNumber, 160),
      breeder: clean(animal.breeder, 160),
      species: clean(animal.species, 100),
      breed: clean(animal.breed, 160),
      sex: clean(animal.sex, 40) || "Unknown",
      dob: clean(animal.dob, 32),
      color: clean(animal.color, 160),
      variety: clean(animal.variety, 160),
      sireId: clean(animal.sireId, 160),
      damId: clean(animal.damId, 160),
      paternityStatus: clean(animal.paternityStatus, 80),
      potentialSireIds: [...new Set(candidates.map(id => clean(id, 160)).filter(Boolean))],
      parentageEvidenceRef: clean(animal.parentageEvidenceRef, 500),
      paternityEvidence: reference ? { reference, basis: clean(evidence.basis, 80), recordedAt: clean(evidence.recordedAt, 40) } : null,
      birthRecorded: Boolean(animal.sourceBirthId || animal.birthRecorded || animal.birthProvenance),
      externalStudId: clean(animal.externalStudId, 160),
      canineParentage: animal.canineParentage ? {
        status: clean(parent.status, 80), damId: clean(parent.damId, 160),
        sireRef: { type: clean(ref.type, 40), id: clean(ref.id, 160) },
        evidenceNote: clean(parent.evidenceNote, 2000)
      } : null,
      genetics: categories.genetics ? sanitizeGenetics(animal.genetics) : null,
      ownershipHistory: categories.ownershipHistory ? sanitizeOwnershipHistory(animal.ownershipHistory) : []
    };
  }

  function transferAnimalsForSale(state, sale, categories = DEFAULT_TRANSFER_CATEGORIES) {
    const animals = Array.isArray(state?.animals) ? state.animals : [];
    const items = Array.isArray(sale?.items) ? sale.items : [];
    const subjectIds = new Set(items.map((item) => clean(item?.animalId, 160)).filter(Boolean));
    const included = new Set(subjectIds);
    let frontier = [...subjectIds];
    for (let depth = 0; depth < 3; depth += 1) {
      const next = [];
      frontier.forEach((animalId) => {
        const animal = animals.find((record) => String(record?.id) === String(animalId));
        [animal?.sireId, animal?.damId, ...(Array.isArray(animal?.potentialSireIds) ? animal.potentialSireIds : [])].forEach((parentIdRaw) => {
          const parentId = clean(parentIdRaw, 160);
          if (!parentId || included.has(parentId)) return;
          if (!animals.some((record) => String(record?.id) === String(parentId))) return;
          included.add(parentId);
          next.push(parentId);
        });
      });
      frontier = next;
    }
    return {
      subjectIds: [...subjectIds],
      animals: [...included]
        .map((id) => animals.find((record) => String(record?.id) === String(id)))
        .filter(Boolean)
        .map((animal) => transferableAnimal(animal, categories))
        .filter(Boolean)
    };
  }

  function buildTransferPayload(state, saleId, senderIdentity = {}) {
    const sales = Array.isArray(state?.sales) ? state.sales : [];
    const customers = Array.isArray(state?.customers) ? state.customers : [];
    const sale = sales.find((record) => String(record?.id) === String(saleId));
    if (!sale) throw new Error("That sale could not be found.");
    if (norm(sale.status) !== "completed") throw new Error("Complete the sale before sending an account-to-account animal transfer.");
    const customer = customers.find((record) => String(record?.id) === String(sale.customerId)) || {};
    const transferId = clean(sale.transferNumber || sale.saleNumber, 120);
    if (!transferId) throw new Error("The completed sale is missing a transfer number.");
    const categories = normalizeTransferCategories(senderIdentity.transferCategories);
    const transfer = transferAnimalsForSale(state, sale, categories);
    if (!transfer.subjectIds.length) throw new Error("The sale does not contain an animal to transfer.");
    if (transfer.subjectIds.length > MAX_SUBJECTS || transfer.animals.length > MAX_ANIMAL_RECORDS) {
      throw new Error("This sale contains too many animal records for a single direct transfer.");
    }
    const profile = state?.profile && typeof state.profile === "object" ? state.profile : {};
    return {
      app: "HerdHarbor",
      type: PAYLOAD_TYPE,
      payloadVersion: PAYLOAD_VERSION,
      transferId,
      exportedAt: new Date().toISOString(),
      sender: {
        operationName: clean(senderIdentity.operationName || profile.operationName, 160),
        ownerName: clean(senderIdentity.ownerName || profile.ownerName, 160),
        memberCode: clean(senderIdentity.memberCode, 64)
      },
      recipient: {
        name: clean(customer.name, 160)
      },
      sale: {
        saleNumber: clean(sale.saleNumber, 120),
        saleDate: clean(sale.saleDate, 32),
        transferNumber: transferId
      },
      categories,
      subjectIds: transfer.subjectIds,
      animals: transfer.animals
    };
  }

  function validatePayload(payload, fileImport = false) {
    if (!payload || typeof payload !== "object") return { valid: false, error: "Transfer payload is missing." };
    if (payload.type !== PAYLOAD_TYPE || Number(payload.payloadVersion) !== PAYLOAD_VERSION) {
      return { valid: false, error: "This is not a supported HerdHarbor direct animal transfer." };
    }
    if (!clean(payload.transferId, 120)) return { valid: false, error: "Transfer ID is missing." };
    if (!Array.isArray(payload.subjectIds) || !payload.subjectIds.length || payload.subjectIds.length > (fileImport ? MAX_ANIMAL_RECORDS : MAX_SUBJECTS)) {
      return { valid: false, error: "The transfer has an invalid subject-animal list." };
    }
    if (!Array.isArray(payload.animals) || !payload.animals.length || payload.animals.length > MAX_ANIMAL_RECORDS) {
      return { valid: false, error: "The transfer has an invalid pedigree-animal list." };
    }
    const ids = payload.animals.map((animal) => clean(animal?.id, 160));
    if (ids.some((id) => !id) || new Set(ids).size !== ids.length) return { valid: false, error: "The transfer contains invalid or duplicate animal IDs." };
    if (new Set(payload.subjectIds.map(id => clean(id,160))).size !== payload.subjectIds.length)
      return { valid: false, error: "Duplicate subject animal." };
    const idSet = new Set(ids);
    if (payload.subjectIds.some((id) => !idSet.has(clean(id, 160)))) return { valid: false, error: "A transferred animal is missing from the pedigree payload." };
    return { valid: true };
  }

  function transferMatch(animals, incoming, isSubject = false) {
    const records = Array.isArray(animals) ? animals : [];
    const sourceSpecies = norm(incoming?.species);
    const sameSpecies = record => sourceSpecies && norm(record?.species) === sourceSpecies;
    const registration = norm(incoming?.registrationNumber);
    if (registration) {
      const matches = records.filter(record => norm(record?.registrationNumber) === registration &&
        (!norm(record.species) || sameSpecies(record)));
      if (matches.length > 1) throw new Error("Ambiguous registration. Review the pedigree before accepting.");
      if (matches.length === 1) return matches[0];
    }
    // Local tags are not globally unique. Only reuse a unique compatible
    // ancestor identity, never promote or overwrite an unrelated owned animal.
    if (isSubject || !sourceSpecies) return null;
    const identifiers = ["tattoo", "tag", "earTagNumber"];
    const matches = records.filter(record => sameSpecies(record) &&
      norm(record.status) === "ancestor only" &&
      identifiers.some(field => norm(incoming[field]) && norm(record[field]) === norm(incoming[field])) &&
      !["registrationNumber","tattoo","tag","earTagNumber","dob","breed","breeder"].some(field =>
        norm(incoming[field]) && norm(record[field]) && norm(incoming[field]) !== norm(record[field])) &&
      (!norm(incoming.sex) || !norm(record.sex) || [norm(incoming.sex),norm(record.sex)].includes("unknown") ||
        norm(incoming.sex) === norm(record.sex)));
    return matches.length === 1 ? matches[0] : null;
  }

  function mergeMissingIdentity(target, source) {
    const fields = ["name", "tag", "earTagNumber", "earTagColor", "tattoo", "registrationNumber", "breeder", "species", "breed", "sex", "dob", "color", "variety"];
    fields.forEach((field) => {
      if (!clean(target?.[field], 1000) && clean(source?.[field], 1000)) target[field] = source[field];
    });
    if (!target.genetics && source.genetics) target.genetics = clone(source.genetics);
  }

  function applyIncomingTransfer(inputState, payload, options = {}) {
    const checked = validatePayload(payload, options.fileImport === true);
    if (!checked.valid) throw new Error(checked.error);
    const state = clone(inputState && typeof inputState === "object" ? inputState : {});
    state.animals = Array.isArray(state.animals) ? state.animals : [];
    state.transfers = Array.isArray(state.transfers) ? state.transfers : [];
    const transferId = clean(payload.transferId, 120);
    const serverId = clean(options.serverTransferId, 160);
    const existingTransfer = state.transfers.find(record => norm(record?.direction) === "received" &&
      (serverId && record.serverTransferId ? record.serverTransferId === serverId :
        String(record.sourceTransferId || record.transferId) === transferId));
    if (existingTransfer) {
      return {
        state,
        alreadyImported: true,
        subjectAnimalIds: Array.isArray(existingTransfer.animalIds) ? existingTransfer.animalIds : []
      };
    }

    const transferKey = options.fileImport ? options.fileKey : serverId ? stableKey(serverId) : stableKey(transferId);
    const subjectIds = payload.subjectIds.map((id) => clean(id, 160));
    const subjectSet = new Set(subjectIds);
    const idMap = new Map();
    const matchedIds = new Map();
    payload.animals.forEach((source, index) => {
      const existing = transferMatch(state.animals, source, subjectSet.has(clean(source.id,160)));
      if (existing) matchedIds.set(clean(source.id,160), existing.id);
      if (existing && (subjectSet.has(source.id) && norm(existing.status) !== "ancestor only" ||
          existing.dob && source.dob && existing.dob !== source.dob ||
          existing.sex && source.sex && ![norm(source.sex), "unknown"].includes(norm(existing.sex)) && norm(source.sex) !== "unknown")) {
        throw new Error("A registration matches an existing animal. Review the identity before accepting.");
      }
      idMap.set(clean(source.id, 160), existing?.id || `animal_received_${transferKey}_${String(index + 1).padStart(3, "0")}`);
    });

    if (new Set(idMap.values()).size !== idMap.size) throw new Error("Conflicting pedigree identities.");
    const now = new Date().toISOString();
    const senderName = clean(payload.sender?.operationName || payload.sender?.ownerName || options.senderDisplayName, 160) || "HerdHarbor member";
    const recipientName = clean(options.recipientDisplayName, 160);
    const saleDate = clean(payload.sale?.saleDate, 32);
    const sourceSaleNumber = clean(payload.sale?.saleNumber, 120);
    const addedIds = [];

    payload.animals.forEach((source) => {
      const sourceId = clean(source.id, 160);
      const mappedId = idMap.get(sourceId);
      const isSubject = subjectSet.has(sourceId);
      const mappedSire = idMap.get(clean(source.sireId, 160)) || "";
      const mappedDam = idMap.get(clean(source.damId, 160)) || "";
      const safe = transferableAnimal(source, normalizeTransferCategories(payload.categories));
      const map = id => idMap.get(clean(id, 160)) || "";
      const candidates = safe.potentialSireIds.map(id =>
        id === "unknown" || id.startsWith("external:") ? id : map(id)).filter(Boolean);
      const parent = safe.canineParentage;
      if (parent) {
        parent.damId = map(parent.damId);
        const ref = parent.sireRef;
        if (ref.type === "external_stud") {
          const stud = payload.animals.find(row => row.id === source.sireId);
          ref.id = ref.id && ref.id === stud?.externalStudId && mappedSire ? "external_" + mappedSire : "";
        } else ref.id = ref.type === "owned_dog" ? map(ref.id) : "";
      }
      const supported = ["unknown","unresolved","unresolved-multiple-sires","disputed","recorded-unverified","breeder-attributed","dna-confirmed"];
      let status = safe.paternityStatus;
      if (!supported.includes(status)) {
        // Rabbits historically record a biological sire with a normal sireId,
        // not an explicit DNA/attribution status. Preserve that convention
        // without upgrading ambiguous or explicitly uncertain evidence.
        const knownRabbit = norm(safe.species) === "rabbit" && !status && !parent &&
          mappedSire && (!candidates.length || (candidates.length === 1 && candidates[0] === mappedSire));
        status = knownRabbit || (!status && parent) ? "" : mappedSire ? "recorded-unverified" : "unknown";
      }
      if ((["dna-confirmed","breeder-attributed"].includes(status) &&
          (!mappedSire || !(safe.paternityEvidence?.reference || safe.parentageEvidenceRef))) ||
          (safe.potentialSireIds.length !== candidates.length && status !== "disputed")) status = "unresolved";
      const lineage = {
        paternityStatus: status, potentialSireIds: candidates, canineParentage: parent,
        parentageEvidenceRef: safe.parentageEvidenceRef, paternityEvidence: safe.paternityEvidence,
        ...(safe.birthRecorded ? {birthProvenance: {transferId: serverId || transferId, birthDate: safe.dob}} : {})
      };
      let animal = state.animals.find((record) => String(record?.id) === String(mappedId));
      if (animal) {
        if (matchedIds.get(sourceId) !== animal.id)
          throw new Error("Transfer identifier collision. No records changed.");
        if (isSubject && ((animal.sireId && animal.sireId !== mappedSire) ||
            (animal.damId && animal.damId !== mappedDam) || animal.paternityStatus || animal.canineParentage))
          throw new Error("Review conflicting parentage on the existing animal before accepting.");
        if (isSubject || (!animal.sireId && !animal.paternityStatus && !animal.canineParentage))
          Object.assign(animal, lineage);
        mergeMissingIdentity(animal, safe);
        if (!animal.sireId && mappedSire) animal.sireId = mappedSire;
        if (!animal.damId && mappedDam) animal.damId = mappedDam;
        if (isSubject) animal.status = "Active";
      } else {
        animal = {
          ...safe, ...lineage,
          externalStudId: safe.externalStudId ? "external_" + mappedId : "",
          id: mappedId,
          sireId: mappedSire,
          damId: mappedDam,
          status: isSubject ? "Active" : "Ancestor Only",
          location: "",
          saleRecordId: "",
          sourceBirthId: "",
          notes: isSubject ? `Received through HerdHarbor direct transfer ${transferId}.` : "",
          createdAt: now,
          updatedAt: now
        };
        state.animals.push(animal);
        addedIds.push(mappedId);
      }

      if (isSubject) {
        const history = Array.isArray(animal.ownershipHistory) ? animal.ownershipHistory : [];
        const duplicateHistory = history.some((row) => row.transferId === transferId);
        if (!duplicateHistory) {
          history.push({
            type: "transfer",
            date: saleDate || now,
            transferId,
            sourceSaleNumber,
            from: senderName,
            to: recipientName
          });
        }
        animal.ownershipHistory = history;
        animal.updatedAt = now;
      }
    });

    const subjectAnimalIds = subjectIds.map((id) => idMap.get(id)).filter(Boolean);
    state.transfers.push({
      id: `transfer_received_${transferKey}`,
      direction: "Received",
      channel: options.fileImport ? "File" : "HerdHarbor Direct",
      sourceTransferId: transferId,
      sourceSaleNumber,
      serverTransferId: clean(options.serverTransferId, 160),
      senderName,
      animalIds: subjectAnimalIds,
      createdAt: now,
      acceptedAt: now
    });

    return { state, alreadyImported: false, subjectAnimalIds, addedIds };
  }

  function activeAnimalCount(animals) {
    return (Array.isArray(animals) ? animals : []).filter((animal) => {
      const status = norm(animal?.status || "Active");
      return ACTIVE_STATUSES.has(status);
    }).length;
  }

  return Object.freeze({
    PAYLOAD_TYPE,
    PAYLOAD_VERSION,
    MAX_ANIMAL_RECORDS,
    MAX_SUBJECTS,
    DEFAULT_TRANSFER_CATEGORIES,
    normalizeTransferCategories,
    sanitizeGenetics,
    transferableAnimal,
    transferAnimalsForSale,
    buildTransferPayload,
    validatePayload,
    transferMatch,
    previewIncomingTransfer: applyIncomingTransfer,
    applyIncomingTransfer,
    activeAnimalCount,
    stableKey
  });
});

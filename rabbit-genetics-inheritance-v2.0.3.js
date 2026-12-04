(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.HerdHarborRabbitInheritance = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const VERSION = "2.0.3";
  const SOURCE = "family-inferred";
  const UNKNOWN = "_";
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);
  const id = value => String(value == null ? "" : value).trim();
  const isRabbit = a => /^(rabbit|rabbits)$/i.test(String(a?.species || "").trim());
  const valid = p => Array.isArray(p) && p.length === 2 && p[0] && p[1] && p[0] !== UNKNOWN && p[1] !== UNKNOWN;
  const key = p => Array.isArray(p) ? p.join("\u0000") : "";
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const alleleList = pair => pair.filter(a => a !== UNKNOWN);
  const auto = record => record?.source === SOURCE;
  const stripAuto = animal => {
    const genetics = animal?.genetics || {};
    const loci = { ...(genetics.loci || {}) };
    for (const locus of Object.keys(loci)) if (auto(loci[locus])) delete loci[locus];
    const evidence = Array.isArray(genetics.evidence) ? genetics.evidence.filter(row => !auto(row)) : [];
    const conflicts = Array.isArray(genetics.conflicts) ? genetics.conflicts.filter(row => !auto(row)) : [];
    return { ...animal, genetics: { ...genetics, loci, evidence, conflicts } };
  };
  const unique = pairs => [...new Map((pairs || []).map(p => [key(p), p])).values()];
  const has = (p, allele) => p.includes(allele);
  const ownerKey = animal => id(animal?.ownerId || animal?.userId || animal?.accountId).trim();
  const parentageAllowed = child => {
    const status = id(child?.paternityStatus).trim().toLowerCase();
    if (["unknown", "unresolved", "unresolved-multiple-sires", "recorded-unverified", "disputed"].includes(status)) return false;
    if (!id(child?.sireId).trim() || !id(child?.damId).trim() ||
        id(child?.sireId) === id(child?.damId)) return false;
    const choices = Array.isArray(child?.potentialSireIds)
      ? child.potentialSireIds.filter(Boolean).map(id) : [];
    return !choices.length || (choices.length === 1 && choices[0] === id(child.sireId));
  };
  // Index every recorded edge once. A cycle and all downstream records
  // are excluded from evidence, without recursion or arbitrary depth limits.
  function ancestryOrder(byId) {
    const degree=new Map(), children=new Map();
    for(const [key,a] of byId){
      const parents=[...new Set([id(a.sireId),id(a.damId)].filter(p=>byId.has(p)))];
      degree.set(key,parents.length);
      for(const p of parents){if(!children.has(p))children.set(p,[]);children.get(p).push(key);}
    }
    const ordered=[...degree].filter(([,n])=>n===0).map(([key])=>key);
    for(let i=0;i<ordered.length;i++)for(const child of children.get(ordered[i])||[]){
      const left=degree.get(child)-1;degree.set(child,left);if(left===0)ordered.push(child);
    }
    return {ordered,safe:new Set(ordered)};
  }
  const safeFamily = (child, sire, dam, safe) => {
    if (!child || !sire || !dam || !parentageAllowed(child)) return false;
    if (sire === dam || child === sire || child === dam) return false;
    if (sire.sex && !/^(male|buck)$/i.test(String(sire.sex).trim())) return false;
    if (dam.sex && !/^(female|doe)$/i.test(String(dam.sex).trim())) return false;
    const owners = [child, sire, dam].map(ownerKey);
    if (owners.some(Boolean) && (!owners.every(Boolean) || !owners.every(o => o === owners[0]))) return false;
    return safe.has(id(child.id));
  };

  function reconcile(state, engine) {
    if (!state || !Array.isArray(state.animals) || !engine?.possiblePairsForLocus ||
        !engine?.crossLocus || !(engine?.RABBIT_LOCI || engine?.LOCI) || !engine?.normalizeGenetics) {
      return { changed: 0, conflicts: 0, skipped: true };
    }
    const rabbits = state.animals.filter(isRabbit);
    // Parentage is not trustworthy when an animal ID is empty or duplicated.
    // Never let Map's last-write-wins behavior attach a kit to an arbitrary rabbit.
    const counts = new Map();
    for (const animal of state.animals) {
      const animalId = id(animal?.id);
      if (animalId) counts.set(animalId, (counts.get(animalId) || 0) + 1);
    }
    const uniqueId = animalId => !!animalId && counts.get(animalId) === 1;
    const safeRabbits = rabbits.filter(a => uniqueId(id(a.id)));
    const byId = new Map(safeRabbits.map(a => [id(a.id), a]));
    const graph = ancestryOrder(new Map(state.animals.filter(a=>uniqueId(id(a?.id))).map(a=>[id(a.id),a])));
    const childrenByParent = new Map();
    const trustedFamilies = new Set();
    for (const child of safeRabbits) {
      if (!safeFamily(child, byId.get(id(child.sireId)), byId.get(id(child.damId)), graph.safe)) continue;
      trustedFamilies.add(id(child.id));
      for (const parentId of new Set([id(child.sireId), id(child.damId)])) {
        if (!uniqueId(parentId) || parentId === id(child.id) || !byId.has(parentId)) continue;
        if (!childrenByParent.has(parentId)) childrenByParent.set(parentId, []);
        childrenByParent.get(parentId).push(child);
      }
    }
    const base = new Map(safeRabbits.map(a => [id(a.id), stripAuto(a)]));
    const locusDefinitions = engine.RABBIT_LOCI || engine.LOCI;
    const loci = engine.RABBIT_LOCI
      ? (engine.DISPLAY_LOCI || Object.keys(locusDefinitions))
      : (engine.EDITABLE_LOCI || Object.keys(locusDefinitions));
    const optionsCache = new Map();
    const options = (animal, locus) => {
      if (!animal) return [];
      const cacheKey = id(animal.id) + "|" + locus;
      if (optionsCache.has(cacheKey)) return optionsCache.get(cacheKey);
      const clean = base.get(id(animal.id));
      let pairs = [];
      try {
        pairs = unique(engine.possiblePairsForLocus(clean, clean?.color || clean?.variety || "", locus))
          .filter(valid);
      } catch (_) {}
      optionsCache.set(cacheKey, pairs);
      return pairs;
    };
    // Rebuild domains from recorded evidence on every reconciliation. A
    // parent's newly derived possibilities can constrain its descendants in
    // this pass; no saved automatic result is used as its own evidence.
    const pending = new Map(safeRabbits.map(animal => [id(animal.id), trustedFamilies.has(id(animal.id)) ? 2 : 0]));
    const queue = safeRabbits.filter(animal => pending.get(id(animal.id)) === 0);
    const ordered = [];
    for (let cursor = 0; cursor < queue.length; cursor++) {
      const animal = queue[cursor];
      ordered.push(animal);
      for (const child of childrenByParent.get(id(animal.id)) || []) {
        const childId = id(child.id), remaining = pending.get(childId) - 1;
        pending.set(childId, remaining);
        if (remaining === 0) queue.push(child);
      }
    }
    // safeFamily excludes cycles. Defensively disable any remaining families
    // rather than relying on an incomplete or order-dependent traversal.
    if (ordered.length !== safeRabbits.length) {
      for (const animal of safeRabbits) if (pending.get(id(animal.id)) > 0) {
        trustedFamilies.delete(id(animal.id));
        ordered.push(animal);
      }
    }
    const derived = new Map();
    const blocked = new Set();
    const domainKey = (animal,locus) => JSON.stringify([id(animal?.id),locus]);
    const domain = (animal,locus) => animal ? (derived.get(domainKey(animal,locus)) || options(animal,locus)) : [];
    let changed = 0, conflicts = 0;
    for(const animal of rabbits){
      if(uniqueId(id(animal.id)))continue;
      const previous=animal.genetics;
      if(!previous)continue;
      const loci=Object.fromEntries(Object.entries(previous.loci||{}).filter(([,v])=>!auto(v)));
      const evidence=Array.isArray(previous.evidence)?previous.evidence.filter(v=>!auto(v)):previous.evidence;
      const issues=Array.isArray(previous.conflicts)?previous.conflicts.filter(v=>!auto(v)):previous.conflicts;
      if(!same(loci,previous.loci||{})||!same(evidence,previous.evidence)||!same(issues,previous.conflicts)){
        animal.genetics={...previous,loci,...(Array.isArray(evidence)?{evidence}:{}),...(Array.isArray(issues)?{conflicts:issues}:{})};changed++;
      }
    }
    for (const animal of ordered) {
      const parents = [byId.get(id(animal.sireId)), byId.get(id(animal.damId))]
        .filter(p => p && id(p.id) !== id(animal.id));
      const children = childrenByParent.get(id(animal.id)) || [];
      if (!parents.length && !children.length &&
          !Object.values(animal.genetics?.loci || {}).some(auto) &&
          !(animal.genetics?.conflicts || []).some(c => c?.source === SOURCE) &&
          !(animal.genetics?.evidence || []).some(e => e?.source === SOURCE)) continue;
      const updated = { ...(animal.genetics || {}) };
      const updatedLoci = { ...(updated.loci || {}) };
      const oldConflicts = Array.isArray(updated.conflicts) ? updated.conflicts : [];
      const keptConflicts = oldConflicts.filter(c => c?.source !== SOURCE);
      const oldEvidence = Array.isArray(updated.evidence) ? updated.evidence : [];
      const keptEvidence = oldEvidence.filter(e => e?.source !== SOURCE);
      const familyEvidence = [];
      const familyConflicts = [];
      for (const locus of loci) {
        if (!engine.RABBIT_LOCI && locusDefinitions[locus]?.predictionModel !== "mendelian") continue;
        const original = updatedLoci[locus];
        const oldIsAuto = auto(original);
        const baseOptions = options(animal, locus);
        let candidates = baseOptions;
        let constrained = false;
        const notes = [];
        const sire = byId.get(id(animal.sireId));
        const dam = byId.get(id(animal.damId));
        const validParents = trustedFamilies.has(id(animal.id));
        const upstreamConflict = validParents && (blocked.has(domainKey(sire,locus)) || blocked.has(domainKey(dam,locus)));
        const safeSire = validParents && !upstreamConflict ? sire : null;
        const safeDam = validParents && !upstreamConflict ? dam : null;
        const sireOptions = domain(safeSire, locus), damOptions = domain(safeDam, locus);
        const crossWeight = new Map();
        // Conditional cross weights are only published from independently
        // recorded/observed singleton parents, not inferred ancestor domains.
        const exactParents = safeSire && safeDam && sireOptions.length === 1 && damOptions.length === 1 &&
          options(safeSire,locus).length === 1 && options(safeDam,locus).length === 1;
        if (safeSire && safeDam && sireOptions.length && damOptions.length) {
          for (const a of sireOptions) for (const b of damOptions) {
            const cross = engine.crossLocus(locus, a, b);
            if (!cross?.exact) continue;
            for (const outcome of cross.outcomes || []) {
              if (outcome.probability <= 0) continue;
              const genotype = key(outcome.alleles);
              crossWeight.set(genotype, exactParents
                ? (crossWeight.get(genotype) || 0) + outcome.probability : null);
            }
          }
          const alleleCount = locusDefinitions[locus]?.dominance?.length || 0;
          const unrestrictedPairs = alleleCount * (alleleCount + 1) / 2;
          // Both parents having entirely unknown alleles is NOT family evidence.
          const informative = unrestrictedPairs > 0
            ? (sireOptions.length < unrestrictedPairs || damOptions.length < unrestrictedPairs)
            : (sireOptions.length === 1 || damOptions.length === 1 ||
              sireOptions.length < options(safeSire,locus).length || damOptions.length < options(safeDam,locus).length);
          if (crossWeight.size && informative) {
            candidates = candidates.filter(p => crossWeight.has(key(p)));
            constrained = true;
            notes.push("parent genotypes");
          }
        } else {
          for (const [parent, choices] of [[safeSire, sireOptions], [safeDam, damOptions]]) {
            if (!parent || choices.length !== 1 || choices[0][0] !== choices[0][1]) continue;
            const inherited = choices[0][0];
            candidates = candidates.filter(p => has(p, inherited));
            constrained = true;
            notes.push("fixed allele from " + id(parent.id));
          }
        }
        for (const child of children) {
          const childOptions = options(child, locus);
          if (childOptions.length !== 1 || childOptions[0][0] !== childOptions[0][1]) continue;
          const inherited = childOptions[0][0];
          candidates = candidates.filter(p => has(p, inherited));
          constrained = true;
          notes.push("homozygous offspring " + id(child.id));
        }
        const localConflict = constrained && baseOptions.length && !candidates.length;
        if (localConflict || upstreamConflict) blocked.add(domainKey(animal,locus));
        derived.set(domainKey(animal,locus), candidates);
        if (localConflict) {
          familyConflicts.push({
            source: SOURCE, locus, resolution: "review-required",
            animalId: id(animal.id), sireId: id(animal.sireId), damId: id(animal.damId),
            note: "Family records and the recorded genotype/phenotype are incompatible."
          });
          conflicts++;
        }
        const manual = original && !oldIsAuto &&
          (alleleList(engine.normalizeGenetics({ loci: { [locus]: original } }).loci[locus].alleles).length > 0 ||
           (original.status && original.status !== "unknown") || original.value);
        let next = null;
        if (constrained && candidates.length &&
            (candidates.length < baseOptions.length || baseOptions.length === 1) && !manual) {
          let alleles = null;
          if (candidates.length === 1) alleles = candidates[0];
          else {
            const common = [...new Set(candidates[0])]
              .filter(a => a !== UNKNOWN && candidates.every(p => p.includes(a)));
            if (common.length === 1) alleles = [common[0], UNKNOWN];
          }
          if (alleles) next = {
            alleles, status: "strongly-inferred", source: SOURCE,
            note: "Automatically inferred from " + [...new Set(notes)].join("; ") +
              ". Recomputed when family records change; not DNA-confirmed."
          };
        }
        // A recorded parent cross also provides useful *possible* genotype
        // evidence even when it cannot identify one genotype for the kit.
        // Store this separately from exact locus alleles so unknowns stay unknown.
        // If recorded phenotype/offspring evidence filters the cross, the
        // remaining pre-observation weights are not individual probabilities.
        const completeCross = exactParents && candidates.length === crossWeight.size &&
          candidates.every(p => crossWeight.has(key(p)));
        const possibleRows = constrained && candidates.length && !manual
          ? candidates.map(p => ({
              alleles: p.slice(),
              probability: completeCross ? crossWeight.get(key(p)) : null
            })) : [];
        if (next || possibleRows.length) familyEvidence.push({
          id: SOURCE + ":" + id(animal.id) + ":" + locus,
          source: SOURCE, status: next?.status || "possible", locus,
          alleles: next ? next.alleles.slice() : [UNKNOWN, UNKNOWN],
          possibleGenotypes: possibleRows,
          note: next?.note || "Recorded parent and offspring evidence allows these genotype possibilities, not an individual DNA-confirmed genotype.",
          relatedAnimalIds: [...new Set([
            ...(notes.some(note => note === "parent genotypes" || note.startsWith("fixed allele"))
              ? [id(animal.sireId), id(animal.damId)] : []),
            ...children.filter(child => notes.includes("homozygous offspring " + id(child.id)))
              .map(child => id(child.id))
          ])].filter(Boolean)
        });
        if (oldIsAuto) {
          if (next) {
            if (!same([original.alleles, original.status, original.source, original.note],
              [next.alleles, next.status, next.source, next.note])) {
              updatedLoci[locus] = next;
              changed++;
            }
          } else {
            delete updatedLoci[locus];
            changed++;
          }
        } else if (next && !original) {
          updatedLoci[locus] = next;
          changed++;
        } else if (next && original && !manual) {
          updatedLoci[locus] = next;
          changed++;
        }
      }
      const allConflicts = keptConflicts.concat(familyConflicts);
      const allEvidence = keptEvidence.concat(familyEvidence);
      const evidenceChanged = !same(allEvidence, oldEvidence);
      const conflictChanged = !same(allConflicts, oldConflicts);
      if (conflictChanged) { updated.conflicts = allConflicts; changed++; }
      if (evidenceChanged) { updated.evidence = allEvidence; changed++; }
      if (!same(updatedLoci, animal.genetics?.loci || {})) {
        updated.loci = updatedLoci;
        animal.genetics = updated;
      } else if (conflictChanged || evidenceChanged) {
        animal.genetics = updated;
      }
    }
    return { changed, conflicts, skipped: false, version: VERSION };
  }
  return Object.freeze({ VERSION, SOURCE, reconcile });
});

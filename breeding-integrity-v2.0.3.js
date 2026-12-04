(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.HerdHarborBreedingIntegrity203 = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const clean = value => String(value == null ? "" : value).trim();
  const species = record => {
    const value=clean(record?.species).toLowerCase();
    const aliases={
      "rabbit":"rabbit","rabbits":"rabbit",
      "dog":"dog","dogs":"dog","canine":"dog",
      "cat":"cat","cats":"cat","feline":"cat",
      "cavy":"cavy","cavies":"cavy",
      "guinea pig":"cavy","guinea pigs":"cavy",
      "guinea-pig":"cavy","guinea-pigs":"cavy"
    };
    return Object.prototype.hasOwnProperty.call(aliases,value) ? aliases[value] : value.replace(/s$/, "");
  };
  const error = (code, collection, id, detail) => ({ code, collection, id, detail });
  const index = records => {
    const byId = new Map(), duplicateIds = new Set();
    for (const record of records || []) {
      const id = clean(record?.id);
      if (!id) continue;
      if (byId.has(id)) duplicateIds.add(id);
      else byId.set(id, record);
    }
    for (const id of duplicateIds) byId.delete(id);
    return { byId, duplicateIds };
  };
  const collections = ["animals", "breedings", "litters"];
  const identity = record => clean(record?.id);
  const owner = record => clean(record?.ownerId || record?.userId || record?.accountId);
  const ref = value => typeof value === "string" || typeof value === "number" ? clean(value) : "";
  const roles = [["sireId","male"],["damId","female"]];
  const roleConflict = (record, role) => {
    const value = clean(record?.sex).toLowerCase();
    return role === "male" ? /^(female|doe|sow|cow|ewe|mare|queen|bitch)$/.test(value)
      : /^(male|buck|boar|bull|ram|stallion|tom)$/.test(value);
  };
  const rows = (state, name) => Array.isArray(state?.[name]) ? state[name] : [];
  const counts = records => {
    const result = new Map();
    for (const record of records) {
      const id = identity(record);
      if (id) result.set(id, (result.get(id) || 0) + 1);
    }
    return result;
  };
  const pairSpeciesConflict = (a,b) => !!(species(a) && species(b) && species(a) !== species(b));
  const pairOwnerConflict = (a,b) => !!(owner(a) && owner(b) && owner(a) !== owner(b));

  // Compare findings, not whole record JSON. A name/weight/genetics edit must
  // not turn a pre-existing imported pedigree defect into a new save failure.
  function findings(state) {
    const result = new Map();
    const animals = index(rows(state,"animals"));
    const breedings = index(rows(state,"breedings"));
    const add = (code, collection, record, detail, evidence = []) => {
      const id = identity(record);
      result.set(JSON.stringify([code,collection,id,...evidence]), error(code,collection,id,detail));
    };
    const parent = (record, field, role, collection) => {
      const value = record[field], key = ref(value);
      if (value != null && value !== "" && typeof value !== "string" && typeof value !== "number") {
        add("malformed-parent",collection,record,field+" must be an animal ID.",[field,typeof value]);
        return null;
      }
      if (!key) return null;
      if (collection === "animals" && key === identity(record)) {
        add("self-parent",collection,record,field+" cannot reference itself.",[field,key]);
        return null;
      }
      if (animals.duplicateIds.has(key)) {
        add(collection === "animals" ? "ambiguous-parent" : collection === "breedings" ? "ambiguous-breeding-animal" : "ambiguous-litter-parent",
          collection,record,field+" matches multiple animal records.",[field,key]);
        return null;
      }
      const p = animals.byId.get(key);
      if (!p) return null; // External or not-yet-imported ancestor: keep reference.
      if (pairSpeciesConflict(record,p)) add("cross-species-parent",collection,record,field+" belongs to another species.",[field,key,species(record),species(p)]);
      if (pairOwnerConflict(record,p)) add("cross-account-parent",collection,record,field+" belongs to another account.",[field,key,owner(record),owner(p)]);
      if (roleConflict(p,role)) add("parent-sex-conflict",collection,record,field+" has a conflicting recorded sex.",[field,key,clean(p.sex).toLowerCase()]);
      return p;
    };
    for (const record of rows(state,"animals")) {
      if (!record || !identity(record)) continue;
      for (const [field,role] of roles) parent(record,field,role,"animals");
      if (ref(record.sireId) && ref(record.sireId) === ref(record.damId)) add("same-parent","animals",record,"Sire and dam cannot reference the same animal.",[ref(record.sireId)]);
    }
    for (const record of rows(state,"breedings")) {
      if (!record || !identity(record)) continue;
      const male = parent(record,"maleId","male","breedings"), female = parent(record,"femaleId","female","breedings");
      if (ref(record.maleId) && ref(record.maleId) === ref(record.femaleId)) add("same-breeding-animal","breedings",record,"A breeding cannot pair an animal with itself.",[ref(record.maleId)]);
      if (male && female && pairSpeciesConflict(male,female)) add("cross-species-breeding","breedings",record,"Breeding pair species differ.",[identity(male),identity(female),species(male),species(female)]);
      if (male && female && pairOwnerConflict(male,female)) add("cross-account-breeding","breedings",record,"Breeding pair accounts differ.",[identity(male),identity(female),owner(male),owner(female)]);
    }
    for (const record of rows(state,"litters")) {
      if (!record || !identity(record)) continue;
      const sire = parent(record,"sireId","male","litters"), dam = parent(record,"damId","female","litters");
      if (ref(record.sireId) && ref(record.sireId) === ref(record.damId)) add("same-parent","litters",record,"Sire and dam cannot reference the same animal.",[ref(record.sireId)]);
      if (sire && dam && pairSpeciesConflict(sire,dam)) add("cross-species-litter","litters",record,"Litter parents belong to different species.",[identity(sire),identity(dam),species(sire),species(dam)]);
      if (sire && dam && pairOwnerConflict(sire,dam)) add("cross-account-litter","litters",record,"Litter parents belong to different accounts.",[identity(sire),identity(dam),owner(sire),owner(dam)]);
      const breedingId = ref(record.breedingId);
      if (breedingId && breedings.duplicateIds.has(breedingId)) add("ambiguous-breeding","litters",record,"Linked breeding ID is ambiguous.",[breedingId]);
      const breeding = breedings.byId.get(breedingId);
      if (breeding && (
        (ref(record.damId) && ref(breeding.femaleId) && ref(record.damId) !== ref(breeding.femaleId)) ||
        (ref(record.sireId) && ref(breeding.maleId) && ref(record.sireId) !== ref(breeding.maleId))
      )) add("litter-parentage-mismatch","litters",record,"Litter parentage differs from its linked breeding.",[breedingId,ref(record.sireId),ref(record.damId),ref(breeding.maleId),ref(breeding.femaleId)]);
    }
    return result;
  }

  function edges(state) {
    const { byId } = index(rows(state,"animals"));
    const graph = new Map();
    for (const [id,record] of byId) graph.set(id,new Set(roles.map(([field])=>ref(record[field])).filter(key=>key && byId.has(key))));
    return graph;
  }
  function reaches(graph, start, target) {
    const seen = new Set(), pending = [start];
    while (pending.length) {
      const id = pending.pop();
      if (id === target) return true;
      if (seen.has(id)) continue;
      seen.add(id);
      for (const next of graph.get(id) || []) if (!seen.has(next)) pending.push(next);
    }
    return false;
  }

  function validateMutation(before, after) {
    if (!after || !Array.isArray(after.animals)) return { ok:false, errors:[error("missing-animals","animals","","Animal collection unavailable.")] };
    const errors = [];
    for (const name of collections) {
      const oldCounts = counts(rows(before,name));
      for (const [id,count] of counts(rows(after,name))) {
        if (count > 1 && count > (oldCounts.get(id) || 0)) errors.push(error("duplicate-id",name,id,"Record IDs must be unique."));
      }
    }
    const oldFindings = findings(before);
    for (const [key,issue] of findings(after)) if (!oldFindings.has(key)) errors.push(issue);
    const prior = edges(before), next = edges(after);
    // Any newly introduced cycle contains at least one new resolved edge.
    // Checking those edges also catches formerly external IDs becoming local.
    for (const [id,parents] of next) for (const parentId of parents) {
      if (id !== parentId && !prior.get(id)?.has(parentId) && reaches(next,parentId,id)) {
        errors.push(error("ancestry-cycle","animals",id,"Parentage would create a circular ancestry link to "+parentId+"."));
      }
    }
    return {ok:errors.length===0,errors};
  }
  return Object.freeze({ VERSION: "2.0.3", validateMutation });
});

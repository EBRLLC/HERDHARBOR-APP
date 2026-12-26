import "../../../breeding-scheduling-v2.0.3.js";
import "../../../herdharbor-membership-v1.6.1.js";
import { createClient } from "npm:@supabase/supabase-js@2.111.0";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8"
};

const TYPE = "herdharbor-direct-animal-transfer";
const PAYLOAD_VERSION = 1;
const MAX_SUBJECTS = 25;
const MAX_ANIMALS = 100;
const MAX_BODY_BYTES = 1_500_000;
const DEFAULT_TRANSFER_CATEGORIES = Object.freeze({ identity: true, pedigree: true, genetics: true, ownershipHistory: true });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: CORS });
const clean = (value: unknown, max = 240) => typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "";

type Admin = ReturnType<typeof createClient>;
type Recipient = { recipient_id: string; member_code: string; display_name: string; masked_email: string };

type TransferRow = {
  id: string;
  sender_id: string;
  recipient_id: string;
  transfer_id: string;
  source_sale_number: string;
  sale_date: string;
  status: string;
  payload_version: number;
  payload?: Record<string, unknown>;
  subject_count: number;
  subject_names: string[];
  pedigree_record_count: number;
  includes_genetics: boolean;
  sender_display_name: string;
  recipient_display_name: string;
  created_at: string;
  updated_at: string;
  accepted_at?: string | null;
  declined_at?: string | null;
  cancelled_at?: string | null;
  expires_at?: string | null;
  transfer_categories?: Record<string, boolean> | null;
  marketplace_listing_id?: string | null;
};

function sanitizeOwnershipHistory(history: unknown) {
  return (Array.isArray(history) ? history : []).slice(-25).map((value) => {
    const row = value && typeof value === "object" ? value as Record<string, unknown> : {};
    return {
      type: clean(row.type, 32) || "transfer",
      date: clean(row.date || row.at, 32),
      transferId: clean(row.transferId, 120),
      sourceSaleNumber: clean(row.sourceSaleNumber, 120),
      from: clean(row.from, 160),
      to: clean(row.to, 160)
    };
  }).filter((row) => row.date || row.transferId || row.from || row.to);
}

function sanitizeGenetics(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const genetics = value as Record<string, unknown>;
  const sourceLoci = genetics.loci && typeof genetics.loci === "object" && !Array.isArray(genetics.loci)
    ? genetics.loci as Record<string, unknown>
    : {};
  const loci: Record<string, unknown> = {};
  Object.entries(sourceLoci).slice(0, 80).forEach(([key, value]) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    const row = value as Record<string, unknown>;
    loci[clean(key, 32)] = {
      alleles: (Array.isArray(row.alleles) ? row.alleles : []).slice(0, 2).map((allele) => clean(allele, 32) || "_"),
      status: clean(row.status, 40),
      source: clean(row.source, 80),
      confidence: Number.isFinite(Number(row.confidence)) ? Math.max(0, Math.min(1, Number(row.confidence))) : null,
      value: ["string", "number", "boolean"].includes(typeof row.value) ? row.value : "",
      scientificStatus: clean(row.scientificStatus, 80),
      predictionModel: clean(row.predictionModel, 80)
    };
  });
  const phenotype = genetics.phenotype && typeof genetics.phenotype === "object" && !Array.isArray(genetics.phenotype)
    ? genetics.phenotype as Record<string, unknown>
    : {};
  const registry = genetics.registry && typeof genetics.registry === "object" && !Array.isArray(genetics.registry)
    ? genetics.registry as Record<string, unknown>
    : {};
  const additionalTraits = (Array.isArray(genetics.additionalTraits) ? genetics.additionalTraits : []).slice(0, 40).map((value) => {
    if (typeof value === "string") return { label: clean(value, 120), status: "", source: "", value: "" };
    const row = value && typeof value === "object" ? value as Record<string, unknown> : {};
    return {
      label: clean(row.label || row.name, 120),
      status: clean(row.status, 40),
      source: clean(row.source, 80),
      value: ["string", "number", "boolean"].includes(typeof row.value) ? row.value : ""
    };
  }).filter((row) => row.label);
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
      confidence: Number.isFinite(Number(phenotype.confidence)) ? Math.max(0, Math.min(1, Number(phenotype.confidence))) : null
    },
    loci,
    additionalTraits,
    registry: { authority: clean(registry.authority, 80), version: clean(registry.version, 80) },
    updatedAt: clean(genetics.updatedAt, 40) || null
  };
}

function normalizeTransferCategories(value: unknown) {
  const input = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  return {
    identity: true,
    pedigree: true,
    genetics: input.genetics !== false,
    ownershipHistory: input.ownershipHistory !== false
  };
}

function sanitizeAnimal(value: unknown, categories = DEFAULT_TRANSFER_CATEGORIES) {
  const animal = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const parent = (animal.canineParentage || {}) as Record<string, unknown>;
  const evidence = (animal.paternityEvidence || {}) as Record<string, unknown>;
  const candidates = Array.isArray(animal.potentialSireIds) ? animal.potentialSireIds : [];
  const reference = clean(evidence.reference || evidence.evidenceRef, 500);
  const ref = (parent.sireRef || {}) as Record<string, unknown>;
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

function sanitizePayload(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Transfer payload is missing.");
  const payload = value as Record<string, unknown>;
  if (payload.type !== TYPE || Number(payload.payloadVersion) !== PAYLOAD_VERSION) throw new Error("Unsupported transfer payload.");
  const transferId = clean(payload.transferId, 120);
  if (!transferId) throw new Error("Transfer ID is required.");
  const subjectIds = (Array.isArray(payload.subjectIds) ? payload.subjectIds : []).map((id) => clean(id, 160)).filter(Boolean);
  if (!subjectIds.length || subjectIds.length > MAX_SUBJECTS || new Set(subjectIds).size !== subjectIds.length) throw new Error("Invalid subject-animal list.");
  const categories = normalizeTransferCategories(payload.categories);
  const animals = (Array.isArray(payload.animals) ? payload.animals : []).map((animal) => sanitizeAnimal(animal, categories));
  if (!animals.length || animals.length > MAX_ANIMALS) throw new Error("Invalid pedigree-animal list.");
  if (animals.some((animal) => !animal.id) || new Set(animals.map((animal) => animal.id)).size !== animals.length) throw new Error("Animal IDs are invalid or duplicated.");
  const animalIds = new Set(animals.map((animal) => animal.id));
  if (subjectIds.some((id) => !animalIds.has(id))) throw new Error("A subject animal is missing from the pedigree payload.");
  const sender = payload.sender && typeof payload.sender === "object" ? payload.sender as Record<string, unknown> : {};
  const recipient = payload.recipient && typeof payload.recipient === "object" ? payload.recipient as Record<string, unknown> : {};
  const sale = payload.sale && typeof payload.sale === "object" ? payload.sale as Record<string, unknown> : {};
  return {
    app: "HerdHarbor",
    type: TYPE,
    payloadVersion: PAYLOAD_VERSION,
    transferId,
    exportedAt: clean(payload.exportedAt, 40) || new Date().toISOString(),
    sender: { operationName: clean(sender.operationName, 160), ownerName: clean(sender.ownerName, 160), memberCode: clean(sender.memberCode, 64) },
    recipient: { name: clean(recipient.name, 160) },
    sale: { saleNumber: clean(sale.saleNumber, 120), saleDate: clean(sale.saleDate, 32), transferNumber: transferId },
    categories,
    subjectIds,
    animals
  };
}

// The buyer cannot supply the plan, count, state version or receipt list.
// Use the shared capacity policy on the authoritative snapshot; the database
// serializes acceptance and reserves space for accepted incomplete imports.
async function readCapacity(admin: Admin, userId: string, token: string, url: string) {
  const response = await fetch(url + "/functions/v1/subscription-billing", {
    method:"POST", headers:{"Content-Type":"application/json",Authorization:"Bearer " + token,
      apikey:Deno.env.get("SUPABASE_ANON_KEY") || ""}, body:JSON.stringify({action:"snapshot"})
  });
  if (!response.ok) throw new Error("Unable to verify membership. Retry before accepting.");
  const plan = await response.json();
  const empty = {p_limit:null,p_independent_count:null,p_stage:null,p_generation:null,
    p_legacy_updated_at:null,p_imported_receipts:[]};
  if (plan.maxActiveAnimals === null) return empty;
  if (!Number.isSafeInteger(plan.maxActiveAnimals) || plan.maxActiveAnimals < 0)
    throw new Error("Unable to verify the active animal allowance.");
  const manifest = await admin.from("herdharbor_sync_manifest").select("cutover_stage,sync_generation")
    .eq("user_id",userId).maybeSingle();
  if (manifest.error) throw new Error("Cannot verify the recipient herd.");
  const stage = manifest.data?.cutover_stage || "legacy";
  const generation = manifest.data?.sync_generation ?? null;
  if (!["legacy","shadow","dual_write","normalized"].includes(stage) ||
      (generation !== null && !Number.isSafeInteger(Number(generation))))
    throw new Error("Cannot verify the recipient cloud version.");
  const state:Record<string,unknown[]> = {animals:[],litters:[],breedings:[],transfers:[]};
  const deletedAnimalIds = new Set<string>();
  let legacyUpdatedAt = null;
  if (stage === "normalized") {
    type CapacityRow={record_id:string;payload:Record<string,unknown>;deleted_at:string|null};
    const records:CapacityRow[]=[];
    for (let offset=0; ; offset+=250) {
      const page=await admin.from("herdharbor_sync_records").select("record_id,payload,deleted_at")
        .eq("user_id",userId).eq("namespace","legacy-state")
        .in("payload->>key",Object.keys(state)).order("record_id").range(offset,offset+249);
      if (page.error || !page.data) throw new Error("Cannot verify authoritative birth records.");
      records.push(...page.data as CapacityRow[]);
      if (page.data.length<250) break;
    }
    for (const key of Object.keys(state)) {
      const active=records.filter(r=>!r.deleted_at&&r.payload?.key===key);
      const manifests=active.filter(r=>r.payload.kind==="array_manifest");
      const items=active.filter(r=>r.payload.kind==="array_item");
      const ids=manifests[0]?.payload.item_record_ids;
      if (active.length!==manifests.length+items.length || manifests.length>1 ||
          (!manifests.length && items.length) ||
          (manifests.length && (!Array.isArray(ids) || ids.length!==items.length || new Set(ids).size!==ids.length)))
        throw new Error("Cloud membership records require synchronization repair before accepting.");
      const byId=new Map(items.map(r=>[r.record_id,r.payload.value]));
      for (const id of Array.isArray(ids)?ids:[]) {
        const item=byId.get(String(id));
        if (!item || typeof item!=="object" || Array.isArray(item))
          throw new Error("A cloud membership record is missing or invalid.");
        state[key].push(item);
      }
    }
    for(const row of records) if(row.deleted_at&&row.payload?.key==="animals"&&row.payload.kind==="array_item"){
      const animal=row.payload.value as Record<string,unknown>|null;
      const id=clean(animal?.id,160);
      if(id)deletedAnimalIds.add(id);
    }
  } else {
    const legacy=await admin.from("herdharbor_user_data").select("app_state,updated_at").eq("user_id",userId).maybeSingle();
    if(legacy.error) throw new Error("Cannot verify legacy birth records.");
    legacyUpdatedAt=legacy.data?.updated_at??null;
    for(const key of Object.keys(state)){
      const items=legacy.data?.app_state?.[key]??[];
      if(!Array.isArray(items))throw new Error("Legacy membership records require review before accepting.");
      state[key]=items;
    }
  }
  const {capacity}=(globalThis as unknown as {HerdHarborAnimalCapacity:{
    capacity:(animals:unknown[],state:Record<string,unknown[]>)=>{count:number}
  }}).HerdHarborAnimalCapacity;
  const visible=new Set(state.animals.map(row=>clean((row as Record<string,unknown>)?.id,160)).filter(Boolean));
  const imported=[];
  for(const raw of state.transfers){
    const receipt=raw as Record<string,unknown>;
    if(clean(receipt?.direction,30).toLowerCase()!=="received" ||
       clean(receipt?.channel,40).toLowerCase()!=="herdharbor direct")continue;
    const id=clean(receipt.serverTransferId,160);
    const ids=Array.isArray(receipt.animalIds)?receipt.animalIds.map(v=>clean(v,160)):[];
    if(!id || !ids.length || ids.some(v=>!v) || new Set(ids).size!==ids.length)continue;
    // A legacy profile is atomic. A normalized receipt alone is insufficient:
    // every subject must already exist (or have an authoritative tombstone).
    if(stage==="normalized"&&ids.some(v=>!visible.has(v)&&!deletedAnimalIds.has(v)))continue;
    imported.push({id,count:ids.length});
  }
  return {p_limit:plan.maxActiveAnimals,p_independent_count:capacity(state.animals,state).count,
    p_stage:stage,p_generation:generation,p_legacy_updated_at:legacyUpdatedAt,p_imported_receipts:imported};
}

async function authoritativeTransferAnimals(admin: Admin, userId: string, subjectIds: string[], categories: Record<string, boolean>) {
  const { data, error } = await admin.rpc("herdharbor_direct_transfer_owned_animals", { owner_user_id: userId });
  if (error) throw error;
  const source = Array.isArray(data) ? data : [];
  const byId = new Map<string, Record<string, unknown>>();
  source.forEach((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    const animal = value as Record<string, unknown>;
    const id = clean(animal.id || animal.uuid || animal.recordId || animal.record_id || animal.key, 160);
    if (id && !byId.has(id)) byId.set(id, animal);
  });

  const included = new Set<string>();
  let frontier = subjectIds.slice();
  subjectIds.forEach((id) => {
    if (!byId.has(id)) throw new Error("One or more transferred animals do not belong to the signed-in seller account.");
    included.add(id);
  });

  for (let depth = 0; depth < 3; depth += 1) {
    const next: string[] = [];
    for (const id of frontier) {
      const animal = byId.get(id);
      for (const rawParent of [animal?.sireId, animal?.damId, ...(Array.isArray(animal?.potentialSireIds) ? animal.potentialSireIds : [])]) {
        const parentId = clean(rawParent, 160);
        if (!parentId || included.has(parentId) || !byId.has(parentId)) continue;
        included.add(parentId);
        next.push(parentId);
      }
    }
    frontier = next;
  }

  const animals = [...included].map((id) => sanitizeAnimal(byId.get(id), categories));
  if (animals.length > MAX_ANIMALS) throw new Error("This transfer contains too many pedigree records.");
  return animals;
}

async function resolveMarketplaceListing(admin: Admin, userId: string, requestedListingId: string, subjectIds: string[]) {
  const subjectSet = new Set(subjectIds);
  const select = "id,seller_id,source_animal_id,state,listing_kind";
  let query = admin.from("marketplace_listings").select(select)
    .eq("seller_id", userId)
    .eq("state", "sold");

  if (requestedListingId) {
    const { data, error } = await query.eq("id", requestedListingId).maybeSingle();
    if (error) throw error;
    if (!data) throw new Error("That sold Marketplace listing is not available to the signed-in seller.");
    if (data.listing_kind !== "individual" || !data.source_animal_id || !subjectSet.has(clean(data.source_animal_id, 160))) {
      throw new Error("The Marketplace listing does not match the animal being transferred.");
    }
    return data.id as string;
  }

  if (subjectIds.length !== 1) return null;
  const { data, error } = await query
    .eq("source_animal_id", subjectIds[0])
    .eq("listing_kind", "individual")
    .order("sold_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data?.id ? String(data.id) : null;
}

async function resolveRecipient(admin: Admin, lookup: string): Promise<Recipient | null> {
  const { data, error } = await admin.rpc("herdharbor_direct_transfer_resolve", { lookup_value: lookup });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.recipient_id) return null;
  return row as Recipient;
}

async function ensureIdentity(admin: Admin, user: { id: string; email?: string | null }): Promise<Recipient> {
  const email = clean(user.email, 320).toLowerCase();
  if (!email) throw new Error("Your HerdHarbor account does not have a usable email address.");
  const identity = await resolveRecipient(admin, email);
  if (!identity || identity.recipient_id !== user.id) throw new Error("Your member transfer identity could not be created.");
  return identity;
}

function metadata(row: TransferRow) {
  return {
    id: row.id,
    transferId: row.transfer_id,
    sourceSaleNumber: row.source_sale_number,
    saleDate: row.sale_date,
    status: row.status,
    subjectCount: row.subject_count,
    subjectNames: row.subject_names || [],
    pedigreeRecordCount: row.pedigree_record_count,
    includesGenetics: Boolean(row.includes_genetics),
    senderDisplayName: row.sender_display_name,
    recipientDisplayName: row.recipient_display_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    acceptedAt: row.accepted_at || null,
    declinedAt: row.declined_at || null,
    cancelledAt: row.cancelled_at || null,
    expiresAt: row.expires_at || null,
    categories: normalizeTransferCategories(row.transfer_categories || {}),
    marketplaceListingId: row.marketplace_listing_id || null
  };
}

async function audit(admin: Admin, transferId: string, actorId: string, eventType: string) {
  const { error } = await admin.from("herdharbor_direct_transfer_events").insert({
    transfer_row_id: transferId,
    actor_id: actorId,
    event_type: eventType
  });
  if (error) console.warn("HerdHarbor direct transfer audit event was not stored:", error.message);
}

function transferExpired(row: TransferRow) {
  if (row.status !== "pending" || !row.expires_at) return false;
  const expiresAt = new Date(row.expires_at).getTime();
  return Number.isFinite(expiresAt) && expiresAt <= Date.now();
}

async function expireTransferIfDue(admin: Admin, row: TransferRow, actorId: string) {
  if (!transferExpired(row)) return row;
  const now = new Date().toISOString();
  const { data, error } = await admin.from("herdharbor_direct_animal_transfers")
    .update({ status: "expired", updated_at: now })
    .eq("id", row.id)
    .eq("status", "pending")
    .select(META_COLUMNS)
    .maybeSingle();
  if (error) throw error;
  if (data) {
    await audit(admin, data.id, actorId, "expired");
    return data as TransferRow;
  }
  const { data: current, error: currentError } = await admin.from("herdharbor_direct_animal_transfers")
    .select(META_COLUMNS)
    .eq("id", row.id)
    .maybeSingle();
  if (currentError) throw currentError;
  return (current || row) as TransferRow;
}

async function expireDueTransfersForUser(admin: Admin, userId: string, ownershipColumn: "sender_id" | "recipient_id") {
  const now = new Date().toISOString();
  const { data, error } = await admin.from("herdharbor_direct_animal_transfers")
    .select(META_COLUMNS)
    .eq(ownershipColumn, userId)
    .eq("status", "pending")
    .lte("expires_at", now)
    .limit(50);
  if (error) throw error;
  for (const row of data || []) await expireTransferIfDue(admin, row as TransferRow, userId);
}

const META_COLUMNS = "id,sender_id,recipient_id,transfer_id,source_sale_number,sale_date,status,payload_version,subject_count,subject_names,pedigree_record_count,includes_genetics,sender_display_name,recipient_display_name,transfer_categories,marketplace_listing_id,expires_at,created_at,updated_at,accepted_at,declined_at,cancelled_at";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const contentLength = Number(req.headers.get("content-length") || 0);
  if (contentLength > MAX_BODY_BYTES) return json({ error: "Transfer request is too large." }, 413);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceRoleKey) return json({ error: "Direct transfer service configuration is unavailable." }, 503);
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
    if (!token) return json({ error: "Authentication is required." }, 401);

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });
    const { data: authData, error: authError } = await admin.auth.getUser(token);
    const user = authData?.user;
    if (authError || !user?.id) return json({ error: "The authentication session is invalid or expired." }, 401);

    const rawText = await req.text();
    if (rawText.length > MAX_BODY_BYTES) return json({ error: "Transfer request is too large." }, 413);
    const body = rawText ? JSON.parse(rawText) as Record<string, unknown> : {};
    const action = clean(body.action, 32).toLowerCase();

    if (action === "identity") {
      const current = await ensureIdentity(admin, user);
      return json({ identity: { memberCode: current.member_code, displayName: current.display_name, maskedEmail: current.masked_email } });
    }

    if (action === "resolve") {
      const lookup = clean(body.recipient, 320);
      if (!lookup) return json({ error: "Enter a HerdHarbor member email or member code." }, 400);
      const recipient = await resolveRecipient(admin, lookup);
      if (!recipient) return json({ recipient: null });
      if (recipient.recipient_id === user.id) return json({ error: "Choose the buyer's HerdHarbor account, not your own account." }, 400);
      return json({ recipient: { memberCode: recipient.member_code, displayName: recipient.display_name, maskedEmail: recipient.masked_email } });
    }

    if (action === "inbox") {
      const page = Number(body.page || 0);
      if (!Number.isSafeInteger(page) || page < 0) return json({error:"Invalid page."},400);
      await expireDueTransfersForUser(admin, user.id, "recipient_id");
      const { data, error } = await admin.from("herdharbor_direct_animal_transfers")
        .select(META_COLUMNS)
        .eq("recipient_id", user.id)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(page*50, page*50+50);
      if (error) throw error;
      return json({ more:(data || []).length>50, transfers: (data || []).slice(0,50).map((row) => metadata(row as TransferRow)) });
    }

    if (action === "outbox") {
      await expireDueTransfersForUser(admin, user.id, "sender_id");
      const { data, error } = await admin.from("herdharbor_direct_animal_transfers")
        .select(META_COLUMNS)
        .eq("sender_id", user.id)
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      return json({ transfers: (data || []).map((row) => metadata(row as TransferRow)) });
    }

    if (action === "create") {
      const recipientLookup = clean(body.recipient, 320);
      if (!recipientLookup) return json({ error: "Choose the buyer's HerdHarbor account." }, 400);
      const recipient = await resolveRecipient(admin, recipientLookup);
      if (!recipient) return json({ error: "No matching HerdHarbor member was found." }, 404);
      if (recipient.recipient_id === user.id) return json({ error: "You cannot transfer an animal to your own account." }, 400);
      const sender = await ensureIdentity(admin, user);
      const payload = sanitizePayload(body.payload);
      payload.animals = await authoritativeTransferAnimals(admin, user.id, payload.subjectIds, payload.categories);
      payload.sender = { operationName: sender.display_name, ownerName: "", memberCode: sender.member_code };
      payload.recipient = { name: recipient.display_name };
      const marketplaceListingId = await resolveMarketplaceListing(admin, user.id, clean(body.listingId, 160), payload.subjectIds);

      const { data: existing, error: existingError } = await admin.from("herdharbor_direct_animal_transfers")
        .select(META_COLUMNS)
        .eq("sender_id", user.id)
        .eq("transfer_id", payload.transferId)
        .in("status", ["pending", "accepted"])
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (existingError) throw existingError;
      if (existing) {
        const row = existing as TransferRow;
        if (row.recipient_id !== recipient.recipient_id) return json({ error: "This sale already has a pending or accepted transfer for another member. Cancel the pending transfer before sending it elsewhere." }, 409);
        if (row.status === "accepted") return json({ error: "This sale transfer has already been accepted." }, 409);
        return json({ transfer: metadata(row), existing: true });
      }

      const subjectSet = new Set(payload.subjectIds);
      const subjectAnimals = payload.animals.filter((animal) => subjectSet.has(animal.id));
      const subjectNames = subjectAnimals.map((animal) => animal.name || animal.tag || animal.tattoo || animal.registrationNumber || "Unnamed animal").slice(0, MAX_SUBJECTS);
      const includesGenetics = subjectAnimals.some((animal) => Boolean(animal.genetics));
      const { data, error } = await admin.from("herdharbor_direct_animal_transfers").insert({
        sender_id: user.id,
        recipient_id: recipient.recipient_id,
        transfer_id: payload.transferId,
        source_sale_number: payload.sale.saleNumber,
        sale_date: payload.sale.saleDate,
        status: "pending",
        payload_version: PAYLOAD_VERSION,
        payload,
        subject_count: payload.subjectIds.length,
        subject_names: subjectNames,
        pedigree_record_count: payload.animals.length,
        includes_genetics: includesGenetics,
        transfer_categories: payload.categories,
        marketplace_listing_id: marketplaceListingId,
        expires_at: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString(),
        sender_display_name: sender.display_name,
        recipient_display_name: recipient.display_name
      }).select(META_COLUMNS).single();
      if (error) throw error;
      await audit(admin, data.id, user.id, "created");
      return json({ transfer: metadata(data as TransferRow) }, 201);
    }

    const transferId = clean(body.transferId, 160);
    if (!transferId) return json({ error: "Transfer record ID is required." }, 400);

    if (action === "preview") {
      const { data, error } = await admin.from("herdharbor_direct_animal_transfers")
        .select(META_COLUMNS)
        .eq("id", transferId)
        .eq("recipient_id", user.id)
        .maybeSingle();
      if (error) throw error;
      if (!data) return json({ error: "That transfer is not available to this account." }, 404);
      const current = await expireTransferIfDue(admin, data as TransferRow, user.id);
      if (current.status !== "pending") return json({ error: `This transfer is ${current.status}.` }, 409);
      await audit(admin, current.id, user.id, "previewed");
      return json({ transfer: metadata(current) });
    }

    if (action === "prepare_accept") {
      const { data, error } = await admin.from("herdharbor_direct_animal_transfers")
        .select(`${META_COLUMNS},payload`)
        .eq("id", transferId)
        .eq("recipient_id", user.id)
        .maybeSingle();
      if (error) throw error;
      if (!data) return json({ error: "That transfer is not available to this account." }, 404);
      const current = await expireTransferIfDue(admin, data as TransferRow, user.id);
      if (!["pending", "accepted"].includes(current.status)) return json({ error: `This transfer is ${current.status}.` }, 409);
      await audit(admin, current.id, user.id, "prepared");
      return json({ transfer: { ...metadata(current), payload: data.payload } });
    }

    if (action === "complete_accept") {
      const { data: current, error: currentError } = await admin.from("herdharbor_direct_animal_transfers")
        .select(META_COLUMNS)
        .eq("id", transferId)
        .eq("recipient_id", user.id)
        .maybeSingle();
      if (currentError) throw currentError;
      if (!current) return json({ error: "That transfer is not available to this account." }, 404);
      const currentRow = await expireTransferIfDue(admin, current as TransferRow, user.id);
      if (currentRow.status === "accepted") return json({ transfer: metadata(currentRow), existing: true });
      if (currentRow.status !== "pending") return json({ error: `This transfer is ${currentRow.status}.` }, 409);
      const capacity = await readCapacity(admin,user.id,token,supabaseUrl);
      const {data,error}=await admin.rpc("herdharbor_direct_transfer_accept_checked",{
        p_transfer_id:transferId,p_recipient_id:user.id,...capacity
      });
      if(error)throw error;
      if(data?.status==="capacity")
        return json({error:"This transfer would exceed your independent animal allowance, including accepted transfers awaiting import. Finish imports and sync before retrying."},409);
      if(data?.status==="not_found")return json({error:"That transfer is not available to this account."},404);
      if(data?.status!=="accepted"||!data?.transfer)
        return json({error:"The transfer or cloud herd changed before acceptance. Sync and retry."},409);
      if(!data.existing)await audit(admin,data.transfer.id,user.id,"accepted");
      return json({transfer:metadata(data.transfer as TransferRow),existing:Boolean(data.existing)});
    }

    if (action === "decline") {
      const now = new Date().toISOString();
      const { data, error } = await admin.from("herdharbor_direct_animal_transfers")
        .update({ status: "declined", declined_at: now, updated_at: now })
        .eq("id", transferId)
        .eq("recipient_id", user.id)
        .eq("status", "pending")
        .select(META_COLUMNS)
        .maybeSingle();
      if (error) throw error;
      if (!data) return json({ error: "Only a pending transfer can be declined." }, 409);
      await audit(admin, data.id, user.id, "declined");
      return json({ transfer: metadata(data as TransferRow) });
    }

    if (action === "cancel") {
      const now = new Date().toISOString();
      const { data, error } = await admin.from("herdharbor_direct_animal_transfers")
        .update({ status: "cancelled", cancelled_at: now, updated_at: now })
        .eq("id", transferId)
        .eq("sender_id", user.id)
        .eq("status", "pending")
        .select(META_COLUMNS)
        .maybeSingle();
      if (error) throw error;
      if (!data) return json({ error: "Only a pending transfer can be cancelled by its seller." }, 409);
      await audit(admin, data.id, user.id, "cancelled");
      return json({ transfer: metadata(data as TransferRow) });
    }

    return json({ error: "Unsupported direct transfer action." }, 400);
  } catch (error) {
    console.error("HerdHarbor animal-transfer error:", error);
    const message = error instanceof Error ? error.message : "The direct transfer service could not complete the request.";
    return json({ error: message }, 400);
  }
});

(() => {
  "use strict";

  const release = globalThis.HerdHarborRelease || {};
  const VALID_ROLES = new Set(["owner", "admin", "user"]);
  const VALID_TIERS = new Set(["junior", "founder", "member", "business"]);
  const FREE_TIER = "free";
  const INCLUDED_ANIMALS = 5;
  const limitedTier = (tier) => tier === "junior" || tier === FREE_TIER;
  const profileTier = (tier) => normalize(tier) === FREE_TIER ? FREE_TIER
    : VALID_TIERS.has(normalize(tier)) ? normalize(tier) : "member";
  const INACTIVE_STATUSES = new Set(["sold", "deceased", "archived", "ancestor only"]);
  const FULL_FEATURES = Object.freeze({
    animalRecords: true,
    photos: true,
    identification: true,
    notes: true,
    health: true,
    pedigrees: true,
    breeding: true,
    litters: true,
    shows: true,
    exhibitors: true,
    tasks: true,
    backups: true,
    exports: true,
    cloudSync: true,
    genetics: true,
    finance: true,
    sales: true,
    production: true
  });
  const DEFAULT_PROFILE = Object.freeze({
    account_role: "user",
    membership_tier: "member",
    membership_source: "default",
    account_status: "active",
    override_expires_at: null,
    subscription_status: "not_configured",
    backend_ready: false
  });

  let rawProfile = { ...DEFAULT_PROFILE };
  let subscription = { status: "not_configured", tier: null, active: false };
  let access = null;
  let limitDialog = null;

  const clone = (value) => typeof structuredClone === "function"
    ? structuredClone(value)
    : JSON.parse(JSON.stringify(value));

  function normalize(value = "") {
    return String(value ?? "").trim().toLowerCase();
  }

  function validDate(value) {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function isExpiredOverride(profile = {}, now = new Date()) {
    if (normalize(profile.membership_source) !== "manual_override") return false;
    const expires = validDate(profile.override_expires_at);
    return Boolean(expires && expires.getTime() <= now.getTime());
  }

  function resolveEffectiveMembership(profile = {}, billing = {}, now = new Date()) {
    const storedTier = profileTier(profile.membership_tier);
    const source = normalize(profile.membership_source) || "default";

    if (source === "manual_override") {
      if (!isExpiredOverride(profile, now)) return { tier: storedTier, source, overrideExpired: false };
      if (release.featureFlags?.billingEnabled === true && billing.active && VALID_TIERS.has(normalize(billing.tier))) {
        return { tier: normalize(billing.tier), source: "subscription", overrideExpired: true };
      }
      return { tier: "member", source: "default", overrideExpired: true };
    }

    if (source === "founder" || storedTier === "founder") {
      return { tier: "founder", source: "founder", overrideExpired: false };
    }

    if (release.featureFlags?.billingEnabled === true && billing.active && VALID_TIERS.has(normalize(billing.tier))) {
      return { tier: normalize(billing.tier), source: "subscription", overrideExpired: false };
    }

    // Billing is intentionally disabled for the v1.6.1 review build. Preserve
    // the database tier and today's automatic Member access until activation.
    return { tier: storedTier, source, overrideExpired: false };
  }

  function normalizedAccess(profile = rawProfile, billing = subscription, now = new Date()) {
    const effective = resolveEffectiveMembership(profile, billing, now);
    const role = VALID_ROLES.has(normalize(profile.account_role)) ? normalize(profile.account_role) : "user";
    const storedTier = profileTier(profile.membership_tier);
    return {
      accountRole: role,
      membershipTier: storedTier,
      effectiveMembershipTier: effective.tier,
      membershipSource: effective.source,
      storedMembershipSource: normalize(profile.membership_source) || "default",
      subscriptionStatus: normalize(billing.status || profile.subscription_status || "not_configured"),
      accountStatus: normalize(profile.account_status || "active"),
      overrideExpiresAt: profile.override_expires_at || null,
      overrideExpired: effective.overrideExpired,
      maxActiveAnimals: limitedTier(effective.tier) ? INCLUDED_ANIMALS : null,
      features: { ...FULL_FEATURES },
      featureFlags: { ...(release.featureFlags || {}) },
      backendReady: profile.backend_ready === true
    };
  }

  function publish() {
    access = normalizedAccess();
    document.documentElement.dataset.hhAccountRole = access.accountRole;
    document.documentElement.dataset.hhMembershipTier = access.effectiveMembershipTier;
    document.dispatchEvent(new CustomEvent("herdharbor:membership-change", { detail: getAccount() }));
    return getAccount();
  }

  function applyAccessProfile(profile = {}) {
    rawProfile = { ...DEFAULT_PROFILE, ...profile };
    return publish();
  }

  function applySubscriptionState(next = {}) {
    subscription = {
      status: normalize(next.status || "not_configured"),
      tier: VALID_TIERS.has(normalize(next.tier)) ? normalize(next.tier) : null,
      active: next.active === true
    };
    return publish();
  }

  function getAccount() {
    // Re-evaluate on every policy read so a manual override cannot remain
    // effective merely because the app stayed open past its expiration time.
    access = normalizedAccess();
    return clone(access);
  }

  function getRole() { return getAccount().accountRole; }
  function getTier() { return getAccount().effectiveMembershipTier; }
  function getSource() { return getAccount().membershipSource; }
  function isOwner() { return getRole() === "owner"; }
  function isAdmin() { return getRole() === "admin"; }
  function canAccessAdmin() {
    const current = getAccount();
    return release.featureFlags?.adminMemberManagementEnabled === true
      && current.backendReady === true
      && current.accountStatus === "active"
      && (current.accountRole === "owner" || current.accountRole === "admin");
  }
  function getEffectiveEntitlements() {
    const current = getAccount();
    return { tier: current.effectiveMembershipTier, maxActiveAnimals: current.maxActiveAnimals, features: clone(current.features) };
  }

  function resolveProfile(profile = {}, billing = {}) {
    return clone(resolveEffectiveMembership(profile, billing, new Date()));
  }

  function isActiveAnimal(animal) {
    return Boolean(animal) && !INACTIVE_STATUSES.has(normalize(animal.status || "Active"));
  }

  // A status label cannot establish dependency. Require a reciprocal birth
  // link, matching dam, species and date, and a bounded number of live births.
  function capacity(animals, state = {}) {
    const rows = Array.isArray(animals) ? animals : [];
    const byId = new Map(rows.map(a => [a?.id, a]));
    const dependents = new Set(), born = new Set(), independent = new Set();
    const acquired = new Set((state.transfers || []).filter(t => normalize(t.direction) === "received").flatMap(t=>t.animalIds || []));
    const breeding = new Set((state.breedings || []).flatMap(b => [b.femaleId,b.maleId]).filter(Boolean));
    const species = value => globalThis.HerdHarborBreedingSchedule203?.canonicalSpecies?.(value) || normalize(value);
    for (const litter of state.litters || []) {
      const dam = byId.get(litter.damId);
      const alive = Number(litter.bornAlive);
      if (!litter.id || !dam || !dam.species || (dam.dob && dam.dob >= litter.birthDate) || normalize(dam.sex) !== "female" ||
          !Number.isSafeInteger(alive) || alive <= 0 || !Array.isArray(litter.offspringIds) ||
          !/^\d{4}-\d\d-\d\d$/.test(litter.birthDate) ||
          !Number.isFinite(Date.parse(litter.birthDate)) ||
          new Date(litter.birthDate).toISOString().slice(0,10) !== litter.birthDate) continue;
      const children = [...new Set(litter.offspringIds)].map(id => byId.get(id)).filter(a =>
        a && a.id && !acquired.has(a.id) && a.id !== dam.id &&
        (!a.ownerId || !dam.ownerId || a.ownerId === dam.ownerId) && a.damId === dam.id && a.dob === litter.birthDate &&
        (a.sourceBirthId === litter.id || (litter.canineWhelpingId && a.sourceBirthId === litter.canineWhelpingId)) &&
        species(a.species) === species(dam.species) && !a.birthProvenance && !a.acquiredDate &&
        !(Array.isArray(a.ownershipHistory) && a.ownershipHistory.some(h => normalize(h?.type) === "transfer")));
      if (children.length > alive) continue;
      const eligible = children.filter(a => {
        born.add(a.id);
        return isActiveAnimal(a) && !a.weanedDate && !a.retainedAt && !a.retained &&
          !breeding.has(a.id) && !["retained","breeding","weaned"].includes(normalize(a.status));
      });
      // Partial aggregate counts reduce slots without claiming which young weaned.
      const loss = Number(litter.lostBeforeWeaning || 0), weaned = Number(litter.weaned || 0);
      if (![loss,weaned].every(n => Number.isSafeInteger(n) && n >= 0)) continue;
      const slots = Math.max(0, alive - loss - weaned);
      eligible.slice(0,slots).forEach(a => dependents.add(a.id));
    }
    let count = 0;
    for (const a of rows) if (isActiveAnimal(a) && !dependents.has(a.id)) {
      count++;
      independent.add(a.id);
    }
    return {count, born, independent, dependents};
  }

  function activeAnimalCount(animals = [], state = window.HerdHarborApp?.getState?.() || {}) {
    return capacity(animals, state).count;
  }

  function capacityTransition(beforeAnimals, afterAnimals, beforeState, afterState, limit) {
    const from = capacity(beforeAnimals, beforeState);
    const to = capacity(afterAnimals, afterState);
    const before = from.count, after = to.count;
    const existing = new Set(beforeAnimals.filter(isActiveAnimal).map(a => a.id));
    const previouslyKnown = new Set(beforeAnimals.map(a => a.id));
    const acquisition = afterAnimals.some(a => isActiveAnimal(a) && !existing.has(a.id) &&
      (previouslyKnown.has(a.id) || !to.born.has(a.id)));
    const lifecycleOnly = !acquisition && afterAnimals.every(a => !isActiveAnimal(a) ||
      from.independent.has(a.id) || from.dependents.has(a.id) || to.born.has(a.id));
    return { allowed: limit === null || after <= limit || (after <= before && !acquisition) || lifecycleOnly,
      before, after, limit, remaining: limit === null ? null : Math.max(0, limit - after) };
  }

  function validateAnimalTransition(beforeAnimals = [], afterAnimals = [], beforeState = {}, afterState = beforeState) {
    return capacityTransition(beforeAnimals, afterAnimals, beforeState, afterState, getAccount().maxActiveAnimals);
  }

  function closeLimitDialog() {
    limitDialog?.remove();
    limitDialog = null;
  }

  function showJuniorLimit(details = {}) {
    closeLimitDialog();
    limitDialog = document.createElement("div");
    limitDialog.className = "hh-membership-backdrop";
    const planName = getTier() === FREE_TIER ? "Free" : "Junior";
    limitDialog.innerHTML = `
      <section class="hh-membership-dialog" role="dialog" aria-modal="true" aria-labelledby="hh-junior-limit-title">
        <span class="hh-membership-kicker">HerdHarbor ${planName}</span>
        <h2 id="hh-junior-limit-title">Your ${planName} herd is full</h2>
        <p>HerdHarbor ${planName} includes up to ${INCLUDED_ANIMALS} independent active animals. Dependent, unweaned young are excluded. You can continue viewing and managing your current animals, archive or mark an animal as sold when it leaves your project, or upgrade to Member for unlimited animals.</p>
        ${Number.isFinite(details.before) ? `<p class="hh-membership-usage"><strong>${details.before} active animal${details.before === 1 ? "" : "s"}</strong> · ${INCLUDED_ANIMALS} included</p>` : ""}
        <div class="hh-membership-actions">
          <button type="button" class="button button-primary" data-hh-upgrade-member>Upgrade to Member</button>
          <button type="button" class="button button-ghost" data-hh-limit-close>Not Now</button>
        </div>
      </section>`;
    limitDialog.addEventListener("click", (event) => {
      if (event.target === limitDialog || event.target.closest("[data-hh-limit-close]")) closeLimitDialog();
      if (event.target.closest("[data-hh-upgrade-member]")) {
        closeLimitDialog();
        document.dispatchEvent(new CustomEvent("herdharbor:request-upgrade", { detail: { tier: "member" } }));
      }
    });
    const limitDialogTarget = document.body || document.documentElement;
    if (limitDialogTarget) limitDialogTarget.appendChild(limitDialog);
    limitDialog.querySelector("[data-hh-limit-close]")?.focus();
  }

  function enforceAnimalTransition(beforeAnimals, afterAnimals, ...contexts) {
    const result = validateAnimalTransition(beforeAnimals, afterAnimals, ...contexts);
    if (!result.allowed) showJuniorLimit(result);
    return result.allowed;
  }

  function refresh() {
    return window.HerdHarborCloud?.refreshAccess?.() || Promise.resolve(getAccount());
  }

  // The transfer Edge Function imports this policy without loading any UI.
  if (typeof document === "undefined") {
    globalThis.HerdHarborAnimalCapacity = Object.freeze({capacity, capacityTransition});
    return;
  }
  document.addEventListener("herdharbor:access-profile", (event) => applyAccessProfile(event.detail || {}));
  document.addEventListener("herdharbor:billing-state", (event) => applySubscriptionState(event.detail || {}));
  document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeLimitDialog(); });

  access = normalizedAccess();
  window.HerdHarborMembership = Object.freeze({
    version: release.version || "1.6.1",
    getAccount,
    getAccess: getAccount,
    getRole,
    getTier,
    getSource,
    isOwner,
    isAdmin,
    canAccessAdmin,
    canAdministerMembers: canAccessAdmin,
    getEffectiveEntitlements,
    includedAnimals: INCLUDED_ANIMALS,
    resolveProfile,
    refresh,
    applyAccessProfile,
    applySubscriptionState,
    isActiveAnimal,
    activeAnimalCount,
    capacityTransition,
    validateAnimalTransition,
    enforceAnimalTransition,
    showJuniorLimit,
    inactiveStatuses: Object.freeze([...INACTIVE_STATUSES]),
    __test: Object.freeze({ resolveEffectiveMembership, normalizedAccess, isExpiredOverride })
  });
})();

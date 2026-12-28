(() => {
  "use strict";

  const VERSION = "1.8.1";
  const SUPABASE_URL = "https://okynebbksifqppwicghj.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_jxsX6uS9nnh2FOFtlSF9TA_8v6C7C09";
  const VALIDATE_URL = `${SUPABASE_URL}/functions/v1/registration-referral`;
  const CHOICE_KEY = "herdharbor_registration_choice_v181";
  const CHOICE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
  const INTERVAL_KEY = "herdharbor_subscription_interval_v1";
  const gateRestores = new WeakMap();
  let snapshot = null;
  let snapshotInFlight = null;
  let snapshotOwner = "";
  let snapshotGeneration = 0;
  const sessionUser = () => window.HerdHarborCloud?.getSession?.()?.user || null;
  const emailKey = value => String(value || "").trim().toLowerCase();

  // Public v1.8.1 billing is month-to-month only. This executes before the
  // Stripe provider so an old yearly browser preference cannot leak through.
  try { localStorage.setItem(INTERVAL_KEY, "month"); } catch {}

  const esc = (value = "") => String(value ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  const referral = (value = "") => String(value || "").trim().toUpperCase();

  function styles() {
    if (document.getElementById("hh-referral-policy-style")) return;
    const style = document.createElement("style");
    style.id = "hh-referral-policy-style";
    style.textContent = `
      .hh-signup-choice{display:grid;gap:10px;margin:0 0 14px}.hh-signup-choice h3{margin:0;color:#0D2540;font-size:1rem}
      .hh-signup-plan-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}.hh-signup-plan{position:relative;display:grid;gap:4px;min-height:86px;padding:11px;border:1px solid rgba(13,37,64,.18);border-radius:12px;background:rgba(255,255,255,.75);cursor:pointer}
      .hh-signup-plan input{position:absolute;top:10px;right:10px;width:auto!important;min-height:auto!important}.hh-signup-plan strong{color:#0D2540;padding-right:22px}.hh-signup-plan small{color:#65727E;line-height:1.3}.hh-signup-plan[data-coming-soon=true]{opacity:.62;cursor:not-allowed}
      .hh-signup-referral{display:grid;gap:5px}.hh-signup-referral input{text-transform:uppercase}.hh-referral-status{min-height:1.2em;margin:0;font-size:.84rem;font-weight:700}.hh-referral-status[data-tone=success]{color:#24643F}.hh-referral-status[data-tone=error]{color:#9B1C1C}.hh-referral-status[data-tone=info]{color:#0D5870}
      .hh-referral-code-box{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:10px 0}.hh-referral-code-box code{padding:8px 10px;border-radius:8px;background:rgba(13,37,64,.08);font-size:1rem;font-weight:800;letter-spacing:.04em}.hh-referral-progress-label{font-weight:800;color:#0D2540}
      @media(max-width:620px){.hh-signup-plan-grid{grid-template-columns:1fr}}
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function markup(context) {
    const name = context === "gate" ? "hh-gate-plan" : "hh-signup-plan";
    return `
      <section class="hh-signup-choice" data-hh-registration-choice="${context}">
        <h3>Choose your HerdHarbor plan</h3>
        <div class="hh-signup-plan-grid" role="radiogroup" aria-label="HerdHarbor plan">
          <label class="hh-signup-plan"><input type="radio" name="${name}" value="free" data-hh-signup-plan checked><strong>Free</strong><small>Core HerdHarbor access · 5 independent active animals.</small></label>
          <label class="hh-signup-plan"><input type="radio" name="${name}" value="junior" data-hh-signup-plan><strong>Junior</strong><small>Free youth plan · 5 independent active animals · managed by a parent or responsible adult.</small></label>
          <label class="hh-signup-plan"><input type="radio" name="${name}" value="member" data-hh-signup-plan><strong>Member</strong><small>1 month free from account creation · no card required · then $14.99/month if you subscribe.</small></label>
        </div>
        <details data-hh-referral-toggle><summary>Have a referral ID?</summary>
        <label class="hh-signup-referral">Referral ID <span class="hh-registration-note">Optional — leave this blank if nobody referred you.</span>
          <input type="text" maxlength="11" autocomplete="off" spellcheck="false" placeholder="HH-1234ABCD" data-hh-referral-input>
        </label>
        <p class="hh-referral-status" data-hh-referral-status aria-live="polite"></p>
        </details>
      </section>`;
  }

  function readChoice(email) {
    try {
      const value = JSON.parse(localStorage.getItem(CHOICE_KEY) || "null");
      if (!value?.createdAt || !value.choice || !emailKey(email) || value.email !== emailKey(email)) return null;
      if (Date.now() - Number(value.createdAt) > CHOICE_MAX_AGE_MS) {
        localStorage.removeItem(CHOICE_KEY);
        return null;
      }
      return value.choice;
    } catch { return null; }
  }

  function saveChoice(choice, email) {
    if (!emailKey(email)) return;
    try { localStorage.setItem(CHOICE_KEY, JSON.stringify({ createdAt: Date.now(), email: emailKey(email), choice })); } catch {}
  }
  function clearChoice() {
    try {
      const value = JSON.parse(localStorage.getItem(CHOICE_KEY) || "null");
      if (value && value.email === emailKey(sessionUser()?.email)) localStorage.removeItem(CHOICE_KEY);
    } catch {}
  }

  function signupPlan(value) { return value === "junior" || value === "member" ? value : "free"; }

  function formChoice(form) {
    return {
      requestedPlan: signupPlan(form.querySelector("[data-hh-signup-plan]:checked")?.value),
      referralCode: referral(form.querySelector("[data-hh-referral-input]")?.value || "")
    };
  }

  function fillChoice(form, signup = false) {
    const email = signup ? form.querySelector("#hh-signup-email")?.value : sessionUser()?.email;
    const choice = readChoice(email);
    const plan = signupPlan(choice?.requestedPlan ?? (signup ? undefined : sessionUser()?.user_metadata?.hh_signup_plan));
    const radio = form.querySelector(`[data-hh-signup-plan][value="${plan}"]`);
    if (radio) radio.checked = true;
    const input = form.querySelector("[data-hh-referral-input]");
    if (input) input.value = referral(choice?.referralCode || "");
    const toggle = form.querySelector("[data-hh-referral-toggle]");
    if (toggle && input?.value) toggle.open = true;
  }

  function message(form, text = "", tone = "") {
    const node = form.querySelector("[data-hh-referral-status]");
    if (!node) return;
    node.textContent = text;
    node.dataset.tone = tone;
  }

  async function validate(code) {
    const normalized = referral(code);
    if (!normalized) return { valid: true, blank: true };
    const response = await fetch(VALIDATE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: SUPABASE_PUBLISHABLE_KEY },
      body: JSON.stringify({ action: "validate", referralCode: normalized })
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || "Referral validation is temporarily unavailable. Clear the referral field to continue without a referral.");
    return body;
  }

  function bindInput(form) {
    const input = form.querySelector("[data-hh-referral-input]");
    if (!input || input.dataset.hhReferralBound === "1") return;
    input.dataset.hhReferralBound = "1";
    input.addEventListener("input", () => {
      input.value = referral(input.value).replace(/[^A-Z0-9-]/g, "").slice(0, 11);
      message(form, input.value ? "Referral ID will be verified before account completion." : "", "info");
    });
    input.addEventListener("blur", async () => {
      const code = referral(input.value);
      if (!code) return message(form);
      message(form, "Checking referral ID…", "info");
      try {
        const result = await validate(code);
        if (!form.isConnected || referral(input.value) !== code) return;
        message(form, result.valid ? "Referral ID verified." : "Invalid referral ID. Check it or clear the field to continue.", result.valid ? "success" : "error");
      } catch (error) {
        if (!form.isConnected || referral(input.value) !== code) return;
        message(form, error?.message || "Referral ID could not be checked.", "error");
      }
    });
  }

  async function completeChoice(form, owner) {
    if (!owner || owner !== sessionUser()?.id || !form.isConnected) throw new Error("The account changed. Sign in again.");
    // Never submit the temporary default while the saved server choice is loading.
    const restore = gateRestores.get(form);
    if (restore) {
      let restored = await restore.promise;
      if (owner !== sessionUser()?.id || !form.isConnected) throw new Error("The account changed. Sign in again.");
      if (!restored) restored = await restore.load();
      if (owner !== sessionUser()?.id || !form.isConnected) throw new Error("The account changed. Sign in again.");
      if (!restored) throw new Error("Saved plan and referral could not be checked. Please retry.");
    }
    const choice = formChoice(form);
    const email = sessionUser()?.email;
    saveChoice(choice, email);
    message(form, "Saving plan and referral choice…", "info");
    try {
      const result = await window.HerdHarborCloud.invokeFunctionWithDiagnostics("registration-referral", {
        action: "complete",
        requestedPlan: choice.requestedPlan,
        referralCode: choice.referralCode || null
      });
      if (owner !== sessionUser()?.id || !form.isConnected) throw new Error("The account changed. Sign in again.");
      if (!result?.complete) throw new Error("The signup choice could not be saved.");
      if (result.requestedPlan !== choice.requestedPlan) throw new Error("The saved plan is " + result.requestedPlan + ". Select that plan or contact support before completing registration.");
      if (choice.referralCode && result.referredBy !== choice.referralCode) throw new Error("A different referral choice was already saved. Use the saved choice or contact support.");
      clearSnapshot();
      document.dispatchEvent(new CustomEvent("herdharbor:registration-choice", { detail: { userId: owner, requestedPlan: result.requestedPlan } }));
      message(form, result.referredBy ? "Referral ID verified and attached to this account." : "Signup choice saved.", "success");
      return result;
    } catch (error) {
      if (owner === sessionUser()?.id && form.isConnected) {
        message(form, error?.message || "The signup choice could not be saved.", "error");
        const toggle = form.querySelector("[data-hh-referral-toggle]");
        if (toggle && choice.referralCode) toggle.open = true;
      }
      throw error;
    }
  }

  function installGate() {
    const form = document.getElementById("hh-registration-gate-form");
    if (!form || form.querySelector('[data-hh-registration-choice="gate"]')) return Boolean(form);
    const holder = document.createElement("div");
    holder.innerHTML = markup("gate");
    form.insertBefore(holder.firstElementChild, form.querySelector("[data-hh-registration-error]") || null);
    fillChoice(form);
    bindInput(form);
    const owner = sessionUser()?.id;
    let planEdited = false, referralEdited = false;
    const markEdited = event => {
      if (event.target?.matches?.("[data-hh-signup-plan]")) planEdited = true;
      if (event.target?.matches?.("[data-hh-referral-input]")) referralEdited = true;
    };
    form.addEventListener("input", markEdited);
    form.addEventListener("change", markEdited);
    if (owner && window.HerdHarborCloud?.invokeFunctionWithDiagnostics) {
      const current = () => form.isConnected && owner === sessionUser()?.id;
      const restore = { promise: null, load() {
        if (!current()) return Promise.resolve(false);
        restore.promise = Promise.resolve().then(() =>
          current() ? window.HerdHarborCloud.invokeFunctionWithDiagnostics("registration-referral", {action:"status"}) : null
        ).then(result => {
          if (!current() || typeof result?.complete !== "boolean") return false;
          if (!result.complete) return true;
          if (!planEdited) {
            const radio = form.querySelector(`[data-hh-signup-plan][value="${signupPlan(result.requestedPlan)}"]`);
            if (radio) radio.checked = true;
          }
          if (!referralEdited) {
            const input = form.querySelector("[data-hh-referral-input]");
            if (input) input.value = referral(result.referredBy || "");
            const toggle = form.querySelector("[data-hh-referral-toggle]");
            if (toggle && input?.value) toggle.open = true;
            // Clear any message about a stale locally restored code.
            message(form);
          }
          return true;
        }).catch(() => false);
        return restore.promise;
      }};
      gateRestores.set(form, restore);
      restore.load();
    }
    return true;
  }

  async function refreshSnapshot() {
    const owner = String(sessionUser()?.id || "");
    if (!owner || !window.HerdHarborCloud?.invokeFunction) return null;
    if (snapshotInFlight?.owner === owner) return snapshotInFlight.promise;
    const generation = snapshotGeneration;
    const request = window.HerdHarborCloud.invokeFunction("subscription-billing", { action: "snapshot" })
      .then(value => {
        if (generation !== snapshotGeneration || owner !== sessionUser()?.id) return null;
        snapshotOwner = owner;
        return (snapshot = value || null);
      }).catch(() => null)
      .finally(() => { if (snapshotInFlight?.promise === request) snapshotInFlight = null; });
    snapshotInFlight = { owner, promise: request };
    return request;
  }

  function clearSnapshot() {
    snapshotGeneration += 1;
    snapshot = null;
    snapshotOwner = "";
    snapshotInFlight = null;
  }

  function enhancePanel() {
    const panel = document.getElementById("hh-subscription-engine-panel");
    if (!panel || panel.hidden) return;
    const account = window.HerdHarborSubscriptionLaunch?.getAccount?.() || {};
    const founderEligible = String(account.effectiveMembershipTier || account.membershipTier || "").toLowerCase() === "founder";
    const founderPlan = panel.querySelector('[data-hh-plan="founder"]');
    if (founderPlan) founderPlan.hidden = !founderEligible; // Founder is visible only to accounts already granted Founder eligibility.
    const businessPlan = panel.querySelector('[data-hh-plan="business"]');
    if (businessPlan) {
      const button = businessPlan.querySelector("[data-hh-subscription-select]");
      if (button) { button.disabled = true; button.textContent = "Coming Soon"; button.title = "HerdHarbor Business is coming soon."; }
    }
    panel.querySelector(".hh-subscription-interval-switcher")?.setAttribute("hidden", "");

    const card = [...panel.querySelectorAll(".hh-subscription-card")]
      .find((node) => node.querySelector(".hh-subscription-kicker")?.textContent?.trim() === "Referral credits");
    if (!card) return;
    const data = (snapshotOwner === sessionUser()?.id ? snapshot?.referral : null) || {};
    const qualified = Math.max(0, Number(data.qualifiedReferrals ?? data.successfulReferrals ?? 0));
    const pending = Math.max(0, Number(data.pendingReferrals || 0));
    const progress = qualified % 5;
    const remaining = Math.max(0, Number(data.freeMonthsRemaining || 0));
    card.innerHTML = `
      <span class="hh-subscription-kicker">Referral credits</span><h3>${remaining} free Member month${remaining === 1 ? "" : "s"} available</h3>
      <div class="hh-referral-code-box"><span>Your Referral ID</span><code>${esc(data.code || "Loading…")}</code>${data.code ? '<button type="button" class="button button-ghost" data-hh-copy-referral>Copy</button>' : ""}</div>
      <p><strong>${qualified}</strong> qualified referral${qualified === 1 ? "" : "s"}${pending ? ` · ${pending} awaiting qualification` : ""}.</p>
      <div class="hh-subscription-progress" role="progressbar" aria-valuemin="0" aria-valuemax="5" aria-valuenow="${progress}"><span style="width:${Math.min(100, progress * 20)}%"></span></div>
      <p class="hh-referral-progress-label">${progress} of 5 qualified referrals toward your next free month.</p>
      <p class="hh-subscription-note">Every 5 qualified referrals = 1 Member subscription month credit. A referral qualifies after the referred Member completes the first successful monthly renewal.</p>`;
    card.querySelector("[data-hh-copy-referral]")?.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(String(data.code)); }
      catch { window.prompt("Copy your HerdHarbor Referral ID:", String(data.code)); }
    });
  }

  async function refreshPanel() { enhancePanel(); await refreshSnapshot(); enhancePanel(); }

  function boot() {
    styles();
    installGate();
    document.addEventListener("click", (event) => {
      if (event.target?.closest?.("[data-hh-subscription-engine-tab]")) setTimeout(() => void refreshPanel(), 0);
    }, true);
    document.addEventListener("herdharbor:auth-boundary", clearSnapshot);
    document.addEventListener("herdharbor:auth-session", (event) => {
      if (event.detail?.signedIn === false) {
        clearSnapshot();
        // Do not clear CHOICE_KEY here. Email-confirmation signups often remain
        // signed out until the confirmation link returns, and the plan/referral
        // choice must survive that transition for up to 24 hours.
      } else setTimeout(installGate, 0);
    });
    document.addEventListener("herdharbor:registration-profile", (event) => {
      if (event.detail?.complete === true) {
        clearChoice();
      } else {
        // Registration Safety creates the gate before publishing this event,
        // so the referral layer can attach without background polling.
        setTimeout(installGate, 0);
      }
    });
    document.addEventListener("herdharbor:subscription-engine-state", () => setTimeout(enhancePanel, 0));
  }

  window.HerdHarborReferralPolicy = Object.freeze({ version: VERSION, installGate, completeChoice, validateReferral: validate, refresh: refreshSnapshot, getSnapshot: () => snapshot && snapshotOwner === sessionUser()?.id ? JSON.parse(JSON.stringify(snapshot)) : null });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot, { once: true }); else boot();
})();

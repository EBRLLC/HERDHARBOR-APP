(() => {
  "use strict";

  const INTERVAL_KEY = "herdharbor_subscription_interval_v1";
  const CALL_TIMEOUT_MS = 15000;
  const ACCESS_REFRESH_TIMEOUT_MS = 5000;
  const ACTIVE = new Set(["active", "trialing", "past_due", "founder", "free_junior", "resubscribed"]);
  const PLAN_ORDER = ["junior", "founder", "member", "business"];
  const PRICING = Object.freeze({
    junior: Object.freeze({ month: 0, year: 0 }),
    founder: Object.freeze({ month: 799, year: 11000 }),
    member: Object.freeze({ month: 1499, year: 15000 }),
    business: Object.freeze({ month: 4999, year: 55000 })
  });

  let selectedInterval = "month";
  try { localStorage.setItem(INTERVAL_KEY, "month"); } catch {}
  let configured = false;
  let successRefreshInFlight = false;
  let checkoutReadyTimer = null;
  let lastMembershipSignature = "";
  let verifiedSnapshotUserId = null;
  let billingGeneration = 0;
  let checkoutState = "idle";
  let checkoutError = "";

  function sessionUserId() {
    try { return String(window.HerdHarborCloud?.getSession?.()?.user?.id || ""); }
    catch { return ""; }
  }

  function appReturnUrl() {
    return `${window.location.origin}${window.location.pathname}`;
  }

  function appReadyForBilling() {
    const signedIn = Boolean(sessionUserId());
    const authLocked = document.documentElement.classList.contains("hh-auth-locked");
    return signedIn && !authLocked;
  }

  function money(cents, interval) {
    if (cents === 0) return "Free";
    return `$${(Number(cents) / 100).toFixed(2)}/${interval === "year" ? "yr" : "mo"}`;
  }

  function formatDate(value) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    try { return new Intl.DateTimeFormat(undefined, { dateStyle: "long" }).format(date); }
    catch { return date.toLocaleDateString(); }
  }

  async function settleWithin(promise, timeoutMs = ACCESS_REFRESH_TIMEOUT_MS) {
    if (!promise || typeof promise.then !== "function") return null;
    let timeoutId = null;
    try {
      return await Promise.race([
        promise,
        new Promise((resolve) => {
          timeoutId = window.setTimeout(() => resolve(null), timeoutMs);
        })
      ]);
    } catch {
      return null;
    } finally {
      if (timeoutId != null) window.clearTimeout(timeoutId);
    }
  }

  async function refreshAccessBounded() {
    const refresh = window.HerdHarborCloud?.refreshAccess;
    if (typeof refresh !== "function") return null;
    return settleWithin(Promise.resolve().then(() => refresh()), ACCESS_REFRESH_TIMEOUT_MS);
  }

  async function call(action, payload = {}) {
    const cloud = window.HerdHarborCloud;
    if (!cloud?.invokeFunction) throw new Error("HerdHarbor secure billing is still starting. Try again in a moment.");
    if (!appReadyForBilling()) throw new Error("HerdHarbor secure billing will be available after sign-in finishes.");

    const owner = sessionUserId(), generation = billingGeneration;
    let timeoutId = null;
    try {
      const result = await Promise.race([
        cloud.invokeFunction("subscription-billing", { action, ...payload }),
        new Promise((_, reject) => {
          timeoutId = window.setTimeout(() => reject(new Error("The billing service took too long to respond. Try again.")), CALL_TIMEOUT_MS);
        })
      ]);
      if (!owner || owner !== sessionUserId() || generation !== billingGeneration || !appReadyForBilling()) {
        throw new Error("The signed-in account changed. Billing response discarded.");
      }
      return result;
    } finally {
      if (timeoutId != null) window.clearTimeout(timeoutId);
    }
  }

  function bridgeMembership(snapshot = {}) {
    const status = String(snapshot.status || "not_configured").toLowerCase();
    const tier = String(snapshot.plan || "").toLowerCase();
    const active = ACTIVE.has(status);
    const signature = `${status}|${tier}|${active ? "1" : "0"}`;
    if (signature === lastMembershipSignature) return;
    lastMembershipSignature = signature;
    window.HerdHarborMembership?.applySubscriptionState?.({ status, tier, active });
  }

  const provider = Object.freeze({
    name: "stripe",
    async getSubscriptionSnapshot() {
      if (!appReadyForBilling()) return null;
      const userId = sessionUserId();
      const snapshot = await call("snapshot");
      if (snapshot && userId && userId === sessionUserId()) verifiedSnapshotUserId = userId;
      bridgeMembership(snapshot || {});
      return snapshot;
    },
    createCheckoutSession(payload = {}) {
      const planId = String(payload.plan || payload.planId || "").toLowerCase();
      if (planId === "junior") throw new Error("HerdHarbor Junior is a free youth plan and does not use Stripe checkout.");
      return call("checkout", {
        planId,
        billingInterval: ["founder", "member"].includes(planId) ? "month" : selectedInterval,
        origin: appReturnUrl()
      });
    },
    createPortalSession() {
      return call("portal", { origin: appReturnUrl() });
    },
    async cancelSubscription() {
      const result = await call("cancel");
      await refreshAccessBounded();
      return result;
    },
    async reactivateSubscription() {
      const result = await call("reactivate");
      await refreshAccessBounded();
      return result;
    }
  });

  function setBillingInterval() {
    // Public Member checkout is monthly-only. Keep legacy price metadata for
    // future plans, but never let browser storage manufacture an unsupported
    // annual Member checkout request.
    selectedInterval = "month";
    try { localStorage.setItem(INTERVAL_KEY, "month"); } catch {}
    enhancePanel();
  }

  async function beginCheckout(planId, button) {
    if (checkoutState === "pending") return;
    checkoutState = "pending";
    checkoutError = "";
    if (button) {
      button.disabled = true;
      button.textContent = "Opening secure checkout…";
    }
    enhancePanel();
    try {
      const result = await provider.createCheckoutSession({ plan: planId });
      if (!result?.url) throw new Error("Checkout did not return a secure destination.");
      const url = new URL(result.url, window.location.href);
      if (!/^https?:$/.test(url.protocol)) throw new Error("Billing provider returned an unsafe destination.");
      window.location.assign(url.href);
    } catch (error) {
      checkoutState = "error";
      checkoutError = error?.message || "The billing request could not be completed.";
      enhancePanel();
      if (button) button.disabled = false;
    }
  }

  function accessExperience() {
    try {
      return window.HerdHarborSubscriptionLaunch?.getExperienceState?.() || {
        key: "checking",
        label: "Checking subscription status",
        verified: false,
        upgradeAvailable: false
      };
    } catch {
      return { key: "checking", label: "Checking subscription status", verified: false, upgradeAvailable: false };
    }
  }

  function ensureAccessStateCard(panel, experience, snapshot = {}) {
    let card = panel.querySelector("[data-hh-subscription-access-state]");
    if (!card) {
      card = document.createElement("section");
      card.className = "hh-subscription-card";
      card.dataset.hhSubscriptionAccessState = "true";
      const content = panel.querySelector(".hh-subscription-content");
      const hero = panel.querySelector(".hh-subscription-hero");
      if (content && hero) content.insertBefore(card, hero.nextSibling);
    }
    if (!card) return null;

    const ends = formatDate(experience.endsAt);
    let detail = "Your base HerdHarbor app remains available while subscription status is checked.";
    if (experience.key === "trial_active") {
      const days = Number(experience.daysRemaining || 0);
      detail = ends
        ? `No credit card is required to use the trial. ${days} day${days === 1 ? "" : "s"} remaining; Member trial ends ${ends}.`
        : "No credit card is required to use the trial.";
    } else if (experience.key === "paid_member") {
      detail = snapshot.status === "past_due"
        ? "Paid access is still available while Stripe retries payment. Use Manage billing to resolve the payment method."
        : `Paid ${String(snapshot.plan || "").toLowerCase() === "founder" ? "Founder" : "Member"} access is active.`;
    } else if (experience.key === "paid_access_ending") {
      detail = ends
        ? `Paid Member access remains active through ${ends}. After that, the adult account moves to Free and existing records stay intact.`
        : "Paid Member access is scheduled to end. After it ends, the adult account moves to Free and existing records stay intact.";
    } else if (experience.key === "free_adult") {
      detail = "Free includes up to 5 active animals. Existing herds above the allowance remain manageable but cannot increase until reduced or upgraded.";
    } else if (experience.key === "junior") {
      detail = "Junior remains a separate youth enrollment state with up to 5 active animals.";
    } else if (experience.key === "protected_access") {
      const founderEligible = snapshot.founderEligible === true
        || String(window.HerdHarborSubscriptionLaunch?.getAccount?.()?.membershipTier || "").toLowerCase() === "founder";
      detail = founderEligible && !snapshot.providerSubscriptionId
        ? "Founder pricing is $7.99/month. Set up secure billing to connect your discounted Founder subscription."
        : "Protected account access takes precedence over trial and Free policy.";
    } else if (experience.key === "status_unavailable") {
      detail = "Subscription status could not be refreshed. HerdHarbor startup and existing local records remain available; retry when connectivity returns.";
    }

    if (checkoutState === "pending") {
      detail = "Opening secure Stripe checkout. Your existing HerdHarbor access remains unchanged until checkout completes.";
    } else if (checkoutState === "error" && checkoutError) {
      detail = `Checkout could not be opened: ${checkoutError} Your current access is unchanged.`;
    }

    card.innerHTML = `
      <span class="hh-subscription-kicker">Access</span>
      <h3>${experience.label || "HerdHarbor access"}</h3>
      <p data-hh-subscription-access-detail></p>`;
    const paragraph = card.querySelector("[data-hh-subscription-access-detail]");
    if (paragraph) paragraph.textContent = detail;
    card.dataset.state = checkoutState === "pending" ? "checkout_pending"
      : checkoutState === "error" ? "checkout_error"
        : String(experience.key || "checking");
    return card;
  }

  function ensureFreeAdultCard(grid, isCurrent) {
    let card = grid.querySelector("[data-hh-free-adult-card]");
    if (!card) {
      card = document.createElement("article");
      card.className = "hh-subscription-plan-card";
      card.dataset.hhFreeAdultCard = "true";
      grid.insertBefore(card, grid.firstChild);
    }
    card.dataset.current = isCurrent ? "true" : "false";
    card.innerHTML = `
      <div>
        <span class="hh-subscription-kicker">${isCurrent ? "Current access" : "Free plan"}</span>
        <h3>Free</h3>
        <p class="hh-subscription-price">Free</p>
        <p>Up to 5 active animals with the same app features available to the Junior plan, without youth enrollment.</p>
      </div>
      ${isCurrent ? '<span class="hh-subscription-current">Current</span>' : '<span class="hh-subscription-note">Available without a subscription.</span>'}`;
    return card;
  }

  function enhancePanel() {
    const panel = document.getElementById("hh-subscription-engine-panel");
    if (!panel || panel.hidden) return;
    const grid = panel.querySelector(".hh-subscription-plan-grid");
    if (!grid) return;

    let switcher = panel.querySelector("[data-hh-stripe-interval-switcher]");
    if (!switcher) {
      switcher = document.createElement("div");
      switcher.className = "hh-subscription-interval-switcher";
      switcher.dataset.hhStripeIntervalSwitcher = "true";
      switcher.innerHTML = '<span class="hh-subscription-note">Member is currently offered month-to-month at $14.99/month.</span>';
      grid.parentElement?.insertBefore(switcher, grid);
    }

    panel.querySelectorAll(".hh-subscription-plan-card[data-hh-plan]").forEach((card) => {
      const planId = String(card.dataset.hhPlan || "").toLowerCase();
      if (!PLAN_ORDER.includes(planId)) return;
      card.dataset.hhStripePlan = planId;
      const price = card.querySelector(".hh-subscription-price");
      if (price) price.textContent = money(PRICING[planId][selectedInterval], selectedInterval);
      const choose = card.querySelector("[data-hh-subscription-select]");
      if (choose && planId === "junior") {
        choose.disabled = true;
        choose.textContent = "Junior enrollment";
        choose.title = "The free Junior plan is managed through HerdHarbor youth enrollment, not Stripe.";
      }
    });

    const snapshot = window.HerdHarborSubscriptionEngine?.getState?.() || {};
    const experience = accessExperience();
    const account = window.HerdHarborSubscriptionLaunch?.getAccount?.() || {};
    const founderEligible = snapshot.founderEligible === true
      || String(account.membershipTier || "").toLowerCase() === "founder"
      || String(account.effectiveMembershipTier || "").toLowerCase() === "founder";
    const status = String(snapshot.status || "").toLowerCase();
    const freeAdult = experience.key === "free_adult";
    ensureFreeAdultCard(grid, freeAdult);
    ensureAccessStateCard(panel, experience, snapshot);

    const heroStatus = panel.querySelector(".hh-subscription-hero p");
    const trialDate = formatDate(experience.endsAt || snapshot.trialEndsAt || snapshot.initialTrialEndsAt);
    if (heroStatus) {
      if (experience.key === "free_adult") {
        heroStatus.textContent = "Free keeps existing HerdHarbor records intact and includes up to 5 active animals. Upgrade to Member whenever you need unlimited active animals.";
      } else if (experience.key === "trial_active") {
        heroStatus.textContent = trialDate
          ? `Free Member Trial — access ends ${trialDate}. No credit card is required to begin or use the trial.`
          : "Free Member Trial — no credit card is required to begin or use the trial.";
      } else if (experience.key === "paid_access_ending") {
        heroStatus.textContent = trialDate
          ? `Paid Member access is scheduled to end ${trialDate}; Free follows automatically without deleting records.`
          : "Paid Member access is scheduled to end; Free follows automatically without deleting records.";
      } else if (experience.key === "paid_member") {
        heroStatus.textContent = status === "past_due"
          ? "Member access remains available while Stripe retries a payment. Manage billing to resolve the payment method."
          : "Paid Member access is active.";
      } else if (experience.key === "checking" || experience.key === "status_unavailable") {
        heroStatus.textContent = "Subscription status is resolving asynchronously. HerdHarbor startup and existing records are not blocked by billing.";
      }
    }

    const founderCard = panel.querySelector('[data-hh-stripe-plan="founder"]');
    if (founderEligible && founderCard && !snapshot.providerSubscriptionId) {
      let founderButton = founderCard.querySelector("[data-hh-founder-checkout]");
      if (!founderButton) {
        founderButton = document.createElement("button");
        founderButton.type = "button";
        founderButton.className = "button button-primary";
        founderButton.dataset.hhFounderCheckout = "true";
        founderCard.appendChild(founderButton);
      }
      founderButton.textContent = checkoutState === "pending" ? "Opening secure checkout…" : "Set up Founder billing — $7.99/mo";
      founderButton.disabled = checkoutState === "pending";
      if (founderButton.dataset.hhFounderCheckoutBound !== "true") {
        founderButton.dataset.hhFounderCheckoutBound = "true";
        founderButton.addEventListener("click", () => void beginCheckout("founder", founderButton));
      }
    }

    const memberCard = panel.querySelector('[data-hh-stripe-plan="member"]');
    if (freeAdult && memberCard) {
      memberCard.dataset.current = "false";
      memberCard.querySelector(".hh-subscription-current")?.remove();
    }

    const needsMemberCta = experience.key === "free_adult" || experience.key === "trial_active";
    if (needsMemberCta && memberCard) {
      let button = memberCard.querySelector("[data-hh-trial-member-checkout]");
      if (!button) {
        button = document.createElement("button");
        button.type = "button";
        button.className = "button button-primary";
        button.dataset.hhTrialMemberCheckout = "true";
        memberCard.appendChild(button);
      }
      button.textContent = checkoutState === "pending"
        ? "Opening secure checkout…"
        : freeAdult
          ? "Upgrade to Member"
          : (trialDate ? `Subscribe — billing starts ${trialDate}` : "Subscribe to Member");
      button.disabled = checkoutState === "pending";
      if (button.dataset.hhTrialCheckoutBound !== "true") {
        button.dataset.hhTrialCheckoutBound = "true";
        button.addEventListener("click", () => void beginCheckout("member", button));
      }
    }
  }

  function configure() {
    if (configured) return true;
    const engine = window.HerdHarborSubscriptionEngine;
    if (!engine?.configureProvider || !window.HerdHarborCloud?.invokeFunction) return false;
    engine.configureProvider(provider);
    configured = true;
    return true;
  }

  function hasCheckoutResult() {
    try { return Boolean(new URL(window.location.href).searchParams.get("subscription")); }
    catch { return false; }
  }

  async function refreshAfterCheckout() {
    if (successRefreshInFlight || !appReadyForBilling()) return;
    let url;
    try { url = new URL(window.location.href); } catch { return; }
    const result = url.searchParams.get("subscription");
    if (!result) return;

    url.searchParams.delete("subscription");
    url.searchParams.delete("session_id");
    window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
    if (result !== "success") {
      if (result === "canceled") {
        checkoutState = "error";
        checkoutError = "Checkout was canceled.";
        window.setTimeout(enhancePanel, 0);
      }
      return;
    }

    checkoutState = "pending";
    checkoutError = "";
    successRefreshInFlight = true;
    try {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        if (attempt) await new Promise((resolve) => window.setTimeout(resolve, 1000));
        await refreshAccessBounded();
        const snapshot = await provider.getSubscriptionSnapshot().catch(() => null);
        if (snapshot && ACTIVE.has(String(snapshot.status || "").toLowerCase())) {
          window.HerdHarborSubscriptionEngine?.applySnapshot?.(snapshot);
          break;
        }
      }
    } finally {
      successRefreshInFlight = false;
      checkoutState = "idle";
      checkoutError = "";
      window.setTimeout(enhancePanel, 0);
    }
  }

  function stopCheckoutReadyTimer() {
    if (checkoutReadyTimer != null) {
      window.clearInterval(checkoutReadyTimer);
      checkoutReadyTimer = null;
    }
  }

  function refreshCheckoutWhenReady() {
    if (!hasCheckoutResult()) {
      stopCheckoutReadyTimer();
      return;
    }
    if (checkoutReadyTimer != null) return;

    let attempts = 0;
    checkoutReadyTimer = window.setInterval(() => {
      attempts += 1;
      if (appReadyForBilling()) {
        stopCheckoutReadyTimer();
        void refreshAfterCheckout();
      } else if (attempts >= 40) {
        stopCheckoutReadyTimer();
      }
    }, 250);
  }

  function boot() {
    if (!configure()) {
      let attempts = 0;
      const timer = window.setInterval(() => {
        attempts += 1;
        if (configure() || attempts >= 40) window.clearInterval(timer);
      }, 250);
    }

    document.addEventListener("herdharbor:auth-boundary", () => {
      billingGeneration += 1;
      verifiedSnapshotUserId = null;
      lastMembershipSignature = "";
      checkoutState = "idle";
      checkoutError = "";
      stopCheckoutReadyTimer();
      window.HerdHarborMembership?.applySubscriptionState?.({ status: "not_configured", tier: "", active: false });
    });
    document.addEventListener("herdharbor:auth-session", (event) => {
      if (event.detail?.signedIn === true) {
        const currentUserId = sessionUserId();
        if (!currentUserId || verifiedSnapshotUserId !== currentUserId) verifiedSnapshotUserId = null;
        configure();
        refreshCheckoutWhenReady();
      } else if (event.detail?.signedIn === false) {
        billingGeneration += 1;
        verifiedSnapshotUserId = null;
        stopCheckoutReadyTimer();
      }
    });

    document.addEventListener("herdharbor:subscription-engine-state", () => window.setTimeout(enhancePanel, 0));
    document.addEventListener("click", (event) => {
      if (event.target?.closest?.("[data-hh-subscription-engine-tab]")) window.setTimeout(enhancePanel, 0);
    }, true);

    window.setTimeout(() => {
      enhancePanel();
      refreshCheckoutWhenReady();
    }, 0);
  }

  window.HerdHarborStripeSnapshotTrust = Object.freeze({
    isVerified: () => Boolean(sessionUserId()) && verifiedSnapshotUserId === sessionUserId()
  });

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot, { once: true });
  else boot();
})();
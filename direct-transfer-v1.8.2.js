(() => {
  "use strict";

  let epoch = 0;
  const owner = () => window.HerdHarborCloud?.getSession?.()?.user?.id;
  document.addEventListener("herdharbor:auth-boundary", () => {
    epoch++;
    identity = refreshInFlight = null;
    lastRefreshAt = 0;
    inbox = []; outbox = [];
    closeModal();
    document.querySelector("#hh-direct-transfer-panel")?.remove();
    document.querySelector(".hh-direct-nav-badge")?.remove();
    chip?.remove();
    chip = null;
    const current = epoch;
    setTimeout(() => { if (epoch === current && owner()) initialize(); }, 0);
  });
  const FUNCTION_NAME = "animal-transfer";
  const POLL_MS = 60_000;
  const Core = window.HerdHarborDirectTransferCore;
  if (!Core) return;

  let identity = null;
  let inbox = [];
  let outbox = [];
  let lastRefreshAt = 0;
  let refreshInFlight = null;
  let initialized = false;
  let observer = null;
  let renderQueued = false;
  let chip = null;

  const esc = (value) => String(value == null ? "" : value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
  const clean = (value) => String(value == null ? "" : value).trim();
  const formatDate = (value) => {
    if (!value) return "—";
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date.toLocaleDateString() : String(value);
  };

  function readState() {
    const live = window.HerdHarborApp?.getState?.();
    if (!live || !Array.isArray(live.animals)) throw new Error("Wait for your herd to load.");
    return JSON.parse(JSON.stringify({ transfers: [], sales: [], customers: [], ...live }));
  }

  function assertCurrent(start) {
    if (start !== epoch || !owner() || owner() !== window.HerdHarborStateStore?.activeOwnerId?.() ||
        !window.HerdHarborApp?.workspaceCurrent?.()) throw new Error("Account or herd changed. Reopen transfers to retry.");
  }

  function preflight(nextState, start) {
    assertCurrent(start);
    const before = window.HerdHarborApp.getState();
    if (!window.HerdHarborMembership?.enforceAnimalTransition?.(before.animals, nextState.animals, before, nextState))
      throw new Error("Check your membership allowance before accepting this transfer.");
    const check = window.HerdHarborBreedingIntegrity203?.validateMutation?.(before, nextState);
    if (!check?.ok) throw new Error(check?.errors?.[0]?.detail || "Transfer validation unavailable.");
  }

  function persistState(nextState, start) {
    preflight(nextState, start);
    if (window.HerdHarborApp.commitState(nextState) !== true)
      throw new Error("Local save failed. Reopen transfers and retry.");
    window.HerdHarborApp.refresh?.();
    // Only the cloud bridge can confirm a server receipt.
    return window.HerdHarborCloud.getSyncDetails?.()?.unsynced
      ? "Saved on this device. Cloud sync pending." : "Saved on this device. Check sync status for cloud confirmation.";
  }

  async function api(action, body = {}) {
    if (!window.HerdHarborCloud?.invokeFunction) throw new Error("The secure HerdHarbor transfer service is not ready yet.");
    const start = epoch, user = owner();
    const result = await window.HerdHarborCloud.invokeFunction(FUNCTION_NAME, { action, ...body });
    if (!user || start !== epoch || owner() !== user) throw new Error("Transfer session changed.");
    return result;
  }

  function toast(message, type = "info") {
    const node = document.createElement("div");
    node.className = `hh-direct-toast ${type}`;
    node.textContent = message;
    document.body.appendChild(node);
    requestAnimationFrame(() => node.classList.add("show"));
    setTimeout(() => {
      node.classList.remove("show");
      setTimeout(() => node.remove(), 250);
    }, 4200);
  }

  function closeModal() {
    document.querySelector("#hh-direct-transfer-modal")?.remove();
  }

  function openModal(title, body, subtitle = "HerdHarbor Direct Transfer") {
    closeModal();
    const overlay = document.createElement("div");
    overlay.id = "hh-direct-transfer-modal";
    overlay.className = "hh-direct-modal-backdrop";
    overlay.innerHTML = `
      <section class="hh-direct-modal" role="dialog" aria-modal="true" aria-labelledby="hh-direct-modal-title">
        <header>
          <div><span>${esc(subtitle)}</span><h2 id="hh-direct-modal-title">${esc(title)}</h2></div>
          <button type="button" class="hh-direct-close" data-hh-direct-close aria-label="Close">×</button>
        </header>
        <div class="hh-direct-modal-body">${body}</div>
      </section>`;
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay || event.target.closest?.("[data-hh-direct-close]")) closeModal();
    });
    document.body.appendChild(overlay);
    return overlay;
  }

  function customerForSale(state, sale) {
    return state.customers.find((customer) => String(customer.id) === String(sale?.customerId)) || {};
  }

  function saleSubjectLabels(state, sale) {
    return (Array.isArray(sale?.items) ? sale.items : []).map((item) => {
      const animal = state.animals.find((record) => String(record.id) === String(item.animalId));
      return animal?.name || animal?.tag || animal?.tattoo || "Unnamed animal";
    });
  }

  async function ensureIdentity() {
    if (identity) return identity;
    const response = await api("identity");
    identity = response?.identity || response || null;
    return identity;
  }

  async function refreshTransfers(force = false) {
    if (refreshInFlight) return refreshInFlight;
    if (!force && Date.now() - lastRefreshAt < POLL_MS) return { identity, inbox, outbox };
    const start = epoch;
    const transferPages = async action => {
      const transfers = [];
      let page = 0, result;
      do {
        result = await api(action,{page});
        if (start !== epoch) throw new Error("Transfer session changed.");
        if (Array.isArray(result?.transfers)) transfers.push(...result.transfers);
        page++;
      } while (result?.more === true);
      return {transfers};
    };
    refreshInFlight = (async () => {
      const [identityResult, inboxResult, outboxResult] = await Promise.all([
        api("identity"), transferPages("inbox"), api("outbox")
      ]);
      if (start !== epoch) throw new Error("Transfer session changed.");
      identity = identityResult?.identity || identityResult || null;
      inbox = Array.isArray(inboxResult?.transfers) ? inboxResult.transfers : [];
      outbox = Array.isArray(outboxResult?.transfers) ? outboxResult.transfers : [];
      lastRefreshAt = Date.now();
      updateNavBadge();
      renderSalesEnhancements(true);
      return { identity, inbox, outbox };
    })();
    try {
      return await refreshInFlight;
    } finally {
      if (start === epoch) refreshInFlight = null;
    }
  }

  function updateNavBadge() {
    const pendingCount = inbox.filter((row) => row.status === "pending" || (row.status === "accepted" && !localHasTransferReceipt(row.id))).length;
    const nav = document.querySelector('[data-route="sales"]');
    if (nav) {
      let badge = nav.querySelector(".hh-direct-nav-badge");
      if (!badge && pendingCount) {
        badge = document.createElement("span");
        badge.className = "hh-direct-nav-badge";
        nav.appendChild(badge);
      }
      if (badge) {
        badge.textContent = String(pendingCount);
        badge.hidden = !pendingCount;
      }
    }
    if (!chip && !pendingCount) return;
    if (!chip) {
      chip = document.createElement("button");
      chip.type = "button";
      chip.className = "hh-direct-incoming-chip";
      chip.hidden = true;
      chip.addEventListener("click", () => {
        document.querySelector('[data-route="sales"]')?.click();
        setTimeout(() => renderSalesEnhancements(false), 80);
      });
      document.body.appendChild(chip);
    }
    chip.textContent = pendingCount === 1 ? "1 incoming animal transfer" : `${pendingCount} incoming animal transfers`;
    chip.hidden = !pendingCount;
  }

  function localHasTransferReceipt(serverTransferId) {
    const state = window.HerdHarborApp?.getState?.();
    return (state?.transfers || []).some((record) =>
      String(record?.serverTransferId || "") === String(serverTransferId || "") &&
      String(record?.direction || "").toLowerCase() === "received"
    );
  }

  function transferCard(row, incoming = true) {
    const names = Array.isArray(row.subjectNames) && row.subjectNames.length
      ? row.subjectNames.join(", ")
      : `${row.subjectCount || 1} animal${Number(row.subjectCount || 1) === 1 ? "" : "s"}`;
    const status = String(row.status || "pending");
    return `<article class="hh-direct-card" data-hh-transfer-id="${esc(row.id)}">
      <div class="hh-direct-card-main">
        <strong>${esc(names)}</strong>
        <span>${incoming ? `From ${esc(row.senderDisplayName || "HerdHarbor member")}` : `To ${esc(row.recipientDisplayName || "HerdHarbor member")}`}</span>
        <small>${esc(row.sourceSaleNumber || row.transferId || "")}${row.saleDate ? ` · ${esc(formatDate(row.saleDate))}` : ""} · ${esc(status)}</small>
      </div>
      <div class="hh-direct-card-actions">
        ${incoming && status === "pending" ? `<button type="button" class="button button-primary" data-hh-review-transfer="${esc(row.id)}">Review</button>` : ""}
        ${incoming && status === "accepted" && !localHasTransferReceipt(row.id) ? `<button type="button" class="button button-primary" data-hh-finish-transfer="${esc(row.id)}">Finish import</button>` : ""}
        ${!incoming && status === "pending" ? `<button type="button" class="button button-ghost" data-hh-cancel-transfer="${esc(row.id)}">Cancel</button>` : ""}
      </div>
    </article>`;
  }

  function panelHtml() {
    const pending = inbox.filter((row) => row.status === "pending" || (row.status === "accepted" && !localHasTransferReceipt(row.id)));
    const recentOut = outbox.slice(0, 5);
    return `<section class="panel hh-direct-transfer-panel" id="hh-direct-transfer-panel">
      <div class="panel-header hh-direct-panel-header">
        <div><h3>HerdHarbor Direct Transfer</h3><small>Send sold animals, 3-generation pedigrees, and transferable genetics directly between member accounts.</small></div>
        <button type="button" class="button button-ghost" id="hh-direct-refresh">Refresh</button>
      </div>
      <div class="hh-direct-identity">
        <span>Your member transfer code</span><strong>${esc(identity?.memberCode || "Loading…")}</strong>
        <small>Share this code with a seller instead of your email when you prefer.</small>
      </div>
      <div class="hh-direct-columns">
        <div><h4>Incoming transfers ${pending.length ? `<span class="hh-direct-count">${pending.length}</span>` : ""}</h4>
          ${pending.length ? pending.map((row) => transferCard(row, true)).join("") : '<p class="hh-direct-empty">No pending animal transfers.</p>'}</div>
        <div><h4>Recent sent transfers</h4>
          ${recentOut.length ? recentOut.map((row) => transferCard(row, false)).join("") : '<p class="hh-direct-empty">No direct transfers sent yet.</p>'}</div>
      </div>
    </section>`;
  }

  function injectSaleButtons() {
    const state = window.HerdHarborApp?.getState?.();
    if (!state?.sales) return;
    document.querySelectorAll("#view-sales .data-table tbody tr").forEach((row) => {
      if (row.querySelector("[data-hh-direct-send]")) return;
      const saleNumber = clean(row.querySelector("td:first-child strong")?.textContent);
      const sale = state.sales.find((record) => clean(record.saleNumber) === saleNumber);
      if (!sale || String(sale.status).toLowerCase() !== "completed") return;
      const actionCell = row.querySelector("td:last-child");
      if (!actionCell) return;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "button button-ghost hh-direct-row-button";
      button.dataset.hhDirectSend = sale.id;
      button.textContent = "Send to member";
      actionCell.appendChild(button);
    });
  }

  function bindPanel() {
    const panel = document.querySelector("#hh-direct-transfer-panel");
    if (!panel || panel.dataset.bound === "1") return;
    panel.dataset.bound = "1";
    panel.addEventListener("click", async (event) => {
      const review = event.target.closest?.("[data-hh-review-transfer]");
      if (review) return openIncomingReview(review.dataset.hhReviewTransfer);
      const finish = event.target.closest?.("[data-hh-finish-transfer]");
      if (finish) return acceptIncoming(finish.dataset.hhFinishTransfer, true);
      const cancel = event.target.closest?.("[data-hh-cancel-transfer]");
      if (cancel) return cancelOutgoing(cancel.dataset.hhCancelTransfer);
      const refresh = event.target.closest?.("#hh-direct-refresh");
      if (refresh) {
        refresh.disabled = true;
        try { await refreshTransfers(true); } catch (error) { toast(error.message, "error"); }
        finally { refresh.disabled = false; }
      }
    });
  }

  function salesVisible() {
    const host = document.querySelector("#view-sales");
    return Boolean(host && host.offsetParent);
  }

  function renderSalesEnhancements(replacePanel = false) {
    const host = document.querySelector("#view-sales");
    if (!host || !host.offsetParent) return;
    const existing = host.querySelector("#hh-direct-transfer-panel");
    if (existing && replacePanel) existing.outerHTML = panelHtml();
    else if (!existing) {
      const toolbar = host.querySelector(".toolbar");
      if (toolbar) toolbar.insertAdjacentHTML("beforebegin", panelHtml());
      else host.insertAdjacentHTML("afterbegin", panelHtml());
    }
    bindPanel();
    injectSaleButtons();
  }

  function scheduleSalesEnhancements() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      if (!salesVisible()) return;
      const panel = document.querySelector("#view-sales #hh-direct-transfer-panel");
      if (!panel) renderSalesEnhancements(false);
      else injectSaleButtons();
    });
  }

  function openSendTransfer(saleId) {
    const state = readState();
    const sale = state.sales.find((record) => String(record.id) === String(saleId));
    if (!sale) return toast("That sale could not be found.", "error");
    if (String(sale.status).toLowerCase() !== "completed") return toast("Complete the sale before transferring an animal to another account.", "error");
    const customer = customerForSale(state, sale);
    const subjects = saleSubjectLabels(state, sale);
    const host = openModal("Send sold animal to a member", `
      <div class="hh-direct-summary">
        <strong>${esc(sale.saleNumber || sale.transferNumber)}</strong>
        <span>${esc(subjects.join(", ") || "Animal sale")}</span>
        <small>Identity and pedigree are required. Parentage evidence notes and references travel with the pedigree. Choose whether transferable genetics and ownership provenance are included. Private notes, financial records, health notes, customer records, and Marketplace messages are never transferred.</small>
      </div>
      <div class="hh-direct-review-grid">
        <div><span>Required</span><strong>Identity + pedigree</strong><small>Animal identity and available ancestors, up to 3 generations.</small></div>
        <label><span>Optional</span><strong><input id="hh-direct-include-genetics" type="checkbox" checked> Transferable genetics</strong><small>Structured genetics only; no private notes.</small></label>
        <label><span>Optional</span><strong><input id="hh-direct-include-history" type="checkbox" checked> Ownership provenance</strong><small>Sanitized ownership history only.</small></label>
      </div>
      <label class="hh-direct-field">Buyer email or HerdHarbor member code
        <div class="hh-direct-lookup-row">
          <input id="hh-direct-recipient" value="${esc(customer.email || "")}" placeholder="buyer@example.com or HH-XXXXXXXXXX" autocomplete="off">
          <button type="button" class="button button-primary" id="hh-direct-find-member">Find member</button>
        </div>
      </label>
      <div id="hh-direct-member-result" class="hh-direct-member-result" hidden></div>
      <p class="hh-direct-help">The buyer must accept the transfer before the animal is added to their HerdHarbor account.</p>`);

    let resolved = null;
    const lookup = host.querySelector("#hh-direct-recipient");
    const result = host.querySelector("#hh-direct-member-result");
    const findButton = host.querySelector("#hh-direct-find-member");
    const find = async () => {
      const recipient = clean(lookup.value);
      if (!recipient) return toast("Enter the buyer's HerdHarbor email or member code.", "error");
      findButton.disabled = true;
      result.hidden = false;
      result.innerHTML = "<span>Looking for member…</span>";
      try {
        const response = await api("resolve", { recipient });
        if (!response?.recipient) {
          resolved = null;
          result.innerHTML = '<strong>No matching HerdHarbor member found.</strong><span>Confirm the buyer email/code, or use the existing downloadable transfer file for a non-member buyer.</span>';
          return;
        }
        resolved = response.recipient;
        result.innerHTML = `<div><strong>${esc(resolved.displayName || "HerdHarbor member")}</strong><span>${esc(resolved.maskedEmail || resolved.memberCode || "Verified member")}</span></div>
          <button type="button" class="button button-primary" id="hh-direct-send-confirmed">Send transfer</button>`;
        result.querySelector("#hh-direct-send-confirmed").addEventListener("click", () => sendResolvedTransfer(sale.id, recipient, resolved, {
          genetics: host.querySelector("#hh-direct-include-genetics")?.checked !== false,
          ownershipHistory: host.querySelector("#hh-direct-include-history")?.checked !== false
        }));
      } catch (error) {
        resolved = null;
        result.innerHTML = `<strong>Member lookup failed.</strong><span>${esc(error.message)}</span>`;
      } finally {
        findButton.disabled = false;
      }
    };
    findButton.addEventListener("click", find);
    lookup.addEventListener("keydown", (event) => {
      if (event.key === "Enter") { event.preventDefault(); find(); }
    });
  }

  async function sendResolvedTransfer(saleId, recipientLookup, recipient, transferCategories = {}) {
    const button = document.querySelector("#hh-direct-send-confirmed");
    if (button) { button.disabled = true; button.textContent = "Sending…"; }
    try {
      const start = epoch;
      assertCurrent(start);
      let state = readState();
      const me = await ensureIdentity();
      const payload = Core.buildTransferPayload(state, saleId, {
        operationName: me?.displayName || state.profile?.operationName || "",
        ownerName: state.profile?.ownerName || "",
        memberCode: me?.memberCode || "",
        transferCategories: {
          genetics: transferCategories.genetics !== false,
          ownershipHistory: transferCategories.ownershipHistory !== false
        }
      });
      assertCurrent(start);
      const response = await api("create", { recipient: recipientLookup, payload });
      const transfer = response?.transfer;
      if (!transfer?.id) throw new Error("The secure transfer service did not return a transfer record.");

      assertCurrent(start);
      state = readState();
      const sale = state.sales.find((record) => String(record.id) === String(saleId));
      const now = new Date().toISOString();
      if (!state.transfers.some((record) => record.serverTransferId === transfer.id)) {
        const subjectIds = payload.subjectIds;
        state.transfers.push({
          id: `transfer_sent_${transfer.id}`,
          direction: "Sent",
          channel: "HerdHarbor Direct",
          transferId: payload.transferId,
          sourceSaleNumber: payload.sale?.saleNumber || "",
          serverTransferId: transfer.id,
          recipientName: recipient?.displayName || transfer.recipientDisplayName || "HerdHarbor member",
          animalIds: subjectIds,
          status: transfer.status || "pending",
          createdAt: now
        });
        subjectIds.forEach((animalId) => {
          const animal = state.animals.find((record) => String(record.id) === String(animalId));
          if (!animal) return;
          const history = Array.isArray(animal.ownershipHistory) ? animal.ownershipHistory : [];
          if (!history.some((row) => row?.transferId === payload.transferId)) {
            history.push({
              type: "transfer", date: sale?.saleDate || now, transferId: payload.transferId,
              sourceSaleNumber: payload.sale?.saleNumber || "",
              from: me?.displayName || state.profile?.operationName || "Seller",
              to: recipient?.displayName || transfer.recipientDisplayName || "HerdHarbor member"
            });
          }
          animal.ownershipHistory = history;
          animal.updatedAt = now;
        });
        try { persistState(state, start); } catch (error) { throw new Error("Transfer sent. Local history was not saved. " + error.message); }
      }
      closeModal();
      toast(`Transfer sent to ${recipient?.displayName || "the buyer"}. They can accept it from Sales & Customers.`, "success");
      await refreshTransfers(true);
    } catch (error) {
      toast(error.message || "The transfer could not be sent.", "error");
      if (button) { button.disabled = false; button.textContent = "Send transfer"; }
    }
  }

  async function openIncomingReview(transferId) {
    try {
      const response = await api("preview", { transferId });
      const transfer = response?.transfer;
      if (!transfer) throw new Error("That transfer is no longer available.");
      const subjectNames = Array.isArray(transfer.subjectNames) ? transfer.subjectNames : [];
      const host = openModal("Incoming animal transfer", `
        <div class="hh-direct-summary">
          <strong>${esc(subjectNames.join(", ") || `${transfer.subjectCount || 1} animal${Number(transfer.subjectCount || 1) === 1 ? "" : "s"}`)}</strong>
          <span>From ${esc(transfer.senderDisplayName || "HerdHarbor member")}</span>
          <small>${esc(transfer.sourceSaleNumber || transfer.transferId || "")}${transfer.saleDate ? ` · ${esc(formatDate(transfer.saleDate))}` : ""}</small>
        </div>
        <div class="hh-direct-review-grid">
          <div><span>Pedigree</span><strong>${Number(transfer.pedigreeRecordCount || 0)} animal records</strong><small>Subject animal plus available ancestors, up to 3 generations.</small></div>
          <div><span>Genetics</span><strong>${transfer.categories?.genetics ? (transfer.includesGenetics ? "Included" : "Approved; none recorded") : "Not included"}</strong><small>Only transferable structured genetics can be included.</small></div>
          <div><span>Ownership provenance</span><strong>${transfer.categories?.ownershipHistory ? "Included" : "Not included"}</strong><small>Sanitized transfer history only.</small></div>
        </div>
        <div class="hh-direct-privacy-note"><strong>Not transferred:</strong> seller financial data, customer records, private notes, health notes, Marketplace messages, and unrelated records.</div>
        <div class="hh-direct-modal-actions">
          <button type="button" class="button button-ghost" id="hh-direct-decline">Decline</button>
          <button type="button" class="button button-primary" id="hh-direct-accept">Accept & add to my animals</button>
        </div>`);
      host.querySelector("#hh-direct-decline")?.addEventListener("click", () => declineIncoming(transfer.id));
      host.querySelector("#hh-direct-accept")?.addEventListener("click", () => acceptIncoming(transfer.id));
    } catch (error) {
      toast(error.message, "error");
    }
  }

  async function acceptIncoming(transferId, recovery = false) {
    const button = document.querySelector("#hh-direct-accept") || Array.from(document.querySelectorAll("[data-hh-finish-transfer]")).find((node) => String(node.dataset.hhFinishTransfer || "") === String(transferId || ""));
    if (button) { button.disabled = true; button.textContent = recovery ? "Finishing import…" : "Accepting…"; }
    let serverAccepted = false;
    try {
      const start = epoch;
      const prepared = await api("prepare_accept", { transferId });
      const transfer = prepared?.transfer;
      if (!transfer?.payload) throw new Error("The transfer payload could not be loaded.");

      const options = {
        serverTransferId: transfer.id,
        senderDisplayName: transfer.senderDisplayName,
        recipientDisplayName: identity?.displayName || ""
      };
      preflight(Core.previewIncomingTransfer(readState(), transfer.payload, options).state, start);
      if (transfer.id !== transferId) throw new Error("Transfer identity changed. Reopen the inbox.");
      const receipt = await api("complete_accept", { transferId: transfer.id });
      if (receipt?.transfer?.status !== "accepted" || receipt.transfer.id !== transfer.id)
        throw new Error("Acceptance could not be confirmed. Refresh the inbox to check before retrying.");
      serverAccepted = true;
      assertCurrent(start);
      // Reapply against the latest herd, including intervening local edits.
      const applied = Core.applyIncomingTransfer(readState(), transfer.payload, options);
      const message = applied.alreadyImported ? "Already imported on this device." : persistState(applied.state, start);
      closeModal();
      toast(message, "info");
      await refreshTransfers(true);
    } catch (error) {
      const message = serverAccepted
        ? (error.message || "Transfer accepted securely, but this device has not finished importing it. Use Finish import to retry.")
        : (error.message || "The transfer could not be accepted.");
      toast(message, "error");
      if (button) {
        button.disabled = false;
        button.textContent = serverAccepted || recovery ? "Finish import" : "Accept & add to my animals";
      }
      refreshTransfers(true).catch(() => {});
    }
  }

  async function declineIncoming(transferId) {
    if (!window.confirm("Decline this animal transfer? The seller will see that it was declined.")) return;
    try {
      await api("decline", { transferId });
      closeModal();
      toast("Transfer declined.", "success");
      await refreshTransfers(true);
    } catch (error) { toast(error.message, "error"); }
  }

  async function cancelOutgoing(transferId) {
    if (!window.confirm("Cancel this pending direct transfer? The buyer will no longer be able to accept it.")) return;
    try {
      await api("cancel", { transferId });
      toast("Pending transfer cancelled.", "success");
      await refreshTransfers(true);
    } catch (error) { toast(error.message, "error"); }
  }

  function bindGlobalClicks() {
    document.addEventListener("click", (event) => {
      const send = event.target.closest?.("[data-hh-direct-send]");
      if (!send) return;
      event.preventDefault();
      openSendTransfer(send.dataset.hhDirectSend);
    });
  }

  function observeApp() {
    if (observer || !document.body) return;
    observer = new MutationObserver(scheduleSalesEnhancements);
    observer.observe(document.body, { childList: true, subtree: true });
  }

  async function initialize() {
    if (initialized) {
      try { await refreshTransfers(true); } catch (error) { console.warn("Unable to refresh transfers",error.message); }
      return;
    }
    initialized = true;
    bindGlobalClicks();
    observeApp();
    try {
      await refreshTransfers(true);
    } catch (error) {
      console.warn("HerdHarbor Direct Transfer inbox is temporarily unavailable:", error);
    }
    renderSalesEnhancements(false);
    window.addEventListener("focus", () => refreshTransfers(false).catch(() => {}));
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") refreshTransfers(false).catch(() => {});
    });
  }

  function waitForCloud(attempt = 0) {
    if (window.HerdHarborCloud?.invokeFunction && window.HerdHarborCloud?.getSession?.()?.user?.id) {
      initialize();
      return;
    }
    if (attempt > 120) return;
    setTimeout(() => waitForCloud(attempt + 1), 250);
  }

  window.HerdHarborDirectTransfers = Object.freeze({
    refresh: () => refreshTransfers(true),
    sendSale: openSendTransfer,
    review: openIncomingReview,
    accept: acceptIncoming,
    getIdentity: () => identity,
    getInbox: () => inbox.slice(),
    getOutbox: () => outbox.slice()
  });

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => waitForCloud(), { once: true });
  else waitForCloud();
})();

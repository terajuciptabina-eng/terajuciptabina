(() => {
  const AUTH_API = "https://auth.hellogomogie.com/api/subscription";
  const PRICE = "RM9.90";
  let verified = false;
  let busy = false;

  const $ = id => document.getElementById(id);
  const modal = () => $("paymentModal");
  const setLocked = locked => {
    if (typeof window.setDetailedQuotationLocked === "function") window.setDetailedQuotationLocked(!!locked);
    else {
      $("quotationContent")?.classList.toggle("quotation-locked", !!locked);
      $("quotationLockOverlay")?.classList.toggle("hidden", !locked);
    }
  };
  const showError = message => {
    let el = $("detailSubscriptionError");
    if (!el && modal()) {
      el = document.createElement("p");
      el.id = "detailSubscriptionError";
      el.className = "mt-4 text-sm text-red-700";
      modal().querySelector(".p-6")?.appendChild(el);
    }
    if (el) el.textContent = message;
  };
  async function api(method, body) {
    const response = await fetch(AUTH_API, {
      method,
      credentials: "include",
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store"
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || (response.status === 401 ? "Please sign in to your TERAJUWORKS account." : "Subscription service is temporarily unavailable."));
    return data;
  }
  function closeModal() {
    const el = modal();
    if (!el) return;
    el.classList.remove("open", "show");
    el.setAttribute("aria-hidden", "true");
  }
  function openModal() {
    const el = modal();
    if (!el) { showError("Subscription payment window is unavailable. Refresh the page and try again."); return; }
    const title = el.querySelector("[data-detailed-modal-title], h3");
    const price = el.querySelector("[data-detailed-price]");
    const note = el.querySelector("[data-detailed-promo-note]");
    if (title) title.textContent = "Detail Cost Estimate";
    if (price) price.textContent = PRICE + " / 30 days";
    if (note) note.textContent = "One account subscription unlocks Detail Cost Estimate in BuildPlanner and RenovationPlanner. Simple Cost Estimate remains free. Sandbox payment testing is enabled.";
    const desc = el.querySelector(".p-6 > p.mt-5");
    if (desc) desc.textContent = "Manual renewal. No automatic debit. Access remains active for 30 days after successful payment.";
    const button = $("paymentProceedButton");
    if (button) {
      button.textContent = "Continue to ToyyibPay Sandbox";
      button.onclick = window.startDetailedQuotationPayment;
      button.disabled = false;
    }
    const err = $("detailSubscriptionError");
    if (err) err.textContent = "";
    el.classList.add("open", "show");
    el.setAttribute("aria-hidden", "false");
  }
  let statusRefreshTimer = null;
  let latestStatus = null;

  function parseUtc(value) {
    if (!value) return null;
    const raw = String(value);
    const date = new Date(raw.includes("T") ? raw : raw.replace(" ", "T") + "Z");
    return Number.isNaN(date.getTime()) ? null : date;
  }
  function formatDate(value) {
    const date = parseUtc(value);
    return date ? new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(date) : "—";
  }
  function statusHost() {
    let host = $("detailSubscriptionStatus");
    if (host) return host;
    const main = document.querySelector("main");
    if (!main) return null;
    host = document.createElement("section");
    host.id = "detailSubscriptionStatus";
    host.className = "detail-subscription-status";
    host.setAttribute("aria-live", "polite");
    const anchor = main.querySelector(".planner-hero, .history-panel") || main.firstElementChild;
    if (anchor) main.insertBefore(host, anchor); else main.prepend(host);
    return host;
  }
  function renderStatus(status) {
    const host = statusHost();
    if (!host) return;
    latestStatus = status;
    const active = status.active === true;
    const remaining = Math.max(0, Number(status.remainingSeconds) || 0);
    const days = Math.ceil(remaining / 86400);
    const hours = Math.max(1, Math.ceil(remaining / 3600));
    const urgent = active && remaining <= 5 * 86400;
    const badge = active
      ? '<span class="ds-badge ds-active">ACTIVE</span>'
      : status.status === "expired" ? '<span class="ds-badge ds-expired">EXPIRED</span>' : '<span class="ds-badge ds-inactive">NOT SUBSCRIBED</span>';
    let headline, detail;
    if (active) {
      headline = remaining < 86400 ? hours + " hours left" : days + " days left";
      detail = "Access expires on " + formatDate(status.expiresAt) + ".";
    } else if (status.status === "expired") {
      headline = "Subscription expired";
      detail = "Your previous access ended on " + formatDate(status.expiresAt) + ".";
    } else {
      headline = "Unlock Detail Cost Estimate";
      detail = "Subscribe for RM9.90 / 30 days. One subscription covers BuildPlanner and RenovationPlanner.";
    }
    const action = !active || urgent
      ? '<button type="button" class="ds-action" id="detailSubscriptionAction">' + (active ? "Renew subscription" : status.status === "expired" ? "Renew subscription" : "Subscribe — RM9.90") + '</button>'
      : "";
    const renewalNote = active && !urgent ? "Manual renewal becomes available during the final 5 days." : "Manual renewal. No automatic debit.";
    host.innerHTML = '<div class="ds-card"><div class="ds-main"><div class="ds-heading"><strong>Detail Cost Estimate subscription</strong>' + badge + '</div><div class="ds-headline ' + (active ? "ds-good" : "") + '">' + headline + '</div><p class="ds-detail">' + detail + '</p><p class="ds-note">' + renewalNote + '</p></div><div class="ds-side">' + action + '</div></div>';
    $("detailSubscriptionAction")?.addEventListener("click", startRenewal);
  }
  function renderStatusError(message) {
    const host = statusHost();
    if (!host) return;
    host.innerHTML = '<div class="ds-card"><div><strong>Subscription status unavailable</strong><p class="ds-detail">' + String(message || "Please refresh the page.") .replace(/[&<>"]/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[ch])) + '</p></div></div>';
  }
  async function refreshSubscriptionStatus() {
    try {
      const status = await api("GET");
      renderStatus(status);
      return status;
    } catch (error) {
      renderStatusError(error.message);
      throw error;
    }
  }
  async function startRenewal() {
    const button = $("detailSubscriptionAction");
    if (button) { button.disabled = true; button.textContent = "Connecting to ToyyibPay…"; }
    try {
      if (typeof window.startDetailedQuotationPayment === "function" && modal()) {
        await window.startDetailedQuotationPayment();
        return;
      }
      const result = await api("POST", { action: "create", plannerType: location.pathname.toLowerCase().includes("renovation") ? "renovation" : "build" });
      if (result.alreadyActive) {
        renderStatus(result.subscription || latestStatus);
        return;
      }
      if (!result.paymentUrl) throw new Error("ToyyibPay did not return a payment link.");
      location.assign(result.paymentUrl);
    } catch (error) {
      renderStatusError(error.message);
    } finally {
      if (button && button.isConnected) { button.disabled = false; button.textContent = latestStatus?.active ? "Renew subscription" : "Subscribe — RM9.90"; }
    }
  }
  const statusStyle = document.createElement("style");
  statusStyle.textContent = ".detail-subscription-status{margin:0 auto 22px;max-width:1152px}.ds-card{display:flex;align-items:center;justify-content:space-between;gap:18px;padding:18px 20px;border:1px solid #dbe3ee;border-radius:18px;background:rgba(255,255,255,.96);box-shadow:0 8px 24px rgba(15,23,42,.06)}.ds-heading{display:flex;align-items:center;gap:10px;flex-wrap:wrap;color:#111827;font-size:15px}.ds-badge{display:inline-flex;border-radius:999px;padding:5px 10px;font-size:10px;font-weight:800;letter-spacing:.08em}.ds-active{background:#dcfce7;color:#166534}.ds-expired{background:#fee2e2;color:#991b1b}.ds-inactive{background:#e2e8f0;color:#475569}.ds-headline{margin-top:9px;font-size:clamp(22px,3vw,30px);font-weight:800;line-height:1.15;color:#111827}.ds-good{color:#15803d}.ds-detail,.ds-note{margin-top:5px;font-size:13px;line-height:1.5;color:#64748b}.ds-note{font-size:12px}.ds-side{flex-shrink:0}.ds-action{min-height:44px;padding:11px 17px;border:0;border-radius:12px;background:#111827;color:white;font-size:13px;font-weight:700}.ds-action:disabled{opacity:.55}@media(max-width:640px){.detail-subscription-status{margin-bottom:16px}.ds-card{align-items:stretch;flex-direction:column;padding:16px}.ds-side,.ds-action{width:100%}}";
  document.head.appendChild(statusStyle);

  async function refreshEntitlement() {
    const result = await api("GET");
    verified = result.active === true;
    return result;
  }

  window.closePaymentModal = closeModal;
  window.openDetailedQuotationPromo = async function() {
    try {
      const status = await refreshEntitlement();
      if (status.active) {
        setLocked(false);
        closeModal();
        return;
      }
      setLocked(true);
      openModal();
    } catch (error) {
      setLocked(true);
      openModal();
      showError(error.message);
    }
  };
  window.unlockDetailedQuotation = async function() {
    try {
      const status = await refreshEntitlement();
      if (!status.active) {
        setLocked(true);
        openModal();
        return false;
      }
      setLocked(false);
      closeModal();
      return true;
    } catch (error) {
      setLocked(true);
      showError(error.message);
      return false;
    }
  };
  window.confirmDetailedQuotationPromo = window.startDetailedQuotationPayment = async function() {
    if (busy) return;
    busy = true;
    const button = $("paymentProceedButton");
    if (button) { button.disabled = true; button.textContent = "Connecting to ToyyibPay Sandbox…"; }
    try {
      const result = await api("POST", {
        action: "create",
        plannerType: location.pathname.toLowerCase().includes("renovation") ? "renovation" : "build"
      });
      if (result.alreadyActive) {
        verified = true;
        setLocked(false);
        closeModal();
        return;
      }
      if (!result.paymentUrl) throw new Error("ToyyibPay did not return a payment link.");
      location.assign(result.paymentUrl);
    } catch (error) {
      showError(error.message);
      if (button) { button.disabled = false; button.textContent = "Continue to ToyyibPay Sandbox"; }
    } finally {
      busy = false;
    }
  };
  window.completeDetailedQuotationPayment = async function() {
    return window.unlockDetailedQuotation();
  };

  async function handlePaymentReturn() {
    const params = new URLSearchParams(location.search);
    const billCode = params.get("billcode");
    const orderId = params.get("order_id");
    if (params.get("subscription_payment") !== "1" && !billCode && !orderId) return;
    if (billCode && orderId) {
      try {
        const result = await api("POST", { action: "verify", billCode, orderId });
        if (result.paid) {
          verified = true;
          window.alert("Payment verified. Your Detail Cost Estimate subscription is active for 30 days.");
          await refreshSubscriptionStatus().catch(() => {});
        } else {
          window.alert(result.message || "Payment has not been confirmed yet.");
        }
      } catch (error) {
        window.alert(error.message);
      }
    }
    params.delete("subscription_payment");
    params.delete("status_id");
    params.delete("billcode");
    params.delete("order_id");
    params.delete("transaction_id");
    const query = params.toString();
    history.replaceState({}, document.title, location.pathname + (query ? "?" + query : "") + location.hash);
  }

  document.addEventListener("DOMContentLoaded", () => {
    handlePaymentReturn();
    refreshSubscriptionStatus().catch(() => {});
    statusRefreshTimer = window.setInterval(() => refreshSubscriptionStatus().catch(() => {}), 60000);
    const button = $("paymentProceedButton");
    if (button) {
      button.textContent = "Continue to ToyyibPay Sandbox";
      button.onclick = window.startDetailedQuotationPayment;
    }
  });
})();

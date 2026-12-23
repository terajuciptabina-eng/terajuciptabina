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
    const button = $("paymentProceedButton");
    if (button) {
      button.textContent = "Continue to ToyyibPay Sandbox";
      button.onclick = window.startDetailedQuotationPayment;
    }
  });
})();

/**
 * Shared controller for the FarmEZ forgot-password pages.
 *
 * Three steps on one card:
 *   1. identify  — email or mobile number, plus how to receive the code
 *   2. code      — enter the one-time code
 *   3. password  — set the new password
 *
 * Both Forgot_Password_Client.html and Forgot_Password_Agency.html call
 * initForgotPassword() with their role and login page.
 */
import { isEmail } from "./farmez-reset-verification.js";
import {
  sendResetPasswordEmail,
  friendlyResetError
} from "./firebase-password-service.js";

export function initForgotPassword({ role, loginPage }) {
  const el = (id) => document.getElementById(id);

  const steps = {
    identify: el("stepIdentify"),
    code: el("stepCode"),
    password: el("stepPassword")
  };

  const identifyForm = el("identifyForm");
  const identifier = el("identifier");
  const identifierError = el("identifierError");
  const channelInputs = Array.from(document.querySelectorAll('input[name="channel"]'));
  const sendBtn = el("sendCodeBtn");

  const codeForm = el("codeForm");
  const codeInput = el("otpInput");
  const codeError = el("otpError");
  const verifyBtn = el("verifyOtpBtn");
  const resendBtn = el("resendOtpBtn");
  const changeMethodBtn = el("changeMethodBtn");
  const countdownEl = el("otpCountdown");
  const sentMsgEl = el("otpSentMsg");
  const destinationEl = el("otpDestination");
  const statusBadge = el("otpStatusBadge");
  const demoBox = el("demoCodeBox");
  const demoCodeEl = el("demoCodeValue");

  const passwordForm = el("passwordForm");
  const newPassword = el("newPassword");
  const confirmPassword = el("confirmPassword");
  const passwordError = el("passwordError");
  const confirmError = el("confirmError");
  const resetBtn = el("resetBtn");

  const statusMsg = el("statusMsg");
  const subtitle = el("authSub");

  let request = null;
  let ticket = null;
  let countdownTimer = null;

  const SUBTITLES = {
    identify: "Enter your account email. FarmEZ will send a link to choose a new password.",
    code: "Enter the code we sent to confirm it's really you.",
    password: "Identity confirmed. Choose your new password."
  };

  /* ─── shared UI helpers ─── */

  function showStep(name) {
    Object.entries(steps).forEach(([key, node]) => {
      if (node) node.hidden = key !== name;
    });
    if (subtitle) subtitle.textContent = SUBTITLES[name];
    hideStatus();
  }

  function showStatus(msg, isError) {
    if (!statusMsg) return;
    statusMsg.style.display = "block";
    statusMsg.style.background = isError ? "#fde8e8" : "#e8f5e9";
    statusMsg.style.color = isError ? "#c62828" : "#2e7d32";
    statusMsg.textContent = msg;
  }

  function hideStatus() {
    if (statusMsg) statusMsg.style.display = "none";
  }

  function showFieldError(node, message) {
    if (!node) return;
    if (message) node.textContent = message;
    node.classList.add("show");
  }

  function clearFieldErrors() {
    [identifierError, codeError, passwordError, confirmError].forEach((n) => {
      if (n) n.classList.remove("show");
    });
  }

  function setBadge(state) {
    if (!statusBadge) return;
    statusBadge.classList.remove("otp-pending", "otp-verified");
    if (state === "verified") {
      statusBadge.textContent = "Code Verified";
      statusBadge.classList.add("otp-verified");
    } else {
      statusBadge.textContent = "Code Pending";
      statusBadge.classList.add("otp-pending");
    }
  }

  function selectedChannel() {
    const picked = channelInputs.find((i) => i.checked);
    return picked ? picked.value : "email";
  }

  function paintChannelSelection() {
    channelInputs.forEach((input) => {
      const card = input.closest(".reset-channel");
      if (card) card.classList.toggle("selected", input.checked);
    });
  }

  /* ─── resend countdown ─── */

  function stopCountdown() {
    if (countdownTimer) clearInterval(countdownTimer);
    countdownTimer = null;
    if (countdownEl) countdownEl.textContent = "";
    if (resendBtn) {
      resendBtn.disabled = false;
      resendBtn.classList.remove("disabled");
    }
  }

  function startCountdown() {
    const config = window.FarmEZOtpConfig || {};
    let remaining = config.resendCooldownSeconds || 60;
    if (resendBtn) {
      resendBtn.disabled = true;
      resendBtn.classList.add("disabled");
    }
    const tick = () => {
      if (countdownEl) countdownEl.textContent = `Resend available in ${remaining}s`;
      if (remaining <= 0) return stopCountdown();
      remaining -= 1;
    };
    tick();
    countdownTimer = setInterval(tick, 1000);
  }

  /* ─── step 1: send the code ─── */

  async function sendCode() {
    const value = identifier.value.trim();
    clearFieldErrors();
    if (!isEmail(value)) {
      showFieldError(identifierError, "Enter the email on your FarmEZ account. This beta sends the reset link by email.");
      return;
    }

    const button = sendBtn;
    const original = button ? button.innerHTML : "";
    if (button) {
      button.disabled = true;
      button.innerHTML = '<i class="fas fa-spinner fa-pulse"></i> Sending...';
    }

    try {
      await sendResetPasswordEmail(value);
      showStatus("If that email is registered, a reset link is on the way. Open it to choose a new password.", false);
      if (button) {
        button.disabled = false;
        button.innerHTML = original;
      }
      return;
    } catch (err) {
      showStatus(friendlyResetError(err), true);
      if (button) {
        button.disabled = false;
        button.innerHTML = original;
      }
      return;
    }
  }

  /* ─── step 2: verify the code ─── */

  async function verify() {
    showStatus("Open the reset link in your email to choose a new password.", false);
    return;
    clearFieldErrors();
    const entered = codeInput.value.trim();
    if (!entered) {
      showFieldError(codeError, "Enter the code you received.");
      return;
    }

    verifyBtn.disabled = true;
    const original = verifyBtn.innerHTML;
    verifyBtn.innerHTML = '<i class="fas fa-spinner fa-pulse"></i> Verifying...';

    try {
      const result = await verifyResetCode({ request, code: entered });
      ticket = result.ticket;
      stopCountdown();
      setBadge("verified");
      showStep("password");
      if (newPassword) newPassword.focus();
    } catch (err) {
      showFieldError(codeError, friendlyVerifyError(err));
    } finally {
      verifyBtn.disabled = false;
      verifyBtn.innerHTML = original;
    }
  }

  /* ─── step 3: set the new password ─── */

  async function savePassword() {
    showStatus("Open the reset link in your email to choose a new password.", false);
    return;
    clearFieldErrors();
    const pass = newPassword.value;
    const confirm = confirmPassword.value;
    let ok = true;

    if (!pass || pass.length < 6) {
      showFieldError(passwordError, "Password must be at least 6 characters.");
      ok = false;
    }
    if (pass !== confirm) {
      showFieldError(confirmError, "Passwords do not match.");
      ok = false;
    }
    if (!ok) return;

    resetBtn.disabled = true;
    resetBtn.innerHTML = '<i class="fas fa-spinner fa-pulse"></i> Saving...';
    showStatus("Updating your password...", false);

    try {
      await resetPasswordVerified({ ticket, newPassword: pass });
      showStatus("Password updated. You can now sign in with your new password.", false);
      resetBtn.innerHTML = 'Password Saved <i class="fas fa-check"></i>';
      setTimeout(() => { window.location.href = loginPage; }, 1200);
    } catch (err) {
      showStatus(friendlyResetError(err), true);
      resetBtn.disabled = false;
      resetBtn.innerHTML = 'Save New Password <i class="fas fa-check"></i>';
    }
  }

  /* ─── wiring ─── */

  channelInputs.forEach((input) => {
    input.addEventListener("change", paintChannelSelection);
  });
  paintChannelSelection();

  identifyForm.addEventListener("submit", (e) => {
    e.preventDefault();
    sendCode({ isResend: false });
  });

  codeForm.addEventListener("submit", (e) => {
    e.preventDefault();
    verify();
  });

  passwordForm.addEventListener("submit", (e) => {
    e.preventDefault();
    savePassword();
  });

  if (codeInput) {
    const maxLen = (window.FarmEZOtpConfig || {}).codeLength || 6;
    codeInput.addEventListener("input", () => {
      codeInput.value = codeInput.value.replace(/\D/g, "").slice(0, maxLen);
      if (codeError) codeError.classList.remove("show");
    });
  }

  if (resendBtn) {
    resendBtn.addEventListener("click", (e) => {
      e.preventDefault();
      if (resendBtn.disabled) return;
      sendCode({ isResend: true });
    });
  }

  if (changeMethodBtn) {
    changeMethodBtn.addEventListener("click", (e) => {
      e.preventDefault();
      stopCountdown();
      request = null;
      ticket = null;
      if (demoBox) demoBox.hidden = true;
      showStep("identify");
    });
  }

  // Prefill when the login page forwards an email address.
  const params = new URLSearchParams(location.search);
  if (params.get("email") && identifier) {
    identifier.value = params.get("email");
  }

  showStep("identify");
}

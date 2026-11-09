/**
 * FarmEZ password reset.
 *
 * Passwords live in Firebase Auth only. Reset emails are sent by Auth.
 * Firestore must not store a password, a hash used as a login fallback,
 * or a reversible password marker.
 */
import { auth } from "./firebase-config.js";
import { sendPasswordResetEmail } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js";

export async function sendResetPasswordEmail(email) {
  const trimmed = String(email || "").trim().toLowerCase();
  if (!trimmed || !/^[^\s@]+@([^\s@]+\.)+[^\s@]+$/.test(trimmed)) {
    throw new Error("Enter the email address on your FarmEZ account.");
  }
  try {
    await sendPasswordResetEmail(auth, trimmed);
  } catch (err) {
    const code = err && err.code;
    if (code === "auth/user-not-found") {
      return { ok: true };
    }
    throw err;
  }
  return { ok: true };
}

/** @deprecated Password changes go through the Firebase Auth email link. */
export async function resetPasswordVerified() {
  throw new Error("Open the reset link in your email to choose a new password.");
}

/** @deprecated Anyone who knew an email could call this. It no longer changes a password. */
export async function resetPasswordDirect() {
  throw new Error("Use Forgot Password. FarmEZ will email you a reset link.");
}

export function friendlyResetError(err) {
  if (!err) return "Could not send the reset email.";
  if (err.code === "auth/invalid-email") return "Enter a valid email address.";
  if (err.code === "auth/too-many-requests") return "Too many attempts. Please try again later.";
  if (err.code === "auth/network-request-failed") {
    return "Network error. Check your connection and try again.";
  }
  return err.message || "Could not send the reset email.";
}

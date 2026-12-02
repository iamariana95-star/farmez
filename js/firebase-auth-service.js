/*  FarmEZ — Firebase Authentication Service
 *  Handles registration, login, logout, and session persistence.
 */

import { auth, db, storage } from "./firebase-config.js";
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendEmailVerification,
  applyActionCode,
  updateProfile,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js";
import {
  doc, setDoc, getDoc, updateDoc, deleteField, serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import {
  ref, uploadBytes, getDownloadURL
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-storage.js";

/* ID files go to Cloud Storage. Local data URLs / markers are only a soft fallback if upload fails. */
const USE_CLOUD_STORAGE = true;
/** Keep embedded data URLs tiny so multi-doc profiles stay under Firestore's 1MB limit. */
const EMBEDDED_DOC_MAX_CHARS = 180000;
const PROFILE_WRITE_ATTEMPTS = 3;
const PROFILE_WRITE_TIMEOUT_MS = 25000;
const STORAGE_UPLOAD_ATTEMPTS = 3;

/* ─── helpers ─── */

function stampSavedRole(role) {
  if (!window.FarmEZSession) return;
  const kind = role === "agency" ? "agency" : (role === "admin" || role === "super_admin" ? "admin" : "client");
  window.FarmEZSession.stamp(kind);
}

/** Browser QuotaExceededError when localStorage cannot store the session key. */
function isBrowserStorageQuotaError(err) {
  if (!err) return false;
  const name = String(err.name || "");
  const code = err.code;
  const msg = String(err.message || err || "");
  return name === "QuotaExceededError"
    || code === 22
    || code === 1014
    || /quotaexceeded|exceeded the quota|storage quota|the quota/i.test(msg);
}

/** Drop cached portal blobs so a slim login session can fit. */
function clearBulkyLocalCaches() {
  const exact = ["farmez_job_flow", "farmez_agency_ratings"];
  exact.forEach((key) => {
    try { localStorage.removeItem(key); } catch (e) { /* ignore */ }
  });
  const drop = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (!key) continue;
    if (/^farmez_agency_.+_(workers|requests|assignments|messages|contracts|profile)$/.test(key)
      || /^farmez_client_.+_/.test(key)
      || /proof|fileData|contract_pdf/i.test(key)) {
      drop.push(key);
    }
  }
  drop.forEach((key) => {
    try { localStorage.removeItem(key); } catch (e) { /* ignore */ }
  });
}

function writeLocalStorage(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch (err) {
    if (!isBrowserStorageQuotaError(err)) throw err;
    clearBulkyLocalCaches();
    try {
      localStorage.setItem(key, value);
    } catch (err2) {
      if (isBrowserStorageQuotaError(err2)) {
        throw new Error(
          "Browser storage is full, so FarmEZ could not finish login. Clear site data for this site (or free disk space), then try Sign In again."
        );
      }
      throw err2;
    }
  }
}

function isBulkySessionValue(value) {
  if (typeof value === "string") {
    return value.length > 2048
      || /^data:/i.test(value)
      || /^localdoc:\/\//i.test(value)
      || /^pending:\/\//i.test(value);
  }
  if (Array.isArray(value)) {
    if (!value.length) return false;
    // Object arrays are crew/worker-like; keep short string lists (areas, skills).
    if (value[0] && typeof value[0] === "object") {
      try { return value.length > 5 || JSON.stringify(value).length > 4000; } catch (e) { return true; }
    }
    try { return value.length > 80 || JSON.stringify(value).length > 8000; } catch (e) { return true; }
  }
  if (value && typeof value === "object") {
    try { return JSON.stringify(value).length > 8000; } catch (e) { return true; }
  }
  return false;
}

/**
 * Login used to JSON.stringify the full Firestore profile (crew of up to 80 workers,
 * embedded document data URLs, etc.) into farmez_agency / farmez_user. That blows past
 * localStorage quota and surfaces as "…farmez_agency… exceeded the quota", blocking every login.
 */
function slimSessionRecord(userData) {
  const safe = { ...(userData || {}) };
  [
    "password_hash",
    "password_marker",
    "password_updated_at",
    "created_at",
    "updated_at",
    "crew",
    "workers",
    "assignments",
    "messages",
    "contracts",
    "requests"
  ].forEach((key) => { delete safe[key]; });

  Object.keys(safe).forEach((key) => {
    if (isBulkySessionValue(safe[key])) delete safe[key];
  });
  return safe;
}

function saveSession(role, userData) {
  const safe = slimSessionRecord(userData);
  writeLocalStorage("farmez_role", role);
  if (role === "agency") {
    // Drop leftover client seed sessions so agency seed-gates cannot fail open.
    localStorage.removeItem("farmez_user");
    localStorage.removeItem("farmez_logged_in");
    localStorage.removeItem("farmez_user_role");
    localStorage.removeItem("farmez_client_session_expires");
    writeLocalStorage("farmez_agency_logged_in", "true");
    const payload = JSON.stringify(safe);
    writeLocalStorage("farmez_agency", payload);
    writeLocalStorage("farmez_current_agency", payload);
    stampSavedRole(role);
    return;
  }
  if (role === "admin" || role === "super_admin") {
    writeLocalStorage("farmez_admin_logged_in", "true");
    writeLocalStorage("farmez_admin_session", JSON.stringify({
      id: safe.id,
      name: safe.name || safe.full_name || safe.email || "Admin",
      email: safe.email || "",
      role
    }));
    stampSavedRole(role);
    return;
  }
  // Drop leftover agency sessions when a client signs in.
  localStorage.removeItem("farmez_agency");
  localStorage.removeItem("farmez_agency_logged_in");
  localStorage.removeItem("farmez_current_agency");
  localStorage.removeItem("farmez_agency_session_expires");
  writeLocalStorage("farmez_logged_in", "true");
  writeLocalStorage("farmez_user_role", role || "client");
  writeLocalStorage("farmez_user", JSON.stringify(safe));
  stampSavedRole(role || "client");
}

function clearSession() {
  [
    "farmez_role",
    "farmez_user",
    "farmez_logged_in",
    "farmez_user_role",
    "farmez_agency",
    "farmez_agency_logged_in",
    "farmez_current_agency",
    "farmez_admin_session",
    "farmez_admin_logged_in",
    "farmez_client_session_expires",
    "farmez_agency_session_expires",
    "farmez_admin_session_expires"
  ].forEach((key) => localStorage.removeItem(key));
}

function getSession() {
  const role = localStorage.getItem("farmez_role");
  const raw  = localStorage.getItem("farmez_user");
  return role && raw ? { role, user: JSON.parse(raw) } : null;
}

function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label || "Operation"} timed out`)), ms);
    Promise.resolve(promise).then(
      (value) => { clearTimeout(timer); resolve(value); },
      (err) => { clearTimeout(timer); reject(err); }
    );
  });
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Could not read uploaded file"));
    reader.readAsDataURL(file);
  });
}

function looksLikeImageFile(file) {
  const type = String((file && file.type) || "").toLowerCase();
  if (type.startsWith("image/")) return true;
  const name = String((file && file.name) || "").toLowerCase();
  return /\.(png|jpe?g|webp|gif|heic)$/i.test(name);
}

/** Infer MIME so Storage rules (image/*|application/pdf) are not tripped by empty Windows MIME types. */
function inferContentType(file) {
  const type = String((file && file.type) || "").trim().toLowerCase();
  if (type.startsWith("image/") || type === "application/pdf" || type === "application/x-pdf") {
    return type === "application/x-pdf" ? "application/pdf" : type;
  }
  const name = String((file && file.name) || "").toLowerCase();
  if (name.endsWith(".pdf")) return "application/pdf";
  if (name.endsWith(".png")) return "image/png";
  if (/\.jpe?g$/.test(name)) return "image/jpeg";
  if (name.endsWith(".webp")) return "image/webp";
  if (name.endsWith(".gif")) return "image/gif";
  if (name.endsWith(".heic")) return "image/heic";
  return type || "application/octet-stream";
}

function friendlyStorageError(err) {
  const code = String((err && err.code) || "");
  const raw = String((err && err.message) || err || "");
  const blob = `${code} ${raw}`.toLowerCase();
  if (/unauthorized|permission-denied|403|forbidden/.test(blob)) {
    return "Document upload was blocked by Storage security rules. In Firebase Console → Storage → Rules, publish the project storage.rules, then retry.";
  }
  if (/bucket|not-found|404|does not exist|storage\/unknown|firebase storage has not been set up|err_failed/.test(blob)) {
    return "Firebase Storage is not enabled (or the bucket is missing). In Firebase Console → Build → Storage → Get started, then publish storage.rules and retry upload.";
  }
  if (/quota|resource-exhausted/.test(blob)) {
    return "Storage quota was exceeded. Try a smaller file, or free space in the Firebase project, then retry.";
  }
  if (/network|unavailable|timeout|timed out|retry-limit/.test(blob)) {
    return "Document upload timed out or lost connection. Check your network and try again.";
  }
  return raw.replace(/^Firebase:\s*Error\s*\(([^)]+)\)\.?$/i, "Document upload failed ($1).") || "Document upload to cloud storage failed.";
}

function isLocalDocRef(value) {
  return typeof value === "string" && (/^localdoc:\/\//i.test(value) || /^pending:\/\//i.test(value));
}

function isCloudDocUrl(value) {
  return typeof value === "string" && /^https?:\/\//i.test(value);
}

function isEmbeddedDocUrl(value) {
  return typeof value === "string" && /^data:/i.test(value);
}

/** Shrink images for Storage retry / local Firestore preview. */
async function compressImageFileToBlob(file, maxEdge = 960, quality = 0.72) {
  if (!file || !looksLikeImageFile(file)) return null;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close?.();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    return blob || null;
  } catch (e) {
    console.warn("Image compress skipped:", e.message || e);
    return null;
  }
}

async function compressImageFile(file, maxEdge = 960, quality = 0.72) {
  const blob = await compressImageFileToBlob(file, maxEdge, quality);
  if (!blob) return null;
  try {
    return await readFileAsDataUrl(blob);
  } catch (e) {
    console.warn("Image data-URL compress skipped:", e.message || e);
    return null;
  }
}

function localDocMarker(file) {
  const meta = {
    name: (file && file.name) || "document",
    size: (file && file.size) || 0,
    type: inferContentType(file),
    stored: "local"
  };
  return `localdoc://${encodeURIComponent(meta.name)}?size=${meta.size}&type=${encodeURIComponent(meta.type)}`;
}

async function storeDocumentLocally(file) {
  if (!file) return null;

  // Prefer a compressed preview so admins can still open image docs when Storage is down.
  // Oversized data URLs previously pushed client profiles over Firestore's 1MB doc limit.
  const compressed = await compressImageFile(file, 720, 0.58);
  if (compressed && compressed.length <= EMBEDDED_DOC_MAX_CHARS) {
    return compressed;
  }

  if (file.size <= 96 * 1024 && looksLikeImageFile(file)) {
    try {
      const raw = await readFileAsDataUrl(file);
      if (raw && raw.length <= EMBEDDED_DOC_MAX_CHARS) return raw;
    } catch (e) {
      console.warn("Local file read failed:", e.message);
    }
  }

  // Lightweight marker — registration can finish, but admin must ask for a Storage re-upload
  return localDocMarker(file);
}

async function uploadBytesWithRetry(storageRef, data, metadata) {
  let lastErr;
  for (let attempt = 1; attempt <= STORAGE_UPLOAD_ATTEMPTS; attempt += 1) {
    try {
      await withTimeout(uploadBytes(storageRef, data, metadata), 25000, "Storage upload");
      return await withTimeout(getDownloadURL(storageRef), 12000, "Storage download URL");
    } catch (err) {
      lastErr = err;
      console.warn(`Storage upload attempt ${attempt}/${STORAGE_UPLOAD_ATTEMPTS} failed:`, err && (err.code || err.message) || err);
      if (attempt < STORAGE_UPLOAD_ATTEMPTS) await sleep(700 * attempt);
    }
  }
  throw lastErr;
}

function shrinkProfilePayload(data) {
  const out = { ...data };
  Object.keys(out).forEach((key) => {
    const val = out[key];
    if (typeof val === "string" && val.startsWith("data:") && val.length > EMBEDDED_DOC_MAX_CHARS) {
      out[key] = `localdoc://oversized?chars=${val.length}`;
    }
  });
  return out;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableProfileError(err) {
  const code = String((err && err.code) || "");
  const msg = String((err && err.message) || err || "").toLowerCase();
  if (/resource-exhausted|unavailable|deadline-exceeded|aborted|internal|cancelled|timeout/i.test(code)) {
    return true;
  }
  if (/resource.?exhausted|quota|unavailable|deadline|timeout|network|temporar|try again/i.test(msg)) {
    return true;
  }
  return false;
}

async function writeProfileDoc(collectionName, uid, data) {
  const payload = shrinkProfilePayload(data);
  let lastErr;
  for (let attempt = 1; attempt <= PROFILE_WRITE_ATTEMPTS; attempt += 1) {
    try {
      await withTimeout(
        setDoc(doc(db, collectionName, uid), payload),
        PROFILE_WRITE_TIMEOUT_MS,
        "Saving account profile"
      );
      return payload;
    } catch (err) {
      lastErr = err;
      console.warn(`Profile write ${collectionName}/${uid} attempt ${attempt} failed:`, err && (err.code || err.message) || err);
      if (attempt >= PROFILE_WRITE_ATTEMPTS || !isRetryableProfileError(err)) break;
      await sleep(700 * attempt);
    }
  }
  throw lastErr;
}

async function getExistingProfile(collectionName, uid) {
  try {
    const snap = await withTimeout(getDoc(doc(db, collectionName, uid)), 12000, "Loading account profile");
    return snap.exists() ? snap.data() : null;
  } catch (err) {
    console.warn("Could not read existing profile:", err && (err.message || err));
    return null;
  }
}

/**
 * Upload an ID / permit / clearance to Firebase Storage.
 * Path includes the signed-in user so Storage rules can check ownership.
 * @param {File} file
 * @param {string} folder e.g. agencies/id_docs
 * @param {{ requireCloud?: boolean }} [options] requireCloud=true throws instead of local fallback (resubmit)
 */
async function uploadFile(file, folder, options = {}) {
  if (!file) return null;
  const requireCloud = !!(options && options.requireCloud);
  const uid = auth.currentUser && auth.currentUser.uid;

  if (!uid) {
    if (requireCloud) throw new Error("Sign in again before uploading documents.");
    return storeDocumentLocally(file);
  }

  if (!USE_CLOUD_STORAGE || !storage) {
    if (requireCloud) {
      throw new Error("Firebase Storage is not available in this browser session. Enable Storage in the Firebase Console, reload, and try again.");
    }
    console.warn("Storage unavailable — using local document fallback");
    return storeDocumentLocally(file);
  }

  const contentType = inferContentType(file);
  if (!/^image\//.test(contentType) && contentType !== "application/pdf") {
    throw new Error("Upload a photo or PDF. Other file types are not accepted.");
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error("That file is larger than 5 MB. Choose a smaller photo or PDF.");
  }

  const safeName = String(file.name || "document").replace(/[^\w.\-]+/g, "_");
  const basePath = `${folder}/${uid}`;

  try {
    const storageRef = ref(storage, `${basePath}/${Date.now()}_${safeName}`);
    return await uploadBytesWithRetry(storageRef, file, { contentType });
  } catch (firstErr) {
    // Retry as compressed JPEG when the original MIME/size/rules path fails for photos.
    if (/^image\//.test(contentType)) {
      try {
        const compressed = await compressImageFileToBlob(file, 1280, 0.78);
        if (compressed && compressed.size > 0 && compressed.size <= 5 * 1024 * 1024) {
          const jpgRef = ref(storage, `${basePath}/${Date.now()}_preview.jpg`);
          return await uploadBytesWithRetry(jpgRef, compressed, { contentType: "image/jpeg" });
        }
      } catch (compressErr) {
        console.warn("Compressed Storage upload also failed:", compressErr.message || compressErr);
      }
    }

    console.warn("Storage upload failed — falling back locally:", firstErr && (firstErr.code || firstErr.message) || firstErr);
    if (requireCloud) {
      throw new Error(friendlyStorageError(firstErr));
    }
    return storeDocumentLocally(file);
  }
}

function documentsNeedReupload(urls) {
  return (urls || []).some((u) => u && (isLocalDocRef(u) || isEmbeddedDocUrl(u)));
}

function documentsStorageStatus(urls) {
  const list = (urls || []).filter(Boolean);
  if (!list.length) return "none";
  if (list.every(isCloudDocUrl)) return "cloud";
  if (list.some(isCloudDocUrl)) return "partial";
  return "local_fallback";
}

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function friendlyAuthError(err) {
  const code = String((err && err.code) || "");
  const raw = String((err && err.message) || err || "");
  if (code === "auth/email-already-in-use") {
    return "This email already has an account. Use the same password to finish registration, or log in.";
  }
  if (code === "auth/invalid-email") {
    return "Please enter a valid email address.";
  }
  if (code === "auth/weak-password") {
    return "Password must be at least 6 characters.";
  }
  if (code === "auth/network-request-failed") {
    return "Network error. Check your connection and try again.";
  }
  if (code === "auth/operation-not-allowed") {
    return "Email registration is not enabled for this Firebase project.";
  }
  if (code === "auth/wrong-password" || code === "auth/invalid-credential") {
    return "This email already has an Auth account from an earlier attempt. Use the same password you used before to finish registration.";
  }
  if (code === "auth/too-many-requests") {
    return "Too many email attempts. Wait a few minutes, then try again.";
  }
  if (code === "resource-exhausted" || /resource.?exhausted|quota/i.test(raw)) {
    return "The database is temporarily over quota. Wait a minute, then press Register again with the same email and password to finish.";
  }
  if (code === "unavailable" || code === "deadline-exceeded" || /timed? ?out/i.test(raw)) {
    return "Saving your profile timed out. Press Register again with the same email and password — your Auth account is already created.";
  }
  if (code === "permission-denied") {
    return "Could not save your profile (permission denied). Stay signed in and try Register again.";
  }
  if (/Saving account profile timed out/i.test(raw)) {
    return "Saving your profile timed out. Press Register again with the same email and password to finish.";
  }
  const msg = raw || "Registration failed";
  return msg.replace(/^Firebase:\s*Error\s*\(([^)]+)\)\.?$/i, "Registration failed ($1).");
}

async function ensureAuthUser(emailNorm, password) {
  const current = auth.currentUser;
  if (current && normalizeEmail(current.email) === emailNorm) return current;
  // A previous address stays signed in until we sign it out. Otherwise the
  // verification message can be sent for that first address instead of the
  // one on the form (Gmail, Yahoo, Outlook, or any other inbox).
  if (current) {
    try { await signOut(auth); } catch (e) { /* the next sign-in replaces it */ }
  }
  try {
    const cred = await createUserWithEmailAndPassword(auth, emailNorm, password);
    return cred.user;
  } catch (err) {
    if (err && err.code === "auth/email-already-in-use") {
      try {
        const cred = await signInWithEmailAndPassword(auth, emailNorm, password);
        return cred.user;
      } catch (signInErr) {
        const code = signInErr && signInErr.code;
        if (code === "auth/wrong-password" || code === "auth/invalid-credential") {
          throw new Error(
            "This email already has an Auth account from an earlier registration attempt. Use that same password to finish, or reset the password from the login page."
          );
        }
        throw signInErr;
      }
    }
    throw err;
  }
}

function verificationContinueUrl() {
  const path = window.location.pathname.replace(/[^/]*$/, "email-verified.html");
  return `${window.location.origin}${path}`;
}

function waitForAuthUser(timeoutMs = 5000) {
  if (auth.currentUser) return Promise.resolve(auth.currentUser);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (user) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { unsub(); } catch (e) { /* ignore */ }
      resolve(user || null);
    };
    const unsub = onAuthStateChanged(auth, (user) => {
      if (user) finish(user);
    });
    const timer = setTimeout(() => finish(auth.currentUser), timeoutMs);
  });
}

async function sendRegistrationVerification({ email, password, displayName, code }) {
  const emailNorm = normalizeEmail(email);
  const passwordValue = String(password || "");
  const otp = String(code || "").replace(/\D/g, "");
  if (!emailNorm || !/^[^\s@]+@([^\s@]+\.)+[^\s@]+$/.test(emailNorm)) {
    throw new Error("Please enter a valid email address.");
  }
  if (passwordValue.length < 6) {
    throw new Error("Password must be at least 6 characters.");
  }
  try {
    const user = await ensureAuthUser(emailNorm, passwordValue);
    const name = String(displayName || "").trim().slice(0, 40);
    // The code is stored as the account name so the FarmEZ email greeting
    // contains it. Registration replaces that name with the person's real name.
    if (otp) {
      await updateProfile(user, { displayName: otp });
    } else if (name) {
      try { await updateProfile(user, { displayName: name }); } catch (e) { /* name is optional */ }
    }
    await user.reload();
    if (user.emailVerified) {
      if (name) {
        try { await updateProfile(user, { displayName: name }); } catch (e) { /* ignore */ }
      }
      return { ok: true, alreadyVerified: true, emailLink: true };
    }

    const settings = { url: verificationContinueUrl(), handleCodeInApp: false };
    try {
      await sendEmailVerification(user, settings);
    } catch (err) {
      if (err && (err.code === "auth/unauthorized-continue-uri" || err.code === "auth/invalid-continue-uri")) {
        await sendEmailVerification(user);
      } else {
        throw err;
      }
    }
    return { ok: true, emailLink: true };
  } catch (err) {
    throw new Error(friendlyAuthError(err));
  }
}

async function refreshVerifiedUser(user) {
  await user.reload();
  try { await user.getIdToken(true); } catch (e) { /* token refresh is optional */ }
  await user.reload();
  return !!user.emailVerified;
}

function assertSameEmail(user, expectedEmail) {
  const expected = normalizeEmail(expectedEmail);
  const actual = normalizeEmail(user && user.email);
  if (expected && actual && expected !== actual) {
    throw new Error("This code belongs to a different email. Press Resend email so a new code is sent to " + expected + ".");
  }
}

async function confirmRegistrationEmail(expectedEmail) {
  const user = await waitForAuthUser();
  if (!user) {
    throw new Error("Send the verification email first, and keep this registration page open.");
  }
  assertSameEmail(user, expectedEmail);
  const verified = await refreshVerifiedUser(user);
  if (!verified) {
    throw new Error("That email is not verified yet. Enter the 6-digit code from the message, or click the link, then try again.");
  }
  return { ok: true, email: user.email || "" };
}

async function applyRegistrationActionCode(actionCode, expectedEmail) {
  const code = String(actionCode || "").trim();
  if (!code) throw new Error("Paste the verification code from the email.");
  try {
    await applyActionCode(auth, code);
  } catch (err) {
    const kind = err && err.code;
    if (kind === "auth/invalid-action-code" || kind === "auth/expired-action-code") {
      const user = await waitForAuthUser(1500);
      if (user && await refreshVerifiedUser(user)) {
        assertSameEmail(user, expectedEmail);
        return { ok: true, email: user.email || "" };
      }
    }
    throw new Error(kind === "auth/expired-action-code"
      ? "That code has expired. Press Resend email and use the new message."
      : "That code was not accepted. Copy the 6-digit code from the email, or click the link in the message.");
  }
  const user = auth.currentUser;
  if (user) {
    await refreshVerifiedUser(user);
    assertSameEmail(user, expectedEmail);
  }
  return { ok: true, email: (user && user.email) || "" };
}

function sessionFromAgencyProfile(uid, data, agencyName) {
  const name = agencyName || data.agency_name || data.name || "";
  saveSession("agency", {
    id: uid,
    ...data,
    name,
    agencyName: name,
    agency_name: name,
    is_verified: data.is_verified ? 1 : 0,
    status: data.status || "pending"
  });
  return { success: true, uid, ...data, name, agencyName: name, agency_name: name };
}

function sessionFromClientProfile(uid, data, fullName) {
  const name = fullName || data.full_name || data.name || "";
  saveSession("client", {
    id: uid,
    ...data,
    name,
    fullName: name,
    is_verified: data.is_verified ? 1 : 0,
    status: data.status || "pending"
  });
  return { success: true, uid, ...data, name, fullName: name };
}

/* ─── Register Agency ─── */

async function registerAgency({ agencyName, contactNumber, email, password, serviceAreas, jobTypes, idDocument, clearanceDocument, latitude, longitude }) {
  try {
  const emailNorm = normalizeEmail(email);
  const user = await ensureAuthUser(emailNorm, password);
  const uid  = user.uid;
  if (agencyName) {
    try { await updateProfile(user, { displayName: String(agencyName) }); } catch (e) {}
  }

  // Resume interrupted registration: Auth user exists and profile was already written.
  const existing = await getExistingProfile("agencies", uid);
  if (existing && existing.email) {
    return sessionFromAgencyProfile(uid, existing, agencyName || existing.agency_name);
  }

  // Prefer Firebase Storage download URLs so admins can open permits from any machine.
  const [idDocUrl, clearanceDocUrl] = await Promise.all([
    uploadFile(idDocument, "agencies/id_docs"),
    uploadFile(clearanceDocument, "agencies/clearance_docs")
  ]);
  const docUrls = [idDocUrl, clearanceDocUrl].filter(Boolean);
  const storageStatus = documentsStorageStatus(docUrls);

  const data = {
    uid,
    agency_name:         agencyName,
    contact_number:      contactNumber,
    email:               emailNorm,
    service_areas:       Array.isArray(serviceAreas) ? serviceAreas : (serviceAreas || []),
    job_types:           jobTypes      || [],
    id_document:         idDocUrl,
    clearance_document:  clearanceDocUrl,
    documents_storage:   storageStatus,
    documents_need_reupload: documentsNeedReupload(docUrls),
    latitude:            latitude  || null,
    longitude:           longitude || null,
    is_verified:         false,
    status:              "pending",
    decline_count:       0,
    rejection_reason:    null,
    role:                "agency",
    created_at:          serverTimestamp()
  };

  const saved = await writeProfileDoc("agencies", uid, data);
  return sessionFromAgencyProfile(uid, saved, agencyName);
  } catch (err) {
    throw new Error(friendlyAuthError(err));
  }
}

/* ─── Register Client ─── */

async function registerClient({ fullName, contact, email, password, residentialAddress, farmLocation, idDocument, selfieDocument, titleDocument, latitude, longitude }) {
  try {
  const emailNorm = normalizeEmail(email);
  const user = await ensureAuthUser(emailNorm, password);
  const uid  = user.uid;
  if (fullName) {
    try { await updateProfile(user, { displayName: String(fullName) }); } catch (e) {}
  }

  // Resume interrupted registration: Auth user exists and profile was already written.
  const existing = await getExistingProfile("clients", uid);
  if (existing && existing.email) {
    return sessionFromClientProfile(uid, existing, fullName || existing.full_name);
  }

  const [idDocUrl, selfieUrl, titleUrl] = await Promise.all([
    uploadFile(idDocument, "clients/id_docs"),
    selfieDocument ? uploadFile(selfieDocument, "clients/selfie_docs") : Promise.resolve(""),
    titleDocument ? uploadFile(titleDocument, "clients/title_docs") : Promise.resolve("")
  ]);
  const docUrls = [idDocUrl, selfieUrl, titleUrl].filter(Boolean);
  const storageStatus = documentsStorageStatus(docUrls);

  // Residential address is contact info only — never treated as verified farm location.
  // farm_location stays empty until the client sets a farm site later (e.g. job posting).
  const address = String(residentialAddress || "").trim();

  const data = {
    uid,
    full_name:             fullName,
    contact,
    email:                 emailNorm,
    residential_address:   address,
    farm_location:         farmLocation || "",
    id_document:           idDocUrl,
    selfie_document:       selfieUrl || "",
    title_document:        titleUrl || "",
    documents_storage:     storageStatus,
    documents_need_reupload: documentsNeedReupload(docUrls),
    agency_id:             null,
    latitude:              latitude  || null,
    longitude:             longitude || null,
    is_verified:           false,
    status:                "pending",
    decline_count:         0,
    rejection_reason:      null,
    rejection_notes:       null,
    role:                  "client",
    created_at:            serverTimestamp()
  };

  const saved = await writeProfileDoc("clients", uid, data);
  return sessionFromClientProfile(uid, saved, fullName);
} catch (err) {
  throw new Error(friendlyAuthError(err));
}
}

/* ─── Login (multi-role) ─── */

async function stripStoredPasswords(col, id, data) {
  if (!data || (data.password_hash == null && data.password_marker == null)) return;
  try {
    await updateDoc(doc(db, col, id), {
      password_hash: deleteField(),
      password_marker: deleteField(),
      password_updated_at: deleteField()
    });
  } catch (e) {
    console.warn("Could not remove stored password fields:", e.message || e);
  }
}

function friendlyLoginError(err) {
  if (isBrowserStorageQuotaError(err)) {
    return "Browser storage is full, so FarmEZ could not finish login. Clear site data for this site (or free disk space), then try Sign In again.";
  }
  const code = String((err && err.code) || "");
  const raw = String((err && err.message) || err || "");
  if (code === "resource-exhausted" || /resource.?exhausted|quota.?exceeded|over quota/i.test(`${code} ${raw}`)) {
    return "The database is temporarily over quota. Wait a minute, then try Sign In again.";
  }
  return raw || "Login failed. Please try again.";
}

async function login(email, password, preferredRole) {
  const emailNorm = normalizeEmail(email);
  const roleMap = {
    agency: "agencies",
    client: "clients",
    worker: "workers",
    admin: "admins",
    agencies: "agencies",
    clients: "clients",
    workers: "workers",
    admins: "admins",
  };

  const rolesToCheck = preferredRole
    ? [roleMap[preferredRole] || preferredRole]
    : ["agencies", "clients", "workers", "admins"];

  let cred;
  try {
    cred = await signInWithEmailAndPassword(auth, emailNorm, password);
  } catch (authErr) {
    const code = authErr && authErr.code;
    if (code === "auth/invalid-credential" || code === "auth/wrong-password" || code === "auth/user-not-found" || code === "auth/invalid-email") {
      throw new Error("Invalid email or password.");
    }
    if (code === "auth/too-many-requests") {
      throw new Error("Too many attempts. Wait a few minutes, then try again.");
    }
    if (code === "auth/network-request-failed") {
      throw new Error("Network error. Check your connection and try again.");
    }
    throw new Error(friendlyLoginError(authErr));
  }
  const uid = cred.user.uid;

  try {
    for (const col of rolesToCheck) {
      const snap = await getDoc(doc(db, col, uid));
      if (!snap.exists()) continue;
      const data = snap.data();
      const role = data.role || col.replace(/s$/, "");
      await stripStoredPasswords(col, uid, data);
      const user = { id: uid, ...data };
      // Prefer slim portal helpers when present; otherwise saveSession strips heavy fields.
      if (role === "agency" && typeof window.persistAgencySession === "function") {
        window.persistAgencySession(user, user.email || emailNorm);
      } else if (role === "client" && typeof window.persistClientSession === "function") {
        window.persistClientSession(user, user.email || emailNorm);
      } else {
        saveSession(role, user);
      }
      return { success: true, role, user };
    }
  } catch (profileErr) {
    throw new Error(friendlyLoginError(profileErr));
  }

  throw new Error(
    "Account profile is incomplete (registration was interrupted). Return to Client or Agency registration with this same email and password to finish setup — you do not need a new email."
  );
}

/* ─── Admin Login ─── */

async function adminLogin(email, password, role) {
  const emailNorm = String(email || "").trim().toLowerCase();
  const cred = await signInWithEmailAndPassword(auth, emailNorm, password);
  const uid  = cred.user.uid;
  const snap = await getDoc(doc(db, "admins", uid));

  if (!snap.exists()) throw new Error("Admin account not found. Ask a super admin to create your account.");
  const data = snap.data();
  if (role && data.role !== role) throw new Error(`Not authorized as ${role}. This account is "${data.role}".`);

  saveSession(data.role, { id: uid, ...data });
  return { success: true, role: data.role, user: { id: uid, ...data } };
}

/* ─── Logout ─── */

async function logout() {
  await signOut(auth);
  clearSession();
}

/* ─── Auth State Observer ─── */

function onAuthChange(callback) {
  return onAuthStateChanged(auth, callback);
}

function localSessionActive() {
  const role = localStorage.getItem("farmez_role");
  const session = window.FarmEZSession;
  if (!session || !role) return false;
  if (role === "agency") return session.isActive("agency");
  if (role === "admin" || role === "super_admin") return session.isActive("admin");
  return role === "client" && session.isActive("client");
}

function loggedOutOnPurpose() {
  try { return sessionStorage.getItem("farmez_block_back") === "1"; } catch (e) { return false; }
}

/* Restore a Firebase login into the dashboard session after a refresh or a lost local session. */
async function resumeAuthSession() {
  try {
    if (typeof auth.authStateReady === "function") await auth.authStateReady();
    if (localSessionActive() || loggedOutOnPurpose()) return null;
    const user = auth.currentUser;
    if (!user) return null;
    const lookups = [
      ["clients", "client"],
      ["agencies", "agency"],
      ["admins", "admin"]
    ];
    for (let i = 0; i < lookups.length; i += 1) {
      const col = lookups[i][0];
      const fallback = lookups[i][1];
      const snap = await getDoc(doc(db, col, user.uid));
      if (!snap.exists()) continue;
      const data = snap.data() || {};
      const role = data.role || fallback;
      const record = Object.assign({}, data, {
        id: user.uid,
        email: data.email || user.email || ""
      });
      delete record.password_hash;
      delete record.password_marker;
      if (role === "agency" && typeof window.persistAgencySession === "function") {
        window.persistAgencySession(record, record.email);
      } else if (role === "admin" || role === "super_admin") {
        saveSession(role, record);
      } else if (typeof window.persistClientSession === "function") {
        window.persistClientSession(record, record.email);
      } else {
        saveSession(role === "agency" ? "agency" : "client", record);
      }
      return { role: role, user: record };
    }
  } catch (e) {
    console.warn("Could not restore the FarmEZ session", e && e.message ? e.message : e);
  }
  return null;
}

export {
  registerAgency,
  registerClient,
  sendRegistrationVerification,
  confirmRegistrationEmail,
  applyRegistrationActionCode,
  login,
  adminLogin,
  logout,
  onAuthChange,
  resumeAuthSession,
  getSession,
  clearSession,
  saveSession,
  uploadFile,
  isLocalDocRef,
  isCloudDocUrl,
  isEmbeddedDocUrl,
  friendlyStorageError
};

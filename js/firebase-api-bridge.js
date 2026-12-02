/*  FarmEZ — Firebase API Bridge
 *  Drop-in replacement for all fetch('api/...') calls.
 *  Exposes window.farmezAPI so existing inline scripts and JS files
 *  can call farmezAPI.login(...) instead of fetch('api/login.php', ...).
 *
 *  Load this as type="module" AFTER firebase-config.js in every HTML page.
 */

import {
  registerAgency, registerClient, sendRegistrationVerification, confirmRegistrationEmail, applyRegistrationActionCode, login, adminLogin, logout,
  getSession, clearSession, uploadFile, resumeAuthSession
} from "./firebase-auth-service.js?v=20261202quota";
import {
  getAgency, updateAgency, getVerifiedAgencies, getAgenciesWithLocation,
  getClient, updateClient,
  addWorker, getWorker, updateWorker, getWorkersByAgency, getAllWorkers,
  getAdmin, getAllAdmins, createAdmin,
  addNotification, subscribeNotifications,
  queryDocuments
} from "./firebase-db-service.js?v=20260301b";
import {
  createLaborRequest, getLaborRequest, updateLaborRequest,
  getLaborRequestsByClient, getLaborRequestsByAgency, getAllLaborRequests, subscribeLaborRequests,
  createAgencyListing, getAgencyListing, updateAgencyListing,
  getListingsByAgency, getActiveListings,
  getMatchesForRequest, getMatchesForAgency, getAllJobMatches,
  saveJobFlow, getJobFlow, patchWorkerAvailability, listJobFlows, subscribeJobFlows,
  saveAgencyRating, listAgencyRatings
} from "./firebase-posting-service.js?v=20261202agency01";
import {
  ensureLaborServicesSeeded, getLaborServices, addLaborService,
  updateLaborService, deactivateLaborService,
  recordUnrecognizedServices, getUnrecognizedServices,
  approveUnrecognizedService, dismissUnrecognizedService,
} from "./firebase-services-catalog.js";
import {
  sendMessage, getMessages, subscribeMessages
} from "./firebase-messages-service.js";
import {
  adminGetUsers, subscribeAdminUsers, adminGetUserDetail, adminVerifyUser, adminRejectUser,
  adminGetWorkers, adminUpdateWorker, resubmitDocuments, checkStatus,
  superAdminCreateAdmin, superAdminListAdmins, superAdminListUsers
} from "./firebase-admin-service.js?v=20261202docs";
import {
  matchRequestToAgencies, rematchAllOpenRequests, DEFAULT_WEIGHTS
} from "./firebase-matching-engine.js?v=20261202c";
import {
  resetPasswordDirect, resetPasswordVerified, sendResetPasswordEmail
} from "./firebase-password-service.js";
import { auth } from "./firebase-config.js";

/* ═══════════════════════════════════════════
   Expose everything on window.farmezAPI
   ═══════════════════════════════════════════ */

window.farmezAPI = {
  /* Auth */
  registerAgency,
  registerClient,
  sendRegistrationVerification,
  confirmRegistrationEmail,
  applyRegistrationActionCode,
  login,
  adminLogin,
  logout,
  getSession,
  clearSession,

  /* Agencies */
  getAgency,
  updateAgency,
  getVerifiedAgencies,
  getAgenciesWithLocation,

  /* Clients */
  getClient,
  updateClient,

  /* Workers */
  addWorker,
  getWorker,
  updateWorker,
  getWorkersByAgency,
  getAllWorkers,

  /* Admins */
  getAdmin,
  getAllAdmins,
  createAdmin,

  /* Labor Requests */
  createLaborRequest,
  getLaborRequest,
  updateLaborRequest,
  getLaborRequestsByClient,
  getLaborRequestsByAgency,
  getAllLaborRequests,
  subscribeLaborRequests,

  /* Agency Listings */
  createAgencyListing,
  getAgencyListing,
  updateAgencyListing,
  getListingsByAgency,
  getActiveListings,

  /* Job Matches */
  getMatchesForRequest,
  getMatchesForAgency,
  getAllJobMatches,
  saveJobFlow,
  getJobFlow,
  patchWorkerAvailability,
  listJobFlows,
  subscribeJobFlows,
  saveAgencyRating,
  listAgencyRatings,
  addNotification,
  subscribeNotifications,

  /* Labor service catalog (Admin + client autocomplete) */
  ensureLaborServicesSeeded,
  getLaborServices,
  addLaborService,
  updateLaborService,
  deactivateLaborService,
  recordUnrecognizedServices,
  getUnrecognizedServices,
  approveUnrecognizedService,
  dismissUnrecognizedService,

  /* Matching Engine */
  matchRequestToAgencies,
  rematchAllOpenRequests,
  DEFAULT_WEIGHTS,

  /* Password reset */
  resetPasswordDirect,
  resetPasswordVerified,
  sendResetPasswordEmail,

  /* Messages */
  sendMessage,
  getMessages,
  subscribeMessages,

  /* Admin Operations */
  adminGetUsers,
  subscribeAdminUsers,
  adminGetUserDetail,
  adminVerifyUser,
  adminRejectUser,
  adminGetWorkers,
  adminUpdateWorker,
  resubmitDocuments,
  checkStatus,

  /* Super Admin */
  superAdminCreateAdmin,
  superAdminListAdmins,
  superAdminListUsers,

  /* Upload */
  uploadFile,

  /* Wait until Firebase Auth has restored the signed-in user (needed before Firestore writes). */
  waitForAuth: async function waitForAuth() {
    try {
      if (typeof auth.authStateReady === "function") await auth.authStateReady();
    } catch (e) { /* still report whoever is signed in */ }
    return auth.currentUser ? auth.currentUser.uid : null;
  },

  /* Generic query */
  queryDocuments
};

console.log("🔥 FarmEZ Firebase API Bridge loaded — all API calls now use Firestore");

/* Dispatch a custom event so non-module scripts know the API is ready */
window.dispatchEvent(new Event('farmezAPIReady'));

resumeAuthSession().finally(function () {
  window.dispatchEvent(new Event('farmez-auth-resume'));
});

/* Helper: wraps a callback to run when farmezAPI is available */
window.whenFarmezReady = function(callback) {
  if (window.farmezAPI) { callback(); return; }
  window.addEventListener('farmezAPIReady', callback, { once: true });
};

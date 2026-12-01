# Firestore usage audit

Audit only. No application code, rules, or data were changed.

Counts below are **document reads and writes**, using Firestore’s rule: a query or listener snapshot bills one read per document returned (minimum one read for an empty query), and `getDoc` bills one read even when the document is missing. Live collection sizes are not known from the source, so session totals use a labeled example (40 agencies, 80 clients, 200 workers, 30 ratings, 40 job flows, 40 labor requests, 20 notifications, 25 labor services).

Listeners are not unsubscribed on `pagehide`. A full navigation destroys the page, so the leak is a tab that stays open, plus any second listener opened on the same page. `js/session-guard.js` polls local session expiry every 20 seconds and does not touch Firestore.

## Ranked by reads and writes per session

| Rank | Path | Why it dominates |
|---|---|---|
| 1 | Admin dashboard left open | Two unbounded listeners, plus a full `job_flows` read every 20 seconds |
| 2 | `matching-test.html` “Run Matching Now” | Repeats a full-catalog match for every open labor request, and writes matches |
| 3 | Agency verified dashboard | Every `renderAll()` re-reads matches and rewrites the agency document |
| 4 | Client verified dashboard load, and each job post | Load reads every agency and every rating; a post reads every agency, listing, and worker |
| 5 | Pending client/agency dashboard | Status read every 12 seconds and a message query every 15 seconds |
| 6 | Login and registration | One to four operations. Not the quota driver |

Illustrated admin hour: listener open costs about 120 reads (40 agencies + 80 clients). The 20-second poll then costs `180 × 40 = 7,200` `job_flows` reads. One admin tab for about six hours can spend the 50,000-read free daily quota by itself. Opening Reports adds another full pass over workers, labor requests, job matches, and job flows.

Illustrated client dashboard open: about 40 + 30 + 16 + 5 + 40 + 20 ≈ 150 reads before anyone posts a job. One post then reads all agencies, active listings, and all workers again (about 40 + listings + 200) and writes up to 10 match documents.

Illustrated agency session with 20 screen refreshes: each refresh reads that agency’s matches and up to 5 labor requests, then writes the agency document. Twenty clicks are roughly 300 reads and 20 writes on top of the page-load listeners.

## 1. `onSnapshot` listeners

`subscribeCollection` in `js/firebase-db-service.js` builds `where` filters only. It never adds `limit()`. The returned unsubscribe function is often ignored.

| Listener | Opened from | Filter / size | Unsubscribed? |
|---|---|---|---|
| `notifications` | `FarmEZNotifications.mountBell` in `js/farmez-notifications.js`, called from `js/client-verified-dashboard.boot.js` and from both `js/agency-verified-dashboard.boot.js` and `js/agency-verified-portal.js` | `userId ==` that user. Every notification that user has ever received. No `limit()` | No. The return value is discarded. A second `mountBell` on the same bell button is blocked by `data-notif-mounted`, so agency boot + portal do not stack two listeners if they share `#notifBellBtn`. The retry timer (every 300 ms, up to 20 tries) only opens another listener if the first attempt returned before subscribing |
| `agencies` and `clients` | `subscribeAdminUsers` from `js/admin-dashboard.boot.js` on `admin.html` load | No `where()`, no `limit()`. Initial snapshot is the entire collection for each. Every later change to any agency or client document is another read | No. Both unsubscribe functions are dropped. The listener stays for the whole admin tab |
| `job_flows` | `JobRequestFlow.hydrate` in `js/job-request-flow.js`, called on client and agency verified dashboard init | Not one listener. `partyLookups` opens one listener per lookup: uid string, uid as a number when the id is all digits, and display name. A normal Firebase uid therefore opens **two** listeners (id and name), and each bills its own initial snapshot. Admin scope (`{ admin: true }`) is a collection scan with no `where()` and no `limit()` | Re-hydrate replaces the previous `flowUnsub`. Nothing unsubscribes on page exit. Verified dashboards do not pass `{ admin: true }`; the admin poll below uses `getDocs` instead |
| `labor_requests` | `subscribeLaborRequests` is exported on `farmezAPI` and is not called by any page | Would be `client_id ==` that client, no `limit()` | Not opened |
| `application_messages` | `subscribeMessages` is exported and is not called | Would be `user_id` + `user_role`, ordered by `created_at`, no `limit()` | Not opened. Pending dashboards poll `getMessages` instead |

`applyRemoteRows` ignores a snapshot whose status key matches the cache, so a user’s own `job_flows` write should not loop forever. The first snapshot still bills every returned document, twice when both the id listener and the name listener match the same flows.

## 2. `getDocs` / `getDoc` on load, and queries with no `limit()` or `where()`

Helper: `queryDocuments` adds `limit()` only when the caller passes `max`. Almost every caller omits it.

### Full collection reads (no `where()`, no `limit()`)

| Call | Collection | Who runs it |
|---|---|---|
| `getVerifiedAgencies` | `agencies`, then filters `is_verified` in memory | Client dashboard `loadAgenciesFromDatabase` on init. `getAgenciesWithLocation` already has `is_verified == true` and is not used here |
| `getAllAgencies` | `agencies` | Matching fallback when the filtered list is empty; super-admin user list; admin listener covers the same data |
| `getAllClients` | `clients` | `adminGetUsers`, super-admin user list |
| `getAllWorkers` | `workers` | Matching on every job post; admin analytics; super-admin user list |
| `getAllLaborRequests` | `labor_requests` | Admin Reports view only (`js/admin-analytics.js`) |
| `getAllJobMatches` | `job_matches` | Admin Reports view only |
| `listJobFlows({ admin: true })` | `job_flows` | `js/admin-extended-views.js` on `admin.html` load, then every 20 seconds; Reports calls it again |
| `listAgencyRatings` | `agency_ratings` | Every client verified dashboard load |
| `getLaborServices` | `labor_services` | Service autocomplete mount on the client job form (after a 1-document seed check); admin Service Management |
| `getUnrecognizedServices` | `unrecognized_services`, then filters status in memory | Admin Service Management |

### Filtered reads that still have no `limit()`, including loops

| Call | Filter | When |
|---|---|---|
| `getLaborRequestsByClient` | `client_id` | Client dashboard init, and `refreshFromDatabase` |
| `getMatchesForRequest` | `labor_request_id` | **Once per job** inside `loadJobsFromDatabase` (`Promise.all` over `state.jobs`) |
| `getMatchesForAgency` | `agency_id` | Every agency `renderAll()` via `loadFirebaseAgencyMatches` |
| `getLaborRequest` | single doc | Up to 5 times per agency `renderAll()`, once per match row |
| `getWorkersByAgency` | `agency_id` | Agency dashboard hydrate, once |
| `getAgency` / `getClient` | single doc | Agency hydrate always. Client boot only if phone, farm location, or name is missing from `localStorage` |
| `getMessages` | `user_id` + `user_role` | Pending chat, immediately and every 15 seconds. Admin review modal, once per opened user |
| `checkStatus` | single profile doc | Pending dashboard immediately and every 12 seconds |
| `getActiveListings` | `status == active` | Every `matchRequestToAgencies` |
| `ensureLaborServicesSeeded` | `labor_services` `limit(1)` | Before every `getLaborServices`. If the collection is empty, one transaction per built-in labor name |

`resumeAuthSession` (`js/firebase-auth-service.js`) runs when a page has a Firebase user but no local session. It `getDoc`s `clients/{uid}`, then `agencies/{uid}`, then `admins/{uid}`, and stops at the first hit. Worst case is three reads. It does not run when the local session is already active.

## 3. Loops, timers, and repeated writes

| Site | Interval | Firestore effect |
|---|---|---|
| `js/admin-extended-views.js` `refreshLiveFlows` | 20 seconds, started as soon as `admin.html` loads the script | `listJobFlows({ admin: true })` reads **every** `job_flows` document. No page-exit clear |
| `js/pending-portal-init.js` `pollStatus` | 12 seconds on `Client_Dashboard.html` and `Agency_Dashboard.html` | One `getDoc` of that client or agency. Interval is never cleared. Verified dashboards call `FarmEZPendingPortal.init({ isApproved })`, which returns immediately and does not poll |
| `js/application-support.js` | 15 seconds while the pending chat panel is open | `getMessages` for that user. Cleared on `beforeunload` only |
| `js/client-verified-portal.js` `setInterval(refreshCrewFromAgency, 2000)` | 2 seconds | Local render only. No Firestore call |
| `js/farmez-notifications.js` bell retry | 300 ms, max ~6 seconds | Opens the notification listener once `farmezAPI` and a recipient id exist |
| `js/job-request-flow.js` `waitForApi` | 100 ms, max ~4 seconds | Waits for the bridge, then one `listJobFlows` plus the listeners |
| `matchRequestToAgencies` | On each client job post | Reads the request, all agencies, all active listings, all workers, and existing matches. Deletes old matches and writes up to 10 new ones in one batch, then updates the labor request |
| `rematchAllOpenRequests` | Only from `matching-test.html` | The match above, once per open labor request (`status in ["Matching Agencies", "Agencies Matched"]`) |
| `recordUnrecognizedServices` | After a successful job post, once per submitted skill that is not in the catalog | Full `labor_services` read, then a query (and sometimes an increment write) per unknown name |
| `save` / `upsertFlow` | Any chat, status, or deployment change | Debounced 250 ms, then **`setDoc` of every flow in the cache**, not only the edited one. Each document is one write |
| Agency `renderAll` → `persistAll` → `publishAgencyProfile` | Most agency UI actions (about 30 call sites) | `updateAgency` writes `crew` (up to 80 workers), areas, rates, and description even when nothing changed. `renderAll` also calls `loadFirebaseAgencyMatches` |
| `publishEditedWorker` | Worker edit | Separate `updateWorker` of the same person already copied into `agencies.crew` |
| Notification `push` | When a caller sets `recipientId` | One `addDocument` on `notifications`, in addition to `localStorage` |
| `cancelRaeHarvestDeployment` | Inside every remote flow snapshot for one hardcoded client/agency/job | Rewrites that flow through `upsertFlow`, which then rewrites the whole cache |

`js/firebase-reset-verification.js` `findAccount` reads an entire `clients` or `agencies` collection when the identifier is a phone number. Current forgot-password pages use `js/firebase-password-service.js` (Firebase Auth email only) and do not call it.

## 4. Seed, test, and diagnose pages

None of these run from a dashboard. They are reachable by typing the file name. `index.html` links only `beta-smoke.html`, which is a checklist and does not query Firestore. Staff-login error text tells the reader to open `firebase-seed.html`.

| Page | Runs by itself? | What a click does | Accidental use |
|---|---|---|---|
| `firebase-seed.html` | No. Buttons only. The copy says beta is blocked, but the buttons are still wired | “Check” reads up to 5 `admins`. “Create Account” creates or signs in an Auth user and `setDoc`s `admins/{uid}` | One write per click. Safe relative to the dashboards, but it still writes the live project |
| `firebase-diagnose.html` | No. “Run Full Diagnosis” | Reads up to 10 `admins`, **creates a new Auth user** `diagnose_<timestamp>@farmez.test`, and writes `admins/{uid}` with `role: "admin"` | Yes. Each click adds a real Auth user and an admin document on `farmez-c72cc`. Nothing deletes it |
| `matching-test.html` | No. “Run Matching Now” | `rematchAllOpenRequests`: for every open labor request, read all agencies, active listings, and workers, then delete and rewrite up to 10 `job_matches` and update the request | Highest-risk utility page. One click multiplies the job-post read/write cost by the number of open requests and changes live match data |
| `firebase-test.html` | Yes, on load | Imports the SDK and the bridge only. No Firestore read until “Test Login”, which is one `admins/{uid}` read | Low, unless someone submits the login form |
| `beta-smoke.html` | Static checklist | No Firestore | No |

## 5. Registration and login

Passwords stay in Firebase Auth. Profile writes do not include `password_hash` or `password_marker`. Login still deletes those fields if an old document has them.

| Action | Auth | Firestore | Storage |
|---|---|---|---|
| Client registration | `createUserWithEmailAndPassword`, optional profile update, verification email | **1 write:** `setDoc` `clients/{uid}` | Up to 3 uploads (id, selfie, title) |
| Agency registration | Same Auth sequence | **1 write:** `setDoc` `agencies/{uid}` | 2 uploads (id, clearance) |
| Client or agency login | `signInWithEmailAndPassword` | **1 read:** `getDoc` of `clients/{uid}` or `agencies/{uid}` because the page passes a preferred role. **1 extra write** only if `password_hash` or `password_marker` is still on that document | None |
| Admin / super-admin login | `signInWithEmailAndPassword` | **1 read:** `admins/{uid}` | None |
| Password reset (current pages) | `sendPasswordResetEmail` | **0** | None |
| Session restore when local session is missing | Existing Auth user | 1 to 3 `getDoc`s (`clients`, `agencies`, `admins`) | None |

Registration does not read the catalogs, match agencies, or subscribe. The quota spike starts after login, on the verified dashboard.

## What is still safe to leave until a later step

- Do not change `firestore.rules` in the read-reduction pass. The expensive queries are already allowed; they are just unbounded.
- Do not delete listeners that the UI still needs (`notifications`, admin user list, `job_flows`). Narrow them, cap them, and stop duplicate work first.
- `subscribeLaborRequests` and `subscribeMessages` are unused. Leaving them costs nothing until a page calls them.

## Step 2, not started

Waiting for approval before any code change. The low-risk set, in the same order as the rank above:

1. Stop the admin `job_flows` 20-second full-collection poll, or gate it to the view that needs it and add a `limit()`.
2. Stop agency `renderAll()` from calling `loadFirebaseAgencyMatches` and `updateAgency` unless the matches pane is open or the profile fields actually changed.
3. Point `getVerifiedAgencies` at `is_verified == true` and cache agencies, ratings, and `labor_services` for the browser session.
4. Make `save` / `upsertFlow` write only the flow that changed.
5. Keep the notification and `job_flows` listeners, store their unsubscribe functions, and avoid a second listener for id plus display name when the uid already matched.
6. Disable the live buttons on `firebase-diagnose.html` and `matching-test.html` unless a local flag is set, so a deployed URL cannot create admin users or rematch every open job.

No diff yet. Say which of these to implement first.

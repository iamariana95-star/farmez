# FarmEZ seed plan

Analysis only. No script has been added, and nothing was run against Firebase.

There is no `transactions` collection. The payment tables call a **transaction** a `job_flows` document whose `settlement.ownerConfirmedAt` is set. Admin, client, and agency analytics do not sum that settlement. They count jobs, matches, workers, and (on the client) an estimated labor cost. One seeded transaction is therefore one labor request plus the flow, match, and optional rating that share its ids. All 500 flows need `settlement.ownerConfirmedAt` so each client and each agency shows 10 payment rows. Status mix changes the analytics cards, not that payment count.

## 1. One transaction

Pairing, so the counts stay at 10: client index `n` (0–49) is paired with agency indexes `(n + k) mod 50` for `k = 0..9`. Each `k` occurs once per agency, so a status chosen from `k` is the same mix for every client and every agency.

Stable ids (doc id = this string):

| Piece | Doc id | Shared keys |
|---|---|---|
| `labor_requests` | `seed_req_cXX_aYY` | `client_id` = client uid, `selected_agency_id` = agency uid |
| `job_flows` | `flow_seed_req_cXX_aYY_<agencyUid>` | `id` = doc id, `jobId` = labor request id, `clientId`, `agencyId` |
| `job_matches` | `seed_match_cXX_aYY` | `labor_request_id`, `agency_id`, `client_id` |
| `agency_ratings` | `<clientUid>_<jobId>_<agencyUid>` | `clientId`, `agencyId`, `jobId`, `score` 1–5 |

`XX` / `YY` are the 01–50 numbers. Every seeded document also has `seed: true`.

The app’s own id shapes, from `js/job-request-flow.js` and `js/firebase-posting-service.js`: flow id is `flow_${jobId}_${agencyId}`, rating id is `` `${clientId}_${jobId}_${agencyId}` ``. Matching those lets the dashboards join the documents without a code change.

### Labor request fields analytics and the client dashboard read

From `createLaborRequest` and `normalizeLaborRequest`:

- `client_id`, `selected_agency_id` (admin “accepted” count uses this)
- `title`, `work_type`, `skills` (array), `farm_category`, `location`
- `workers_needed`, `workers_assigned` (admin fulfillment and client “workers hired”)
- `hourly_rate` (whole pesos per worker per day; the UI clamps anything under 450 up to 450)
- `start_date`, `end_date` as `YYYY-MM-DD`
- `status` on the request itself (see the admin mismatch below)
- `date_posted` as an ISO string or Firestore Timestamp. Admin `jobPostedAt` reads `date_posted`, then `datePosted`, then `created_at`. The client reads the same chain into `datePosted`.
- `latitude`, `longitude`, `experience_years`, `notes`
- `farms` / `farm_sites`: one site is enough. `normalizeLaborRequest` prefers the site’s `workersNeeded` over `workers_needed`.

### Job flow fields the portals read

- `clientId`, `clientName`, `agencyId`, `agencyName` (names must be unique; client and agency lookups also match on display name)
- `jobId`, `jobTitle`, `workType`, `skills`, `location`, `workersNeeded`, `hourlyRate`
- `startDate`, `endDate`, `dateNeeded`, `createdAt`, `updatedAt` (ISO). Agency analytics dates use `createdAt`, then `updatedAt`, then `startDate`.
- `flowStatus`: one of the codes in `FLOW` (`job_completed`, `rated_archived`, `job_in_progress`, `workers_deployed`, `agreement_confirmed`, and the others listed in `js/job-request-flow.js`)
- `deployment.workerIds` (array of worker ids), `deployment.workersAssigned`, `deployment.startDate`, `deployment.endDate`, `deployment.status`
- `offer.workerDailySalary`, `offer.availableWorkers` (settlement quote uses these)
- `settlement` when this row should appear as a payment:
  - `ownerConfirmedAt` (required for both payment tables)
  - `paidAt`, `status` (`summary`, `awaiting_agency`, `paid`)
  - `wages`, `fee`, `feeRate` (0.10), `total`, `agencyNet`, `platformShare`
  - `method` (`external_transfer` or `pay_in_person`), `methodLabel`, `transactionRef`
  - `receipt.id` when status is `paid`

Settlement math in `settlementQuote` (this is what the payment peso columns show):

```
days   = inclusive days from deployment start/end, minimum 1
workers = max(1, deployment.workerIds.length or offer.availableWorkers or workersNeeded)
daily  = offer.workerDailySalary or hourlyRate or 450
wages  = round(workers * daily * days)
fee    = round(wages * 0.10)
total  = wages + fee
agencyNet = wages
```

Client estimated cost is a different formula: `hourlyRate * workersNeeded * inclusive days`. It does not include the 10% fee. Set `hourlyRate`, `workersNeeded`, and the dates equal to the quote inputs if those two peso figures should match except for the fee.

### Match and rating

- Match: `compatibility_score` (0–1, same as the live matcher), `match_rank` 1–10, `client_id`, `agency_id`, `labor_request_id`. Admin counts one match per document. One match per transaction keeps “matched” at 10 per agency.
- Rating: `score` (number 1–5), `comment`, `ratedAt` (ISO), `clientName`, `jobId`, `clientId`, `agencyId`. Write a rating only for completed slots (`k` 0–5 below). The client agency card averages Firestore `agency_ratings`. The agency analytics “client rating” reads `localStorage` key `farmez_agency_ratings`, not Firestore.

### Proposed status mix (function of slot `k` only)

| k | `flowStatus` | Settlement `status` | Rating | What the cards do |
|---|---|---|---|---|
| 0–3 | `job_completed` | `paid` | yes | Payment row. Agency label “Completed”. |
| 4–5 | `rated_archived` | `paid` | yes | Payment row. Agency label “Completed”. |
| 6–7 | `job_in_progress` | `awaiting_agency` | no | Payment row. Agency label “Active” (not completed). |
| 8 | `workers_deployed` | `summary` | no | Payment row. Agency label “Workers Deployed”. |
| 9 | `agreement_confirmed` | `summary` | no | Payment row. Agency label “Ready to Deploy”. |

Spread `date_posted`, `createdAt`, `startDate`, and `paidAt` across the last 12 months with a fixed RNG seed, and keep at least one of each slot inside the current month. “All time” then shows all 10. “This month” shows a smaller, still deterministic subset.

Write the peso fields explicitly. Do not rely on the UI to call `settlementQuote` during a dashboard load.

## 2. How the totals are calculated

Filters default to **All time** (`anRangePreset` and admin `rptFilterRange`).

### Admin (`js/admin-analytics.js`)

Reads every `clients`, `agencies`, `workers`, `labor_requests`, `job_matches`, and `job_flows`.

| Card | Formula |
|---|---|
| Clients / agencies | Profile docs. Seeded verified accounts add 50 and 50. Any older profile is still counted. |
| Workers | `workers` document count. |
| Requests | Labor requests in the date filter (`date_posted`). |
| Completed | After the flow overlay, status is exactly `completed`, `job completed`, or `rated / archived` (case-insensitive). |
| Fulfillment | Sum of `workers_needed` and `workers_assigned` on labor requests. The flow’s deployment is not copied onto those fields. |
| By service | Each entry in `skills`, or else `work_type`. |
| By status | The status string **after** the flow overlay. |
| Over time | Count of `date_posted` per day, week, or month. |
| Agency table | Matched = `job_matches` for that uid. Accepted = labor requests with `selected_agency_id`. Completed = accepted rows that pass the completed check. Rate = completed / accepted. |

**Mismatch to preserve, not “fix” in the seed:** if a flow exists for `job.id`, admin replaces `job.status` with `flow.flowStatus`. The live codes are `job_completed` and `rated_archived`. Neither passes `isCompletedStatus`. With this mix, admin **Completed = 0** and the status chart shows the snake_case codes, even though the agency screen says “Completed” for 6 of the 10. Client and agency cards will not match the admin Completed card. That is current code. Step 3 should expect 0, not 6 or 500.

Per agency, with one match and `selected_agency_id` set: matched 10, accepted 10, completed 0, rate 0.

### Client (`js/client-verified-portal.js`)

Jobs load from that client’s `labor_requests`, then `syncClientJob` overwrites `status` with the client label of `flowStatus` (`job_completed` becomes `Job Completed`, not `Completed`).

| Card | Formula on jobs in range (`datePosted`, else `startDate`) |
|---|---|
| Total requests | Job count. 10 when the range includes every seeded request and no older request shares this uid. |
| Active / ongoing | Status not in `Completed`, `Cancelled`, `Declined`, `Draft`, `Terminated by Admin`, `Ended by Client/Agency`, `Ended by Parties`. `Job Completed` and `Rated / Archived` are **not** in that list, so they count as active. |
| Completed | `status === 'Completed'` only. The client label for a finished flow is `Job Completed` or `Rated / Archived`, so this card stays **0**. |
| Workers hired | Sum of `workersAssigned` after sync (from `deployment.workersAssigned` or `workerIds.length`). |
| Estimated cost | Sum of `hourlyRate * workersNeeded * days`. Not `settlement.total`. |
| Top service / top agency | Mode of skill tags, mode of `agencyName`. |
| Payment history | Flows for this client id or exact display name with `settlement.ownerConfirmedAt`. **10 rows.** Amount column is `settlement.total`. |

### Agency (`js/agency-verified-portal.js`)

Requests are `flowToAgencyRequest`: `status` is the agency label (`Completed`, `Active`, `Workers Deployed`, `Ready to Deploy`).

| Card | Formula |
|---|---|
| Total requests | Flows in range. **10** on All time. |
| Accepted / declined | Accepted matches `/progress\|accepted\|confirmed\|deployed\|approved/i` on the **label**. That includes Completed (6), Workers Deployed (1), Ready to Deploy (1). It does **not** include Active (2). Declined matches `/declin\|reject\|ended/i`. With this mix: **8 / 0**. |
| Completed | `/completed/i` on the label. **6**. |
| Workers available / deployed | Current roster buckets, not a per-transaction count. |
| Client rating | Mean of `localStorage` `farmez_agency_ratings`, not Firestore. |
| Payment history | Same `ownerConfirmedAt` rule. **10 rows.** Second peso column is `agencyNet` (wages). |

## 3. Profiles and Auth

Firebase Auth is the only identity. The password is not stored in Firestore. Document id is the Auth uid.

Shared test password comes from `SEED_PASSWORD` in the local environment (never committed). The script prints it once at the end of a real run.

| | Clients `client01@farmez.test` … `client50@farmez.test` | Agencies `agency01@farmez.test` … `agency50@farmez.test` |
|---|---|---|
| Auth | `emailVerified: true` | same |
| Doc | `clients/{uid}` | `agencies/{uid}` |
| Role | `role: "client"` | `role: "agency"` |
| Verified | `is_verified: true`, `status: "approved"` | same. `getVerifiedAgencies` drops any other status. |
| Name | Unique `full_name` (client lookups also match `clientName`) | Unique `agency_name` |
| Contact | `email`, `contact`, `residential_address` | `email`, `contact_number`, `service_areas` (array), `job_types` (array) |
| Place | `latitude`, `longitude` | same, plus `rate_min` / `rate_max` inside 450–500 |
| Counts | `decline_count: 0` | `years_in_service`, `description` |
| Omit | `password_hash`, `password_marker`, `farm_location` unless a real farm site is intended | same password fields |

`created_at` should be a Timestamp or ISO date. Admin “new this month” counts `created_at`.

### Workers

Create **8 workers per agency** (400 documents), `workers/{id}`, `agency_id` = that agency’s uid, `seed: true`.

`ensureAgencyWorkforceSeed` in `js/farmez-workforce-seed.js` injects 12 `DEMO-W-*` local workers, and then the agency page can publish that crew onto the agency document, when the agency has fewer than 8 workers whose ids do not start with `DEMO-W-`. Eight real workers suppress that. Do not use ids `WRK-001`, `WRK-002`, or `WRK-101`–`WRK-111`; the agency roster drops those.

Fields `workerFromRemote` keeps: `id` (same as the doc id), `fullName` or `first_name` + `last_name`, `skills`, `experience`, `status` (`Available` or `Deployed`), `dailyRate` (450–500), `phone`, `location`, `city`, `province`. Put two of the eight on `Deployed` and point `deployment.workerIds` at those ids for the in-progress and deployed slots. `addWorker`’s `status: "active"` is shown as Available, so write `Available` or `Deployed`, not `active`.

Workers do not have Auth users. The app does not log workers in as themselves.

Admins are not part of this seed. Do not create or delete `admins`.

## 4. What has to be removed for the totals to match

`--wipe` may delete only documents with `seed: true` and the 100 Auth users `client01@farmez.test` … `agency50@farmez.test`. It must not delete untagged documents, admin accounts, `labor_services`, notifications, or messages.

These existing sources are **not** tagged `seed: true`, and `--wipe` will not remove them. They still change the screens:

| Source | Where it lives | Effect if left in place |
|---|---|---|
| Any current `labor_requests`, `job_flows`, `job_matches`, `agency_ratings`, `workers`, `clients`, `agencies` | Live Firestore `farmez-c72cc` | Added into admin totals. Client/agency screens also show them when the uid or display name matches. |
| `firebase-diagnose.html` users `diagnose_<timestamp>@farmez.test` | Auth + `admins/{uid}` | Extra admin accounts. Not part of the 50/50 counts. Leave them unless you approve a separate delete. |
| `firebase-seed.html` staff docs | `admins/{uid}` | Same. Do not wipe admins. |
| `DEMO-W-*` and 3 demo ratings | Browser `localStorage`, written on agency login if the roster has under 8 real workers | Agency worker and rating cards. Prevented by seeding 8 workers per agency. Not a Firestore delete. |
| `WRK-001`–`WRK-111` | Dropped in the browser if present on the roster | Do not reuse these ids. |
| Rae / Emman workspace clear | `localStorage` only, specific uids in `job-request-flow.js` | Does not delete Firestore. |

The repo has no export of the live messy documents, so this plan cannot list their ids. A real run’s first action is a timestamped JSON backup of `clients`, `agencies`, `workers`, `labor_requests`, `job_flows`, `job_matches`, and `agency_ratings`. Untagged rows in that backup have to stay until you approve a separate delete. Until they are gone, admin Clients, Agencies, Workers, and Requests will be **higher** than 50, 50, 400, and 500.

## Step 2, not started

`scripts/seed-farmez.js` is not written. After approval it should follow the pairing, the field list, the `k` status mix, 8 workers per agency, `seed: true`, batched writes, `--dry-run`, a confirmation `--wipe` limited to `seed: true` plus the 100 test Auth users, a backup before any real write, and a closing printout where every client and every agency transaction count is 10. Password from `SEED_PASSWORD` only.

## Step 3 checklist (after you run it)

Log in only after the script prints 10 for every client and every agency.

1. `client01@farmez.test`: payment history has 10 rows. All-time analytics: 10 requests, completed card 0, workers hired equal to the sum of `deployment.workerIds` lengths.
2. `agency01@farmez.test`: payment history has 10 rows. All-time analytics: 10 requests, accepted/declined 8 / 0, completed 6. No `DEMO-W-*` rows in the roster.
3. Admin Reports, range All, service and location filters cleared: requests 500 **plus any untagged labor requests still in the backup**. Completed 0. Each seeded agency: matched 10, accepted 10, completed 0. Fulfillment assigned/requested equals the sums of `workers_assigned` and `workers_needed` on the seeded requests (plus untagged rows).
4. Do not expect admin Completed, client Completed, and agency Completed to be the same number.

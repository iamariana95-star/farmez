#!/usr/bin/env node
/**
 * Reset and reseed FarmEZ Firestore.
 * Credentials come only from GOOGLE_APPLICATION_CREDENTIALS. This file never prints that path or the key.
 *
 * Dry run (default):  node scripts/reset-and-seed.js
 * Emulator write:     set FIRESTORE_EMULATOR_HOST, then node scripts/reset-and-seed.js --confirm
 * Cloud write is refused unless --allow-prod is also passed.
 * farmez-c72cc is the live project in js/firebase-config.js.
 *
 * Does not create or delete Auth users. It only lists emails that already match.
 */
'use strict';

const fs = require('fs');

const CLIENTS = 50;
const AGENCIES = 50;
const SLOTS = 10;
const WORKERS_PER_AGENCY = 50;
const FEE_RATE = 0.10;
const BATCH = 500;

const NAMES = [
  ['Juan', 'Dela Cruz'],
  ['Maria', 'Santos'],
  ['Pedro', 'Reyes'],
  ['Ana', 'Lopez'],
  ['Carlo', 'Mendoza'],
  ['Liza', 'Gomez'],
  ['Rico', 'Navarro'],
  ['Elena', 'Cruz'],
  ['Mark', 'Villanueva'],
  ['Sofia', 'Ramos'],
  ['Diego', 'Torres'],
  ['Grace', 'Aquino'],
];

const CITIES = [
  'Bacolod City', 'Bago City', 'Cadiz City', 'Escalante City', 'Himamaylan City', 'Kabankalan City',
  'La Carlota City', 'Sagay City', 'San Carlos City', 'Silay City', 'Sipalay City', 'Talisay City',
  'Victorias City', 'Murcia', 'Hinigaran', 'Pulupandan', 'Valladolid', 'E.B. Magalona',
];

const LABOR_TYPES = [
  'Tilling', 'Plowing', 'Soil evaluation', 'Fertilizer application', 'Land Preparation', 'Planting',
  'Rice Planting', 'Corn Planting', 'Weeding', 'Fertilizing', 'Irrigation Support', 'Seedling Preparation',
  'Crop Maintenance', 'Cropping', 'Harvesting', 'Sugarcane Harvesting', 'Field Burning (Pre-Harvest)',
  'Cane Cutting', 'Topping and Detrashening', 'Bundling', 'Loading', 'Harvester Operation',
  'In-field Hauling', 'Transloading', 'Pest and disease management', 'Pesticide or Spraying Assistance',
  'Post-Harvest Handling', 'Loading and Hauling', 'Scrappers / Gleaners', 'Stubble Management',
  'Processing', 'Logistics', 'Logistics Coordinating', 'Cattle support', 'Sheep herding',
  'Goat / Sheep Care', 'Breeding', 'Animal health monitoring', 'Herd Health Monitoring',
  'Livestock Handling', 'Animal Feeding', 'Cattle Care', 'Poultry Care', 'Swine Care',
  'Dairy Assistance', 'Milking Assistance', 'Cleaning Livestock Areas', 'Pasture Maintenance',
  'Livestock Transport', 'Barn / Pen Maintenance',
];

function pad(n) {
  return String(n).padStart(2, '0');
}

function parseArgs(argv) {
  const flags = new Set(argv.filter((arg) => arg.startsWith('--')));
  return {
    confirm: flags.has('--confirm'),
    allowProd: flags.has('--allow-prod'),
  };
}

function safeError(err) {
  let text = String((err && err.message) || err || 'unknown error');
  const file = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (file) text = text.split(file).join('[credentials]');
  if (/private_key|BEGIN PRIVATE KEY|client_email/i.test(text)) {
    return (err && err.code) || 'credential error';
  }
  return err && err.code ? `${err.code}: ${text}` : text;
}

function assertCredentials() {
  const file = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (!file || !fs.existsSync(file)) {
    throw new Error('GOOGLE_APPLICATION_CREDENTIALS is missing or the file does not exist. Stopped.');
  }
  return file;
}

function readProjectId(file) {
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error('Service account file could not be read as JSON. Stopped.');
  }
  const projectId = parsed && parsed.project_id ? String(parsed.project_id) : '';
  if (!projectId) throw new Error('Service account file has no project_id. Stopped.');
  return projectId;
}

function confirmAllowed(projectId, emulator, allowProd) {
  if (/prod|production/i.test(projectId) && !allowProd) return false;
  if (!emulator && !allowProd) return false;
  return true;
}

function clientEmail(n) {
  return `client${pad(n)}@farmez.test`;
}

function agencyEmail(n) {
  return `agency${pad(n)}@farmez.test`;
}

function agencyNumber(clientNumber, slot) {
  return ((clientNumber - 1 + slot) % AGENCIES) + 1;
}

function slotStatus(slot) {
  if (slot <= 3) return { flowStatus: 'job_completed', payStatus: 'paid', rated: true };
  if (slot <= 5) return { flowStatus: 'rated_archived', payStatus: 'paid', rated: true };
  if (slot <= 7) return { flowStatus: 'job_in_progress', payStatus: 'awaiting_agency', rated: false };
  if (slot === 8) return { flowStatus: 'workers_deployed', payStatus: 'summary', rated: false };
  return { flowStatus: 'agreement_confirmed', payStatus: 'summary', rated: false };
}

function slotWhen(slot) {
  const now = new Date();
  const day = Math.min(5 + slot * 2, 28);
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - slot, day, 4, 0, 0));
  const days = 3 + (slot % 5);
  const end = new Date(start.getTime());
  end.setUTCDate(end.getUTCDate() + days - 1);
  return {
    start,
    end,
    days,
    startYmd: start.toISOString().slice(0, 10),
    endYmd: end.toISOString().slice(0, 10),
  };
}

function quote(workers, daily, days) {
  const wages = Math.round(workers * daily * days);
  const fee = Math.round(wages * FEE_RATE);
  return { wages, fee, feeRate: FEE_RATE, total: wages + fee, agencyNet: wages, platformShare: fee };
}

function skillsFor(index) {
  const primary = LABOR_TYPES[index % LABOR_TYPES.length];
  const secondary = LABOR_TYPES[(index + 1) % LABOR_TYPES.length];
  return [primary, secondary];
}

function countRefs(refs) {
  const counts = {};
  refs.forEach((ref) => {
    const name = ref.parent.id;
    counts[name] = (counts[name] || 0) + 1;
  });
  return counts;
}

function printCounts(label, counts) {
  const names = Object.keys(counts).sort();
  console.log(label);
  if (!names.length) {
    console.log('  (none)');
    return;
  }
  names.forEach((name) => console.log(`  ${name}: ${counts[name]}`));
}

async function walkDoc(docRef, bucket) {
  const cols = await docRef.listCollections();
  for (const col of cols) {
    const snap = await col.get();
    for (const child of snap.docs) {
      await walkDoc(child.ref, bucket);
    }
  }
  bucket.push(docRef);
}

async function listAuth(auth) {
  const byEmail = new Map();
  let token;
  do {
    const page = await auth.listUsers(1000, token);
    page.users.forEach((user) => {
      if (user.email) byEmail.set(user.email.toLowerCase(), user.uid);
    });
    token = page.pageToken;
  } while (token);
  return byEmail;
}

function reportAuthMatches(label, emails, byEmail) {
  const matches = [...new Set(emails)].filter((email) => byEmail.has(email));
  console.log(`${label}: ${matches.length}`);
  matches.sort().forEach((email) => console.log(`  ${email}`));
  return matches;
}

async function collectDeletes(db) {
  const refs = [];
  const clientSnap = await db.collection('clients').get();
  const agencySnap = await db.collection('agencies').get();
  const clientIds = new Set(clientSnap.docs.map((doc) => doc.id));
  const agencyIds = new Set(agencySnap.docs.map((doc) => doc.id));
  const emails = [];
  clientSnap.docs.concat(agencySnap.docs).forEach((doc) => {
    const email = String((doc.data() || {}).email || '').trim().toLowerCase();
    if (email) emails.push(email);
  });
  for (const doc of clientSnap.docs) await walkDoc(doc.ref, refs);
  for (const doc of agencySnap.docs) await walkDoc(doc.ref, refs);

  const related = [
    ['labor_requests', (data) => clientIds.has(String(data.client_id || '')) || agencyIds.has(String(data.selected_agency_id || ''))],
    ['job_flows', (data) => clientIds.has(String(data.clientId || '')) || agencyIds.has(String(data.agencyId || ''))],
    ['job_matches', (data) => clientIds.has(String(data.client_id || '')) || agencyIds.has(String(data.agency_id || ''))],
    ['agency_ratings', (data) => clientIds.has(String(data.clientId || '')) || agencyIds.has(String(data.agencyId || ''))],
    ['workers', (data) => agencyIds.has(String(data.agency_id || ''))],
  ];
  for (const [name, keep] of related) {
    const snap = await db.collection(name).get();
    for (const doc of snap.docs) {
      if (!keep(doc.data() || {})) continue;
      await walkDoc(doc.ref, refs);
    }
  }

  const unique = new Map();
  refs.forEach((ref) => unique.set(ref.path, ref));
  return { refs: [...unique.values()], emails };
}

function buildRecords(db, authByEmail, Timestamp) {
  const createdAt = Timestamp.now();
  const clientIds = {};
  const agencyIds = {};
  const clients = [];
  const agencies = [];
  const workers = [];
  const requests = [];
  const flows = [];
  const matches = [];
  const ratings = [];

  for (let n = 1; n <= CLIENTS; n += 1) {
    const email = clientEmail(n);
    const id = authByEmail.get(email) || `seed_client_${pad(n)}`;
    const [first, last] = NAMES[(n - 1) % NAMES.length];
    const city = CITIES[(n - 1) % CITIES.length];
    const fullName = `${first} ${last} ${pad(n)}`;
    clientIds[n] = id;
    clients.push({
      id,
      data: {
        uid: id,
        full_name: fullName,
        contact: `+63917${pad(n)}00000`.slice(0, 13),
        email,
        residential_address: `Purok ${n}, ${city}, Negros Occidental`,
        farm_location: '',
        id_document: '',
        selfie_document: '',
        title_document: '',
        agency_id: null,
        latitude: 10.6765 + n * 0.01,
        longitude: 122.9509 + n * 0.01,
        is_verified: true,
        status: 'approved',
        decline_count: 0,
        rejection_reason: null,
        rejection_notes: null,
        role: 'client',
        created_at: createdAt,
        createdAt,
        seeded: true,
      },
    });
  }

  for (let n = 1; n <= AGENCIES; n += 1) {
    const email = agencyEmail(n);
    const id = authByEmail.get(email) || `seed_agency_${pad(n)}`;
    const city = CITIES[(n - 1) % CITIES.length];
    const name = `${NAMES[(n - 1) % NAMES.length][1]} Crew ${pad(n)}`;
    const jobTypes = skillsFor(n);
    agencyIds[n] = id;
    agencies.push({
      id,
      data: {
        uid: id,
        agency_name: name,
        contact_number: `+63918${pad(n)}00000`.slice(0, 13),
        email,
        service_areas: [city, 'Negros Occidental'],
        job_types: jobTypes,
        id_document: '',
        clearance_document: '',
        latitude: 10.64 + n * 0.012,
        longitude: 122.96 + n * 0.008,
        is_verified: true,
        status: 'approved',
        decline_count: 0,
        rejection_reason: null,
        role: 'agency',
        years_in_service: 2 + (n % 15),
        description: `${name} supplies field crews around ${city}.`,
        rate_min: 450,
        rate_max: 500,
        created_at: createdAt,
        createdAt,
        seeded: true,
      },
    });

    for (let w = 1; w <= WORKERS_PER_AGENCY; w += 1) {
      const person = NAMES[(n + w) % NAMES.length];
      const fullName = `${person[0]} ${person[1]} A${pad(n)} W${pad(w)}`;
      const deployed = w <= 2;
      const skillIndex = ((n - 1) * WORKERS_PER_AGENCY) + (w - 1);
      const skills = skillsFor(skillIndex);
      const dailyRate = 450 + ((n + w) % 11) * 5;
      workers.push({
        id: `seed_worker_a${pad(n)}_w${pad(w)}`,
        agencyNumber: n,
        data: {
          id: `seed_worker_a${pad(n)}_w${pad(w)}`,
          agency_id: id,
          first_name: person[0],
          last_name: person[1],
          middle_initial: '',
          username: `a${pad(n)}w${pad(w)}`,
          fullName,
          email: `worker.a${pad(n)}.w${pad(w)}@farmez.test`,
          phone: `+63919${pad(n)}${pad(w)}00`.slice(0, 13),
          contact: `+63919${pad(n)}${pad(w)}00`.slice(0, 13),
          age: 21 + ((n + w) % 30),
          skills,
          experience: (n + w) % 12,
          is_available: !deployed,
          status: deployed ? 'Deployed' : 'Available',
          dailyRate,
          location: `${city}, Negros Occidental`,
          city,
          province: 'Negros Occidental',
          street: `Purok ${w}, ${city}`,
          created_at: createdAt,
          createdAt,
          seeded: true,
        },
      });
    }
  }

  const workersByAgency = {};
  workers.forEach((worker) => {
    if (!workersByAgency[worker.agencyNumber]) workersByAgency[worker.agencyNumber] = [];
    workersByAgency[worker.agencyNumber].push(worker);
  });

  for (let n = 1; n <= CLIENTS; n += 1) {
    for (let slot = 0; slot < SLOTS; slot += 1) {
      const agencyN = agencyNumber(n, slot);
      const when = slotWhen(slot);
      const status = slotStatus(slot);
      const crew = workersByAgency[agencyN];
      const first = crew[(slot * 2) % crew.length];
      const second = crew[(slot * 2 + 1) % crew.length];
      const assigned = [first, second];
      const skills = [...new Set(assigned.flatMap((worker) => worker.data.skills))];
      const daily = 450 + slot * 5;
      const money = quote(assigned.length, daily, when.days);
      const clientId = clientIds[n];
      const agencyId = agencyIds[agencyN];
      const requestId = `seed_req_c${pad(n)}_a${pad(agencyN)}`;
      const flowId = `flow_${requestId}_${agencyId}`;
      const clientName = clients[n - 1].data.full_name;
      const agencyName = agencies[agencyN - 1].data.agency_name;
      const city = CITIES[(n - 1) % CITIES.length];
      const posted = Timestamp.fromDate(when.start);
      const method = slot % 2 === 0 ? 'external_transfer' : 'pay_in_person';
      const methodLabel = method === 'external_transfer' ? 'External transfer' : 'Pay at the agency';
      const paid = status.payStatus === 'paid' || status.payStatus === 'awaiting_agency';

      requests.push({
        id: requestId,
        data: {
          client_id: clientId,
          selected_agency_id: agencyId,
          title: `${skills[0]} — ${city} ${pad(n)}-${slot + 1}`,
          work_type: skills[0],
          skills,
          farm_category: 'General Agriculture',
          workers_needed: assigned.length,
          workers_assigned: assigned.length,
          deployment_status: slot >= 8 ? 'Not Yet Assigned' : 'Assigned',
          location: `${city}, Negros Occidental`,
          farms: [{
            id: 'farm-1',
            name: `${clientName} farm`,
            location: `${city}, Negros Occidental`,
            workersNeeded: assigned.length,
            skills,
            startDate: when.startYmd,
            endDate: when.endYmd,
            latitude: 10.6765 + n * 0.01,
            longitude: 122.9509 + n * 0.01,
          }],
          farm_sites: [{
            id: 'farm-1',
            name: `${clientName} farm`,
            location: `${city}, Negros Occidental`,
            workersNeeded: assigned.length,
            skills,
            startDate: when.startYmd,
            endDate: when.endYmd,
          }],
          latitude: 10.6765 + n * 0.01,
          longitude: 122.9509 + n * 0.01,
          start_date: when.startYmd,
          end_date: when.endYmd,
          hourly_rate: daily,
          experience_years: 1 + (slot % 5),
          notes: 'Seeded FarmEZ job.',
          status: 'Matching Agencies',
          date_posted: posted,
          created_at: posted,
          createdAt: posted,
          seeded: true,
        },
      });

      flows.push({
        id: flowId,
        data: {
          id: flowId,
          jobId: requestId,
          clientId,
          clientName,
          agencyId,
          agencyName,
          jobTitle: requests[requests.length - 1].data.title,
          workType: skills[0],
          skills,
          location: `${city}, Negros Occidental`,
          workersNeeded: assigned.length,
          hourlyRate: daily,
          startDate: when.startYmd,
          endDate: when.endYmd,
          dateNeeded: when.startYmd,
          createdAt: posted,
          updatedAt: posted,
          created_at: posted,
          flowStatus: status.flowStatus,
          offer: { workerDailySalary: daily, availableWorkers: assigned.length },
          deployment: {
            workerIds: assigned.map((worker) => worker.id),
            workersAssigned: assigned.length,
            startDate: when.startYmd,
            endDate: when.endYmd,
            status: slot <= 7 ? 'in_progress' : 'not_assigned',
          },
          settlement: {
            ownerConfirmedAt: posted,
            paidAt: paid ? posted : '',
            status: status.payStatus,
            wages: money.wages,
            fee: money.fee,
            feeRate: money.feeRate,
            total: money.total,
            agencyNet: money.agencyNet,
            platformShare: money.platformShare,
            method,
            methodLabel,
            transactionRef: `FEZ${pad(n)}${pad(agencyN)}${slot}`,
            payerName: clientName,
            receipt: status.payStatus === 'paid' ? {
              id: `FEZ-${when.startYmd.replace(/-/g, '')}-C${pad(n)}A${pad(agencyN)}`,
              issuedAt: when.start.toISOString(),
              total: money.total,
              wages: money.wages,
              fee: money.fee,
              agencyNet: money.agencyNet,
              platformShare: money.platformShare,
              methodLabel,
              transactionRef: `FEZ${pad(n)}${pad(agencyN)}${slot}`,
              jobTitle: requests[requests.length - 1].data.title,
              clientName,
              agencyName,
            } : null,
          },
          seeded: true,
        },
      });

      matches.push({
        id: `seed_match_c${pad(n)}_a${pad(agencyN)}`,
        data: {
          labor_request_id: requestId,
          agency_id: agencyId,
          client_id: clientId,
          compatibility_score: Math.round((0.62 + slot * 0.03) * 100) / 100,
          match_rank: slot + 1,
          created_at: posted,
          createdAt: posted,
          seeded: true,
        },
      });

      if (status.rated) {
        ratings.push({
          id: `${clientId}_${requestId}_${agencyId}`,
          data: {
            clientId,
            agencyId,
            jobId: requestId,
            clientName,
            score: slot % 2 === 0 ? 5 : 4,
            comment: slot % 2 === 0
              ? 'Crew finished the block on schedule.'
              : 'Work was solid, with one slow morning.',
            ratedAt: when.start.toISOString(),
            created_at: posted,
            createdAt: posted,
            seeded: true,
          },
        });
      }
    }
  }

  return { clients, agencies, workers, requests, flows, matches, ratings };
}

function createdCounts(records) {
  return {
    clients: records.clients.length,
    agencies: records.agencies.length,
    workers: records.workers.length,
    labor_requests: records.requests.length,
    job_flows: records.flows.length,
    job_matches: records.matches.length,
    agency_ratings: records.ratings.length,
  };
}

async function commitOps(db, ops, label) {
  for (let i = 0; i < ops.length; i += BATCH) {
    const slice = ops.slice(i, i + BATCH);
    const batch = db.batch();
    slice.forEach((op) => {
      if (op.type === 'delete') batch.delete(op.ref);
      else batch.set(op.ref, op.data);
    });
    await batch.commit();
    console.log(`${label} ${Math.min(i + BATCH, ops.length)} / ${ops.length}`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const file = assertCredentials();
  const projectId = readProjectId(file);
  const emulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
  const admin = require('firebase-admin');
  if (!admin.apps.length) {
    admin.initializeApp({
      credential: admin.credential.applicationDefault(),
      projectId,
    });
  }
  console.log(`Project: ${projectId}`);
  console.log(emulator ? 'emulator' : 'cloud project');
  if (!emulator && projectId === 'farmez-c72cc') {
    console.log('farmez-c72cc is the live project in js/firebase-config.js.');
  }
  if (args.confirm && !confirmAllowed(projectId, emulator, args.allowProd)) {
    throw new Error('Refusing --confirm. Use the emulator, or pass --allow-prod for a cloud project. Project ids containing prod or production also need --allow-prod.');
  }

  const db = admin.firestore();
  const auth = admin.auth();
  const { refs, emails } = await collectDeletes(db);
  const authByEmail = await listAuth(auth);
  reportAuthMatches('Auth users matching deleted client or agency emails', emails, authByEmail);

  const plannedEmails = [];
  for (let n = 1; n <= CLIENTS; n += 1) plannedEmails.push(clientEmail(n));
  for (let n = 1; n <= AGENCIES; n += 1) plannedEmails.push(agencyEmail(n));
  reportAuthMatches('Auth users matching seeded client or agency emails', plannedEmails, authByEmail);

  const records = buildRecords(db, authByEmail, admin.firestore.Timestamp);
  printCounts(args.confirm ? 'Deleting' : 'Would delete', countRefs(refs));
  printCounts(args.confirm ? 'Creating' : 'Would create', createdCounts(records));

  if (!args.confirm) {
    console.log('Dry run only. Nothing was deleted or written.');
    return;
  }

  await commitOps(db, refs.map((ref) => ({ type: 'delete', ref })), 'Deleted');
  const writes = [];
  const add = (collection, rows) => {
    rows.forEach((row) => writes.push({ type: 'set', ref: db.collection(collection).doc(row.id), data: row.data }));
  };
  add('clients', records.clients);
  add('agencies', records.agencies);
  add('workers', records.workers);
  add('labor_requests', records.requests);
  add('job_flows', records.flows);
  add('job_matches', records.matches);
  add('agency_ratings', records.ratings);
  await commitOps(db, writes, 'Created');
  printCounts('Deleted', countRefs(refs));
  printCounts('Created', createdCounts(records));
  console.log('Reset and seed finished. No Auth users were created or deleted.');
}

main().catch((err) => {
  console.error(`Stopped: ${safeError(err)}`);
  process.exit(1);
});

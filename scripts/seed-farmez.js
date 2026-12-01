#!/usr/bin/env node
/**
 * FarmEZ local seed. Reads Google credentials only from GOOGLE_APPLICATION_CREDENTIALS.
 * Does not print that file or any key material.
 *
 *   npm install
 *   $env:GOOGLE_APPLICATION_CREDENTIALS = "C:\path\service-account.json"
 *   $env:SEED_PASSWORD = "a-shared-test-password"
 *   $env:SEED_KEEP_EMAILS = "real-admin@example.com,real-super@example.com"
 *   node scripts/seed-farmez.js --dry-run
 *   node scripts/seed-farmez.js --dry-run --wipe-legacy
 *   node scripts/seed-farmez.js --wipe-legacy --wipe
 *
 * --dry-run never writes, deletes, or backs up.
 * A real run backs up first, then optional deletes, then the seed.
 * --wipe removes seed:true documents and the 100 farmez.test Auth users.
 * --wipe-legacy removes untagged test jobs and test client/agency profiles.
 * It keeps SEED_KEEP_EMAILS and every email already stored on an admins document.
 * It never deletes the admins collection.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const readline = require('readline');

const CLIENTS = 50;
const AGENCIES = 50;
const SLOTS = 10;
const WORKERS_PER_AGENCY = 50;
const FEE_RATE = 0.10;
const DATA_COLLECTIONS = [
  'clients',
  'agencies',
  'workers',
  'labor_requests',
  'job_flows',
  'job_matches',
  'agency_ratings',
];
const BACKUP_COLLECTIONS = DATA_COLLECTIONS.concat(['admins']);

const FIRST = ['Juan', 'Maria', 'Jose', 'Ana', 'Pedro', 'Liza', 'Carlo', 'Elena', 'Rico', 'Sofia'];
const LAST = ['Santos', 'Reyes', 'Cruz', 'Garcia', 'Mendoza', 'Ramos', 'Torres', 'Aquino', 'Navarro', 'Dela Cruz'];
const AGENCY_NAMES = [
  'GreenHarvest', 'CaneField', 'AgriForce', 'FarmLink', 'Bacolod Crew',
  'Silay Hands', 'Talisay Labor', 'Murcia Field', 'Victorias Cane', 'Bago Workers',
];
const CITIES = [
  'Bacolod City', 'Bago City', 'Silay City', 'Talisay City', 'Victorias City',
  'Murcia', 'Binalbagan', 'Himamaylan City', 'Kabankalan City', 'La Carlota City',
];
const SERVICES = [
  ['Sugarcane Harvesting', 'Loading and Hauling'],
  ['Rice Planting', 'Weeding'],
  ['Corn Planting', 'Fertilizer Application'],
  ['Land Preparation', 'Irrigation Support'],
  ['Harvesting', 'Post-Harvest Handling'],
];

function pad(n) {
  return String(n).padStart(2, '0');
}

function parseArgs(argv) {
  const flags = new Set(argv.filter((arg) => arg.startsWith('--')));
  return {
    dryRun: flags.has('--dry-run'),
    wipe: flags.has('--wipe'),
    wipeLegacy: flags.has('--wipe-legacy'),
    help: flags.has('--help') || flags.has('-h'),
  };
}

function keepEmailsFromEnv() {
  return (process.env.SEED_KEEP_EMAILS || '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
}

function safeError(err) {
  const code = err && err.code ? String(err.code) : '';
  const message = String((err && err.message) || err || 'unknown error');
  if (/private_key|BEGIN PRIVATE KEY|client_email/i.test(message)) {
    return code || 'credential error';
  }
  return code ? `${code}: ${message}` : message;
}

function ask(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => {
      rl.close();
      resolve(String(answer || ''));
    });
  });
}

async function confirm(phrase) {
  if (!process.stdin.isTTY) {
    throw new Error('Run this in a terminal so the confirmation prompt can be answered.');
  }
  const answer = await ask(`Type ${phrase} to continue: `);
  if (answer.trim() !== phrase) {
    throw new Error('Cancelled.');
  }
}

function agencyNumber(clientNumber, slot) {
  return ((clientNumber - 1 + slot) % AGENCIES) + 1;
}

function clientEmail(n) {
  return `client${pad(n)}@farmez.test`;
}

function agencyEmail(n) {
  return `agency${pad(n)}@farmez.test`;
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
    iso: start.toISOString(),
    startYmd: start.toISOString().slice(0, 10),
    endYmd: end.toISOString().slice(0, 10),
  };
}

function quote(workers, daily, days) {
  const wages = Math.round(workers * daily * days);
  const fee = Math.round(wages * FEE_RATE);
  return {
    workers,
    daily,
    days,
    wages,
    fee,
    feeRate: FEE_RATE,
    total: wages + fee,
    agencyNet: wages,
    platformShare: fee,
  };
}

function buildPlan() {
  const clients = [];
  const agencies = [];
  const workers = [];
  const requests = [];
  const flows = [];
  const matches = [];
  const ratings = [];

  for (let n = 1; n <= CLIENTS; n += 1) {
    clients.push({
      number: n,
      email: clientEmail(n),
      fullName: `${FIRST[(n - 1) % FIRST.length]} ${LAST[Math.floor((n - 1) / FIRST.length) % LAST.length]} ${pad(n)}`,
      city: CITIES[(n - 1) % CITIES.length],
    });
  }
  for (let n = 1; n <= AGENCIES; n += 1) {
    const city = CITIES[(n - 1) % CITIES.length];
    agencies.push({
      number: n,
      email: agencyEmail(n),
      name: `${AGENCY_NAMES[(n - 1) % AGENCY_NAMES.length]} ${pad(n)}`,
      city,
    });
    for (let w = 1; w <= WORKERS_PER_AGENCY; w += 1) {
      const deployed = w <= 2;
      workers.push({
        id: `seed_worker_a${pad(n)}_w${pad(w)}`,
        agencyNumber: n,
        fullName: `${FIRST[(w + n) % FIRST.length]} ${LAST[(w + 3) % LAST.length]} A${pad(n)}`,
        status: deployed ? 'Deployed' : 'Available',
        skills: SERVICES[(n + w) % SERVICES.length],
        dailyRate: 450 + ((n + w) % 11) * 5,
        experience: (n + w) % 12,
        phone: `+63917${pad(n)}${pad(w)}000`,
        city,
      });
    }
  }

  const deployedIds = {};
  workers.forEach((worker) => {
    if (worker.status !== 'Deployed') return;
    if (!deployedIds[worker.agencyNumber]) deployedIds[worker.agencyNumber] = [];
    deployedIds[worker.agencyNumber].push(worker.id);
  });

  for (let n = 1; n <= CLIENTS; n += 1) {
    const client = clients[n - 1];
    for (let slot = 0; slot < SLOTS; slot += 1) {
      const agencyN = agencyNumber(n, slot);
      const agency = agencies[agencyN - 1];
      const when = slotWhen(slot);
      const status = slotStatus(slot);
      const skills = SERVICES[(n + slot) % SERVICES.length];
      const daily = 450 + slot * 5;
      const crew = deployedIds[agencyN] || [];
      const money = quote(crew.length || 2, daily, when.days);
      const requestId = `seed_req_c${pad(n)}_a${pad(agencyN)}`;
      const flowId = `flow_${requestId}_${'pending_uid_' + pad(agencyN)}`;
      requests.push({
        requestId,
        clientNumber: n,
        agencyNumber: agencyN,
        slot,
        when,
        status,
        skills,
        daily,
        money,
        crew,
        title: `${skills[0]} — ${client.city} ${pad(n)}-${slot + 1}`,
      });
      flows.push({ requestId, flowId, clientNumber: n, agencyNumber: agencyN, slot, when, status, skills, daily, money, crew, title: requests[requests.length - 1].title });
      matches.push({ requestId, clientNumber: n, agencyNumber: agencyN, slot });
      if (status.rated) ratings.push({ requestId, clientNumber: n, agencyNumber: agencyN, slot, when, score: slot % 2 === 0 ? 5 : 4 });
    }
  }

  return { clients, agencies, workers, requests, flows, matches, ratings };
}

function profileDocs(plan, uids) {
  const nowIso = new Date().toISOString();
  const clientDocs = plan.clients.map((client) => {
    const uid = uids.clients[client.number];
    return {
      id: uid,
      data: {
        uid,
        full_name: client.fullName,
        contact: `+63918${pad(client.number)}00000`.slice(0, 13),
        email: client.email,
        residential_address: `Purok ${client.number}, ${client.city}, Negros Occidental`,
        farm_location: '',
        id_document: '',
        selfie_document: '',
        title_document: '',
        agency_id: null,
        latitude: 10.6765 + client.number * 0.01,
        longitude: 122.9509 + client.number * 0.01,
        is_verified: true,
        status: 'approved',
        decline_count: 0,
        rejection_reason: null,
        rejection_notes: null,
        role: 'client',
        created_at: nowIso,
        seed: true,
      },
    };
  });
  const agencyDocs = plan.agencies.map((agency) => {
    const uid = uids.agencies[agency.number];
    return {
      id: uid,
      data: {
        uid,
        agency_name: agency.name,
        contact_number: `+63919${pad(agency.number)}00000`.slice(0, 13),
        email: agency.email,
        service_areas: [agency.city, 'Negros Occidental'],
        job_types: SERVICES[(agency.number - 1) % SERVICES.length],
        id_document: '',
        clearance_document: '',
        latitude: 10.64 + agency.number * 0.012,
        longitude: 122.96 + agency.number * 0.008,
        is_verified: true,
        status: 'approved',
        decline_count: 0,
        rejection_reason: null,
        role: 'agency',
        years_in_service: 2 + (agency.number % 15),
        description: `${agency.name} supplies field crews around ${agency.city}.`,
        rate_min: 450,
        rate_max: 500,
        created_at: nowIso,
        seed: true,
      },
    };
  });
  return { clientDocs, agencyDocs };
}

function transactionDocs(plan, uids) {
  const byClient = {};
  const byAgency = {};
  plan.clients.forEach((client) => { byClient[client.number] = client; });
  plan.agencies.forEach((agency) => { byAgency[agency.number] = agency; });

  const requests = plan.requests.map((row) => {
    const client = byClient[row.clientNumber];
    const agency = byAgency[row.agencyNumber];
    const clientUid = uids.clients[row.clientNumber];
    const agencyUid = uids.agencies[row.agencyNumber];
    return {
      id: row.requestId,
      data: {
        client_id: clientUid,
        selected_agency_id: agencyUid,
        title: row.title,
        work_type: row.skills[0],
        skills: row.skills,
        farm_category: 'General Agriculture',
        workers_needed: row.money.workers,
        workers_assigned: row.money.workers,
        deployment_status: row.slot >= 8 ? 'Not Yet Assigned' : 'Assigned',
        location: `${client.city}, Negros Occidental`,
        farms: [{
          id: 'farm-1',
          name: `${client.fullName} farm`,
          location: `${client.city}, Negros Occidental`,
          workersNeeded: row.money.workers,
          skills: row.skills,
          startDate: row.when.startYmd,
          endDate: row.when.endYmd,
          latitude: 10.6765 + row.clientNumber * 0.01,
          longitude: 122.9509 + row.clientNumber * 0.01,
        }],
        farm_sites: [{
          id: 'farm-1',
          name: `${client.fullName} farm`,
          location: `${client.city}, Negros Occidental`,
          workersNeeded: row.money.workers,
          skills: row.skills,
          startDate: row.when.startYmd,
          endDate: row.when.endYmd,
        }],
        latitude: 10.6765 + row.clientNumber * 0.01,
        longitude: 122.9509 + row.clientNumber * 0.01,
        start_date: row.when.startYmd,
        end_date: row.when.endYmd,
        hourly_rate: row.daily,
        experience_years: 1 + (row.slot % 5),
        notes: 'Seeded FarmEZ transaction.',
        status: 'Matching Agencies',
        date_posted: row.when.iso,
        created_at: row.when.iso,
        seed: true,
      },
      clientUid,
      agencyUid,
      agencyName: agency.name,
      clientName: client.fullName,
    };
  });

  const flows = plan.flows.map((row, index) => {
    const request = requests[index];
    const flowId = `flow_${row.requestId}_${request.agencyUid}`;
    const method = row.slot % 2 === 0 ? 'external_transfer' : 'pay_in_person';
    const methodLabel = method === 'external_transfer' ? 'External transfer' : 'Pay at the agency';
    const paid = row.status.payStatus === 'paid' || row.status.payStatus === 'awaiting_agency';
    return {
      id: flowId,
      data: {
        id: flowId,
        jobId: row.requestId,
        clientId: request.clientUid,
        clientName: request.clientName,
        agencyId: request.agencyUid,
        agencyName: request.agencyName,
        jobTitle: row.title,
        workType: row.skills[0],
        skills: row.skills,
        location: request.data.location,
        workersNeeded: row.money.workers,
        hourlyRate: row.daily,
        startDate: row.when.startYmd,
        endDate: row.when.endYmd,
        dateNeeded: row.when.startYmd,
        createdAt: row.when.iso,
        updatedAt: row.when.iso,
        flowStatus: row.status.flowStatus,
        offer: {
          workerDailySalary: row.daily,
          availableWorkers: row.money.workers,
        },
        deployment: {
          workerIds: row.crew,
          workersAssigned: row.crew.length,
          startDate: row.when.startYmd,
          endDate: row.when.endYmd,
          status: row.slot <= 7 ? 'in_progress' : 'not_assigned',
        },
        settlement: {
          ownerConfirmedAt: row.when.iso,
          paidAt: paid ? row.when.iso : '',
          status: row.status.payStatus,
          wages: row.money.wages,
          fee: row.money.fee,
          feeRate: row.money.feeRate,
          total: row.money.total,
          agencyNet: row.money.agencyNet,
          platformShare: row.money.platformShare,
          method,
          methodLabel,
          transactionRef: `FEZ${pad(row.clientNumber)}${pad(row.agencyNumber)}${row.slot}`,
          payerName: request.clientName,
          receipt: row.status.payStatus === 'paid'
            ? {
              id: `FEZ-${row.when.startYmd.replace(/-/g, '')}-C${pad(row.clientNumber)}A${pad(row.agencyNumber)}`,
              issuedAt: row.when.iso,
              total: row.money.total,
              wages: row.money.wages,
              fee: row.money.fee,
              agencyNet: row.money.agencyNet,
              platformShare: row.money.platformShare,
              methodLabel,
              transactionRef: `FEZ${pad(row.clientNumber)}${pad(row.agencyNumber)}${row.slot}`,
              jobTitle: row.title,
              clientName: request.clientName,
              agencyName: request.agencyName,
            }
            : null,
        },
        seed: true,
      },
    };
  });

  const matches = plan.matches.map((row) => {
    const request = requests.find((item) => item.id === row.requestId);
    return {
      id: `seed_match_c${pad(row.clientNumber)}_a${pad(row.agencyNumber)}`,
      data: {
        labor_request_id: row.requestId,
        agency_id: request.agencyUid,
        client_id: request.clientUid,
        compatibility_score: Math.round((0.62 + row.slot * 0.03) * 100) / 100,
        match_rank: row.slot + 1,
        seed: true,
      },
    };
  });

  const ratings = plan.ratings.map((row) => {
    const request = requests.find((item) => item.id === row.requestId);
    const id = `${request.clientUid}_${row.requestId}_${request.agencyUid}`;
    return {
      id,
      data: {
        clientId: request.clientUid,
        agencyId: request.agencyUid,
        jobId: row.requestId,
        clientName: request.clientName,
        score: row.score,
        comment: row.score === 5 ? 'Crew finished the block on schedule.' : 'Work was solid, with one slow morning.',
        ratedAt: row.when.iso,
        seed: true,
      },
    };
  });

  return { requests, flows, matches, ratings };
}

function countTransactions(plan) {
  const perClient = {};
  const perAgency = {};
  for (let n = 1; n <= CLIENTS; n += 1) perClient[clientEmail(n)] = 0;
  for (let n = 1; n <= AGENCIES; n += 1) perAgency[agencyEmail(n)] = 0;
  plan.requests.forEach((row) => {
    perClient[clientEmail(row.clientNumber)] += 1;
    perAgency[agencyEmail(row.agencyNumber)] += 1;
  });
  return { perClient, perAgency };
}

function printCounts(title, perClient, perAgency) {
  console.log(title);
  Object.keys(perClient).sort().forEach((email) => {
    console.log(`  ${email}  ${perClient[email]}`);
  });
  Object.keys(perAgency).sort().forEach((email) => {
    console.log(`  ${email}  ${perAgency[email]}`);
  });
  const bad = []
    .concat(Object.entries(perClient), Object.entries(perAgency))
    .filter(([, count]) => count !== 10);
  if (bad.length) {
    throw new Error(`Expected every client and agency to have 10 transactions. ${bad.length} did not.`);
  }
  console.log('Verification passed: every client and every agency has 10 transactions.');
}

function serializeValue(value) {
  if (value == null) return value;
  if (typeof value.toDate === 'function') {
    try { return value.toDate().toISOString(); } catch (e) { return null; }
  }
  if (Array.isArray(value)) return value.map(serializeValue);
  if (typeof value === 'object') {
    const out = {};
    Object.keys(value).forEach((key) => { out[key] = serializeValue(value[key]); });
    return out;
  }
  return value;
}

function requireCredentials() {
  const file = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (!file) {
    throw new Error('Set GOOGLE_APPLICATION_CREDENTIALS to the service-account JSON path.');
  }
  if (!fs.existsSync(file)) {
    throw new Error('GOOGLE_APPLICATION_CREDENTIALS file was not found.');
  }
}

function requirePassword() {
  const password = process.env.SEED_PASSWORD || '';
  if (password.length < 6) {
    throw new Error('Set SEED_PASSWORD to a shared test password of at least 6 characters.');
  }
  return password;
}

function initAdmin() {
  requireCredentials();
  const admin = require('firebase-admin');
  if (!admin.apps.length) {
    admin.initializeApp({ credential: admin.credential.applicationDefault() });
  }
  return admin;
}

async function commitOps(db, ops) {
  const size = 400;
  for (let i = 0; i < ops.length; i += size) {
    const batch = db.batch();
    ops.slice(i, i + size).forEach((op) => {
      if (op.type === 'delete') batch.delete(op.ref);
      else batch.set(op.ref, op.data);
    });
    await batch.commit();
    console.log(`Committed ${Math.min(i + size, ops.length)} / ${ops.length}`);
  }
}

async function backupCollections(db) {
  const exportedAt = new Date().toISOString();
  const stamp = exportedAt.replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
  const dir = path.join(__dirname, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `farmez-backup-${stamp}.json`);
  const collections = {};
  for (const name of BACKUP_COLLECTIONS) {
    const snap = await db.collection(name).get();
    collections[name] = snap.docs.map((doc) => ({ id: doc.id, data: serializeValue(doc.data()) }));
    console.log(`Backed up ${name}: ${snap.size}`);
  }
  fs.writeFileSync(file, JSON.stringify({ exportedAt, collections }));
  console.log(`Backup written (${BACKUP_COLLECTIONS.length} collections).`);
  return file;
}

async function loadKeepSet(db) {
  const listed = keepEmailsFromEnv();
  if (!listed.length) {
    throw new Error('Set SEED_KEEP_EMAILS to the real admin and super-admin emails, comma-separated. Refusing to guess.');
  }
  const snap = await db.collection('admins').get();
  const fromAdmins = [];
  const adminUids = new Set();
  snap.docs.forEach((doc) => {
    adminUids.add(doc.id);
    const email = String(doc.get('email') || '').trim().toLowerCase();
    if (email) fromAdmins.push(email);
  });
  const keep = new Set(listed.concat(fromAdmins));
  return { keep, listed, fromAdmins, adminUids };
}

async function planLegacy(db) {
  const { keep, listed, fromAdmins, adminUids } = await loadKeepSet(db);
  const deletions = {
    labor_requests: [],
    job_flows: [],
    job_matches: [],
    agency_ratings: [],
    clients: [],
    agencies: [],
    workers: [],
  };
  for (const name of ['labor_requests', 'job_flows', 'job_matches', 'agency_ratings']) {
    const snap = await db.collection(name).get();
    snap.docs.forEach((doc) => {
      if (doc.get('seed') === true) return;
      deletions[name].push(doc.ref);
    });
  }
  const keptAgencyIds = new Set();
  for (const name of ['clients', 'agencies']) {
    const snap = await db.collection(name).get();
    snap.docs.forEach((doc) => {
      const email = String(doc.get('email') || '').trim().toLowerCase();
      const kept = doc.get('seed') === true || adminUids.has(doc.id) || (email && keep.has(email));
      if (kept) {
        if (name === 'agencies') keptAgencyIds.add(doc.id);
        return;
      }
      deletions[name].push({ ref: doc.ref, email, uid: doc.id });
    });
  }
  const workerSnap = await db.collection('workers').get();
  workerSnap.docs.forEach((doc) => {
    if (doc.get('seed') === true) return;
    const agencyId = String(doc.get('agency_id') || '');
    if (!agencyId || !keptAgencyIds.has(agencyId)) deletions.workers.push(doc.ref);
  });
  return { deletions, keep, listed, fromAdmins };
}

function printLegacyPlan(plan) {
  console.log('Legacy delete counts (untagged test data only):');
  Object.keys(plan.deletions).forEach((name) => {
    console.log(`  ${name}: ${plan.deletions[name].length}`);
  });
  console.log('Accounts kept from SEED_KEEP_EMAILS:');
  plan.listed.forEach((email) => console.log(`  ${email}`));
  console.log('Accounts also kept because an admins document has their email:');
  plan.fromAdmins.forEach((email) => console.log(`  ${email}`));
  const sample = plan.deletions.clients.concat(plan.deletions.agencies).slice(0, 20);
  if (sample.length) {
    console.log('First client/agency emails that would be deleted:');
    sample.forEach((row) => console.log(`  ${row.email || '(no email)'}  ${row.uid}`));
  }
}

async function applyLegacy(db, auth, plan) {
  const ops = [];
  ['labor_requests', 'job_flows', 'job_matches', 'agency_ratings', 'workers'].forEach((name) => {
    plan.deletions[name].forEach((ref) => ops.push({ type: 'delete', ref }));
  });
  plan.deletions.clients.concat(plan.deletions.agencies).forEach((row) => {
    ops.push({ type: 'delete', ref: row.ref });
  });
  await commitOps(db, ops);
  const emails = plan.deletions.clients.concat(plan.deletions.agencies)
    .map((row) => row.email)
    .filter((email) => email && !plan.keep.has(email));
  for (let i = 0; i < emails.length; i += 1) {
    try {
      const user = await auth.getUserByEmail(emails[i]);
      if (!plan.keep.has(emails[i])) await auth.deleteUser(user.uid);
    } catch (err) {
      if (!err || err.code !== 'auth/user-not-found') throw err;
    }
    if ((i + 1) % 10 === 0) console.log(`Removed legacy Auth users ${i + 1} / ${emails.length}`);
  }
}

async function planSeedWipe(db) {
  const refs = [];
  for (const name of DATA_COLLECTIONS) {
    const snap = await db.collection(name).where('seed', '==', true).get();
    snap.docs.forEach((doc) => refs.push(doc.ref));
    console.log(`Seeded ${name} to remove: ${snap.size}`);
  }
  return refs;
}

async function deleteSeedUsers(auth) {
  const emails = [];
  for (let n = 1; n <= CLIENTS; n += 1) emails.push(clientEmail(n));
  for (let n = 1; n <= AGENCIES; n += 1) emails.push(agencyEmail(n));
  for (let i = 0; i < emails.length; i += 1) {
    try {
      const user = await auth.getUserByEmail(emails[i]);
      await auth.deleteUser(user.uid);
    } catch (err) {
      if (!err || err.code !== 'auth/user-not-found') throw err;
    }
    if ((i + 1) % 10 === 0) console.log(`Removed seeded Auth users ${i + 1} / ${emails.length}`);
  }
}

async function ensureUser(auth, email, password, displayName) {
  try {
    const existing = await auth.getUserByEmail(email);
    await auth.updateUser(existing.uid, { emailVerified: true, displayName, password });
    return existing.uid;
  } catch (err) {
    if (!err || err.code !== 'auth/user-not-found') throw err;
  }
  const created = await auth.createUser({
    email,
    password,
    emailVerified: true,
    displayName,
  });
  return created.uid;
}

async function verifyWritten(db, uids) {
  const snap = await db.collection('labor_requests').where('seed', '==', true).get();
  const perClient = {};
  const perAgency = {};
  for (let n = 1; n <= CLIENTS; n += 1) perClient[uids.clients[n]] = 0;
  for (let n = 1; n <= AGENCIES; n += 1) perAgency[uids.agencies[n]] = 0;
  snap.docs.forEach((doc) => {
    const clientId = doc.get('client_id');
    const agencyId = doc.get('selected_agency_id');
    if (Object.prototype.hasOwnProperty.call(perClient, clientId)) perClient[clientId] += 1;
    if (Object.prototype.hasOwnProperty.call(perAgency, agencyId)) perAgency[agencyId] += 1;
  });
  const flowSnap = await db.collection('job_flows').where('seed', '==', true).get();
  let payments = 0;
  flowSnap.docs.forEach((doc) => {
    const settlement = doc.get('settlement') || {};
    if (settlement.ownerConfirmedAt) payments += 1;
  });
  if (payments !== CLIENTS * SLOTS) {
    throw new Error(`Expected ${CLIENTS * SLOTS} payment flows, found ${payments}.`);
  }
  const labeledClients = {};
  const labeledAgencies = {};
  for (let n = 1; n <= CLIENTS; n += 1) labeledClients[clientEmail(n)] = perClient[uids.clients[n]] || 0;
  for (let n = 1; n <= AGENCIES; n += 1) labeledAgencies[agencyEmail(n)] = perAgency[uids.agencies[n]] || 0;
  printCounts('Written labor requests:', labeledClients, labeledAgencies);
  console.log(`Payment flows with ownerConfirmedAt: ${payments}`);
}

async function seedAll(db, auth, password, plan) {
  const uids = { clients: {}, agencies: {} };
  for (let n = 1; n <= CLIENTS; n += 1) {
    const client = plan.clients[n - 1];
    uids.clients[n] = await ensureUser(auth, client.email, password, client.fullName);
    if (n % 10 === 0) console.log(`Client Auth users ${n} / ${CLIENTS}`);
  }
  for (let n = 1; n <= AGENCIES; n += 1) {
    const agency = plan.agencies[n - 1];
    uids.agencies[n] = await ensureUser(auth, agency.email, password, agency.name);
    if (n % 10 === 0) console.log(`Agency Auth users ${n} / ${AGENCIES}`);
  }

  const profiles = profileDocs(plan, uids);
  const tx = transactionDocs(plan, uids);
  const ops = [];
  profiles.clientDocs.forEach((doc) => ops.push({ type: 'set', ref: db.collection('clients').doc(doc.id), data: doc.data }));
  profiles.agencyDocs.forEach((doc) => ops.push({ type: 'set', ref: db.collection('agencies').doc(doc.id), data: doc.data }));
  plan.workers.forEach((worker) => {
    const [first, ...rest] = worker.fullName.split(' ');
    ops.push({
      type: 'set',
      ref: db.collection('workers').doc(worker.id),
      data: {
        id: worker.id,
        agency_id: uids.agencies[worker.agencyNumber],
        first_name: first,
        last_name: rest.join(' '),
        fullName: worker.fullName,
        skills: worker.skills,
        experience: worker.experience,
        status: worker.status,
        is_available: worker.status === 'Available',
        dailyRate: worker.dailyRate,
        phone: worker.phone,
        contact: worker.phone,
        location: `${worker.city}, Negros Occidental`,
        city: worker.city,
        province: 'Negros Occidental',
        seed: true,
        created_at: new Date().toISOString(),
      },
    });
  });
  tx.requests.forEach((doc) => ops.push({ type: 'set', ref: db.collection('labor_requests').doc(doc.id), data: doc.data }));
  tx.flows.forEach((doc) => ops.push({ type: 'set', ref: db.collection('job_flows').doc(doc.id), data: doc.data }));
  tx.matches.forEach((doc) => ops.push({ type: 'set', ref: db.collection('job_matches').doc(doc.id), data: doc.data }));
  tx.ratings.forEach((doc) => ops.push({ type: 'set', ref: db.collection('agency_ratings').doc(doc.id), data: doc.data }));
  console.log(`Writing ${ops.length} documents.`);
  await commitOps(db, ops);
  await verifyWritten(db, uids);
}

function printHelp() {
  console.log([
    'Usage: node scripts/seed-farmez.js [--dry-run] [--wipe] [--wipe-legacy]',
    'Env: GOOGLE_APPLICATION_CREDENTIALS, SEED_PASSWORD, SEED_KEEP_EMAILS (required with --wipe-legacy)',
  ].join('\n'));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }
  const plan = buildPlan();
  const counts = countTransactions(plan);
  console.log(`Plan: ${CLIENTS} clients, ${AGENCIES} agencies, ${plan.requests.length} transactions, ${plan.workers.length} workers, ${plan.ratings.length} ratings.`);
  printCounts('Planned transactions:', counts.perClient, counts.perAgency);

  if (args.dryRun && !args.wipe && !args.wipeLegacy) {
    console.log('Dry run only. No Firebase connection, backup, or write.');
    return;
  }

  const admin = initAdmin();
  const db = admin.firestore();
  const auth = admin.auth();

  if (args.dryRun) {
    if (args.wipe) await planSeedWipe(db);
    if (args.wipeLegacy) printLegacyPlan(await planLegacy(db));
    console.log('Dry run only. Nothing was written or deleted.');
    return;
  }

  const password = requirePassword();
  await backupCollections(db);

  if (args.wipeLegacy) {
    const legacy = await planLegacy(db);
    printLegacyPlan(legacy);
    await confirm('WIPE LEGACY');
    await applyLegacy(db, auth, legacy);
    console.log('Legacy untagged test data removed.');
  }
  if (args.wipe) {
    const refs = await planSeedWipe(db);
    await confirm('WIPE SEED');
    await commitOps(db, refs.map((ref) => ({ type: 'delete', ref })));
    await deleteSeedUsers(auth);
    console.log('Previous seed documents and farmez.test Auth users removed.');
  }

  await seedAll(db, auth, password, plan);
  console.log('Shared test password (shown once):');
  console.log(password);
}

main().catch((err) => {
  console.error(`Seed failed: ${safeError(err)}`);
  process.exit(1);
});

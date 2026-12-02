/**
 * FarmEZ Agency Verified Portal — shared job records in Firestore.
 */
(function () {
  'use strict';

  const STORAGE_PREFIX = 'farmez_agency';

  function getStorageKeys() {
    const agencyId = getAgencyId() || 'session';
    return {
      requests: `${STORAGE_PREFIX}_${agencyId}_client_requests`,
      workers: `${STORAGE_PREFIX}_${agencyId}_workers`,
      assignments: `${STORAGE_PREFIX}_${agencyId}_assignments`,
      contracts: `${STORAGE_PREFIX}_${agencyId}_contracts`,
      messages: `${STORAGE_PREFIX}_${agencyId}_messages`,
      profile: `${STORAGE_PREFIX}_${agencyId}_profile`,
      activeMatchRequest: `${STORAGE_PREFIX}_${agencyId}_active_match`,
      initFlag: `${STORAGE_PREFIX}_${agencyId}_portal_v2`,
    };
  }

  const LEGACY_STORAGE_KEYS = [
    'farmez_agency_client_requests',
    'farmez_agency_workers',
    'farmez_agency_assignments',
    'farmez_agency_contracts',
    'farmez_agency_messages',
    'farmez_agency_profile',
    'farmez_agency_active_match_request',
  ];

  const SKILL_TAGS = (window.FarmEZLaborTypes && window.FarmEZLaborTypes.SKILL_TAGS) || [
    'Planting', 'Harvesting', 'Cropping', 'Sugarcane Harvesting', 'Rice Planting', 'Corn Planting',
    'Land Preparation', 'Weeding', 'Fertilizing', 'Irrigation Support', 'Seedling Preparation',
    'Crop Maintenance', 'Post-Harvest Handling', 'Loading and Hauling', 'Pesticide or Spraying Assistance',
    'Livestock Handling', 'Animal Feeding', 'Cleaning Livestock Areas',
    'Cattle Care', 'Goat / Sheep Care', 'Poultry Care', 'Swine Care', 'Dairy Assistance',
    'Herd Health Monitoring', 'Milking Assistance', 'Pasture Maintenance', 'Livestock Transport',
    'Barn / Pen Maintenance',
  ];

  const SERVICE_TAGS = (window.FarmEZLaborTypes && window.FarmEZLaborTypes.SERVICE_TAGS) || [
    'Planting', 'Harvesting', 'Cropping', 'Livestock Handling', 'Land Preparation', 'Weeding',
    'Fertilizing', 'Irrigation Support', 'Post-Harvest Handling', 'Loading and Hauling', 'Spraying Assistance',
    'Animal Feeding', 'Cattle Care', 'Poultry Care', 'Dairy Assistance', 'Pasture Maintenance',
  ];

  const NEGROS_LOCATIONS = [
    'Bacolod City', 'Bago City', 'Cadiz City', 'Escalante City', 'Himamaylan City', 'Kabankalan City',
    'La Carlota City', 'Sagay City', 'San Carlos City', 'Silay City', 'Sipalay City', 'Talisay City',
    'Victorias City', 'Murcia', 'Hinigaran', 'Pulupandan', 'Valladolid', 'E.B. Magalona',
  ];

  const SAMPLE_WORKER_IDS = new Set([
    'WRK-001', 'WRK-002',
    'WRK-101', 'WRK-102', 'WRK-103', 'WRK-104', 'WRK-105', 'WRK-106',
    'WRK-107', 'WRK-108', 'WRK-109', 'WRK-110', 'WRK-111',
  ]);

  function isDemoWorkerRow(worker) {
    if (window.FarmEZWorkforceSeed?.isDemoWorker) return window.FarmEZWorkforceSeed.isDemoWorker(worker);
    if (!worker) return false;
    if (worker._seed === true || worker.seed === true || worker.seeded === true) return true;
    const id = String(worker.id || worker.firestoreId || '');
    if (id.startsWith('DEMO-W-') || id.startsWith('seed_worker_')) return true;
    if (SAMPLE_WORKER_IDS.has(id)) return true;
    if (/^a\d{2}w\d{2}$/i.test(id)) return true;
    return false;
  }

  /**
   * Seed gate for THIS agency only. Do not consult farmez_user — a leftover seed
   * client session on the same browser previously failed the gate open and kept DEMO-W.
   */
  function isSeedAgencyAccount() {
    const session = getAgencySession();
    if (window.FarmEZWorkforceSeed?.isSeedAccount?.(session)) return true;
    if (session && (session.seed === true || session.seeded === true)) return true;
    const email = String(session?.email || '').trim().toLowerCase();
    return !!email && email.endsWith('@farmez.test');
  }

  function workerOwnerId(worker) {
    if (window.FarmEZWorkforceSeed?.workerAgencyId) return window.FarmEZWorkforceSeed.workerAgencyId(worker);
    return String(worker?.agencyId || worker?.agency_id || worker?.agencyUid || '').trim();
  }

  function workerBelongsHere(worker) {
    const agencyId = String(getAgencyId() || '').trim();
    if (window.FarmEZWorkforceSeed?.belongsToAgency) {
      return window.FarmEZWorkforceSeed.belongsToAgency(worker, agencyId);
    }
    const owner = workerOwnerId(worker);
    if (!agencyId) return !owner;
    if (!owner) return true;
    return owner === agencyId;
  }

  function dropSampleWorkers(workers) {
    const allowDemo = isSeedAgencyAccount();
    const agencyId = getAgencyId();
    if (window.FarmEZWorkforceSeed?.sanitizeAgencyRoster) {
      return window.FarmEZWorkforceSeed.sanitizeAgencyRoster(workers, agencyId, { allowDemo });
    }
    return (Array.isArray(workers) ? workers : []).filter((w) => {
      if (!w) return false;
      if (SAMPLE_WORKER_IDS.has(String(w.id || ''))) return false;
      if (!allowDemo && isDemoWorkerRow(w)) return false;
      if (!workerBelongsHere(w)) return false;
      return true;
    });
  }

  /** Non-seed agencies: strip demo/foreign rows and leaked keys; keep real local workers. */
  function enforceEmptyNonSeedRoster() {
    if (isSeedAgencyAccount()) return false;
    const agencyId = getAgencyId();
    try {
      window.FarmEZWorkforceSeed?.forceEmptyNonSeedRoster?.(agencyId);
    } catch (e) { /* optional */ }
    try {
      ['farmez_agency_workers', 'farmez_agency_session_workers'].forEach((key) => localStorage.removeItem(key));
      if (agencyId) localStorage.removeItem(`farmez_workforce_seed_v1_${agencyId}`);
    } catch (e) { /* ignore */ }
    state.workers = dropSampleWorkers(recoverWorkers(getStorageKeys()));
    return true;
  }

  let state = {
    requests: [],
    workers: [],
    assignments: [],
    contracts: [],
    messages: {},
    profile: {},
    activeChatClientId: null,
    activeChatFlowId: null,
    activeMatchRequestId: null,
    activeRequestFilter: 'all',
    activeDetailFlowId: null,
    activeDeployFlowId: null,
    workerPickMode: null,
    selectedWorkerIds: [],
    workerFormSkills: [],
    profileServiceAreas: [],
    profileServices: [],
    profileEditing: false,
    editingWorkerId: null,
    globalSearchQuery: '',
    tabFilters: {},
    workerStatusFilter: 'all',
    rosterReady: false,
    contractScope: 'active',
    confirmationFilter: 'pending',
    confirmationReturn: 'myConfirmation',
    reviewFlowId: null,
    attendanceBoardOpen: false,
  };

  const FILTER_MOUNTS = {
    clientRequests: 'clientRequestsFilterMount',
    workerPool: 'workerPoolFilterMount',
    assignments: 'assignmentsFilterMount',
    contracts: 'contractsFilterMount',
    messages: 'messagesFilterMount',
  };

  function getTabFilter(key) {
    if (!state.tabFilters[key]) state.tabFilters[key] = { search: '', from: '', to: '', sort: 'recent' };
    return state.tabFilters[key];
  }

  function agencyFilterToolbarHtml(id, withDates = true, withSort = true, withClear = true) {
    const lookback = id === 'clientRequestsFilter' ? `
        <select id="${id}Lookback" aria-label="Request lookback">
          <option value="all" selected>All dates (workforce planning)</option>
          <option value="6m">Last 6 months</option>
          <option value="12m">Last 12 months</option>
          <option value="24m">Last 24 months</option>
        </select>` : '';
    const dates = withDates ? `
        <div class="filter-date-range" aria-label="Date range">
          <label class="filter-date-label" for="${id}DateFrom">From</label>
          <input type="date" class="filter-date" id="${id}DateFrom" aria-label="From date">
          <label class="filter-date-label" for="${id}DateTo">To</label>
          <input type="date" class="filter-date" id="${id}DateTo" aria-label="To date">
        </div>` : '';
    const sort = withSort ? `
        <select id="${id}Sort" aria-label="Sort">
          <option value="recent">Most recent</option>
          <option value="oldest">Oldest first</option>
          <option value="name">Name A–Z</option>
        </select>` : '';
    return `
      <div class="agency-filter-toolbar" id="${id}">
        <input type="search" id="${id}Search" placeholder="Search this tab…" aria-label="Search">
        ${lookback}
        ${dates}
        ${sort}
        ${withClear ? `<button type="button" class="filter-clear-btn" data-filter-clear="${id}"><i class="fas fa-times"></i> Clear</button>` : ''}
      </div>`;
  }

  function parseFilterDate(val) {
    if (!val) return null;
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function recordSearchHaystack(record, extraFields) {
    return [record.id, record.clientName, record.jobTitle, record.workType, record.location, record.status,
      record.fullName, record.contact, record.fileName, record.notes, ...(record.skills || []), ...(extraFields || [])].join(' ').toLowerCase();
  }

  function applyTabFilters(records, filterKey, getDateField, getNameField, options) {
    const opts = options || {};
    const f = getTabFilter(filterKey);
    const barId = `${filterKey}Filter`;
    const searchBox = document.getElementById(`${barId}Search`);
    const search = (searchBox ? searchBox.value : (f.search || state.globalSearchQuery || '')).trim().toLowerCase();
    const from = opts.skipDates ? '' : (document.getElementById(`${barId}DateFrom`)?.value || f.from || '');
    const to = opts.skipDates ? '' : (document.getElementById(`${barId}DateTo`)?.value || f.to || '');
    const sort = document.getElementById(`${barId}Sort`)?.value || f.sort || 'recent';
    const fromDate = parseFilterDate(from);
    const toDate = parseFilterDate(to);
    if (toDate) toDate.setHours(23, 59, 59, 999);

    let rows = records.slice();
    if (search) {
      rows = rows.filter((r) => recordSearchHaystack(r).includes(search));
    }
    if (!opts.skipDates && (from || to)) {
      rows = rows.filter((r) => {
        const raw = getDateField(r);
        const d = parseFilterDate(raw);
        if (!d) return !!opts.keepUndated;
        if (fromDate && d < fromDate) return false;
        if (toDate && d > toDate) return false;
        return true;
      });
    }
    rows.sort((a, b) => {
      if (sort === 'name') {
        return String(getNameField(a)).localeCompare(String(getNameField(b)));
      }
      const da = parseFilterDate(getDateField(a))?.getTime() || 0;
      const db = parseFilterDate(getDateField(b))?.getTime() || 0;
      return sort === 'oldest' ? da - db : db - da;
    });
    return rows;
  }

  function mountTabFilters() {
    Object.entries(FILTER_MOUNTS).forEach(([key, mountId]) => {
      const mount = document.getElementById(mountId);
      if (!mount || mount.dataset.mounted === '1') return;
      const barId = `${key}Filter`;
      mount.innerHTML = agencyFilterToolbarHtml(barId, key !== 'messages', key !== 'messages', key !== 'messages');
      mount.dataset.mounted = '1';
      bindTabFilterBar(key, barId);
    });
  }

  function bindTabFilterBar(key, barId) {
    const bar = document.getElementById(barId);
    if (!bar || bar.dataset.bound === '1') return;
    bar.dataset.bound = '1';
    const persistAndRender = () => {
      const f = getTabFilter(key);
      f.search = document.getElementById(`${barId}Search`)?.value || '';
      f.from = document.getElementById(`${barId}DateFrom`)?.value || '';
      f.to = document.getElementById(`${barId}DateTo`)?.value || '';
      f.sort = document.getElementById(`${barId}Sort`)?.value || 'recent';
      if (key === 'clientRequests') renderClientRequests();
      if (key === 'workerPool') renderWorkerPool();
      if (key === 'assignments') renderAssignments();
      if (key === 'contracts') renderContracts();
      if (key === 'messages') renderMessages();
    };
    bar.querySelectorAll('input, select').forEach((el) => {
      if (el.id === `${barId}Lookback`) {
        el.addEventListener('change', () => applyRequestLookback(el.value || 'all'));
        return;
      }
      el.addEventListener('input', persistAndRender);
      el.addEventListener('change', persistAndRender);
    });
    bar.querySelector(`[data-filter-clear="${barId}"]`)?.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const search = document.getElementById(`${barId}Search`);
      const from = document.getElementById(`${barId}DateFrom`);
      const to = document.getElementById(`${barId}DateTo`);
      const sort = document.getElementById(`${barId}Sort`);
      const lookback = document.getElementById(`${barId}Lookback`);
      if (search) search.value = '';
      if (from) from.value = '';
      if (to) to.value = '';
      if (sort) sort.value = 'recent';
      if (lookback) lookback.value = 'all';
      state.globalSearchQuery = '';
      state.tabFilters[key] = { search: '', from: '', to: '', sort: 'recent' };
      persistAndRender();
    });
  }

  function getAssignmentForRequest(r) {
    const id = r.flowId || r.id;
    return state.assignments.find((a) => a.requestId === id || a.requestId === r.id);
  }

  function hasWorkersMatched(r) {
    const asg = getAssignmentForRequest(r);
    if (asg && (asg.workerIds || []).length) return true;
    const flow = flowApi()?.getFlowById(r.flowId || r.id);
    return !!((flow?.deployment?.workerIds || []).length);
  }

  function flowApi() {
    return window.JobRequestFlow;
  }

  function notifyApi() {
    return window.FarmEZNotifications;
  }

  function resolveAgencyRecipientId() {
    return getAgencyId() || notifyApi()?.resolveAgencyRecipient()?.id || null;
  }

  function agencyNotificationVisible(note) {
    if (!note || note.category === 'announcement' || note.category === 'admin' || note.recipientType === 'all') return true;
    if (note.category !== 'job' && note.category !== 'match') return true;
    const agencyId = getAgencyId();
    if (note.recipientId && agencyId && String(note.recipientId) === String(agencyId)) return true;
    const Flow = flowApi();
    if (!Flow || !agencyId || !note.refId) return false;
    return Flow.getFlowsForAgency(getAgencyDisplayName(), agencyId).some((flow) => (
      String(flow.jobId) === String(note.refId) || String(flow.id) === String(note.refId)
    ));
  }

  function resolveClientRecipientId(flow) {
    const reg = window.FarmEZMockRegistry;
    if (flow?.clientId) return flow.clientId;
    if (flow?.clientName && reg?.getClientByName) return reg.getClientByName(flow.clientName)?.id || null;
    return null;
  }

  /** Prefer the labor_request.client_id (Firebase uid) so the client can hydrate this flow. */
  async function ensureFlowClientId(flow) {
    if (!flow) return flow;
    const Flow = flowApi();
    const api = window.farmezAPI;
    const current = String(flow.clientId || '').trim();
    const looksUid = current.length >= 20 && !/^\d+$/.test(current);
    if (looksUid) return flow;
    if (!flow.jobId || !api?.getLaborRequest) return flow;
    try {
      const request = await api.getLaborRequest(flow.jobId);
      const fromJob = String(request?.client_id || request?.clientId || '').trim();
      if (fromJob && fromJob !== current) {
        // Firestore rules forbid changing clientId on update. Only fill orphans so a later
        // create/merge path can carry the correct uid; otherwise keep the existing value.
        if (!current) {
          flow.clientId = fromJob;
          if (Flow?.upsertFlow) Flow.upsertFlow(flow);
        }
      }
    } catch (e) {
      console.warn('Could not resolve client id for this job request.', e);
    }
    return flow;
  }

  /** Push any already-deployed crews onto labor_requests so clients see counts after reload. */
  function healDeployedLaborRequests() {
    const Flow = flowApi();
    if (!Flow?.getFlowsForAgency || !Flow.mirrorLaborRequestFromFlow) return;
    const flows = Flow.getFlowsForAgency(getAgencyDisplayName(), getAgencyId()) || [];
    flows.forEach((flow) => {
      const crew = typeof Flow.crewSize === 'function' ? Flow.crewSize(flow) : 0;
      if (!crew || !flow?.jobId) return;
      if (![
        Flow.FLOW.WORKERS_DEPLOYED,
        Flow.FLOW.JOB_IN_PROGRESS,
        Flow.FLOW.EXTENSION_PENDING,
        Flow.FLOW.JOB_COMPLETED,
      ].includes(flow.flowStatus)) return;
      Flow.mirrorLaborRequestFromFlow(flow);
    });
  }

  function getAgencySession() {
    try {
      return JSON.parse(localStorage.getItem('farmez_agency') || localStorage.getItem('farmez_current_agency') || '{}');
    } catch (e) {
      return {};
    }
  }

  function getAgencyDisplayName() {
    return state.profile.agencyName || getAgencySession().agencyName || getAgencySession().name || 'Agency';
  }

  function migrateLegacyRequestsToFlow() {
    const Flow = flowApi();
    if (!Flow) return;
    const agencyId = getAgencyId();
    if (!agencyId) return;
    const agencyName = getAgencyDisplayName();
    const legacyList = load(getStorageKeys().requests, []);
    if (!Array.isArray(legacyList)) return;
    legacyList.forEach((legacy) => {
      if (!legacy || legacy.flowId) return;
      Flow.createFlowFromLegacyRequest(legacy, agencyId, agencyName);
    });
  }

  function resolveRequestFlow(id, createIfMissing) {
    const Flow = flowApi();
    if (!Flow || !id) return null;
    let flow = Flow.getFlowById(id);
    if (flow) return flow;
    if (createIfMissing === false) return null;

    const legacy = state.requests.find((r) => r.id === id || r.flowId === id)
      || load(getStorageKeys().requests, []).find((r) => r.id === id || r.flowId === id);
    if (!legacy) return null;

    const agencyId = getAgencyId();
    if (!agencyId) return null;
    return Flow.createFlowFromLegacyRequest(legacy, agencyId, getAgencyDisplayName());
  }

  function requestRecencyTime(record) {
    const flow = flowApi()?.getFlowById?.(record?.flowId || record?.id);
    // Prefer created/received (when the request arrived) over updatedAt so older
    // jobs that get touched do not bury brand-new inbox items.
    const stamp = record?.receivedAt
      || record?.createdAt
      || flow?.createdAt
      || record?.updatedAt
      || flow?.updatedAt
      || record?.startDate
      || record?.dateNeeded
      || 0;
    const time = new Date(stamp).getTime();
    return Number.isFinite(time) ? time : 0;
  }

  function isNewIncomingRequest(record) {
    // Only true inbox items — not matched/posted placeholders that already sit elsewhere in the funnel.
    const status = String(record?.status || '');
    const fs = String(record?.flowStatus || '');
    return ['New Request', 'Under Review', 'Waiting'].includes(status)
      || ['request_sent', 'waiting'].includes(fs);
  }

  function sortRequestsNewestFirst(rows) {
    // Pin New Request / incoming first, then newest received/created within each group.
    return [...(rows || [])].sort((a, b) => {
      const aNew = isNewIncomingRequest(a) ? 1 : 0;
      const bNew = isNewIncomingRequest(b) ? 1 : 0;
      if (bNew !== aNew) return bNew - aNew;
      const diff = requestRecencyTime(b) - requestRecencyTime(a);
      if (diff !== 0) return diff;
      return String(b.flowId || b.id || '').localeCompare(String(a.flowId || a.id || ''));
    });
  }

  function agencyRequestStatusLabel(record) {
    const Flow = flowApi();
    if (Flow?.getAgencyLabel && record?.flowStatus) {
      const labeled = Flow.getAgencyLabel(record.flowStatus, record.underReview);
      if (labeled && labeled !== record.flowStatus) return labeled;
    }
    const raw = String(record?.status || record?.flowStatus || '').trim();
    if (!raw) return 'Unknown';
    if (!/[_-]/.test(raw) && /[a-z]/.test(raw) && /[A-Z]/.test(raw)) return raw; // already Title Case-ish
    if (!/[_-]/.test(raw) && !/^[a-z0-9]+$/.test(raw)) return raw;
    return raw.replace(/[_-]+/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
  }

  function syncRequestsFromFlow() {
    const Flow = flowApi();
    if (!Flow) return;
    migrateLegacyRequestsToFlow();
    const flows = Flow.getFlowsForAgency(getAgencyDisplayName(), getAgencyId());
    state.requests = sortRequestsNewestFirst(flows.map((f) => Flow.flowToAgencyRequest(f)));

    flows.forEach((f) => {
      if (f.contract) {
        const idx = state.contracts.findIndex((c) => c.flowId === f.id || c.jobId === f.jobId);
        const row = {
          id: f.contract.id,
          flowId: f.id,
          jobId: f.jobId,
          clientName: f.clientName,
          jobTitle: f.jobTitle,
          fileName: f.contract.fileName,
          contractType: f.contract.contractType,
          notes: f.contract.notes,
          status: f.flowStatus === Flow.FLOW.REVISION_REQUESTED ? 'Revision Requested' : (f.contract.status || 'Signed scan on file'),
          uploadedDate: f.contract.uploadedDate,
          uploadedBy: f.contract.uploadedBy || 'agency',
          eSign: f.contract.eSign || {},
        };
        if (idx >= 0) state.contracts[idx] = row;
        else state.contracts.unshift(row);
      }
    });
  }

  function syncContractsFromRequests() {
    state.requests.forEach((r) => {
      if (!r.contract) return;
      const idx = state.contracts.findIndex((c) => c.flowId === r.flowId || c.jobId === r.jobId);
      const row = {
        id: r.contract.id || ('CTR-' + r.jobId),
        flowId: r.flowId,
        jobId: r.jobId,
        clientName: r.clientName,
        jobTitle: r.jobTitle,
        fileName: r.contract.fileName,
        contractType: r.contract.contractType,
        notes: r.contract.notes,
        status: r.flowStatus === flowApi()?.FLOW.REVISION_REQUESTED ? 'Revision Requested' : (r.contract.status || 'Signed scan on file'),
        uploadedDate: r.contract.uploadedDate,
        uploadedBy: r.contract.uploadedBy || 'agency',
        eSign: r.contract.eSign || {},
      };
      if (idx >= 0) state.contracts[idx] = row;
      else state.contracts.unshift(row);
    });
  }

  function getFlowRecord(id) {
    return resolveRequestFlow(id, false);
  }

  function load(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function save(key, data) {
    localStorage.setItem(key, JSON.stringify(data));
  }

  function pruneOrphanPortalData() {
    const reqIds = new Set(state.requests.map((r) => String(r.flowId || r.id)));
    state.assignments = state.assignments.filter((a) => reqIds.has(String(a.requestId)));
    const flowJobIds = new Set(state.requests.map((r) => String(r.jobId || '')).filter(Boolean));
    state.contracts = state.contracts.filter((c) => {
      if (c.flowId && reqIds.has(String(c.flowId))) return true;
      if (c.jobId && flowJobIds.has(String(c.jobId))) return true;
      return false;
    });
    const clientNames = new Set(state.requests.map((r) => r.clientName).filter(Boolean));
    Object.keys(state.messages).forEach((key) => {
      const thread = state.messages[key];
      if (thread?.clientName && clientNames.size && !clientNames.has(thread.clientName)) {
        delete state.messages[key];
      }
    });
  }

  function persistAll() {
    try { syncRequestsFromFlow(); } catch (e) { console.warn('Request sync skipped', e); }
    try { pruneOrphanPortalData(); } catch (e) { console.warn('Portal cleanup skipped', e); }
    const STORAGE = getStorageKeys();
    const write = (key, data) => {
      try { save(key, data); } catch (e) { console.warn('Could not save portal data', e); }
    };
    write(STORAGE.workers, state.workers);
    write(STORAGE.requests, state.requests);
    write(STORAGE.assignments, state.assignments);
    write(STORAGE.contracts, state.contracts);
    write(STORAGE.messages, state.messages);
    write(STORAGE.profile, state.profile);
    if (state.activeMatchRequestId) write(STORAGE.activeMatchRequest, state.activeMatchRequestId);
    scheduleProfilePublish();
  }

  let profilePublishTimer = null;
  function scheduleProfilePublish() {
    clearTimeout(profilePublishTimer);
    profilePublishTimer = setTimeout(() => { publishAgencyProfile(); }, 500);
  }

  async function publishAgencyProfile() {
    const id = getAgencyId();
    const api = window.farmezAPI;
    if (!id || !api?.updateAgency) return;
    const profile = state.profile || {};
    const payload = {};
    if (state.rosterReady) {
      const publishable = dropSampleWorkers(state.workers || []);
      payload.available_workers = publishable.filter((worker) => worker.status === 'Available').length;
      // Never write DEMO-W / foreign orphans back onto the agency doc.
      payload.crew = publishable.slice(0, 80).map(crewSnapshot);
    }
    if (Array.isArray(profile.serviceAreas) && profile.serviceAreas.length) payload.service_areas = profile.serviceAreas.slice();
    if (Array.isArray(profile.services) && profile.services.length) payload.job_types = profile.services.slice();
    if (profile.description) payload.description = profile.description;
    if (profile.specializations) payload.specializations = profile.specializations;
    if (profile.agencyName) payload.agency_name = profile.agencyName;
    if (profile.yearsInService !== '' && profile.yearsInService != null && !Number.isNaN(Number(profile.yearsInService))) {
      payload.years_in_service = Number(profile.yearsInService);
    }
    if (profile.profileSaved && profile.rateMin) payload.rate_min = Number(profile.rateMin);
    if (profile.profileSaved && profile.rateMax) payload.rate_max = Number(profile.rateMax);
    if (profile.providerTransactions !== '' && profile.providerTransactions != null && !Number.isNaN(Number(profile.providerTransactions))) {
      payload.provider_transactions = Number(profile.providerTransactions);
    }
    if (!Object.keys(payload).length) return;
    try {
      await api.updateAgency(id, payload);
    } catch (e) {
      console.warn('Agency profile sync skipped', e);
    }
  }

  function escapeHtml(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function formatPesoRate(rate) {
    const Flow = flowApi();
    if (Flow?.formatDailyPeso) return Flow.formatDailyPeso(rate);
    const n = Number(rate);
    if (Number.isNaN(n)) return '—';
    return `₱${n.toLocaleString('en-PH')}/day`;
  }

  function clampPesoRate(rate) {
    const Flow = flowApi();
    if (Flow?.clampDailyRate) return Flow.clampDailyRate(rate);
    const n = Number(rate);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n;
  }

  function shortRequestCode(record) {
    const name = String(record?.clientName || '').trim();
    const parts = name.split(/\s+/).filter(Boolean);
    let initials = 'CL';
    if (parts.length === 1) initials = parts[0].replace(/[^a-zA-Z0-9]/g, '').slice(0, 2).toUpperCase() || 'CL';
    else if (parts.length) initials = parts.slice(0, 3).map((part) => part[0]).join('').toUpperCase();
    const seed = String(record?.jobId || record?.id || '');
    let hash = 0;
    for (let i = 0; i < seed.length; i += 1) hash = (hash * 33 + seed.charCodeAt(i)) >>> 0;
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let suffix = '';
    for (let i = 0; i < 3; i += 1) {
      suffix = alphabet[hash % alphabet.length] + suffix;
      hash = Math.floor(hash / alphabet.length);
    }
    return `${initials}-${suffix}`;
  }

  function formatDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function chatStamp(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    if (d.toDateString() === new Date().toDateString()) {
      return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    }
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  function nameInitials(name) {
    const letter = String(name || '').trim().charAt(0);
    return (letter || '?').toUpperCase();
  }

  function previewText(text) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return 'No messages yet';
    return clean.length > 42 ? clean.slice(0, 42) + '…' : clean;
  }

  function formatDateTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    const date = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    return `${date} · ${time}`;
  }

  function formatClock(value) {
    if (!value) return '';
    const match = String(value).match(/^(\d{1,2}):(\d{2})/);
    if (!match) return '';
    const d = new Date();
    d.setHours(Number(match[1]), Number(match[2]), 0, 0);
    return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  }

  function statusClass(status) {
    const s = String(status || '').toLowerCase().replace(/\s+/g, '-').replace(/\//g, '');
    const map = {
      'new-request': 'st-new', 'under-review': 'st-review', accepted: 'st-accepted', declined: 'st-declined', rejected: 'st-declined',
      'approved-/-awaiting-agreement': 'st-accepted', 'approved-awaiting-agreement': 'st-accepted',
      'pending-contract': 'st-contract', 'contract-uploaded': 'st-contract', 'waiting-for-client-confirmation': 'st-sent',
      'revision-requested': 'st-declined', 'agreement-confirmed': 'st-accepted', 'deploy-workers': 'st-contract',
      'workers-deployed': 'st-progress', 'job-in-progress': 'st-progress', 'in-progress': 'st-progress', active: 'st-progress',
      completed: 'st-completed', cancelled: 'st-cancelled',
      available: 'st-available', assigned: 'st-assigned', deployed: 'st-progress', unavailable: 'st-unavail', inactive: 'st-inactive',
      'pending-upload': 'st-pending', 'sent-to-client': 'st-sent', 'pending-client-review': 'st-review',
      archived: 'st-inactive', 'pending-assignment': 'st-pending',
    };
    return map[s] || 'st-default';
  }

  function getAgencyId() {
    try {
      const a = JSON.parse(localStorage.getItem('farmez_agency') || localStorage.getItem('farmez_current_agency') || '{}');
      if (a.id) return String(a.id);
    } catch (e) { /* fall through */ }
    try {
      const user = JSON.parse(localStorage.getItem('farmez_user') || '{}');
      if (user.id && (user.role === 'agency' || user.agency_name || user.agencyName)) return String(user.id);
    } catch (e) { /* ignore */ }
    return null;
  }

  function isAgencyVerified() {
    if (typeof isAgencyApprovedInStorage === 'function') return isAgencyApprovedInStorage();
    try {
      const a = JSON.parse(localStorage.getItem('farmez_agency') || '{}');
      return a.status === 'approved' || Number(a.is_verified) === 1;
    } catch (e) {
      return true;
    }
  }

  function getVerificationLabel() {
    if (typeof parseStoredAgency === 'function') {
      const a = parseStoredAgency();
      if (a) {
        const st = typeof normalizeAccountStatus === 'function'
          ? normalizeAccountStatus(a.status, a.is_verified)
          : String(a.status || '').toLowerCase();
        if (st === 'approved') return 'Verified Agency';
        if (st === 'needs_resubmission') return 'Needs Re-submission';
        if (st === 'application_failed') return 'Application Failed';
        if (st === 'pending') return 'Pending Approval';
      }
    }
    if (isAgencyVerified()) return 'Verified Agency';
    return 'Pending Approval';
  }

  function listField(value) {
    if (Array.isArray(value)) return value.map((item) => String(item || '').trim()).filter(Boolean);
    if (typeof value === 'string' && value.trim()) {
      return value.split(',').map((item) => item.trim()).filter(Boolean);
    }
    return [];
  }

  function fieldBlank(value) {
    return value == null || String(value).trim() === '';
  }

  function registrationSources() {
    const sources = [];
    try {
      const user = JSON.parse(localStorage.getItem('farmez_user') || '{}');
      if (user && (user.role === 'agency' || user.agency_name || user.agencyName)) sources.push(user);
    } catch (e) { /* ignore */ }
    sources.push(getAgencySession());
    return sources;
  }

  function applyRegistrationRecord(record) {
    if (!record || typeof record !== 'object') return false;
    if (!state.profile || typeof state.profile !== 'object') state.profile = {};
    const incoming = {
      agencyName: record.agency_name || record.agencyName || record.name || '',
      repName: record.representative_name || record.repName || record.representative || '',
      phone: record.contact_number || record.contact || record.phone || '',
      email: record.email || '',
      serviceAreas: listField(record.service_areas || record.serviceAreas),
      services: listField(record.job_types || record.jobTypes || record.services),
    };
    let changed = false;
    ['agencyName', 'repName', 'phone', 'email'].forEach((key) => {
      if (fieldBlank(state.profile[key]) && incoming[key]) {
        state.profile[key] = incoming[key];
        changed = true;
      }
    });
    if (!(state.profile.serviceAreas || []).length && incoming.serviceAreas.length) {
      state.profile.serviceAreas = incoming.serviceAreas.slice();
      state.profileServiceAreas = incoming.serviceAreas.slice();
      changed = true;
    }
    if (!(state.profile.services || []).length && incoming.services.length) {
      state.profile.services = incoming.services.slice();
      state.profileServices = incoming.services.slice();
      changed = true;
    }
    if (fieldBlank(state.profile.description) && record.description) {
      state.profile.description = record.description;
      changed = true;
    }
    const years = record.years_in_service ?? record.yearsInService ?? record.yearsInBusiness;
    if (fieldBlank(state.profile.yearsInService) && years != null && years !== '') {
      state.profile.yearsInService = years;
      changed = true;
    }
    if (!state.profile.profileSaved) {
      const rateMin = Number(record.rate_min ?? record.rateMin);
      const rateMax = Number(record.rate_max ?? record.rateMax);
      if (rateMin > 0 && state.profile.rateMin !== rateMin) {
        state.profile.rateMin = rateMin;
        changed = true;
      }
      if (rateMax > 0 && state.profile.rateMax !== rateMax) {
        state.profile.rateMax = rateMax;
        changed = true;
      }
    }
    if (!(state.profile.serviceAreas || []).length && record.serviceArea) {
      const area = String(record.serviceArea).trim();
      if (area) {
        state.profile.serviceAreas = [area];
        state.profileServiceAreas = [area];
        changed = true;
      }
    }
    if (fieldBlank(state.profile.providerTransactions) && record.provider_transactions != null && record.provider_transactions !== '') {
      state.profile.providerTransactions = record.provider_transactions;
      changed = true;
    }
    return changed;
  }

  function profileFieldsMissing() {
    const yearsBlank = fieldBlank(state.profile?.yearsInService);
    const descBlank = fieldBlank(state.profile?.description);
    return { yearsBlank, descBlank, missing: yearsBlank || descBlank };
  }

  function refreshAdminProfileNotice() {
    const { yearsBlank, descBlank, missing } = profileFieldsMissing();
    const banner = document.getElementById('adminProfileNotice');
    if (banner) banner.hidden = !missing;
    if (!missing) return;
    const N = window.FarmEZNotifications;
    const agencyId = getAgencyId();
    if (!N?.push || !N.getNotifications || !agencyId) return;
    const refId = `admin-profile-fields-${agencyId}`;
    if (N.getNotifications().some((note) => note.refId === refId)) return;
    const parts = [];
    if (yearsBlank) parts.push('Years in Service');
    if (descBlank) parts.push('Agency Description');
    N.push({
      recipientType: 'agency',
      recipientId: null,
      category: 'admin',
      title: 'Message from Admin',
      message: `Please fill in ${parts.join(' and ')} on your agency profile. Completing these helps your agency attract potential clients.`,
      refId,
    });
  }

  async function lookupPinnedAddress(record) {
    const lat = Number(record?.latitude);
    const lng = Number(record?.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return '';
    if ((state.profile.serviceAreas || []).length) return '';
    try {
      const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}`);
      if (!res.ok) return '';
      const data = await res.json();
      return data.display_name || '';
    } catch (e) {
      return '';
    }
  }

  async function hydrateProfileFromRegistration() {
    registrationSources().forEach((record) => applyRegistrationRecord(record));
    const id = getAgencyId();
    let remote = null;
    if (id && window.farmezAPI?.getAgency) {
      try {
        remote = await farmezAPI.getAgency(id);
        if (remote) {
          applyRegistrationRecord(remote);
          if (!(state.profile.serviceAreas || []).length) {
            const address = await lookupPinnedAddress(remote);
            if (address) {
              state.profile.serviceAreas = [address];
              state.profileServiceAreas = [address];
            }
          }
        }
      } catch (e) {
        console.warn('Agency profile registration sync skipped:', e);
      }
    }
    state.profileServiceAreas = [...(state.profile.serviceAreas || [])];
    state.profileServices = [...(state.profile.services || [])];
    let remoteWorkers = [];
    let workersReadFailed = false;
    for (let attempt = 0; attempt < 15 && !window.farmezAPI?.getWorkersByAgency; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    if (id && window.farmezAPI?.getWorkersByAgency) {
      try {
        const rows = await window.farmezAPI.getWorkersByAgency(id);
        remoteWorkers = (rows || []).map((row) => {
          const worker = workerFromRemote(row);
          if (!worker) return null;
          worker.firestoreId = String(row.firestoreId || row.id || worker.id || '');
          // Stamp ownership from the query scope so orphans cannot stick to this roster.
          if (!worker.agencyId && !worker.agency_id) {
            worker.agencyId = String(id);
            worker.agency_id = String(id);
          }
          return worker;
        }).filter((worker) => worker && workerBelongsHere(worker));
      } catch (e) {
        workersReadFailed = true;
      }
    } else if (id) {
      workersReadFailed = true;
    }
    // agency.crew is a denormalized publish target — filter hard; never trust raw demo rows.
    if (!remoteWorkers.length && remote && Array.isArray(remote.crew)) {
      remoteWorkers = remote.crew.map((row) => {
        const worker = workerFromRemote(row);
        if (!worker) return null;
        if (!worker.agencyId && !worker.agency_id && id) {
          worker.agencyId = String(id);
          worker.agency_id = String(id);
        }
        return worker;
      }).filter((worker) => worker && workerBelongsHere(worker));
    }
    remoteWorkers = dropSampleWorkers(remoteWorkers);
    if (!isSeedAgencyAccount()) {
      remoteWorkers = remoteWorkers.filter((worker) => !isDemoWorkerRow(worker));
    }
    if (!remoteWorkers.length && workersReadFailed) {
      // Keep whatever local sanitize already produced; do not re-seed.
      if (!isSeedAgencyAccount()) state.workers = dropSampleWorkers(state.workers || []);
      state.rosterReady = false;
      renderAll();
      refreshAdminProfileNotice();
      notifyProfileGaps();
      return;
    }
    if (remoteWorkers.length) {
      const local = dropSampleWorkers(state.workers || []);
      const localById = new Map(local.map((worker) => [String(worker.id), worker]));
      const remoteIds = new Set(remoteWorkers.map((worker) => String(worker.id)));
      const merged = remoteWorkers.map((remoteRow) => {
        const saved = localById.get(String(remoteRow.id));
        if (!saved) return remoteRow;
        const contact = (!saved.contact || neatSeedContact(saved)) ? (remoteRow.contact || saved.contact || '') : (saved.contact || remoteRow.contact || '');
        const skills = Array.isArray(saved.skills) && saved.skills.length ? saved.skills : remoteRow.skills;
        return normalizeWorkerRecord({
          ...remoteRow,
          fullName: saved.fullName || remoteRow.fullName,
          gender: saved.gender || remoteRow.gender || '',
          street: saved.street || remoteRow.street || '',
          city: saved.city || remoteRow.city || '',
          province: saved.province || remoteRow.province || '',
          location: saved.location || remoteRow.location || '',
          skills,
          dailyRate: Number(saved.dailyRate) > 0 ? Number(saved.dailyRate) : remoteRow.dailyRate,
          experience: saved.experience != null && saved.experience !== '' ? saved.experience : remoteRow.experience,
          notes: saved.notes != null ? saved.notes : (remoteRow.notes || ''),
          deployment: saved.deployment || remoteRow.deployment || null,
          status: ['Deployed', 'Unavailable', 'Inactive'].includes(canonicalStatusName(saved.status))
            ? saved.status
            : (['Deployed', 'Unavailable', 'Inactive'].includes(canonicalStatusName(remoteRow.status)) ? remoteRow.status : (saved.status || remoteRow.status)),
          progress: saved.progress,
          unavailableReason: saved.unavailableReason || '',
          firestoreId: saved.firestoreId || remoteRow.firestoreId || '',
          agencyId: saved.agencyId || remoteRow.agencyId || id || '',
          agency_id: saved.agency_id || remoteRow.agency_id || id || '',
          contact,
          phone: contact || remoteRow.phone || '',
        });
      });
      const extras = isSeedAgencyAccount()
        ? local.filter((worker) => worker && !remoteIds.has(String(worker.id)) && !SAMPLE_WORKER_IDS.has(String(worker.id)))
        : []; // Real agencies: never keep local-only demo leftovers when cloud roster is authoritative.
      state.workers = dropSampleWorkers(merged.concat(extras));
    } else if (!isSeedAgencyAccount()) {
      // Cloud has no workers for this agency: keep only real local rows (never DEMO-W).
      state.workers = dropSampleWorkers(state.workers || []).filter((worker) => !isDemoWorkerRow(worker));
      try {
        if (id) localStorage.setItem(`farmez_agency_${id}_workers`, JSON.stringify(state.workers));
      } catch (e) { /* ignore */ }
    }
    state.rosterReady = true;
    // Persist sanitized roster so cleared DEMO-W also overwrite agency.crew in Firestore.
    try { persistAll(); } catch (e) { /* ignore */ }
    renderAll();
    refreshAdminProfileNotice();
    notifyProfileGaps();
  }

  function notifyProfileGaps() {
    const profile = state.profile || {};
    const missing = [];
    if (fieldBlank(profile.yearsInService)) missing.push('years in service');
    if (fieldBlank(profile.description)) missing.push('agency description');
    if (!(profile.services || state.profileServices || []).length) missing.push('services offered');
    if (!(profile.serviceAreas || state.profileServiceAreas || []).length) missing.push('service area');
    if (fieldBlank(profile.rateMin) || fieldBlank(profile.rateMax)) missing.push('daily rate range');
    if (!missing.length) return;
    const N = notifyApi();
    const agencyId = getAgencyId();
    if (!N?.push || !agencyId) return;
    const existing = N.getForRecipient?.('agency', agencyId) || [];
    if (existing.some((note) => note.category === 'profile' && !note.read)) return;
    N.push({
      recipientType: 'agency',
      recipientId: agencyId,
      category: 'profile',
      title: 'Add profile details for a higher match',
      message: `Add ${missing.join(', ')}. These fields can be left blank, and filling them in raises the chance of a higher match with clients.`,
      refId: agencyId,
    });
  }

  function openAgencyNotification(note) {
    const blob = `${note?.category || ''} ${note?.title || ''} ${note?.message || ''}`.toLowerCase();
    if (blob.includes('profile') || blob.includes('blank') || blob.includes('years') || blob.includes('description')) {
      window.agencyPortalShowView?.('profile');
      return;
    }
    if (blob.includes('contract') || blob.includes('agreement')) {
      window.agencyPortalShowView?.('contracts');
      return;
    }
    if (blob.includes('message') || blob.includes('chat')) {
      window.agencyPortalShowView?.('messages');
      return;
    }
    if (blob.includes('worker')) {
      window.agencyPortalShowView?.('workerPool');
      return;
    }
    window.agencyPortalShowView?.('clientRequests');
    const ref = note?.refId;
    if (ref && typeof openRequestDetailModal === 'function') {
      const known = (state.requests || []).some((row) => row.id === ref || row.flowId === ref || row.jobId === ref);
      if (known) openRequestDetailModal(ref);
    }
  }

  function buildDefaultProfile() {
    const agency = getAgencySession();
    const profile = {
      agencyName: '',
      repName: '',
      phone: '',
      email: '',
      serviceAreas: [],
      services: [],
      yearsInService: '',
      providerTransactions: '',
      rateMin: 450,
      rateMax: 500,
      description: '',
      specializations: '',
    };
    state.profile = profile;
    registrationSources().forEach((record) => applyRegistrationRecord(record));
    if (!profile.agencyName) profile.agencyName = agency.agencyName || agency.name || '';
    if (!profile.email) profile.email = agency.email || '';
    return profile;
  }

  function readWorkerList(key) {
    const list = load(key, []);
    return dropSampleWorkers(Array.isArray(list) ? list : []);
  }

  function recoverWorkers(storage) {
    // Only the per-agency key — never inherit global/session/other-agency rosters.
    return readWorkerList(storage.workers);
  }

  function initStorage() {
    const STORAGE = getStorageKeys();
    if (!localStorage.getItem(STORAGE.initFlag)) {
      LEGACY_STORAGE_KEYS.forEach((key) => {
        localStorage.removeItem(key);
      });
      [
        STORAGE.requests,
        STORAGE.assignments,
        STORAGE.contracts,
        STORAGE.messages,
        STORAGE.profile,
        STORAGE.activeMatchRequest,
      ].forEach((key) => localStorage.removeItem(key));
      localStorage.setItem(STORAGE.initFlag, '1');
    }

    state.requests = load(STORAGE.requests, []);
    state.workers = recoverWorkers(STORAGE);
    try {
      const seedResult = window.FarmEZWorkforceSeed?.ensureAgencyWorkforceSeed?.({
        agencyId: getAgencyId(),
        account: getAgencySession(),
      });
      if (!isSeedAgencyAccount()) {
        // Real agencies: force empty local roster — never keep DEMO-W / foreign rows.
        enforceEmptyNonSeedRoster();
      } else if (seedResult?.seeded || seedResult?.cleared) {
        state.workers = recoverWorkers(STORAGE);
      } else {
        state.workers = dropSampleWorkers(state.workers);
      }
    } catch (e) {
      if (!isSeedAgencyAccount()) enforceEmptyNonSeedRoster();
      else state.workers = dropSampleWorkers(state.workers);
    }
    state.assignments = load(STORAGE.assignments, []);
    if (!Array.isArray(state.assignments)) state.assignments = [];
    state.contracts = load(STORAGE.contracts, []);
    state.messages = load(STORAGE.messages, {});
    state.profile = load(STORAGE.profile, null);
    state.activeMatchRequestId = load(STORAGE.activeMatchRequest, null);

    if (!state.profile || typeof state.profile !== 'object') {
      state.profile = buildDefaultProfile();
    } else {
      registrationSources().forEach((record) => applyRegistrationRecord(record));
      if (fieldBlank(state.profile.agencyName)) state.profile.agencyName = getAgencySession().agencyName || getAgencySession().name || '';
      if (fieldBlank(state.profile.email)) state.profile.email = getAgencySession().email || '';
    }

    state.profileServiceAreas = [...(state.profile.serviceAreas || [])];
    state.profileServices = [...(state.profile.services || [])];
    migrateLegacyRequestsToFlow();
    syncRequestsFromFlow();
    pruneOrphanPortalData();
    state.workers = dropSampleWorkers((state.workers || []).map(normalizeWorkerRecord).filter(Boolean));
    if (!isSeedAgencyAccount()) state.workers = dropSampleWorkers(state.workers);
    clearSavedHarvestOnce();
    releaseWorkersNotYetDeployed();
    syncRosterFromFlows();
    publishDeployedCrew();
    persistAll();
  }

  function clearSavedHarvestOnce() {
    const flag = 'farmez_harvest_cleared_20261028b';
    if (localStorage.getItem(flag)) return;
    const zeroLog = (log) => (Array.isArray(log) ? log.map((item) => (item ? { ...item, progress: 0 } : item)) : log);
    (state.workers || []).forEach((worker) => {
      if (!worker?.deployment) return;
      worker.deployment.progress = 0;
      worker.deployment.dailyLog = zeroLog(worker.deployment.dailyLog);
    });
    const Flow = flowApi();
    if (Flow?.getFlowsForAgency && Flow.upsertFlow) {
      Flow.getFlowsForAgency(getAgencyDisplayName(), getAgencyId()).forEach((flow) => {
        const tracks = flow?.deployment?.workerTracks;
        if (!Array.isArray(tracks) || !tracks.length) return;
        let changed = false;
        flow.deployment.workerTracks = tracks.map((row) => {
          const progress = clampProgress(row?.progress);
          const dailyLog = zeroLog(row?.dailyLog);
          if (progress || (Array.isArray(row?.dailyLog) && row.dailyLog.some((item) => clampProgress(item?.progress)))) changed = true;
          return { ...row, progress: 0, dailyLog };
        });
        if (changed) Flow.upsertFlow(flow);
      });
    }
    localStorage.setItem(flag, '1');
  }

  function workerNameKey(value) {
    return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
  }

  function findRosterWorker(workerId, name) {
    const wanted = workerNameKey(name);
    const list = state.workers || [];
    const byId = findWorkerById(workerId);
    if (byId) return byId;
    if (!wanted) return null;
    const byName = list.find((worker) => workerNameKey(worker.fullName) === wanted);
    if (byName) return byName;
    const first = wanted.split(' ')[0];
    if (!first || first.length < 3) return null;
    const byFirst = list.filter((worker) => workerNameKey(worker.fullName).split(' ')[0] === first);
    return byFirst.length === 1 ? byFirst[0] : null;
  }

  function syncRosterFromFlows() {
    const Flow = flowApi();
    if (!Flow?.getFlowsForAgency) return;
    const closed = new Set(['rated_archived', 'rejected', 'terminated_by_parties']);
    const agencyFlows = Flow.getFlowsForAgency(getAgencyDisplayName(), getAgencyId());
    agencyFlows.forEach((flow) => {
      if (!flow || closed.has(String(flow.flowStatus || ''))) return;
      const dep = flow.deployment || {};
      const tracks = Array.isArray(dep.workerTracks) ? dep.workerTracks : [];
      const ids = Array.isArray(dep.workerIds) ? dep.workerIds : [];
      if (!tracks.length && !ids.length) return;
      if (!flowCrewIsActive(flow)) return;
      const people = new Map();
      ids.forEach((id) => {
        if (id == null || id === '') return;
        people.set(`id:${id}`, { workerId: id, name: '' });
      });
      tracks.forEach((row) => {
        if (!row) return;
        const key = `row:${row.workerId || row.name || ''}`;
        if (key === 'row:') return;
        people.set(key, row);
      });
      people.forEach((row) => {
        const worker = findRosterWorker(row.workerId, row.name);
        if (!worker || worker.status === 'Inactive') return;
        if (worker.deployment?.flowId && String(worker.deployment.flowId) !== String(flow.id) && (worker.status === 'Deployed' || worker.status === 'Unavailable')) return;
        const previous = worker.deployment || {};
        worker.deployment = {
          ...previous,
          clientName: flow.clientName || previous.clientName || '',
          jobTitle: flow.jobTitle || previous.jobTitle || '',
          startDate: dep.startDate || flow.startDate || previous.startDate || '',
          endDate: dep.endDate || flow.endDate || previous.endDate || '',
          flowId: flow.id,
          progress: flowIsCompleted(flow) ? 100 : (previous.progress != null && previous.progress !== '' ? previous.progress : clampProgress(row.progress)),
          fieldStatus: previous.fieldStatus || row.status || '',
          fieldNote: previous.fieldNote || row.note || '',
          place: previous.place || row.place || '',
          scheduleMark: previous.scheduleMark || row.scheduleMark || '',
          dailyLog: Array.isArray(previous.dailyLog) && previous.dailyLog.length ? previous.dailyLog : (Array.isArray(row.dailyLog) ? row.dailyLog : []),
          attendance: (row.attendance && row.attendanceDate)
            ? { date: row.attendanceDate, mark: normalizeAttendance(row.attendance) }
            : (previous.attendance || null),
          agencyContact: previous.agencyContact || dep.agencyContactPerson || '',
        };
        if (row.attendance && row.attendanceDate) {
          const current = worker.workAttendance;
          if (!current?.date || String(row.attendanceDate) >= String(current.date)) {
            worker.workAttendance = { date: row.attendanceDate, mark: normalizeAttendance(row.attendance) };
          }
        }
        if (worker.status !== 'Unavailable') worker.status = 'Deployed';
        else worker.statusBeforeLeave = 'Deployed';
        if (row.workerId && String(row.workerId) !== String(worker.id)) {
          const sameTrack = tracks.find((item) => String(item?.workerId) === String(worker.id));
          if (!sameTrack) row.workerId = worker.id;
        }
        if (!flow.deployment) flow.deployment = dep;
        if (!Array.isArray(flow.deployment.workerIds)) flow.deployment.workerIds = [];
        if (!flow.deployment.workerIds.some((id) => String(id) === String(worker.id))) {
          flow.deployment.workerIds.push(worker.id);
        }
      });
    });
  }

  function publishDeployedCrew() {
    const Flow = flowApi();
    if (!Flow?.getFlowById || !Flow.upsertFlow) return;
    (state.workers || []).forEach((worker) => {
      const dep = worker?.deployment;
      if (!dep?.flowId) return;
      const flow = Flow.getFlowById(dep.flowId);
      if (!flow) return;
      flow.deployment = flow.deployment || {
        workersAssigned: 0,
        workerIds: [],
        startDate: dep.startDate || flow.startDate || '',
        endDate: dep.endDate || flow.endDate || '',
        status: 'deployed',
      };
      if (!Array.isArray(flow.deployment.workerIds)) flow.deployment.workerIds = [];
      if (!Array.isArray(flow.deployment.workerTracks)) flow.deployment.workerTracks = [];
      let changed = false;
      if (!flow.deployment.workerIds.some((id) => String(id) === String(worker.id))) {
        flow.deployment.workerIds.push(worker.id);
        changed = true;
      }
      let row = flow.deployment.workerTracks.find((item) => String(item.workerId) === String(worker.id));
      if (!row) {
        row = {
          workerId: worker.id,
          name: worker.fullName || worker.id,
          status: dep.fieldStatus || 'Scheduled',
          note: dep.fieldNote || '',
          place: dep.place || '',
          progress: clampProgress(dep.progress),
          scheduleMark: dep.scheduleMark || '',
          dailyLog: Array.isArray(dep.dailyLog) ? dep.dailyLog : [],
          attendance: worker.workAttendance?.mark || dep.attendance?.mark || '',
          attendanceDate: worker.workAttendance?.date || dep.attendance?.date || '',
          updatedAt: dep.fieldUpdatedAt || '',
        };
        flow.deployment.workerTracks.push(row);
        changed = true;
      } else {
        if ((row.progress == null || row.progress === '') && dep.progress != null) {
          row.progress = clampProgress(dep.progress);
          changed = true;
        }
        if (!row.note && dep.fieldNote) { row.note = dep.fieldNote; changed = true; }
        if (!row.place && dep.place) { row.place = dep.place; changed = true; }
        if ((!row.status || row.status === 'Scheduled') && dep.fieldStatus && dep.fieldStatus !== 'Scheduled') {
          row.status = dep.fieldStatus;
          changed = true;
        }
        if (!row.scheduleMark && dep.scheduleMark) { row.scheduleMark = dep.scheduleMark; changed = true; }
        if ((!Array.isArray(row.dailyLog) || !row.dailyLog.length) && Array.isArray(dep.dailyLog) && dep.dailyLog.length) {
          row.dailyLog = dep.dailyLog;
          changed = true;
        }
        const attendanceMark = worker.workAttendance?.mark || dep.attendance?.mark || '';
        const attendanceDate = worker.workAttendance?.date || dep.attendance?.date || '';
        if (attendanceMark && attendanceDate && (row.attendance !== attendanceMark || row.attendanceDate !== attendanceDate)) {
          row.attendance = attendanceMark;
          row.attendanceDate = attendanceDate;
          changed = true;
        }
        if (row.name !== (worker.fullName || row.name)) { row.name = worker.fullName || row.name; changed = true; }
      }
      if (row.progress != null && row.progress !== '' && dep.progress == null) dep.progress = clampProgress(row.progress);
      if (row.note && !dep.fieldNote) dep.fieldNote = row.note;
      if (row.place && !dep.place) dep.place = row.place;
      if (row.status && !dep.fieldStatus) dep.fieldStatus = row.status;
      if (changed) {
        flow.deployment.workersAssigned = flow.deployment.workerIds.length;
        Flow.upsertFlow(flow);
      }
    });
  }

  function flowIsCompleted(flow) {
    const status = String(flow?.flowStatus || '');
    const dep = String(flow?.deployment?.status || '');
    return status === 'job_completed' || status === 'rated_archived' || dep === 'completed';
  }

  function flowHasCrew(flow) {
    const ids = flow?.deployment?.workerIds || [];
    const tracks = flow?.deployment?.workerTracks || [];
    return ids.length > 0 || tracks.length > 0;
  }

  function flowCrewIsActive(flow) {
    if (!flow) return false;
    const status = String(flow.flowStatus || '');
    if (['job_completed', 'rated_archived', 'terminated_by_parties', 'rejected'].includes(status)) return false;
    if (['workers_deployed', 'job_in_progress', 'extension_pending'].includes(status)) return true;
    const dep = String(flow.deployment?.status || '');
    return dep === 'deployed' || dep === 'in_progress';
  }

  function flowIsDeployed(flow) {
    if (!flow) return false;
    if (flowCrewIsActive(flow)) return true;
    return String(flow.flowStatus || '') === 'job_completed';
  }

  function workerIsOnDeployedJob(worker) {
    const dep = worker?.deployment;
    if (!dep?.flowId) return false;
    const flow = resolveRequestFlow(dep.flowId, false);
    if (!flow) return String(worker.status || '') === 'Deployed' && !!(dep.startDate && dep.endDate);
    return flowIsDeployed(flow);
  }

  function releaseWorkersNotYetDeployed() {
    const Flow = flowApi();
    if (!Flow?.getFlowById) return;
    (state.workers || []).forEach((worker) => {
      const flowId = worker?.deployment?.flowId;
      if (!flowId) {
        if ((worker.status === 'Deployed' || worker.status === 'Assigned') && !worker.deployment) worker.status = 'Available';
        return;
      }
      const flow = Flow.getFlowById(flowId);
      const flowStatus = String(flow?.flowStatus || '');
      const ended = !flow || ['job_completed', 'rated_archived', 'terminated_by_parties', 'rejected'].includes(flowStatus)
        || ['completed', 'released'].includes(String(flow?.deployment?.status || ''));
      if (ended) {
        if (worker.status !== 'Inactive') worker.status = worker.status === 'Unavailable' ? 'Unavailable' : 'Available';
        if (worker.status === 'Unavailable') worker.statusBeforeLeave = 'Available';
        worker.deployment = null;
        worker.progress = 0;
        return;
      }
      if (flowIsDeployed(flow)) return;
      if (worker.status === 'Deployed' || worker.status === 'Assigned') worker.status = 'Available';
      else if (worker.statusBeforeLeave === 'Deployed' || worker.statusBeforeLeave === 'Assigned') worker.statusBeforeLeave = 'Available';
      worker.deployment = null;
      worker.progress = 0;
    });
  }

  function composeWorkerLocation(w) {
    return [w.street, w.city, w.province].filter(Boolean).join(', ');
  }

  function neatSeedContact(worker) {
    const match = String(worker?.id || '').match(/^a(\d{2})w(\d{2})$/i);
    if (!match) return false;
    const serial = (Number(match[1]) - 1) * 50 + (Number(match[2]) - 1);
    if (serial < 0) return false;
    const digits = String(worker.contact || worker.phone || '').replace(/\D/g, '');
    const shortSeed = `0918${match[1]}${match[2]}00`;
    return digits.endsWith(String(1000000 + serial)) || digits === shortSeed || digits === `63${shortSeed.slice(1)}`;
  }

  function normalizeGender(value) {
    const raw = String(value || '').trim().toLowerCase();
    if (!raw) return '';
    if (raw === 'female' || raw === 'f') return 'Female';
    if (raw === 'male' || raw === 'm') return 'Male';
    if (raw === 'prefer not to say' || raw === 'other' || raw === 'unspecified') return 'Prefer not to say';
    if (value === 'Female' || value === 'Male' || value === 'Prefer not to say') return value;
    return String(value).trim();
  }

  function workerFromRemote(row) {
    if (!row || typeof row !== 'object') return null;
    const fullName = row.fullName || row.name || [row.first_name, row.last_name].filter(Boolean).join(' ');
    const agencyOwner = String(row.agencyId || row.agency_id || row.agencyUid || '').trim();
    return normalizeWorkerRecord({
      id: String(row.id || ''),
      fullName,
      gender: normalizeGender(row.gender),
      skills: Array.isArray(row.skills) ? row.skills : [],
      experience: Number(row.experience ?? row.years_experience) || 0,
      status: row.status || (row.is_available === false ? 'Unavailable' : 'Available'),
      deployment: row.deployment || null,
      unavailableReason: row.unavailableReason || '',
      location: row.location || '',
      city: row.city || '',
      province: row.province || '',
      street: row.street || '',
      dailyRate: Number(row.dailyRate || row.daily_rate) || 0,
      contact: row.contact || row.phone || '',
      phone: row.phone || row.contact || '',
      notes: row.notes || '',
      email: row.email || '',
      firestoreId: row.firestoreId || '',
      agencyId: agencyOwner,
      agency_id: agencyOwner,
      _seed: row._seed === true || row.seed === true || row.seeded === true,
      seed: row.seed === true || row.seeded === true || row._seed === true,
    });
  }

  function canonicalStatusName(status) {
    const raw = String(status || '').trim().toLowerCase();
    if (raw === 'deployed' || raw === 'assigned') return 'Deployed';
    if (raw === 'unavailable') return 'Unavailable';
    if (raw === 'inactive' || raw === 'rejected') return 'Inactive';
    return 'Available';
  }

  function workerStatusBucket(worker) {
    const named = canonicalStatusName(worker?.status);
    if (named === 'Inactive' || named === 'Unavailable') return named;
    if (named === 'Deployed' || workerIsOnDeployedJob(worker)) return 'Deployed';
    return 'Available';
  }

  function findWorkerById(id) {
    const key = String(id || '');
    if (!key) return null;
    return (state.workers || []).find((worker) => String(worker.id) === key || String(worker.firestoreId || '') === key) || null;
  }

  function normalizeWorkerRecord(w) {
    if (!w || typeof w !== 'object') return null;
    w.status = canonicalStatusName(w.status);
    if (!w.street && w.location) {
      const parts = String(w.location).split(',').map((s) => s.trim()).filter(Boolean);
      w.street = w.street || parts[0] || '';
      w.city = w.city || parts[1] || '';
      w.province = w.province || parts[2] || parts[1] || '';
    }
    w.location = composeWorkerLocation(w) || w.location || '';
    if (!Array.isArray(w.skills)) {
      w.skills = String(w.skills || '').split(/[;,]/).map((skill) => skill.trim()).filter(Boolean);
    }
    if (!w.fullName) w.fullName = '';
    w.gender = normalizeGender(w.gender);
    return w;
  }

  function contractUploadPartyLabel(contract) {
    const by = contract?.uploadedBy || contract?.eSign?.agency?.name || contract?.eSign?.client?.name;
    if (by === 'client') return 'Client scan';
    if (by === 'agency') return 'Agency scan';
    if (contract?.fileName) return 'Signed scan on file';
    return 'No file yet';
  }

  function agencyCanDeployFlow(flow) {
    const Flow = flowApi();
    if (!flow || !Flow) return false;
    if (flowHasCrew(flow)) return false;
    if (typeof Flow.canDeployWorkers === 'function') return Flow.canDeployWorkers(flow);
    const F = Flow.FLOW;
    return [
      F.AGENCY_APPROVED,
      F.OFFER_CONFIRMED,
      F.WORKERS_CONFIRMED,
      F.CONTRACT_PENDING,
      F.REVISION_REQUESTED,
      F.AGREEMENT_CONFIRMED,
    ].includes(flow.flowStatus);
  }

  function isInactiveContract(c) {
    return /ended|completed|archived|terminated|inactive/i.test(String(c.status || ''));
  }

  function buildAgencyLaborProfile() {
    const serviceSkills = state.profileServices.length
      ? state.profileServices
      : (state.profile.services || []);
    const workerSkills = state.workers.flatMap((w) => w.skills || []);
    const allSkills = [...new Set([...serviceSkills, ...workerSkills])];
    const LT = window.FarmEZLaborTypes;
    const profile = LT?.profileLaborSkills
      ? LT.profileLaborSkills(allSkills)
      : { crop: [], livestock: [], focus: 'General', total: allSkills.length };
    return { ...profile, allSkills, availableWorkers: state.workers.filter((w) => w.status === 'Available').length };
  }

  function renderProfileFocusUI(badgeId, coverageId, summaryId) {
    const profile = buildAgencyLaborProfile();
    const badge = document.getElementById(badgeId);
    const coverage = document.getElementById(coverageId);
    const summary = document.getElementById(summaryId);

    if (badge) {
      badge.className = 'profile-focus-badge';
      let icon = 'fa-seedling';
      if (profile.focus.startsWith('Livestock')) {
        badge.classList.add('livestock');
        icon = 'fa-paw';
      } else if (profile.focus.startsWith('Mixed')) {
        badge.classList.add('mixed');
        icon = 'fa-layer-group';
      }
      badge.innerHTML = `<i class="fas ${icon}"></i> ${escapeHtml(profile.focus)}`;
    }

    if (coverage) {
      const cropTags = profile.crop.slice(0, 8).map((s) => `<span>${escapeHtml(s)}</span>`).join('');
      const liveTags = profile.livestock.slice(0, 8).map((s) => `<span class="livestock-tag">${escapeHtml(s)}</span>`).join('');
      coverage.innerHTML = (cropTags + liveTags) || '<span>No skills tagged yet</span>';
    }

    if (summary) {
      summary.textContent = `${profile.availableWorkers} available worker(s) · ${profile.crop.length} crop skill(s) · ${profile.livestock.length} livestock skill(s)`;
    }
  }

  function renderAgencyProfilingPanels() {
    renderProfileFocusUI('agencyProfileFocusBadge', 'agencySkillCoverage', 'agencyProfileSummary');
  }

  async function loadFirebaseAgencyMatches() {
    const list = document.getElementById('agencyFirebaseMatches');
    if (!list) return;

    const agencyId = getAgencyId();
    if (!agencyId || typeof farmezAPI === 'undefined' || typeof farmezAPI.getMatchesForAgency !== 'function') {
      list.innerHTML = '<li><span>Connect Firebase to load ranked client job matches.</span></li>';
      return;
    }

    try {
      const matches = await farmezAPI.getMatchesForAgency(agencyId);
      if (!matches.length) {
        list.innerHTML = '<li><span>No ranked client jobs yet. Matches appear after clients post requests.</span></li>';
        return;
      }
      const top = matches
        .slice()
        .sort((a, b) => (b.compatibility_score || b.score || 0) - (a.compatibility_score || a.score || 0))
        .slice(0, 5);

      const enriched = await Promise.all(top.map(async (m) => {
        let req = null;
        try {
          if (farmezAPI.getLaborRequest) req = await farmezAPI.getLaborRequest(m.labor_request_id);
        } catch (e) { /* ignore */ }
        const score = Math.round(((m.compatibility_score ?? m.score) || 0) * ((m.compatibility_score ?? m.score) <= 1 ? 100 : 1));
        return { match: m, req, score, title: req?.title || m.labor_request_id };
      }));

      list.innerHTML = enriched.map((row) =>
        `<li style="cursor:pointer;" data-action="open-agency-match" data-request-id="${escapeHtml(row.match.labor_request_id)}">
          <span>${escapeHtml(row.title)}</span><span class="score">${row.score}% match</span>
        </li>`
      ).join('');

      state._lastAgencyFirebaseMatches = enriched;
    } catch (e) {
      list.innerHTML = `<li><span>Could not load matches: ${escapeHtml(e.message || 'error')}</span></li>`;
    }
  }

  function closeAgencyMatchResultsModal() {
    const modal = document.getElementById('agencyMatchResultsModal');
    if (modal) modal.style.display = 'none';
  }

  async function openAgencyMatchResultsModal(focusRequestId) {
    const modal = document.getElementById('agencyMatchResultsModal');
    const listEl = document.getElementById('agencyMatchResultsList');
    if (!modal || !listEl) return;

    listEl.innerHTML = '<p class="empty-note">Loading ranked client jobs…</p>';
    modal.style.display = 'flex';

    let enriched = state._lastAgencyFirebaseMatches;
    if (!enriched || !enriched.length) {
      await loadFirebaseAgencyMatches();
      enriched = state._lastAgencyFirebaseMatches || [];
    }

    if (focusRequestId) {
      enriched = enriched.slice().sort((a, b) =>
        (a.match.labor_request_id === focusRequestId ? -1 : 0) - (b.match.labor_request_id === focusRequestId ? -1 : 0)
      );
    }

    if (!enriched.length) {
      listEl.innerHTML = '<p class="empty-note">No client job matches yet. When farm owners post labor requests, ranked matches appear here.</p>';
      return;
    }

    listEl.innerHTML = enriched.map((row, idx) => {
      const req = row.req || {};
      const skills = [].concat(req.skills || req.job_types || req.workType || []).filter(Boolean).slice(0, 6).join(', ') || 'Farm labor';
      const workers = req.workers_needed || req.workersNeeded || '—';
      const location = req.location || req.farm_location || '—';
      const highlight = focusRequestId && row.match.labor_request_id === focusRequestId ? 'border:2px solid #1f7b3e;' : '';
      return `<div class="agency-card" style="margin:0;${highlight}">
        <div class="agency-card-header">
          <h4>#${idx + 1} ${escapeHtml(row.title)}</h4>
          <span class="compat-badge">${row.score}% Match</span>
        </div>
        <p class="agency-desc" style="margin:0 0 8px;">Client is looking for: <strong>${escapeHtml(skills)}</strong></p>
        <div class="agency-meta-grid">
          <span><i class="fas fa-users"></i> Workers needed: ${escapeHtml(String(workers))}</span>
          <span><i class="fas fa-map-marker-alt"></i> ${escapeHtml(String(location))}</span>
        </div>
      </div>`;
    }).join('');
  }

  function updateKpis() {
    syncRequestsFromFlow();
    const pending = state.requests.filter((r) => ['New Request', 'Under Review'].includes(r.status)).length;
    const available = state.workers.filter((w) => w.status === 'Available').length;
    const activeAsg = state.assignments.filter((a) => ['Assigned', 'In Progress', 'Pending Assignment', 'Deployed'].includes(a.status)).length;
    const contractsAction = state.contracts.filter((c) => ['Pending Upload', 'Revision Requested', 'Pending Client Review'].includes(c.status) || !c.fileName).length;
    const completed = state.requests.filter((r) => r.status === 'Completed' || r.flowStatus === flowApi()?.FLOW.JOB_COMPLETED).length;
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('kpiPendingRequests', pending);
    set('kpiAvailableWorkers', available);
    set('kpiActiveAssignments', activeAsg);
    set('kpiContractsAction', contractsAction);
    paintDeploymentSummary();
    const extraCompleted = document.getElementById('kpiCompletedJobs');
    const extraWorkers = document.getElementById('kpiWorkerProfiles');
    if (extraCompleted) extraCompleted.textContent = completed;
    if (extraWorkers) extraWorkers.textContent = state.workers.length;
  }

  function renderVerificationBanner() {
    const el = document.getElementById('verificationBanner');
    if (!el) return;
    if (document.body.classList.contains('portal-features-locked')) {
      el.style.display = 'none';
      return;
    }
    const label = getVerificationLabel();
    const verified = isAgencyVerified();
    el.className = 'verification-banner ' + (verified ? 'banner-verified' : 'banner-pending');
    el.innerHTML = verified
      ? `<i class="fas fa-shield-alt"></i> <span><strong>${escapeHtml(label)}</strong> — your agency can receive client requests, match workers, and manage assignments.</span>`
      : `<i class="fas fa-clock"></i> <span><strong>${escapeHtml(label)}</strong> — your agency application is pending approval. Some features are limited until your documents are reviewed.</span>`;
    el.style.display = 'flex';
    document.body.classList.toggle('agency-pending', !verified);
  }

  function renderRecentActivity() {
    const el = document.getElementById('recentActivityList');
    if (!el) return;
    const items = [];
    state.requests.slice(0, 4).forEach((r) => {
      items.push({ text: `${r.clientName} — ${r.jobTitle} (${r.status})`, icon: 'fa-inbox', time: r.dateNeeded });
    });
    state.assignments.slice(0, 2).forEach((a) => {
      items.push({ text: `Assignment updated: ${a.jobTitle}`, icon: 'fa-clipboard-check', time: a.startDate });
    });
    el.innerHTML = items.length
      ? items.slice(0, 6).map((a) => `<li><i class="fas ${a.icon}"></i><span>${escapeHtml(a.text)}</span><time>${formatDate(a.time)}</time></li>`).join('')
      : '<li class="empty-note">No recent activity yet.</li>';
  }

  function renderDashboardContractsPreview() {
    const tbody = document.getElementById('dashboardContractsPreview');
    if (!tbody) return;
    const pending = state.contracts.filter((c) => !c.fileName || ['Pending Upload', 'Pending Client Review', 'Revision Requested'].includes(c.status)).slice(0, 4);
    tbody.innerHTML = pending.length
      ? pending.map((c) => `
        <tr>
          <td>${escapeHtml(c.jobTitle)}</td>
          <td>${escapeHtml(c.clientName)}</td>
          <td><span class="status-badge ${statusClass(c.status)}">${escapeHtml(c.status)}</span></td>
          <td>${formatDate(c.uploadedDate)}</td>
          <td>${contractIcon('view-contract', 'fa-eye', 'View', `data-id="${c.id}"`)}</td>
        </tr>`).join('')
      : '<tr><td colspan="5" class="empty-cell">No contracts needing action.</td></tr>';
  }

  function renderDashboardPreview() {
    const tbody = document.getElementById('dashboardRequestsPreview');
    if (!tbody) return;
    const rows = sortRequestsNewestFirst(state.requests).slice(0, 4);
    tbody.innerHTML = rows.length ? rows.map((r) => {
      const statusText = agencyRequestStatusLabel(r);
      return `
      <tr class="confirm-row" role="button" tabindex="0" data-action="view-request" data-id="${escapeHtml(r.flowId || r.id)}">
      <td>${escapeHtml(r.clientName)}</td><td>${escapeHtml(r.jobTitle)}</td><td>${r.workersNeeded}</td>
      <td><span class="status-badge ${statusClass(statusText)}">${escapeHtml(statusText)}</span></td></tr>`;
    }).join('')
      : '<tr><td colspan="4" class="empty-note">No client requests yet.</td></tr>';
  }

  function requestFlowStatus(record) {
    const Flow = flowApi();
    const flow = Flow?.getFlowById(record?.flowId || record?.id);
    return flow?.flowStatus || record?.flowStatus || (Flow ? Flow.legacyAgencyStatusToFlow(record?.status) : '');
  }

  function jobPostingActions(record) {
    const Flow = flowApi();
    const F = Flow?.FLOW;
    const status = requestFlowStatus(record);
    const id = escapeHtml(record.flowId || record.id);
    const flow = Flow?.getFlowById(record.flowId || record.id) || resolveRequestFlow(record.flowId || record.id, false);
    const icon = (action, glyph, label, extra) => contractIcon(action, glyph, label, `data-id="${id}"`, extra);
    if (status === F?.MATCHED || status === F?.REQUEST_POSTED || record.status === 'Matched Job') {
      return '<span class="row-icons" title="Waiting for the client to send this job">—</span>';
    }
    if (status === F?.REQUEST_SENT || status === F?.WAITING || ['New Request', 'Under Review', 'Waiting'].includes(record.status)) {
      return `<span class="row-icons">${icon('approve-request', 'fa-check', 'Approve', 'btn-accept')}</span>`;
    }
    const icons = [];
    if (Flow?.contractUploadAllowed?.(flow) && !flow?.contract?.fileName) {
      icons.push(icon('upload-contract-request', 'fa-file-upload', 'Upload contract', 'btn-accept'));
    }
    if (agencyCanDeployFlow(flow)) {
      icons.push(icon('confirm-deploy', 'fa-user-check', 'Deploy workers', 'btn-accept'));
    }
    if (icons.length) return `<span class="row-icons">${icons.join('')}</span>`;
    if (status === F?.WORKERS_DEPLOYED || record.status === 'Workers Deployed') {
      return `<span class="row-icons">${icon('mark-in-progress', 'fa-play', 'Active', 'btn-accept')}${icon('open-progress', 'fa-eye', 'Open progress')}${icon('add-worker', 'fa-user-plus', 'Add worker', 'btn-accept')}</span>`;
    }
    if (status === F?.JOB_IN_PROGRESS || status === F?.EXTENSION_PENDING || record.status === 'Job In Progress' || record.status === 'Active') {
      return `<span class="row-icons">${icon('mark-completed', 'fa-check-circle', 'Completed', 'btn-accept')}${icon('open-progress', 'fa-eye', 'Open progress')}${icon('add-worker', 'fa-user-plus', 'Add worker', 'btn-accept')}</span>`;
    }
    return '';
  }

  function confirmOfferWithClient(flowId) {
    const Flow = flowApi();
    const flow = resolveRequestFlow(flowId, true);
    if (!flow || !Flow) return;
    if (flow.flowStatus === Flow.FLOW.OFFER_CONFIRMED) {
      state.reviewFlowId = flow.id;
      confirmWorkersFromReview();
      return;
    }
    if (flow.flowStatus !== Flow.FLOW.OFFER_PENDING || !flow.offer) {
      closeRequestDetailModal();
      openSubmitOffer(flow.id);
      return;
    }
    const salary = formatPesoRate(flow.offer.workerDailySalary || flow.hourlyRate);
    Swal.fire({
      title: 'Confirm this offer?',
      html: `<p style="text-align:left;">Confirm the offer with ${escapeHtml(flow.clientName || 'the client')} for "${escapeHtml(flow.jobTitle || 'this job')}" at ${salary} per worker.</p>`,
      showCancelButton: true,
      confirmButtonText: 'Confirm offer',
      confirmButtonColor: '#1f7b3e',
    }).then((res) => {
      if (!res.isConfirmed) return;
      try {
        Flow.confirmClientOffer(flow);
        syncRequestsFromFlow();
        persistAll();
        renderAll();
        closeRequestDetailModal();
        state.reviewFlowId = flow.id;
        openDeployModal(flow.id);
      } catch (err) {
        Swal.fire('Could not confirm', err.message || 'Try again.', 'warning');
      }
    });
  }

  function alsoAssignedNote(record) {
    const list = Array.isArray(record?.alsoAssigned) ? record.alsoAssigned : [];
    const labels = list.map((item) => item.label || item.jobId).filter(Boolean);
    if (!labels.length) return '';
    return `<div style="font-size:12px;color:#1f7b3e;margin-top:4px;">Also assigned: ${escapeHtml(labels.join(', '))}</div>`;
  }

  function renderClientRequests() {
    syncRequestsFromFlow();
    mountTabFilters();
    const Flow = flowApi();
    const tbody = document.querySelector('#clientRequestsTable tbody');
    if (!tbody) return;
    let rows = state.requests;
    if (Flow && state.activeRequestFilter !== 'all') {
      rows = rows.filter((r) => {
        const flow = Flow.getFlowById(r.flowId || r.id);
        if (flow) return Flow.matchesAgencyFilter(flow, state.activeRequestFilter);
        const fs = Flow.legacyAgencyStatusToFlow(r.status);
        return Flow.matchesAgencyFilter({ flowStatus: fs, underReview: r.status === 'Under Review' }, state.activeRequestFilter);
      });
    }
    rows = applyTabFilters(
      rows,
      'clientRequests',
      (r) => r.receivedAt || r.createdAt || r.updatedAt || r.dateNeeded,
      (r) => r.clientName || r.jobTitle
    );
    // Always pin newest / new requests at the top after filter toolbar sort.
    rows = sortRequestsNewestFirst(rows);
    tbody.innerHTML = rows.length ? rows.map((r) => {
      const statusText = agencyRequestStatusLabel(r);
      return `
      <tr class="confirm-row" role="button" tabindex="0" aria-label="Review ${escapeHtml(r.clientName)} request" data-action="view-request" data-id="${escapeHtml(r.flowId || r.id)}">
        <td>${escapeHtml(shortRequestCode(r))}</td><td>${escapeHtml(r.clientName)}</td><td>${escapeHtml(r.jobTitle)}${alsoAssignedNote(r)}</td>
        <td>${escapeHtml(r.workType)}</td><td>${locationHtml(r)}</td><td>${r.workersNeeded}</td>
        <td>${formatPesoRate(r.hourlyRate)}</td><td>${formatDate(r.startDate || r.dateNeeded)}</td><td>${formatDate(r.endDate) || '—'}</td>
        <td><span class="status-badge ${statusClass(statusText)}">${escapeHtml(statusText)}</span></td>
        <td>${requestAttendanceSummaryHtml(r)}</td>
        <td class="action-cell">${jobPostingActions(r)}</td>
      </tr>`;
    }).join('')
      : '<tr><td colspan="12" class="empty-cell">No client requests for this filter.</td></tr>';
    fillCityLabels(tbody);
  }

  function openRequestDetailModal(flowId) {
    const Flow = flowApi();
    const flow = resolveRequestFlow(flowId, true);
    const r = flow ? Flow.flowToAgencyRequest(flow) : state.requests.find((x) => x.id === flowId || x.flowId === flowId);
    if (!r) return;
    state.activeDetailFlowId = flow?.id || r.flowId || flowId;

    const modal = document.getElementById('requestDetailModal');
    const title = document.getElementById('requestDetailTitle');
    const subtitle = document.getElementById('requestDetailSubtitle');
    const body = document.getElementById('requestDetailBody');
    const notes = document.getElementById('requestDetailNotes');
    const actions = document.getElementById('requestDetailActions');
    if (!modal || !body || !actions) return;

    const detailStatus = agencyRequestStatusLabel(r);
    if (title) title.textContent = r.jobTitle;
    if (subtitle) subtitle.textContent = `${shortRequestCode(r)} · ${detailStatus}`;
    body.innerHTML = `
      <div><dt>Client</dt><dd>${escapeHtml(r.clientName)}</dd></div>
      <div><dt>Job Title</dt><dd>${escapeHtml(r.jobTitle)}</dd></div>
      <div><dt>Farm Category</dt><dd>${escapeHtml(r.farmCategory || r.workType)}</dd></div>
      <div><dt>Type of work</dt><dd>${escapeHtml(r.workType)}</dd></div>
      <div><dt>Farms / locations</dt><dd>${farmsLocationHtml(flow || r)}</dd></div>
      <div><dt>Workers Needed</dt><dd>${r.workersNeeded}${flow?.proposedWorkersNeeded ? ` · agency proposed ${flow.proposedWorkersNeeded}` : ''}${(flow || r).workerDistributionMode === 'per_farm_quota' && farmSitesOf(flow || r).length > 1 ? ' · per-farm quotas' : ''}</dd></div>
      <div><dt>Received</dt><dd>${formatDateTime(r.receivedAt)}</dd></div>
      <div><dt>Start date</dt><dd>${formatDate(r.startDate || r.dateNeeded)}</dd></div>
      <div><dt>End date</dt><dd>${formatDate(r.endDate) || ((r.durationWeeks || 1) + ' week(s)')}</dd></div>
      <div><dt>Clock in</dt><dd>${formatClock(r.startTime) || '—'}</dd></div>
      <div><dt>Clock out</dt><dd>${formatClock(r.endTime) || '—'}</dd></div>
      <div><dt>Daily rate</dt><dd>${formatPesoRate(r.hourlyRate)} per worker</dd></div>
      <div><dt>Experience wanted</dt><dd>${Number(r.experienceYears) || 0} years</dd></div>
      <div><dt>Status</dt><dd><span class="status-badge ${statusClass(detailStatus)}">${escapeHtml(detailStatus)}</span></dd></div>
      ${r.estimatedCost != null ? `<div><dt>Offered cost</dt><dd>₱${Number(r.estimatedCost).toLocaleString('en-PH')}</dd></div>` : ''}
      ${(r.alsoAssigned || []).length ? `<div style="grid-column:1/-1;"><dt>Also assigned</dt><dd>${escapeHtml((r.alsoAssigned || []).map((item) => item.label || item.jobId).join(', '))}</dd></div>` : ''}
      <div style="grid-column:1/-1;"><dt>Skills</dt><dd>${escapeHtml((r.skills || []).join(', ') || r.workType)}</dd></div>`;
    if (notes) {
      const pay = flow?.settlement;
      const payLine = pay?.ownerConfirmedAt
        ? `<p style="margin-top:8px;"><strong>Payment summary:</strong> ₱${Number(pay.total || 0).toLocaleString('en-PH')} · ${escapeHtml(pay.methodLabel || 'Pay at the agency')} · ${escapeHtml(paymentStatusLabel(pay))}${pay.transactionRef ? ` · Ref ${escapeHtml(pay.transactionRef)}` : ''}</p>`
        : '';
      notes.innerHTML = `${r.notes ? `<strong>Client notes:</strong> ${escapeHtml(r.notes)}` : ''}${payLine}`;
    }
    const F = Flow?.FLOW;
    const fs = flow?.flowStatus || r.flowStatus || (Flow ? Flow.legacyAgencyStatusToFlow(r.status) : null);
    const onCrew = jobOnCrew(flow, r);
    const heading = document.getElementById('requestMatchHeading');
    if (heading) heading.textContent = onCrew ? 'Info and progress' : 'Matching workers';
    const crew = document.getElementById('requestMatchCrew');
    if (crew) crew.innerHTML = onCrew && flow ? jobProgressHtml(flow, r) : matchingWorkersHtml(r);
    const detailId = escapeHtml(state.activeDetailFlowId);
    const btn = (act, label, cls) => `<button type="button" class="btn-outline-sm${cls ? ' ' + cls : ''}" data-action="${act}" data-id="${detailId}">${label}</button>`;
    let actionHtml = btn('chat-request', 'Chat with Client');

    const isMatchedOnly = fs === F?.MATCHED || fs === F?.REQUEST_POSTED || r.status === 'Matched Job';
    const isIncoming = fs === F?.REQUEST_SENT || fs === F?.WAITING || ['New Request', 'Under Review', 'Waiting'].includes(r.status);
    const isOfferConfirmed = fs === F?.OFFER_CONFIRMED;
    const isWorkersConfirmed = fs === F?.WORKERS_CONFIRMED;
    const isApproved = fs === F?.AGENCY_APPROVED || r.status === 'Accepted' || r.status === 'Approved / Awaiting Agreement' || r.status === 'Approved — Ready to Deploy';
    const isDeployed = fs === F?.WORKERS_DEPLOYED || r.status === 'Workers Deployed';
    const isInProgress = fs === F?.JOB_IN_PROGRESS || r.status === 'Job In Progress' || r.status === 'In Progress' || r.status === 'Active';
    const isCompleted = fs === F?.JOB_COMPLETED || r.status === 'Completed';
    const hasCrew = flowHasCrew(flow);
    const canDeploy = agencyCanDeployFlow(flow) && !isCompleted;
    const isExtPending = fs === F?.EXTENSION_PENDING || /extension pending/i.test(r.status || '');

    if (isMatchedOnly) {
      actionHtml += '<p style="margin:0;font-size:12px;color:#6f9a7c;">Matched to your agency. Actions unlock after the client sends this job to you.</p>';
    }
    if (isIncoming) {
      actionHtml += btn('approve-request', 'Confirm request', 'btn-accept') + btn('decline-request', 'Decline');
    }
    if (fs === F?.AGENCY_APPROVED) {
      actionHtml += btn('upload-contract-request', 'Upload notarized contract', 'btn-accept');
    }
    if (canDeploy) actionHtml += btn('confirm-deploy', 'Deploy workers', 'btn-accept');
    if (hasCrew && (isDeployed || isInProgress || isExtPending) && !isCompleted) actionHtml += btn('add-worker', 'Add worker', 'btn-accept');
    if ((isApproved || isOfferConfirmed || isWorkersConfirmed || isDeployed || isInProgress) && !isCompleted) {
      actionHtml += btn('propose-workers', 'Propose Worker Count');
    }
    if (isDeployed && !isInProgress && !isCompleted) actionHtml += btn('mark-in-progress', 'Active', 'btn-accept');
    if ((isDeployed || isInProgress) && !isCompleted && !isExtPending) actionHtml += btn('mark-completed', 'Mark Job Completed', 'btn-accept');
    if ((isDeployed || isInProgress) && !isExtPending) actionHtml += btn('request-extension', 'Request Extension');
    if (isExtPending) actionHtml += btn('confirm-extension', 'Confirm Extension', 'btn-accept') + btn('decline-extension', 'Decline Extension');
    if (isCompleted) actionHtml += btn('archive-request', 'Archive Record');
    const payStatus = flow?.settlement?.status;
    const clientFinishedSteps = payStatus === 'awaiting_agency' || !!flow?.settlement?.instructionsSeenAt;
    const canVerifyPay = flow?.settlement?.ownerConfirmedAt
      && !flow.settlement.agencyConfirmedAt
      && flow.settlement.transactionRef
      && clientFinishedSteps;
    if (canVerifyPay) actionHtml += btn('confirm-payment', 'Verify & release payment', 'btn-accept');
    if (isCompleted && flow?.settlement?.receipt) actionHtml += btn('view-receipt', 'Receipt');
    const canEnd = Flow?.canTerminateArrangement?.(flow);
    if (canEnd) actionHtml += btn('end-arrangement', 'End Arrangement');

    actions.innerHTML = actionHtml;
    modal.style.display = 'flex';
    fillCityLabels(modal);
    syncRequestsFromFlow();
  }

  function requestSkillNames(record) {
    const raw = [].concat(
      record?.skills || [],
      record?.skill_tags || [],
      record?.job_types || [],
      record?.jobTypes || [],
      record?.workType || [],
      record?.work_type || []
    );
    const list = window.FarmEZLaborTypes?.skillList
      ? window.FarmEZLaborTypes.skillList(raw)
      : raw.flatMap((skill) => String(skill || '').split(/[;,]/)).map((skill) => skill.trim()).filter(Boolean);
    return [...new Set(list)];
  }

  function workerSkillNames(worker) {
    const raw = [].concat(worker?.skills || [], worker?.skill_tags || [], worker?.workTypes || [], worker?.jobTypes || []);
    return window.FarmEZLaborTypes?.skillList ? window.FarmEZLaborTypes.skillList(raw) : raw.map((skill) => String(skill || '').trim()).filter(Boolean);
  }

  function workerMeetsSkillRequest(worker, record) {
    const needed = requestSkillNames(record);
    if (!needed.length) return true;
    if (window.FarmEZLaborTypes?.skillsOverlap) return window.FarmEZLaborTypes.skillsOverlap(workerSkillNames(worker), needed);
    const have = workerSkillNames(worker).map((skill) => skill.toLowerCase());
    return needed.some((skill) => have.includes(String(skill).toLowerCase()));
  }

  function workerFreeForRequest(worker, record) {
    if (workerStatusBucket(worker) !== 'Available') return false;
    const thisJob = String(record?.flowId || record?.id || '');
    if (worker?.deployment?.flowId && String(worker.deployment.flowId) !== thisJob) return false;
    if (workerIsOnDeployedJob(worker) && String(worker.deployment?.flowId || '') !== thisJob) return false;
    return true;
  }

  function workerMatchesRequest(worker, record) {
    if (!workerFreeForRequest(worker, record)) return false;
    return workerMeetsSkillRequest(worker, record);
  }

  function scaleLabelClass(label) {
    const text = String(label || '').toLowerCase();
    if (/none|not listed|not set|not enough|no minimum/.test(text)) return 'is-none';
    if (text === 'low') return 'is-low';
    return '';
  }

  function scaleOpenButton(action, attrs, title, summary, aside) {
    return `<button type="button" class="scale-open" data-action="${action}" ${attrs}>
      <span class="scale-open-copy"><strong>${escapeHtml(title)}</strong><small>${escapeHtml(summary)}</small></span>
      <em>${escapeHtml(aside)}</em>
    </button>`;
  }

  function openScaleDetails(kicker, title, lead, cards) {
    const modal = document.getElementById('scaleDetailsModal');
    const kickerEl = document.getElementById('scaleDetailsKicker');
    const titleEl = document.getElementById('scaleDetailsTitle');
    const leadEl = document.getElementById('scaleDetailsLead');
    const body = document.getElementById('scaleDetailsBody');
    if (!modal || !body) return;
    if (kickerEl) kickerEl.textContent = kicker;
    if (titleEl) titleEl.textContent = title;
    if (leadEl) leadEl.textContent = lead;
    body.innerHTML = (cards || []).map((card) => `
      <article class="scale-detail-card">
        <div class="scale-detail-top">
          <h3>${escapeHtml(card.name)}</h3>
          <span class="scale-detail-label ${scaleLabelClass(card.label)}">${escapeHtml(card.label)}</span>
        </div>
        <p class="scale-detail-value">${escapeHtml(card.value)}</p>
        ${card.note ? `<p class="scale-detail-note">${escapeHtml(card.note)}</p>` : ''}
      </article>`).join('');
    modal.style.display = 'flex';
  }

  function closeScaleDetails() {
    const modal = document.getElementById('scaleDetailsModal');
    if (modal) modal.style.display = 'none';
  }

  function jobScaleCards(record) {
    const work = String(record?.workType || '').trim();
    const skills = requestSkillNames(record);
    const years = Number(record?.experienceYears) || 0;
    const rate = Number(record?.hourlyRate);
    const hasRate = Number.isFinite(rate) && rate > 0;
    return [
      {
        name: 'Type of work',
        label: work ? 'Task' : 'Not listed',
        value: work || 'Not added yet',
        note: 'The kind of farm work the client posted.',
      },
      {
        name: 'Skills',
        label: skills.length ? `${skills.length} listed` : 'Not listed',
        value: skills.join(', ') || 'Not added yet',
        note: 'A worker appears in this list when they can do these skills.',
      },
      {
        name: 'Daily rate',
        label: hasRate ? 'Per worker' : 'Not set',
        value: hasRate ? formatPesoRate(rate) : 'Not set',
        note: 'What the client offered for one worker for one day.',
      },
      {
        name: 'Experience',
        label: years ? 'Minimum' : 'No minimum',
        value: years ? `${years} ${years === 1 ? 'year' : 'years'}` : 'Not set',
        note: years
          ? 'How many years the client wants the crew to have done this kind of work.'
          : 'The client did not set a minimum number of years.',
      },
    ];
  }

  function openJobScaleDetails(record) {
    if (!record) return;
    openScaleDetails(
      'Job scales',
      record.jobTitle || 'This request',
      'Each part of the request is listed on its own so you can read the work, skills, pay, and experience.',
      jobScaleCards(record)
    );
  }

  function matchWorkerCardHtml(worker, record, alreadyDeployed) {
    const years = Number(worker.experience) || 0;
    const place = worker.location || [worker.city, worker.province].filter(Boolean).join(', ') || 'Location not added';
    const wanted = Number(worker.dailyRate) > 0 ? formatPesoRate(worker.dailyRate) : 'Daily rate not added';
    const busy = workerBusyHint(worker, record);
    const locked = alreadyDeployed || workerStatusBucket(worker) !== 'Available' || !!busy;
    const gender = normalizeGender(worker.gender);
    return `<label class="match-worker${locked ? ' is-busy' : ''}">
      <input type="checkbox" class="match-worker-check" value="${escapeHtml(worker.id)}" ${locked ? 'disabled' : ''}>
      <span class="match-worker-copy">
        <strong>${escapeHtml(worker.fullName || 'Worker')}</strong>
        <span>${escapeHtml(workerSkillNames(worker).join(', ') || 'No skills listed')}${gender ? ` · ${escapeHtml(gender)}` : ''}</span>
        <span>${escapeHtml(place)} · ${escapeHtml(wanted)}/day · ${years} ${years === 1 ? 'year' : 'years'}${busy ? ` · ${escapeHtml(busy)}` : ''}</span>
      </span>
    </label>`;
  }

  function crewGenderPlanHtml(flow, cap) {
    const flowId = escapeHtml(flow?.id || flow?.flowId || '');
    const maleVal = flow?.maleWorkersNeeded != null && flow.maleWorkersNeeded !== ''
      ? Number(flow.maleWorkersNeeded)
      : '';
    const femaleVal = flow?.femaleWorkersNeeded != null && flow.femaleWorkersNeeded !== ''
      ? Number(flow.femaleWorkersNeeded)
      : '';
    const male = Number.isFinite(maleVal) ? Math.max(0, Math.floor(maleVal)) : '';
    const female = Number.isFinite(femaleVal) ? Math.max(0, Math.floor(femaleVal)) : '';
    return `<div class="crew-gender-plan" data-flow-id="${flowId}" data-gender-plan="1">
      <p class="crew-gender-title">Male / Female workers</p>
      <p class="match-crew-note">Optional split for the ${cap} requested worker${cap === 1 ? '' : 's'}. Male + female should total ${cap}. Suggestions below follow these counts when set.</p>
      <div class="crew-gender-row">
        <label class="crew-gender-field">Male
          <input type="number" min="0" step="1" class="crew-gender-male" inputmode="numeric" placeholder="e.g. 2" value="${male === '' ? '' : male}" aria-label="Male workers count">
        </label>
        <div class="crew-gender-divider" role="separator" aria-label="Male and female divider"></div>
        <label class="crew-gender-field">Female
          <input type="number" min="0" step="1" class="crew-gender-female" inputmode="numeric" placeholder="e.g. 1" value="${female === '' ? '' : female}" aria-label="Female workers count">
        </label>
      </div>
    </div>`;
  }

  function parseCrewGenderNeed(value) {
    // Empty / null means "unset" — do not treat as 0 via Number(null).
    if (value == null || value === '') return null;
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return null;
    return Math.floor(n);
  }

  function workerGenderBucket(worker) {
    const gender = normalizeGender(worker?.gender);
    if (gender === 'Male') return 'Male';
    if (gender === 'Female') return 'Female';
    return 'Unspecified';
  }

  function pickGenderMatches(pool, want, genderLabel, usedIds) {
    if (!want || want <= 0) return [];
    const exact = [];
    const soft = [];
    (pool || []).forEach((worker) => {
      const id = String(worker?.id || '');
      if (!id || usedIds.has(id)) return;
      const bucket = workerGenderBucket(worker);
      if (bucket === genderLabel) exact.push(worker);
      else if (bucket === 'Unspecified') soft.push(worker);
    });
    // Prefer exact Male/Female, then fill with blank / Prefer-not-to-say so older
    // rosters without gender still appear when a split is set.
    const picked = exact.concat(soft).slice(0, want);
    picked.forEach((worker) => usedIds.add(String(worker.id)));
    return picked;
  }

  function matchingWorkersHtml(record) {
    const flow = flowApi()?.getFlowById(record.flowId || record.id) || record;
    const pool = (state.workers || [])
      .filter((worker) => workerMatchesRequest(worker, record))
      .sort((a, b) => (Number(b.experience) || 0) - (Number(a.experience) || 0));
    const skills = requestSkillNames(record).join(', ') || record.workType || 'this job';
    const hint = requestSkillNames(record)[0] || record.workType || 'Work, skills, pay';
    const note = scaleOpenButton(
      'view-job-scales',
      `data-id="${escapeHtml(record.flowId || record.id || '')}"`,
      'Job scales',
      `${hint} · ${formatPesoRate(record.hourlyRate)}`,
      'View'
    );
    const alreadyDeployed = flowHasCrew(flow);
    const cap = requestedCrewCap(flow, record);
    const genderPlan = crewGenderPlanHtml(flow, cap);
    const head = alreadyDeployed
      ? `<div class="match-crew-head"><button type="button" class="btn-outline-sm" disabled>Workers deployed</button></div>`
      : `<div class="match-crew-head"><button type="button" class="btn-outline-sm btn-accept" data-action="deploy-matched">Deploy workers</button></div>`;
    const capNote = `<p class="match-crew-note" data-worker-cap-note="${cap}">This client asked for ${cap} ${cap === 1 ? 'worker' : 'workers'}. The list below shows at most ${cap} suggestion${cap === 1 ? '' : 's'} — select that many and no more.</p>`;
    if (!pool.length) {
      return `${head}${note}${genderPlan}${capNote}<p class="match-worker-empty">No available worker matches this request yet. Add a worker with ${escapeHtml(skills)} to show them here.</p>`;
    }

    const maleNeed = parseCrewGenderNeed(flow.maleWorkersNeeded);
    const femaleNeed = parseCrewGenderNeed(flow.femaleWorkersNeeded);
    const hasGenderPlan = (maleNeed != null && maleNeed > 0) || (femaleNeed != null && femaleNeed > 0);

    let cards = '';
    if (hasGenderPlan) {
      const maleCap = maleNeed != null ? Math.min(cap, Math.max(0, maleNeed)) : 0;
      const femaleCap = femaleNeed != null
        ? Math.min(Math.max(0, cap - maleCap), Math.max(0, femaleNeed))
        : 0;
      const usedIds = new Set();
      const males = pickGenderMatches(pool, maleCap, 'Male', usedIds);
      const females = pickGenderMatches(pool, femaleCap, 'Female', usedIds);
      const blocks = [];
      if (maleNeed != null && maleNeed > 0) {
        const maleCards = males.map((w) => matchWorkerCardHtml(w, record, alreadyDeployed)).join('')
          || '<p class="match-worker-empty">No male workers match this request yet.</p>';
        blocks.push(`<div class="crew-gender-block"><h4>Male (${males.length}/${maleCap})</h4>${maleCards}</div>`);
      }
      if (femaleNeed != null && femaleNeed > 0) {
        const femaleCards = females.map((w) => matchWorkerCardHtml(w, record, alreadyDeployed)).join('')
          || '<p class="match-worker-empty">No female workers match this request yet.</p>';
        if (blocks.length) {
          blocks.push('<div class="crew-gender-divider is-block" role="separator" aria-hidden="true"></div>');
        }
        blocks.push(`<div class="crew-gender-block"><h4>Female (${females.length}/${femaleCap})</h4>${femaleCards}</div>`);
      }
      cards = `<div class="crew-gender-suggestions" data-suggested-count="${males.length + females.length}">${blocks.join('')}</div>`;
    } else {
      // Cap the suggested list to the client's requested headcount (e.g. 3 → show 3).
      const matches = pool.slice(0, Math.max(1, cap));
      cards = `<div data-suggested-count="${matches.length}">${matches.map((worker) => matchWorkerCardHtml(worker, record, alreadyDeployed)).join('')}</div>`;
    }

    return `${head}${note}${genderPlan}<div data-worker-cap="${cap}">${capNote}${cards}</div>`;
  }

  function requestedCrewCap(flow, record) {
    const count = Number(
      flow?.workersNeeded
      ?? flow?.workers_needed
      ?? record?.workersNeeded
      ?? record?.workers_needed
    );
    return Number.isFinite(count) && count > 0 ? Math.floor(count) : 1;
  }

  function activeAssignedCount(flow) {
    const ids = (flow?.deployment?.workerIds || []).map(String).filter(Boolean);
    const tracks = Array.isArray(flow?.deployment?.workerTracks) ? flow.deployment.workerTracks : [];
    return ids.filter((id) => {
      const track = tracks.find((row) => String(row.workerId) === String(id));
      return String(track?.status || '').toLowerCase() !== 'unavailable';
    }).length;
  }

  function jobOnCrew(flow, record) {
    if (!flowHasCrew(flow)) return false;
    const status = String(flow?.flowStatus || record?.flowStatus || '');
    if (['workers_deployed', 'job_in_progress', 'extension_pending', 'job_completed'].includes(status)) return true;
    return /workers deployed|job in progress|completed/i.test(String(record?.status || ''));
  }

  function dateInputValue(value) {
    const match = String(value || '').match(/^(\d{4}-\d{2}-\d{2})/);
    return match ? match[1] : '';
  }

  function jobProgressHtml(flow, record) {
    const done = String(flow?.flowStatus || '') === 'job_completed' || /completed/i.test(String(record?.status || ''));
    const ids = flow?.deployment?.workerIds || [];
    const workers = ids.map((id) => {
      const worker = findWorkerById(id);
      const track = (flow?.deployment?.workerTracks || []).find((row) => String(row.workerId) === String(id));
      const stateLabel = workMonitorStatus(worker, flow, track) || (done ? 'Completed' : 'Pending');
      return { id, worker, track, stateLabel, reason: worker?.unavailableReason || track?.unavailableReason || '' };
    });
    const names = workers.map((item) => item.worker?.fullName || item.id).join(', ') || 'None yet';
    const flowId = escapeHtml(flow?.id || record?.flowId || record?.id || '');
    const rows = workers.map((item) => {
      const name = item.worker?.fullName || item.id;
      const sick = !done && item.stateLabel !== 'Unavailable' && item.stateLabel !== 'Inactive'
        ? `<button type="button" class="btn-outline-sm" data-action="mark-worker-unavailable" data-id="${escapeHtml(item.id)}" data-flow="${flowId}">Unavailable</button>`
        : '';
      const note = monitorNote(item.worker, item.track);
      return `<div class="job-progress-worker">
        <div><strong>${escapeHtml(name)}</strong>${workPill(item.stateLabel)}${item.reason ? `<span class="work-note">${escapeHtml(item.reason)}</span>` : ''}${note && note !== item.reason ? `<span class="work-note">${escapeHtml(note)}</span>` : ''}</div>
        ${attendanceReadonly(item.worker, item.track, item.stateLabel, flow)}
        ${sick}
      </div>`;
    }).join('') || '<p class="match-worker-empty">No workers are on this job yet.</p>';
    const dateControls = done ? '' : `<div class="job-date-row">
      <label>Start date<input type="date" id="progressStartDate" value="${escapeHtml(dateInputValue(flow?.startDate || record?.startDate))}"></label>
      <label>End date<input type="date" id="progressEndDate" value="${escapeHtml(dateInputValue(flow?.endDate || flow?.deployment?.endDate || record?.endDate))}"></label>
      <button type="button" class="btn-outline-sm" data-action="save-job-dates" data-id="${flowId}">Change date</button>
    </div>`;
    const complete = done ? '' : `<button type="button" class="btn-outline-sm btn-accept" data-action="mark-completed" data-id="${flowId}">Completed</button>`;
    return `<div class="job-progress-sheet">
      <dl class="job-progress-facts">
        <div><dt>Request ID</dt><dd>${escapeHtml(shortRequestCode(record))}</dd></div>
        <div><dt>Client</dt><dd>${escapeHtml(record.clientName || '—')}</dd></div>
        <div><dt>Job title</dt><dd>${escapeHtml(record.jobTitle || '—')}</dd></div>
        <div><dt>Work type</dt><dd>${escapeHtml(record.workType || '—')}</dd></div>
        <div><dt>Farms / locations</dt><dd>${farmsLocationHtml(record)}</dd></div>
        <div><dt>Daily rate</dt><dd>${formatPesoRate(record.hourlyRate)}</dd></div>
        <div><dt>Date</dt><dd>${escapeHtml(formatDate(record.startDate || record.dateNeeded))} – ${escapeHtml(formatDate(record.endDate) || '—')}</dd></div>
        <div><dt>Time</dt><dd>${escapeHtml(formatClock(record.startTime) || '—')} – ${escapeHtml(formatClock(record.endTime) || '—')}</dd></div>
      </dl>
      <p class="match-crew-note">Workers deployed: ${escapeHtml(names)}. ${done ? 'This job is completed.' : 'Work status follows the job. Today’s attendance is marked by the client and shown here as view-only.'}</p>
      ${rows}
      ${dateControls}
      ${state.workerPickMode === 'add' ? addWorkerPickerHtml(flow) : ''}
      <div class="match-crew-head">${complete}</div>
    </div>`;
  }

  function addWorkerPickerHtml(flow) {
    const open = Math.max(0, requestedCrewCap(flow) - activeAssignedCount(flow));
    if (!open) {
      return '<p class="match-worker-empty">This request already has the workers the client asked for.</p>';
    }
    const onJob = new Set((flow?.deployment?.workerIds || []).map(String));
    const people = (state.workers || []).filter((worker) => workerStatusBucket(worker) === 'Available' && !onJob.has(String(worker.id)));
    const flowId = escapeHtml(flow?.id || '');
    if (!people.length) {
      return '<p class="match-worker-empty">No available workers to add. Set a worker to Available, then add them here.</p>';
    }
    const cards = people.map((worker) => {
      const years = Number(worker.experience) || 0;
      return `<label class="match-worker">
        <input type="checkbox" class="match-worker-check" value="${escapeHtml(worker.id)}">
        <span class="match-worker-copy">
          <strong>${escapeHtml(worker.fullName || 'Worker')}</strong>
          <span>${escapeHtml(workerSkillNames(worker).slice(0, 3).join(', ') || 'No skills listed')}</span>
          <span>${years} ${years === 1 ? 'year' : 'years'}</span>
        </span>
      </label>`;
    }).join('');
    return `<div data-worker-cap="${open}"><p class="match-crew-note">This client asked for ${requestedCrewCap(flow)} workers. You can add ${open} more.</p>${cards}<div class="match-crew-head"><button type="button" class="btn-outline-sm btn-accept" data-action="confirm-add-worker" data-id="${flowId}">Add selected</button></div></div>`;
  }

  function closeRequestDetailModal() {
    const modal = document.getElementById('requestDetailModal');
    if (modal) modal.style.display = 'none';
    state.activeDetailFlowId = null;
    state.workerPickMode = null;
  }

  function saveCrewGenderPlan(triggerEl) {
    const Flow = flowApi();
    const plan = triggerEl?.closest?.('.crew-gender-plan') || document.querySelector('#requestMatchCrew .crew-gender-plan');
    const flowId = plan?.getAttribute('data-flow-id') || state.activeDetailFlowId;
    const flow = resolveRequestFlow(flowId, true);
    if (!flow || !Flow?.upsertFlow || !plan) return;
    const maleRaw = plan.querySelector('.crew-gender-male')?.value;
    const femaleRaw = plan.querySelector('.crew-gender-female')?.value;
    const male = maleRaw === '' || maleRaw == null ? null : Math.max(0, Math.floor(Number(maleRaw) || 0));
    const female = femaleRaw === '' || femaleRaw == null ? null : Math.max(0, Math.floor(Number(femaleRaw) || 0));
    const cap = requestedCrewCap(flow);
    if (male != null && female != null && male + female > cap) {
      Swal.fire('Headcount', `Male + female cannot exceed the ${cap} workers this client asked for.`, 'info');
      return;
    }
    flow.maleWorkersNeeded = male;
    flow.femaleWorkersNeeded = female;
    Flow.upsertFlow(flow);
    syncRequestsFromFlow();
    persistAll();
    // Re-render suggestions so the split list respects the gender plan + headcount cap.
    if (state.activeDetailFlowId) openRequestDetailModal(state.activeDetailFlowId);
  }

  function workerLabel(id) {
    const w = state.workers.find((x) => x.id === id);
    return w ? w.fullName : id;
  }

  function assignmentScheduleConflicts(workerIds, startDate, endDate, exceptRequestId) {
    const Flow = flowApi();
    const hits = [];
    (state.assignments || []).forEach((a) => {
      if (!a || a.requestId === exceptRequestId) return;
      if (!['Assigned', 'In Progress', 'Pending Assignment', 'Deployed'].includes(a.status)) return;
      const overlap = (a.workerIds || []).filter((id) => workerIds.includes(id));
      if (!overlap.length) return;
      if (Flow && !Flow.datesOverlap(startDate, endDate, a.startDate, a.endDate)) return;
      overlap.forEach((wid) => hits.push({ workerId: wid, otherJobTitle: a.jobTitle, otherClient: a.clientName }));
    });
    return hits;
  }

  function collectWorkerConflicts(workerIds, startDate, endDate, exceptFlow) {
    const Flow = flowApi();
    const exceptId = exceptFlow?.id;
    const exceptReq = exceptFlow?.id || exceptFlow?.jobId;
    const fromFlows = Flow?.findWorkerScheduleConflicts
      ? Flow.findWorkerScheduleConflicts(Flow.getFlowsForAgency(getAgencyDisplayName(), getAgencyId()), workerIds, startDate, endDate, exceptId)
      : [];
    const fromAsg = assignmentScheduleConflicts(workerIds, startDate, endDate, exceptReq);
    const seen = new Set();
    return [...fromFlows, ...fromAsg].filter((h) => {
      const k = `${h.workerId}|${h.otherFlowId || h.otherJobTitle}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  function formatConflictList(hits) {
    return hits.map((h) => `${workerLabel(h.workerId)} is already booked for “${h.otherJobTitle}” (${h.otherClient})`).join('\n');
  }

  function jobWindowForFlow(flow) {
    const start = flow.deployment?.startDate || flow.startDate || flow.dateNeeded;
    let end = flow.deployment?.endDate || flow.endDate;
    if (!end && start) {
      const d = new Date(start);
      d.setDate(d.getDate() + (flow.durationWeeks || 1) * 7);
      end = d.toISOString().slice(0, 10);
    }
    return { start, end: end || start };
  }

  function workerBusyHint(worker, flow) {
    const { start, end } = jobWindowForFlow(flow);
    const hits = collectWorkerConflicts([worker.id], start, end, flow);
    if (!hits.length) return '';
    return `Busy: ${hits[0].otherJobTitle} for ${hits[0].otherClient}`;
  }

  function promptProposeWorkerCount(flowId) {
    const Flow = flowApi();
    const flow = resolveRequestFlow(flowId, true);
    if (!flow || !Flow?.proposeWorkerCount) return;
    Swal.fire({
      title: 'Propose worker count',
      html: `<p style="text-align:left;font-size:13px;">The client asked for <strong>${flow.workersNeeded}</strong> worker(s). If that is not enough (or too many) for the workload and timeframe, propose a number. The client can accept it or keep the original.</p>
        <input id="swalPropCount" type="number" min="1" class="swal2-input" value="${Math.max((flow.workersNeeded || 1) + 2, 1)}">
        <textarea id="swalPropReason" class="swal2-textarea" placeholder="Why this count fits the work and dates"></textarea>`,
      showCancelButton: true,
      confirmButtonColor: '#1f7b3e',
      confirmButtonText: 'Send proposal',
      preConfirm: () => {
        const count = parseInt(document.getElementById('swalPropCount')?.value, 10);
        if (!count || count < 1) {
          Swal.showValidationMessage('Enter a worker count of at least 1');
          return false;
        }
        return { count, reason: document.getElementById('swalPropReason')?.value?.trim() || '' };
      },
    }).then((res) => {
      if (!res.isConfirmed) return;
      Flow.proposeWorkerCount(flow, res.value);
      syncRequestsFromFlow();
      persistAll();
      renderAll();
      successPopup('Sent', 'The client can accept this count from their job request.');
    });
  }

  function sendAgencyExtension(flow, payload) {
    const Flow = flowApi();
    const updated = Flow.requestExtension(flow, {
      newEndDate: payload.newEndDate,
      reason: payload.notes,
      by: 'agency',
    });
    Flow.uploadContract(updated, {
      fileName: payload.fileName,
      fileData: payload.fileData,
      mimeType: payload.mimeType,
      contractType: 'Contract extension',
      notes: payload.notes,
    });
    syncRequestsFromFlow();
    syncContractsFromRequests();
    persistAll();
    renderAll();
    const N = notifyApi();
    const clientId = resolveClientRecipientId(updated);
    if (N) {
      N.notifyMatch('client', clientId, 'Contract extended', `${getAgencyDisplayName()} sent an extended agreement for "${updated.jobTitle}". Review it in Contract Vault.`, updated.jobId);
    }
    successPopup('Extension sent', 'The client can review the extended agreement in Contract Vault.');
  }

  function promptAgencyExtension(flowId) {
    const Flow = flowApi();
    const flow = resolveRequestFlow(flowId, true);
    if (!flow || !Flow) return;
    const currentEnd = formatDate(flow.endDate || flow.deployment?.endDate) || 'not set';
    Swal.fire({
      title: 'Extend contract',
      html: `
        <div class="agreement-upload">
          <p class="agreement-upload-kicker">Client–agency agreement</p>
          <p class="agreement-upload-note">Current end date: ${escapeHtml(currentEnd)}. Choose the extended agreement. The client will see this file in Contract Vault.</p>
          <label for="swalExtDate">New end date</label>
          <input type="date" id="swalExtDate">
          <label class="agreement-file-btn" for="swalContractFile"><i class="fas fa-file-upload"></i> Choose file</label>
          <input type="file" id="swalContractFile" class="agreement-file-input" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg">
          <p id="swalContractFileName" class="agreement-file-name">No file chosen</p>
          <label for="swalContractNotes">Notes to client</label>
          <textarea id="swalContractNotes" rows="2" placeholder="Typhoon, holiday, or other reason the job needs more time"></textarea>
        </div>`,
      showCancelButton: true,
      showCloseButton: true,
      allowOutsideClick: true,
      confirmButtonText: 'Upload',
      confirmButtonColor: '#1f7b3e',
      width: 460,
      didOpen: () => {
        const input = document.getElementById('swalContractFile');
        const name = document.getElementById('swalContractFileName');
        input?.addEventListener('change', () => {
          const file = input.files && input.files[0];
          if (name) name.textContent = file ? file.name : 'No file chosen';
        });
      },
      preConfirm: () => {
        const newEndDate = document.getElementById('swalExtDate')?.value;
        const current = flow.endDate || flow.deployment?.endDate || '';
        if (!newEndDate) {
          Swal.showValidationMessage('Choose a new end date');
          return false;
        }
        if (current && newEndDate < current) {
          Swal.showValidationMessage('The new end date has to be after the current end date');
          return false;
        }
        const file = document.getElementById('swalContractFile')?.files?.[0];
        return readContractFile(file).then((read) => ({
          ...read,
          newEndDate,
          notes: document.getElementById('swalContractNotes')?.value?.trim() || '',
        })).catch((err) => {
          Swal.showValidationMessage(err.message || 'Choose a contract file');
        });
      },
    }).then((res) => {
      if (!res.isConfirmed || !res.value) return;
      const ids = flow.deployment?.workerIds || [];
      const start = flow.startDate || flow.deployment?.startDate;
      const hits = collectWorkerConflicts(ids, start, res.value.newEndDate, flow);
      const finish = () => {
        try {
          sendAgencyExtension(flow, res.value);
        } catch (err) {
          Swal.fire('Could not extend', err.message || 'Try again.', 'error');
        }
      };
      if (!hits.length) {
        finish();
        return;
      }
      Swal.fire({
        icon: 'warning',
        title: 'Schedule conflict',
        text: `${formatConflictList(hits)}\n\nSend the extended agreement anyway? The other client keeps their booking unless you reassign workers.`,
        showCancelButton: true,
        confirmButtonText: 'Send anyway',
        confirmButtonColor: '#c0392b',
      }).then((ok) => {
        if (ok.isConfirmed) finish();
      });
    });
  }

  function applyAgencyExtensionDecision(flowId, accept) {
    const Flow = flowApi();
    const flow = resolveRequestFlow(flowId, true);
    if (!flow || !flow.extension || flow.extension.status !== 'pending') {
      return Swal.fire('No pending extension', 'There is no extension waiting for confirmation.', 'info');
    }
    if (accept) {
      const ids = flow.deployment?.workerIds || [];
      const start = flow.startDate || flow.deployment?.startDate;
      const hits = collectWorkerConflicts(ids, start, flow.extension.newEndDate, flow);
      if (hits.length) {
        return Swal.fire({
          icon: 'warning',
          title: 'Preferred workers are already booked',
          html: `<p style="text-align:left;white-space:pre-wrap;">${escapeHtml(formatConflictList(hits))}</p>
            <p style="text-align:left;font-size:13px;">Both clients prefer the same workers. Confirming this extension overlaps the later job. Decline the extension, or confirm and reassign the later job’s crew.</p>`,
          showCancelButton: true,
          confirmButtonText: 'Confirm extension anyway',
          cancelButtonText: 'Keep original end date',
          confirmButtonColor: '#c0392b',
        }).then((res) => {
          if (!res.isConfirmed) {
            Flow.declineExtension(flow);
            syncRequestsFromFlow();
            persistAll();
            renderAll();
            return;
          }
          Flow.confirmExtension(flow, { by: 'agency' });
          syncRequestsFromFlow();
          persistAll();
          renderAll();
          successPopup('Extended', `New end date: ${flow.endDate}. Reassign the overlapping job if needed.`);
        });
      }
      Flow.confirmExtension(flow, { by: 'agency' });
    } else {
      Flow.declineExtension(flow);
    }
    syncRequestsFromFlow();
    persistAll();
    renderAll();
    successPopup(accept ? 'Extended' : 'Declined', accept ? `New end date: ${flow.endDate}.` : 'Original end date still applies.');
  }

  function farmJobLabel(site, index) {
    const name = String(site?.name || '').trim();
    const fallback = `Job ${index + 1}`;
    if (!name || /^farm\s*\d+$/i.test(name)) return fallback;
    if (/^job\s*\d+$/i.test(name)) return name;
    return `Job ${index + 1}: ${name}`;
  }

  function farmWorkersNeeded(site, flow) {
    const own = Number(site?.workersNeeded ?? site?.workers_needed);
    if (Number.isFinite(own) && own > 0) return own;
    const sites = farmSitesOf(flow);
    if (sites.length <= 1) return requestedCrewCap(flow);
    return 0;
  }

  function deployFarmQuotaHtml(flow) {
    const sites = farmSitesOf(flow);
    if (sites.length <= 1) return '';
    return `<div style="margin-top:10px;padding:10px 12px;border:1px solid #d7ebda;border-radius:12px;background:#f7fbf8;">
      <strong style="color:#0f4b2b;">Workers needed by job/farm</strong>
      <ul style="margin:8px 0 0;padding-left:18px;color:#1c3a2b;">
        ${sites.map((site, index) => {
          const need = farmWorkersNeeded(site, flow);
          return `<li><strong>${escapeHtml(farmJobLabel(site, index))}</strong> — needs <strong>${need}</strong> worker${need === 1 ? '' : 's'}${site.location ? ` · ${escapeHtml(site.location)}` : ''}</li>`;
        }).join('')}
      </ul>
      <p style="margin:8px 0 0;font-size:12px;color:#6f9a7c;">Total for this request: <strong>${requestedCrewCap(flow)}</strong> workers.</p>
    </div>`;
  }

  function openDeployModal(flowId) {
    const Flow = flowApi();
    const flow = resolveRequestFlow(flowId, true);
    if (!flow) return Swal.fire('Error', 'Could not find this request.', 'warning');
    const alreadyOnJob = flow.flowStatus === Flow?.FLOW?.WORKERS_DEPLOYED || flow.flowStatus === Flow?.FLOW?.JOB_IN_PROGRESS;
    if (!alreadyOnJob && !agencyCanDeployFlow(flow)) {
      return Swal.fire('Not ready', 'Upload the notarized contract first. Worker deployment stays closed until that contract is on file.', 'info');
    }
    state.activeDeployFlowId = flow.id;
    state.workerPickMode = 'deploy';
    state.selectedWorkerIds = [];
    const summary = document.getElementById('deployJobSummary');
    const list = document.getElementById('deployWorkersList');
    const modal = document.getElementById('deployWorkersModal');
    const confirmBtn = document.getElementById('confirmDeployBtn');
    if (!summary || !list || !modal) return;

    const sites = farmSitesOf(flow);
    const multiFarm = sites.length > 1;
    const needed = requestedCrewCap(flow);
    summary.innerHTML = `
      <p><strong>${escapeHtml(flow.jobTitle)}</strong> · ${escapeHtml(flow.clientName)}</p>
      <p>Workers required (total): <strong>${needed}</strong> · Skills: ${escapeHtml((flow.skills || []).join(', '))}</p>
      <p>Matched names below are <strong>recommendations only</strong>. You choose the final crew manually (skills, availability, and headcount).</p>
      <p>You can select up to ${needed} worker${needed === 1 ? '' : 's'}.${multiFarm ? ' Assign workers to each job/farm up to that farm’s needed count.' : ''}</p>
      ${deployFarmQuotaHtml(flow)}
      <div style="margin-top:6px;">${farmsLocationHtml(flow)}</div>
      <p>Start: ${formatDate(flow.startDate)} · End: ${formatDate(flow.endDate || flow.deployment?.endDate)}</p>
      ${multiFarm ? '<p style="font-size:12px;color:#6f9a7c;margin-top:6px;"><strong>Review default:</strong> per-job quotas — pick workers under each job panel.</p>' : ''}`;

    list.innerHTML = deployWorkerChoicesHtml(flow);
    list.dataset.workerCap = String(needed);
    updateDeploySelectionCounter(needed, 0);

    const p = state.profile;
    const cp = document.getElementById('deployContactPerson');
    const cph = document.getElementById('deployContactPhone');
    if (cp) cp.value = p.repName || '';
    if (cph) cph.value = p.phone || '';
    if (confirmBtn) confirmBtn.innerHTML = '<i class="fas fa-user-check"></i> Confirm deployment';
    modal.style.display = 'flex';
  }

  function openMatchWorkersModal(requestId) {
    const flow = resolveRequestFlow(requestId, true);
    if (!flow) return Swal.fire('Error', 'Could not find this request.', 'warning');
    state.activeDeployFlowId = flow.id;
    state.workerPickMode = 'match';
    state.selectedWorkerIds = [];
    const summary = document.getElementById('deployJobSummary');
    const list = document.getElementById('deployWorkersList');
    const modal = document.getElementById('deployWorkersModal');
    const confirmBtn = document.getElementById('confirmDeployBtn');
    if (!summary || !list || !modal) return;

    const sites = farmSitesOf(flow);
    const multiFarm = sites.length > 1;
    const needed = requestedCrewCap(flow);
    summary.innerHTML = `
      <p><strong>${escapeHtml(flow.jobTitle)}</strong> · ${escapeHtml(flow.clientName)}</p>
      <p>Matched workers are <strong>recommendations</strong>. Confirming deploys only the crew you select.</p>
      <p>Workers required (total): <strong>${needed}</strong> · Skills: ${escapeHtml((flow.skills || []).join(', '))}</p>
      <p>You choose the final deployment manually — skills, availability, and required headcount.${multiFarm ? ' Assign workers to each job/farm up to that farm’s needed count.' : ''}</p>
      ${deployFarmQuotaHtml(flow)}
      <div style="margin-top:6px;">${farmsLocationHtml(flow)}</div>
      ${multiFarm ? '<p style="font-size:12px;color:#6f9a7c;margin-top:6px;"><strong>Review default:</strong> per-job quotas — pick workers under each job panel.</p>' : ''}`;

    list.innerHTML = deployWorkerChoicesHtml(flow);
    list.dataset.workerCap = String(needed);
    updateDeploySelectionCounter(needed, 0);

    if (confirmBtn) confirmBtn.innerHTML = '<i class="fas fa-user-check"></i> Confirm deployment';
    modal.style.display = 'flex';
  }

  function updateDeployFarmQuotaBreakdown() {
    const host = document.getElementById('deployFarmQuotaBreakdown');
    if (!host) return;
    const flow = resolveRequestFlow(state.activeDeployFlowId, true);
    const sites = farmSitesOf(flow);
    if (!flow || sites.length <= 1) {
      host.hidden = true;
      host.innerHTML = '';
      return;
    }
    host.hidden = false;
    host.innerHTML = sites.map((site, index) => {
      const need = farmWorkersNeeded(site, flow);
      const selected = [...document.querySelectorAll('#deployWorkersList .deploy-worker-row[data-farm-id] .deploy-worker-check:checked')]
        .filter((box) => String(box.closest('[data-farm-id]')?.getAttribute('data-farm-id') || '') === String(site.id || ''))
        .length;
      const complete = need > 0 && selected === need;
      const over = need > 0 && selected > need;
      const label = farmJobLabel(site, index);
      return `<article class="deploy-farm-quota-card${complete ? ' is-complete' : ''}${over ? ' is-over' : ''}" data-farm-id="${escapeHtml(site.id)}">
        <div>
          <strong>${escapeHtml(label)}</strong>
          <div class="deploy-farm-quota-meta">${escapeHtml(site.location || 'Location not listed')}</div>
        </div>
        <div><strong>${selected}</strong> / ${need} needed</div>
      </article>`;
    }).join('');
    document.querySelectorAll('#deployWorkersList .farm-site-card[data-farm-id]').forEach((card) => {
      const farmId = card.getAttribute('data-farm-id');
      const site = sites.find((item) => String(item.id) === String(farmId));
      const need = farmWorkersNeeded(site, flow);
      const selected = card.querySelectorAll('.deploy-worker-check:checked').length;
      const countEl = card.querySelector('[data-farm-selected-count]');
      if (countEl) countEl.textContent = String(selected);
      const needEl = card.querySelector('[data-farm-needed-count]');
      if (needEl) needEl.textContent = String(need);
    });
  }

  function updateDeploySelectionCounter(required, selected) {
    const wrap = document.getElementById('deploySelectionCounter');
    const selectedEl = document.getElementById('deploySelectedCount');
    const requiredEl = document.getElementById('deployRequiredCount');
    const list = document.getElementById('deployWorkersList');
    const needed = Number.isFinite(Number(required))
      ? Number(required)
      : Number(list?.dataset.workerCap || 0);
    const count = Number.isFinite(Number(selected))
      ? Number(selected)
      : document.querySelectorAll('#deployWorkersList .deploy-worker-check:checked').length;
    if (selectedEl) selectedEl.textContent = String(count);
    if (requiredEl) requiredEl.textContent = String(needed);
    if (wrap) {
      wrap.classList.toggle('is-complete', needed > 0 && count === needed);
      wrap.classList.toggle('is-over', needed > 0 && count > needed);
      wrap.setAttribute('aria-label', `Selected ${count} of ${needed} required workers`);
    }
    updateDeployFarmQuotaBreakdown();
  }

  function scoreWorkerCloseness(flow, worker) {
    const needed = [].concat(flow?.skills || [], flow?.workType || []);
    let skill = workerMeetsSkillRequest(worker, flow) ? 1 : 0;
    if (!needed.filter(Boolean).length) skill = 0.5;
    const wanted = Number(flow?.experienceYears) || 0;
    const have = Number(worker?.experience ?? worker?.yearsExperience) || 0;
    const experience = wanted > 0 ? Math.min(1, have / wanted) : Math.min(1, have / 10);
    const jobLoc = String(flow?.location || '').toLowerCase();
    const workerLoc = String(worker?.location || '').toLowerCase();
    let location = 0.5;
    if (jobLoc && workerLoc) {
      const city = jobLoc.split(',')[0].trim();
      if (city && workerLoc.includes(city)) location = 1;
      else if (jobLoc.split(/[\s,]+/).filter((t) => t.length > 3).some((t) => workerLoc.includes(t))) location = 0.6;
      else location = 0.25;
    }
    return Math.round((0.5 * skill + 0.3 * experience + 0.2 * location) * 100);
  }

  function deployWorkerChoicesHtml(flow) {
    const sites = farmSitesOf(flow);
    const multiFarm = sites.length > 1;
    const freePool = (state.workers || []).filter((w) => workerFreeForRequest(w, flow));
    const scored = freePool.map((w) => ({
      ...w,
      closeness: scoreWorkerCloseness(flow, w),
      meets: workerMeetsSkillRequest(w, flow),
    }));
    const ordered = scored.slice().sort((a, b) => {
      const skill = (b.meets ? 1 : 0) - (a.meets ? 1 : 0);
      if (skill) return skill;
      const close = (Number(b.closeness) || 0) - (Number(a.closeness) || 0);
      if (close) return close;
      return String(a.fullName || '').localeCompare(String(b.fullName || ''));
    });
    const recommendCap = Math.max(1, requestedCrewCap(flow));
    const topClosest = ordered.slice(0, recommendCap);
    const noneFit = !ordered.length || ordered.every((w) => !w.meets);
    const farmHint = multiFarm
      ? `<p class="match-crew-note">Workers needed by job: ${sites.map((s, i) => `${escapeHtml(farmJobLabel(s, i))}: ${farmWorkersNeeded(s, flow)}`).join(' · ')}</p>`
      : '';
    const matchHint = !ordered.length
      ? `<div class="no-match-panel" style="margin-bottom:10px;"><p><strong>No available workers right now.</strong> Deployed workers stay off this list until their current job ends.</p></div>`
      : (noneFit
        ? `<div class="no-match-panel" style="margin-bottom:10px;"><p><strong>No strong skill matches right now.</strong> Closest available workers are shown as <em>recommendations</em> only — you still decide the final crew. Deployed workers are hidden.</p></div>`
        : `<p class="match-crew-note">System recommendations: up to ${recommendCap} available worker${recommendCap === 1 ? '' : 's'} matching the requested headcount (${topClosest.length} highlighted). Deployed workers are excluded. Final deployment is your manual decision.</p>`);
    const highlightIds = new Set(topClosest.map((w) => String(w.id)));
    const panelSites = sites.length ? sites : [{ id: 'farm-1', name: 'Job 1', location: flow.location || '', workersNeeded: requestedCrewCap(flow) }];
    const panels = panelSites.map((site, index) => {
      const need = farmWorkersNeeded(site, flow);
      // Show full pool for manual pick, but recommendations are capped to headcount above.
      const rows = ordered.map((w) => {
        const busy = workerBusyHint(w, flow);
        const meets = !!w.meets;
        const disabled = !isAgencyVerified() || !!busy;
        const contactBits = [w.contact, w.communityContact ? `via ${w.communityContact}` : ''].filter(Boolean).join(' · ');
        const isRecommended = highlightIds.has(String(w.id));
        let badge = '';
        if (isRecommended) {
          badge = meets
            ? '<span class="match-badge match-high is-recommendation">Recommendation · Meets skills</span>'
            : `<span class="match-badge is-recommendation">Recommendation · Closest ${w.closeness}%</span>`;
        } else if (meets) {
          badge = '<span class="match-badge match-high">Meets skills</span>';
        }
        return `<div class="deploy-worker-row ${disabled ? 'disabled' : ''}${isRecommended ? ' is-top-match' : ''}" data-farm-id="${escapeHtml(site.id)}">
          <label style="display:flex;gap:10px;align-items:flex-start;flex:1;margin:0;cursor:pointer;">
            <input type="checkbox" class="deploy-worker-check" value="${w.id}" ${disabled ? 'disabled' : ''}>
            <span style="flex:1;"><strong>${escapeHtml(w.fullName)}</strong> · ${escapeHtml(w.location)} · Available<br>
            <small>${escapeHtml(workerSkillNames(w).join(', ') || 'No skills listed')}${contactBits ? ' · ' + escapeHtml(contactBits) : ''}${busy ? ' · ' + escapeHtml(busy) : ''}</small></span>
          </label>
          <input type="hidden" class="deploy-worker-site" data-worker-id="${w.id}" value="${escapeHtml(site.id)}">
          ${badge}
        </div>`;
      }).join('') || '<p class="empty-note">No available workers for this job. Deployed workers are excluded from matching.</p>';
      const skills = Array.isArray(site.skills) ? site.skills.join(', ') : (site.role || (flow.skills || []).join(', '));
      const duration = site.duration || (site.durationWeeks ? `${site.durationWeeks} week(s)` : '');
      const label = farmJobLabel(site, index);
      return `<section class="farm-site-card" data-farm-id="${escapeHtml(site.id)}" style="margin-bottom:12px;">
        <div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start;flex-wrap:wrap;">
          <strong style="color:#0f4b2b;">${escapeHtml(label)}</strong>
          <span style="font-size:13px;font-weight:700;color:#145c2c;">Needs <span data-farm-needed-count>${need}</span> · Selected <span data-farm-selected-count>0</span></span>
        </div>
        <p style="margin:4px 0 8px;font-size:13px;color:#1c3a2b;">${escapeHtml(site.location || flow.location || '—')}${skills ? ` · ${escapeHtml(skills)}` : ''}${site.startDate ? ` · starts ${escapeHtml(formatDate(site.startDate))}` : ''}${duration ? ` · ${escapeHtml(duration)}` : ''}</p>
        ${site.notes ? `<p style="font-size:12px;color:#6f9a7c;">${escapeHtml(site.notes)}</p>` : ''}
        ${rows}
      </section>`;
    }).join('');
    return farmHint + matchHint + '<p class="match-crew-note">Pick workers in each job panel up to that job’s needed count. A worker can be on only one active job/farm.</p>' + (panels || '<p class="empty-note">No workers in pool. Add workers first.</p>');
  }

  function closeDeployModal() {
    const modal = document.getElementById('deployWorkersModal');
    if (modal) modal.style.display = 'none';
    state.activeDeployFlowId = null;
    state.workerPickMode = null;
    state.selectedWorkerIds = [];
  }

  const FIELD_TRACK_STATUSES = ['Scheduled', 'On site', 'Delayed', 'Finished'];

  function successPopup(title, text) {
    return Swal.fire({
      title,
      text,
      iconHtml: '<i class="fas fa-check"></i>',
      customClass: { icon: 'worker-created-mark' },
      confirmButtonText: 'OK',
      confirmButtonColor: '#1f7b3e',
    });
  }

  function parseDayKey(value) {
    const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return null;
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  }

  function harvestPace(start, end, onDate) {
    const startDate = parseDayKey(start);
    const endDate = parseDayKey(end);
    const day = onDate instanceof Date
      ? new Date(onDate.getFullYear(), onDate.getMonth(), onDate.getDate())
      : (parseDayKey(onDate) || new Date());
    if (!startDate || !endDate || endDate < startDate) {
      return { percent: 0, perDay: 0, total: 0, dayNumber: 0, ready: false };
    }
    const total = Math.round((endDate.getTime() - startDate.getTime()) / 86400000) + 1;
    const perDay = 100 / total;
    if (day < startDate) return { percent: 0, perDay, total, dayNumber: 0, ready: true };
    if (day > endDate) return { percent: 100, perDay, total, dayNumber: total, ready: true };
    const dayNumber = Math.round((day.getTime() - startDate.getTime()) / 86400000) + 1;
    return { percent: Math.round((dayNumber / total) * 100), perDay, total, dayNumber, ready: true };
  }

  function datesBetween(from, to) {
    const start = parseDayKey(from);
    const end = parseDayKey(to);
    if (!start || !end || end < start) return [];
    const days = [];
    const cursor = new Date(start.getTime());
    while (cursor <= end && days.length < 45) {
      days.push(localDateKey(cursor));
      cursor.setDate(cursor.getDate() + 1);
    }
    return days;
  }

  function dailyLogForWorker(worker) {
    const own = worker?.deployment?.dailyLog;
    if (Array.isArray(own) && own.length) return own;
    const flow = worker?.deployment?.flowId ? resolveRequestFlow(worker.deployment.flowId, false) : null;
    const row = (flow?.deployment?.workerTracks || []).find((item) => String(item.workerId) === String(worker.id));
    return Array.isArray(row?.dailyLog) ? row.dailyLog : [];
  }

  function deploymentWindow(worker) {
    const dep = worker?.deployment || {};
    const flow = dep.flowId ? resolveRequestFlow(dep.flowId, false) : null;
    const request = (state.requests || []).find((row) => String(row.flowId || row.id) === String(dep.flowId || ''));
    const assignment = (state.assignments || []).find((row) => String(row.requestId) === String(dep.flowId || '') || (row.workerIds || []).some((id) => String(id) === String(worker?.id || '')));
    return {
      startDate: dep.startDate || flow?.deployment?.startDate || flow?.startDate || flow?.dateNeeded || request?.startDate || request?.dateNeeded || assignment?.startDate || '',
      endDate: dep.endDate || flow?.deployment?.endDate || flow?.endDate || request?.endDate || assignment?.endDate || '',
    };
  }

  function dayKey(value) {
    const match = String(value || '').match(/^(\d{4}-\d{2}-\d{2})/);
    return match ? match[1] : '';
  }

  function harvestLookupBlock(worker) {
    const span = deploymentWindow(worker);
    if (!state.harvestRanges) state.harvestRanges = {};
    if (!state.harvestRanges[worker.id]) {
      state.harvestRanges[worker.id] = { from: dayKey(span.startDate), to: dayKey(span.endDate) };
    }
    const range = state.harvestRanges[worker.id];
    const days = datesBetween(range.from, range.to);
    const log = dailyLogForWorker(worker);
    let list = '<p class="harvest-lookup-empty">Choose From and To to see where this worker was.</p>';
    if (range.from && range.to && !days.length) {
      list = '<p class="harvest-lookup-empty">To has to be on or after From.</p>';
    } else if (days.length) {
      list = `<ul class="harvest-log">${days.map((key) => {
        const entry = log.find((item) => item.date === key);
        const where = entry?.place ? escapeHtml(entry.place) : 'No location logged';
        const note = entry?.note ? ` · ${escapeHtml(entry.note)}` : '';
        const attend = normalizeAttendance(entry?.attendance);
        const attendText = attend ? ` · ${escapeHtml(attendanceLabel(attend))}` : '';
        return `<li><span>${escapeHtml(formatDayKey(key))}</span> ${where}${note}${attendText}</li>`;
      }).join('')}</ul>`;
    }
    return `<div class="harvest-lookup">
      <div class="filter-date-range">
        <label class="filter-date-label" for="harvestFrom-${escapeHtml(worker.id)}">From</label>
        <input type="date" class="filter-date" id="harvestFrom-${escapeHtml(worker.id)}" data-harvest-role="from" data-worker-id="${escapeHtml(worker.id)}" value="${escapeHtml(range.from || '')}" aria-label="From date for ${escapeHtml(worker.fullName)}">
        <label class="filter-date-label" for="harvestTo-${escapeHtml(worker.id)}">To</label>
        <input type="date" class="filter-date" id="harvestTo-${escapeHtml(worker.id)}" data-harvest-role="to" data-worker-id="${escapeHtml(worker.id)}" value="${escapeHtml(range.to || '')}" aria-label="To date for ${escapeHtml(worker.fullName)}">
      </div>
      ${list}
    </div>`;
  }

  function localDateKey(date = new Date()) {
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${date.getFullYear()}-${month}-${day}`;
  }

  function formatDayKey(value) {
    const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return formatDate(value);
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function clampProgress(value) {
    const number = Math.round(Number(value));
    if (!Number.isFinite(number)) return 0;
    return Math.max(0, Math.min(100, number));
  }

  function latestDaily(row) {
    const log = Array.isArray(row?.dailyLog) ? row.dailyLog : [];
    return log.slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))[0] || null;
  }

  function upsertDailyLog(existing, entry) {
    const list = Array.isArray(existing) ? existing.map((item) => ({ ...item })) : [];
    const index = list.findIndex((item) => item.date === entry.date);
    if (index >= 0) list[index] = { ...list[index], ...entry };
    else list.push(entry);
    return list.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  }

  function round1(value) {
    const number = Math.round(Number(value) * 10) / 10;
    return Number.isFinite(number) ? Math.max(0, number) : 0;
  }

  function normalizeAttendance(value) {
    const raw = String(value || '').trim().toLowerCase();
    if (raw === 'present') return 'present';
    if (raw === 'absent') return 'absent';
    if (raw === 'excuse' || raw === 'excused' || raw === 'late') return 'excuse';
    return '';
  }

  function attendanceLabel(mark) {
    if (mark === 'present') return 'Present';
    if (mark === 'absent') return 'Absent';
    if (mark === 'excuse') return 'Excuse';
    return 'Not marked';
  }

  function jobAttendanceBounds(flow) {
    const start = String(flow?.startDate || flow?.dateNeeded || '').slice(0, 10);
    const end = String(flow?.endDate || flow?.deployment?.endDate || start).slice(0, 10);
    return { start, end: end || start };
  }

  function attendanceDateForFlow(flow) {
    const { start, end } = jobAttendanceBounds(flow);
    const today = localDateKey();
    if (start && end) {
      if (today >= start && today <= end) return today;
      if (today < start) return start;
      return end;
    }
    return today;
  }

  function attendanceMarkForDate(worker, track, date) {
    const day = String(date || localDateKey()).slice(0, 10);
    if (worker?.workAttendance?.date === day) {
      const mark = normalizeAttendance(worker.workAttendance.mark);
      if (mark) return mark;
    }
    if (worker?.deployment?.attendance?.date === day) {
      const mark = normalizeAttendance(worker.deployment.attendance.mark);
      if (mark) return mark;
    }
    if (track?.attendanceDate === day) {
      const mark = normalizeAttendance(track.attendance);
      if (mark) return mark;
    }
    return attendanceFromLog(track?.dailyLog, day)
      || attendanceFromLog(worker?.deployment?.dailyLog, day)
      || attendanceFromLog(dailyLogForWorker(worker), day);
  }

  function requestAttendanceSummaryHtml(record) {
    const flow = resolveRequestFlow(record?.flowId || record?.id, false);
    if (!flowHasCrew(flow)) return '<span class="work-note">No crew yet</span>';
    const day = attendanceDateForFlow(flow);
    const tracks = Array.isArray(flow?.deployment?.workerTracks) ? flow.deployment.workerTracks : [];
    const ids = new Set((flow?.deployment?.workerIds || []).map(String).filter(Boolean));
    tracks.forEach((row) => { if (row?.workerId) ids.add(String(row.workerId)); });
    let present = 0;
    let absent = 0;
    let excuse = 0;
    let unmarked = 0;
    ids.forEach((id) => {
      const worker = findWorkerById(id);
      const track = tracks.find((row) => String(row.workerId) === String(id)) || null;
      const mark = attendanceMarkForDate(worker, track, day);
      if (mark === 'present') present += 1;
      else if (mark === 'absent') absent += 1;
      else if (mark === 'excuse') excuse += 1;
      else unmarked += 1;
    });
    const total = ids.size;
    const marked = total - unmarked;
    if (!marked) {
      return `<span class="work-note">Not marked</span><div style="font-size:11px;color:#6f9a7c;margin-top:4px;">${escapeHtml(formatDate(day))} · 0/${total} marked</div>`;
    }
    return `<div style="display:flex;flex-wrap:wrap;gap:4px;">
      ${present ? `<span class="work-pill attend-present">${present} Present</span>` : ''}
      ${absent ? `<span class="work-pill attend-absent">${absent} Absent</span>` : ''}
      ${excuse ? `<span class="work-pill attend-excuse">${excuse} Excuse</span>` : ''}
      ${unmarked ? `<span class="work-note">${unmarked} Not marked</span>` : ''}
    </div><div style="font-size:11px;color:#6f9a7c;margin-top:4px;">${escapeHtml(formatDate(day))}</div>`;
  }

  function trackLooksUnavailable(track) {
    const blob = `${track?.availability || ''} ${track?.status || ''} ${track?.unavailableReason || ''}`.toLowerCase();
    return /unavailable|called away|called-away/.test(blob);
  }

  function trackLooksCompleted(track) {
    const status = String(track?.status || '').toLowerCase();
    const availability = String(track?.availability || '').toLowerCase();
    return status === 'finished' || status === 'completed' || availability === 'completed';
  }

  function workerTrack(worker, flow) {
    const tracks = flow?.deployment?.workerTracks || [];
    return tracks.find((row) => String(row?.workerId) === String(worker?.id || '')) || null;
  }

  function workMonitorStatus(worker, flow, track) {
    const bucket = worker ? workerStatusBucket(worker) : '';
    if (bucket === 'Inactive' || /inactive/i.test(String(track?.availability || ''))) return 'Inactive';
    if (bucket === 'Unavailable' || trackLooksUnavailable(track)) return 'Unavailable';
    const linked = flow || (worker?.deployment?.flowId ? resolveRequestFlow(worker.deployment.flowId, false) : null);
    const row = track || workerTrack(worker, linked);
    if (!track && trackLooksUnavailable(row)) return 'Unavailable';
    if (flowIsCompleted(linked) || trackLooksCompleted(row)) return 'Completed';
    const status = String(linked?.flowStatus || '');
    if (status === 'job_in_progress' || status === 'extension_pending') return 'In progress';
    if (linked && flowHasCrew(linked) && (status === 'workers_deployed' || flowCrewIsActive(linked))) return 'Deployed';
    if (linked && (flowHasCrew(linked) || worker?.deployment?.flowId) && !flowIsDeployed(linked)) return 'Pending';
    return '';
  }

  function attendanceFromLog(log, today) {
    const entry = (Array.isArray(log) ? log : []).find((item) => item && item.date === today);
    return normalizeAttendance(entry?.attendance);
  }

  function storedAttendance(worker, track, date) {
    return attendanceMarkForDate(worker, track, date || attendanceDateForFlow(
      worker?.deployment?.flowId ? resolveRequestFlow(worker.deployment.flowId, false) : null
    ));
  }

  function shownAttendance(worker, track, date) {
    return storedAttendance(worker, track, date) || '';
  }

  function workPill(label) {
    const key = String(label || 'pending').toLowerCase().replace(/\s+/g, '-');
    return `<span class="work-pill work-pill-${key}">${escapeHtml(label)}</span>`;
  }

  function attendancePill(mark) {
    if (!mark) return '<span class="work-note">Not marked</span>';
    return `<span class="work-pill attend-${mark}">${escapeHtml(attendanceLabel(mark))}</span>`;
  }

  function attendanceReadonly(worker, track, status, flow) {
    const onJob = !!status && status !== 'Inactive';
    if (!onJob) return '<p class="harvest-cap">Attendance appears after this worker is deployed.</p>';
    const linked = flow || (worker?.deployment?.flowId ? resolveRequestFlow(worker.deployment.flowId, false) : null);
    const day = attendanceDateForFlow(linked);
    const mark = shownAttendance(worker, track, day);
    return `<div class="attendance-row"><span>${escapeHtml(formatDate(day))}</span>${attendancePill(mark)}</div><p class="work-note">Marked by the client on Assigned Workers (within job start–end dates).</p>`;
  }

  function monitorNote(worker, track) {
    const note = String(track?.note || worker?.deployment?.fieldNote || worker?.unavailableReason || '').trim();
    if (!note || /^\d+\s*%/.test(note)) return '';
    return note;
  }

  function workStatusPanel(worker) {
    const flow = worker?.deployment?.flowId ? resolveRequestFlow(worker.deployment.flowId, false) : null;
    const track = workerTrack(worker, flow);
    const named = workMonitorStatus(worker, flow, track);
    const label = named || workerStatusBucket(worker);
    const note = monitorNote(worker, track);
    return `<div class="work-monitor">
      <div class="work-monitor-head"><span>Work status</span>${workPill(label)}</div>
      ${attendanceReadonly(worker, track, named)}
      ${note ? `<p class="work-note">${escapeHtml(note)}</p>` : ''}
    </div>`;
  }

  function deploymentSummaryCounts() {
    const Flow = flowApi();
    const flows = Flow?.getFlowsForAgency ? Flow.getFlowsForAgency(getAgencyDisplayName(), getAgencyId()) : [];
    const deployedIds = new Set();
    let active = 0;
    let completed = 0;
    (flows || []).forEach((flow) => {
      const status = String(flow?.flowStatus || '');
      if (status === 'job_in_progress') active += 1;
      if (status === 'job_completed' || status === 'rated_archived') completed += 1;
      if (!['workers_deployed', 'job_in_progress', 'extension_pending'].includes(status)) return;
      const ids = Array.isArray(flow?.deployment?.workerIds) ? flow.deployment.workerIds : [];
      const tracks = Array.isArray(flow?.deployment?.workerTracks) ? flow.deployment.workerTracks : [];
      const crew = new Set(ids.map((id) => String(id)).filter(Boolean));
      tracks.forEach((row) => {
        const id = String(row?.workerId || '');
        if (id) crew.add(id);
      });
      if (!crew.size) return;
      crew.forEach((id) => deployedIds.add(id));
    });
    return { deployed: deployedIds.size, active, completed };
  }

  function paintDeploymentSummary() {
    const counts = deploymentSummaryCounts();
    document.querySelectorAll('[data-deploy-count="deployed"]').forEach((el) => { el.textContent = String(counts.deployed); });
    document.querySelectorAll('[data-deploy-count="active"]').forEach((el) => { el.textContent = String(counts.active); });
    document.querySelectorAll('[data-deploy-count="completed"]').forEach((el) => { el.textContent = String(counts.completed); });
  }

  function setTodayAttendance() {
    Swal.fire({
      icon: 'info',
      title: 'Client marks attendance',
      text: 'Attendance is marked by the client on Assigned Workers. Open Worker Management → Today’s attendance to view it.',
      confirmButtonColor: '#1f7b3e',
    });
  }

  function collectTodayAttendanceRows() {
    const Flow = flowApi();
    const flows = Flow?.getFlowsForAgency ? Flow.getFlowsForAgency(getAgencyDisplayName(), getAgencyId()) : [];
    const rows = [];
    (flows || []).forEach((flow) => {
      const status = String(flow?.flowStatus || '');
      if (!['workers_deployed', 'job_in_progress', 'extension_pending'].includes(status)) return;
      const day = attendanceDateForFlow(flow);
      const tracks = ensureWorkerTracks(flow);
      const ids = new Set((flow.deployment?.workerIds || []).map(String).filter(Boolean));
      tracks.forEach((track) => {
        const id = String(track?.workerId || '');
        if (id) ids.add(id);
      });
      ids.forEach((id) => {
        const worker = findWorkerById(id);
        const track = tracks.find((row) => String(row.workerId) === String(id)) || null;
        rows.push({
          workerId: id,
          name: worker?.fullName || track?.name || id,
          jobTitle: flow.jobTitle || 'Job',
          clientName: flow.clientName || 'Client',
          farm: track?.siteName || track?.place || flow.location || '',
          mark: shownAttendance(worker, track, day),
          date: day,
          flowId: flow.id,
        });
      });
    });
    return rows.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  }

  function syncAttendanceBoardOpen() {
    const board = document.getElementById('agencyAttendanceBoard');
    const toggle = document.getElementById('agencyAttendanceToggle');
    const panel = document.getElementById('agencyAttendancePanel');
    const open = !!state.attendanceBoardOpen;
    if (board) board.classList.toggle('is-open', open);
    if (toggle) toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (panel) panel.hidden = !open;
  }

  function toggleAttendanceBoard() {
    state.attendanceBoardOpen = !state.attendanceBoardOpen;
    syncAttendanceBoardOpen();
  }

  function renderAttendanceBoard() {
    const list = document.getElementById('agencyAttendanceList');
    const dateEl = document.getElementById('agencyAttendanceDate');
    const rows = collectTodayAttendanceRows();
    if (dateEl) {
      const dates = [...new Set(rows.map((row) => row.date).filter(Boolean))];
      const dateLabel = dates.length === 1 ? dates[0] : (dates.length ? 'By job date' : localDateKey());
      dateEl.textContent = rows.length ? `${rows.length} · ${dateLabel}` : dateLabel;
    }
    syncAttendanceBoardOpen();
    if (!list) return;
    if (!rows.length) {
      list.innerHTML = '<p class="empty-note">No deployed workers yet. After you deploy a crew, client attendance shows here.</p>';
      return;
    }
    list.innerHTML = `<div class="attendance-board-list">${rows.map((row) => `
      <div class="attendance-board-row">
        <div>
          <strong>${escapeHtml(row.name)}</strong>
          <div class="attendance-board-meta">${escapeHtml(row.jobTitle)} · ${escapeHtml(row.clientName)} · ${escapeHtml(formatDate(row.date))}</div>
        </div>
        <div class="attendance-board-meta">${escapeHtml(row.farm || '—')}</div>
        <div>${attendancePill(row.mark)}</div>
      </div>`).join('')}</div>`;
  }

  function ensureWorkerTracks(flow) {
    if (!flow || !flow.deployment) return [];
    if (!Array.isArray(flow.deployment.workerTracks)) flow.deployment.workerTracks = [];
    (flow.deployment.workerIds || []).forEach((id) => {
      if (flow.deployment.workerTracks.some((row) => String(row.workerId) === String(id))) return;
      const worker = state.workers.find((item) => String(item.id) === String(id));
      flow.deployment.workerTracks.push({
        workerId: id,
        name: worker?.fullName || id,
        status: worker?.deployment?.fieldStatus || 'Scheduled',
        note: worker?.deployment?.fieldNote || '',
        place: worker?.deployment?.place || '',
        progress: worker?.deployment?.progress || 0,
        scheduleMark: worker?.deployment?.scheduleMark || '',
        dailyLog: Array.isArray(worker?.deployment?.dailyLog) ? worker.deployment.dailyLog : [],
        attendance: worker?.workAttendance?.mark || worker?.deployment?.attendance?.mark || '',
        attendanceDate: worker?.workAttendance?.date || worker?.deployment?.attendance?.date || '',
        updatedAt: worker?.deployment?.fieldUpdatedAt || '',
      });
    });
    return flow.deployment.workerTracks;
  }

  function saveWorkerTracks(flow, tracks) {
    if (!flow?.deployment) return;
    const now = new Date().toISOString();
    flow.deployment.workerTracks = tracks.map((row) => ({
      workerId: row.workerId,
      name: row.name,
      status: FIELD_TRACK_STATUSES.includes(row.status) ? row.status : 'Scheduled',
      note: row.note || '',
      place: row.place || '',
      progress: clampProgress(row.progress),
      scheduleMark: ['On time', 'Delayed', 'Late'].includes(row.scheduleMark) ? row.scheduleMark : (row.scheduleMark || ''),
      dailyLog: Array.isArray(row.dailyLog) ? row.dailyLog : [],
      updatedAt: now,
      availability: row.availability || '',
      unavailableReason: row.unavailableReason || '',
      availabilityUpdatedAt: row.availabilityUpdatedAt || '',
      attendance: normalizeAttendance(row.attendance),
      attendanceDate: row.attendanceDate || '',
    }));
    flow.deployment.workerTracks.forEach((row) => {
      const worker = state.workers.find((item) => String(item.id) === String(row.workerId));
      if (!worker) return;
      worker.deployment = worker.deployment || {};
      worker.deployment.fieldStatus = row.status;
      worker.deployment.fieldNote = row.note;
      worker.deployment.place = row.place;
      worker.deployment.progress = row.progress;
      worker.deployment.scheduleMark = row.scheduleMark || worker.deployment.scheduleMark || '';
      worker.deployment.dailyLog = row.dailyLog;
      worker.deployment.fieldUpdatedAt = now;
      worker.deployment.flowId = flow.id;
      if (row.attendance && row.attendanceDate) {
        worker.workAttendance = { date: row.attendanceDate, mark: row.attendance };
        worker.deployment.attendance = worker.workAttendance;
      }
    });
    flowApi()?.upsertFlow(flow);
    persistAll();
    syncRequestsFromFlow();
    renderAll();
    const N = notifyApi();
    if (N) {
      N.notifyMatch('client', resolveClientRecipientId(flow), 'Crew location', `${getAgencyDisplayName()} logged where the crew worked on "${flow.jobTitle}".`, flow.jobId);
    }
  }

  function promptScheduleMark(workerId) {
    const worker = state.workers.find((item) => String(item.id) === String(workerId));
    const flow = worker?.deployment?.flowId ? resolveRequestFlow(worker.deployment.flowId, true) : null;
    if (!worker?.deployment || !flow?.deployment) {
      Swal.fire('Not deployed', 'This worker is not on a client job yet.', 'info');
      return;
    }
    const current = ['On time', 'Delayed', 'Late'].includes(worker.deployment.scheduleMark)
      ? worker.deployment.scheduleMark
      : 'On time';
    const choices = [
      ['On time', 'Arrived as planned'],
      ['Delayed', 'Running behind the plan'],
      ['Late', 'Missed the start time'],
    ];
    Swal.fire({
      title: worker.fullName,
      html: `<p class="schedule-lead">How is their schedule?</p><div class="schedule-choices" role="radiogroup">${choices.map(([label, hint]) => `<button type="button" class="schedule-choice${label === current ? ' is-on' : ''}" data-schedule="${label}"><span class="schedule-dot" aria-hidden="true"></span><span class="schedule-copy"><strong>${label}</strong><small>${hint}</small></span></button>`).join('')}</div>`,
      showCancelButton: true,
      confirmButtonText: 'Save',
      cancelButtonText: 'Cancel',
      buttonsStyling: false,
      customClass: {
        popup: 'schedule-sheet',
        title: 'schedule-sheet-title',
        htmlContainer: 'schedule-sheet-body',
        actions: 'schedule-sheet-actions',
        confirmButton: 'schedule-sheet-save',
        cancelButton: 'schedule-sheet-cancel',
      },
      didOpen: (popup) => {
        popup.querySelectorAll('[data-schedule]').forEach((button) => {
          button.addEventListener('click', () => {
            popup.querySelectorAll('[data-schedule]').forEach((item) => item.classList.remove('is-on'));
            button.classList.add('is-on');
          });
        });
      },
      preConfirm: () => document.querySelector('.schedule-sheet [data-schedule].is-on')?.getAttribute('data-schedule') || current,
    }).then((res) => {
      if (!res.isConfirmed || !res.value) return;
      const tracks = ensureWorkerTracks(flow).map((row) => (
        String(row.workerId) === String(workerId) ? { ...row, scheduleMark: res.value } : row
      ));
      saveWorkerTracks(flow, tracks);
      successPopup('Schedule saved', `${worker.fullName} is marked ${res.value}.`);
    });
  }

  function openWorkerTracking(flow, title) {
    if (!flow?.deployment) {
      return Swal.fire('Not deployed', 'Deploy workers on this job before tracking them.', 'info');
    }
    const tracks = ensureWorkerTracks(flow);
    if (!tracks.length) {
      return Swal.fire('No workers', 'This job has no deployed workers to track.', 'info');
    }
    const today = localDateKey();
    const options = (current) => FIELD_TRACK_STATUSES.map((status) => (
      `<option value="${status}"${status === current ? ' selected' : ''}>${status}</option>`
    )).join('');
    Swal.fire({
      title: title || 'Where they worked',
      html: `<div class="track-crew">
        <p class="track-crew-lead">${escapeHtml(flow.clientName || '')} · ${escapeHtml(flow.jobTitle || '')}. Record where the crew worked today.</p>
        ${tracks.map((row) => {
          const todayEntry = (Array.isArray(row.dailyLog) ? row.dailyLog : []).find((item) => item.date === today);
          const older = (Array.isArray(row.dailyLog) ? row.dailyLog : [])
            .filter((item) => item.date && item.date !== today)
            .sort((a, b) => String(b.date).localeCompare(String(a.date)))
            .slice(0, 4);
          return `<div class="track-crew-card">
          <div class="track-crew-row">
            <strong>${escapeHtml(row.name || row.workerId)}</strong>
            <select data-track-status="${escapeHtml(row.workerId)}" aria-label="Status for ${escapeHtml(row.name || '')}">${options(row.status || 'Scheduled')}</select>
          </div>
          <input class="track-crew-note" data-track-place="${escapeHtml(row.workerId)}" placeholder="Where they worked today" value="${escapeHtml(todayEntry?.place || '')}">
          <input class="track-crew-note" data-track-note="${escapeHtml(row.workerId)}" placeholder="What they finished today" value="${escapeHtml(todayEntry?.note || '')}">
          ${older.length ? `<ul class="harvest-log">${older.map((item) => `<li><span>${escapeHtml(formatDayKey(item.date))}</span> ${escapeHtml(item.place || 'Location not added')}${item.note ? ` · ${escapeHtml(item.note)}` : ''}</li>`).join('')}</ul>` : ''}
        </div>`;
        }).join('')}
      </div>`,
      showCancelButton: true,
      confirmButtonText: 'Save today',
      confirmButtonColor: '#1f7b3e',
      width: 560,
      preConfirm: () => tracks.map((row) => {
        const place = document.querySelector(`[data-track-place="${row.workerId}"]`)?.value?.trim() || '';
        const note = document.querySelector(`[data-track-note="${row.workerId}"]`)?.value?.trim() || '';
        return {
          ...row,
          status: document.querySelector(`[data-track-status="${row.workerId}"]`)?.value || 'Scheduled',
          note,
          place,
          progress: clampProgress(row.progress),
          dailyLog: upsertDailyLog(row.dailyLog, {
            date: today,
            place,
            progress: clampProgress(row.progress),
            note,
            at: new Date().toISOString(),
          }),
        };
      }),
    }).then((res) => {
      if (!res.isConfirmed || !res.value) return;
      saveWorkerTracks(flow, res.value);
      successPopup('Location saved', 'The client can see where the crew worked today.');
    });
  }

  function confirmMatchWorkers() {
    if (!isAgencyVerified()) return Swal.fire('Limited', 'Available after agency verification.', 'info');
    const flow = resolveRequestFlow(state.activeDeployFlowId, true);
    if (!flow) return Swal.fire('Select request', 'Choose an approved client request first.', 'warning');
    const ids = [...document.querySelectorAll('.deploy-worker-check:checked')].map((c) => c.value);
    if (!ids.length) return Swal.fire('Select workers', 'Choose at least one worker to assign.', 'warning');
    const cap = requestedCrewCap(flow);
    if (ids.length > cap) {
      return Swal.fire('Worker limit', `This client asked for ${cap} ${cap === 1 ? 'worker' : 'workers'}. Uncheck the extra names.`, 'info');
    }
    const win = jobWindowForFlow(flow);
    const hits = collectWorkerConflicts(ids, win.start, win.end, flow);
    if (hits.length) {
      return Swal.fire('Schedule conflict', `${formatConflictList(hits)}\n\nChoose other workers or wait until the overlapping job ends.`, 'warning');
    }
    let asg = state.assignments.find((a) => a.requestId === flow.id || a.requestId === flow.jobId);
    if (!asg) {
      asg = {
        id: 'ASG-' + Date.now(),
        requestId: flow.id,
        clientName: flow.clientName,
        jobTitle: flow.jobTitle,
        assignedCount: ids.length,
        workerIds: ids,
        location: flow.location,
        startDate: flow.startDate || flow.dateNeeded,
        endDate: flow.startDate || flow.dateNeeded,
        status: 'Pending Assignment',
      };
      state.assignments.unshift(asg);
    } else {
      asg.workerIds = [...new Set([...(asg.workerIds || []), ...ids])];
      asg.assignedCount = asg.workerIds.length;
      asg.status = 'Pending Assignment';
    }
    flow.workersMatched = true;
    flowApi()?.upsertFlow(flow);
    const req = state.requests.find((r) => (r.flowId || r.id) === flow.id || r.id === flow.jobId);
    if (req) req.status = 'Workers Assigned';
    state.selectedWorkerIds = [];
    persistAll();
    closeDeployModal();
    closeRequestDetailModal();
    renderAll();
    const N = notifyApi();
    const clientId = resolveClientRecipientId(flow);
    if (N) {
      N.notifyMatch('client', clientId, 'Workers matched', `${getAgencyDisplayName()} matched ${ids.length} worker(s) to "${flow.jobTitle}".`, flow.jobId);
      N.notifyMatch('agency', resolveAgencyRecipientId(), 'Workers assigned', `${ids.length} worker(s) assigned to "${flow.jobTitle}". Deploy them next.`, flow.jobId);
    }
    successPopup('Workers assigned', `${ids.length} worker(s) assigned to ${flow.jobTitle}.`);
  }

  function confirmDeployWorkers(chosenIds) {
    if (state.workerPickMode === 'match') {
      confirmMatchWorkers();
      return;
    }
    const Flow = flowApi();
    const flowId = state.activeDeployFlowId;
    const flow = resolveRequestFlow(flowId, true);
    if (!flow || !Flow) return;
    const checkedBoxes = [...document.querySelectorAll('#deployWorkersList .deploy-worker-check:checked')];
    const ids = Array.isArray(chosenIds) && chosenIds.length
      ? chosenIds
      : checkedBoxes.map((c) => c.value);
    if (!ids.length) return Swal.fire('Select workers', 'Choose at least one worker to assign.', 'warning');
    if (new Set(ids.map(String)).size !== ids.length) {
      return Swal.fire('One farm at a time', 'A worker cannot be on two active farms at once.', 'warning');
    }
    const adding = state.workerPickMode === 'add';
    const priorIds = (flow.deployment?.workerIds || []).map(String);
    const freshIds = adding ? ids.filter((id) => !priorIds.includes(String(id))) : ids;
    const nextCount = adding ? activeAssignedCount(flow) + freshIds.length : ids.length;
    const cap = requestedCrewCap(flow);
    if (nextCount > cap) {
      return Swal.fire('Worker limit', `This client asked for ${cap} ${cap === 1 ? 'worker' : 'workers'}. You cannot select more than that.`, 'info');
    }

    const sites = farmSitesOf(flow);
    const siteByWorker = {};
    const countsBySite = {};
    let missingFarm = false;
    ids.forEach((wid) => {
      const box = checkedBoxes.find((el) => String(el.value) === String(wid));
      const panelId = box?.closest('[data-farm-id]')?.getAttribute('data-farm-id');
      const select = [...document.querySelectorAll('.deploy-worker-site')].find((el) => {
        if (String(el.getAttribute('data-worker-id')) !== String(wid)) return false;
        if (!panelId) return true;
        return el.closest('[data-farm-id]')?.getAttribute('data-farm-id') === panelId;
      });
      const siteId = panelId || select?.value || (sites.length === 1 ? sites[0].id : '');
      if (sites.length > 1 && !siteId) missingFarm = true;
      siteByWorker[String(wid)] = siteId || null;
      if (siteId) countsBySite[siteId] = (countsBySite[siteId] || 0) + 1;
    });
    if (missingFarm) {
      return Swal.fire('Assign farms', 'This request has multiple farms. Choose which farm each selected worker is assigned to.', 'warning');
    }
    for (const site of sites) {
      const quota = Number(site.workersNeeded) || 0;
      const assigned = countsBySite[site.id] || 0;
      if (quota > 0 && assigned > quota) {
        return Swal.fire(
          'Farm quota',
          `“${site.name || 'Farm'}” only needs ${quota} worker${quota === 1 ? '' : 's'}. You selected ${assigned}.`,
          'info'
        );
      }
    }
    const alreadyOut = ids.map((id) => findWorkerById(id)).filter((worker) => {
      if (!worker) return true;
      if (!workerFreeForRequest(worker, flow)) return true;
      const bucket = workerStatusBucket(worker);
      if (bucket === 'Deployed' || bucket === 'Inactive' || bucket === 'Unavailable') return true;
      return worker.deployment?.flowId && String(worker.deployment.flowId) !== String(flow.id);
    });
    if (alreadyOut.length) {
      const names = alreadyOut.map((worker) => worker?.fullName || worker?.id || 'Worker').join(', ');
      return Swal.fire('Already deployed', `${names} cannot be sent to another job until that job ends or their status changes.`, 'warning');
    }

    let resolvedEnd = flow.endDate || '';
    if (!resolvedEnd && flow.startDate) {
      const d = new Date(flow.startDate);
      d.setDate(d.getDate() + (flow.durationWeeks || 1) * 7);
      resolvedEnd = d.toISOString().slice(0, 10);
    }
    if (!resolvedEnd) resolvedEnd = new Date().toISOString().slice(0, 10);

    const hits = collectWorkerConflicts(ids, flow.startDate, resolvedEnd, flow);
    if (hits.length) {
      return Swal.fire('Schedule conflict', `${formatConflictList(hits)}\n\nThe same worker cannot be on two overlapping jobs. Pick substitutes or decline one of the requests.`, 'warning');
    }

    ids.forEach((wid) => {
      const w = findWorkerById(wid);
      if (w) {
        w.status = 'Deployed';
        w.is_available = false;
        w.deployment = {
          clientName: flow.clientName,
          jobTitle: flow.jobTitle,
          startDate: flow.startDate,
          endDate: resolvedEnd,
          flowId: flow.id,
          progress: clampProgress(w.progress),
          agencyContact: document.getElementById('deployContactPerson')?.value?.trim() || state.profile.repName || '',
        };
      }
    });

    const workerTracks = ids.map((wid) => {
      const worker = findWorkerById(wid);
      const siteId = siteByWorker[String(wid)] || null;
      const site = sites.find((s) => String(s.id) === String(siteId));
      return {
        workerId: wid,
        name: worker?.fullName || wid,
        status: 'Scheduled',
        note: '',
        siteId,
        siteName: site?.name || '',
        place: site?.location || flow.location || '',
        progress: clampProgress(worker?.progress),
        updatedAt: new Date().toISOString(),
      };
    });
    ids.forEach((wid) => {
      const worker = findWorkerById(wid);
      if (worker?.deployment) {
        worker.deployment.fieldStatus = 'Scheduled';
        worker.deployment.fieldNote = '';
        worker.deployment.siteId = siteByWorker[String(wid)] || null;
      }
      if (worker) publishEditedWorker(worker);
    });

    const priorStatus = flow.flowStatus;
    const priorTracks = Array.isArray(flow.deployment?.workerTracks) ? flow.deployment.workerTracks : [];
    const nextIds = adding ? [...new Set([...priorIds, ...ids.map(String)])] : ids;
    const addedTracks = (adding ? ids.filter((id) => !priorIds.includes(String(id))) : ids).map((wid) => {
      const worker = findWorkerById(wid);
      const siteId = siteByWorker[String(wid)] || null;
      const site = sites.find((s) => String(s.id) === String(siteId));
      return {
        workerId: wid,
        name: worker?.fullName || wid,
        status: 'Scheduled',
        note: '',
        siteId,
        siteName: site?.name || '',
        place: site?.location || flow.location || '',
        progress: clampProgress(worker?.progress),
        updatedAt: new Date().toISOString(),
      };
    });
    const nextTracks = adding ? priorTracks.concat(addedTracks) : workerTracks;
    const siteAssignments = sites.map((site) => ({
      siteId: site.id,
      siteName: site.name,
      location: site.location,
      workersNeeded: Number(site.workersNeeded) || 0,
      workerIds: nextTracks.filter((row) => String(row.siteId) === String(site.id)).map((row) => row.workerId),
    }));
    const keepProgress = priorStatus === Flow.FLOW.JOB_IN_PROGRESS;
    // Keep the Firebase client uid on the flow so the client portal can read this deploy.
    ensureFlowClientId(flow).then((readyFlow) => {
      const target = readyFlow || flow;
      Flow.deployWorkers(target, {
        workersAssigned: nextIds.length,
        workerIds: nextIds,
        workerTracks: nextTracks,
        siteAssignments,
        startDate: target.startDate,
        endDate: resolvedEnd,
        agencyContactPerson: document.getElementById('deployContactPerson')?.value?.trim() || state.profile.repName,
        agencyContactPhone: document.getElementById('deployContactPhone')?.value?.trim() || state.profile.phone,
        agencyOfficeAddress: state.profile.officeAddress || '',
        agencyPayoutNotes: state.profile.payoutNotes || '',
      });
      if (keepProgress && target.contract) {
        Flow.updateJobStatus(target, 'job_in_progress');
      } else if (adding && priorStatus === Flow.FLOW.EXTENSION_PENDING) {
        Flow.setFlowStatus(target, Flow.FLOW.EXTENSION_PENDING);
      }
      state.workerPickMode = null;

      let asg = state.assignments.find((a) => a.requestId === target.id || a.requestId === target.jobId);
      if (!asg) {
        asg = { id: 'ASG-' + Date.now(), requestId: target.id, clientName: target.clientName, jobTitle: target.jobTitle, assignedCount: nextIds.length, workerIds: nextIds, location: target.location, startDate: target.startDate, endDate: resolvedEnd, status: keepProgress ? 'In Progress' : 'Deployed' };
        state.assignments.unshift(asg);
      } else {
        asg.workerIds = [...new Set([...(asg.workerIds || []).map(String), ...nextIds.map(String)])];
        asg.assignedCount = asg.workerIds.length;
        if (!keepProgress && asg.status !== 'In Progress') asg.status = 'Deployed';
      }

      persistAll();
      closeDeployModal();
      syncRequestsFromFlow();
      renderAll();
      const stillOpen = state.activeDetailFlowId || target.id;
      if (stillOpen) openRequestDetailModal(stillOpen);
      successPopup(adding ? 'Worker added' : 'Deployed', adding ? `${ids.length} more worker(s) added to this job.` : `${ids.length} worker(s) deployed. This request now says Workers deployed.`);
      const N = notifyApi();
      const clientId = resolveClientRecipientId(target);
      if (N) {
        N.notifyJob('client', clientId, 'Workers deployed', `${getAgencyDisplayName()} deployed ${ids.length} worker(s) for "${target.jobTitle}", grouped by farm.`, target.jobId);
      }
      if (typeof Flow.whenPersisted === 'function') {
        Flow.whenPersisted().then((ok) => {
          if (!ok) console.warn('Worker deploy may not have synced to the client yet. Check your connection.');
          if (typeof Flow.mirrorLaborRequestFromFlow === 'function') Flow.mirrorLaborRequestFromFlow(target);
        }).catch(() => {});
      }
    });
  }

  function readContractFile(file) {
    const maxBytes = 900 * 1024;
    if (!file) return Promise.reject(new Error('Choose a contract file to upload.'));
    const name = String(file.name || '').toLowerCase();
    const type = String(file.type || '').toLowerCase();
    const nameOk = /\.(pdf|png|jpe?g|webp)$/.test(name);
    const typeOk = !type || type === 'application/pdf' || type === 'image/png' || type === 'image/jpeg' || type === 'image/jpg' || type === 'image/webp';
    if (!nameOk || !typeOk) return Promise.reject(new Error('Upload a notarized contract as a PDF or image.'));
    if (file.size > maxBytes) return Promise.reject(new Error('File must be 900 KB or smaller.'));
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve({
        fileName: file.name,
        fileData: String(reader.result || ''),
        mimeType: file.type || '',
        size: file.size || 0,
      });
      reader.onerror = () => reject(new Error('Could not read that file.'));
      reader.readAsDataURL(file);
    });
  }

  function promptUploadContract(flowId) {
    const Flow = flowApi();
    const flow = resolveRequestFlow(flowId, true);
    if (!flow || !Flow) return Swal.fire('Error', 'Could not find this request.', 'warning');
    if (!Flow.contractUploadAllowed(flow)) {
      return Swal.fire('Not yet', 'Approve the request first. Sign the contract face to face, then upload the signed photo or PDF here.', 'info');
    }
    const replacing = !!flow.contract?.fileName;
    Swal.fire({
      title: replacing ? 'Replace signed scan' : 'Upload signed contract',
      html: `
        <div class="agreement-upload">
          <p class="agreement-upload-kicker">Face-to-face signing only</p>
          <p class="agreement-upload-note">Upload the notarized contract as a PDF or image. After it is saved, you can deploy workers to each farm.</p>
          <label class="agreement-file-btn" for="swalContractFile"><i class="fas fa-file-upload"></i> Choose photo or PDF</label>
          <input type="file" id="swalContractFile" class="agreement-file-input" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg">
          <p id="swalContractFileName" class="agreement-file-name">No file chosen</p>
          <label for="swalContractNotes">Notes</label>
          <textarea id="swalContractNotes" rows="2" placeholder="Optional note about this signed document"></textarea>
        </div>`,
      showCancelButton: true,
      showCloseButton: true,
      allowOutsideClick: true,
      confirmButtonText: 'Upload scan',
      confirmButtonColor: '#1f7b3e',
      width: 460,
      didOpen: () => {
        const input = document.getElementById('swalContractFile');
        const name = document.getElementById('swalContractFileName');
        input?.addEventListener('change', () => {
          const file = input.files && input.files[0];
          if (name) name.textContent = file ? file.name : 'No file chosen';
        });
      },
      preConfirm: () => {
        const file = document.getElementById('swalContractFile')?.files?.[0];
        return readContractFile(file).then((read) => ({
          ...read,
          contractType: 'Client-Agency Agreement',
          notes: document.getElementById('swalContractNotes')?.value?.trim() || '',
          uploadedBy: 'agency',
        })).catch((err) => {
          Swal.showValidationMessage(err.message || 'Choose a signed contract file');
        });
      },
    }).then((res) => {
      if (!res.isConfirmed) return;
      try {
        Flow.uploadContract(flow, res.value);
      } catch (err) {
        Swal.fire('Could not upload', err.message || 'Try again.', 'warning');
        return;
      }
      syncRequestsFromFlow();
      syncContractsFromRequests();
      persistAll();
      renderAll();
      const N = notifyApi();
      const clientId = resolveClientRecipientId(flow);
      if (N) {
        N.notifyJob('client', clientId, 'Contract uploaded', `${getAgencyDisplayName()} uploaded the notarized contract for "${flow.jobTitle}".`, flow.jobId);
      }
      successPopup('Uploaded', 'The notarized contract is saved. You can deploy workers to each farm now.');
    });
  }

  function yearCountLabel(value) {
    const count = Number(value) || 0;
    return `${count} ${count === 1 ? 'year' : 'years'}`;
  }

  function workerMatchesWorkDates(worker, from, to) {
    const fromDate = parseDayKey(from);
    const toDate = parseDayKey(to);
    if (toDate) toDate.setHours(23, 59, 59, 999);
    const inside = (value) => {
      const day = parseDayKey(value);
      if (!day) return false;
      if (fromDate && day < fromDate) return false;
      if (toDate && day > toDate) return false;
      return true;
    };
    if (dailyLogForWorker(worker).some((item) => inside(item.date))) return true;
    const start = parseDayKey(worker.deployment?.startDate);
    const end = parseDayKey(worker.deployment?.endDate) || start;
    if (!start) return false;
    if (fromDate && end < fromDate) return false;
    if (toDate && start > toDate) return false;
    return true;
  }

  const WORKER_PROFILE_REVIEW_DAYS = 14;
  const WORKER_PROFILE_SNOOZE_DAYS = 3;

  function workerProfileReviewKey() {
    return `farmez_worker_profile_review_${getAgencyId() || 'agency'}`;
  }

  function readWorkerProfileReviewState() {
    try {
      return JSON.parse(localStorage.getItem(workerProfileReviewKey()) || '{}') || {};
    } catch (e) {
      return {};
    }
  }

  function writeWorkerProfileReviewState(next) {
    try {
      localStorage.setItem(workerProfileReviewKey(), JSON.stringify(next || {}));
    } catch (e) { /* ignore */ }
  }

  function workerStatusCounts(workers) {
    const list = Array.isArray(workers) ? workers : (state.workers || []);
    const counts = {
      total: list.length,
      Available: 0,
      Deployed: 0,
      Unavailable: 0,
      Inactive: 0,
    };
    list.forEach((worker) => {
      const bucket = workerStatusBucket(worker);
      if (Object.prototype.hasOwnProperty.call(counts, bucket)) counts[bucket] += 1;
    });
    return counts;
  }

  function paintWorkerPoolStats(workers) {
    const counts = workerStatusCounts(workers);
    const set = (id, value) => {
      const el = document.getElementById(id);
      if (el) el.textContent = String(value);
    };
    set('workerCountTotal', counts.total);
    set('workerCountAvailable', counts.Available);
    set('workerCountDeployed', counts.Deployed);
    set('workerCountUnavailable', counts.Unavailable);
    set('workerCountInactive', counts.Inactive);
    set('workerFilterCountAll', counts.total);
    set('workerFilterCountAvailable', counts.Available);
    set('workerFilterCountDeployed', counts.Deployed);
    set('workerFilterCountUnavailable', counts.Unavailable);
    set('workerFilterCountInactive', counts.Inactive);
    return counts;
  }

  function workerProfileReviewDue(stateData) {
    const now = Date.now();
    const snoozeUntil = Date.parse(stateData?.snoozeUntil || '');
    if (Number.isFinite(snoozeUntil) && snoozeUntil > now) return false;
    const lastReviewed = Date.parse(stateData?.lastReviewedAt || '');
    if (!Number.isFinite(lastReviewed)) return true;
    const elapsedDays = (now - lastReviewed) / 86400000;
    return elapsedDays >= WORKER_PROFILE_REVIEW_DAYS;
  }

  function paintWorkerProfileReminder() {
    const banner = document.getElementById('workerProfileReminder');
    if (!banner) return;
    const due = workerProfileReviewDue(readWorkerProfileReviewState());
    banner.hidden = !due || !(state.workers || []).length;
  }

  function pushWorkerProfileReviewNotification(force) {
    const N = notifyApi();
    if (!N?.notifyJob) return;
    const review = readWorkerProfileReviewState();
    if (!force && !workerProfileReviewDue(review)) return;
    const lastPushed = Date.parse(review.lastNotifiedAt || '');
    if (!force && Number.isFinite(lastPushed) && (Date.now() - lastPushed) < WORKER_PROFILE_SNOOZE_DAYS * 86400000) return;
    N.notifyJob(
      'agency',
      resolveAgencyRecipientId(),
      'Review worker profiles',
      'Please review and update your workers’ skills, contact details, experience, and status so matching uses current data.',
      'worker-profile-review'
    );
    writeWorkerProfileReviewState({
      ...review,
      lastNotifiedAt: new Date().toISOString(),
    });
  }

  function markWorkerProfilesReviewed() {
    const review = readWorkerProfileReviewState();
    writeWorkerProfileReviewState({
      ...review,
      lastReviewedAt: new Date().toISOString(),
      snoozeUntil: null,
    });
    paintWorkerProfileReminder();
    successPopup('Profiles marked reviewed', 'Thanks. FarmEZ will remind you again in about two weeks so matching stays accurate.');
  }

  function snoozeWorkerProfileReminder() {
    const review = readWorkerProfileReviewState();
    const until = new Date(Date.now() + WORKER_PROFILE_SNOOZE_DAYS * 86400000).toISOString();
    writeWorkerProfileReviewState({
      ...review,
      snoozeUntil: until,
    });
    paintWorkerProfileReminder();
  }

  function renderWorkerPool() {
    mountTabFilters();
    const tbody = document.getElementById('workerPoolBody');
    if (!tbody) return;
    syncRosterFromFlows();
    releaseWorkersNotYetDeployed();
    syncRosterFromFlows();
    state.workers = (state.workers || []).map(normalizeWorkerRecord).filter(Boolean);
    state.workers.forEach((worker) => {
      worker.status = workerStatusBucket(worker);
      if (!workerIsOnDeployedJob(worker)) return;
      const span = deploymentWindow(worker);
      if (!worker.deployment) return;
      if (!worker.deployment.startDate && span.startDate) worker.deployment.startDate = span.startDate;
      if (!worker.deployment.endDate && span.endDate) worker.deployment.endDate = span.endDate;
    });
    paintWorkerPoolStats(state.workers);
    paintWorkerProfileReminder();
    pushWorkerProfileReviewNotification(false);
    renderAttendanceBoard();
    let rows = state.workers.slice();
    if (state.workerStatusFilter && state.workerStatusFilter !== 'all') {
      rows = rows.filter((w) => workerStatusBucket(w) === state.workerStatusFilter);
    }
    rows = applyTabFilters(rows, 'workerPool', (w) => w.createdAt || '', (w) => w.fullName, { skipDates: true });
    const range = getTabFilter('workerPool');
    const rangeFrom = document.getElementById('workerPoolFilterDateFrom')?.value || range.from || '';
    const rangeTo = document.getElementById('workerPoolFilterDateTo')?.value || range.to || '';
    if (rangeFrom || rangeTo) {
      rows = rows.filter((worker) => workerMatchesWorkDates(worker, rangeFrom, rangeTo));
    }
    const emptyMsg = !state.workers.length
      ? 'No workers yet.'
      : 'No workers match this filter.';
    tbody.innerHTML = rows.map((w) => {
      const dep = w.deployment;
      const span = dep ? deploymentWindow(w) : { startDate: '', endDate: '' };
      const flow = dep?.flowId ? resolveRequestFlow(dep.flowId, false) : null;
      const track = workerTrack(w, flow);
      const depHtml = dep
        ? `${escapeHtml(dep.jobTitle || 'Job')} · ${escapeHtml(dep.clientName || '')}<br><small>${formatDate(span.startDate)} – ${formatDate(span.endDate)}</small>${dep.fieldStatus ? `<br><span class="field-status">${escapeHtml(dep.fieldStatus)}</span>` : ''}${dep.scheduleMark ? ` <span class="field-status">${escapeHtml(dep.scheduleMark)}</span>` : ''}`
        : ((w.status === 'Unavailable' || w.status === 'Inactive') && w.unavailableReason ? `<small>${escapeHtml(w.unavailableReason)}</small>` : '—');
      return `
      <tr>
        <td>${escapeHtml(w.id)}</td><td>${escapeHtml(w.fullName)}</td>
        <td>${escapeHtml(w.gender || '—')}</td>
        <td class="worker-phone">${escapeHtml(phDisplayNumber(w.contact))}</td>
        <td>${escapeHtml((w.skills || []).slice(0, 3).join(', '))}${(w.skills || []).length > 3 ? '…' : ''}</td>
        <td>${yearCountLabel(w.experience)}</td>
        <td class="pool-status"><span class="pool-status-stack"><span class="status-badge ${statusClass(w.status)}">${escapeHtml(w.status)}</span>${(w.status === 'Unavailable' || w.status === 'Inactive') && w.unavailableReason ? `<span class="pool-status-reason">${escapeHtml(w.unavailableReason)}</span>` : ''}</span></td>
        <td>${depHtml}</td>
        <td>${dep ? attendancePill(shownAttendance(w, track)) : '—'}</td>
      </tr>
      <tr class="worker-status-space">
        <td colspan="9">
          <div class="worker-progress-panel">
            ${workStatusPanel(w)}
            <div class="worker-status-bar">
              ${dep ? `<button type="button" class="btn-outline-sm" data-action="set-schedule" data-id="${w.id}">Schedule</button>` : ''}
              <button type="button" class="btn-outline-sm" data-action="edit-worker" data-id="${escapeHtml(w.id)}">Edit profile</button>
              <button type="button" class="btn-outline-sm worker-status-end" data-action="set-worker-status" data-id="${escapeHtml(w.id)}">Change status</button>
            </div>
          </div>
        </td>
      </tr>`;
    }).join('') || `<tr><td colspan="9" class="empty-cell">${emptyMsg}</td></tr>`;
  }

  function renderAssignments() {
    mountTabFilters();
    const tbody = document.querySelector('#assignmentsTable tbody');
    const preview = document.getElementById('dashboardAssignmentsPreview');
    const rows = applyTabFilters(state.assignments, 'assignments', (a) => a.startDate, (a) => a.clientName || a.jobTitle);
    const rowHtml = rows.map((a) => `
      <tr class="confirm-row" role="button" tabindex="0" data-action="open-progress" data-id="${escapeHtml(a.requestId || a.id)}">
        <td>${escapeHtml(a.id)}</td><td>${escapeHtml(a.clientName)}</td><td>${escapeHtml(a.jobTitle)}</td>
        <td>${a.assignedCount || (a.workerIds || []).length}</td><td>${escapeHtml(a.location)}</td>
        <td>${formatDate(a.startDate)}</td><td>${formatDate(a.endDate)}</td>
        <td><span class="status-badge ${statusClass(a.status)}">${escapeHtml(a.status)}</span></td>
        <td>
          <span class="row-icons">${contractIcon('open-progress', 'fa-eye', 'Open progress', `data-id="${escapeHtml(a.requestId || a.id)}"`)}${contractIcon('add-worker', 'fa-user-plus', 'Add worker', `data-id="${escapeHtml(a.requestId || a.id)}"`, 'btn-accept')}</span>
        </td>
      </tr>`).join('');
    if (tbody) tbody.innerHTML = rowHtml || '<tr><td colspan="9" class="empty-cell">No assignments match your search.</td></tr>';
    if (preview) {
      preview.innerHTML = state.assignments.slice(0, 5).map((a) => `
        <tr class="confirm-row" role="button" tabindex="0" data-action="open-progress" data-id="${escapeHtml(a.requestId || a.id)}">
          <td><strong>${escapeHtml(a.jobTitle)}</strong></td>
          <td>${escapeHtml(a.clientName)}</td>
          <td>${a.assignedCount || (a.workerIds || []).length}</td>
          <td>${escapeHtml(a.location)}</td>
          <td><span class="status-badge ${statusClass(a.status)}">${escapeHtml(a.status)}</span></td>
          <td>${formatDate(a.startDate)}</td>
          <td><span class="row-icons">${contractIcon('open-progress', 'fa-eye', 'Open progress', `data-id="${escapeHtml(a.requestId || a.id)}"`)}</span></td>
        </tr>`).join('') || '<tr><td colspan="7" class="empty-cell">No active assignments yet.</td></tr>';
    }
  }

  function pendingContractRows() {
    const Flow = flowApi();
    if (!Flow) return [];
    const listed = new Set(state.contracts.map((c) => String(c.flowId || '')));
    return state.requests.flatMap((r) => {
      const flow = Flow.getFlowById(r.flowId || r.id);
      if (!flow || flow.contract || listed.has(String(flow.id))) return [];
      if (!Flow.contractUploadAllowed(flow)) return [];
      return [{
        id: flow.id,
        flowId: flow.id,
        jobId: flow.jobId,
        clientName: flow.clientName,
        jobTitle: flow.jobTitle,
        fileName: '',
        status: 'Pending Upload',
        uploadedDate: flow.updatedAt || '',
        eSign: {},
      }];
    });
  }

  function contractUploadTargets() {
    const Flow = flowApi();
    if (!Flow) return [];
    return state.requests.filter((r) => {
      const flow = resolveRequestFlow(r.flowId || r.id, false);
      if (!flow || !Flow.contractUploadAllowed(flow)) return false;
      return !flow.contract || flow.contract.status === 'Revision Requested' || flow.flowStatus === Flow.FLOW.REVISION_REQUESTED;
    });
  }

  function openUploadContractPicker() {
    if (!isAgencyVerified()) return Swal.fire('Limited', 'Upload contracts after verification.', 'info');
    const Flow = flowApi();
    const targets = (state.requests || []).filter((r) => {
      const flow = resolveRequestFlow(r.flowId || r.id, false);
      return flow && Flow?.contractUploadAllowed?.(flow);
    });
    if (!targets.length) {
      return Swal.fire('No jobs yet', 'Approve a client request first. After face-to-face signing, upload the signed scan here.', 'info');
    }
    if (targets.length === 1) return promptUploadContract(targets[0].flowId || targets[0].id);
    Swal.fire({
      title: 'Choose a job',
      html: `<div style="display:flex;flex-direction:column;gap:8px;">${targets.map((r) => `<button type="button" class="swal-action-btn" data-flow="${escapeHtml(r.flowId || r.id)}" style="padding:10px 12px;border:1px solid #d7ebda;border-radius:8px;background:#f4faf5;cursor:pointer;text-align:left;">${escapeHtml(r.clientName)} — ${escapeHtml(r.jobTitle)}</button>`).join('')}</div>`,
      showConfirmButton: false,
      showCloseButton: true,
      didOpen: () => {
        document.querySelectorAll('.swal-action-btn').forEach((b) => {
          b.onclick = () => {
            const flowId = b.dataset.flow;
            Swal.close();
            promptUploadContract(flowId);
          };
        });
      },
    });
  }

  function contractIcon(action, icon, label, attrs, extraClass) {
    return `<button type="button" class="btn-outline-sm btn-icon${extraClass ? ' ' + extraClass : ''}" data-action="${action}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" ${attrs || ''}><i class="fas ${icon}" aria-hidden="true"></i></button>`;
  }

  function renderContracts() {
    mountTabFilters();
    const tbody = document.querySelector('#contractsTable tbody');
    if (!tbody) return;
    let list = applyTabFilters(state.contracts.concat(pendingContractRows()), 'contracts', (c) => c.uploadedDate, (c) => c.clientName || c.jobTitle);
    if (state.contractScope === 'inactive') list = list.filter(isInactiveContract);
    else list = list.filter((c) => !isInactiveContract(c));
    tbody.innerHTML = list.map((c) => `
      <tr>
        <td><strong>With ${escapeHtml(c.clientName || 'Client')}</strong></td><td>${escapeHtml(c.jobTitle)}</td>
        <td>${c.fileName ? `<i class="fas fa-file-pdf"></i> ${escapeHtml(c.fileName)}` : '—'}</td>
        <td><span class="status-badge ${statusClass(c.status)}">${escapeHtml(c.status)}</span></td>
        <td>${escapeHtml(contractUploadPartyLabel(c))}</td>
        <td>${formatDate(c.uploadedDate)}</td>
        <td>
          ${c.fileName ? contractIcon('view-contract', 'fa-eye', 'View', `data-id="${c.id}"`) : ''}
          ${contractIcon('upload-contract-row', c.fileName ? 'fa-sync-alt' : 'fa-upload', c.fileName ? 'Replace scan' : 'Upload scan', `data-id="${escapeHtml(c.flowId || c.id)}" ${!isAgencyVerified() ? 'disabled' : ''}`)}
          ${isInactiveContract(c) ? '' : contractIcon('extend-contract', 'fa-calendar-plus', 'Extend contract', `data-id="${escapeHtml(c.flowId || c.id)}"`)}
          ${['Ended', 'Ended by Parties'].includes(c.status) ? '' : contractIcon('end-arrangement', 'fa-ban', 'End arrangement', `data-id="${escapeHtml(c.flowId || c.id)}"`)}
        </td>
      </tr>`).join('') || `<tr><td colspan="7" class="empty-cell">No ${state.contractScope === 'inactive' ? 'inactive' : 'active'} client agreements.</td></tr>`;
    renderPaymentHistory();
  }

  function paymentStatusLabel(settlement) {
    const status = typeof settlement === 'string' ? settlement : settlement?.status;
    if (status === 'paid' || status === 'confirmed') return 'Verified by agency';
    if (status === 'refunded') return 'Refund recorded (manual)';
    if (status === 'rejected') return 'Verification rejected';
    if (status === 'cancelled') return 'Payment cancelled';
    if (status === 'awaiting_agency' || settlement?.instructionsSeenAt) return 'Waiting for your verification';
    if (status === 'summary') return 'Client is still reviewing';
    return 'Awaiting farm owner';
  }

  function renderPaymentHistory() {
    const body = document.querySelector('#paymentHistoryTable tbody');
    if (!body) return;
    const Flow = flowApi();
    const flows = Flow ? Flow.getFlowsForAgency(getAgencyDisplayName(), getAgencyId()).filter((flow) => flow.settlement?.ownerConfirmedAt) : [];
    body.innerHTML = flows.length
      ? flows.map((flow) => {
        const settlement = flow.settlement;
        const agencyNet = settlement.agencyNet ?? settlement.wages ?? 0;
        return `<tr>
          <td>${formatDateTime(settlement.paidAt || settlement.ownerConfirmedAt)}</td>
          <td>${escapeHtml(flow.jobTitle || 'Job')}</td>
          <td>${escapeHtml(flow.clientName || 'Client')}</td>
          <td>₱${Number(settlement.total || 0).toLocaleString('en-PH')}</td>
          <td>₱${Number(agencyNet).toLocaleString('en-PH')}</td>
          <td>${escapeHtml(settlement.methodLabel || '—')}${settlement.transactionRef ? `<br><span style="color:#5f7366;">${escapeHtml(settlement.transactionRef)}</span>` : ''}</td>
          <td><span class="status-badge">${escapeHtml(paymentStatusLabel(settlement))}</span></td>
          <td>${escapeHtml(settlement.receipt?.id || settlement.transactionRef || '—')}</td>
        </tr>`;
      }).join('')
      : '<tr><td colspan="8" class="empty-cell">No payment transactions yet.</td></tr>';
  }

  function receiptHtml(flow) {
    const settlement = flow?.settlement || {};
    const receipt = settlement.receipt || {};
    const agencyNet = settlement.agencyNet ?? settlement.wages ?? 0;
    const platformShare = settlement.platformShare ?? settlement.fee ?? 0;
    const proof = settlement.proof?.fileData && String(settlement.proof.fileData).startsWith('data:image/')
      ? `<img src="${settlement.proof.fileData}" alt="Proof" style="max-width:100%;max-height:180px;border-radius:8px;margin-top:8px;">`
      : (settlement.proof?.fileName ? `<p style="margin:8px 0 0;font-size:13px;">Proof: ${escapeHtml(settlement.proof.fileName)}</p>` : '');
    return `<div style="text-align:left;font-size:14px;line-height:1.7;">
      <p style="margin:0 0 8px;"><strong>${escapeHtml(receipt.id || 'Receipt')}</strong></p>
      <p style="margin:0;">${escapeHtml(flow.jobTitle || 'Job')}</p>
      <p style="margin:0;">${escapeHtml(flow.clientName || 'Farm owner')} → FarmEZ → ${escapeHtml(flow.agencyName || 'agency')}</p>
      <p style="margin:8px 0 0;">Total received by FarmEZ <strong>₱${Number(settlement.total || 0).toLocaleString('en-PH')}</strong></p>
      <p style="margin:0;">FarmEZ fee (kept) ₱${Number(platformShare).toLocaleString('en-PH')}</p>
      <p style="margin:0;">Agency share (released) <strong>₱${Number(agencyNet).toLocaleString('en-PH')}</strong></p>
      <p style="margin:8px 0 0;">Method ${escapeHtml(settlement.methodLabel || '—')}</p>
      <p style="margin:0;">Reference ${escapeHtml(settlement.transactionRef || receipt.transactionRef || '—')}</p>
      ${proof}
    </div>`;
  }

  function openVerifyPayment(flowId) {
    const Flow = flowApi();
    const flow = resolveRequestFlow(flowId, true);
    if (!flow || !Flow) return Swal.fire('Error', 'Could not find this request.', 'warning');
    const settlement = flow.settlement;
    if (!settlement || settlement.agencyConfirmedAt || (settlement.status !== 'awaiting_agency' && settlement.status !== 'summary')) {
      return Swal.fire('Not ready', 'This payment is not waiting for verification.', 'info');
    }
    if (!settlement.transactionRef || (settlement.status === 'summary' && !settlement.instructionsSeenAt)) {
      return Swal.fire('Not ready', 'The farm owner has not finished the payment steps yet.', 'info');
    }
    const agencyNet = settlement.agencyNet ?? settlement.wages ?? 0;
    const platformShare = settlement.platformShare ?? settlement.fee ?? 0;
    const proof = settlement.proof?.fileData && String(settlement.proof.fileData).startsWith('data:image/')
      ? `<img src="${settlement.proof.fileData}" alt="Proof" style="max-width:100%;max-height:220px;border-radius:8px;margin-top:8px;">`
      : (settlement.proof?.fileName
        ? `<p style="text-align:left;font-size:13px;">Proof file: ${escapeHtml(settlement.proof.fileName)}</p>`
        : '<p style="text-align:left;color:#b45309;">No image attached — check the reference number carefully.</p>');
    Swal.fire({
      title: 'Verify & release payment',
      html: `<div style="text-align:left;font-size:14px;line-height:1.6;">
        <p><strong>${escapeHtml(flow.jobTitle || 'Job')}</strong> · ${escapeHtml(flow.clientName || 'Client')}</p>
        <p style="margin:8px 0 0;">Amount due <strong>₱${Number(settlement.total || 0).toLocaleString('en-PH')}</strong> (${escapeHtml(settlement.methodLabel || 'Pay at the agency')})</p>
        <p style="margin:0;">Reference: <strong>${escapeHtml(settlement.transactionRef || '—')}</strong></p>
        ${settlement.payerName ? `<p style="margin:0;">Payer: ${escapeHtml(settlement.payerName)}</p>` : ''}
        ${settlement.notes ? `<p style="margin:0;">Notes: ${escapeHtml(settlement.notes)}</p>` : ''}
        ${proof}
        <hr style="border:none;border-top:1px solid #e8f0e4;margin:12px 0;">
        <p style="margin:0;"><strong>Who does what</strong></p>
        <p style="margin:4px 0 0;font-size:13px;">• Client: pays this amount at your office and shows the reference<br>
        • You (agency): verify only after you receive the payment<br>
        • FarmEZ does not transfer the money. The ledger keeps ₱${Number(platformShare).toLocaleString('en-PH')} as the fee and ₱${Number(agencyNet).toLocaleString('en-PH')} as your share.</p>
      </div>`,
      showCancelButton: true,
      showDenyButton: true,
      denyButtonText: 'Reject proof',
      confirmButtonText: 'Verify & release',
      confirmButtonColor: '#1f7b3e',
      width: 480,
    }).then(async (res) => {
      if (!res.isConfirmed && !res.isDenied) return;
      const snapshot = JSON.parse(JSON.stringify(flow.settlement || null));
      try {
        if (res.isDenied) {
          if (typeof Flow.rejectOwnerPayment !== 'function') throw new Error('Reject is not available.');
          Flow.rejectOwnerPayment(flow, 'Proof was not accepted.');
        } else if (typeof Flow.verifyAndReleasePayment === 'function') {
          Flow.verifyAndReleasePayment(flow);
        } else {
          Flow.confirmAgencyPayment(flow);
          Flow.issueReceipt(flow);
        }
        const saved = await Flow.whenPersisted?.();
        if (saved === false) throw new Error('Could not save this update. Check your connection and try again.');
        syncRequestsFromFlow();
        persistAll();
        renderAll();
        if (state.activeDetailFlowId) openRequestDetailModal(state.activeDetailFlowId);
        if (res.isDenied) {
          Swal.fire('Proof rejected', 'The farm owner can submit a new receipt. No payment was processed.', 'info');
          return;
        }
        Swal.fire({ title: 'Recorded on the ledger', html: receiptHtml(flow) + '<p style="margin-top:8px;font-size:13px;">This verification does not send money.</p>', confirmButtonColor: '#1f7b3e' });
      } catch (err) {
        if (snapshot) {
          flow.settlement = snapshot;
          Flow.upsertFlow?.(flow);
        }
        Swal.fire('Could not update', err.message || 'Try again.', 'warning');
      }
    });
  }

  function askDeleteMessage(flowId) {
    if (!flowId) return;
    Swal.fire({
      title: 'Delete conversation?',
      showCancelButton: true,
      confirmButtonText: 'Delete',
      cancelButtonText: 'Cancel',
      buttonsStyling: false,
      customClass: {
        popup: 'schedule-sheet',
        title: 'schedule-sheet-title',
        actions: 'schedule-sheet-actions',
        confirmButton: 'ig-delete-btn',
        cancelButton: 'schedule-sheet-cancel',
      },
    }).then((res) => {
      if (!res.isConfirmed) return;
      const Flow = flowApi();
      const flow = getFlowRecord(flowId);
      if (!Flow?.clearMessages || !flow) return;
      Flow.clearMessages(flow);
      renderMessages();
    });
  }

  function messageReadKey() {
    return `farmez_agency_${getAgencyId() || 'session'}_message_reads`;
  }

  function loadMessageReads() {
    try { return JSON.parse(localStorage.getItem(messageReadKey()) || '{}'); } catch (e) { return {}; }
  }

  function latestIncomingTime(messages, selfSender) {
    let latest = 0;
    (messages || []).forEach((message) => {
      if (!message || message.sender === selfSender || message.sender === 'system') return;
      const time = Date.parse(message.time || '') || 0;
      if (time > latest) latest = time;
    });
    return latest;
  }

  function conversationUnread(id, messages, selfSender) {
    const latest = latestIncomingTime(messages, selfSender);
    if (!latest) return false;
    return latest > Number(loadMessageReads()[id] || 0);
  }

  function ensureReadBaseline(entries) {
    if (localStorage.getItem(messageReadKey()) != null) return;
    if (!entries.length) return;
    const map = {};
    entries.forEach((entry) => {
      let latest = 0;
      (entry.messages || []).forEach((message) => {
        const time = Date.parse(message && message.time) || 0;
        if (time > latest) latest = time;
      });
      if (entry.id) map[entry.id] = Math.max(latest, Date.now());
    });
    localStorage.setItem(messageReadKey(), JSON.stringify(map));
  }

  function markConversationRead(id, messages) {
    if (!id) return;
    const map = loadMessageReads();
    let latest = 0;
    (messages || []).forEach((message) => {
      const time = Date.parse(message && message.time) || 0;
      if (time > latest) latest = time;
    });
    map[id] = Math.max(latest, Date.now());
    localStorage.setItem(messageReadKey(), JSON.stringify(map));
  }

  function messagesPaneOpen() {
    const view = document.getElementById('messagesView');
    return !!view && view.style.display !== 'none';
  }

  function latestMessageTime(flow) {
    let latest = Date.parse(flow?.updatedAt || '') || 0;
    (flow?.messages || []).forEach((message) => {
      const time = Date.parse(message && message.time) || 0;
      if (time > latest) latest = time;
    });
    return latest;
  }

  function renderMessages() {
    syncRequestsFromFlow();
    mountTabFilters();
    const Flow = flowApi();
    const list = document.getElementById('conversationList');
    if (!list) return;

    let flows = Flow ? Flow.getFlowsForAgency(getAgencyDisplayName(), getAgencyId()).filter((f) => f.flowStatus !== Flow.FLOW.REJECTED && f.flowStatus !== Flow.FLOW.RATED_ARCHIVED) : [];
    flows = flows.slice().sort((a, b) => latestMessageTime(b) - latestMessageTime(a));
    ensureReadBaseline(flows.map((flow) => ({ id: flow.id, messages: flow.messages })));
    if (messagesPaneOpen() && state.activeChatFlowId) {
      const openFlow = getFlowRecord(state.activeChatFlowId);
      if (openFlow) markConversationRead(openFlow.id, openFlow.messages);
    }
    const unreadCount = flows.filter((flow) => conversationUnread(flow.id, flow.messages, 'agency')).length;
    const f = getTabFilter('messages');
    const barId = 'messagesFilter';
    const searchBox = document.getElementById(`${barId}Search`);
    const search = (searchBox ? searchBox.value : (f.search || state.globalSearchQuery || '')).trim().toLowerCase();
    if (search) {
      flows = flows.filter((fl) => [fl.clientName, fl.jobTitle, fl.id, ...(fl.messages || []).map((m) => m.text)].join(' ').toLowerCase().includes(search));
    }
    document.querySelector('.nav-links li[data-tab="messages"]')?.classList.toggle('has-unread', unreadCount > 0);
    list.innerHTML = flows.length ? flows.map((f) => {
      const active = state.activeChatFlowId === f.id ? ' active' : '';
      const unread = conversationUnread(f.id, f.messages, 'agency');
      const last = (f.messages || []).slice(-1)[0];
      return `<button type="button" class="conv-item${active}${unread ? ' unread' : ''}" data-flow-id="${escapeHtml(f.id)}">
        <span class="ig-avatar">${escapeHtml(nameInitials(f.clientName))}</span>
        <span class="ig-conv-copy">
          <strong>${escapeHtml(f.clientName)}</strong>
          <small>${escapeHtml(previewText(last?.text || f.jobTitle))}</small>
        </span>
        ${unread ? '<span class="unread-dot" aria-label="New message"></span>' : `<time>${escapeHtml(chatStamp(last?.time))}</time>`}
      </button>`;
    }).join('') : '<p class="ig-empty">No messages yet</p>';

    const flow = state.activeChatFlowId ? getFlowRecord(state.activeChatFlowId) : null;
    const header = document.getElementById('chatAgencyHeader');
    const area = document.getElementById('chatMessagesArea');
    const inputWrap = document.getElementById('chatInputWrap');
    if (!flow) {
      if (header) header.innerHTML = '<div class="ig-chat-id"><h3>Your messages</h3><p>Select a conversation</p></div>';
      if (area) area.innerHTML = '<div class="chat-empty">Send a message</div>';
      if (inputWrap) inputWrap.style.display = 'none';
      return;
    }
    state.activeChatClientId = flow.clientName;
    if (header) header.innerHTML = `<div class="ig-chat-head">
      <span class="ig-avatar">${escapeHtml(nameInitials(flow.clientName))}</span>
      <div class="ig-chat-id">
        <h3>${escapeHtml(flow.clientName)}</h3>
        <p>${escapeHtml(flow.jobTitle || shortRequestCode(flow))}</p>
      </div>
      <div class="chat-header-actions">
        <button type="button" class="ig-icon-btn" data-action="report-user" data-id="${escapeHtml(flow.id)}" data-client="${escapeHtml(flow.clientName)}" aria-label="Report user"><i class="fas fa-flag"></i></button>
        <button type="button" class="ig-icon-btn" data-action="delete-conversation" data-id="${escapeHtml(flow.id)}" aria-label="Delete conversation"><i class="fas fa-trash"></i></button>
      </div>
    </div>`;
    if (area) {
      const thread = flow.messages || [];
      area.innerHTML = thread.length ? thread.map((m) => {
        const cls = m.sender === 'agency' ? 'outgoing' : (m.sender === 'system' ? 'system' : 'incoming');
        const stamp = m.sender === 'system' ? '' : `<time>${escapeHtml(chatStamp(m.time))}</time>`;
        return `<div class="chat-msg ${cls}"><div class="chat-bubble">${escapeHtml(m.text)}</div>${stamp}</div>`;
      }).join('') : '<div class="chat-empty">Send a message</div>';
      area.scrollTop = area.scrollHeight;
    }
    if (inputWrap) inputWrap.style.display = 'block';
    const offerRow = document.getElementById('chatSubmitOfferRow');
    const offerBtn = document.getElementById('chatSubmitOfferBtn');
    const showOffer = canSubmitOfferFromChat(flow);
    if (offerRow) offerRow.hidden = !showOffer;
    if (offerBtn) offerBtn.dataset.id = showOffer ? flow.id : '';
  }

  function clientSentJobPosting(flow) {
    if (!flow || flow.offerSource === 'conversation') return false;
    if (flow.offer?.fromJobPosting) return true;
    const text = (flow.messages || []).map((message) => String(message?.text || '')).join('\n');
    if (/job request submitted/i.test(text)) return true;
    return !!(flow.jobId && flow.jobTitle && (Number(flow.workersNeeded) > 0 || Number(flow.hourlyRate) > 0));
  }

  function canSubmitOfferFromChat(flow) {
    if (!flow || flow.offer || clientSentJobPosting(flow)) return false;
    const Flow = flowApi();
    const closed = [
      Flow?.FLOW?.REJECTED,
      Flow?.FLOW?.WORKERS_DEPLOYED,
      Flow?.FLOW?.JOB_IN_PROGRESS,
      Flow?.FLOW?.EXTENSION_PENDING,
      Flow?.FLOW?.JOB_COMPLETED,
      Flow?.FLOW?.RATED_ARCHIVED,
      Flow?.FLOW?.TERMINATED,
    ];
    return !closed.includes(flow.flowStatus);
  }

  function collectWorkerLogEntries(worker) {
    const logs = []
      .concat(Array.isArray(worker?.deployment?.dailyLog) ? worker.deployment.dailyLog : [])
      .concat(Array.isArray(worker?.dailyLog) ? worker.dailyLog : []);
    return logs.filter((entry) => entry && entry.date);
  }

  function agencyStoredRatings() {
    try {
      const all = JSON.parse(localStorage.getItem('farmez_agency_ratings') || '{}') || {};
      const id = String(getAgencyId() || '');
      const byId = Array.isArray(all[id]) ? all[id] : [];
      // Do not merge other agencies' ratings by display name — that leaks seed/demo scores.
      const merged = byId;
      const allowDemo = isSeedAgencyAccount();
      const seen = new Set();
      return merged.filter((row) => {
        if (!row) return false;
        if (!allowDemo && (row._seed === true || String(row.jobId || '').startsWith('demo_job_'))) return false;
        const key = `${row.ratedAt || ''}|${row.score}|${row.jobId || ''}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    } catch (e) {
      return [];
    }
  }

  function computeWorkforceAnalytics(range) {
    const Range = window.FarmEZAnalyticsRange;
    const inR = (iso) => (!Range || !range || range.preset === 'all' ? true : Range.inRange(iso, range));
    let present = 0;
    let absent = 0;
    let late = 0;
    const rankings = [];
    (state.workers || []).forEach((worker) => {
      const logs = collectWorkerLogEntries(worker).filter((entry) => inR(entry.date || entry.at));
      let workerPresent = 0;
      let workerAbsent = 0;
      let workerLate = 0;
      let progressSum = 0;
      logs.forEach((entry) => {
        const mark = String(entry.attendance || '').toLowerCase();
        if (mark === 'present') { present += 1; workerPresent += 1; }
        else if (mark === 'absent') { absent += 1; workerAbsent += 1; }
        else if (mark === 'late') { late += 1; workerLate += 1; }
        progressSum += Number(entry.dayShare != null ? entry.dayShare : entry.progress) || 0;
      });
      const days = workerPresent + workerAbsent + workerLate;
      const avgProgress = logs.length ? Math.round(progressSum / logs.length) : Math.round(Number(worker.deployment?.progress) || 0);
      const attendanceRate = days ? Math.round((workerPresent / days) * 100) : null;
      rankings.push({
        id: worker.id,
        name: worker.fullName || worker.id,
        status: workerStatusBucket(worker),
        avgProgress,
        attendanceRate,
        logDays: days,
        skills: (worker.skills || []).slice(0, 2).join(', '),
      });
    });
    const marked = present + absent + late;
    rankings.sort((a, b) => (b.avgProgress - a.avgProgress) || String(a.name).localeCompare(String(b.name)));
    return {
      present,
      absent,
      late,
      marked,
      attendanceRate: marked ? Math.round((present / marked) * 100) : null,
      rankings,
    };
  }

  function renderAnalytics() {
    const Range = window.FarmEZAnalyticsRange;
    const preset = document.getElementById('anRangePreset')?.value || 'all';
    const from = document.getElementById('anRangeFrom')?.value || '';
    const to = document.getElementById('anRangeTo')?.value || '';
    const range = Range ? Range.resolveRange(preset, from, to) : null;
    const prior = range && Range ? Range.previousRange(range) : null;
    const inR = (iso, r) => (!Range || !r ? true : Range.inRange(iso, r));

    const reqs = state.requests.filter((r) => inR(r.dateReceived || r.receivedAt || r.startDate, range));
    const prevReqs = prior ? state.requests.filter((r) => inR(r.dateReceived || r.receivedAt || r.startDate, prior)) : [];
    const accepted = reqs.filter((r) => ['Accepted', 'In Progress', 'Active', 'Completed', 'Agreement Confirmed', 'Workers Deployed', 'Job In Progress'].includes(r.status) || /progress|accepted|confirmed|deployed|approved/i.test(r.status || '')).length;
    const declined = reqs.filter((r) => /declin|reject|ended/i.test(r.status || '')).length;
    const completed = reqs.filter((r) => /completed/i.test(r.status || '')).length;
    const available = state.workers.filter((w) => workerStatusBucket(w) === 'Available').length;
    const assigned = state.workers.filter((w) => workerStatusBucket(w) === 'Deployed').length;
    const skillCounts = {};
    reqs.forEach((r) => (r.skills || [r.workType]).forEach((s) => { if (s) skillCounts[s] = (skillCounts[s] || 0) + 1; }));
    const topSkillEntry = Object.entries(skillCounts).sort((a, b) => b[1] - a[1])[0];
    const topService = topSkillEntry?.[0] || '—';
    const workforce = computeWorkforceAnalytics(range);
    const ratings = agencyStoredRatings().filter((row) => !range || range.preset === 'all' || inR(row.ratedAt, range));
    const avgRating = ratings.length
      ? (ratings.reduce((sum, row) => sum + (Number(row.score) || 0), 0) / ratings.length)
      : null;

    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    const rangeLabel = !range || preset === 'all' ? 'All time' : (preset === 'custom' ? `${range.fromYmd} to ${range.toYmd}` : (document.getElementById('anRangePreset')?.selectedOptions?.[0]?.text || 'Selected range'));
    set('anRangeCaption', rangeLabel);
    set('anTotalRequests', reqs.length);
    set('anAcceptedDeclined', `${accepted} / ${declined}`);
    set('anCompleted', completed);
    set('anWorkersAvail', available);
    set('anWorkersAssigned', assigned);
    set('anTopService', topService);
    set('anAttendanceRate', workforce.attendanceRate != null ? `${workforce.attendanceRate}%` : 'No logs yet');
    set('anClientRating', avgRating != null ? avgRating.toFixed(1) : 'No ratings yet');
    set('anTotalRequestsSub', Range && preset !== 'all' ? Range.percentDelta(reqs.length, prevReqs.length) : 'Measured: requests with received/start date in this range');
    set('anAcceptedDeclinedSub', `Measured: ${accepted} accepted/active vs ${declined} declined/ended`);
    set('anCompletedSub', 'Measured: requests whose status includes completed');
    set('anWorkersSub', `Measured: current statuses — ${available} available, ${assigned} deployed of ${state.workers.length} workers`);
    set('anTopServiceSub', topSkillEntry ? `Measured: “${topService}” on ${topSkillEntry[1]} of ${reqs.length} ranged requests` : 'Measured: skill/work-type tags on ranged requests');
    set('anAttendanceSub', workforce.marked
      ? `Measured: ${workforce.present} present · ${workforce.absent} absent · ${workforce.late} late (${workforce.marked} marks)`
      : 'Measured: present ÷ (present + absent + late) from worker daily logs');
    set('anClientRatingSub', avgRating != null
      ? `Measured: mean of ${ratings.length} stored client rating(s)`
      : 'Measured: mean score from farmez_agency_ratings for this agency');

    const breakdown = document.getElementById('anContractBreakdown');
    if (breakdown) {
      const counts = {};
      const contracts = range ? state.contracts.filter((c) => inR(c.uploadedDate, range)) : state.contracts;
      contracts.forEach((c) => { counts[c.status] = (counts[c.status] || 0) + 1; });
      breakdown.innerHTML = Object.entries(counts).map(([s, n]) => `<div class="an-row"><span>${escapeHtml(s)}</span><strong>${n}</strong></div>`).join('') || '<div class="an-row"><span>No contracts in range</span><strong>0</strong></div>';
    }

    const rankEl = document.getElementById('anWorkerRankings');
    if (rankEl) {
      const top = workforce.rankings.filter((row) => row.logDays > 0 || row.avgProgress > 0).slice(0, 8);
      rankEl.innerHTML = top.length
        ? top.map((row, index) => `<div class="an-row"><span>${index + 1}. ${escapeHtml(row.name)}${row.skills ? ` <em style="font-style:normal;color:#6f9a7c;">· ${escapeHtml(row.skills)}</em>` : ''}</span><strong>${row.avgProgress}% avg · ${row.attendanceRate != null ? `${row.attendanceRate}% att.` : 'n/a'}</strong></div>`).join('')
        : '<div class="an-row"><span>No attendance/progress logs yet</span><strong>0</strong></div>';
    }

    const mixEl = document.getElementById('anAttendanceMix');
    if (mixEl) {
      mixEl.innerHTML = workforce.marked
        ? `
          <div class="an-row"><span>Present</span><strong>${workforce.present}</strong></div>
          <div class="an-row"><span>Absent</span><strong>${workforce.absent}</strong></div>
          <div class="an-row"><span>Late</span><strong>${workforce.late}</strong></div>`
        : '<div class="an-row"><span>No attendance marks in worker daily logs</span><strong>0</strong></div>';
    }

  }

  function renderProfileForm() {
    if (state.profileEditing) return;
    const p = state.profile;
    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v ?? ''; };
    setVal('agencyName', p.agencyName);
    setVal('repName', p.repName);
    setVal('agencyPhone', p.phone);
    setVal('agencyEmail', p.email);
    setVal('yearsService', p.yearsInService);
    setVal('providerTransactions', p.providerTransactions);
    setVal('rateMin', p.rateMin);
    setVal('rateMax', p.rateMax);
    setVal('agencyDescription', p.description);
    setVal('specializations', p.specializations);
    setVal('officeAddress', p.officeAddress);
    setVal('payoutNotes', p.payoutNotes);
    const vs = document.getElementById('verifStatusDisplay');
    if (vs) {
      const label = getVerificationLabel();
      if ('value' in vs) vs.value = label;
      else vs.textContent = label;
    }
    renderProfileTags();
    renderLocationPicker();
    setAgencyProfileEditing(false);
    refreshAdminProfileNotice();
  }

  function setAgencyProfileEditing(editing) {
    state.profileEditing = !!editing;
    ['agencyName', 'repName', 'agencyPhone', 'agencyEmail', 'locationPicker', 'yearsService', 'providerTransactions', 'rateMin', 'rateMax', 'specializations', 'agencyDescription', 'officeAddress', 'payoutNotes'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.disabled = !state.profileEditing;
    });
    const status = document.getElementById('verifStatusDisplay');
    if (status) status.disabled = true;
    const btn = document.getElementById('editAgencyProfileBtn');
    if (btn) {
      btn.innerHTML = state.profileEditing
        ? '<i class="fas fa-check"></i> Save Profile'
        : '<i class="fas fa-edit"></i> Edit Profile';
    }
    renderProfileTags();
    renderLocationPicker();
  }

  function saveAgencyProfile() {
    state.profile = {
      ...state.profile,
      agencyName: document.getElementById('agencyName')?.value,
      repName: document.getElementById('repName')?.value,
      phone: document.getElementById('agencyPhone')?.value,
      email: document.getElementById('agencyEmail')?.value,
      serviceAreas: [...state.profileServiceAreas],
      services: [...state.profileServices],
      yearsInService: (() => {
        const raw = document.getElementById('yearsService')?.value;
        if (raw === '' || raw == null) return '';
        const years = parseInt(raw, 10);
        return Number.isNaN(years) ? '' : years;
      })(),
      providerTransactions: (() => {
        const raw = document.getElementById('providerTransactions')?.value;
        if (raw === '' || raw == null) return '';
        const count = parseInt(raw, 10);
        return Number.isNaN(count) ? '' : count;
      })(),
      rateMin: clampPesoRate(parseFloat(document.getElementById('rateMin')?.value) || 450),
      rateMax: clampPesoRate(parseFloat(document.getElementById('rateMax')?.value) || 500),
      profileSaved: true,
      description: document.getElementById('agencyDescription')?.value,
      specializations: document.getElementById('specializations')?.value,
      officeAddress: document.getElementById('officeAddress')?.value?.trim() || '',
      payoutNotes: document.getElementById('payoutNotes')?.value?.trim() || '',
    };
    persistAll();
    setAgencyProfileEditing(false);
    refreshAdminProfileNotice();
    successPopup('Saved', 'Agency profile updated.');
  }

  function renderProfileTags() {
    const sa = document.getElementById('serviceAreaTags');
    const sv = document.getElementById('servicesTags');
    const remove = state.profileEditing ? ' <i class="fas fa-times remove-area"></i>' : '';
    if (sa) sa.innerHTML = state.profileServiceAreas.map((t) => `<span class="skill-tag selected" data-area="${escapeHtml(t)}">${escapeHtml(t)}${remove}</span>`).join('');
    const serviceTags = SERVICE_TAGS.concat(state.profileServices.filter((service) => !SERVICE_TAGS.includes(service)));
    if (sv) sv.innerHTML = serviceTags.map((t) => `<button type="button" class="skill-tag pick-tag ${state.profileServices.includes(t) ? 'selected' : ''}" data-service="${escapeHtml(t)}" ${state.profileEditing ? '' : 'disabled'}>${escapeHtml(t)}</button>`).join('');
  }

  function renderLocationPicker() {
    const sel = document.getElementById('locationPicker');
    if (!sel) return;
    sel.innerHTML = '<option value="">Add service area…</option>' + NEGROS_LOCATIONS.filter((l) => !state.profileServiceAreas.includes(l)).map((l) => `<option value="${escapeHtml(l)}">${escapeHtml(l)}</option>`).join('');
  }

  function workTypeCatalog() {
    const groups = window.FarmEZLaborTypes?.SKILL_GROUPS || [];
    return groups.flatMap((group) => (group.options || []).map((name) => ({ name, group: group.label })));
  }

  function renderWorkerSkillTags(selected) {
    state.workerFormSkills = selected || state.workerFormSkills || [];
    const el = document.getElementById('workerSkillPicker');
    if (!el || !window.FarmEZServiceAutocomplete?.mount) return;
    if (el._workPicker) {
      el._workPicker.setSelected(state.workerFormSkills);
      return;
    }
    el._workPicker = window.FarmEZServiceAutocomplete.mount(el, {
      initial: state.workerFormSkills,
      catalog: workTypeCatalog(),
      openOnFocus: true,
      allowCustom: false,
      label: 'Skills',
      placeholder: 'Select skills',
      onChange: (list) => {
        state.workerFormSkills = list;
      },
    });
  }

  function addCustomWorkerSkill() {
    const input = document.getElementById('workerCustomSkill');
    const val = input?.value?.trim();
    if (!val) return;
    if (!state.workerFormSkills.includes(val)) state.workerFormSkills.push(val);
    if (input) input.value = '';
    renderWorkerSkillTags(state.workerFormSkills);
  }

  function promptWorkerStatus(workerId) {
    const worker = state.workers.find((item) => String(item.id) === String(workerId));
    if (!worker) return;
    const current = worker.status === 'Assigned' ? 'Deployed' : (worker.status || 'Available');
    Swal.fire({
      title: `Status for ${worker.fullName}`,
      html: `
        <p style="text-align:left;font-size:13px;margin:0 0 10px;">Now: ${escapeHtml(current)}${current === 'Deployed' ? '. Choosing Available keeps them on the current job. Unavailable is a day off. Inactive removes them from jobs.' : ''}</p>
        <label style="display:block;text-align:left;font-size:13px;font-weight:600;margin-bottom:6px;">Set status</label>
        <select id="swalWorkerStatus" class="swal2-input">
          <option value="Available">Available</option>
          <option value="Unavailable">Unavailable (day off or rest)</option>
          <option value="Inactive">Inactive</option>
        </select>
        <label id="swalReasonLabel" style="display:none;text-align:left;font-size:13px;font-weight:600;margin:8px 0 6px;">Reason</label>
        <input id="swalWorkerReason" class="status-reason-input" placeholder="e.g., Day off, illness, family matter" style="display:none;">`,
      showCancelButton: true,
      confirmButtonText: 'Save status',
      confirmButtonColor: '#1f7b3e',
      didOpen: () => {
        const select = document.getElementById('swalWorkerStatus');
        const reason = document.getElementById('swalWorkerReason');
        const label = document.getElementById('swalReasonLabel');
        if (select) select.value = ['Available', 'Unavailable', 'Inactive'].includes(current) ? current : 'Available';
        const sync = () => {
          const value = select?.value || '';
          const show = value === 'Unavailable' || value === 'Inactive';
          if (reason) {
            reason.style.display = show ? 'block' : 'none';
            reason.placeholder = value === 'Inactive'
              ? 'e.g., Left the crew, contract ended'
              : 'e.g., Day off, illness, family matter';
          }
          if (label) label.style.display = show ? 'block' : 'none';
        };
        select?.addEventListener('change', sync);
        if (reason && worker.unavailableReason) reason.value = worker.unavailableReason;
        sync();
      },
      preConfirm: () => {
        const status = document.getElementById('swalWorkerStatus')?.value || 'Available';
        const reason = document.getElementById('swalWorkerReason')?.value?.trim() || '';
        if ((status === 'Unavailable' || status === 'Inactive') && !reason) {
          Swal.showValidationMessage(status === 'Inactive' ? 'Enter why this worker is inactive.' : 'Enter why this worker is unavailable.');
          return false;
        }
        return { status, reason };
      },
    }).then((res) => {
      if (!res.isConfirmed || !res.value) return;
      const next = res.value.status;
      if (next === 'Unavailable') {
        if (current === 'Deployed' || worker.deployment) worker.statusBeforeLeave = 'Deployed';
        worker.status = 'Unavailable';
        worker.unavailableReason = res.value.reason;
      } else if (next === 'Inactive') {
        worker.status = 'Inactive';
        worker.unavailableReason = res.value.reason;
        worker.deployment = null;
        delete worker.statusBeforeLeave;
      } else if ((worker.statusBeforeLeave === 'Deployed' || current === 'Deployed') && worker.deployment) {
        worker.status = 'Deployed';
        worker.unavailableReason = '';
        delete worker.statusBeforeLeave;
      } else {
        worker.status = 'Available';
        worker.unavailableReason = '';
        worker.deployment = null;
        delete worker.statusBeforeLeave;
      }
      worker.statusUpdatedAt = new Date().toISOString();
      mirrorWorkerAvailability(worker);
      publishWorkerAvailability(worker);
      persistAll();
      renderAll();
    });
  }

  function mirrorWorkerAvailability(worker) {
    // Keep availability on this agency's roster only — do not write into other agencies' keys.
    if (!worker?.id) return;
  }

  function availabilityRecord(worker) {
    return {
      status: worker.status,
      reason: worker.unavailableReason || '',
      at: worker.statusUpdatedAt || new Date().toISOString(),
      agencyId: String(getAgencyId() || ''),
      name: worker.fullName || '',
    };
  }

  function writeAvailabilityBoard(worker) {
    const key = 'farmez_worker_availability';
    let board = {};
    try { board = JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch (e) { board = {}; }
    if (!board || typeof board !== 'object' || Array.isArray(board)) board = {};
    board[String(worker.id)] = availabilityRecord(worker);
    localStorage.setItem(key, JSON.stringify(board));
    try {
      const channel = new BroadcastChannel('farmez-worker-availability');
      channel.postMessage({ id: String(worker.id), ...board[String(worker.id)] });
      channel.close();
    } catch (e) { /* this browser has no broadcast channel */ }
  }

  function publishWorkerAvailability(worker) {
    if (!worker?.id) return;
    writeAvailabilityBoard(worker);
    const Flow = window.JobRequestFlow;
    const record = availabilityRecord(worker);
    const flowIds = new Set();
    if (worker.deployment?.flowId) flowIds.add(String(worker.deployment.flowId));
    const name = String(worker.fullName || '').trim().toLowerCase();
    (Flow?.load?.() || []).forEach((flow) => {
      if (!flow?.id) return;
      const ids = new Set([
        ...(flow?.deployment?.workerIds || []).map((id) => String(id)),
        ...((flow?.deployment?.workerTracks || []).map((row) => String(row.workerId))),
      ]);
      const names = (flow?.deployment?.workerTracks || []).map((row) => String(row.name || '').trim().toLowerCase());
      const onFlow = ids.has(String(worker.id)) || flowIds.has(String(flow.id)) || (name && names.includes(name));
      if (!onFlow) return;
      flowIds.add(String(flow.id));
      flow.workerAvailability = { ...(flow.workerAvailability || {}), [String(worker.id)]: record };
      if (flow.deployment) {
        if (!Array.isArray(flow.deployment.workerTracks)) flow.deployment.workerTracks = [];
        let row = flow.deployment.workerTracks.find((item) => String(item.workerId) === String(worker.id))
          || flow.deployment.workerTracks.find((item) => name && String(item.name || '').trim().toLowerCase() === name);
        if (!row) {
          row = {
            workerId: worker.id,
            name: worker.fullName || worker.id,
            status: 'Scheduled',
            note: '',
            updatedAt: record.at,
          };
          flow.deployment.workerTracks.push(row);
        }
        row.availability = worker.status;
        row.unavailableReason = worker.unavailableReason || '';
        row.availabilityUpdatedAt = record.at;
        if (worker.deployment && worker.deployment.progress != null && worker.deployment.progress !== '') {
          row.progress = clampProgress(worker.deployment.progress);
        }
        if (Array.isArray(worker.deployment?.dailyLog) && worker.deployment.dailyLog.length) {
          row.dailyLog = worker.deployment.dailyLog;
        }
      }
      Flow.upsertFlow?.(flow);
    });
    if (window.farmezAPI?.patchWorkerAvailability) {
      flowIds.forEach((flowId) => {
        window.farmezAPI.patchWorkerAvailability(flowId, worker.id, { ...record, workerId: String(worker.id) })
          .catch((err) => console.warn('Could not share this worker status with the client.', err));
      });
    }
  }

  function promptAgencyEsign() {
    return Swal.fire('Face-to-face only', 'E-sign is disabled. Sign with the client in person, then upload a photo or PDF of the signed contract in Contract Vault.', 'info');
  }

  const WORKER_IMPORT_FIELDS = [
    { key: 'fullName', label: 'Full name', aliases: ['full name', 'name', 'worker name'] },
    { key: 'contact', label: 'Contact number', aliases: ['contact number', 'contact', 'phone', 'mobile'] },
    { key: 'communityContact', label: 'Community contact person', aliases: ['community contact person', 'community contact'] },
    { key: 'communityPhone', label: 'Community contact phone', aliases: ['community contact phone', 'community phone'] },
    { key: 'communityArea', label: 'Community / barangay', aliases: ['community / barangay', 'community', 'barangay', 'community area'] },
    { key: 'street', label: 'Street', aliases: ['street', 'purok'] },
    { key: 'city', label: 'City', aliases: ['city', 'municipality'] },
    { key: 'province', label: 'Province', aliases: ['province'] },
    { key: 'skills', label: 'Skills', aliases: ['skills', 'skill'] },
    { key: 'experience', label: 'Experience (years)', aliases: ['experience (years)', 'experience', 'years', 'years of experience'] },
    { key: 'status', label: 'Status', aliases: ['status', 'current status'] },
    { key: 'unavailableReason', label: 'Reason unavailable', aliases: ['reason unavailable', 'unavailable reason', 'reason'] },
    { key: 'notes', label: 'Notes', aliases: ['notes', 'note'] },
  ];

  let workerImportReady = [];
  let pendingWorkerNames = [];

  function nextWorkerId() {
    let max = 0;
    state.workers.forEach((w) => {
      const match = String(w?.id || '').match(/(\d+)$/);
      if (match) max = Math.max(max, Number(match[1]));
    });
    let id = '';
    do {
      max += 1;
      id = 'WRK-' + String(max).padStart(3, '0');
    } while (SAMPLE_WORKER_IDS.has(id));
    return id;
  }

  function revealWorkerPool() {
    state.workerStatusFilter = 'all';
    state.tabFilters.workerPool = { search: '', from: '', to: '', sort: 'recent' };
    const search = document.getElementById('workerPoolFilterSearch');
    const from = document.getElementById('workerPoolFilterDateFrom');
    const to = document.getElementById('workerPoolFilterDateTo');
    const sort = document.getElementById('workerPoolFilterSort');
    if (search) search.value = '';
    if (from) from.value = '';
    if (to) to.value = '';
    if (sort) sort.value = 'recent';
    document.querySelectorAll('#workerStatusFilters .status-filter').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.workerStatus === 'all');
    });
  }

  function workerTemplateCsv() {
    return `${WORKER_IMPORT_FIELDS.map((field) => field.label).join(',')}\n`;
  }

  function downloadWorkerTemplate() {
    const blob = new Blob([workerTemplateCsv()], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'farmez-workers-template.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  function parseWorkerSheet(text) {
    const raw = String(text || '').replace(/^\uFEFF/, '');
    const headerLine = raw.split(/\r?\n/).find((line) => line.trim()) || '';
    const delimiter = (headerLine.match(/\t/g) || []).length > (headerLine.match(/,/g) || []).length ? '\t' : ',';
    const rows = [];
    let row = [];
    let cell = '';
    let quoted = false;
    const source = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    for (let i = 0; i < source.length; i += 1) {
      const char = source[i];
      const next = source[i + 1];
      if (quoted) {
        if (char === '"' && next === '"') { cell += '"'; i += 1; }
        else if (char === '"') quoted = false;
        else cell += char;
      } else if (char === '"') quoted = true;
      else if (char === delimiter) { row.push(cell); cell = ''; }
      else if (char === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += char;
    }
    if (cell.length || row.length) { row.push(cell); rows.push(row); }
    return rows.filter((cells) => cells.some((value) => String(value || '').trim()));
  }

  function workerImportHeaderIndex(headers) {
    const index = {};
    headers.forEach((header, position) => {
      const name = String(header || '').trim().toLowerCase();
      WORKER_IMPORT_FIELDS.forEach((field) => {
        if (field.aliases.includes(name) || field.label.toLowerCase() === name) index[field.key] = position;
      });
    });
    return index;
  }

  function normalizeImportedSkills(value) {
    return String(value || '').split(/[;,]/).map((skill) => skill.trim()).filter(Boolean).map((skill) => {
      const known = SKILL_TAGS.find((tag) => tag.toLowerCase() === skill.toLowerCase());
      return known || skill;
    });
  }

  function buildWorkerImport(text) {
    const grid = parseWorkerSheet(text);
    if (!grid.length) return { ready: [], problems: [{ line: 0, name: '', detail: 'The sheet is empty.' }] };
    const index = workerImportHeaderIndex(grid[0]);
    if (index.fullName === undefined || index.street === undefined || index.city === undefined || index.province === undefined) {
      return { ready: [], problems: [{ line: 1, name: '', detail: 'Use the template header: Full name, Street, City, and Province are required columns.' }] };
    }
    const ready = [];
    const problems = [];
    grid.slice(1).forEach((cells, offset) => {
      const line = offset + 2;
      const read = (key) => String(cells[index[key]] || '').trim();
      const fullName = read('fullName');
      if (!fullName || fullName.startsWith('#')) return;
      const street = read('street');
      const city = read('city');
      const province = read('province');
      const missing = [];
      if (!street) missing.push('street');
      if (!city) missing.push('city');
      if (!province) missing.push('province');
      const statusRaw = read('status').toLowerCase();
      let status = 'Available';
      let note = read('notes');
      if (statusRaw === 'unavailable') status = 'Unavailable';
      else if (statusRaw === 'inactive') status = 'Inactive';
      else if (statusRaw === 'deployed' || statusRaw === 'assigned') {
        status = 'Available';
        note = [note, 'Uploaded as Available because a spreadsheet row has no job assignment.'].filter(Boolean).join(' ');
      } else if (statusRaw && statusRaw !== 'available') {
        problems.push({ line, name: fullName, detail: 'Status must be Available, Unavailable, or Inactive.' });
        return;
      }
      const reason = read('unavailableReason');
      if ((status === 'Unavailable' || status === 'Inactive') && !reason) {
        problems.push({ line, name: fullName, detail: `${status} workers need a reason.` });
        return;
      }
      if (missing.length) {
        problems.push({ line, name: fullName, detail: `Missing ${missing.join(', ')}.` });
        return;
      }
      let experience = read('experience');
      if (!experience) experience = '1';
      const years = Number(experience);
      if (!Number.isFinite(years) || years < 0 || years > 50) {
        problems.push({ line, name: fullName, detail: 'Experience must be a number from 0 to 50.' });
        return;
      }
      ready.push({
        line,
        fullName,
        contact: read('contact'),
        communityContact: read('communityContact'),
        communityPhone: read('communityPhone'),
        communityArea: read('communityArea'),
        street,
        city,
        province,
        location: [street, city, province].join(', '),
        skills: normalizeImportedSkills(read('skills')),
        experience: years,
        status,
        unavailableReason: (status === 'Unavailable' || status === 'Inactive') ? reason : '',
        notes: note,
        deployment: null,
      });
    });
    return { ready, problems };
  }

  function renderWorkerImportPreview(result) {
    workerImportReady = result.ready;
    const summary = document.getElementById('workerImportSummary');
    const preview = document.getElementById('workerImportPreview');
    const confirmBtn = document.getElementById('workerImportConfirmBtn');
    const readyCount = result.ready.length;
    const problemCount = result.problems.length;
    if (summary) {
      summary.textContent = readyCount
        ? `${readyCount} worker${readyCount === 1 ? '' : 's'} ready to add${problemCount ? `. ${problemCount} row${problemCount === 1 ? '' : 's'} skipped.` : '.'}`
        : (problemCount ? result.problems[0].detail : 'Add a file or paste rows to preview them.');
    }
    if (confirmBtn) {
      confirmBtn.disabled = !readyCount;
      confirmBtn.textContent = readyCount ? `Add ${readyCount} worker${readyCount === 1 ? '' : 's'}` : 'Add workers';
    }
    if (!preview) return;
    const problemRows = result.problems.filter((item) => item.line).map((item) =>
      `<tr class="import-row-bad"><td>${item.line}</td><td>${escapeHtml(item.name || '—')}</td><td>—</td><td>${escapeHtml(item.detail)}</td></tr>`
    ).join('');
    const readyRows = result.ready.map((worker) =>
      `<tr><td>${worker.line}</td><td>${escapeHtml(worker.fullName)}</td><td>${escapeHtml(worker.city)}</td><td>${escapeHtml(worker.status)}${worker.skills.length ? ` · ${escapeHtml(worker.skills.join(', '))}` : ''}</td></tr>`
    ).join('');
    if (!readyRows && !problemRows) {
      preview.hidden = true;
      preview.innerHTML = '';
      return;
    }
    preview.hidden = false;
    preview.innerHTML = `<table><thead><tr><th>Row</th><th>Name</th><th>City</th><th>Result</th></tr></thead><tbody>${readyRows}${problemRows}</tbody></table>`;
  }

  function openWorkerImportModal() {
    if (!isAgencyVerified()) return Swal.fire('Limited', 'Add worker profiles after verification.', 'info');
    workerImportReady = [];
    const paste = document.getElementById('workerImportPaste');
    const file = document.getElementById('workerImportFile');
    const fileName = document.getElementById('workerImportFileName');
    if (paste) paste.value = '';
    if (file) file.value = '';
    if (fileName) fileName.textContent = '';
    renderWorkerImportPreview({ ready: [], problems: [] });
    const modal = document.getElementById('workerImportModal');
    if (modal) modal.style.display = 'flex';
  }

  function commitWorkerImport() {
    if (!workerImportReady.length) return;
    workerImportReady.forEach((worker) => {
      const row = { ...worker };
      delete row.line;
      state.workers.push({ id: nextWorkerId(), createdAt: new Date().toISOString(), ...row });
    });
    const count = workerImportReady.length;
    workerImportReady = [];
    revealWorkerPool();
    renderAll();
    const modal = document.getElementById('workerImportModal');
    if (modal) modal.style.display = 'none';
    successPopup('Workers added', `${count} worker profile${count === 1 ? '' : 's'} added to Worker Management.`);
  }

  function renderWorkerNameChips() {
    const el = document.getElementById('workerNameChips');
    const addBtn = document.getElementById('addWorkerNameBtn');
    const hint = document.getElementById('workerNamesHint');
    const editing = !!state.editingWorkerId;
    if (addBtn) addBtn.style.display = editing ? 'none' : '';
    if (hint) hint.style.display = editing ? 'none' : '';
    if (!el) return;
    if (editing) {
      el.innerHTML = '';
      return;
    }
    el.innerHTML = pendingWorkerNames.map((name, index) => `
      <span class="skill-tag selected">${escapeHtml(name)} <i class="fas fa-times remove-worker-name" data-index="${index}" style="cursor:pointer;font-size:10px;"></i></span>
    `).join('');
  }

  function queueWorkerName() {
    const input = document.getElementById('workerName');
    const name = input?.value?.trim();
    if (!name || state.editingWorkerId) return;
    if (!pendingWorkerNames.some((item) => item.toLowerCase() === name.toLowerCase())) pendingWorkerNames.push(name);
    if (input) input.value = '';
    renderWorkerNameChips();
  }

  function phLocalDigits(value) {
    let digits = String(value || '').replace(/\D/g, '');
    if (digits.startsWith('63')) digits = digits.slice(2);
    if (digits.startsWith('0')) digits = digits.slice(1);
    return digits.slice(0, 10);
  }

  function phStoredNumber(value) {
    const digits = phLocalDigits(value);
    return digits ? `+63${digits}` : '';
  }

  function phDisplayNumber(value) {
    const digits = phLocalDigits(value);
    if (!digits) return '—';
    if (digits.length === 10) return `+63 ${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`;
    return `+63 ${digits}`;
  }

  function crewSnapshot(worker) {
    const agencyOwner = String(getAgencyId() || worker.agencyId || worker.agency_id || '');
    return {
      id: String(worker.id || ''),
      firestoreId: String(worker.firestoreId || ''),
      fullName: String(worker.fullName || ''),
      gender: normalizeGender(worker.gender),
      skills: (worker.skills || []).slice(0, 12).map((skill) => String(skill)),
      street: String(worker.street || ''),
      city: String(worker.city || ''),
      province: String(worker.province || ''),
      location: String(worker.location || [worker.street, worker.city, worker.province].filter(Boolean).join(', ')),
      dailyRate: Number(worker.dailyRate) || 0,
      experience: Number(worker.experience) || 0,
      notes: String(worker.notes || '').slice(0, 500),
      status: workerStatusBucket(worker) || worker.status || 'Available',
      is_available: workerStatusBucket(worker) === 'Available',
      unavailableReason: String(worker.unavailableReason || '').slice(0, 200),
      agencyId: agencyOwner,
      agency_id: agencyOwner,
      workAttendance: worker.workAttendance && worker.workAttendance.date ? {
        date: String(worker.workAttendance.date),
        mark: normalizeAttendance(worker.workAttendance.mark),
      } : null,
      deployment: worker.deployment ? {
        flowId: String(worker.deployment.flowId || ''),
        clientName: String(worker.deployment.clientName || ''),
        jobTitle: String(worker.deployment.jobTitle || ''),
        startDate: String(worker.deployment.startDate || ''),
        endDate: String(worker.deployment.endDate || ''),
        fieldStatus: String(worker.deployment.fieldStatus || ''),
        attendance: worker.deployment.attendance && worker.deployment.attendance.date ? {
          date: String(worker.deployment.attendance.date),
          mark: normalizeAttendance(worker.deployment.attendance.mark),
        } : null,
      } : null,
      contact: String(worker.contact || worker.phone || ''),
      phone: String(worker.phone || worker.contact || ''),
    };
  }

  function publishEditedWorker(worker) {
    const api = window.farmezAPI;
    const docId = String(worker?.firestoreId || worker?.id || '');
    if (!api?.updateWorker || !docId) return;
    const snap = crewSnapshot(worker);
    delete snap.firestoreId;
    api.updateWorker(docId, snap).catch((err) => {
      console.warn('Worker profile cloud save skipped', err);
    });
  }

  function ensureWorkerGenderField() {
    const form = document.getElementById('addWorkerForm');
    if (!form) return null;
    let group = document.getElementById('workerGenderGroup');
    if (!group) {
      const nameGroup = document.getElementById('workerNamesGroup') || document.getElementById('workerName')?.closest('.form-group');
      group = document.createElement('div');
      group.className = 'form-group';
      group.id = 'workerGenderGroup';
      group.innerHTML = `
        <label>Gender *</label>
        <div class="gender-choice-row" role="radiogroup" aria-label="Gender">
          <label class="gender-choice"><input type="radio" name="workerGender" value="Female" required> Female</label>
          <label class="gender-choice"><input type="radio" name="workerGender" value="Male"> Male</label>
          <label class="gender-choice"><input type="radio" name="workerGender" value="Prefer not to say"> Prefer not to say</label>
        </div>
        <select id="workerGender" hidden aria-hidden="true" tabindex="-1">
          <option value="">Select gender</option>
          <option value="Female">Female</option>
          <option value="Male">Male</option>
          <option value="Prefer not to say">Prefer not to say</option>
        </select>`;
      if (nameGroup && nameGroup.parentNode) nameGroup.insertAdjacentElement('afterend', group);
      else form.insertBefore(group, form.firstChild);
    }
    if (!group.querySelector('.gender-choice-row')) {
      const row = document.createElement('div');
      row.className = 'gender-choice-row';
      row.setAttribute('role', 'radiogroup');
      row.setAttribute('aria-label', 'Gender');
      row.innerHTML = `
        <label class="gender-choice"><input type="radio" name="workerGender" value="Female" required> Female</label>
        <label class="gender-choice"><input type="radio" name="workerGender" value="Male"> Male</label>
        <label class="gender-choice"><input type="radio" name="workerGender" value="Prefer not to say"> Prefer not to say</label>`;
      group.appendChild(row);
    }
    let select = document.getElementById('workerGender');
    if (!select) {
      select = document.createElement('select');
      select.id = 'workerGender';
      select.hidden = true;
      select.setAttribute('aria-hidden', 'true');
      select.tabIndex = -1;
      select.innerHTML = `
        <option value="">Select gender</option>
        <option value="Female">Female</option>
        <option value="Male">Male</option>
        <option value="Prefer not to say">Prefer not to say</option>`;
      group.appendChild(select);
    }
    if (!group.dataset.bound) {
      group.dataset.bound = '1';
      group.addEventListener('change', (e) => {
        const input = e.target.closest('input[name="workerGender"]');
        if (!input) return;
        const hidden = document.getElementById('workerGender');
        if (hidden) hidden.value = input.value;
      });
    }
    return group;
  }

  function setWorkerGenderValue(value) {
    ensureWorkerGenderField();
    const gender = normalizeGender(value);
    const hidden = document.getElementById('workerGender');
    if (hidden) hidden.value = gender || '';
    document.querySelectorAll('input[name="workerGender"]').forEach((input) => {
      input.checked = !!gender && input.value === gender;
    });
  }

  function readWorkerGenderValue() {
    ensureWorkerGenderField();
    const checked = document.querySelector('input[name="workerGender"]:checked');
    if (checked) return normalizeGender(checked.value);
    return normalizeGender(document.getElementById('workerGender')?.value);
  }

  function openWorkerModal(workerId) {
    state.editingWorkerId = workerId || null;
    const modal = document.getElementById('addWorkerModal');
    const title = document.getElementById('workerModalTitle');
    const submitBtn = document.getElementById('workerFormSubmitBtn');
    const form = document.getElementById('addWorkerForm');
    if (!modal || !form) return;
    ensureWorkerGenderField();
    if (workerId) {
      const w = state.workers.find((x) => String(x.id) === String(workerId));
      if (!w) return;
      document.getElementById('editingWorkerId').value = workerId;
      document.getElementById('workerName').value = w.fullName || '';
      setWorkerGenderValue(w.gender || '');
      document.getElementById('workerContact').value = phLocalDigits(w.contact);
      const cc = document.getElementById('workerCommunityContact');
      const cp = document.getElementById('workerCommunityPhone');
      const ca = document.getElementById('workerCommunityArea');
      if (cc) cc.value = w.communityContact || '';
      if (cp) cp.value = phLocalDigits(w.communityPhone);
      if (ca) ca.value = w.communityArea || '';
      const street = document.getElementById('workerStreet');
      const city = document.getElementById('workerCity');
      const prov = document.getElementById('workerProvince');
      if (street) street.value = w.street || '';
      if (city) city.value = w.city || '';
      if (prov) prov.value = w.province || '';
      const rate = document.getElementById('workerDailyRate');
      if (rate) rate.value = w.dailyRate || '';
      document.getElementById('workerExperience').value = w.experience || 0;
      document.getElementById('workerNotes').value = w.notes || '';
      renderWorkerSkillTags([...(w.skills || [])]);
      pendingWorkerNames = [];
      renderWorkerNameChips();
      if (title) title.textContent = 'Edit Worker Profile';
      if (submitBtn) submitBtn.textContent = 'Save Changes';
    } else {
      form.reset();
      document.getElementById('editingWorkerId').value = '';
      setWorkerGenderValue('');
      pendingWorkerNames = [];
      renderWorkerNameChips();
      renderWorkerSkillTags([]);
      if (title) title.textContent = 'Add Worker Profile';
      if (submitBtn) submitBtn.textContent = 'Create Worker Profile';
    }
    modal.style.display = 'flex';
  }

  function availablePoolCount() {
    return state.workers.filter((w) => w.status === 'Available').length;
  }

  function refreshOfferTotal() {
    const Flow = flowApi();
    const workers = Number(document.getElementById('offerWorkers')?.value) || 0;
    const salary = Number(document.getElementById('offerSalary')?.value) || 0;
    const totalEl = document.getElementById('offerTotal');
    if (!totalEl || !Flow?.computeOfferTotal) return;
    const total = Flow.computeOfferTotal(workers, salary, 0);
    totalEl.value = `₱${total.toLocaleString('en-PH')}/day`;
  }

  function openSubmitOffer(flowId) {
    const Flow = flowApi();
    const flow = resolveRequestFlow(flowId, true);
    if (!flow) return Swal.fire('Error', 'Could not find this conversation.', 'warning');
    if (clientSentJobPosting(flow) || flow.offer?.fromJobPosting) return;
    if (flow.offer) return Swal.fire('Offer already sent', 'This conversation already has an offer.', 'info');
    state.activeDetailFlowId = flow.id;
    const jobEl = document.getElementById('submitOfferJob');
    if (jobEl) jobEl.textContent = `${flow.jobTitle} · ${flow.clientName} · ${flow.workersNeeded} workers requested`;
    const workers = document.getElementById('offerWorkers');
    const salary = document.getElementById('offerSalary');
    const notes = document.getElementById('offerNotes');
    if (workers) workers.value = String(Math.max(1, availablePoolCount() || flow.workersNeeded || 1));
    if (salary) salary.value = String(flow.hourlyRate || 450);
    if (notes) notes.value = '';
    refreshOfferTotal();
    const modal = document.getElementById('submitOfferModal');
    if (modal) modal.style.display = 'flex';
  }

  function submitOfferForm(e) {
    e.preventDefault();
    const Flow = flowApi();
    const flow = resolveRequestFlow(state.activeDetailFlowId, true);
    if (!flow || !Flow) return;
    try {
      flow.offerSource = 'conversation';
      Flow.submitOffer(flow, {
        availableWorkers: document.getElementById('offerWorkers')?.value,
        workerDailySalary: document.getElementById('offerSalary')?.value,
        agencyPercent: 0,
        notes: document.getElementById('offerNotes')?.value,
      });
    } catch (err) {
      Swal.fire('Check the offer', err.message || 'Could not submit this offer.', 'warning');
      return;
    }
    const modal = document.getElementById('submitOfferModal');
    if (modal) modal.style.display = 'none';
    closeRequestDetailModal();
    syncRequestsFromFlow();
    persistAll();
    renderAll();
    const N = notifyApi();
    const clientId = resolveClientRecipientId(flow);
    if (N) {
      N.notifyJob('client', clientId, 'Offer received', `${getAgencyDisplayName()} sent an offer for "${flow.jobTitle}". Confirm it to continue.`, flow.jobId);
    }
    successPopup('Offer sent', 'The client can confirm this offer. It is listed under My Confirmation as pending.');
  }

  function markRequestWaiting(id) {
    const Flow = flowApi();
    const flow = resolveRequestFlow(id, true);
    if (!flow || !Flow) return;
    Flow.markWaiting(flow);
    syncRequestsFromFlow();
    persistAll();
    renderAll();
    closeRequestDetailModal();
    Swal.fire('Waiting', 'This posting stays undecided until you confirm or decline.', 'info');
  }

  function renderMyConfirmation() {
    const tbody = document.getElementById('myConfirmationBody');
    if (!tbody) return;
    const Flow = flowApi();
    if (!Flow) return;
    const pending = Flow.FLOW.OFFER_PENDING;
    const confirmedStatuses = [
      Flow.FLOW.OFFER_CONFIRMED,
      Flow.FLOW.WORKERS_CONFIRMED,
      Flow.FLOW.WORKERS_DEPLOYED,
      Flow.FLOW.JOB_IN_PROGRESS,
      Flow.FLOW.CONTRACT_PENDING,
      Flow.FLOW.REVISION_REQUESTED,
      Flow.FLOW.AGREEMENT_CONFIRMED,
      Flow.FLOW.EXTENSION_PENDING,
      Flow.FLOW.JOB_COMPLETED,
    ];
    const rows = state.requests.filter((r) => {
      const flow = Flow.getFlowById(r.flowId || r.id);
      if (!flow?.offer) return false;
      const isPending = flow.flowStatus === pending;
      const isConfirmed = confirmedStatuses.includes(flow.flowStatus);
      if (state.confirmationFilter === 'pending') return isPending;
      if (state.confirmationFilter === 'all') return isPending || isConfirmed;
      return isConfirmed;
    });
    tbody.innerHTML = rows.length ? rows.map((r) => {
      const flow = Flow.getFlowById(r.flowId || r.id);
      const offer = flow?.offer || {};
      const confirmed = flow?.flowStatus !== pending;
      return `<tr class="confirm-row" role="button" aria-label="Review ${escapeHtml(r.clientName)} request" data-action="open-confirmation" data-id="${escapeHtml(r.flowId || r.id)}" tabindex="0">
        <td>${escapeHtml(r.jobTitle)}</td>
        <td>${escapeHtml(r.clientName)}</td>
        <td>${offer.availableWorkers ?? '—'}</td>
        <td>${offer.workerDailySalary ? formatPesoRate(offer.workerDailySalary) : '—'}</td>
        <td>${offer.total != null ? `₱${Number(offer.total).toLocaleString('en-PH')}/day` : '—'}</td>
        <td>${confirmed ? 'Confirmed' : 'Pending'}</td>
        <td><span class="confirm-row-go">Review</span></td>
      </tr>`;
    }).join('') : '<tr><td colspan="7" class="empty-cell">No offers in this list.</td></tr>';
  }

  const placeNameCache = Object.create(null);

  function coordsFromRecord(record) {
    const lat = Number(record?.latitude ?? record?.lat);
    const lng = Number(record?.longitude ?? record?.lng);
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0)) {
      return { lat, lng };
    }
    const text = String(record?.location || '').trim();
    const match = text.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if (!match) return null;
    const parsedLat = Number(match[1]);
    const parsedLng = Number(match[2]);
    if (!Number.isFinite(parsedLat) || !Number.isFinite(parsedLng)) return null;
    if (Math.abs(parsedLat) > 90 || Math.abs(parsedLng) > 180) return null;
    return { lat: parsedLat, lng: parsedLng };
  }

  function placeLabelSync(record) {
    const text = String(record?.location || '').trim();
    const coords = coordsFromRecord(record);
    if (!coords) return text || '—';
    if (text && !/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/.test(text)) return text;
    const key = `${coords.lat.toFixed(4)},${coords.lng.toFixed(4)}`;
    return placeNameCache[key] || '';
  }

  function farmSitesOf(record) {
    const list = record?.farms || record?.farmSites || record?.farm_sites || [];
    return Array.isArray(list) ? list : [];
  }

  function farmsLocationHtml(record) {
    const sites = farmSitesOf(record);
    if (!sites.length) return locationHtml(record);
    return sites.map((site, index) => {
      const workers = farmWorkersNeeded(site, record);
      const skills = Array.isArray(site.skills) ? site.skills.join(', ') : (site.role || '');
      const start = site.startDate || record.startDate || '';
      const duration = site.duration || (site.durationWeeks ? `${site.durationWeeks} week(s)` : '');
      const notes = site.notes ? ` · ${site.notes}` : '';
      return `<div style="margin-bottom:6px;"><strong>${escapeHtml(farmJobLabel(site, index))}</strong> — ${escapeHtml(site.location || '—')} · needs <strong>${workers}</strong> worker${workers === 1 ? '' : 's'}${skills ? ` · ${escapeHtml(skills)}` : ''}${start ? ` · starts ${escapeHtml(formatDate(start))}` : ''}${duration ? ` · ${escapeHtml(duration)}` : ''}${notes ? escapeHtml(notes) : ''}</div>`;
    }).join('');
  }

  function locationHtml(record) {
    const text = String(record?.location || '').trim();
    const coords = coordsFromRecord(record);
    if (!coords || (text && !/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/.test(text))) {
      return escapeHtml(text || '—');
    }
    const cached = placeLabelSync(record);
    if (cached) return escapeHtml(cached);
    return `<span data-place-lat="${coords.lat}" data-place-lng="${coords.lng}">Looking up the city…</span>`;
  }

  function fillCityLabels(root) {
    (root || document).querySelectorAll('[data-place-lat]').forEach((el) => {
      const lat = el.getAttribute('data-place-lat');
      const lng = el.getAttribute('data-place-lng');
      el.removeAttribute('data-place-lat');
      resolvePlaceName({ latitude: lat, longitude: lng, location: `${lat}, ${lng}` }).then((name) => {
        if (name) el.textContent = name;
      });
    });
  }

  async function resolvePlaceName(record) {
    const ready = placeLabelSync(record);
    if (ready) return ready;
    const coords = coordsFromRecord(record);
    if (!coords) return '—';
    const key = `${coords.lat.toFixed(4)},${coords.lng.toFixed(4)}`;
    const Places = flowApi();
    const city = Places?.cityForCoordinates ? await Places.cityForCoordinates(coords.lat, coords.lng) : '';
    if (city) {
      placeNameCache[key] = city;
      return city;
    }
    return 'Pinned city';
  }

  function closeConfirmationScreen() {
    const pane = document.getElementById('confirmationDetailPane');
    const list = document.getElementById('confirmationListPane');
    if (pane) pane.hidden = true;
    if (list) list.hidden = false;
  }

  function restoreConfirmationDetail() {
    let id = '';
    let back = 'myConfirmation';
    let view = '';
    try {
      id = sessionStorage.getItem('farmez_agency_confirm_id') || '';
      back = sessionStorage.getItem('farmez_agency_confirm_back') || 'myConfirmation';
      view = sessionStorage.getItem('farmez_agency_active_view') || '';
    } catch (e) {
      return;
    }
    if (!id || view !== 'myConfirmation') return;
    closeConfirmationScreen();
    openRequestDetailModal(id);
  }

  function openWorkerReview(flowId) {
    const flow = resolveRequestFlow(flowId, true);
    if (!flow) {
      state.reviewFlowId = null;
      try {
        sessionStorage.removeItem('farmez_agency_confirm_id');
        sessionStorage.removeItem('farmez_agency_confirm_back');
      } catch (e) { /* ignore */ }
      closeConfirmationScreen();
      return;
    }
    const back = state.confirmationReturn || 'myConfirmation';
    state.confirmationReturn = back;
    state.reviewFlowId = flow.id;
    try {
      sessionStorage.setItem('farmez_agency_confirm_id', flow.id);
      sessionStorage.setItem('farmez_agency_confirm_back', back);
    } catch (e) { /* ignore */ }
    window.__farmezKeepConfirmDetail = true;
    if (window.agencyPortalShowView) window.agencyPortalShowView('myConfirmation');
    window.__farmezKeepConfirmDetail = false;

    const body = document.getElementById('confirmationDetailBody');
    const Flow = flowApi();
    const available = availablePoolCount();
    const skills = (flow.skills || []).join(', ') || flow.workType || '—';
    const offer = flow.offer || {};
    const pending = flow.flowStatus === Flow?.FLOW.OFFER_PENDING;
    const deployed = flow.flowStatus === Flow?.FLOW.WORKERS_DEPLOYED
      || flow.flowStatus === Flow?.FLOW.JOB_IN_PROGRESS
      || flow.flowStatus === Flow?.FLOW.JOB_COMPLETED;
    let actionLabel = '';
    if (pending) actionLabel = 'Confirm offer';
    else if (!deployed) actionLabel = 'Confirm';
    const placeNow = placeLabelSync(flow);
    const place = placeNow || (coordsFromRecord(flow) ? 'Looking up the place…' : '—');
    const salary = offer.workerDailySalary || flow.hourlyRate;
    if (body) {
      body.innerHTML = `
        <article class="confirm-sheet">
          <p class="confirm-kicker">${pending ? 'Pending confirmation' : 'Confirmed offer'}</p>
          <h2>${escapeHtml(flow.jobTitle || 'Job')}</h2>
          <p class="confirm-with">With ${escapeHtml(flow.clientName || 'the client')}</p>
          <div class="confirm-grid">
            <div class="confirm-tile"><span>Place</span><strong id="confirmationPlace">${escapeHtml(place)}</strong></div>
            <div class="confirm-tile"><span>Workers</span><strong>${escapeHtml(String(offer.availableWorkers ?? flow.workersNeeded ?? '—'))}</strong></div>
            <div class="confirm-tile"><span>Daily salary</span><strong>${salary ? formatPesoRate(salary) : '—'}</strong></div>
            <div class="confirm-tile"><span>Dates</span><strong>${escapeHtml(formatDate(flow.startDate))} – ${escapeHtml(formatDate(flow.endDate))}</strong></div>
            <div class="confirm-tile"><span>Work type</span><strong>${escapeHtml(flow.workType || '—')}</strong></div>
            <div class="confirm-tile"><span>Status</span><strong>${pending ? 'Ready to confirm' : 'Client confirmed'}</strong></div>
            <div class="confirm-tile confirm-tile-wide"><span>Skills</span><strong>${escapeHtml(skills)}</strong></div>
          </div>
          ${flow.notes ? `<p class="confirm-notes">${escapeHtml(flow.notes)}</p>` : ''}
          <p class="confirm-notes">${pending ? 'Confirm the offer with the client. They will see it as confirmed.' : `${available} worker${available === 1 ? '' : 's'} available in your pool.`}</p>
          ${actionLabel ? `<div class="confirm-sheet-actions"><button type="button" class="btn-primary-modal" data-action="confirm-workers-review">${escapeHtml(actionLabel)}</button></div>` : ''}
        </article>`;
    }
    const list = document.getElementById('confirmationListPane');
    const pane = document.getElementById('confirmationDetailPane');
    if (list) list.hidden = true;
    if (pane) pane.hidden = false;
    if (!placeNow && coordsFromRecord(flow)) {
      resolvePlaceName(flow).then((name) => {
        const el = document.getElementById('confirmationPlace');
        if (el && state.reviewFlowId === flow.id) el.textContent = name;
      });
    }
  }

  function confirmWorkersFromReview() {
    const Flow = flowApi();
    const flow = resolveRequestFlow(state.reviewFlowId, true);
    if (!flow || !Flow) return;
    if (flow.flowStatus === Flow.FLOW.OFFER_PENDING) {
      confirmOfferWithClient(flow.id);
      return;
    }
    const deployed = flowHasCrew(flow) && (flow.flowStatus === Flow.FLOW.WORKERS_DEPLOYED
      || flow.flowStatus === Flow.FLOW.JOB_IN_PROGRESS
      || flow.flowStatus === Flow.FLOW.JOB_COMPLETED);
    if (deployed) return;
    if (!agencyCanDeployFlow(flow) && flow.flowStatus !== Flow.FLOW.JOB_IN_PROGRESS && flow.flowStatus !== Flow.FLOW.WORKERS_DEPLOYED) {
      return Swal.fire('Not ready', 'Approve this request first, then use Deploy workers in the Action column.', 'info');
    }
    openDeployModal(flow.id);
  }

  function deployFromMatchPane() {
    const Flow = flowApi();
    const flow = resolveRequestFlow(state.activeDetailFlowId, true);
    if (!flow || !Flow) return Swal.fire('Select request', 'Open a client request first.', 'warning');
    const deployed = flowHasCrew(flow) && (flow.flowStatus === Flow.FLOW.WORKERS_DEPLOYED
      || flow.flowStatus === Flow.FLOW.JOB_IN_PROGRESS
      || flow.flowStatus === Flow.FLOW.JOB_COMPLETED);
    if (deployed) return Swal.fire('Already deployed', 'Workers are already on this job.', 'info');
    if (!agencyCanDeployFlow(flow)) {
      return Swal.fire('Not ready', 'Approve this request first, then deploy workers from the Action column or this panel.', 'info');
    }
    const ids = [...document.querySelectorAll('#requestMatchCrew .match-worker-check:checked')]
      .map((box) => box.value)
      .filter((id) => workerFreeForRequest(findWorkerById(id), flow));
    if (!ids.length) return Swal.fire('Select workers', 'Check available workers to deploy. Deployed workers cannot be selected again.', 'warning');
    state.activeDeployFlowId = flow.id;
    state.workerPickMode = 'split';
    confirmDeployWorkers(ids);
  }

  function renderAll() {
    syncRequestsFromFlow();
    syncContractsFromRequests();
    renderVerificationBanner();
    updateKpis();
    renderAgencyProfilingPanels();
    loadFirebaseAgencyMatches();
    renderDashboardPreview();
    renderDashboardContractsPreview();
    renderRecentActivity();
    renderClientRequests();
    renderMyConfirmation();
    renderWorkerPool();
    renderAssignments();
    renderContracts();
    renderMessages();
    renderAnalytics();
    renderProfileForm();
    persistAll();
  }

  function approveRequest(id) {
    const Flow = flowApi();
    const flow = resolveRequestFlow(id, true);
    if (!flow || !Flow) return Swal.fire('Error', 'Could not find this request.', 'warning');
    flow.underReview = true;
    Flow.approveRequest(flow);
    syncRequestsFromFlow();
    persistAll();
    renderAll();
    closeRequestDetailModal();
    const N = notifyApi();
    const clientId = resolveClientRecipientId(flow);
      if (N) {
      N.notifyJob('client', clientId, 'Agency confirmed', `${getAgencyDisplayName()} confirmed "${flow.jobTitle}" and will upload the notarized contract.`, flow.jobId);
      N.notifyJob('agency', resolveAgencyRecipientId(), 'Request confirmed', `You confirmed "${flow.jobTitle}". Upload the notarized contract before deploying workers.`, flow.jobId);
    }
    successPopup('Confirmed', 'Request confirmed. You can deploy workers now from Job Requests → Action. Upload the notarized contract anytime in Contract Vault.');
  }

  function promptAgencyEndArrangement(flowId) {
    const Flow = flowApi();
    const flow = resolveRequestFlow(flowId, true);
    if (!flow || !Flow?.canTerminateArrangement?.(flow)) {
      return Swal.fire('Not available', 'There is no active arrangement to end, or it is already closed.', 'info');
    }
    Swal.fire({
      title: 'End this arrangement?',
      html: '<p style="text-align:left;">You and the client can end this partnership directly. FarmEZ admin will <strong>not</strong> investigate who is at fault.</p>',
      input: 'textarea',
      inputPlaceholder: 'Optional note for the client',
      showCancelButton: true,
      confirmButtonText: 'End arrangement',
      confirmButtonColor: '#c0392b',
    }).then((res) => {
      if (!res.isConfirmed) return;
      try {
        Flow.terminateArrangement(flow, { by: 'agency', reason: res.value || '' });
        const workerIds = flow.deployment?.workerIds || [];
        workerIds.forEach((wid) => {
          const w = findWorkerById(wid);
          if (w && (w.status === 'Assigned' || w.status === 'Deployed')) {
            w.status = 'Available';
            w.deployment = null;
          }
        });
        syncRequestsFromFlow();
        persistAll();
        renderAll();
        closeRequestDetailModal();
        const N = notifyApi();
        const clientId = resolveClientRecipientId(flow);
        if (N) {
          N.notifyJob('client', clientId, 'Arrangement ended', `${getAgencyDisplayName()} ended the arrangement for "${flow.jobTitle}".`, flow.jobId);
        }
        successPopup('Ended', 'The Client–Agency arrangement is closed. Admin did not decide fault.');
      } catch (err) {
        Swal.fire('Could not end', err.message || 'Try again from Contract Vault.', 'error');
      }
    });
  }

  function declineRequest(id) {
    const Flow = flowApi();
    const flow = resolveRequestFlow(id, true);
    if (!flow || !Flow) return Swal.fire('Error', 'Could not find this request.', 'warning');
    Swal.fire({
      title: 'Decline Request',
      input: 'select',
      inputOptions: Flow.DECLINE_REASONS.reduce((o, r) => { o[r] = r; return o; }, {}),
      inputPlaceholder: 'Select a reason',
      showCancelButton: true,
      confirmButtonColor: '#1f7b3e',
      inputValidator: (v) => (!v ? 'Please select a decline reason' : undefined),
    }).then((res) => {
      if (!res.isConfirmed) return;
      Flow.declineRequest(flow, res.value);
      syncRequestsFromFlow();
      persistAll();
      renderAll();
      closeRequestDetailModal();
      const N = notifyApi();
      const clientId = resolveClientRecipientId(flow);
      if (N) {
        N.notifyJob('client', clientId, 'Agency declined', `${getAgencyDisplayName()} declined "${flow.jobTitle}". Choose another agency from the Top 5 list.`, flow.jobId);
      }
      Swal.fire('Declined', 'Client will be notified they may select another agency.', 'info');
    });
  }

  function openChatForFlow(flowId) {
    const flow = resolveRequestFlow(flowId, true);
    if (!flow) return Swal.fire('No chat', 'Could not open chat for this request.', 'info');
    state.activeChatFlowId = flow.id;
    if (window.agencyPortalShowView) window.agencyPortalShowView('messages');
    renderMessages();
  }

  function bindActions() {
    document.getElementById('agencyAttendanceToggle')?.addEventListener('click', toggleAttendanceBoard);

    document.getElementById('anRangePreset')?.addEventListener('change', () => {
      const custom = document.getElementById('anRangeCustomWrap');
      if (custom) custom.style.display = document.getElementById('anRangePreset').value === 'custom' ? 'flex' : 'none';
      renderAnalytics();
    });
    document.getElementById('anRangeFrom')?.addEventListener('change', renderAnalytics);
    document.getElementById('anRangeTo')?.addEventListener('change', renderAnalytics);
    document.getElementById('anRangeApplyBtn')?.addEventListener('click', renderAnalytics);

    document.getElementById('viewAgencyMatchesPopupBtn')?.addEventListener('click', () => {
      openAgencyMatchResultsModal(null);
    });
    document.getElementById('closeAgencyMatchResultsBtn')?.addEventListener('click', closeAgencyMatchResultsModal);
    document.getElementById('agencyMatchResultsDoneBtn')?.addEventListener('click', closeAgencyMatchResultsModal);
    document.getElementById('agencyMatchResultsModal')?.addEventListener('click', (e) => {
      if (e.target.id === 'agencyMatchResultsModal') closeAgencyMatchResultsModal();
    });

    document.body.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      const id = btn.dataset.id;
      const client = btn.dataset.client;
      if (action === 'view-job-scales') {
        const flow = resolveRequestFlow(id, true);
        const record = flow
          ? flowApi()?.flowToAgencyRequest(flow)
          : state.requests.find((item) => item.id === id || item.flowId === id);
        if (record) openJobScaleDetails(record);
        return;
      }
      if (action === 'confirm-posting' || action === 'submit-offer') openSubmitOffer(id);
      if (action === 'confirm-with-client') confirmOfferWithClient(id);
      if (action === 'open-confirmation') {
        closeConfirmationScreen();
        openRequestDetailModal(id);
      }
      if (action === 'confirm-workers-review') confirmWorkersFromReview();
      if (action === 'review-workers') {
        closeRequestDetailModal();
        state.reviewFlowId = id;
        confirmWorkersFromReview();
      }
      if (action === 'approve-request' || action === 'accept-request') {
        approveRequest(id || state.activeDetailFlowId);
        return;
      }
      if (action === 'decline-request') declineRequest(id);
      if (action === 'view-request' || action === 'open-progress') {
        const pressed = e.target.closest('button, a, input, select, textarea');
        if (pressed && pressed !== btn) return;
        state.workerPickMode = null;
        openRequestDetailModal(id);
        return;
      }
      if (action === 'add-worker') {
        state.workerPickMode = 'add';
        openRequestDetailModal(id);
      }
      if (action === 'confirm-add-worker') {
        const picked = [...document.querySelectorAll('#requestMatchCrew .match-worker-check:checked')].map((box) => box.value);
        if (!picked.length) {
          Swal.fire('Select a worker', 'Check the worker to add to this job.', 'info');
          return;
        }
        state.activeDeployFlowId = id;
        state.workerPickMode = 'add';
        confirmDeployWorkers(picked);
      }
      if (action === 'chat-request') { openChatForFlow(id); closeRequestDetailModal(); }
      if (action === 'upload-contract-request') promptUploadContract(id);
      if (action === 'confirm-deploy') {
        closeRequestDetailModal();
        state.reviewFlowId = id;
        confirmWorkersFromReview();
      }
      if (action === 'mark-in-progress') {
        const flow = resolveRequestFlow(id || state.activeDetailFlowId, true);
        if (!flow || !flowApi()) {
          Swal.fire('Not found', 'This job posting could not be opened. Refresh and try again.', 'warning');
          return;
        }
        try {
          flowApi().updateJobStatus(flow, 'job_in_progress');
          syncRequestsFromFlow();
          renderAll();
          if (state.activeDetailFlowId) openRequestDetailModal(state.activeDetailFlowId);
          successPopup('Active', 'This job is now active.');
        } catch (err) {
          Swal.fire('Not yet', err.message || 'Deploy workers before marking this job active.', 'warning');
        }
        return;
      }
      if (action === 'mark-completed') {
        const flow = resolveRequestFlow(id || state.activeDetailFlowId, true);
        if (!flow || !flowApi()) {
          Swal.fire('Not found', 'This job posting could not be opened. Refresh and try again.', 'warning');
          return;
        }
        try {
          flowApi().updateJobStatus(flow, 'job_completed');
          (flow.deployment?.workerIds || []).forEach((wid) => {
            const w = findWorkerById(wid);
            if (w && w.status !== 'Inactive') {
              w.status = w.status === 'Unavailable' ? 'Unavailable' : 'Available';
              if (w.status === 'Unavailable') w.statusBeforeLeave = 'Available';
              else w.deployment = null;
            }
          });
          syncRequestsFromFlow();
          renderAll();
          if (state.activeDetailFlowId) openRequestDetailModal(state.activeDetailFlowId);
          successPopup('Completed', 'This job is completed. The farm owner can confirm it and pay from the contract.');
        } catch (err) {
          Swal.fire('Not yet', err.message || 'This job cannot be completed yet.', 'warning');
        }
        return;
      }
      if (action === 'confirm-payment' || action === 'issue-receipt') {
        openVerifyPayment(id);
        return;
      }
      if (action === 'view-receipt') {
        const flow = resolveRequestFlow(id, true);
        if (!flow?.settlement?.receipt) return;
        Swal.fire({ title: 'Receipt', html: receiptHtml(flow), confirmButtonColor: '#1f7b3e' });
        return;
      }
      if (action === 'save-job-dates') {
        const flow = resolveRequestFlow(id, true);
        if (!flow) return;
        const start = document.getElementById('progressStartDate')?.value || flow.startDate;
        const end = document.getElementById('progressEndDate')?.value || flow.endDate;
        if (start && end && end < start) return Swal.fire('Check the dates', 'The end date has to be on or after the start date.', 'warning');
        flow.startDate = start || flow.startDate;
        flow.endDate = end || flow.endDate;
        flow.dateNeeded = flow.startDate || flow.dateNeeded;
        if (flow.deployment) {
          flow.deployment.startDate = flow.startDate;
          flow.deployment.endDate = flow.endDate;
        }
        (flow.deployment?.workerIds || []).forEach((wid) => {
          const worker = findWorkerById(wid);
          if (!worker?.deployment) return;
          worker.deployment.startDate = flow.startDate;
          worker.deployment.endDate = flow.endDate;
        });
        flowApi()?.upsertFlow(flow);
        syncRequestsFromFlow();
        persistAll();
        renderAll();
        openRequestDetailModal(flow.id);
        successPopup('Date changed', 'The job dates are updated for this crew.');
        return;
      }
      if (action === 'mark-worker-unavailable') {
        const worker = findWorkerById(id);
        const flow = resolveRequestFlow(btn.dataset.flow, true);
        if (!worker) return;
        Swal.fire({
          title: `Unavailable: ${worker.fullName || 'Worker'}`,
          input: 'text',
          inputValue: 'Sickness',
          inputPlaceholder: 'Sickness, injury, or another reason',
          showCancelButton: true,
          confirmButtonText: 'Save',
          confirmButtonColor: '#1f7b3e',
          preConfirm: (value) => {
            const reason = String(value || '').trim();
            if (!reason) {
              Swal.showValidationMessage('Enter why this worker is unavailable.');
              return false;
            }
            return reason;
          },
        }).then((res) => {
          if (!res.isConfirmed || !res.value) return;
          if (worker.deployment) worker.statusBeforeLeave = 'Deployed';
          worker.status = 'Unavailable';
          worker.unavailableReason = res.value;
          if (flow) {
            const tracks = ensureWorkerTracks(flow).map((row) => (
              String(row.workerId) === String(worker.id)
                ? { ...row, status: 'Delayed', note: res.value, unavailableReason: res.value }
                : row
            ));
            flow.deployment.workerTracks = tracks;
            flowApi()?.upsertFlow(flow);
          }
          persistAll();
          renderAll();
          if (flow) openRequestDetailModal(flow.id);
          successPopup('Unavailable', `${worker.fullName || 'This worker'} is unavailable. The other workers stay on the job.`);
        });
        return;
      }
      if (action === 'archive-request') {
        closeRequestDetailModal();
        Swal.fire('Archived', 'Record archived for your history.', 'info');
      }
      if (action === 'esign-contract') {
        promptAgencyEsign();
      }
      if (action === 'extend-contract') promptAgencyExtension(id);
      if (action === 'end-arrangement') {
        promptAgencyEndArrangement(id);
      }
      if (action === 'propose-workers') {
        promptProposeWorkerCount(id);
      }
      if (action === 'request-extension') {
        promptAgencyExtension(id);
      }
      if (action === 'confirm-extension') {
        applyAgencyExtensionDecision(id, true);
      }
      if (action === 'decline-extension') {
        applyAgencyExtensionDecision(id, false);
      }
      if (action === 'message-client' && client) {
        const req = state.requests.find((r) => r.clientName === client);
        if (req?.flowId) openChatForFlow(req.flowId);
      }
      if (action === 'go-match') {
        closeRequestDetailModal();
        openMatchWorkersModal(id);
      }
      if (action === 'open-agency-match') {
        openAgencyMatchResultsModal(btn.dataset.requestId || null);
      }
      if (action === 'deploy-matched') {
        deployFromMatchPane();
        return;
      }
      if (action === 'edit-worker') openWorkerModal(id);
      if (action === 'set-worker-status') promptWorkerStatus(id);
      if (action === 'set-attendance') {
        setTodayAttendance(id, btn.dataset.mark);
        return;
      }
      if (action === 'set-schedule') {
        promptScheduleMark(id);
        return;
      }
      if (action === 'track-worker') {
        const worker = state.workers.find((item) => item.id === id);
        const flow = worker?.deployment?.flowId ? resolveRequestFlow(worker.deployment.flowId, true) : null;
        if (!flow) return Swal.fire('Not deployed', 'This worker is not on a client job yet.', 'info');
        openWorkerTracking(flow, worker.fullName);
      }
      if (action === 'report-user') {
        const flow = resolveRequestFlow(id, false);
        window.FarmEZSupportTickets?.openReportUserModal({
          reporterType: 'agency',
          reportedParty: btn.dataset.client || flow?.clientName || 'Client',
          relatedJobId: flow?.jobId || id,
          subject: `Report regarding ${btn.dataset.client || flow?.clientName || 'client'}`,
        });
      }
      if (action === 'delete-conversation') {
        askDeleteMessage(id);
        return;
      }
      if (action === 'upload-contract-row') promptUploadContract(id);
      if (action === 'resend-contract') {
        const c = state.contracts.find((x) => x.id === id);
        const flow = c ? resolveRequestFlow(c.flowId || c.jobId, false) : null;
        if (!flow?.contract) {
          Swal.fire('No file', 'Upload the agreement before resending it.', 'info');
        } else {
          const N = notifyApi();
          const clientId = resolveClientRecipientId(flow);
          if (N) N.notifyMatch('client', clientId, 'Contract uploaded', `${getAgencyDisplayName()} resent the agreement for "${flow.jobTitle}". Review it in Contract Vault.`, flow.jobId);
          successPopup('Resent', 'The client was notified to review this agreement.');
        }
      }
      if (action === 'view-contract') {
        const c = state.contracts.find((x) => x.id === id);
        const flow = c ? resolveRequestFlow(c.flowId || c.jobId, false) : null;
        const file = flow?.contract || c;
        if (c && file) {
          const Flow = flowApi();
          Swal.fire({
            title: 'Signed contract scan',
            html: `<p style="text-align:left;">${escapeHtml(c.jobTitle)} — ${escapeHtml(c.clientName)}</p>
              <p style="text-align:left;font-size:13px;">Status: ${escapeHtml(c.status)}<br>Source: ${escapeHtml(contractUploadPartyLabel(file || c))}<br>
              File: ${escapeHtml(file.fileName || c.fileName || '—')}</p>
              ${file.notes || c.notes ? `<p style="text-align:left;font-size:13px;">Notes: ${escapeHtml(file.notes || c.notes)}</p>` : ''}
              ${Flow?.contractFileHtml ? Flow.contractFileHtml(file) : ''}`,
            showCancelButton: !!file.fileData,
            cancelButtonText: 'Download',
            confirmButtonText: 'Close',
            confirmButtonColor: '#1f7b3e',
          }).then((res) => {
            if (res.dismiss === Swal.DismissReason.cancel) Flow?.downloadContractFile?.(file);
          });
        }
      }
      if (action === 'view-assignment') {
        const a = state.assignments.find((x) => x.id === id);
        if (!a) return;
        const flow = resolveRequestFlow(a.requestId, true);
        if (flow) {
          state.workerPickMode = null;
          return openRequestDetailModal(flow.id);
        }
        Swal.fire(a.jobTitle, `Client: ${a.clientName}\nWorkers assigned: ${(a.workerIds || []).length}\nStatus: ${a.status}\nLocation: ${a.location}`, 'info');
      }
      if (action === 'update-assignment') {
        const a = state.assignments.find((x) => x.id === id);
        if (!a || !isAgencyVerified()) return;
        Swal.fire({
          title: 'Update Assignment Status',
          input: 'select',
          inputOptions: { 'Pending Assignment': 'Pending Assignment', Deployed: 'Deployed', 'In Progress': 'In Progress', Completed: 'Completed', Cancelled: 'Cancelled' },
          inputValue: a.status,
          showCancelButton: true,
        }).then((res) => {
          if (res.isConfirmed && res.value) {
            a.status = res.value;
            if (res.value === 'Completed') {
              const flow = getFlowRecord(a.requestId);
              if (flow) flowApi().updateJobStatus(flow, 'job_completed');
            }
            syncRequestsFromFlow();
            persistAll();
            renderAll();
          }
        });
      }
    });

    document.getElementById('workerSkillPicker')?.addEventListener('change', (e) => {
      if (e.target.id !== 'workerSkillSelect') return;
      const skill = e.target.value;
      if (!skill || state.workerFormSkills.includes(skill)) return;
      state.workerFormSkills.push(skill);
      renderWorkerSkillTags(state.workerFormSkills);
    });
    document.getElementById('workerStatusFilters')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-worker-status]');
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      state.workerStatusFilter = btn.dataset.workerStatus || 'all';
      document.querySelectorAll('#workerStatusFilters .status-filter').forEach((b) => b.classList.toggle('active', b === btn));
      renderWorkerPool();
    });
    document.getElementById('workerProfileReminderDone')?.addEventListener('click', markWorkerProfilesReviewed);
    document.getElementById('workerProfileReminderLater')?.addEventListener('click', snoozeWorkerProfileReminder);
    document.getElementById('contractClientFilters')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-contract-scope]');
      if (!btn) return;
      state.contractScope = btn.dataset.contractScope || 'active';
      document.querySelectorAll('#contractClientFilters .status-filter').forEach((b) => b.classList.toggle('active', b === btn));
      renderContracts();
    });
    document.getElementById('requestStatusFilters')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.status-filter');
      if (!btn) return;
      state.activeRequestFilter = btn.dataset.filter || 'all';
      document.querySelectorAll('#requestStatusFilters .status-filter').forEach((b) => b.classList.toggle('active', b === btn));
      renderClientRequests();
    });

    document.getElementById('closeScaleDetailsBtn')?.addEventListener('click', closeScaleDetails);
    document.getElementById('scaleDetailsModal')?.addEventListener('click', (e) => {
      if (e.target.id === 'scaleDetailsModal') closeScaleDetails();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const modal = document.getElementById('scaleDetailsModal');
      if (modal && modal.style.display === 'flex') closeScaleDetails();
    });
    document.getElementById('closeRequestDetailModal')?.addEventListener('click', closeRequestDetailModal);
    document.getElementById('requestMatchCrew')?.addEventListener('change', (e) => {
      const input = e.target.closest('.crew-gender-male, .crew-gender-female');
      if (!input) return;
      saveCrewGenderPlan(input);
    });
    document.getElementById('closeSubmitOfferModal')?.addEventListener('click', () => {
      const modal = document.getElementById('submitOfferModal');
      if (modal) modal.style.display = 'none';
    });
    document.getElementById('submitOfferForm')?.addEventListener('submit', submitOfferForm);
    ['offerWorkers', 'offerSalary'].forEach((id) => {
      document.getElementById(id)?.addEventListener('input', refreshOfferTotal);
    });
    document.getElementById('confirmationBackBtn')?.addEventListener('click', () => {
      const back = state.confirmationReturn || 'myConfirmation';
      state.reviewFlowId = null;
      state.confirmationReturn = 'myConfirmation';
      try {
        sessionStorage.removeItem('farmez_agency_confirm_id');
        sessionStorage.removeItem('farmez_agency_confirm_back');
      } catch (e) { /* ignore */ }
      closeConfirmationScreen();
      if (back !== 'myConfirmation') window.agencyPortalShowView?.(back);
    });
    document.body.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const row = e.target.closest?.('tr.confirm-row');
      if (!row || e.target !== row) return;
      e.preventDefault();
      row.click();
    });
    document.getElementById('confirmationFilters')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-confirmation]');
      if (!btn) return;
      state.confirmationFilter = btn.dataset.confirmation;
      document.querySelectorAll('#confirmationFilters .status-filter').forEach((el) => el.classList.remove('active'));
      btn.classList.add('active');
      renderMyConfirmation();
    });
    document.getElementById('closeDeployModal')?.addEventListener('click', closeDeployModal);
    document.getElementById('confirmDeployBtn')?.addEventListener('click', confirmDeployWorkers);

    document.getElementById('requestDetailModal')?.addEventListener('click', (e) => {
      if (e.target.id === 'requestDetailModal') closeRequestDetailModal();
    });
    document.getElementById('deployWorkersModal')?.addEventListener('click', (e) => {
      if (e.target.id === 'deployWorkersModal') closeDeployModal();
    });
    document.getElementById('addCustomSkillBtn')?.addEventListener('click', addCustomWorkerSkill);
    document.getElementById('workerCustomSkill')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); addCustomWorkerSkill(); }
    });
    document.body.addEventListener('click', (e) => {
      const rm = e.target.closest('.remove-custom-skill');
      if (rm) {
        const s = rm.dataset.skill;
        state.workerFormSkills = state.workerFormSkills.filter((x) => x !== s);
        renderWorkerSkillTags(state.workerFormSkills);
      }
    });
    document.body.addEventListener('change', (e) => {
      if (e.target.classList.contains('deploy-worker-check') || e.target.classList.contains('match-worker-check')) {
        const box = e.target;
        const scope = box.closest('[data-worker-cap]');
        const cap = Number(scope?.dataset.workerCap || 0);
        if (box.classList.contains('deploy-worker-check')) {
          state.selectedWorkerIds = [...document.querySelectorAll('#deployWorkersList .deploy-worker-check:checked, .deploy-worker-check:checked')].map((c) => c.value);
          updateDeploySelectionCounter(cap || document.getElementById('deployWorkersList')?.dataset.workerCap, state.selectedWorkerIds.length);
        }
        if (cap && box.checked && scope) {
          const checked = [...scope.querySelectorAll('.deploy-worker-check:checked, .match-worker-check:checked')];
          if (checked.length > cap) {
            box.checked = false;
            if (box.classList.contains('deploy-worker-check')) {
              state.selectedWorkerIds = state.selectedWorkerIds.filter((id) => id !== box.value);
              updateDeploySelectionCounter(cap, state.selectedWorkerIds.length);
            }
            Swal.fire('Worker limit', `You can only select ${cap} ${cap === 1 ? 'worker' : 'workers'} for this request.`, 'info');
          }
        }
      }
      const harvestInput = e.target.closest('[data-harvest-role]');
      if (!harvestInput) return;
      const workerId = harvestInput.dataset.workerId;
      if (!workerId) return;
      if (!state.harvestRanges) state.harvestRanges = {};
      const current = state.harvestRanges[workerId] || {};
      state.harvestRanges[workerId] = { ...current, [harvestInput.dataset.harvestRole]: harvestInput.value };
      renderWorkerPool();
    });
    document.getElementById('conversationList')?.addEventListener('click', (e) => {
      const item = e.target.closest('.conv-item');
      if (!item) return;
      state.activeChatFlowId = item.dataset.flowId;
      renderMessages();
    });
    document.getElementById('chatSendBtn')?.addEventListener('click', () => {
      const input = document.getElementById('chatMessageInput');
      const text = input?.value?.trim();
      if (!text || !state.activeChatFlowId) return;
      const flow = getFlowRecord(state.activeChatFlowId);
      if (flow) {
        const saved = flowApi().addMessage(flow, 'agency', text);
        const N = notifyApi();
        if (N && saved?.clientId) {
          if (typeof N.notifyMessage === 'function') N.notifyMessage('client', saved.clientId, `Message from ${getAgencyDisplayName()}`, text.slice(0, 140), saved.id);
          else N.notifyJob('client', saved.clientId, `Message from ${getAgencyDisplayName()}`, text.slice(0, 140), saved.id);
        }
      }
      input.value = '';
      renderMessages();
    });
    document.getElementById('chatMessageInput')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        document.getElementById('chatSendBtn')?.click();
      }
    });
    ['workerContact', 'workerCommunityPhone'].forEach((id) => {
      document.getElementById(id)?.addEventListener('input', (e) => {
        const next = phLocalDigits(e.target.value);
        if (e.target.value !== next) e.target.value = next;
      });
    });
    document.getElementById('addWorkerNameBtn')?.addEventListener('click', queueWorkerName);
    document.body.addEventListener('click', (e) => {
      const remove = e.target.closest('.remove-worker-name');
      if (!remove) return;
      const index = Number(remove.dataset.index);
      if (!Number.isNaN(index)) pendingWorkerNames.splice(index, 1);
      renderWorkerNameChips();
    });
    document.getElementById('addWorkerForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!isAgencyVerified()) return Swal.fire('Limited', 'Add worker profiles after verification.', 'info');
      const fullName = document.getElementById('workerName')?.value?.trim() || '';
      const editId = document.getElementById('editingWorkerId')?.value;
      if (!fullName) return Swal.fire('Required', 'Enter this worker’s full name.', 'warning');
      const gender = readWorkerGenderValue();
      if (!gender) return Swal.fire('Required', 'Select this worker’s gender.', 'warning');
      const street = document.getElementById('workerStreet')?.value?.trim() || '';
      const city = document.getElementById('workerCity')?.value?.trim() || '';
      const province = document.getElementById('workerProvince')?.value?.trim() || '';
      if (!street || !city || !province) return Swal.fire('Required', 'Enter street, city, and province.', 'warning');
      const dailyRate = Number(document.getElementById('workerDailyRate')?.value);
      if (!Number.isFinite(dailyRate) || dailyRate <= 0) return Swal.fire('Daily rate', 'Enter this worker’s daily rate.', 'warning');
      const shared = {
        gender,
        contact: phStoredNumber(document.getElementById('workerContact')?.value),
        street,
        city,
        province,
        location: [street, city, province].join(', '),
        skills: [...state.workerFormSkills],
        dailyRate,
        experience: parseInt(document.getElementById('workerExperience')?.value, 10) || 0,
        notes: document.getElementById('workerNotes')?.value?.trim() || '',
      };
      if (editId) {
        const w = state.workers.find((x) => String(x.id) === String(editId));
        if (!w) return Swal.fire('Not found', 'This worker is no longer in the list.', 'warning');
        Object.assign(w, shared, { fullName, location: shared.location });
        publishEditedWorker(w);
        successPopup('Saved', 'Worker profile updated.');
      } else {
        state.workers.push({
          id: nextWorkerId(),
          createdAt: new Date().toISOString(),
          ...shared,
          skills: [...shared.skills],
          fullName,
          status: 'Available',
          unavailableReason: '',
          deployment: null,
          agencyId: getAgencyId() || '',
          agency_id: getAgencyId() || '',
        });
        revealWorkerPool();
        successPopup('Created', 'Worker profile added to Worker Management.');
      }
      document.getElementById('addWorkerModal').style.display = 'none';
      e.target.reset();
      pendingWorkerNames = [];
      state.workerFormSkills = [];
      state.editingWorkerId = null;
      renderWorkerSkillTags([]);
      renderAll();
    });
    document.getElementById('agencyProfileForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
    });
    document.getElementById('editAgencyProfileBtn')?.addEventListener('click', () => {
      if (!state.profileEditing) {
        setAgencyProfileEditing(true);
        document.getElementById('agencyName')?.focus();
        return;
      }
      saveAgencyProfile();
    });
    document.getElementById('locationPicker')?.addEventListener('change', (e) => {
      if (!state.profileEditing) return;
      const v = e.target.value;
      if (v && !state.profileServiceAreas.includes(v)) { state.profileServiceAreas.push(v); renderProfileTags(); renderLocationPicker(); }
      e.target.value = '';
    });
    document.body.addEventListener('click', (e) => {
      if (e.target.classList.contains('remove-area')) {
        if (!state.profileEditing) return;
        const tag = e.target.closest('[data-area]');
        if (tag) { state.profileServiceAreas = state.profileServiceAreas.filter((a) => a !== tag.dataset.area); renderProfileTags(); renderLocationPicker(); }
      }
      const svc = e.target.closest('[data-service]');
      if (svc) {
        if (!state.profileEditing) return;
        const s = svc.dataset.service;
        if (state.profileServices.includes(s)) state.profileServices = state.profileServices.filter((x) => x !== s);
        else state.profileServices.push(s);
        renderProfileTags();
      }
      const sk = e.target.closest('[data-skill]');
      if (sk) {
        const s = sk.dataset.skill;
        if (state.workerFormSkills.includes(s)) state.workerFormSkills = state.workerFormSkills.filter((x) => x !== s);
        else state.workerFormSkills.push(s);
        renderWorkerSkillTags(state.workerFormSkills);
      }
    });
    document.getElementById('uploadContractBtn')?.addEventListener('click', () => {
      openUploadContractPicker();
    });
  }

  function getMonthlyRequestCounts(months = 12) {
    const labels = [];
    const data = [];
    const now = new Date();
    let span = Number(months);
    if (!Number.isFinite(span) || span <= 0 || String(months).toLowerCase() === 'all') {
      const earliest = (state.requests || []).reduce((min, r) => {
        const dt = new Date(r.dateNeeded || r.startDate || r.updatedAt || '');
        if (Number.isNaN(dt.getTime())) return min;
        return !min || dt < min ? dt : min;
      }, null);
      if (!earliest) span = 12;
      else {
        span = Math.max(1, (now.getFullYear() - earliest.getFullYear()) * 12 + (now.getMonth() - earliest.getMonth()) + 1);
        span = Math.min(span, 60);
      }
    }
    for (let i = span - 1; i >= 0; i -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      labels.push(span > 12
        ? d.toLocaleDateString(undefined, { month: 'short', year: '2-digit' })
        : d.toLocaleDateString(undefined, { month: 'short' }));
      const y = d.getFullYear();
      const m = d.getMonth();
      data.push(state.requests.filter((r) => {
        const raw = r.dateNeeded || r.startDate || r.updatedAt;
        if (!raw) return false;
        const dt = new Date(raw);
        return !Number.isNaN(dt.getTime()) && dt.getFullYear() === y && dt.getMonth() === m;
      }).length);
    }
    return { labels, data, months: span };
  }

  function applyRequestLookback(preset) {
    const key = 'clientRequests';
    const f = getTabFilter(key);
    const today = new Date();
    const toYmd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    let from = '';
    let to = '';
    if (preset === '6m') {
      const start = new Date(today.getFullYear(), today.getMonth() - 5, 1);
      from = toYmd(start);
      to = toYmd(today);
    } else if (preset === '12m') {
      const start = new Date(today.getFullYear(), today.getMonth() - 11, 1);
      from = toYmd(start);
      to = toYmd(today);
    } else if (preset === '24m') {
      const start = new Date(today.getFullYear(), today.getMonth() - 23, 1);
      from = toYmd(start);
      to = toYmd(today);
    } else {
      from = '';
      to = '';
    }
    f.from = from;
    f.to = to;
    const fromEl = document.getElementById('clientRequestsFilterDateFrom');
    const toEl = document.getElementById('clientRequestsFilterDateTo');
    if (fromEl) fromEl.value = from;
    if (toEl) toEl.value = to;
    renderClientRequests();
  }

  window.AgencyVerifiedPortal = {
    getMonthlyRequestCounts,
    applyRequestLookback,
    notificationVisible: agencyNotificationVisible,
    async init() {
      const hideIdle = () => {
        const el = document.getElementById('pageIdleLoader');
        if (el) el.hidden = true;
      };
      try {
      const Flow = window.JobRequestFlow;
      const agencyId = getAgencyId();
      if (Flow?.hydrate && agencyId) await Flow.hydrate({ agencyId, agencyName: getAgencyDisplayName() });
      initStorage();
      try { healDeployedLaborRequests(); } catch (e) { console.warn('Deploy heal skipped', e); }
      window.addEventListener('farmez:job-flows', () => {
        releaseWorkersNotYetDeployed();
        if (typeof syncRequestsFromFlow === 'function') syncRequestsFromFlow();
        syncRosterFromFlows();
        publishDeployedCrew();
        persistAll();
        renderAll();
      });
      renderWorkerSkillTags([]);
      bindActions();
      window.FarmEZSupportTickets?.mountHelpTicketSection('agencyHelpTicketMount', 'agency');
      notifyApi()?.mountBell({
        recipientType: 'agency',
        getRecipientId: () => resolveAgencyRecipientId(),
        includeNote: agencyNotificationVisible,
        onOpen: (note) => openAgencyNotification(note),
      });
      renderAll();
      window.agencyPortalRefresh = renderAll;
      restoreConfirmationDetail();
      const syncRegistration = () => {
        if (window.farmezAPI?.getAgency) {
          hydrateProfileFromRegistration();
          return;
        }
        let tries = 0;
        const timer = setInterval(() => {
          tries += 1;
          if (window.farmezAPI?.getAgency || tries > 30) {
            clearInterval(timer);
            hydrateProfileFromRegistration();
          }
        }, 150);
      };
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', syncRegistration);
      else syncRegistration();
      } finally {
        hideIdle();
      }
    },
    renderAll,
    closeConfirmationDetail: closeConfirmationScreen,
    isAgencyVerified,
    openAddWorkerModal() {
      if (!isAgencyVerified()) return Swal.fire('Limited', 'Add worker profiles after verification.', 'info');
      openWorkerModal(null);
    },
    openMatchResultsPopup: openAgencyMatchResultsModal,
    openEditWorkerModal: openWorkerModal,
    openNotification: openAgencyNotification,
    setGlobalSearch(q) {
      state.globalSearchQuery = q;
      renderAll();
    },
  };
})();

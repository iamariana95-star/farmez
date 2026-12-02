/**
 * FarmEZ Client Verified Portal — Firestore jobs, agencies, and ratings.
 */
(function () {
  'use strict';

  const LEGACY_CLIENT_STORAGE_KEYS = [
    'farmez_client_jobs',
    'farmez_client_chats',
    'farmez_client_contracts',
    'farmez_client_activity',
    'farmez_client_matches',
    'farmez_viewing_match_job_id',
  ];

  function storageKeys() {
    const clientId = getClientId() || 'session';
    return {
      jobs: `farmez_client_${clientId}_jobs`,
      chats: `farmez_client_${clientId}_chats`,
      contracts: `farmez_client_${clientId}_contracts`,
      activity: `farmez_client_${clientId}_activity`,
      matches: `farmez_client_${clientId}_matches`,
      viewingJob: `farmez_client_${clientId}_viewing_match_job`,
      initFlag: `farmez_client_${clientId}_portal_v2`,
    };
  }

  const SKILL_TAGS = (window.FarmEZLaborTypes && window.FarmEZLaborTypes.SKILL_TAGS) || [
    'Planting', 'Harvesting', 'Cropping', 'Livestock Handling', 'Land Preparation',
    'Weeding', 'Fertilizing', 'Irrigation Support', 'Seedling Preparation', 'Crop Maintenance',
    'Post-Harvest Handling', 'Loading and Hauling', 'Pesticide or Spraying Assistance',
    'Animal Feeding', 'Cleaning Livestock Areas', 'Sugarcane Harvesting', 'Rice Planting', 'Corn Planting',
    'Cattle Care', 'Goat / Sheep Care', 'Poultry Care', 'Swine Care', 'Dairy Assistance',
    'Herd Health Monitoring', 'Milking Assistance', 'Pasture Maintenance', 'Livestock Transport',
    'Barn / Pen Maintenance',
  ];

  let state = {
    jobs: [],
    chats: {},
    contracts: [],
    activity: [],
    matches: {},
    activeChatAgencyId: null,
    activeJobId: null,
    activeChatFlowId: null,
    viewingMatchJobId: null,
    chatFromMatchedFlow: false,
    matchShowAll: false,
    otherAgencyQuery: '',
    selectedSkills: [],
    filterMatched: { location: '', service: '', rate: '', rating: '', verification: '' },
    jobPostingFilter: { search: '', status: '', from: '', to: '' },
    requestPane: 'postings',
    postingStatusTab: 'all',
    jobPostingPage: 1,
    attendanceDateByFlow: {},
    useDatabase: false,
    myAgencyTab: 'active',
    myAgencyDetailId: '',
  };

  const chartInstances = {
    jobsByService: null,
    requestsOverTime: null,
    dashboardTrend: null,
  };

  const CLOSED_STATUSES = ['Completed', 'Job Completed', 'Rated / Archived', 'Cancelled', 'Declined', 'Draft', 'Terminated by Admin', 'Ended by Client/Agency', 'Ended by Parties'];

  function flowApi() {
    return window.JobRequestFlow;
  }

  function notifyApi() {
    return window.FarmEZNotifications;
  }

  function resolveAgencyRecipientId(agency) {
    const reg = window.FarmEZMockRegistry;
    if (!agency) return null;
    return agency.id || reg?.getAgencyByName(agency.name)?.id || null;
  }

  function resolveClientRecipientId() {
    return notifyApi()?.resolveClientRecipient()?.id || null;
  }

  function getClientInfo() {
    try {
      const u = JSON.parse(localStorage.getItem('farmez_user') || '{}');
      return { id: u.id || null, name: u.name || u.fullName || u.full_name || 'Client', email: u.email || '' };
    } catch (e) {
      return { id: null, name: 'Client', email: '' };
    }
  }

  function formatPeso(rate) {
    const Flow = flowApi();
    if (Flow?.formatDailyPeso) return Flow.formatDailyPeso(rate);
    const n = Number(rate);
    if (Number.isNaN(n)) return '—';
    return `₱${n.toLocaleString('en-PH')}/day`;
  }

  function clampDailyRate(rate) {
    const Flow = flowApi();
    if (Flow?.clampDailyRate) return Flow.clampDailyRate(rate);
    const n = Number(rate);
    if (!Number.isFinite(n) || n < 450) return 450;
    return n;
  }

  /** Inclusive calendar days between YYYY-MM-DD start and end. */
  function inclusiveDayCount(startDate, endDate) {
    const s = new Date(startDate);
    const e = new Date(endDate);
    if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || e < s) return 1;
    return Math.floor((e - s) / 86400000) + 1;
  }

  /** Approximate weeks from a date range (for legacy duration_weeks consumers). */
  function deriveDurationWeeks(startDate, endDate) {
    return Math.max(1, Math.ceil(inclusiveDayCount(startDate, endDate) / 7));
  }

  function syncJobsFromFlow() {
    const Flow = flowApi();
    if (!Flow) return;
    const client = getClientInfo();
    const flows = Flow.getFlowsForClient(client.id, client.name).slice().sort((a, b) => {
      const rank = (item) => (item && item.flowStatus === Flow.FLOW.REJECTED ? 0 : 1);
      return rank(a) - rank(b);
    });
    flows.forEach((flow) => {
      if (!flow.jobId) return;
      let job = state.jobs.find((j) => sameJobId(j.id, flow.jobId));
      if (!job) {
        job = {
          id: flow.jobId,
          title: flow.jobTitle || 'Job posting',
          workType: flow.workType || '',
          farmCategory: flow.farmCategory || '',
          skills: flow.skills || [],
          workersNeeded: flow.workersNeeded || 0,
          workersAssigned: 0,
          deploymentStatus: '',
          location: flow.location || '',
          farmSites: Array.isArray(flow.farmSites) ? flow.farmSites : [],
          workerDistributionMode: flow.workerDistributionMode || 'per_farm_quota',
          startDate: flow.startDate || '',
          endDate: flow.endDate || '',
          startTime: flow.startTime || '',
          endTime: flow.endTime || '',
          hourlyRate: flow.hourlyRate || 450,
          notes: '',
          status: Flow.getClientLabel(flow.flowStatus),
          agencyId: flow.agencyId,
          agencyName: flow.agencyName || '',
          datePosted: flow.createdAt || flow.updatedAt || new Date().toISOString(),
        };
        state.jobs.push(job);
      }
      Flow.syncClientJob(job, flow);
      const statusBeforeEnd = flow.flowStatus;
      if (typeof Flow.maybeCompleteIfEnded === 'function') Flow.maybeCompleteIfEnded(flow);
      if (flow.flowStatus !== statusBeforeEnd) Flow.syncClientJob(job, flow);
      const chatKey = Flow.chatKey(flow.jobId, flow.agencyId);
      state.chats[chatKey] = (flow.messages || []).map((m) => ({ ...m, id: m.id || 'msg_' + Math.random().toString(36).slice(2, 7) }));
      if (flow.contract) {
        const idx = state.contracts.findIndex((c) => c.jobId === flow.jobId && c.agencyId === flow.agencyId);
        const row = {
          id: flow.contract.id,
          jobId: flow.jobId,
          jobTitle: flow.jobTitle,
          agencyId: flow.agencyId,
          agencyName: flow.agencyName,
          fileName: flow.contract.fileName,
          contractType: flow.contract.contractType,
          notes: flow.contract.notes,
          status: flow.flowStatus === Flow.FLOW.TERMINATED
            ? 'Ended'
            : (flow.flowStatus === Flow.FLOW.REVISION_REQUESTED || flow.contract.status === 'Revision Requested'
              ? 'Revision Requested'
              : (flow.contract.status || 'Signed scan on file')),
          uploadedDate: flow.contract.uploadedDate,
          uploadedBy: flow.contract.uploadedBy || 'agency',
          flowId: flow.id,
          eSign: flow.contract.eSign || {},
        };
        if (idx >= 0) state.contracts[idx] = row;
        else state.contracts.push(row);
      }
    });
    state.jobs = dedupeJobs(state.jobs);
    const liveJobs = new Set((state.jobs || []).map((job) => String(job.id)));
    state.contracts = (state.contracts || []).filter((contract) => liveJobs.has(String(contract.jobId)));
    ensureMatchesForJobs();
    persistAll();
  }

  let agencyCatalog = [];

  function getClientId() {
    try {
      const u = JSON.parse(localStorage.getItem('farmez_user') || '{}');
      if (u.id == null || u.id === '') return null;
      // Firebase Auth UIDs are strings; do not parseInt (that yields NaN).
      return String(u.id);
    } catch (e) {
      return null;
    }
  }

  function isSeedClientAccount() {
    try {
      const u = JSON.parse(localStorage.getItem('farmez_user') || '{}');
      if (window.FarmEZWorkforceSeed?.isSeedAccount?.(u)) return true;
      if (u && (u.seed === true || u.seeded === true)) return true;
      const email = String(u.email || '').trim().toLowerCase();
      return email.endsWith('@farmez.test');
    } catch (e) {
      return false;
    }
  }

  function isSeedJobRow(job) {
    if (!job) return false;
    if (job.seed === true || job.seeded === true || job._seed === true) return true;
    const id = String(job.id || '');
    return id.startsWith('seed_req_') || id.startsWith('seed_');
  }

  function firestoreDateToIso(value) {
    if (!value) return null;
    if (typeof value === 'string') return value;
    if (value instanceof Date) return value.toISOString();
    if (typeof value.toDate === 'function') {
      try { return value.toDate().toISOString(); } catch (e) { /* ignore */ }
    }
    if (typeof value.seconds === 'number') {
      return new Date(value.seconds * 1000).toISOString();
    }
    return null;
  }

  function normalizeFarmSites(raw) {
    const list = raw?.farmSites || raw?.farm_sites || raw?.locations || [];
    if (Array.isArray(list) && list.length) {
      return list.map((site, index) => ({
        id: site.id || `farm-${index + 1}`,
        name: String(site.name || site.farmName || site.label || `Farm ${index + 1}`).trim() || `Farm ${index + 1}`,
        location: String(site.location || site.address || '').trim(),
        workersNeeded: Math.max(0, Number(site.workersNeeded ?? site.workers_needed ?? 0) || 0),
        latitude: site.latitude != null ? Number(site.latitude) : (site.lat != null ? Number(site.lat) : null),
        longitude: site.longitude != null ? Number(site.longitude) : (site.lng != null ? Number(site.lng) : null),
      }));
    }
    const location = String(raw?.location || '').trim();
    const workersNeeded = Number(raw?.workersNeeded ?? raw?.workers_needed ?? 0) || 0;
    if (!location && !workersNeeded) return [];
    return [{
      id: 'farm-1',
      name: 'Primary farm',
      location: location || 'Negros Occidental',
      workersNeeded: Math.max(1, workersNeeded || 1),
      latitude: raw?.latitude != null ? Number(raw.latitude) : (raw?.lat != null ? Number(raw.lat) : null),
      longitude: raw?.longitude != null ? Number(raw.longitude) : (raw?.lng != null ? Number(raw.lng) : null),
    }];
  }

  function farmSitesSummary(sites) {
    const list = Array.isArray(sites) ? sites : [];
    if (!list.length) return '';
    return list.map((site) => {
      const workers = Number(site.workersNeeded) || 0;
      return `${site.name || 'Farm'}: ${site.location || '—'} (${workers} worker${workers === 1 ? '' : 's'})`;
    }).join(' · ');
  }

  function normalizeLaborRequest(raw) {
    if (!raw) return null;
    const skills = raw.skills || raw.skill_tags || [];
    const farmSites = normalizeFarmSites(raw);
    const workersFromSites = farmSites.reduce((sum, site) => sum + (Number(site.workersNeeded) || 0), 0);
    const primary = farmSites[0] || null;
    return {
      id: raw.id,
      title: raw.title || 'Untitled request',
      workType: raw.workType || raw.work_type || (skills[0] || ''),
      skills: Array.isArray(skills) ? skills : [],
      farmCategory: raw.farmCategory || raw.farm_category || 'General Agriculture',
      workersNeeded: workersFromSites || Number(raw.workersNeeded ?? raw.workers_needed ?? 1) || 1,
      workersAssigned: Number(raw.workersAssigned ?? raw.workers_assigned ?? 0) || 0,
      deploymentStatus: raw.deploymentStatus || raw.deployment_status || 'Not Yet Assigned',
      location: primary?.location || raw.location || '',
      farmSites,
      workerDistributionMode: raw.workerDistributionMode || raw.worker_distribution_mode || 'per_farm_quota',
      startDate: raw.startDate || raw.start_date || '',
      endDate: raw.endDate || raw.end_date || '',
      startTime: raw.startTime || raw.start_time || '',
      endTime: raw.endTime || raw.end_time || '',
      durationWeeks: (() => {
        const start = raw.startDate || raw.start_date || '';
        const end = raw.endDate || raw.end_date || '';
        if (start && end) return deriveDurationWeeks(start, end);
        return Number(raw.durationWeeks ?? raw.duration_weeks ?? 1) || 1;
      })(),
      hourlyRate: Number(raw.hourlyRate ?? raw.hourly_rate ?? 0) || 0,
      experienceYears: Number(raw.experienceYears ?? raw.experience_years ?? 0) || 0,
      notes: raw.notes || '',
      status: raw.status || 'Matching Agencies',
      agencyId: raw.agencyId || raw.selected_agency_id || null,
      chosenAgencyId: raw.chosenAgencyId || raw.chosen_agency_id || raw.selected_agency_id || raw.agencyId || null,
      agencyName: raw.agencyName || raw.agency_name || '—',
      datePosted: firestoreDateToIso(raw.datePosted || raw.date_posted || raw.created_at) || new Date().toISOString(),
      lat: primary?.latitude != null ? primary.latitude : (raw.lat != null ? raw.lat : (raw.latitude != null ? Number(raw.latitude) : null)),
      lng: primary?.longitude != null ? primary.longitude : (raw.lng != null ? raw.lng : (raw.longitude != null ? Number(raw.longitude) : null)),
      latitude: primary?.latitude != null ? primary.latitude : (raw.latitude != null ? Number(raw.latitude) : (raw.lat != null ? Number(raw.lat) : null)),
      longitude: primary?.longitude != null ? primary.longitude : (raw.longitude != null ? Number(raw.longitude) : (raw.lng != null ? Number(raw.lng) : null)),
      profile: raw.profile || null,
    };
  }

  function isJobActiveOngoing(job) {
    return !CLOSED_STATUSES.includes(job?.status);
  }

  function computeJobKpis(jobs) {
    const list = jobs || [];
    const total = list.length;
    const active = list.filter(isJobActiveOngoing).length;
    const completed = list.filter((j) => ['Completed', 'Job Completed', 'Rated / Archived'].includes(j.status)).length;
    const workersHired = list.reduce((sum, j) => sum + (Number(j.workersAssigned) || 0), 0);
    return { total, active, completed, workersHired };
  }

  function buildRequestsOverTimeSeries(jobs, monthsBack) {
    const months = monthsBack || 6;
    const labels = [];
    const counts = [];
    const now = new Date();
    for (let i = months - 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      labels.push(d.toLocaleString('default', { month: 'short' }));
      const y = d.getFullYear();
      const m = d.getMonth();
      counts.push((jobs || []).filter((j) => {
        const posted = new Date(j.datePosted || 0);
        return !Number.isNaN(posted.getTime()) && posted.getFullYear() === y && posted.getMonth() === m;
      }).length);
    }
    return { labels, counts };
  }

  function dashboardTrendSelection() {
    const preset = document.getElementById('dashTrendPreset')?.value || '6m';
    const fromInput = document.getElementById('dashTrendFrom')?.value || '';
    const toInput = document.getElementById('dashTrendTo')?.value || '';
    const Range = window.FarmEZAnalyticsRange;
    if (preset === '6m' || !Range) {
      const now = new Date();
      const start = new Date(now.getFullYear(), now.getMonth() - 5, 1);
      const end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
      return { preset: '6m', from: start.getTime(), to: end.getTime(), label: 'Job requests posted in the last 6 months' };
    }
    const range = Range.resolveRange(preset, fromInput, toInput);
    let label = 'Job requests posted in the selected range';
    if (preset === 'all') label = 'Job requests posted, all time';
    else if (preset === 'custom') label = `Job requests posted ${range.fromYmd} to ${range.toYmd}`;
    else {
      const text = document.getElementById('dashTrendPreset')?.selectedOptions?.[0]?.text || 'Selected range';
      label = `Job requests posted · ${text}`;
    }
    return { preset, from: range.from, to: range.to, label };
  }

  function buildSeriesBetween(jobs, fromMs, toMs, bucket) {
    const labels = [];
    const counts = [];
    const start = new Date(fromMs);
    const end = new Date(toMs);
    if (bucket === 'day') {
      const cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate());
      const last = new Date(end.getFullYear(), end.getMonth(), end.getDate());
      let guard = 0;
      while (cursor <= last && guard < 62) {
        labels.push(cursor.toLocaleString('default', { month: 'short', day: 'numeric' }));
        const y = cursor.getFullYear();
        const m = cursor.getMonth();
        const d = cursor.getDate();
        counts.push((jobs || []).filter((j) => {
          const posted = new Date(j.datePosted || 0);
          return !Number.isNaN(posted.getTime()) && posted.getFullYear() === y && posted.getMonth() === m && posted.getDate() === d;
        }).length);
        cursor.setDate(cursor.getDate() + 1);
        guard += 1;
      }
      return { labels, counts };
    }
    const cursor = new Date(start.getFullYear(), start.getMonth(), 1);
    const last = new Date(end.getFullYear(), end.getMonth(), 1);
    let guard = 0;
    while (cursor <= last && guard < 60) {
      const sameYear = cursor.getFullYear() === new Date().getFullYear();
      labels.push(cursor.toLocaleString('default', { month: 'short', year: sameYear ? undefined : '2-digit' }));
      const y = cursor.getFullYear();
      const m = cursor.getMonth();
      counts.push((jobs || []).filter((j) => {
        const posted = new Date(j.datePosted || 0);
        return !Number.isNaN(posted.getTime()) && posted.getFullYear() === y && posted.getMonth() === m;
      }).length);
      cursor.setMonth(cursor.getMonth() + 1);
      guard += 1;
    }
    return { labels, counts };
  }

  function buildJobsByServiceSeries(jobs) {
    const skillCount = {};
    (jobs || []).forEach((j) => {
      const tags = (j.skills && j.skills.length) ? j.skills : (j.workType ? [j.workType] : ['Other']);
      tags.forEach((s) => { skillCount[s] = (skillCount[s] || 0) + 1; });
    });
    const entries = Object.entries(skillCount).sort((a, b) => b[1] - a[1]).slice(0, 8);
    return {
      labels: entries.map(([k]) => k),
      counts: entries.map(([, v]) => v),
    };
  }

  function destroyChart(key) {
    if (chartInstances[key]) {
      try { chartInstances[key].destroy(); } catch (e) { /* ignore */ }
      chartInstances[key] = null;
    }
  }

  function renderOrUpdateChart(key, canvasId, config) {
    if (typeof Chart === 'undefined') return null;
    const canvas = document.getElementById(canvasId);
    if (!canvas) return null;
    destroyChart(key);
    // Also dispose any Chart.js instance already bound to this canvas (e.g. boot placeholder).
    if (typeof Chart.getChart === 'function') {
      const existing = Chart.getChart(canvas);
      if (existing) {
        try { existing.destroy(); } catch (e) { /* ignore */ }
      }
    }
    chartInstances[key] = new Chart(canvas.getContext('2d'), config);
    return chartInstances[key];
  }

  function getAgencyCatalog() {
    return agencyCatalog;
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

  function uid() {
    return 'job_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function yearsInServiceLabel(value) {
    if (value == null || value === '') return 'Years not added yet';
    const count = Number(value);
    if (!Number.isFinite(count)) return 'Years not added yet';
    return `${count} ${count === 1 ? 'year' : 'years'} in service`;
  }

  function formatDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function formatTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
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

  function formatClock(value) {
    if (!value) return '';
    const match = String(value).match(/^(\d{1,2}):(\d{2})/);
    if (!match) return '';
    const d = new Date();
    d.setHours(Number(match[1]), Number(match[2]), 0, 0);
    return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  }

  function formatDateRange(record) {
    const start = formatDate(record?.startDate);
    const end = formatDate(record?.endDate);
    if (start === '—' && (!record?.endDate || end === '—')) return start;
    if (!record?.endDate || start === end) return start;
    return `${start} – ${end}`;
  }

  function formatSchedule(record) {
    return formatDateRange(record);
  }

  function scheduleLines(record) {
    return {
      dates: formatDateRange(record),
      clockIn: formatClock(record?.startTime) || '—',
      clockOut: formatClock(record?.endTime) || '—',
    };
  }

  function scheduleCardHtml(record) {
    const shift = scheduleLines(record);
    return `<p style="font-size:12px;color:#5a7f6a;margin:4px 0;">${escapeHtml(shift.dates)}</p>
      <p style="font-size:12px;color:#5a7f6a;margin:4px 0;">Clock in ${escapeHtml(shift.clockIn)} · Clock out ${escapeHtml(shift.clockOut)}</p>`;
  }

  /** Backend scores are 0–1. Stored PHP scores are already 0–100. */
  function toMatchPercent(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n <= 1 ? Math.round(n * 100) : Math.round(n);
  }

  function jobPostedAt(job) {
    const raw = job?.datePosted || job?.date_posted || job?.createdAt || job?.created_at || job?.updatedAt || 0;
    const time = new Date(raw).getTime();
    return Number.isFinite(time) ? time : 0;
  }

  function sortJobsNewestFirst(jobs) {
    return [...(jobs || [])].sort((a, b) => {
      const diff = jobPostedAt(b) - jobPostedAt(a);
      if (diff !== 0) return diff;
      return String(b.id || '').localeCompare(String(a.id || ''));
    });
  }

  function sameJobId(a, b) {
    return String(a == null ? '' : a) === String(b == null ? '' : b);
  }

  function dedupeJobs(jobs) {
    const byId = new Map();
    // Later copies win so a freshly posted/updated row replaces a stale twin.
    (jobs || []).forEach((job) => {
      if (!job?.id) return;
      byId.set(String(job.id), job);
    });
    const unique = sortJobsNewestFirst([...byId.values()]);
    const seen = new Map();
    const kept = [];
    unique.forEach((job) => {
      const print = [
        String(job.title || '').trim().toLowerCase(),
        job.startDate || '',
        job.endDate || '',
        String(job.id || ''),
      ].join('::');
      if (seen.has(print)) return;
      seen.set(print, true);
      kept.push(job);
    });
    return kept;
  }

  function jobStillAwaitingAgencyChoice(job) {
    const status = String(job?.status || '');
    return [
      'Request Posted',
      'Matched Agencies Found',
      'Posted',
      'Matching Agencies',
      'Agencies Matched',
      'Draft',
    ].includes(status);
  }

  function isCommittedAgencyFlow(flow, Flow) {
    if (!flow?.flowStatus || !Flow?.FLOW) return false;
    const status = flow.flowStatus;
    return status !== Flow.FLOW.MATCHED
      && status !== Flow.FLOW.REQUEST_POSTED
      && status !== Flow.FLOW.REJECTED;
  }

  function chosenAgencyId(job) {
    if (!job) return null;
    if (job.chosenAgencyId) return String(job.chosenAgencyId);

    const Flow = flowApi();
    if (Flow) {
      const client = getClientInfo();
      const selected = Flow.getFlowsForClient(client.id, client.name)
        .filter((flow) => sameJobId(flow.jobId, job.id) && isCommittedAgencyFlow(flow, Flow))
        .sort((a, b) => (Date.parse(b.updatedAt || b.createdAt || '') || 0) - (Date.parse(a.updatedAt || a.createdAt || '') || 0));
      if (selected.length) return String(selected[0].agencyId);
    }

    if (jobStillAwaitingAgencyChoice(job)) return null;
    return job.agencyId ? String(job.agencyId) : null;
  }

  function agencyLockedOut(job, agencyId) {
    const chosen = chosenAgencyId(job);
    return !!(chosen && String(chosen) !== String(agencyId));
  }

  function applyRequestPane() {
    const postings = document.getElementById('requestPostingsPane');
    const matches = document.getElementById('requestMatchesPane');
    if (postings) postings.hidden = false;
    if (matches) matches.hidden = true;
    document.querySelectorAll('#requestSectionTabs [data-request-pane]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.requestPane === state.requestPane);
    });
    document.querySelectorAll('#postingStatusTabs [data-posting-tab]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.postingTab === state.postingStatusTab);
    });
  }

  function showRequestPane() {
    state.requestPane = 'postings';
    applyRequestPane();
  }

  let idleLoaderTimer = null;

  function setIdleLoader(visible, message) {
    const el = document.getElementById('pageIdleLoader');
    if (!el) return;
    const title = document.getElementById('pageIdleLoaderText');
    if (title && message) title.textContent = message;
    if (idleLoaderTimer) {
      clearTimeout(idleLoaderTimer);
      idleLoaderTimer = null;
    }
    el.hidden = !visible;
    // Never leave the full-page blocker up if Firebase/API init stalls.
    if (visible) {
      idleLoaderTimer = setTimeout(() => {
        el.hidden = true;
        idleLoaderTimer = null;
      }, 12000);
    }
  }

  function withTimeout(promise, ms, label) {
    let timer = null;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label || 'Request'} timed out`)), ms);
    });
    return Promise.race([Promise.resolve(promise), timeout]).finally(() => {
      if (timer) clearTimeout(timer);
    });
  }

  function getAgency(id) {
    const sid = String(id);
    return getAgencyCatalog().find((a) => String(a.id) === sid) || null;
  }

  function mockAgencyFallback() {
    const mock = window.FarmEZMockRegistry?.MOCK_AGENCIES;
    if (!Array.isArray(mock) || !mock.length) return [];
    return mock.map((agency) => normalizeAgencyCard({
      ...agency,
      is_verified: true,
      verified: true,
      available_workers: agency.availableWorkers || 8,
      job_types: agency.jobTypes || agency.services || ['Harvesting', 'Planting', 'Weeding'],
      hourlyRate: agency.hourlyRate || 500,
    })).filter(Boolean);
  }

  async function loadAgenciesFromDatabase() {
    try {
      if (window.farmezAPI?.waitForAuth) {
        await withTimeout(window.farmezAPI.waitForAuth(), 8000, 'Auth wait').catch(() => null);
      }
      const data = await farmezAPI.getVerifiedAgencies();
      let ratings = [];
      try {
        if (typeof farmezAPI.listAgencyRatings === 'function') {
          ratings = await farmezAPI.listAgencyRatings() || [];
        }
      } catch (e) { /* ratings stay blank until they exist */ }
      agencyCatalog = (Array.isArray(data) ? data : []).map((a) => {
        const card = normalizeAgencyCard(a);
        const mine = ratings.filter((r) => String(r.agencyId) === String(a.id));
        if (mine.length) {
          const average = mine.reduce((sum, r) => sum + Number(r.score || 0), 0) / mine.length;
          card.rating = Math.round(average * 10) / 10;
          card.ratingCount = mine.length;
        }
        return card;
      }).filter(Boolean);
      if (!agencyCatalog.length) {
        console.warn('No verified agencies from Firebase; using local demo agencies.');
        agencyCatalog = mockAgencyFallback();
      }
      return agencyCatalog.length > 0;
    } catch (e) {
      console.warn('Could not load agencies. Check your connection and try again.', e);
      agencyCatalog = mockAgencyFallback();
      return agencyCatalog.length > 0;
    }
  }

  async function loadJobsFromDatabase() {
    const clientId = getClientId();
    if (!clientId) {
      console.warn('No client id in session; cannot load Firebase jobs.');
      return false;
    }
    try {
      if (window.farmezAPI?.waitForAuth) {
        const uid = await withTimeout(window.farmezAPI.waitForAuth(), 8000, 'Auth wait').catch(() => null);
        if (uid && String(uid) !== String(clientId)) {
          console.warn('Session client id does not match Firebase auth uid', { clientId, uid });
        }
        if (!uid) {
          console.warn('Firebase auth is not signed in; jobs query may be empty.');
        }
      }
      const requests = await farmezAPI.getLaborRequestsByClient(clientId);
      const remoteJobs = dedupeJobs((requests || []).map(normalizeLaborRequest).filter(Boolean)
        .sort((a, b) => new Date(b.datePosted || 0) - new Date(a.datePosted || 0)));
      // Empty remote should not wipe local draft/history; let initStorage merge local.
      if (!remoteJobs.length) {
        console.info('No Firebase labor_requests for this client yet.');
        return false;
      }
      state.jobs = remoteJobs;
      state.matches = {};
      await Promise.all(state.jobs.map(async (job) => {
        if (job.id) {
          try {
            const matches = await farmezAPI.getMatchesForRequest(job.id);
            if (Array.isArray(matches) && matches.length) {
              state.matches[job.id] = matches.map((m) => ({
                id: m.agency_id || m.agencyId,
                agencyId: m.agency_id || m.agencyId,
                name: m.agency_name || m.name || 'Matched Agency',
                score: toMatchPercent(m.score ?? m.compatibility_score ?? 0),
                breakdown: m.breakdown || {},
                verified: true,
                fromFirebase: true,
              }));
            }
          } catch (e) { /* no matches */ }
        }
      }));
      state.useDatabase = true;
      persistAll();
      return true;
    } catch (e) {
      console.warn('Could not load jobs from database', e);
      return false;
    }
  }

  function addActivity(text, icon) {
    state.activity.unshift({
      id: 'act_' + Date.now(),
      text,
      icon: icon || 'fa-bell',
      time: new Date().toISOString(),
    });
    state.activity = state.activity.slice(0, 20);
    save(storageKeys().activity, state.activity);
  }

  function persistAll() {
    save(storageKeys().jobs, state.jobs);
    save(storageKeys().chats, state.chats);
    save(storageKeys().contracts, state.contracts);
    save(storageKeys().activity, state.activity);
    save(storageKeys().matches, state.matches);
    if (state.viewingMatchJobId) {
      save(storageKeys().viewingJob, state.viewingMatchJobId);
    }
  }

  function sortByCompatibility(agencies) {
    return [...agencies].sort((a, b) => {
      const diff = (Number(b.compatibility) || 0) - (Number(a.compatibility) || 0);
      if (diff !== 0) return diff;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });
  }

  function rankAgencies(job, agencies) {
    return [...agencies].sort((a, b) => {
      const fill = (crewCanFill(job, b) ? 1 : 0) - (crewCanFill(job, a) ? 1 : 0);
      if (fill !== 0) return fill;
      const diff = (Number(b.compatibility) || 0) - (Number(a.compatibility) || 0);
      if (diff !== 0) return diff;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });
  }

  function getJobForRecommendations() {
    if (state.viewingMatchJobId && state.matches[state.viewingMatchJobId]?.length) {
      return state.jobs.find((j) => j.id === state.viewingMatchJobId) || null;
    }
    const withMatches = state.jobs
      .filter((j) => state.matches[j.id]?.length)
      .sort((a, b) => new Date(b.datePosted || 0) - new Date(a.datePosted || 0));
    if (withMatches.length) return withMatches[0];
    const matching = state.jobs
      .filter((j) => ['Posted', 'Matching Agencies'].includes(j.status))
      .sort((a, b) => new Date(b.datePosted || 0) - new Date(a.datePosted || 0));
    return matching[0] || state.jobs[0] || null;
  }

  function ensureMatchesForJobs() {
    if (!getAgencyCatalog().length || !state.jobs.length) return;
    state.jobs.forEach((job) => {
      if (!state.matches[job.id]?.length) {
        matchAgenciesForJob(job);
        return;
      }
      state.matches[job.id] = rankAgencies(job,
        state.matches[job.id].map((a) => {
          const normalized = normalizeAgencyCard(a);
          if (!normalized) return null;
          const scored = scoreAgencyMatch(job, normalized);
          return {
            ...normalized,
            compatibility: scored.score,
            breakdown: scored.breakdown,
          };
        }).filter(Boolean)
      );
    });
    save(storageKeys().matches, state.matches);
  }

  function getMatchedListForView() {
    let list;
    if (state.viewingMatchJobId && state.matches[state.viewingMatchJobId]) {
      list = state.matches[state.viewingMatchJobId];
    } else {
      list = getMatchedAgenciesList();
    }
    return sortByCompatibility(list.map((a) => normalizeAgencyCard(a)).filter(Boolean));
  }

  function initStorage() {
    const KEYS = storageKeys();
    if (!localStorage.getItem(KEYS.initFlag)) {
      LEGACY_CLIENT_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));
      [
        KEYS.jobs,
        KEYS.chats,
        KEYS.contracts,
        KEYS.activity,
        KEYS.matches,
        KEYS.viewingJob,
      ].forEach((key) => localStorage.removeItem(key));
      localStorage.setItem(KEYS.initFlag, '1');
    }

    state.viewingMatchJobId = load(KEYS.viewingJob, null);
    state.chats = load(KEYS.chats, {});
    state.contracts = load(KEYS.contracts, []);
    state.activity = load(KEYS.activity, []);

    const allowSeed = isSeedClientAccount();
    const stripSeedJobs = (jobs) => (Array.isArray(jobs) ? jobs : []).filter((job) => allowSeed || !isSeedJobRow(job));

    if (state.useDatabase) {
      state.jobs = stripSeedJobs(state.jobs);
      const jobIds = new Set(state.jobs.map((j) => j.id));
      state.contracts = state.contracts.filter((c) => jobIds.has(c.jobId));
      Object.keys(state.matches || {}).forEach((jobId) => {
        if (!jobIds.has(jobId)) delete state.matches[jobId];
      });
      Object.keys(state.chats || {}).forEach((key) => {
        const jobId = String(key).split('::')[0];
        if (jobId && !jobIds.has(jobId) && !state.jobs.some((j) => String(j.id) === jobId)) delete state.chats[key];
      });
      ensureMatchesForJobs();
      syncJobsFromFlow();
      persistAll();
      return;
    }

    state.jobs = stripSeedJobs(load(KEYS.jobs, []));
    state.matches = load(KEYS.matches, {});

    Object.keys(state.matches).forEach((jobId) => {
      if (!state.jobs.find((j) => j.id === jobId)) delete state.matches[jobId];
    });

    ensureMatchesForJobs();
    syncJobsFromFlow();
    // After flow sync, drop any seed rows a name-match might have injected for real accounts.
    if (!allowSeed) {
      state.jobs = stripSeedJobs(state.jobs);
      const jobIds = new Set(state.jobs.map((j) => String(j.id)));
      state.contracts = (state.contracts || []).filter((c) => jobIds.has(String(c.jobId)));
      Object.keys(state.matches || {}).forEach((jobId) => {
        if (!jobIds.has(String(jobId))) delete state.matches[jobId];
      });
    }
    persistAll();
  }

  function matchingConfig() {
    return window.FarmEZMatchingConfig || null;
  }

  function activeMatchWeights() {
    const cfg = matchingConfig();
    return cfg?.getActiveWeights?.() || {
      skillMatch: 0.30,
      locationProximity: 0.20,
      workerCapacity: 0.15,
      rateMatch: 0.10,
      experience: 0.10,
      rating: 0.15, // 15% — agency ratings (explicit)
    };
  }

  // Prefer shared config; keep local aliases for existing call sites.
  const MATCH_WEIGHTS = activeMatchWeights();
  const MATCH_TOP_N = matchingConfig()?.TOP_N || 10;
  const MATCH_MIN = matchingConfig()?.MATCH_MIN || 50;
  const MATCH_STRONG = matchingConfig()?.MATCH_STRONG || 75;

  function jaccardSkills(jobSkills, agencyTypes) {
    const req = new Set((jobSkills || []).map((s) => String(s).toLowerCase().trim()).filter(Boolean));
    const ag = new Set((agencyTypes || []).map((s) => String(s).toLowerCase().trim()).filter(Boolean));
    if (!req.size || !ag.size) return 0;
    const intersection = [...req].filter((s) => ag.has(s)).length;
    return intersection / new Set([...req, ...ag]).size;
  }

  function locationFitScore(job, agency) {
    const jobLoc = String(job?.location || '').toLowerCase();
    const area = String(agency?.serviceArea || '').toLowerCase();
    if (!jobLoc || !area) return 0.5;
    const city = jobLoc.split(',')[0].trim();
    if (city && area.includes(city)) return 1;
    if (jobLoc.includes('negros') && area.includes('negros')) return 0.75;
    const tokens = jobLoc.split(/[\s,]+/).filter((t) => t.length > 3);
    if (tokens.some((t) => area.includes(t))) return 0.55;
    return 0.2;
  }

  function rateFitScore(jobRate, agencyRate) {
    const jr = Number(jobRate) || 0;
    const ar = Number(agencyRate) || 0;
    if (!jr || !ar) return 0.5;
    if (jr >= 450 && jr <= 500 && ar >= 450 && ar <= 500) {
      const diff = Math.abs(jr - ar);
      return Math.max(0, 1 - diff / 50);
    }
    const diff = Math.abs(jr - ar);
    return Math.max(0, 1 - diff / Math.max(jr, 1));
  }

  const crewRecordCache = new Map();

  function crewRecords(agency) {
    const cacheId = String(agency?.id || agency?.agency_id || '');
    if (cacheId && crewRecordCache.has(cacheId)) return crewRecordCache.get(cacheId);
    const byId = new Map();
    const add = (worker) => {
      if (!worker) return;
      const id = String(worker.id || worker.worker_id || '');
      const skills = Array.isArray(worker.skills) ? worker.skills : [];
      const experience = Number(worker.experience ?? worker.years_experience ?? worker.yearsExperience);
      const status = worker.status || (worker.is_available === false ? 'Unavailable' : 'Available');
      const row = {
        id,
        fullName: worker.fullName || worker.name || '',
        skills,
        experience: Number.isFinite(experience) ? experience : 0,
        status,
        location: worker.location || [worker.city, worker.province].filter(Boolean).join(', '),
        dailyRate: Number(worker.dailyRate || worker.daily_rate || worker.rate) || 0,
        contact: worker.contact || worker.phone || '',
        phone: worker.phone || worker.contact || '',
      };
      const key = id || `anon-${byId.size}`;
      const prior = byId.get(key);
      byId.set(key, prior ? {
        ...prior,
        ...row,
        fullName: row.fullName || prior.fullName,
        location: row.location || prior.location,
        dailyRate: row.dailyRate || prior.dailyRate,
        skills: skills.length ? skills : prior.skills,
        contact: row.contact || prior.contact || '',
        phone: row.phone || prior.phone || row.contact || prior.contact || '',
      } : row);
    };
    (Array.isArray(agency?.crew) ? agency.crew : []).forEach(add);
    readAgencyRoster(agency?.id).forEach(add);
    const list = [...byId.values()];
    if (cacheId) crewRecordCache.set(cacheId, list);
    return list;
  }

  function jobSkillNames(job) {
    const named = (job?.skills || []).map((skill) => String(skill || '').trim()).filter(Boolean);
    if (named.length) return named;
    return job?.workType ? [String(job.workType)] : [];
  }

  function workerFitsJob(worker, job) {
    const status = String(worker?.status || '').trim().toLowerCase();
    if (worker?.is_available === false || worker?.is_available === 0) return false;
    if (['deployed', 'assigned', 'unavailable', 'inactive'].includes(status)) return false;
    if (status && status !== 'available' && status !== 'active') return false;
    if (worker?.deployment?.flowId) return false;
    const needed = jobSkillNames(job);
    if (!needed.length) return true;
    if (window.FarmEZLaborTypes?.skillsOverlap) {
      const own = [].concat(worker?.skills || [], worker?.skill_tags || [], worker?.workTypes || [], worker?.jobTypes || []);
      return window.FarmEZLaborTypes.skillsOverlap(own, needed);
    }
    const have = new Set((worker.skills || []).map((skill) => String(skill).trim().toLowerCase()));
    return needed.some((skill) => have.has(String(skill).trim().toLowerCase()));
  }

  function qualifiedCrew(job, agency) {
    return crewRecords(agency).filter((worker) => workerFitsJob(worker, job));
  }

  function proposedTeam(job, agency) {
    const needed = Math.max(1, Number(job?.workersNeeded) || 1);
    return qualifiedCrew(job, agency)
      .slice()
      .sort((a, b) => b.experience - a.experience)
      .slice(0, needed);
  }

  function crewCanFill(job, agency) {
    const crew = crewRecords(agency);
    if (!crew.length) return true;
    const needed = Math.max(1, Number(job?.workersNeeded) || 1);
    return qualifiedCrew(job, agency).length >= needed;
  }

  function capacityFitScore(job, agency) {
    const needed = Math.max(1, Number(job?.workersNeeded) || 1);
    const crew = crewRecords(agency);
    const available = crew.length
      ? qualifiedCrew(job, agency).length
      : (agency?.availableWorkers == null ? 0 : Number(agency.availableWorkers));
    return Math.min(1, available / needed);
  }

  function experienceFitScore(job, agency) {
    const team = proposedTeam(job, agency);
    if (!team.length) return 0;
    const wanted = Number(job?.experienceYears) || 0;
    if (wanted > 0) {
      const met = team.filter((worker) => (Number(worker.experience) || 0) >= wanted).length;
      return met / team.length;
    }
    const average = team.reduce((sum, worker) => sum + worker.experience, 0) / team.length;
    return Math.min(1, average / 10);
  }

  function teamExperienceLabel(job, agency) {
    const team = proposedTeam(job, agency);
    if (!crewRecords(agency).length) return 'Worker years not shared yet';
    if (!team.length) return 'No available workers for this job';
    const average = Math.round((team.reduce((sum, worker) => sum + worker.experience, 0) / team.length) * 10) / 10;
    const needed = Math.max(1, Number(job?.workersNeeded) || 1);
    const have = qualifiedCrew(job, agency).length;
    const years = `${average} ${average === 1 ? 'year' : 'years'} on the crew`;
    if (have < needed) return `${years} · can send ${have} of ${needed}`;
    return years;
  }

  /** Real client ratings only. No ratings yet means 0. */
  function ratingFitScore(agency) {
    const list = collectedRatings(agency).filter((item) => Number(item?.score) > 0);
    if (!list.length) return 0;
    const avg = list.reduce((sum, item) => sum + Number(item.score || 0), 0) / list.length;
    return Math.max(0, Math.min(1, avg / 5));
  }

  function crewDailyRate(job, agency) {
    const rates = qualifiedCrew(job, agency).map((worker) => Number(worker.dailyRate)).filter((rate) => rate > 0);
    if (!rates.length) return agency?.hourlyRate;
    return rates.reduce((sum, rate) => sum + rate, 0) / rates.length;
  }

  function matchGate(score) {
    const cfg = matchingConfig();
    if (cfg?.matchGate) return cfg.matchGate(toMatchPercent(score));
    const n = toMatchPercent(score);
    if (n >= MATCH_STRONG) return { ok: true, label: 'Strong match', soft: false };
    if (n >= MATCH_MIN) return { ok: true, label: 'Acceptable match', soft: false };
    return { ok: false, label: 'Below threshold', soft: true };
  }

  /** Rule-based worker closeness to the job (skills, experience, location, rate). */
  function scoreWorkerMatch(job, worker) {
    const weights = { skill: 0.45, experience: 0.25, location: 0.20, rate: 0.10 };
    const needed = jobSkillNames(job);
    let skill = 0;
    if (!needed.length) {
      skill = 0.5;
    } else if (window.FarmEZLaborTypes?.skillsOverlap) {
      const own = [].concat(worker?.skills || [], worker?.skill_tags || [], worker?.workTypes || []);
      skill = window.FarmEZLaborTypes.skillsOverlap(own, needed) ? 1 : 0;
    } else {
      const have = new Set((worker?.skills || []).map((s) => String(s).toLowerCase().trim()));
      const hits = needed.filter((s) => have.has(String(s).toLowerCase().trim())).length;
      skill = hits / needed.length;
    }
    const wantedYears = Number(job?.experienceYears) || 0;
    const haveYears = Number(worker?.experience) || 0;
    const experience = wantedYears > 0
      ? Math.min(1, haveYears / wantedYears)
      : Math.min(1, haveYears / 10);
    const jobLoc = String(job?.location || (job?.farmSites || [])[0]?.location || '').toLowerCase();
    const workerLoc = String(worker?.location || '').toLowerCase();
    let location = 0.5;
    if (jobLoc && workerLoc) {
      const city = jobLoc.split(',')[0].trim();
      if (city && workerLoc.includes(city)) location = 1;
      else if (jobLoc.split(/[\s,]+/).filter((t) => t.length > 3).some((t) => workerLoc.includes(t))) location = 0.6;
      else location = 0.25;
    }
    const jobRate = Number(job?.hourlyRate) || 0;
    const workerRate = Number(worker?.dailyRate) || 0;
    const rate = (!jobRate || !workerRate)
      ? 0.5
      : Math.max(0, 1 - Math.abs(jobRate - workerRate) / Math.max(jobRate, 1));
    const total = weights.skill * skill + weights.experience * experience
      + weights.location * location + weights.rate * rate;
    return {
      score: Math.round(total * 100),
      breakdown: { skill, experience, location, rate },
    };
  }

  /** Top N workers across the catalog closest to this job's requirements. */
  function topWorkersForJob(job, limit) {
    const cap = Math.max(1, Number(limit) || MATCH_TOP_N);
    const rows = [];
    getAgencyCatalog().forEach((agencyRaw) => {
      const agency = normalizeAgencyCard(agencyRaw);
      if (!agency) return;
      crewRecords(agency).forEach((worker) => {
        if (!workerFitsJob(worker, job)) return;
        const scored = scoreWorkerMatch(job, worker);
        rows.push({
          ...worker,
          agencyId: agency.id,
          agencyName: agency.name,
          compatibility: scored.score,
          breakdown: scored.breakdown,
          fitsSkills: workerFitsJob(worker, job),
        });
      });
    });
    rows.sort((a, b) => {
      const fit = (b.fitsSkills ? 1 : 0) - (a.fitsSkills ? 1 : 0);
      if (fit) return fit;
      return (Number(b.compatibility) || 0) - (Number(a.compatibility) || 0);
    });
    return rows.slice(0, cap);
  }

  function topWorkersHtml() {
    return '';
  }

  function fittingWorkersHtml(job, agency) {
    const team = (job ? qualifiedCrew(job, agency) : crewRecords(agency)).slice(0, 4);
    if (!team.length) return '';
    return `<div class="agency-workers" style="margin-top:8px;">${team.map((worker) => {
      const years = Number(worker.experience) || 0;
      const rate = Number(worker.dailyRate) > 0 ? `₱${Number(worker.dailyRate).toLocaleString('en-PH')}/day` : 'Daily rate not listed';
      const place = worker.location || 'Location not listed';
      const skills = (worker.skills || []).slice(0, 4).join(', ') || 'Skills not listed';
      return `<p style="margin:4px 0;font-size:13px;"><strong>${escapeHtml(worker.fullName || 'Worker')}</strong> · ${escapeHtml(skills)} · ${escapeHtml(place)} · ${escapeHtml(rate)} · ${years} ${years === 1 ? 'year' : 'years'}</p>`;
    }).join('')}</div>`;
  }

  function scoreAgencyMatch(job, agency) {
    const weights = activeMatchWeights();
    const skill = jaccardSkills(job?.skills || (job?.workType ? [job.workType] : []), agency?.jobTypes);
    const location = locationFitScore(job, agency);
    const capacity = capacityFitScore(job, agency);
    const rate = rateFitScore(job?.hourlyRate, crewDailyRate(job, agency));
    const experience = experienceFitScore(job, agency);
    const rating = ratingFitScore(agency); // 15% of total when using defaults
    const total =
      (weights.skillMatch || 0) * skill +
      (weights.locationProximity || 0) * location +
      (weights.workerCapacity || 0) * capacity +
      (weights.rateMatch || 0) * rate +
      (weights.experience || 0) * experience +
      (weights.rating || 0) * rating;
    return {
      score: Math.round(total * 100),
      breakdown: { skill, location, capacity, rate, experience, rating },
      weights,
    };
  }

  function computeCompatibility(job, agency) {
    return scoreAgencyMatch(job, agency).score;
  }

  function scoreBreakdownHtml(breakdown, weights) {
    if (!breakdown) return '';
    const active = weights || activeMatchWeights();
    const parts = [
      ['skill', 'Skills', active.skillMatch],
      ['location', 'Location', active.locationProximity],
      ['capacity', 'Worker capacity', active.workerCapacity],
      ['rate', 'Daily rate', active.rateMatch],
      ['experience', 'Worker experience', active.experience],
      ['rating', 'Agency ratings', active.rating],
    ];
    const rows = parts.map(([key, label, weight]) => {
      const fit = Math.round((Number(breakdown[key]) || 0) * 100);
      const weightPct = Math.round((Number(weight) || 0) * 100);
      return `<li><span>${label} <em style="font-weight:400;color:#6f9a7c;">(${weightPct}% of score)</em></span><strong>${fit}%</strong></li>`;
    }).join('');
    return `<div class="score-breakdown"><ul>${rows}</ul></div>`;
  }

  function breakdownLine(breakdown, weights) {
    if (!breakdown) return '';
    const active = weights || activeMatchWeights();
    const parts = [
      ['skill', 'skills', active.skillMatch],
      ['location', 'location', active.locationProximity],
      ['capacity', 'capacity', active.workerCapacity],
      ['rate', 'rate', active.rateMatch],
      ['experience', 'experience', active.experience],
      ['rating', 'rating', active.rating],
    ];
    const bits = parts.map(([key, label, weight]) => {
      const fit = Math.round((Number(breakdown[key]) || 0) * 100);
      const weightPct = Math.round((Number(weight) || 0) * 100);
      return `${label} ${fit}% (w ${weightPct}%)`;
    });
    return `<p class="match-breakdown">${bits.join(' · ')}</p>`;
  }

  function declinedAgencyIdsForJob(job) {
    const ids = new Set((job?.excludedAgencyIds || []).map(String));
    const Flow = flowApi();
    if (Flow && job) {
      const client = getClientInfo();
      Flow.getFlowsForClient(client.id, client.name).forEach((flow) => {
        if (flow.jobId === job.id && flow.flowStatus === Flow.FLOW.REJECTED && flow.agencyId) {
          ids.add(String(flow.agencyId));
        }
      });
    }
    return [...ids];
  }

  /** Closest catalog agencies for this posting. Does not require every-farm coverage or a score floor. */
  function closestCatalogAgencies(job, limit) {
    const cap = Math.max(1, Number(limit) || 5);
    const excluded = new Set(declinedAgencyIdsForJob(job).map(String));
    const helper = window.FarmEZPostingValidation;
    const farms = helper && typeof helper.farmsFromPosting === 'function'
      ? helper.farmsFromPosting(job || {})
      : (Array.isArray(job?.farms) ? job.farms : (Array.isArray(job?.farmSites) ? job.farmSites : []));
    const matcher = window.FarmEZPostingMatch;
    const catalog = getAgencyCatalog().map((agency) => normalizeAgencyCard(agency)).filter(Boolean);
    const eligible = catalog.filter((agency) => {
      const id = String(agency.id || '');
      return !id || !excluded.has(id);
    });
    const pool = eligible.length ? eligible : catalog;
    const rows = pool.map((agency) => {
      let perFarmScores = null;
      let breakdown = null;
      let score = 0;
      if (farms.length && matcher && typeof matcher.jobForFarm === 'function') {
        perFarmScores = farms.map((farm) => {
          const result = scoreAgencyMatch(matcher.jobForFarm(job || {}, farm), agency);
          if (!breakdown) breakdown = result.breakdown;
          return Number(result.score) || 0;
        });
        score = perFarmScores.reduce((sum, value) => sum + value, 0) / perFarmScores.length;
      } else {
        const result = scoreAgencyMatch(job, agency);
        score = Number(result.score) || 0;
        breakdown = result.breakdown;
      }
      const rounded = Math.round(score * 10) / 10;
      return {
        ...agency,
        compatibility: rounded,
        score: rounded,
        perFarmScores,
        breakdown,
        matchOk: true,
      };
    });
    rows.sort((a, b) => {
      const diff = (Number(b.score) || 0) - (Number(a.score) || 0);
      if (diff) return diff;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });
    return rows.slice(0, cap);
  }

  function matchAgenciesForJob(job) {
    const matcher = window.FarmEZPostingMatch;
    if (matcher && typeof matcher.getTopAgenciesForPosting === 'function') {
      const catalog = getAgencyCatalog().map((agency) => normalizeAgencyCard(agency)).filter(Boolean);
      let ranked = [];
      try {
        ranked = matcher.getTopAgenciesForPosting(job, catalog, {
          scoreAgencyMatch,
          excludeAgencyIds: declinedAgencyIdsForJob(job),
        });
      } catch (err) {
        console.warn('Posting match failed', err);
        ranked = [];
      }
      const covered = ranked.length > 0;
      const top = covered
        ? ranked.map((row) => {
          const normalized = normalizeAgencyCard(row.agency) || row.agency;
          return {
            ...normalized,
            compatibility: Math.round(Number(row.score) || 0),
            score: row.score,
            perFarmScores: row.perFarmScores,
            rating: row.rating,
            matchOk: true,
            matchLabel: 'Covers all farms',
          };
        })
        : closestCatalogAgencies(job, 5);
      state.matches[job.id] = top;
      state.matchMeta = state.matchMeta || {};
      state.matchMeta[job.id] = {
        softFallback: !covered && top.length > 0,
        totalRanked: top.length,
        qualifyingCount: ranked.length,
        postingWide: true,
        topWorkers: [],
      };
      save(storageKeys().matches, state.matches);
      return state.matches[job.id];
    }
    const scored = getAgencyCatalog().map((agency) => {
      const normalized = normalizeAgencyCard(agency);
      if (!normalized) return null;
      const result = scoreAgencyMatch(job, normalized);
      const gate = matchGate(result.score);
      return {
        ...normalized,
        compatibility: result.score,
        breakdown: result.breakdown,
        matchWeights: result.weights,
        matchOk: gate.ok,
        matchLabel: gate.label,
        qualifiedWorkers: qualifiedCrew(job, normalized).length,
      };
    }).filter(Boolean);

    const ranked = rankAgencies(job, scored);
    const qualifying = ranked.filter((row) => row.matchOk);
    const usedSoftFallback = qualifying.length === 0 && ranked.length > 0;
    const top = (qualifying.length ? qualifying : ranked).slice(0, MATCH_TOP_N).map((row) => ({
      ...row,
      softFallback: usedSoftFallback,
    }));
    const closestWorkers = topWorkersForJob(job, MATCH_TOP_N);

    state.matches[job.id] = top;
    state.matchMeta = state.matchMeta || {};
    state.matchMeta[job.id] = {
      softFallback: usedSoftFallback,
      totalRanked: ranked.length,
      qualifyingCount: qualifying.length,
      workerHits: closestWorkers.filter((w) => w.fitsSkills).length,
      topWorkers: closestWorkers,
    };
    save(storageKeys().matches, state.matches);
    return state.matches[job.id];
  }

  function getTopMatchedAgencies() {
    const job = getJobForRecommendations();
    if (!job || !state.jobs.length) return [];
    if (state.matches[job.id]?.length) {
      return sortByCompatibility(
        state.matches[job.id].map((a) => normalizeAgencyCard(a)).filter(Boolean)
      ).slice(0, MATCH_TOP_N);
    }
    return matchAgenciesForJob(job).slice(0, MATCH_TOP_N);
  }

  function getMatchedAgenciesList() {
    const all = new Map();
    Object.values(state.matches).flat().forEach((a) => {
      const normalized = normalizeAgencyCard(a);
      if (!normalized) return;
      const existing = all.get(normalized.id);
      if (!existing || (Number(normalized.compatibility) || 0) > (Number(existing.compatibility) || 0)) {
        all.set(normalized.id, normalized);
      }
    });
    state.jobs.filter((j) => j.agencyId).forEach((j) => {
      const ag = getAgency(j.agencyId);
      if (ag) {
        const scored = scoreAgencyMatch(j, ag);
        const normalized = normalizeAgencyCard({ ...ag, compatibility: scored.score, breakdown: scored.breakdown });
        if (normalized) all.set(normalized.id, normalized);
      }
    });
    if (!all.size) return [];
    return sortByCompatibility(Array.from(all.values()));
  }

  function statusClass(status) {
    const s = String(status || '').toLowerCase();
    if (s.includes('progress')) return 'status-progress';
    if (s.includes('sent') || s.includes('waiting')) return 'status-waiting';
    if (s.includes('completed')) return 'status-completed';
    if (s.includes('cancelled') || s.includes('ended')) return 'status-cancelled';
    if (s.includes('terminated')) return 'status-cancelled';
    if (s.includes('contract')) return 'status-contract';
    if (s.includes('matching') || s.includes('posted')) return 'status-matching';
    return 'status-default';
  }

  function getActionsForStatus(status) {
    const s = String(status || '');
    if (['Request Posted', 'Matched Agencies Found', 'Posted', 'Matching Agencies'].includes(s)) {
      return ['View Matches', 'Edit Request', 'Cancel Request'];
    }
    if (['Request Sent to Agency', 'Agency Selected', 'Sent to Agency', 'Waiting for Agency Response', 'Waiting for Agency Decision'].includes(s)) {
      return ['Message Agency', 'View Agency Profile', 'Cancel Request'];
    }
    if (s === 'Offer Pending Your Confirmation') {
      return ['Confirm Offer', 'Message Agency', 'View Agency Profile'];
    }
    if (s === 'Offer Confirmed' || s === 'Workers Confirmed') {
      return ['Message Agency', 'View Agency Profile'];
    }
    if (s === 'Agency Approved Request') {
      return ['Confirm Agency', 'Message Agency', 'End Arrangement'];
    }
    if (['Contract Pending Review', 'Contract Pending', 'Partially Signed', 'Signed scan on file'].includes(s)) {
      return ['Review Agreement', 'Upload Signed Scan', 'End Arrangement'];
    }
    if (s === 'Revision Requested') {
      return ['Message Agency', 'Upload Signed Scan', 'End Arrangement'];
    }
    if (s === 'Extension Pending') {
      return ['Confirm Extension', 'Decline Extension', 'Message Agency'];
    }
    if (['Job In Progress', 'In Progress', 'Workers Deployed / Deployment Scheduled', 'Workers Deployed', 'Assigned Workers', 'Agreement Confirmed'].includes(s)) {
      const extra = s.includes('In Progress') || s === 'In Progress'
        ? ['Request Update', 'Request Extension', 'End Arrangement', 'Message Agency']
        : ['View Assignment', 'Message Agency', 'Request Extension', 'End Arrangement'];
      if ((s.includes('Deployed') || s === 'Assigned Workers') && !s.includes('In Progress')) return extra;
      if (s === 'Agreement Confirmed') return ['Message Agency', 'Wait for Deployment Update', 'End Arrangement'];
      if (s.includes('In Progress')) return extra;
    }
    if (s === 'Ended by Client/Agency') {
      return ['View History'];
    }
    if (['Job Completed', 'Completed'].includes(s)) {
      return ['Confirm Completion', 'Rate Agency', 'View History'];
    }
    if (s === 'Agency Declined') {
      return ['View Matches', 'Select Another Agency'];
    }
    if (s === 'Rated / Archived') {
      return ['View History'];
    }
    return ['View Details', 'Message Agency'];
  }

  function listField(value) {
    if (Array.isArray(value)) return value.map((item) => String(item || '').trim()).filter(Boolean);
    if (typeof value === 'string' && value.trim()) {
      try {
        const parsed = JSON.parse(value);
        if (Array.isArray(parsed)) return listField(parsed);
      } catch (e) { /* plain text */ }
      return value.split(',').map((item) => item.trim()).filter(Boolean);
    }
    return [];
  }

  function blankNumber(value) {
    if (value === '' || value == null) return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function readJsonStorage(key) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function publishedLocalProfile(agency) {
    const id = String(agency?.id || agency?.agency_id || '');
    const name = String(agency?.name || agency?.agency_name || '').trim().toLowerCase();
    const usable = (profile) => {
      if (!profile || typeof profile !== 'object') return false;
      const description = String(profile.description || '').trim();
      const transactions = profile.providerTransactions;
      return !!description || (transactions !== '' && transactions != null && !Number.isNaN(Number(transactions)));
    };
    const direct = id ? readJsonStorage(`farmez_agency_${id}_profile`) : null;
    if (usable(direct)) return direct;
    if (!name) return null;
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key || !/^farmez_agency_.+_profile$/.test(key)) continue;
      const profile = readJsonStorage(key);
      if (!usable(profile)) continue;
      if (String(profile.agencyName || '').trim().toLowerCase() === name) return profile;
    }
    return null;
  }

  function normalizeAgencyCard(agency) {
    if (!agency) return null;
    const name = agency.name || agency.agency_name || 'Agency';
    const published = publishedLocalProfile(agency);
    const areas = listField(agency.serviceAreas || agency.service_areas || published?.serviceAreas);
    const areaText = areas.join(', ') || String(agency.serviceArea || '').trim();
    const types = listField(agency.jobTypes || agency.job_types || agency.services || published?.services);
    const years = blankNumber(agency.yearsInService ?? agency.years_in_service ?? agency.yearsInBusiness ?? published?.yearsInService);
    const rateMin = blankNumber(agency.rateMin ?? agency.rate_min ?? agency.hourlyRate ?? published?.rateMin);
    const rateMax = blankNumber(agency.rateMax ?? agency.rate_max ?? published?.rateMax);
    const available = blankNumber(agency.availableWorkers ?? agency.available_workers);
    const clientRatings = Array.isArray(agency.clientRatings)
      ? agency.clientRatings
      : (Array.isArray(agency.client_ratings) ? agency.client_ratings : []);
    const listedAverage = clientRatings.length
      ? Math.round((clientRatings.reduce((sum, item) => sum + Number(item.score || 0), 0) / clientRatings.length) * 10) / 10
      : 0;
    const rating = listedAverage;
    const providerTransactions = blankNumber(agency.providerTransactions ?? agency.provider_transactions ?? published?.providerTransactions);
    const localDescription = String(published?.description || '').trim();
    const description = localDescription || String(agency.description || '').trim();
    return {
      id: String(agency.id || agency.agency_id || ''),
      name,
      description,
      yearsInBusiness: years,
      serviceArea: areaText,
      jobTypes: types,
      hourlyRate: rateMin,
      rateMin,
      rateMax,
      availableWorkers: available,
      crew: Array.isArray(agency.crew) ? agency.crew : [],
      providerTransactions,
      clientRatings,
      rating,
      ratingCount: clientRatings.length,
      feedback: '',
      verified: agency.verified !== false && agency.verified !== 0 && agency.is_verified !== false,
      compatibility: agency.compatibility ?? agency.score,
      breakdown: agency.breakdown,
    };
  }

  function mergeCatalogAgency(raw) {
    const id = String(raw?.id || raw?.agencyId || raw?.agency_id || '');
    const catalog = id ? (getAgency(id) || {}) : {};
    const rawName = raw?.name && raw.name !== 'Matched Agency' ? raw.name : '';
    return {
      ...catalog,
      ...(raw || {}),
      id: id || catalog.id,
      name: rawName || catalog.name || catalog.agency_name || raw?.name || 'Agency',
    };
  }

  function personInitials(name) {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
  }

  function shortPlace(value) {
    const text = String(value || '').split(',')[0].trim();
    if (!text) return '';
    return text.length > 28 ? `${text.slice(0, 28)}…` : text;
  }

  function yearPhrase(value) {
    const count = Number(value) || 0;
    return `${count} ${count === 1 ? 'year' : 'years'}`;
  }

  function pesoDay(value) {
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount <= 0) return '';
    return `₱${amount.toLocaleString('en-PH')}/day`;
  }

  function crewRateRange(workers, agency) {
    const rates = (workers || []).map((worker) => Number(worker.dailyRate)).filter((rate) => rate > 0);
    if (!rates.length) return profileRateLabel(agency);
    const low = Math.min(...rates);
    const high = Math.max(...rates);
    if (low === high) return pesoDay(low);
    return `₱${low.toLocaleString('en-PH')}–₱${high.toLocaleString('en-PH')}/day`;
  }

  function ratingSummary(agency) {
    const list = collectedRatings(agency).filter((item) => Number(item?.score) > 0);
    if (!list.length) return { label: 'No ratings yet', years: yearsInServiceLabel(agency?.yearsInBusiness) };
    const average = Math.round((list.reduce((sum, item) => sum + Number(item.score || 0), 0) / list.length) * 10) / 10;
    return {
      label: `${average.toFixed(1)} (${list.length} rating${list.length === 1 ? '' : 's'})`,
      years: yearsInServiceLabel(agency?.yearsInBusiness),
    };
  }

  function shownCrew(job, agency) {
    const qualified = job ? qualifiedCrew(job, agency) : [];
    const source = qualified.length ? qualified : crewRecords(agency);
    return source.slice().sort((a, b) => (Number(b.experience) || 0) - (Number(a.experience) || 0)).slice(0, 4);
  }

  function sharedSkillNames(workers) {
    const lists = (workers || []).map((worker) => (worker.skills || []).map((skill) => String(skill || '').trim()).filter(Boolean));
    if (!lists.length || !lists[0].length) return [];
    let shared = lists[0];
    lists.slice(1).forEach((list) => {
      const have = new Set(list.map((skill) => skill.toLowerCase()));
      shared = shared.filter((skill) => have.has(skill.toLowerCase()));
    });
    const names = shared.length ? shared : [...new Set(lists.flat())];
    return names.slice(0, 4);
  }

  function fitBar(label, value) {
    const fit = Math.max(0, Math.min(100, Math.round((Number(value) || 0) * 100)));
    return `<div class="crew-fit-meter"><div class="crew-fit-meter-label"><span>${label}</span><strong>${fit}%</strong></div><div class="crew-fit-meter-track"><span style="width:${fit}%"></span></div></div>`;
  }

  function scaleFitWord(percent) {
    if (percent >= 80) return 'Strong';
    if (percent >= 50) return 'Partial';
    if (percent > 0) return 'Low';
    return 'None yet';
  }

  function weightMeta(weight) {
    return `Counts for ${Math.round(Number(weight) * 100)}% of the overall match`;
  }

  function listedCrewSkills(agency) {
    const names = [];
    const add = (name) => {
      const text = String(name || '').trim();
      if (!text || names.some((item) => item.toLowerCase() === text.toLowerCase())) return;
      names.push(text);
    };
    (agency?.jobTypes || []).forEach(add);
    crewRecords(agency).forEach((worker) => (worker.skills || []).forEach(add));
    return names;
  }

  function matchScaleCards(job, agency, breakdown) {
    const weights = activeMatchWeights();
    const skillPct = Math.round((Number(breakdown?.skill) || 0) * 100);
    const asked = job ? jobSkillNames(job) : [];
    const listed = listedCrewSkills(agency);
    const matched = asked.filter((skill) => {
      if (window.FarmEZLaborTypes?.skillsOverlap) return window.FarmEZLaborTypes.skillsOverlap(listed, [skill]);
      return listed.some((item) => item.toLowerCase() === String(skill).toLowerCase());
    });
    const locationPct = Math.round((Number(breakdown?.location) || 0) * 100);
    const jobPlace = String(job?.location || '').trim();
    const area = String(agency?.serviceArea || '').trim();
    const needed = Math.max(1, Number(job?.workersNeeded) || 1);
    const crew = crewRecords(agency);
    const qualified = job ? qualifiedCrew(job, agency).length : crew.length;
    const posted = Number(job?.hourlyRate) || 0;
    const crewRate = Number(crewDailyRate(job, agency)) || 0;
    const wantedYears = Number(job?.experienceYears) || 0;
    const ratings = ratingSummary(agency);
    const ratingWeightPct = Math.round((Number(weights.rating) || 0) * 100);
    const pct = (key) => Math.max(0, Math.min(100, Math.round((Number(breakdown?.[key]) || 0) * 100)));
    return [
      {
        name: 'Skills',
        label: scaleFitWord(skillPct),
        value: `${pct('skill')}%`,
        meta: weightMeta(weights.skillMatch),
        note: asked.length
          ? `You asked for ${asked.join(', ')}. ${listed.length ? `This agency lists ${listed.slice(0, 8).join(', ')}.` : 'This agency has not listed skills yet.'} ${matched.length} of ${asked.length} requested skills line up.`
          : 'This job has no skills listed, so the skills scale stays at zero.',
      },
      {
        name: 'Location',
        label: !jobPlace || !area ? 'Not enough info' : scaleFitWord(locationPct),
        value: `${pct('location')}%`,
        meta: weightMeta(weights.locationProximity),
        note: jobPlace && area
          ? `The job is in ${jobPlace}. This agency serves ${area}.`
          : 'One side has not listed a place, so this scale stays in the middle.',
      },
      {
        name: 'Worker capacity',
        label: scaleFitWord(pct('capacity')),
        value: `${pct('capacity')}%`,
        meta: weightMeta(weights.workerCapacity),
        note: crew.length
          ? `You asked for ${needed} worker${needed === 1 ? '' : 's'}. ${qualified} available worker${qualified === 1 ? '' : 's'} can do this job.`
          : `You asked for ${needed} worker${needed === 1 ? '' : 's'}. ${agency?.availableWorkers == null ? 'This agency has not shared how many workers are free.' : `This agency lists ${agency.availableWorkers} available workers.`}`,
      },
      {
        name: 'Daily rate',
        label: !posted || !crewRate ? 'Not enough info' : scaleFitWord(pct('rate')),
        value: `${pct('rate')}%`,
        meta: weightMeta(weights.rateMatch),
        note: posted && crewRate
          ? `You posted ${formatPeso(posted)}. This crew averages ${formatPeso(Math.round(crewRate))}.`
          : 'A daily rate is missing on the job or the crew, so this scale stays in the middle.',
      },
      {
        name: 'Experience',
        label: scaleFitWord(pct('experience')),
        value: `${pct('experience')}%`,
        meta: weightMeta(weights.experience),
        note: `${wantedYears ? `You asked for ${experienceLabel(wantedYears)}. ` : 'No minimum years were set. '}${teamExperienceLabel(job, agency)}.`,
      },
      {
        name: 'Agency ratings',
        label: scaleFitWord(pct('rating')),
        value: `${pct('rating')}%`,
        meta: weightMeta(weights.rating),
        note: ratings.label === 'No ratings yet'
          ? `Agency ratings are ${ratingWeightPct}% of the match score. No client has rated this agency yet, so this factor is 0.`
          : `Agency ratings are ${ratingWeightPct}% of the match score. Clients rated this agency ${ratings.label}.`,
      },
    ];
  }

  function openMatchScaleDetails(agencyId, jobId) {
    const job = state.jobs.find((item) => item.id === (jobId || state.viewingMatchJobId || state.activeJobId)) || null;
    const raw = (job && (state.matches[job.id] || []).find((item) => String(item.id) === String(agencyId))) || getAgency(agencyId);
    const agency = normalizeAgencyCard(mergeCatalogAgency(raw || { id: agencyId }));
    if (!agency) return;
    const scored = job ? scoreAgencyMatch(job, agency) : null;
    const breakdown = scored?.breakdown || agency.breakdown || {};
    const score = toMatchPercent(scored?.score ?? agency.compatibility ?? agency.score ?? 0);
    openScaleDetails(
      'Match scales',
      agency.name || 'Agency',
      `${score}% overall. Each scale below is one part of that match.`,
      matchScaleCards(job, agency, breakdown)
    );
  }

  function matchScaleButton(agencyId, jobId, score) {
    const jobAttr = jobId ? ` data-job-id="${escapeHtml(jobId)}"` : '';
    return scaleOpenButton(
      'view-match-scales',
      `data-agency-id="${escapeHtml(agencyId)}"${jobAttr}`,
      'Match scales',
      'Skills, location, capacity, rate, experience, ratings',
      `${score}%`
    );
  }

  function crewFitCardHtml(raw, job, opts) {
    const options = opts || {};
    const merged = mergeCatalogAgency(raw);
    const agency = normalizeAgencyCard(merged);
    if (!agency) return '';
    const scored = job ? scoreAgencyMatch(job, agency) : null;
    const score = toMatchPercent(scored?.score ?? agency.compatibility ?? agency.score ?? raw?.score ?? 0);
    const breakdown = scored?.breakdown || agency.breakdown || raw?.breakdown || {};
    const locked = agencyLockedOut(job, agency.id);
    const chosen = chosenAgencyId(job) && String(chosenAgencyId(job)) === String(agency.id);
    const jobId = options.jobId || job?.id || '';
    const place = shortPlace(agency.serviceArea) || 'Service area not added yet';
    const years = yearsInServiceLabel(agency.yearsInBusiness);
    const crew = shownCrew(job, agency);
    const skills = sharedSkillNames(crew);
    const chips = (skills.length ? skills : (agency.jobTypes || [])).slice(0, 3);
    const rating = ratingSummary(agency);
    const jobAttr = jobId ? ` data-job-id="${escapeHtml(jobId)}"` : '';
    const workersHtml = crew.length
      ? `<ul class="crew-fit-workers">${crew.map((worker) => {
        const where = shortPlace(worker.location) || place;
        const rate = pesoDay(worker.dailyRate) || 'Rate not listed';
        return `<li>
          <span class="crew-fit-avatar">${escapeHtml(personInitials(worker.fullName))}</span>
          <span class="crew-fit-worker-copy"><strong>${escapeHtml(worker.fullName || 'Worker')}</strong><small>${escapeHtml(where)} · ${escapeHtml(yearPhrase(worker.experience))}</small></span>
          <span class="crew-fit-pay">${escapeHtml(rate)}</span>
        </li>`;
      }).join('')}</ul>`
      : '<p class="crew-fit-each">Worker names appear when this agency shares its crew.</p>';
    const eachLine = skills.length ? `<p class="crew-fit-each">Each worker: ${escapeHtml(skills.join(' · '))}</p>` : '';
    // After one agency is selected, non-chosen cards stay visible but fully inert.
    const lockedActions = locked
      ? `<button type="button" class="crew-fit-primary" disabled tabindex="-1">Closed</button>`
      : `<button type="button" class="crew-fit-ghost" data-action="view-comparison" data-agency-id="${escapeHtml(agency.id)}"${jobAttr}>View details</button>
        <button type="button" class="crew-fit-ghost" data-action="view-profile" data-agency-id="${escapeHtml(agency.id)}">Profile</button>
        <button type="button" class="crew-fit-ghost" data-action="chat-now" data-agency-id="${escapeHtml(agency.id)}"${jobAttr}>Chat</button>
        ${options.showSend !== false && jobId ? `<button type="button" class="crew-fit-primary" data-action="send-request" data-agency-id="${escapeHtml(agency.id)}"${jobAttr} ${chosen ? 'disabled' : ''}>${chosen ? 'Selected' : 'Select agency'}</button>` : ''}`;
    return `<article class="crew-fit-card${chosen ? ' is-chosen' : ''}${locked ? ' is-locked' : ''}"${locked ? ' aria-disabled="true"' : ''}${chosen ? ' data-selected-agency="1"' : ''}>
      <header class="crew-fit-top">
        <div>
          <h3>${escapeHtml(agency.name)}${chosen ? '<span class="crew-fit-picked">Selected</span>' : ''}${locked ? '<span class="crew-fit-picked is-closed">Closed</span>' : ''}</h3>
          <p class="crew-fit-place"><i class="fas fa-map-marker-alt" aria-hidden="true"></i> ${escapeHtml(place)} · ${escapeHtml(years)}</p>
        </div>
        <div class="crew-fit-score" style="--score:${score}" aria-label="${score}% match">
          <div class="crew-fit-score-inner"><strong>${score}%</strong><span>match</span></div>
        </div>
      </header>
      ${locked ? `<div class="scale-open is-static" aria-hidden="true"><span class="scale-open-copy"><strong>Match scales</strong><small>Closed after agency selection</small></span><em>${score}%</em></div>` : matchScaleButton(agency.id, jobId, score)}
      ${chips.length ? `<div class="crew-fit-chips">${chips.map((chip) => `<span>${escapeHtml(chip)}</span>`).join('')}</div>` : ''}
      ${workersHtml}
      ${eachLine}
      <footer class="crew-fit-meta">
        <div><span>Crew rate</span><strong>${escapeHtml(crewRateRange(crew, agency))}</strong></div>
        <div class="crew-fit-rating"><span><i aria-hidden="true">★</i> ${escapeHtml(rating.label)}</span><small>${escapeHtml(rating.years)}</small></div>
      </footer>
      <div class="crew-fit-actions">
        ${lockedActions}
      </div>
    </article>`;
  }

  function renderAgencyCard(agency, options) {
    const opts = options || {};
    const job = opts.job || (opts.jobId ? state.jobs.find((item) => item.id === opts.jobId) : null);
    return crewFitCardHtml(agency, job, opts);
  }

  function renderRecommendedAgencies() {
    const el = document.getElementById('recommendedAgenciesGrid');
    const section = document.getElementById('recommendedAgenciesSection');
    const hasJob = state.jobs.length > 0;
    if (section) section.hidden = !hasJob;
    if (!el || !hasJob) {
      if (el) el.innerHTML = '';
      return;
    }
    const job = getJobForRecommendations();
    const top = getTopMatchedAgencies();
    el.innerHTML = top.map((a) => crewFitCardHtml(a, job, { jobId: job?.id })).join('');
  }

  function renderActiveJobsTable() {
    const tbody = document.getElementById('activeJobsTableBody');
    if (!tbody) return;
    const jobs = dedupeJobs(state.jobs).slice(0, 8);
    tbody.innerHTML = jobs.map((j) => {
      const flow = primaryFlowForJob(j);
      const ongoing = /in progress|deployed|assigned workers|active|extension/i.test(String(j.status || ''))
        || ['job_in_progress', 'workers_deployed', 'extension_pending'].includes(String(flow?.flowStatus || ''));
      const fill = ongoing && flow ? farmFillLine(flow, j) : '';
      const deployCell = fill
        ? `${escapeHtml(j.deploymentStatus || `${j.workersAssigned || 0}/${j.workersNeeded} workers`)}<br><span class="farm-fill-line">${escapeHtml(fill)}</span>`
        : escapeHtml(j.deploymentStatus || `${j.workersAssigned || 0}/${j.workersNeeded} workers`);
      return `
      <tr class="confirm-row" role="button" tabindex="0" data-action="open-job" data-job-id="${escapeHtml(j.id)}" aria-label="Review ${escapeHtml(j.title)}">
        <td><strong>${escapeHtml(j.title)}</strong></td>
        <td>${escapeHtml(j.farmCategory)}</td>
        <td>${escapeHtml((j.skills || []).slice(0, 2).join(', ') || j.workType)}</td>
        <td>${agencySelectionCell(j)}</td>
        <td>${deployCell}</td>
        <td><span class="status-badge ${statusClass(j.status)}">${escapeHtml(j.status)}</span></td>
        <td>${formatTime(j.datePosted) || formatDate(j.datePosted)}</td>
        <td class="action-cell">
          <button type="button" class="action-menu-btn" data-job-id="${j.id}" aria-label="Actions"><i class="fas fa-ellipsis-v"></i></button>
        </td>
      </tr>`;
    }).join('');
    bindActionMenus();
  }

  function flowsForJob(job) {
    const Flow = flowApi();
    if (!Flow || !job) return [];
    const client = getClientInfo();
    return Flow.getFlowsForClient(client.id, client.name).filter((f) => sameJobId(f.jobId, job.id));
  }

  function approvedAgenciesLine(job) {
    const Flow = flowApi();
    const approved = flowsForJob(job).filter((f) => f.offer || [
      Flow?.FLOW.OFFER_CONFIRMED,
      Flow?.FLOW.WORKERS_CONFIRMED,
      Flow?.FLOW.AGENCY_APPROVED,
      Flow?.FLOW.WORKERS_DEPLOYED,
      Flow?.FLOW.JOB_IN_PROGRESS,
    ].includes(f.flowStatus));
    if (!approved.length) return '';
    const names = approved.map((f) => `${f.agencyName} (${Flow ? Flow.getClientLabel(f.flowStatus) : 'Approved'})`).join(', ');
    return `<p style="font-size:12px;color:#0f4b2b;margin-top:6px;"><strong>Approved for this job:</strong> ${escapeHtml(names)}</p>`;
  }

  /** Show which agency received each sent request on the list card (no need to open details). */
  function sentAgenciesLine(job) {
    const Flow = flowApi();
    const flows = flowsForJob(job).filter((f) => f.flowStatus !== Flow?.FLOW?.REJECTED && (f.agencyName || f.agencyId));
    if (flows.length) {
      const lines = flows.map((f) => {
        const name = f.agencyName || 'Agency';
        const label = Flow?.getClientLabel ? Flow.getClientLabel(f.flowStatus) : (f.flowStatus || 'Sent');
        return `${name} · ${label}`;
      });
      const heading = flows.length === 1 ? 'Sent to' : 'Sent to agencies';
      return `<p class="request-agency-line" style="font-size:13px;color:#0f4b2b;margin-top:6px;"><strong>${heading}:</strong> ${escapeHtml(lines.join(', '))}</p>`;
    }
    const fallback = String(job.agencyName || '').trim();
    if (fallback && fallback !== '—' && job.agencyId) {
      return `<p class="request-agency-line" style="font-size:13px;color:#0f4b2b;margin-top:6px;"><strong>Sent to:</strong> ${escapeHtml(fallback)}</p>`;
    }
    return '';
  }

  function postingDateKey(value) {
    const match = String(value || '').trim().match(/^(\d{4}-\d{2}-\d{2})/);
    return match ? match[1] : '';
  }

  function postingDateObject(value) {
    const key = postingDateKey(value);
    if (key) {
      const [year, month, day] = key.split('-').map(Number);
      return new Date(year, month - 1, day);
    }
    if (!value) return null;
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  function postingDateText(value) {
    const date = postingDateObject(value);
    if (!date) return '';
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  /**
   * Visual/filter stage for the job board.
   * Declined stays its own color; the Sent tab still includes pure declines.
   * Ignore historical rejected flows once a later live request exists for the job.
   */
  function postingStage(job) {
    const status = String(job.status || '');
    const statusLc = status.toLowerCase();
    const Flow = flowApi();
    const F = Flow?.FLOW || {};
    const rejectedKey = F.REJECTED || 'rejected';
    const allFlows = flowsForJob(job);
    const liveStatuses = allFlows
      .filter((flow) => String(flow.flowStatus || '') !== rejectedKey)
      .map((flow) => String(flow.flowStatus || ''));
    const has = (...keys) => liveStatuses.some((item) => keys.includes(item));
    const onlyRejected = allFlows.length > 0 && liveStatuses.length === 0;

    // Rematch after decline uses Matched / Matching labels — treat as posted, not Sent.
    if (onlyRejected || (/declined|rejected/i.test(status) && !liveStatuses.length)) {
      if (/matched|matching|posted|request posted/i.test(statusLc)) return 'posted';
      return 'declined';
    }

    if (
      has(F.JOB_COMPLETED || 'job_completed', F.RATED_ARCHIVED || 'rated_archived', F.TERMINATED || 'terminated_by_parties')
      || /completed|rated|ended|cancelled|terminated/i.test(statusLc)
    ) return 'completed';

    if (
      has(F.JOB_IN_PROGRESS || 'job_in_progress', F.WORKERS_DEPLOYED || 'workers_deployed', F.EXTENSION_PENDING || 'extension_pending')
      || /job in progress|(^|\b)in progress\b|(^|\b)active\b|workers deployed|assigned workers|extension pending|deployment scheduled/i.test(statusLc)
    ) return 'active';

    // Agency responded (offer / approve / contract) — Approved tab, not Sent.
    if (
      has(
        F.AGENCY_APPROVED || 'agency_approved',
        F.OFFER_PENDING || 'offer_pending',
        F.OFFER_CONFIRMED || 'offer_confirmed',
        F.WORKERS_CONFIRMED || 'workers_confirmed',
        F.CONTRACT_PENDING || 'contract_pending_review',
        F.REVISION_REQUESTED || 'revision_requested',
        F.AGREEMENT_CONFIRMED || 'agreement_confirmed'
      )
      || /agency approved|offer pending|offer confirmed|workers confirmed|contract pending|revision requested|agreement confirmed|ready to deploy/i.test(statusLc)
    ) return 'approved';

    if (
      has(F.REQUEST_SENT || 'request_sent', F.WAITING || 'waiting')
      || /request sent|sent to agency|waiting for agency|agency selected|under review/i.test(statusLc)
    ) return 'sent';

    return 'posted';
  }

  function postingFilterTab(job) {
    const stage = postingStage(job);
    if (stage === 'declined' || stage === 'sent') return 'sent';
    if (stage === 'completed') return 'done';
    if (stage === 'posted') return 'matching';
    return stage;
  }

  function jobMatchesPostingFilter(job) {
    const filter = state.jobPostingFilter || {};
    const search = String(filter.search || '').trim().toLowerCase();
    if (search) {
      const flowAgencies = flowsForJob(job).map((f) => f.agencyName || '').join(' ');
      const siteText = (job.farmSites || []).map((site) => `${site.name || ''} ${site.location || ''}`).join(' ');
      const hay = [job.title, job.location, siteText, job.workType, job.agencyName, flowAgencies, job.status, job.farmCategory, ...(job.skills || [])]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(search)) return false;
    }
    if (filter.status && job.status !== filter.status) return false;
    const from = postingDateKey(filter.from);
    const to = postingDateKey(filter.to);
    if (from || to) {
      const start = postingDateKey(job.startDate);
      const end = postingDateKey(job.endDate) || start;
      if (!start) return false;
      if (from && end < from) return false;
      if (to && start > to) return false;
    }
    const tab = state.postingStatusTab || 'all';
    if (tab === 'all') return true;
    return postingFilterTab(job) === tab;
  }

  function syncJobStatusFilter() {
    const sel = document.getElementById('jobFilterStatus');
    if (!sel) return;
    const current = state.jobPostingFilter.status || '';
    const statuses = [...new Set(state.jobs.map((job) => job.status).filter(Boolean))].sort();
    const html = `<option value="">All statuses</option>${statuses.map((status) => `<option value="${escapeHtml(status)}">${escapeHtml(status)}</option>`).join('')}`;
    if (sel.dataset.built !== html) {
      sel.innerHTML = html;
      sel.dataset.built = html;
    }
    sel.value = !current || statuses.includes(current) ? current : '';
    state.jobPostingFilter.status = sel.value;
  }

  function contractFlowForJob(job) {
    const flows = flowsForJob(job);
    const mine = flows.find((flow) => job.agencyId && String(flow.agencyId) === String(job.agencyId) && flow.contract?.fileName);
    return mine || flows.find((flow) => flow.contract?.fileName) || null;
  }

  function jobActionButtons(j) {
    let actions = getActionsForStatus(j.status);
    const signedFlow = contractFlowForJob(j);
    const Flow = flowApi();
    const canUploadScan = !!(j.agencyId && Flow?.getFlow?.(j.id, j.agencyId) && Flow.contractUploadAllowed?.(Flow.getFlow(j.id, j.agencyId)));
    if (signedFlow?.contract?.fileName && !actions.includes('Review Agreement')) actions = ['Review Agreement', ...actions];
    if (canUploadScan && !actions.includes('Upload Signed Scan')) actions = ['Upload Signed Scan', ...actions];
    actions = actions.filter((a) => a !== 'Accept Agreement' && a !== 'Confirm Agreement');
    const canRate = jobRatesAllowed(j, j.agencyId);
    const priorRating = canRate ? existingJobRating(j, j.agencyId) : null;
    if (!canRate || priorRating) actions = actions.filter((a) => a !== 'Rate Agency');
    const agreed = agreementFlows().some((flow) => flow.jobId === j.id);
    const stage = postingStage(j);
    const agencyPicked = !!chosenAgencyId(j);
    const agreementInPlace = !!j.agencyId && (agreed || stage === 'approved' || stage === 'active' || stage === 'completed');
    const browse = (agencyPicked || agreementInPlace) ? '' : `
      <button type="button" class="btn-outline-sm" data-action="view-matches" data-job-id="${j.id}">View agencies</button>
      <button type="button" class="btn-outline-sm" data-action="compare-costs" data-job-id="${j.id}">Compare prices</button>`;
    const review = actions.includes('Review Agreement')
      ? `<button type="button" class="btn-outline-sm" data-action="review-contract" data-job-id="${j.id}">Review Agreement</button>`
      : '';
    const note = signedFlow?.contract?.fileName
      ? `<p class="request-status-msg" style="font-size:13px;color:#0f4b2b;margin-top:8px;"><strong>Signed scan:</strong> ${escapeHtml(signedFlow.contract.fileName)}${signedFlow.contract.fileOmitted ? ` — ${escapeHtml(signedFlow.contract.omitReason || 'The file was too large to open. Ask the agency for a smaller PDF.')}` : ''}</p>`
      : (canUploadScan ? '<span class="wait-contract">Sign face to face, then upload the signed scan in Contract Vault</span>' : '');
    return `
      ${browse}
      <span class="jp-action-pair">
      <button type="button" class="btn-primary-sm" data-action="chat-job" data-job-id="${j.id}">Message Agency</button>
        ${review}
      </span>
      ${actions.includes('Confirm Agency') ? `<button type="button" class="btn-primary-sm" data-action="confirm-agency" data-job-id="${j.id}">Confirm agency</button>` : ''}
      ${actions.includes('Confirm Offer') ? `<button type="button" class="btn-primary-sm" data-action="confirm-offer" data-job-id="${j.id}">Confirm Offer</button>` : ''}
      ${actions.includes('Upload Signed Scan') ? `<button type="button" class="btn-primary-sm" data-action="upload-signed-scan" data-job-id="${j.id}">Upload signed scan</button>` : ''}
      ${agreed ? `<button type="button" class="btn-outline-sm" data-action="open-agreement" data-job-id="${escapeHtml(j.id)}" data-agency-id="${escapeHtml(j.agencyId || '')}">Agreement</button>` : ''}
      ${actions.includes('View Assignment') || actions.includes('View Deployment Details') ? `<button type="button" class="btn-outline-sm" data-action="view-deployment" data-job-id="${j.id}">Assigned workers</button>` : ''}
      ${actions.includes('End Arrangement') ? `<button type="button" class="btn-outline-sm" data-action="end-arrangement" data-job-id="${j.id}">End Arrangement</button>` : ''}
      ${j.proposedWorkersNeeded ? `<button type="button" class="btn-outline-sm" data-action="accept-workers" data-job-id="${j.id}">Accept ${j.proposedWorkersNeeded} workers</button>` : ''}
      ${actions.includes('Request Extension') ? `<button type="button" class="btn-outline-sm" data-action="request-extension" data-job-id="${j.id}">Request Extension</button>` : ''}
      ${actions.includes('Confirm Extension') ? `<button type="button" class="btn-primary-sm" data-action="confirm-extension" data-job-id="${j.id}">Confirm Extension</button>` : ''}
      ${actions.includes('Decline Extension') ? `<button type="button" class="btn-outline-sm" data-action="decline-extension" data-job-id="${j.id}">Decline Extension</button>` : ''}
      ${canRate && !priorRating ? `<button type="button" class="btn-outline-sm" data-action="rate-agency" data-agency-id="${escapeHtml(j.agencyId)}" data-agency-name="${escapeHtml(j.agencyName || '')}" data-job-id="${escapeHtml(j.id)}">Rate agency</button>` : ''}
      ${settlementActionButton(j)}
      ${note}`;
  }

  function postingTimelineHtml(job) {
    const startText = postingDateText(job.startDate);
    const endText = postingDateText(job.endDate);
    let range = 'Dates not set';
    if (startText && endText && postingDateKey(job.startDate) !== postingDateKey(job.endDate)) {
      const start = postingDateObject(job.startDate);
      const end = postingDateObject(job.endDate);
      if (start && end && start.getFullYear() === end.getFullYear()) {
        const startShort = start.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
        range = `${startShort} – ${endText}`;
      } else {
        range = `${startText} – ${endText}`;
      }
    } else if (startText) {
      range = startText;
    }
    const startKey = postingDateKey(job.startDate);
    const endKey = postingDateKey(job.endDate);
    const days = startKey && endKey ? inclusiveDayCount(startKey, endKey) : 0;
    const duration = days
      ? `<span class="jp-duration">${days} day${days === 1 ? '' : 's'} duration</span>`
      : '';
    return `<div class="jp-dates">${escapeHtml(range)}</div>${duration}`;
  }

  function postingLocationHtml(job) {
    const text = String(job.location || '').trim();
    const parts = text.split(',').map((part) => part.trim()).filter(Boolean);
    const mainText = cityLabel(text);
    let sub = '';
    if (parts.length > 1 && mainText) {
      const idx = parts.findIndex((part) => part === mainText || part.replace(/-\d+$/, '') === mainText);
      if (idx > 0) sub = parts.slice(0, idx).join(', ');
    }
    const siteName = String(job.farmSites && job.farmSites[0] && job.farmSites[0].name || '').trim();
    if (!sub && siteName && siteName !== 'Primary farm' && siteName.toLowerCase() !== String(mainText || '').toLowerCase()) {
      sub = siteName;
    }
    const subHtml = sub ? `<span class="jp-loc-sub">${escapeHtml(sub)}</span>` : '';
    return `<div class="jp-loc-main">${locationHtml(job)}</div>${subHtml}`;
  }

  function postingWorkerFill(job) {
    const needed = Math.max(0, Number(job.workersNeeded) || 0);
    const flow = primaryFlowForJob(job);
    const dep = flow && flow.deployment ? flow.deployment : null;
    const detail = job.deploymentDetails || null;
    const tracks = Array.isArray(dep && dep.workerTracks) ? dep.workerTracks.length
      : (Array.isArray(detail && detail.workerTracks) ? detail.workerTracks.length : 0);
    const ids = Array.isArray(dep && dep.workerIds) ? dep.workerIds.length
      : (Array.isArray(detail && detail.workerIds) ? detail.workerIds.length : 0);
    const explicit = [dep && dep.workersAssigned, detail && detail.workersAssigned, job.workersAssigned]
      .map((value) => (value == null || value === '' ? null : Number(value)))
      .filter((value) => Number.isFinite(value) && value > 0);
    let filled = null;
    if (tracks || ids) filled = Math.max(tracks, ids, explicit[0] || 0);
    else if (explicit.length) filled = explicit[0];
    return { needed, filled };
  }

  function postingWorkersHtml(job) {
    const fill = postingWorkerFill(job);
    if (!fill.needed && fill.filled == null) return '<span class="jp-worker-label">—</span>';
    const known = fill.filled != null;
    const label = known
      ? `${fill.filled} / ${fill.needed || fill.filled} filled`
      : `${fill.needed} Needed`;
    const pct = known && fill.needed
      ? Math.max(0, Math.min(100, Math.round((fill.filled / fill.needed) * 100)))
      : 0;
    return `<div class="jp-worker-label">${escapeHtml(label)}</div><span class="jp-bar" aria-hidden="true"><span style="width:${pct}%"></span></span>`;
  }

  function postingAgencyHtml(job) {
    const stage = postingStage(job);
    const flow = primaryFlowForJob(job);
    const flows = flowsForJob(job).filter((item) => item.agencyName || item.agencyId);
    const offerPay = Number(flow && flow.offer && flow.offer.workerDailySalary);
    const pay = Number.isFinite(offerPay) && offerPay > 0 ? formatPeso(offerPay) : '';
    let title = 'No agency selected';
    let sub = '';
    if (stage === 'declined') {
      const name = (flow && flow.agencyName) || job.agencyName;
      title = name && name !== '—' ? name : 'Agency declined';
      sub = 'Declined';
    } else if (stage === 'sent') {
      title = 'Pending agency acceptance';
      const names = [...new Set(flows.map((item) => String(item.agencyName || '').trim()).filter((name) => name && name !== '—'))];
      sub = names.join(', ');
    } else if (flow && flow.agencyName && flow.agencyName !== '—') {
      title = flow.agencyName;
      if (pay) sub = /pending/i.test(String(job.status || '')) ? `Offer: ${pay}` : `Offer confirmed: ${pay}`;
    } else if (job.agencyName && job.agencyName !== '—') {
      title = job.agencyName;
      if (pay) sub = `Offer: ${pay}`;
    } else {
      const matched = Array.isArray(state.matches && state.matches[job.id]) ? state.matches[job.id].length : 0;
      title = matched
        ? `${matched} ${matched === 1 ? 'agency matched' : 'agencies matched'}`
        : 'Matching agencies';
    }
    if (!sub && agreementFlows().some((item) => item.jobId === job.id)) sub = 'Agreement in place';
    if (!sub) {
      const prior = existingJobRating(job, job.agencyId);
      const score = Number(prior && prior.score);
      if (score) sub = `Your rating: ${score}/5`;
    }
    const subHtml = sub ? `<span class="jp-agency-sub">${escapeHtml(sub)}</span>` : '';
    return `<div class="jp-agency-title">${escapeHtml(title)}</div>${subHtml}`;
  }

  function postingPrimaryButton(job) {
    const stage = postingStage(job);
    const actions = getActionsForStatus(job.status);
    const id = escapeHtml(job.id);
    const signed = contractFlowForJob(job);
    if (stage === 'completed' && (actions.includes('Confirm Completion') || settlementActionButton(job))) {
      return `<button type="button" class="jp-btn" data-action="confirm-completion" data-job-id="${id}">Payment</button>`;
    }
    if ((signed && signed.contract && signed.contract.fileName) || actions.includes('Review Agreement')) {
      return `<button type="button" class="jp-btn" data-action="review-contract" data-job-id="${id}">Contract</button>`;
    }
    if (actions.includes('Confirm Offer')) {
      return `<button type="button" class="jp-btn" data-action="confirm-offer" data-job-id="${id}">Confirm</button>`;
    }
    if (actions.includes('Confirm Agency')) {
      return `<button type="button" class="jp-btn" data-action="confirm-agency" data-job-id="${id}">Confirm</button>`;
    }
    if (stage === 'sent' && actions.includes('Cancel Request')) {
      return `<button type="button" class="jp-btn is-text" data-action="job-menu" data-act="Cancel Request" data-job-id="${id}">Cancel</button>`;
    }
    if (stage === 'active' && (actions.includes('View Assignment') || actions.includes('View Deployment Details'))) {
      return `<button type="button" class="jp-btn" data-action="view-deployment" data-job-id="${id}">View</button>`;
    }
    if (stage === 'posted' || stage === 'declined') {
      return `<button type="button" class="jp-btn" data-action="view-matches" data-job-id="${id}">View</button>`;
    }
    return `<button type="button" class="jp-btn" data-action="open-job" data-job-id="${id}">View</button>`;
  }

  function postingRowHtml(job) {
    const stage = postingStage(job);
    const service = String(job.workType || (job.skills && job.skills[0]) || '').trim();
    const serviceHtml = service
      ? `<span class="jp-service"><i class="jp-dot" aria-hidden="true"></i>${escapeHtml(service)}</span>`
      : '';
    const note = job.clientMessage
      ? `<span class="jp-note">${escapeHtml(String(job.clientMessage))}</span>`
      : '';
    const id = escapeHtml(job.id);
    return `<tr class="jp-row confirm-row stage-${stage}" role="button" tabindex="0" data-action="open-job" data-job-id="${id}" aria-label="Review ${escapeHtml(job.title)}">
      <td class="jp-title"><strong>${escapeHtml(job.title)}</strong>${serviceHtml}${note}</td>
      <td class="jp-loc">${postingLocationHtml(job)}</td>
      <td class="jp-workers">${postingWorkersHtml(job)}</td>
      <td class="jp-agency">${postingAgencyHtml(job)}</td>
      <td class="jp-time">${postingTimelineHtml(job)}</td>
      <td><span class="jp-badge"><i aria-hidden="true"></i>${escapeHtml(job.status || '—')}</span></td>
    </tr>
    <tr class="jp-actions-row">
      <td colspan="6"><div class="jp-action-bar">${jobActionButtons(job)}</div></td>
    </tr>`;
  }

  function postingPageButtons(current, count) {
    const numbers = [];
    if (count <= 7) {
      for (let n = 1; n <= count; n += 1) numbers.push(n);
    } else {
      const keep = [1, count, current - 1, current, current + 1].filter((n, index, list) => n >= 1 && n <= count && list.indexOf(n) === index);
      keep.sort((a, b) => a - b);
      keep.forEach((n, index) => {
        if (index && n - keep[index - 1] > 1) numbers.push('…');
        numbers.push(n);
      });
    }
    return numbers.map((item) => {
      if (item === '…') return '<span class="jp-ellipsis" aria-hidden="true">…</span>';
      const currentPage = item === current;
      return `<button type="button" class="${currentPage ? 'is-current' : ''}" data-job-page="${item}"${currentPage ? ' aria-current="page"' : ''}>${item}</button>`;
    }).join('');
  }

  function renderRequestsView() {
    syncJobsFromFlow();
    const el = document.getElementById('requestsList');
    if (!el) return;
    syncJobStatusFilter();
    // Newest postings stay at the top of Your Job Postings.
    const visibleJobs = sortJobsNewestFirst(dedupeJobs(state.jobs).filter(jobMatchesPostingFilter));
    const pageSize = 5;
    const total = visibleJobs.length;
    const pageCount = Math.max(1, Math.ceil(total / pageSize));
    let page = Number(state.jobPostingPage) || 1;
    if (page > pageCount) page = pageCount;
    if (page < 1) page = 1;
    state.jobPostingPage = page;
    const startIndex = total ? (page - 1) * pageSize : 0;
    const pageJobs = visibleJobs.slice(startIndex, startIndex + pageSize);
    const from = total ? startIndex + 1 : 0;
    const to = total ? startIndex + pageJobs.length : 0;
    const noun = total === 1 ? 'posting' : 'postings';
    const rows = pageJobs.length
      ? pageJobs.map(postingRowHtml).join('')
      : `<tr><td class="jp-empty" colspan="6">${state.jobs.length ? 'No job postings match this filter.' : 'No job postings yet. Post your first job to get started.'}</td></tr>`;
    el.innerHTML = `
      <div class="jp-scroll">
        <table class="jp-table">
          <thead>
            <tr>
              <th>Job Title &amp; Service</th>
              <th>Location</th>
              <th>Workers</th>
              <th>Agency &amp; Quotes</th>
              <th>Timeline</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div class="jp-footer">
        <span>Showing ${from} to ${to} of ${total} ${noun}</span>
        <nav class="jp-pages" aria-label="Job postings pages">
          <button type="button" data-job-page="prev"${page <= 1 ? ' disabled' : ''}>Previous</button>
          ${postingPageButtons(page, total ? pageCount : 1)}
          <button type="button" data-job-page="next"${page >= pageCount || !total ? ' disabled' : ''}>Next</button>
        </nav>
        </div>`;
    fillCityLabels(el);
    bindActionMenus();
  }

  function renderMatchedView() {
    const listEl = document.getElementById('matchedAgenciesList') || document.getElementById('matchedAgenciesContainer');
    const hintEl = document.getElementById('matchedJobHint');
    if (!listEl) return;
    if (!state.jobs.length) {
      if (hintEl) {
        hintEl.textContent = 'Post a job first. Agency matches appear after you fill out the job request.';
        hintEl.style.display = 'block';
      }
      listEl.innerHTML = '<p class="empty-note">No agency recommendations yet.</p>';
      return;
    }
    let list = getMatchedListForView();
    const f = state.filterMatched;
    if (f.location) list = list.filter((a) => a.serviceArea.toLowerCase().includes(f.location.toLowerCase()));
    if (f.service) list = list.filter((a) => a.jobTypes.some((t) => t.toLowerCase().includes(f.service.toLowerCase())));
    if (f.rate) list = list.filter((a) => a.hourlyRate <= parseFloat(f.rate));
    if (f.rating) list = list.filter((a) => a.rating >= parseFloat(f.rating));
    if (f.verification === 'verified') list = list.filter((a) => a.verified);
    if (f.verification === 'unverified') list = list.filter((a) => !a.verified);

    const job = state.viewingMatchJobId ? state.jobs.find((j) => j.id === state.viewingMatchJobId) : null;
    if (hintEl) {
      if (job?.title) {
        hintEl.textContent = job.title;
        hintEl.hidden = false;
        hintEl.style.display = 'block';
      } else {
        hintEl.textContent = '';
        hintEl.hidden = true;
      }
    }

    const q = (document.getElementById('matchedOtherSearch')?.value || '').trim().toLowerCase();
    const ranked = list;
    const top = ranked.slice(0, Math.min(3, MATCH_TOP_N));
    const rest = ranked.slice(top.length, MATCH_TOP_N);
    let html = '';
    if (top.length) {
      html += '<div class="crew-fit-grid">';
      html += top.map((a) => renderAgencyCard({ ...a, compatibility: a.compatibility || a.score }, { jobId: state.viewingMatchJobId, job })).join('');
      html += '</div>';
    }
    if (state.matchShowAll && rest.length) {
      html += '<h3 class="match-section-title">More ranked agencies</h3>';
      html += `<div class="crew-fit-grid">${rest.map((a) => renderAgencyCard(a, { jobId: state.viewingMatchJobId, job })).join('')}</div>`;
    } else if (rest.length) {
      html += `<button type="button" class="btn-outline-sm" id="matchedSeeMoreBtn" style="margin:8px 0 16px;">See more (${rest.length})</button>`;
    }
    const catalog = getAgencyCatalog().map(normalizeAgencyCard).filter(Boolean);
    const rankedIds = new Set(ranked.map((a) => a.id));
    let others = catalog.filter((a) => !rankedIds.has(a.id));
    if (q) {
      others = catalog.filter((a) => [a.name, a.serviceArea, ...(a.jobTypes || [])].join(' ').toLowerCase().includes(q));
    } else {
      others = others.slice(0, 6);
    }
    const searchResultsEl = document.getElementById('matchedAgencySearchResults');
    const othersHtml = others.length
      ? `<div class="crew-fit-grid">${others.slice(0, q ? 12 : 6).map((a) => renderAgencyCard(a, { jobId: state.viewingMatchJobId, job })).join('')}</div>`
      : (q ? '<p class="empty-note" style="padding:6px;margin:0;">No agencies match that search.</p>'
        : '<p class="empty-note" style="padding:6px;margin:0;">Type a name or area below to find an agency outside the ranked Matching list.</p>');
    if (searchResultsEl) {
      searchResultsEl.innerHTML = othersHtml;
    } else {
      html += `<div class="match-agency-search-results">${othersHtml}</div>`;
    }
    if (!ranked.length && !others.length) {
      html = `<div class="no-match-panel"><p><strong>No agencies or workers currently satisfy this request.</strong> Your posting stays saved. Use the search below to look up another agency, widen skills/location, or wait for more verified partners.</p></div>` + html;
    }
    listEl.innerHTML = html;
    document.getElementById('matchedSeeMoreBtn')?.addEventListener('click', () => {
      state.matchShowAll = true;
      renderMatchedView();
    });
  }

  function experienceLabel(years) {
    const n = Number(years);
    if (!Number.isFinite(n) || n < 0) return '—';
    return `${n} ${n === 1 ? 'year' : 'years'}`;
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
        ${card.meta ? `<p class="scale-detail-meta">${escapeHtml(card.meta)}</p>` : ''}
        ${card.note ? `<p class="scale-detail-note">${escapeHtml(card.note)}</p>` : ''}
      </article>`).join('');
    modal.style.display = 'flex';
  }

  function closeScaleDetails() {
    const modal = document.getElementById('scaleDetailsModal');
    if (modal) modal.style.display = 'none';
  }

  function jobScaleCards(job) {
    const work = String(job?.workType || '').trim();
    const skills = (job?.skills || []).map((skill) => String(skill || '').trim()).filter(Boolean);
    const years = Number(job?.experienceYears) || 0;
    const rate = Number(job?.hourlyRate);
    const hasRate = Number.isFinite(rate) && rate > 0;
    return [
      {
        name: 'Type of work',
        label: work ? 'Task' : 'Not listed',
        value: work || 'Not added yet',
        note: 'The kind of farm work this posting is for.',
      },
      {
        name: 'Skills',
        label: skills.length ? `${skills.length} listed` : 'Not listed',
        value: skills.join(', ') || 'Not added yet',
        note: 'Agencies and workers are compared against these skills.',
      },
      {
        name: 'Daily rate',
        label: hasRate ? 'Per worker' : 'Not set',
        value: hasRate ? formatPeso(rate) : 'Not set',
        note: 'The amount offered for one worker for one day.',
      },
      {
        name: 'Experience',
        label: years ? 'Minimum' : 'No minimum',
        value: years ? experienceLabel(years) : 'Not set',
        note: years
          ? 'How many years you want the crew to have done this kind of work.'
          : 'This posting does not ask for a minimum number of years.',
      },
    ];
  }

  function openJobScaleDetails(job) {
    if (!job) return;
    openScaleDetails(
      'Job scales',
      job.title || 'This posting',
      'Each part of the posting is listed on its own so you can read the work, skills, pay, and experience.',
      jobScaleCards(job)
    );
  }

  function jobNeedLine(job) {
    const skills = (job?.skills || []).map((skill) => String(skill || '').trim()).filter(Boolean);
    const hint = skills[0] || job?.workType || 'Work, skills, pay';
    return scaleOpenButton(
      'view-job-scales',
      `data-job-id="${escapeHtml(job?.id || '')}"`,
      'Job scales',
      `${hint} · ${formatPeso(job?.hourlyRate)}`,
      'View'
    );
  }

  function contractIcon(action, icon, label, attrs, extraClass) {
    return `<button type="button" class="btn-outline-sm btn-icon${extraClass ? ' ' + extraClass : ''}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" ${attrs}><i class="fas ${icon}" aria-hidden="true"></i></button>`;
  }

  function contractUploadPartyLabel(contract) {
    const by = contract?.uploadedBy;
    if (by === 'client') return 'Your scan';
    if (by === 'agency') return 'Agency scan';
    if (contract?.fileName) return 'Signed scan on file';
    return 'No file yet';
  }

  function readContractFile(file) {
    const maxBytes = 900 * 1024;
    if (!file) return Promise.reject(new Error('Choose a signed contract photo or PDF.'));
    if (file.size > maxBytes) return Promise.reject(new Error('File must be 900 KB or smaller.'));
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve({
        fileName: file.name,
        fileData: String(reader.result || ''),
        mimeType: file.type || '',
      });
      reader.onerror = () => reject(new Error('Could not read that file.'));
      reader.readAsDataURL(file);
    });
  }

  function openClientUploadContractPicker() {
    const Flow = flowApi();
    const targets = (state.jobs || []).filter((job) => {
      if (!job?.agencyId || !Flow) return false;
      const flow = Flow.getFlow(job.id, job.agencyId);
      return flow && Flow.contractUploadAllowed?.(flow);
    });
    if (!targets.length) {
      return Swal.fire('No jobs yet', 'Confirm an agency first. After face-to-face signing, upload the signed scan here.', 'info');
    }
    if (targets.length === 1) return promptClientUploadContract(targets[0]);
    Swal.fire({
      title: 'Choose a job',
      html: `<div style="display:flex;flex-direction:column;gap:8px;">${targets.map((job) => `<button type="button" class="swal-action-btn" data-job-id="${escapeHtml(job.id)}" style="padding:10px 12px;border:1px solid #d7ebda;border-radius:8px;background:#f4faf5;cursor:pointer;text-align:left;">${escapeHtml(job.agencyName || 'Agency')} — ${escapeHtml(job.title || 'Job')}</button>`).join('')}</div>`,
      showConfirmButton: false,
      showCloseButton: true,
      didOpen: () => {
        document.querySelectorAll('.swal-action-btn').forEach((btn) => {
          btn.onclick = () => {
            const job = state.jobs.find((item) => item.id === btn.dataset.jobId);
            Swal.close();
            if (job) promptClientUploadContract(job);
          };
        });
      },
    });
  }

  function promptClientUploadContract(job) {
    const Flow = flowApi();
    const flow = job?.agencyId ? Flow?.getFlow?.(job.id, job.agencyId) : null;
    if (!flow || !Flow) return Swal.fire('No agency yet', 'Confirm an agency for this job first.', 'info');
    if (!Flow.contractUploadAllowed(flow)) {
      return Swal.fire('Not yet', 'Wait until the agency has approved this request. Then sign face to face and upload the scan.', 'info');
    }
    const replacing = !!flow.contract?.fileName;
    Swal.fire({
      title: replacing ? 'Replace signed scan' : 'Upload signed contract',
      html: `
        <div class="agreement-upload">
          <p class="agreement-upload-kicker">Face-to-face signing only</p>
          <p class="agreement-upload-note">Sign with the agency in person, then upload a photo or PDF of the signed paperwork. This does not block worker deployment.</p>
          <label class="agreement-file-btn" for="swalContractFile"><i class="fas fa-file-upload"></i> Choose photo or PDF</label>
          <input type="file" id="swalContractFile" class="agreement-file-input" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg">
          <p id="swalContractFileName" class="agreement-file-name">No file chosen</p>
          <label for="swalContractNotes">Notes</label>
          <textarea id="swalContractNotes" rows="2" placeholder="Optional note about this signed document"></textarea>
        </div>`,
      showCancelButton: true,
      showCloseButton: true,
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
          uploadedBy: 'client',
        })).catch((err) => {
          Swal.showValidationMessage(err.message || 'Choose a signed contract file');
        });
      },
    }).then((res) => {
      if (!res.isConfirmed) return;
      try {
        Flow.uploadContract(flow, res.value);
        Flow.syncClientJob?.(job, flow);
        persistAll();
        syncJobsFromFlow();
        addActivity(`Uploaded signed contract for ${job.title || job.jobTitle || 'job'}`, 'fa-file-upload');
        const N = notifyApi();
        const agencyId = resolveAgencyRecipientId({ name: job.agencyName, id: job.agencyId });
        if (N) {
          N.notifyMatch('agency', agencyId, 'Signed contract uploaded', `${getClientInfo().name} uploaded a signed contract scan for "${job.title || job.jobTitle}".`, job.id);
        }
        renderAll();
        successPopup('Uploaded', 'Signed contract scan is in Contract Vault.');
      } catch (err) {
        Swal.fire('Could not upload', err.message || 'Try again.', 'warning');
      }
    });
  }

  function renderContractsView() {
    syncJobsFromFlow();
    const el = document.getElementById('contractsTableBody');
    if (!el) return;
    el.innerHTML = state.contracts.length
      ? state.contracts.map((c) => `
      <tr>
        <td><strong>With ${escapeHtml(c.agencyName || 'Agency')}</strong></td>
        <td>${escapeHtml(c.jobTitle)}</td>
        <td><span class="status-badge ${statusClass(c.status)}">${escapeHtml(c.status)}</span></td>
        <td>${escapeHtml(contractUploadPartyLabel(c))}</td>
        <td>${c.uploadedDate ? formatDate(c.uploadedDate) : '—'}</td>
        <td>
          ${c.fileName ? contractIcon('view', 'fa-eye', 'View', `data-contract-action="view" data-contract-id="${c.id}"`) : ''}
          ${contractIcon('upload', c.fileName ? 'fa-sync-alt' : 'fa-upload', c.fileName ? 'Replace scan' : 'Upload scan', `data-contract-action="upload" data-contract-id="${c.id}"`, 'btn-primary-sm')}
          ${['Ended', 'Ended by Parties', 'Completed', 'Job Completed'].includes(c.status) ? '' : contractIcon('extend', 'fa-calendar-plus', 'Extend contract', `data-contract-action="extend" data-contract-id="${c.id}"`)}
          ${['Ended', 'Ended by Parties'].includes(c.status) ? '' : contractIcon('end', 'fa-ban', 'End arrangement', `data-contract-action="end" data-contract-id="${c.id}"`)}
          ${c.fileName ? contractIcon('download', 'fa-download', 'Download', `data-contract-action="download" data-contract-id="${c.id}"`) : ''}
        </td>
      </tr>`).join('')
      : '<tr><td colspan="6" class="empty-cell">No contracts yet. After the agency approves and you confirm, sign face to face and upload the signed scan here.</td></tr>';
    renderClientPaymentHistory();
    renderDashboardContractsPreview();
  }

  function settlementStatusLabel(status) {
    if (status === 'paid') return 'Verified on ledger';
    if (status === 'confirmed') return 'Verified on ledger';
    if (status === 'refunded') return 'Refund recorded (manual)';
    if (status === 'rejected') return 'Proof rejected';
    if (status === 'cancelled') return 'Proof cancelled';
    if (status === 'awaiting_agency') return 'Proof submitted — awaiting verify';
    if (status === 'summary') return 'Awaiting your payment';
    return 'Awaiting payment';
  }

  function renderClientPaymentHistory() {
    const body = document.getElementById('clientPaymentHistoryBody');
    if (!body) return;
    const Flow = flowApi();
    const client = getClientInfo();
    const flows = Flow ? Flow.getFlowsForClient(client.id, client.name).filter((flow) => flow.settlement?.ownerConfirmedAt) : [];
    body.innerHTML = flows.length
      ? flows.map((flow) => {
        const settlement = flow.settlement;
        return `<tr>
          <td>${escapeHtml(formatDate(settlement.paidAt || settlement.ownerConfirmedAt) || '—')}</td>
          <td>${escapeHtml(flow.jobTitle || 'Job')}</td>
          <td>${escapeHtml(flow.agencyName || '—')}</td>
          <td>${payPeso(settlement.total)}</td>
          <td>${escapeHtml(settlement.methodLabel || '—')}</td>
          <td>${escapeHtml(settlementStatusLabel(settlement.status))}</td>
          <td>${escapeHtml(settlement.receipt?.id || '—')}</td>
        </tr>`;
      }).join('')
      : '<tr><td colspan="7" class="empty-cell">No payments yet. Confirm a completed job to generate the summary.</td></tr>';
  }

  function jobStubForPayment(jobId) {
    const Flow = flowApi();
    const client = getClientInfo();
    const flow = Flow?.getFlowsForClient(client.id, client.name).find((item) => String(item.jobId) === String(jobId));
    if (!flow) return null;
    return { id: flow.jobId, agencyId: flow.agencyId, title: flow.jobTitle, agencyName: flow.agencyName };
  }

  function settlementFlowForJob(job, flowId) {
    const Flow = flowApi();
    if (!Flow) return null;
    if (flowId) {
      const named = Flow.getFlowById(flowId);
      if (named) return named;
    }
    if (!job) return null;
    if (job.agencyId) {
      const direct = Flow.getFlow(job.id, job.agencyId);
      if (direct) return direct;
    }
    const client = getClientInfo();
    const matches = Flow.getFlowsForClient(client.id, client.name)
      .filter((item) => String(item.jobId) === String(job.id));
    return matches.find((item) => (item.deployment?.workerIds || []).length || (item.deployment?.workerTracks || []).length)
      || matches[0]
      || null;
  }

  function crewPayButton(flow, job, hasCrew) {
    if (!flow) return '';
    const tracks = Array.isArray(flow.deployment?.workerTracks) ? flow.deployment.workerTracks.length : 0;
    const ids = Array.isArray(flow.deployment?.workerIds) ? flow.deployment.workerIds.length : 0;
    const status = String(flow.flowStatus || '').toLowerCase();
    const onAJob = hasCrew || tracks > 0 || ids > 0 || /deploy|progress|complete|active|agreement/.test(status);
    if (!onAJob) return '';
    return `<button type="button" class="btn-primary-sm" data-action="confirm-completion" data-job-id="${escapeHtml(job?.id || flow.jobId)}" data-flow-id="${escapeHtml(flow.id)}">Payment</button>`;
  }

  function settlementActionButton(job) {
    const flow = settlementFlowForJob(job);
    if (!flow || !['job_completed', 'rated_archived', 'workers_deployed', 'job_in_progress', 'extension_pending'].includes(flow.flowStatus)) return '';
    const crew = (flow.deployment?.workerIds || []).length || (flow.deployment?.workerTracks || []).length;
    if (!crew && !['job_completed', 'rated_archived'].includes(flow.flowStatus)) return '';
    return `<button type="button" class="btn-primary-sm" data-action="confirm-completion" data-job-id="${escapeHtml(job.id)}" data-flow-id="${escapeHtml(flow.id)}">Payment</button>`;
  }

  const SETTLE_METHODS = [
    { id: 'external_transfer', name: 'External transfer', note: 'Pay FarmEZ via your GCash / bank app using the details below', mark: '↗', color: '#1f7b3e' },
    { id: 'pay_in_person', name: 'Pay at agency', note: 'Pay in person at the agency office, then upload proof', mark: '₱', color: '#0f4b2b' },
  ];
  let settleDraft = null;

  function settleMethodFromFlow(flow) {
    const raw = String(flow?.clientPayment?.method || flow?.settlement?.method || 'external_transfer');
    if (raw === 'pay_in_person' || raw === 'cash') return 'pay_in_person';
    if (
      raw === 'external_transfer'
      || raw === 'gcash'
      || raw === 'maya'
      || raw === 'bank'
      || raw === 'bdo'
      || raw === 'bpi'
      || raw === 'pnb'
      || raw === 'metrobank'
    ) return 'external_transfer';
    return 'external_transfer';
  }

  function settleStepsHtml(step) {
    const item = (number, label) => {
      const done = number < step;
      const on = number === step;
      const mark = done ? '<i class="fas fa-check"></i>' : String(number);
      return `<div class="settle-step${done ? ' is-done' : ''}${on ? ' is-on' : ''}"><span class="settle-num">${mark}</span>${label}</div>`;
    };
    const line = (done) => `<span class="settle-line${done ? ' is-done' : ''}"></span>`;
    return `${item(1, 'Review')}${line(step > 1)}${item(2, 'Pay')}${line(step > 2)}${item(3, 'Status')}`;
  }

  function settlementIsVerified(settlement) {
    const status = String(settlement?.status || '');
    return status === 'paid' || status === 'confirmed';
  }

  function settlementReviewFacts(flow) {
    const settlement = flow?.settlement || {};
    const Flow = flowApi();
    const quote = Flow && typeof Flow.settlementQuote === 'function' ? Flow.settlementQuote(flow) : null;
    const workers = Number(settlement.workers);
    const days = Number(settlement.days);
    const daily = Number(settlement.daily);
    return {
      workers: Number.isFinite(workers) && workers > 0 ? workers : (Number(quote?.workers) || 0),
      days: Number.isFinite(days) && days > 0 ? days : (Number(quote?.days) || 1),
      daily: Number.isFinite(daily) && daily > 0 ? daily : (Number(quote?.daily) || 0),
    };
  }

  function settlePaymentDetails(flow) {
    const Flow = flowApi();
    return flow?.settlement?.paymentDetails || Flow?.FARMEZ_PAYMENT_DETAILS || {
      accountName: 'FarmEZ Platform',
      gcashName: 'FarmEZ Payments',
      gcashNumber: '0917 000 0000',
      bankName: 'BDO',
      bankAccountName: 'FarmEZ Inc.',
      bankAccountNumber: '0012 3456 7890',
      instructions: 'Demonstration only. These are sample account details, not a live merchant account. FarmEZ records your proof and does not charge a card or move money.',
    };
  }

  function settleAgencyContact(flow, job) {
    const dep = flow?.deployment || {};
    const reg = window.FarmEZMockRegistry;
    const catalog = reg?.getAgencyById?.(flow?.agencyId) || reg?.getAgencyByName?.(flow?.agencyName || job?.agencyName) || null;
    const person = dep.agencyContactPerson || job?.agencyContactPerson || catalog?.repName || flow?.agencyName || 'Agency office';
    const phone = dep.agencyContactPhone || job?.agencyContactPhone || catalog?.phone || '';
    const address = dep.agencyOfficeAddress || catalog?.officeAddress || catalog?.address || '';
    const notes = dep.agencyPayoutNotes || catalog?.payoutNotes || '';
    return { person, phone, address, notes };
  }

  function settleInstructionsHtml(methodId, flow, job) {
    if (methodId === 'pay_in_person') {
      const contact = settleAgencyContact(flow, job);
      return `
        <p><strong>Pay at ${escapeHtml(flow?.agencyName || job?.agencyName || 'the agency')}</strong></p>
        <p>Bring the full amount due (wages + FarmEZ fee). The agency collects for FarmEZ; after verification FarmEZ keeps its fee and releases wages to the agency.</p>
        ${contact.address ? `<p>Address: ${escapeHtml(contact.address)}</p>` : '<p>Ask the agency for their office address in chat if it is not listed.</p>'}
        <p>Contact: ${escapeHtml(contact.person)}${contact.phone ? ` · ${escapeHtml(contact.phone)}` : ''}</p>
        ${contact.notes ? `<p>${escapeHtml(contact.notes)}</p>` : ''}
        <p class="settle-instructions-note">After you pay, enter the reference and upload a photo of the proof below.</p>`;
    }
    const details = settlePaymentDetails(flow);
    return `
      <p><strong>Pay FarmEZ outside the app</strong></p>
      <p>${escapeHtml(details.instructions || '')}</p>
      <ul>
        <li>GCash: ${escapeHtml(details.gcashName || details.accountName || 'FarmEZ')} · ${escapeHtml(details.gcashNumber || '—')}</li>
        <li>Bank: ${escapeHtml(details.bankName || '—')} · ${escapeHtml(details.bankAccountName || '')} · ${escapeHtml(details.bankAccountNumber || '—')}</li>
      </ul>
      <p class="settle-instructions-note">Then enter the transaction reference and upload your receipt screenshot.</p>`;
  }

  function closeSettlement() {
    const modal = document.getElementById('settlePayModal');
    if (modal) modal.style.display = 'none';
  }

  function showSettlePayError(message) {
    const error = document.getElementById('settlePayError');
    if (!error) return;
    error.hidden = !message;
    error.textContent = message || '';
  }

  function renderSettlement() {
    if (!settleDraft) return;
    const step = settleDraft.step;
    const settlement = settleDraft.flow.settlement || {};
    const verified = settlementIsVerified(settlement);
    const facts = settlementReviewFacts(settleDraft.flow);
    const days = facts.days;
    const dayLabel = days === 1 ? 'day' : 'days';
    const contact = settleAgencyContact(settleDraft.flow, settleDraft.job);
    const reference = settlement.transactionRef || '—';
    document.getElementById('settleStep1').hidden = step !== 1;
    document.getElementById('settleStep2').hidden = step !== 2;
    document.getElementById('settleStep3').hidden = step !== 3;
    const steps = document.getElementById('settleSteps');
    if (steps) steps.innerHTML = settleStepsHtml(step);
    const review = document.getElementById('settleReview');
    if (review && step === 1) {
      review.innerHTML = `
        <div class="settle-due"><span>Total amount due</span><span>${payPeso(settlement.total)}</span></div>
        <div class="settle-row"><span>Workers who completed the job</span><b>${escapeHtml(facts.workers)}</b></div>
        <div class="settle-row"><span>Completed work duration</span><b>${escapeHtml(days)} ${dayLabel}</b></div>
        <div class="settle-row"><span>Daily rate</span><b>${payPeso(facts.daily)}</b></div>
        <div class="settle-jobline"><strong>${escapeHtml(settleDraft.title)}</strong><span class="settle-agency">${escapeHtml(settleDraft.agency)}</span></div>
        <div class="settle-row"><span>Payment status</span><b>${escapeHtml(settlementStatusLabel(settlement.status))}</b></div>`;
    }
    const visit = document.getElementById('settleVisit');
    if (visit && step === 2) {
      const place = contact.address || 'Location is not on file yet. Ask the agency in messages.';
      const who = `${contact.person || settleDraft.agency}${contact.phone ? ` · ${contact.phone}` : ''}`;
      visit.innerHTML = `
        <div class="settle-row"><span>Assigned agency</span><b>${escapeHtml(settleDraft.agency)}</b></div>
        <div class="settle-row"><span>Location</span><b>${escapeHtml(place)}</b></div>
        <div class="settle-row"><span>Contact</span><b>${escapeHtml(who)}</b></div>
        ${contact.notes ? `<div class="settle-row"><span>Hours / notes</span><b>${escapeHtml(contact.notes)}</b></div>` : ''}
        <div class="settle-row"><span>Payment reference</span><b>${escapeHtml(reference)}</b></div>
        <div class="settle-due"><span>Amount to pay</span><span>${payPeso(settlement.total)}</span></div>
        <ol class="settle-ol">
          <li>Visit your assigned agency.</li>
          <li>Present your payment reference number.</li>
          <li>Pay the displayed amount.</li>
          <li>Ask the agency to verify and confirm the payment.</li>
        </ol>`;
    }
    const hero = document.getElementById('settleHero');
    const sentTitle = document.getElementById('settleSentTitle');
    const sent = document.getElementById('settleSentLead');
    if (hero) {
      hero.classList.toggle('is-wait', !verified);
      hero.classList.toggle('is-done', verified);
      hero.innerHTML = verified ? '<i class="fas fa-check"></i>' : '<i class="fas fa-clock"></i>';
    }
    if (sentTitle) sentTitle.textContent = verified ? "You're All Set!" : 'Waiting for verification';
    if (sent) {
      sent.textContent = verified
        ? 'The agency verified this payment in FarmEZ.'
        : settlement.status === 'refunded'
          ? 'An admin recorded a manual refund. The agency has not verified a new payment.'
          : `This payment is still pending. ${settleDraft.agency} must verify it before it is complete.`;
    }
    const receipt = document.getElementById('settleReceipt');
    if (receipt && step === 3) {
      receipt.innerHTML = `
        <div class="settle-row"><span>Transaction reference</span><b>${escapeHtml(reference)}</b></div>
        <div class="settle-row"><span>${verified ? 'Verified amount' : 'Amount due'}</span><b>${payPeso(verified ? (settlement.receipt?.total ?? settlement.total) : settlement.total)}</b></div>
        <div class="settle-row"><span>Payment status</span><b>${escapeHtml(verified ? 'Verified by agency' : settlementStatusLabel(settlement.status))}</b></div>`;
    }
  }

  function flowClientName(flow) {
    return flow?.clientName || 'Farm owner';
  }

  function showSettlementModal() {
    const modal = document.getElementById('settlePayModal');
    if (!modal) return;
    modal.style.zIndex = '3600';
    modal.style.display = 'flex';
  }

  async function openSettlement(job, flowId) {
    const Flow = flowApi();
    const flow = settlementFlowForJob(job, flowId);
    if (!Flow || !flow) {
      Swal.fire('No job', 'This job is not with an agency yet.', 'info');
      return;
    }
    try {
      Flow.confirmOwnerCompletion(flow);
    } catch (err) {
      Swal.fire('Not ready', err.message || 'Deploy workers before opening payment.', 'info');
      return;
    }
    const status = String(flow.settlement?.status || '');
    let step = 1;
    if (settlementIsVerified(flow.settlement) || flow.settlement?.instructionsSeenAt || status === 'refunded' || status === 'awaiting_agency') step = 3;
    const linkedJob = job || { id: flow.jobId, agencyId: flow.agencyId, title: flow.jobTitle, agencyName: flow.agencyName };
    settleDraft = {
      flow,
      job: linkedJob,
      title: flow.jobTitle || linkedJob.title || 'Job',
      agency: flow.agencyName || linkedJob.agencyName || 'the agency',
      method: settleMethodFromFlow(flow) || 'pay_in_person',
      step,
    };
    showSettlePayError('');
    try {
      renderSettlement();
    } catch (err) {
      Swal.fire('Payment', err.message || 'Could not open the payment summary.', 'error');
      return;
    }
    showSettlementModal();
    const saved = await Flow.whenPersisted?.();
    if (saved === false && settleDraft?.flow?.id === flow.id) {
      showSettlePayError('This summary is open here. It is still syncing, so the agency may not see the reference yet.');
    }
  }

  let settleSubmitting = false;

  function compressReceiptImage(file) {
    if (!file) return Promise.reject(new Error('Upload a JPG or PNG photo of your payment receipt.'));
    const typeOk = /^image\/(png|jpeg|jpg|webp)$/i.test(file.type || '') || /\.(png|jpe?g|webp)$/i.test(file.name || '');
    if (!typeOk) return Promise.reject(new Error('Upload a JPG or PNG photo of the receipt. PDF files are not accepted.'));
    if (file.size > 8 * 1024 * 1024) return Promise.reject(new Error('That photo is too large.'));
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Could not read that file.'));
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const maxSide = 960;
          const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('Could not prepare that photo.'));
            return;
          }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const data = canvas.toDataURL('image/jpeg', 0.62);
          if (!data.startsWith('data:image/') || data.length > 450000) {
            reject(new Error('That photo is still too large after compression. Try a smaller screenshot.'));
            return;
          }
          const base = String(file.name || 'receipt').replace(/\.[^.]+$/, '') || 'receipt';
          resolve({ fileName: `${base}.jpg`, fileData: data, mimeType: 'image/jpeg' });
        };
        img.onerror = () => reject(new Error('Could not read that image.'));
        img.src = String(reader.result || '');
      };
      reader.readAsDataURL(file);
    });
  }

  async function submitSettlementPayment() {
    if (!settleDraft?.flow || settleSubmitting) return;
    const Flow = flowApi();
    const method = SETTLE_METHODS.find((item) => item.id === settleDraft.method) || SETTLE_METHODS[0];
    const transactionRef = document.getElementById('settleTxnRef')?.value.trim() || '';
    const payerName = document.getElementById('settlePayerName')?.value.trim() || '';
    const notes = document.getElementById('settlePayNotes')?.value.trim() || '';
    const file = document.getElementById('settleProofFile')?.files?.[0];
    const payBtn = document.getElementById('settlePay');
    showSettlePayError('');
    if (transactionRef.length < 4) {
      showSettlePayError('Enter the transaction reference number from your receipt.');
      return;
    }
    if (!file) {
      showSettlePayError('Upload a JPG or PNG photo of your payment receipt.');
      return;
    }
    settleSubmitting = true;
    if (payBtn) payBtn.disabled = true;
    const snapshot = JSON.parse(JSON.stringify(settleDraft.flow.settlement || null));
    try {
      const proof = await compressReceiptImage(file);
      Flow.recordOwnerPayment(settleDraft.flow, {
        method: method.id,
        transactionRef,
        payerName,
        notes,
        proof,
      });
      const saved = await Flow.whenPersisted?.();
      if (saved === false) throw new Error('Could not save this proof. Check your connection and try again.');
      settleDraft.step = 3;
      renderSettlement();
      syncJobsFromFlow();
      persistAll();
      renderAll();
      addActivity(`Submitted payment proof for "${settleDraft.title}"`, 'fa-receipt');
      const N = notifyApi();
      const agencyId = settleDraft.flow.agencyId || settleDraft.job?.agencyId;
      if (N && agencyId) {
        N.notifyJob(
          'agency',
          agencyId,
          'Payment proof submitted',
          `${getClientInfo().name} submitted payment proof for "${settleDraft.title}". This is a manual record, not a processed payment.`,
          settleDraft.job?.id || settleDraft.flow.jobId
        );
      }
    } catch (err) {
      if (snapshot && settleDraft.flow) {
        settleDraft.flow.settlement = snapshot;
        Flow?.upsertFlow?.(settleDraft.flow);
      }
      showSettlePayError(err.message || 'Could not submit proof.');
    } finally {
      settleSubmitting = false;
      if (payBtn) payBtn.disabled = false;
    }
  }

  async function cancelSettlementProof() {
    if (!settleDraft?.flow || settleSubmitting) return;
    const Flow = flowApi();
    const snapshot = JSON.parse(JSON.stringify(settleDraft.flow.settlement || null));
    try {
      Flow.cancelOwnerPayment(settleDraft.flow);
      const saved = await Flow.whenPersisted?.();
      if (saved === false) throw new Error('Could not cancel this proof. Check your connection and try again.');
      settleDraft.step = 1;
      renderSettlement();
      syncJobsFromFlow();
      renderAll();
      showSettlePayError('');
    } catch (err) {
      if (snapshot && settleDraft.flow) {
        settleDraft.flow.settlement = snapshot;
        Flow?.upsertFlow?.(settleDraft.flow);
      }
      Swal.fire('Could not cancel', err.message || 'Try again.', 'warning');
    }
  }

  function renderDashboardContractsPreview() {
    const el = document.getElementById('dashboardContractsPreview');
    if (!el) return;
    const pending = state.contracts.filter((c) => c.fileName || ['Pending Review', 'Pending Client Review', 'Pending Upload', 'Client Agreed'].includes(c.status)).slice(0, 3);
    el.innerHTML = pending.length
      ? pending.map((c) => `
        <tr>
          <td>${escapeHtml(c.jobTitle)}</td>
          <td>${escapeHtml(c.agencyName)}</td>
          <td><span class="status-badge ${statusClass(c.status)}">${escapeHtml(c.status)}</span></td>
          <td>${c.uploadedDate ? formatDate(c.uploadedDate) : '—'}</td>
          <td>${contractIcon('view', 'fa-eye', 'View', `data-contract-action="view" data-contract-id="${c.id}"`)}</td>
        </tr>`).join('')
      : '<tr><td colspan="5" class="empty-cell">No contracts awaiting review.</td></tr>';
  }

  function renderRecentActivity() {
    const el = document.getElementById('recentActivityList');
    if (!el) return;
    el.innerHTML = state.activity.length
      ? state.activity.slice(0, 6).map((a) => `
      <li><i class="fas ${a.icon}"></i><span>${escapeHtml(a.text)}</span><time>${formatDate(a.time)}</time></li>`).join('')
      : '<li class="empty-note">No recent activity yet.</li>';
  }

  function getConversationAgencies() {
    const ids = new Set(Object.keys(state.chats).filter((id) => state.chats[id]?.length));
    state.jobs.filter((j) => j.agencyId).forEach((j) => ids.add(j.agencyId));
    getMatchedAgenciesList().slice(0, 5).forEach((a) => ids.add(a.id));
    return Array.from(ids).map(getAgency).filter(Boolean);
  }

  function messageReadKey() {
    return `farmez_client_${getClientId() || 'session'}_message_reads`;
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

  function syncMessagesNav(unreadCount) {
    const li = document.querySelector('.nav-links li[data-tab="messages"]');
    if (!li) return;
    const count = Number(unreadCount) || 0;
    li.classList.toggle('has-unread', count > 0);
    li.querySelector('.nav-unread-count')?.remove();
  }

  function acknowledgeOpenClientThread() {
    if (!messagesPaneOpen()) return;
    const Flow = flowApi();
    if (state.activeChatFlowId && Flow) {
      const flow = Flow.getFlowById(state.activeChatFlowId);
      if (flow) markConversationRead(flow.id, flow.messages);
      return;
    }
    if (!state.activeChatAgencyId || getConversationFlows().length) return;
    const agencyId = state.activeChatAgencyId;
    const key = Flow && state.activeJobId ? Flow.chatKey(state.activeJobId, agencyId) : agencyId;
    markConversationRead(`agency:${agencyId}`, state.chats[key] || state.chats[agencyId] || []);
  }

  function renderMessagesView() {
    const openFlows = getConversationFlows();
    if (openFlows.length) {
      ensureReadBaseline(openFlows.map((flow) => ({ id: flow.id, messages: flow.messages })));
    } else {
      ensureReadBaseline(getConversationAgencies().map((agency) => ({
        id: `agency:${agency.id}`,
        messages: state.chats[agency.id] || [],
      })));
    }
    acknowledgeOpenClientThread();
    renderConversationList();
    if (!state.activeChatAgencyId && getConversationAgencies().length) {
      state.activeChatAgencyId = getConversationAgencies()[0].id;
    }
    renderActiveChat();
  }

  function getConversationFlows() {
    const Flow = flowApi();
    if (!Flow) return [];
    const client = getClientInfo();
    return Flow.getFlowsForClient(client.id, client.name).filter((f) => f.flowStatus !== Flow.FLOW.RATED_ARCHIVED);
  }

  function messageSearchText() {
    return (document.getElementById('clientMessagesSearch')?.value || '').trim().toLowerCase();
  }

  function bindClientMessageClear() {
    const box = document.getElementById('clientMessagesSearch');
    if (!box || box.dataset.bound === '1') return;
    box.dataset.bound = '1';
    box.addEventListener('input', () => renderConversationList());
  }

  function latestMessageTime(flow) {
    let latest = Date.parse(flow?.updatedAt || '') || 0;
    (flow?.messages || []).forEach((message) => {
      const time = Date.parse(message && message.time) || 0;
      if (time > latest) latest = time;
    });
    return latest;
  }

  function renderConversationList() {
    const el = document.getElementById('conversationList');
    if (!el) return;
    bindClientMessageClear();
    const search = messageSearchText();
    const allFlows = getConversationFlows().slice().sort((a, b) => latestMessageTime(b) - latestMessageTime(a));
    let flows = allFlows;
    if (search) {
      flows = flows.filter((flow) => [flow.agencyName, flow.jobTitle, flow.id, ...(flow.messages || []).map((item) => item.text)].join(' ').toLowerCase().includes(search));
    }
    if (allFlows.length) {
      syncMessagesNav(allFlows.filter((flow) => conversationUnread(flow.id, flow.messages, 'client')).length);
      el.innerHTML = flows.length ? flows.map((f) => {
        const last = (f.messages || []).slice(-1)[0];
        const active = state.activeChatFlowId === f.id ? ' active' : '';
        const unread = conversationUnread(f.id, f.messages, 'client');
        return `
          <button type="button" class="conv-item${active}${unread ? ' unread' : ''}" data-flow-id="${escapeHtml(f.id)}" data-agency-id="${escapeHtml(f.agencyId)}" data-job-id="${escapeHtml(f.jobId)}">
            <span class="ig-avatar">${escapeHtml(nameInitials(f.agencyName))}</span>
            <span class="ig-conv-copy">
              <strong>${escapeHtml(f.agencyName)}</strong>
              <small>${escapeHtml(previewText(last?.text || f.jobTitle))}</small>
            </span>
            ${unread ? '<span class="unread-dot" aria-label="New message"></span>' : ''}
          </button>`;
      }).join('') : '<p class="empty-note">No messages match this search.</p>';
      return;
    }
    const agencies = getConversationAgencies().slice().sort((a, b) => {
      const stamp = (id) => (state.chats[id] || []).reduce((latest, message) => Math.max(latest, Date.parse(message && message.time) || 0), 0);
      return stamp(b.id) - stamp(a.id);
    });
    syncMessagesNav(agencies.filter((agency) => conversationUnread(`agency:${agency.id}`, state.chats[agency.id] || [], 'client')).length);
    el.innerHTML = agencies.length
      ? agencies.map((a) => {
        const msgs = state.chats[a.id] || [];
        const last = msgs[msgs.length - 1];
        const active = a.id === state.activeChatAgencyId ? ' active' : '';
        const unread = conversationUnread(`agency:${a.id}`, msgs, 'client');
        return `
          <button type="button" class="conv-item${active}${unread ? ' unread' : ''}" data-agency-id="${a.id}">
            <span class="ig-avatar">${escapeHtml(nameInitials(a.name))}</span>
            <span class="ig-conv-copy">
              <strong>${escapeHtml(a.name)}</strong>
              <small>${escapeHtml(previewText(last?.text || a.serviceArea))}</small>
            </span>
            ${unread ? '<span class="unread-dot" aria-label="New message"></span>' : ''}
          </button>`;
      }).join('')
      : '<p class="empty-note">Chat with matched agencies after posting a job.</p>';
  }

  function renderActiveChat() {
    const Flow = flowApi();
    const flow = state.activeChatFlowId && Flow ? Flow.getFlowById(state.activeChatFlowId) : null;
    const agency = flow ? getAgency(flow.agencyId) : (state.activeChatAgencyId ? getAgency(state.activeChatAgencyId) : null);
    const header = document.getElementById('chatAgencyHeader');
    const messages = document.getElementById('chatMessagesArea');
    const inputWrap = document.getElementById('chatInputWrap');
    if (!agency && !flow) {
      if (header) header.innerHTML = '<p>Select a conversation</p>';
      if (messages) messages.innerHTML = '';
      if (inputWrap) inputWrap.style.display = 'none';
      return;
    }
    if (inputWrap) inputWrap.style.display = '';
    const job = flow
      ? state.jobs.find((j) => j.id === flow.jobId)
      : (state.jobs.find((j) => j.agencyId === agency.id) || state.jobs.find((j) => ['Posted', 'Matched Agencies Found', 'Matching Agencies', 'Agency Selected', 'Draft'].includes(j.status)) || state.jobs[0]);
    if (flow) {
      state.activeJobId = flow.jobId;
      state.activeChatAgencyId = flow.agencyId;
    } else {
      state.activeJobId = job?.id || null;
    }
    const submitRow = document.querySelector('#chatInputWrap .chat-submit-row');
    if (submitRow) submitRow.style.display = requestAlreadyWithAgency(flow, job, agency?.id) ? 'none' : '';

    if (header) {
      const showBack = !!(state.viewingMatchJobId && state.matches[state.viewingMatchJobId]?.length);
      const subtitle = flow?.jobTitle || agency.serviceArea || 'Agency';
      header.innerHTML = `
        <div class="ig-chat-head">
          ${showBack ? `<button type="button" id="backToMatchesBtn" class="ig-icon-btn" aria-label="Back to matches"><i class="fas fa-arrow-left"></i></button>` : ''}
          <span class="ig-avatar">${escapeHtml(nameInitials(agency.name))}</span>
          <div class="ig-chat-id">
            <h3>${escapeHtml(agency.name)}</h3>
            <p>${escapeHtml(subtitle)}</p>
          </div>
          <div class="chat-header-actions">
            <button type="button" class="ig-icon-btn" id="reportAgencyUserBtn" aria-label="Report user" data-agency-id="${escapeHtml(agency.id)}" data-agency-name="${escapeHtml(agency.name)}" data-flow-id="${escapeHtml(flow?.id || '')}" data-job-id="${escapeHtml(flow?.jobId || state.activeJobId || '')}"><i class="fas fa-flag"></i></button>
            <button type="button" class="ig-icon-btn" data-action="delete-conversation" data-flow-id="${escapeHtml(flow?.id || '')}" data-chat-key="${escapeHtml((!flow && agency) ? ((Flow && state.activeJobId ? Flow.chatKey(state.activeJobId, agency.id) : agency.id) || '') : '')}" aria-label="Delete conversation"><i class="fas fa-trash"></i></button>
          </div>
        </div>`;
    }

    let msgs = [];
    if (flow) msgs = flow.messages || [];
    else if (agency) {
      const key = Flow && state.activeJobId ? Flow.chatKey(state.activeJobId, agency.id) : agency.id;
      msgs = state.chats[key] || state.chats[agency.id] || [];
    }

    if (messages) {
      messages.innerHTML = msgs.length
        ? msgs.map((m) => {
          const cls = m.sender === 'client' ? 'outgoing' : (m.sender === 'system' ? 'system' : 'incoming');
          return `<div class="chat-msg ${cls}"><div class="chat-bubble">${escapeHtml(m.text)}</div></div>`;
        }).join('')
        : '<div class="chat-empty">Send a message</div>';
      messages.scrollTop = messages.scrollHeight;
    }
  }

  function askDeleteClientMessage(flowId, chatKey) {
    if (!flowId && !chatKey) return;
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
      if (flowId && Flow?.clearMessages) {
        const flow = Flow.getFlowById(flowId);
        if (flow) {
          const saved = Flow.clearMessages(flow);
          if (saved?.jobId && saved?.agencyId) {
            state.chats[Flow.chatKey(saved.jobId, saved.agencyId)] = [];
            save(storageKeys().chats, state.chats);
          }
        }
      } else if (chatKey) {
        state.chats[chatKey] = [];
        save(storageKeys().chats, state.chats);
      }
      renderMessagesView();
    });
  }

  function notifyChatMessage(recipientType, recipientId, title, text, refId) {
    const N = notifyApi();
    if (!N || !recipientId) return;
    const preview = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 140);
    if (typeof N.notifyMessage === 'function') N.notifyMessage(recipientType, recipientId, title, preview, refId);
    else N.notifyJob(recipientType, recipientId, title, preview, refId);
  }

  function sendChatMessage(text) {
    const Flow = flowApi();
    const agencyId = state.activeChatAgencyId;
    const body = text.trim();
    if (!agencyId || !body) return;

    if (!state.activeChatFlowId && Flow && state.activeJobId) {
      const existing = Flow.getFlow(state.activeJobId, agencyId);
      if (existing) state.activeChatFlowId = existing.id;
    }

    if (state.activeChatFlowId && Flow) {
      const flow = Flow.getFlowById(state.activeChatFlowId);
      if (flow) {
        const saved = Flow.addMessage(flow, 'client', body);
        const key = Flow.chatKey(saved.jobId, saved.agencyId);
        state.chats[key] = saved.messages;
        save(storageKeys().chats, state.chats);
        notifyChatMessage('agency', saved.agencyId, `Message from ${getClientInfo().name}`, body, saved.id);
        renderActiveChat();
        renderConversationList();
        return;
      }
    }

    const key = Flow && state.activeJobId ? Flow.chatKey(state.activeJobId, agencyId) : agencyId;
    if (!state.chats[key]) state.chats[key] = [];
    state.chats[key].push({
      id: 'msg_' + Date.now(),
      sender: 'client',
      text: text.trim(),
      time: new Date().toISOString(),
    });
    save(storageKeys().chats, state.chats);
    renderActiveChat();
    renderConversationList();
  }

  function requestAlreadyWithAgency(flow, job, agencyId) {
    if (flow?.flowStatus && sameJobId(flow.jobId, job?.id)) return true;
    const chosen = chosenAgencyId(job);
    if (chosen && String(chosen) === String(agencyId || '')) return true;
    if (jobStillAwaitingAgencyChoice(job)) return false;
    return /accepted|approved|confirmed|sent|waiting|contract|agreement|deploy|active|progress|completed/i.test(String(job?.status || ''));
  }

  function agencyForSelection(agencyId, job) {
    const listed = (job && (state.matches[job.id] || []).find((item) => String(item.id || item.agencyId) === String(agencyId))) || null;
    return getAgency(agencyId) || (listed ? (normalizeAgencyCard(mergeCatalogAgency(listed)) || listed) : null);
  }

  function submitRequestToAgency(agencyId) {
    const job = state.activeJobId ? state.jobs.find((j) => j.id === state.activeJobId) : state.jobs.find((j) => !['Job Completed', 'Completed', 'Cancelled', 'Rated / Archived'].includes(j.status));
    if (!job) {
      Swal.fire({ icon: 'warning', title: 'No job posting', text: 'Post a job before sending it to an agency.', confirmButtonColor: '#1f7b3e' });
      return;
    }
    const agency = agencyForSelection(agencyId, job);
    if (!agency) {
      Swal.fire({ icon: 'warning', title: 'Agency not found', text: 'That agency is not available right now. Refresh and try again.', confirmButtonColor: '#1f7b3e' });
      return;
    }
    const chosen = chosenAgencyId(job);
    if (chosen) {
      Swal.fire({
        icon: 'info',
        title: 'Agency selected',
        text: String(chosen) === String(agencyId)
          ? 'Agency selected'
          : 'Agency selected. The other matches are closed for this posting.',
        confirmButtonColor: '#1f7b3e',
      });
      return;
    }

    Swal.fire({
      icon: 'question',
      title: 'Send this job?',
      text: `Ranking is only a suggestion. Send "${job.title}" to ${agency.name} so they can accept or decline?`,
      showCancelButton: true,
      confirmButtonText: 'Send to this agency',
      cancelButtonText: 'Keep reviewing',
      confirmButtonColor: '#1f7b3e',
    }).then((result) => {
      if (!result.isConfirmed) return;
      applyAgencySelection(job, agency, agencyId);
    });
  }

  function freezeJobMatches(jobId) {
    if (!jobId) return;
    state.matchMeta = state.matchMeta || {};
    state.matchMeta[jobId] = {
      ...(state.matchMeta[jobId] || {}),
      frozen: true,
      topWorkers: state.matchMeta[jobId]?.topWorkers || [],
    };
  }

  function applyAgencySelection(job, agency, agencyId) {
    const Flow = flowApi();
    if (chosenAgencyId(job)) return;

    const selectedId = String(agency.id || agencyId || '').trim();
    if (!selectedId) {
      Swal.fire('Agency missing', 'Could not resolve this agency’s id. Pick another match or refresh and try again.', 'warning');
      return;
    }
    // Lock the ranked list the client reviewed — late rematch must not inject more cards.
    freezeJobMatches(job.id);
    job.status = Flow ? Flow.getClientLabel(Flow.FLOW.REQUEST_SENT) : 'Request Sent to Agency';
    job.agencyId = selectedId;
    job.chosenAgencyId = selectedId;
    job.agencyName = agency.name;
    job.deploymentStatus = 'Awaiting agency response';

    let flow = null;
    if (Flow) {
      const clientInfo = getClientInfo();
      flow = Flow.createFlowFromJob(job, { ...agency, id: selectedId }, clientInfo, { flowStatus: Flow.FLOW.REQUEST_SENT });
      if (flow && (flow.flowStatus === Flow.FLOW.MATCHED || flow.flowStatus === Flow.FLOW.REQUEST_POSTED)) {
        flow = Flow.setFlowStatus(flow, Flow.FLOW.REQUEST_SENT, { underReview: false });
      }
      if (flow) {
        flow.agencyId = selectedId;
        flow.agencyName = agency.name || flow.agencyName;
        if (clientInfo?.id) flow.clientId = clientInfo.id;
        if (clientInfo?.name) flow.clientName = clientInfo.name;
        Flow.upsertFlow(flow);
      }
      const preferredLine = Number(job.preferredOfferRate) > 0
        ? `\nPreferred offer below minimum: ${formatPeso(job.preferredOfferRate)} (note only)`
        : '';
      if (flow) {
        Flow.addMessage(flow, 'client', `[Job Request Submitted]\nTitle: ${job.title}\nType of work: ${job.workType}\nWorkers: ${job.workersNeeded}\nFarms: ${farmSitesSummary(job.farmSites || job.farms) || job.location}\nDistribution: ${job.workerDistributionMode || 'per_farm_quota'}\nDaily rate: ${formatPeso(job.hourlyRate)}${preferredLine}\nYears of experience: ${experienceLabel(job.experienceYears)}\nSkills: ${(job.skills || []).join(', ')}`);
      }
      // Do not publish MATCHED flows for other ranked agencies after a real selection —
      // that path was expanding the client match UI and notifying agencies that were never chosen.
      // selected_agency_id is the agency inbox key — Agency 01 hydrates from this when job_flows lag.
      if (window.farmezAPI?.updateLaborRequest && job.id) {
        window.farmezAPI.updateLaborRequest(job.id, {
          selected_agency_id: selectedId,
          agencyId: selectedId,
          agencyName: agency.name,
          agency_name: agency.name,
          client_name: clientInfo?.name || '',
          clientName: clientInfo?.name || '',
          status: 'Request Sent to Agency',
        }).catch(() => {});
      }
      state.activeChatFlowId = flow?.id || state.activeChatFlowId;
      const chatKey = Flow.chatKey(job.id, selectedId);
      state.chats[chatKey] = flow?.messages || state.chats[chatKey] || [];
      if (typeof Flow.whenPersisted === 'function') {
        Flow.whenPersisted().catch(() => false);
      }
    } else {
      if (!state.chats[agencyId]) state.chats[agencyId] = [];
      state.chats[agencyId].push({
        id: 'msg_' + Date.now(),
        sender: 'client',
        text: `[Job Request Submitted]\nTitle: ${job.title}`,
        time: new Date().toISOString(),
      });
    }

    persistAll();
    save(storageKeys().chats, state.chats);
    addActivity(`Request sent to ${agency.name} for review`, 'fa-paper-plane');
    const N = notifyApi();
    const clientId = resolveClientRecipientId();
    const agencyRecipientId = resolveAgencyRecipientId(agency);
    if (N) {
      N.notifyJob('client', clientId, 'Request sent to agency', `Your job "${job.title}" was sent to ${agency.name} for review.`, job.id);
      N.notifyJob('agency', agencyRecipientId, 'New client request', `${getClientInfo().name} submitted "${job.title}" for your review.`, job.id);
    }
    successPopup('Agency selected', `${agency.name} is selected for this job. Other matches are closed.`);
    renderAll();
    if (document.getElementById('matchResultsModal')?.style.display === 'flex') {
      openMatchResultsModal(job, state.matches[job.id] || []);
    }
    if (document.getElementById('compareAgenciesModal')?.style.display === 'flex') {
      openCompareAgencies(job);
    }
  }

  function openChatWithAgency(agencyId, jobId, fromMatchedPage) {
    const Flow = flowApi();
    state.activeChatAgencyId = agencyId;
    if (jobId) state.activeJobId = jobId;
    if (Flow && jobId) {
      const flow = Flow.getFlow(jobId, agencyId);
      if (flow) state.activeChatFlowId = flow.id;
      else state.activeChatFlowId = null;
    }
    if (fromMatchedPage) {
      state.chatFromMatchedFlow = true;
      if (jobId) state.viewingMatchJobId = jobId;
      else if (state.viewingMatchJobId) state.activeJobId = state.viewingMatchJobId;
    }
    if (window.clientPortalShowView) window.clientPortalShowView('messages');
    renderMessagesView();
  }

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

  function looksLikeCoords(text) {
    return /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/.test(String(text || '').trim());
  }

  function cityLabel(text) {
    const raw = String(text || '').trim();
    if (!raw || looksLikeCoords(raw)) return '';
    const parts = raw.split(',').map((part) => part.trim()).filter(Boolean);
    if (parts.length <= 1) return raw;
    const skip = (part) => (
      /^(philippines|ph)$/i.test(part)
      || /^\d{3,6}$/.test(part)
      || /\b(region|province|island)\b/i.test(part)
      || /^(negros|cebu|iloilo|bohol|panay|mindanao|luzon|visayas|metro manila)\b/i.test(part)
    );
    for (let i = parts.length - 1; i >= 0; i -= 1) {
      if (!skip(parts[i])) return parts[i].replace(/-\d+$/, '');
    }
    return parts[0];
  }

  function locationHtml(record) {
    const Places = flowApi();
    const text = String(record?.location || record?.serviceArea || '').trim();
    const city = cityLabel(text);
    if (city) return escapeHtml(city);
    const coords = Places?.coordsFromRecord?.(record) || Places?.coordsFromRecord?.({ location: text });
    if (!coords) return '—';
    const cached = Places.peekCity?.(coords.lat, coords.lng);
    if (cached) return escapeHtml(cached);
    return `<span data-place-lat="${coords.lat}" data-place-lng="${coords.lng}">Looking up the city…</span>`;
  }

  function fillCityLabels(root) {
    const Places = flowApi();
    (root || document).querySelectorAll('[data-place-lat]').forEach((el) => {
      const lat = el.getAttribute('data-place-lat');
      const lng = el.getAttribute('data-place-lng');
      el.removeAttribute('data-place-lat');
      if (!Places?.cityForCoordinates) return;
      Places.cityForCoordinates(lat, lng).then((city) => {
        if (city) el.textContent = city;
      });
    });
  }

  function agreementFlows() {
    const Flow = flowApi();
    if (!Flow) return [];
    const client = getClientInfo();
    return Flow.getFlowsForClient(client.id, client.name).filter((flow) => !!flow.contract?.fileName);
  }

  function renderAgreementsInPlace() {
    const bodies = [
      document.getElementById('agreementsInPlaceBody'),
      document.getElementById('signedAgreementsBody'),
    ].filter(Boolean);
    if (!bodies.length) return;
    const rows = agreementFlows();
    const html = rows.length
      ? rows.map((flow) => `
        <tr class="confirm-row" role="button" tabindex="0" data-action="open-agreement" data-job-id="${escapeHtml(flow.jobId)}" data-agency-id="${escapeHtml(flow.agencyId)}" aria-label="Open agreement for ${escapeHtml(flow.jobTitle || 'job')}">
          <td>${escapeHtml(flow.jobTitle || 'Job')}</td>
          <td>${escapeHtml(flow.agencyName || 'Agency')}</td>
          <td><span class="status-badge">Agreement in place</span></td>
          <td><span class="confirm-row-go">Review</span></td>
        </tr>`).join('')
      : '<tr><td colspan="4" class="empty-cell">Agreements appear here after a signed contract scan is uploaded.</td></tr>';
    bodies.forEach((el) => { el.innerHTML = html; });
  }

  function openAgreementRecord(jobId, agencyId) {
    const Flow = flowApi();
    const flow = Flow?.getFlow(jobId, agencyId);
    const file = flow?.contract;
    if (!flow || !file) {
      Swal.fire('No agreement', 'This job does not have a signed agreement yet.', 'info');
      return;
    }
    Swal.fire({
      title: 'Signed contract scan',
      html: `<p style="text-align:left;">${escapeHtml(flow.jobTitle || 'Job')} with <strong>${escapeHtml(flow.agencyName || 'Agency')}</strong>.</p>
        ${file.fileName ? `<p style="text-align:left;font-size:13px;"><i class="fas fa-file-pdf"></i> ${escapeHtml(file.fileName)}</p>` : ''}
        <p style="text-align:left;font-size:13px;">Source: ${escapeHtml(contractUploadPartyLabel(file))}</p>
        <p style="text-align:left;font-size:13px;">Location: ${locationHtml(flow)}</p>
        ${file.notes ? `<p style="text-align:left;font-size:13px;">Notes: ${escapeHtml(file.notes)}</p>` : ''}
        ${Flow.contractFileHtml ? Flow.contractFileHtml(file) : ''}`,
      showCancelButton: !!file.fileData,
      cancelButtonText: 'Download',
      confirmButtonText: 'Close',
      confirmButtonColor: '#1f7b3e',
    }).then((res) => {
      if (res.dismiss === Swal.DismissReason.cancel) Flow.downloadContractFile?.(file);
    });
  }

  function openJobDetail(jobId) {
    const job = state.jobs.find((item) => item.id === jobId);
    const modal = document.getElementById('jobDetailModal');
    if (!job || !modal) return;
    const title = document.getElementById('jobDetailTitle');
    const subtitle = document.getElementById('jobDetailSubtitle');
    const body = document.getElementById('jobDetailBody');
    const actions = document.getElementById('jobDetailActions');
    if (title) title.textContent = job.title || 'Job posting';
    if (subtitle) subtitle.textContent = job.status || '';
    if (body) {
      const sites = Array.isArray(job.farmSites) ? job.farmSites : normalizeFarmSites(job);
      const farmsHtml = sites.length > 1 || (sites[0] && sites[0].name !== 'Primary farm')
        ? sites.map((site) => {
          const workers = Number(site.workersNeeded) || 0;
          return `<div style="margin-bottom:6px;"><strong>${escapeHtml(site.name || 'Farm')}</strong> — ${escapeHtml(site.location || '—')} · ${workers} worker${workers === 1 ? '' : 's'}</div>`;
        }).join('')
        : locationHtml(job);
      body.innerHTML = `
        <div><dt>Agency</dt><dd>${agencySelectionCell(job)}</dd></div>
        <div><dt>Type of work</dt><dd>${escapeHtml(job.workType || '—')}</dd></div>
        <div><dt>Skills</dt><dd>${escapeHtml((job.skills || []).join(', ') || '—')}</dd></div>
        <div><dt>Farms / locations</dt><dd>${farmsHtml}</dd></div>
        <div><dt>Daily rate</dt><dd>${formatPeso(job.hourlyRate)}</dd></div>
        <div><dt>Years of experience</dt><dd>${escapeHtml(experienceLabel(job.experienceYears))}</dd></div>
        <div><dt>Workers (total)</dt><dd>${escapeHtml(String(job.workersNeeded || '—'))}</dd></div>
        <div><dt>Distribution</dt><dd>${escapeHtml(job.workerDistributionMode === 'per_farm_quota' ? 'Per-farm quotas (client-specified)' : (job.workerDistributionMode || 'Per-farm quotas'))}</dd></div>
        <div><dt>Dates</dt><dd>${escapeHtml(scheduleLines(job).dates)}</dd></div>
        <div><dt>Clock in</dt><dd>${escapeHtml(scheduleLines(job).clockIn)}</dd></div>
        <div><dt>Clock out</dt><dd>${escapeHtml(scheduleLines(job).clockOut)}</dd></div>
        <div><dt>Status</dt><dd>${escapeHtml(job.status || '—')}</dd></div>`;
    }
    if (actions) actions.innerHTML = jobActionButtons(job);
    modal.style.display = 'flex';
    fillCityLabels(modal);
  }

  function closeJobDetail() {
    const modal = document.getElementById('jobDetailModal');
    if (modal) modal.style.display = 'none';
  }

  function primaryFlowForJob(job) {
    const flows = flowsForJob(job);
    if (!flows.length) return null;
    const Flow = flowApi();
    const rejectedKey = Flow?.FLOW?.REJECTED || 'rejected';
    if (job?.agencyId) {
      const matched = flows.find((flow) => String(flow.agencyId) === String(job.agencyId));
      if (matched) return matched;
    }
    return flows.find((flow) => String(flow.flowStatus || '') !== rejectedKey) || flows[0];
  }

  function farmProgressRows(flow, job) {
    const dep = flow?.deployment || {};
    const details = job?.deploymentDetails || {};
    const assignments = Array.isArray(dep.siteAssignments) && dep.siteAssignments.length
      ? dep.siteAssignments
      : (Array.isArray(details.siteAssignments) ? details.siteAssignments : []);
    const tracks = Array.isArray(dep.workerTracks) && dep.workerTracks.length
      ? dep.workerTracks
      : (Array.isArray(details.workerTracks) ? details.workerTracks : []);
    const sites = Array.isArray(flow?.farmSites) && flow.farmSites.length
      ? flow.farmSites
      : (Array.isArray(job?.farmSites) && job.farmSites.length
        ? job.farmSites
        : (Array.isArray(details.farmSites) ? details.farmSites : []));
    const crew = flow ? workersForFlow(flow) : [];
    const crewById = new Map(crew.map((person) => [String(person.id), person]));

    const workerEntry = (row) => {
      const person = crewById.get(String(row.workerId || row.id || '')) || {};
      return {
        name: row.name || person.name || 'Worker',
        status: row.status || person.fieldStatus || person.availability || '',
        progress: clampProgress(person.progress != null && person.progress !== '' ? person.progress : row.progress),
        note: row.note || person.note || '',
        updatedAt: row.updatedAt || '',
      };
    };

    const avgOf = (workers) => {
      if (!workers.length) return 0;
      return Math.round(workers.reduce((sum, item) => sum + (Number(item.progress) || 0), 0) / workers.length);
    };

    if (assignments.length) {
      return assignments.map((site) => {
        const wanted = new Set((site.workerIds || []).map((id) => String(id)));
        const matched = tracks.filter((row) => wanted.has(String(row.workerId)) || String(row.siteId) === String(site.siteId));
        let workers = matched.map(workerEntry);
        if (!workers.length && wanted.size) {
          workers = [...wanted].map((id) => {
            const person = crewById.get(id);
            if (person) {
              return {
                name: person.name,
                status: person.fieldStatus || person.availability || '',
                progress: clampProgress(person.progress),
                note: person.note || '',
                updatedAt: '',
              };
            }
            return { name: id, status: '', progress: 0, note: '', updatedAt: '' };
          });
        }
        return {
          id: site.siteId || site.id || site.siteName || 'farm',
          name: site.siteName || site.name || 'Farm',
          location: site.location || '',
          needed: Math.max(0, Number(site.workersNeeded) || 0),
          assigned: workers.length || wanted.size,
          avgProgress: avgOf(workers),
          workers,
        };
      });
    }

    if (tracks.length) {
      const groups = new Map();
      tracks.forEach((row) => {
        const key = String(row.siteId || row.siteName || row.place || 'default');
        if (!groups.has(key)) {
          groups.set(key, {
            id: row.siteId || key,
            name: row.siteName || row.place || 'Farm',
            location: row.place || '',
            needed: 0,
            workers: [],
          });
        }
        groups.get(key).workers.push(workerEntry(row));
      });
      return [...groups.values()].map((group) => ({
        ...group,
        assigned: group.workers.length,
        avgProgress: avgOf(group.workers),
      }));
    }

    const fallbackSites = sites.length ? sites : normalizeFarmSites(job || flow || {});
    const crewCount = Array.isArray(dep.workerIds)
      ? dep.workerIds.filter((id) => id != null && id !== '').length
      : (Number(dep.workersAssigned) || 0);
    const finished = ['job_completed', 'rated_archived'].includes(String(flow?.flowStatus || ''));
    return fallbackSites.map((site, index) => ({
      id: site.id || `farm-${index + 1}`,
      name: site.name || `Farm ${index + 1}`,
      location: site.location || '',
      needed: Math.max(Number(site.workersNeeded) || 0, crewCount),
      assigned: crewCount,
      avgProgress: finished && crewCount ? 100 : 0,
      workers: [],
    }));
  }

  function buildJobActivityFeed(flow, job) {
    const items = [];
    (flow?.messages || []).forEach((message) => {
      const sender = String(message.sender || '').toLowerCase();
      if (sender !== 'system' && sender !== 'agency') return;
      const text = String(message.text || '').trim();
      if (!text) return;
      items.push({ at: message.time || message.at || '', text, kind: sender });
    });

    const tracks = Array.isArray(flow?.deployment?.workerTracks) && flow.deployment.workerTracks.length
      ? flow.deployment.workerTracks
      : (Array.isArray(job?.deploymentDetails?.workerTracks) ? job.deploymentDetails.workerTracks : []);
    tracks.forEach((row) => {
      const name = row.name || 'Worker';
      (Array.isArray(row.dailyLog) ? row.dailyLog : []).forEach((entry) => {
        if (!entry) return;
        const bits = [];
        if (entry.place) bits.push(entry.place);
        if (entry.note) bits.push(entry.note);
        if (entry.progress != null && entry.progress !== '') bits.push(`${clampProgress(entry.progress)}%`);
        if (entry.attendance) bits.push(String(entry.attendance));
        items.push({
          at: entry.at || (entry.date ? `${entry.date}T12:00:00` : ''),
          text: `${name}: ${bits.join(' · ') || 'Logged field update'}`,
          kind: 'log',
        });
      });
      if (row.note && row.updatedAt) {
        items.push({
          at: row.updatedAt,
          text: `${name}: ${row.note}`,
          kind: 'track',
        });
      }
    });

    const extension = flow?.extension;
    if (extension && (extension.reason || extension.newEndDate || extension.status)) {
      const bits = [];
      if (extension.status) bits.push(String(extension.status));
      if (extension.newEndDate) bits.push(`new end ${extension.newEndDate}`);
      if (extension.reason) bits.push(extension.reason);
      items.push({
        at: extension.confirmedAt || extension.requestedAt || '',
        text: `Extension${bits.length ? `: ${bits.join(' · ')}` : ''}`,
        kind: 'extension',
      });
    }

    items.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
    return items.slice(0, 12);
  }

  function farmFillLine(flow, job) {
    const farms = farmProgressRows(flow, job).filter((farm) => farm.needed || farm.assigned);
    if (farms.length < 2) return '';
    return farms.map((farm) => `${farm.name} ${farm.assigned}/${farm.needed || '—'}`).join(' · ');
  }

  function farmProgressBoardHtml(flow, job, options = {}) {
    const farms = farmProgressRows(flow, job);
    const activity = buildJobActivityFeed(flow, job).slice(0, options.activityLimit || 3);
    const Flow = flowApi();
    const rawLabel = flow && Flow?.getClientLabel ? Flow.getClientLabel(flow.flowStatus) : (job?.status || flow?.flowStatus || '');
    const label = rawLabel === flow?.flowStatus
      ? String(flow?.flowStatus || job?.status || '').replace(/[_-]+/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase())
      : (rawLabel || job?.status || '—');
    const showFarms = farms.length > 1
      || (Array.isArray(flow?.deployment?.siteAssignments) && flow.deployment.siteAssignments.length)
      || (Array.isArray(job?.deploymentDetails?.siteAssignments) && job.deploymentDetails.siteAssignments.length);
    const farmRows = showFarms && farms.length
      ? `<div class="farm-progress-list">${farms.map((farm) => `
          <div class="farm-progress-row">
            <div class="farm-progress-copy">
              <strong>${escapeHtml(farm.name)}</strong>
              <span>${escapeHtml(farm.location || '—')} · ${farm.assigned}/${farm.needed || '—'} workers · ${farm.avgProgress}%</span>
            </div>
            <div class="farm-progress-bar" aria-hidden="true"><span class="farm-progress-fill" style="width:${farm.avgProgress}%"></span></div>
          </div>`).join('')}</div>`
      : (farms.length === 1
        ? `<p class="job-progress-meta">${escapeHtml(farms[0].name)} · ${farms[0].assigned}/${farms[0].needed || '—'} workers · ${farms[0].avgProgress}%</p>`
        : '');
    const activityHtml = activity.length
      ? `<ul class="job-activity-list">${activity.map((item) => `<li><span>${escapeHtml(formatTime(item.at) || formatDate(item.at) || '')}</span> ${escapeHtml(item.text)}</li>`).join('')}</ul>`
      : '<p class="job-progress-meta">No recent updates yet.</p>';
    const jobId = job?.id || flow?.jobId || '';
    return `<div class="job-progress-board">
      <div class="job-progress-board-head">
        <div>
          <h4>${escapeHtml(job?.title || flow?.jobTitle || 'Job')}</h4>
          <p>${escapeHtml(flow?.agencyName || job?.agencyName || 'Agency')} · ${escapeHtml(label)}</p>
        </div>
        ${jobId ? `<button type="button" class="btn-outline-sm" data-action="job-progress" data-job-id="${escapeHtml(jobId)}">View progress</button>` : ''}
      </div>
      ${farmRows}
      <div class="job-progress-activity">
        <strong>Recent updates</strong>
        ${activityHtml}
      </div>
    </div>`;
  }

  function showDeploymentDetails(job) {
    const flow = primaryFlowForJob(job);
    const d = job.deploymentDetails || flow?.deployment || {};
    const shift = scheduleLines(job);
    const farms = farmProgressRows(flow, job);
    const activity = buildJobActivityFeed(flow, job);
    const showFarms = farms.length > 1
      || (Array.isArray(d.siteAssignments) && d.siteAssignments.length)
      || (Array.isArray(flow?.deployment?.siteAssignments) && flow.deployment.siteAssignments.length);
    const assigned = d.workersAssigned || job.workersAssigned || (flow?.deployment?.workersAssigned) || 0;
    const farmHtml = showFarms && farms.length
      ? `<div style="margin-top:12px;"><strong>Per farm</strong>${farms.map((farm) => `
          <div class="farm-progress-row" style="margin-top:8px;">
            <div class="farm-progress-copy">
              <strong>${escapeHtml(farm.name)}</strong>
              <span>${escapeHtml(farm.location || '—')}</span>
              <span>${farm.assigned}/${farm.needed || '—'} assigned · avg ${farm.avgProgress}%</span>
            </div>
            <div class="farm-progress-bar" aria-hidden="true"><span class="farm-progress-fill" style="width:${farm.avgProgress}%"></span></div>
            ${farm.workers.length ? `<ul style="margin:6px 0 0 16px;padding:0;">${farm.workers.map((worker) =>
              `<li>${escapeHtml(worker.name)} — ${escapeHtml(worker.status || 'Scheduled')} · ${worker.progress}%${worker.note ? ` · ${escapeHtml(worker.note)}` : ''}</li>`
            ).join('')}</ul>` : ''}
          </div>`).join('')}</div>`
      : '';
    const activityHtml = activity.length
      ? `<div style="margin-top:14px;"><strong>Recent updates</strong>
          <ul class="job-activity-list" style="margin-top:6px;">${activity.map((item) =>
            `<li><span>${escapeHtml(formatTime(item.at) || formatDate(item.at) || '')}</span> ${escapeHtml(item.text)}</li>`
          ).join('')}</ul></div>`
      : '';
    Swal.fire({
      title: 'Job progress',
      html: `<div style="text-align:left;font-size:14px;line-height:1.7;">
        <ul style="margin:0;padding-left:18px;">
          <li><strong>Workers assigned:</strong> ${assigned}</li>
          <li><strong>Status:</strong> ${escapeHtml(d.deploymentStatus || job.deploymentStatus || job.status || '—')}</li>
          <li><strong>Dates:</strong> ${escapeHtml(shift.dates)}</li>
          <li><strong>Clock in:</strong> ${escapeHtml(shift.clockIn)}</li>
          <li><strong>Clock out:</strong> ${escapeHtml(shift.clockOut)}</li>
          <li><strong>Agency contact:</strong> ${escapeHtml(d.agencyContactPerson || job.agencyName || '—')}</li>
          <li><strong>Contact phone:</strong> ${escapeHtml(d.agencyContactPhone || '—')}</li>
        </ul>
        ${farmHtml}
        ${activityHtml}
      </div>`,
      confirmButtonColor: '#1f7b3e',
      width: 560,
    });
  }

  function showAgencyProfile(agencyId) {
    const a = normalizeAgencyCard(getAgency(agencyId));
    if (!a) return;
    const row = (label, value) => `<div class="agency-detail-row"><span>${label}</span><strong>${value}</strong></div>`;
    Swal.fire({
      title: a.name,
      html: `<div class="agency-detail-list" style="text-align:left;">
          ${row('Description', escapeHtml(a.description || 'Not added yet'))}
          ${row('Service area', escapeHtml(a.serviceArea || 'Not added yet'))}
          ${row('Years in service', escapeHtml(yearsInServiceLabel(a.yearsInBusiness)))}
          ${row('Provider transactions', escapeHtml(providerTransactionsFor(a)))}
          ${row('Daily rate', escapeHtml(profileRateLabel(a)))}
          ${row('Rating', ratingLine(a))}
          ${row('Services', escapeHtml((a.jobTypes || []).join(', ') || 'Not added yet'))}
          ${row('Verification', a.verified ? 'Verified Agency' : 'Pending Verification')}
        </div>`,
      confirmButtonColor: '#1f7b3e',
      showCancelButton: true,
      cancelButtonText: 'Close',
      confirmButtonText: 'Chat Now',
    }).then((r) => { if (r.isConfirmed) openChatWithAgency(agencyId); });
  }

  function bindActionMenus() {
    document.querySelectorAll('.action-menu-btn').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const job = state.jobs.find((j) => j.id === btn.dataset.jobId);
        if (!job) return;
        const priorRating = existingJobRating(job, job.agencyId);
        const actions = getActionsForStatus(job.status).filter((name) => name !== 'Rate Agency' || (jobRatesAllowed(job, job.agencyId) && !priorRating));
        if (btn.classList.contains('jp-action-menu')) {
          const signed = contractFlowForJob(job);
          if (signed?.contract?.fileName && !actions.includes('Review Agreement')) actions.unshift('Review Agreement');
          ['Message Agency', 'Compare and confirm', 'View Matches'].forEach((name) => {
            if (!actions.includes(name)) actions.unshift(name);
          });
        }
        const scoreNote = priorRating ? `<p style="margin:0 0 10px;text-align:left;">Your rating: ${yourRatingHtml(priorRating)}</p>` : '';
        Swal.fire({
          title: 'Actions',
          html: `${scoreNote}<div class="action-list">${actions.map((a) => `<button type="button" class="swal-action-btn" data-act="${escapeHtml(a)}">${escapeHtml(a)}</button>`).join('')}</div>`,
          showConfirmButton: false,
          showCloseButton: true,
          didOpen: () => {
            document.querySelectorAll('.swal-action-btn').forEach((b) => {
              b.onclick = () => {
                Swal.close();
                handleJobAction(job, b.dataset.act);
              };
            });
          },
        });
      };
    });
  }

  function handleJobAction(job, action) {
    const Flow = flowApi();
    if (action === 'Compare and confirm') {
      matchAgenciesForJob(job);
      openCompareAgencies(job);
      return;
    }
    if (action === 'View Matches' || action === 'Select Another Agency') {
      state.viewingMatchJobId = job.id;
      state.activeJobId = job.id;
      if (window.clientPortalShowView) window.clientPortalShowView('requests');
      showRequestPane('matches');
      openMatchResultsModal(job, state.matches[job.id] || matchAgenciesForJob(job));
      return;
    }
    if (action === 'Message Agency' && !job.agencyId) {
      Swal.fire('No agency selected', 'Match and select an agency first.', 'info');
      return;
    }
    if ((action === 'Open Chat' || action === 'Message Agency') && job.agencyId) {
      openChatWithAgency(job.agencyId, job.id);
      return;
    }
    if (action === 'View Agency Profile' && job.agencyId) {
      showAgencyProfile(job.agencyId);
      return;
    }
    if (action === 'Review Agreement' || action === 'View Contract') {
      if (window.clientPortalShowView) window.clientPortalShowView('contracts');
      return;
    }
    if (action === 'Confirm Agency') {
      const flow = Flow && job.agencyId ? Flow.getFlow(job.id, job.agencyId) : null;
      if (!flow || !Flow?.confirmClientApproval) {
        return Swal.fire('Not ready', 'The agency has not approved this request yet.', 'info');
      }
      try {
        Flow.confirmClientApproval(flow);
      } catch (err) {
        return Swal.fire('Not ready', err.message || 'The agency has not approved this request yet.', 'info');
      }
      syncJobsFromFlow();
      persistAll();
      renderAll();
      successPopup('Confirmed', 'You confirmed this agency. Sign face to face, then upload the signed scan in Contract Vault. Deployment does not wait on the upload.');
      return;
    }
    if (action === 'View Deployment Details' || action === 'View Assignment') {
      showDeploymentDetails(job);
      return;
    }
    if (action === 'View History' || action === 'Wait for Deployment Update') {
      showDeploymentDetails(job);
      return;
    }
    if (action === 'Request Update') {
      const flow = primaryFlowForJob(job) || (Flow && job.agencyId ? Flow.getFlow(job.id, job.agencyId) : null);
      const agencyId = resolveAgencyRecipientId({ name: job.agencyName, id: job.agencyId || flow?.agencyId });
      if (flow && Flow?.addMessage) {
        Flow.addMessage(flow, 'client', 'Client requested a progress update.');
      }
      const N = notifyApi();
      if (N && agencyId) {
        N.notifyJob('agency', agencyId, 'Progress update requested', `${getClientInfo().name} requested a progress update for "${job.title}".`, job.id);
      }
      if (agencyId || flow?.agencyId) {
        openChatWithAgency(agencyId || flow.agencyId, job.id);
      }
      successPopup('Update requested', 'The agency was notified that you want a progress update.');
      return;
    }
    if (action === 'End Arrangement') {
      promptEndArrangement(job);
      return;
    }
    if (action === 'Request Extension') {
      promptClientExtension(job);
      return;
    }
    if (action === 'Confirm Extension') {
      applyClientExtensionDecision(job, true);
      return;
    }
    if (action === 'Decline Extension') {
      applyClientExtensionDecision(job, false);
      return;
    }
    if (action === 'Accept Proposed Workers') {
      const Flow = flowApi();
      const flow = Flow && job.agencyId ? Flow.getFlow(job.id, job.agencyId) : null;
      if (flow && Flow.acceptProposedWorkerCount) {
        Flow.acceptProposedWorkerCount(flow);
        Flow.syncClientJob(job, flow);
        persistAll();
        syncJobsFromFlow();
        renderAll();
        successPopup('Updated', `Worker count is now ${job.workersNeeded || flow.workersNeeded}.`);
      }
      return;
    }
    if (action === 'Cancel Request') {
      job.status = 'Cancelled';
      if (Flow && job.agencyId) {
        const flow = Flow.getFlow(job.id, job.agencyId);
        if (flow) Flow.cancelClientRequest(flow);
      }
      persistAll();
      syncJobsFromFlow();
      addActivity(`Request "${job.title}" cancelled`, 'fa-ban');
      renderAll();
      Swal.fire('Cancelled', 'The job posting has been cancelled.', 'info');
      return;
    }
    if (action === 'Accept Agreement' || action === 'Confirm Agreement' || action === 'Upload Signed Scan') {
      promptClientUploadContract(job);
      return;
    }
    if (action === 'Request Revision') {
      const con = state.contracts.find((c) => c.jobId === job.id);
      const flow = Flow && job.agencyId ? Flow.getFlow(job.id, job.agencyId) : null;
      if (flow) Flow.requestRevision(flow);
      if (con) con.status = 'Revision Requested';
      persistAll();
      syncJobsFromFlow();
      addActivity('Revision requested for ' + job.title, 'fa-edit');
      const N = notifyApi();
      const agencyId = resolveAgencyRecipientId({ name: job.agencyName, id: job.agencyId });
      if (N) {
        N.notifyJob('agency', agencyId, 'Revision requested', `${getClientInfo().name} requested a revision for "${job.title}".`, job.id);
      }
      renderAll();
      successPopup('Requested', 'Revision request sent to agency.');
      return;
    }
    if (action === 'Rate Agency') {
      if (!jobRatesAllowed(job, job.agencyId)) return;
      const prior = existingJobRating(job, job.agencyId);
      if (prior) {
        Swal.fire({ title: 'Your rating', html: yourRatingHtml(prior), icon: 'info' });
        return;
      }
      openRateAgency(job.agencyId, job.agencyName, job);
      return;
    }
    if (action === 'Confirm Completion') {
      openSettlement(job);
      return;
    }
    if (action === 'Report Issue') {
      const reg = window.FarmEZMockRegistry;
      const adminJob = reg?.getJobRequests().find((j) => j.jobId === job.id);
      window.FarmEZSupportTickets?.openTicketModal({
        reporterType: 'client',
        ticketType: 'Complaint',
        issueType: 'Job completion issue',
        subject: `Issue with job: ${job.title}`,
        reportedParty: job.agencyName || '',
        relatedJobId: adminJob?.id || job.id,
        jobTitle: job.title,
        description: '',
        titleHtml: '<i class="fas fa-flag"></i> Report issue',
      });
      return;
    }
    Swal.fire(action, `Action "${action}" recorded for "${job.title}".`, 'info');
  }

  function promptEndArrangement(job) {
    const Flow = flowApi();
    const flow = Flow && job.agencyId ? Flow.getFlow(job.id, job.agencyId) : null;
    if (!flow || !Flow.canTerminateArrangement(flow)) {
      return Swal.fire(
        'Not available',
        'There is no active Client–Agency arrangement to end, or it has already been closed.',
        'info'
      );
    }
    Swal.fire({
      title: 'End this arrangement?',
      html: `<p style="text-align:left;">You and the agency can end this partnership directly. FarmEZ admin will <strong>not</strong> investigate fault or decide the outcome.</p>
        <p style="text-align:left;font-size:13px;color:#5a7f6a;">Optional note for the other party (not a complaint ticket):</p>`,
      input: 'textarea',
      inputPlaceholder: 'e.g. Work finished early / schedule no longer works',
      showCancelButton: true,
      confirmButtonText: 'End arrangement',
      confirmButtonColor: '#c0392b',
    }).then((res) => {
      if (!res.isConfirmed) return;
      try {
        Flow.terminateArrangement(flow, { by: 'client', reason: res.value || '' });
        Flow.syncClientJob(job, flow);
        const con = state.contracts.find((c) => c.jobId === job.id && c.agencyId === job.agencyId);
        if (con) con.status = 'Ended';
        persistAll();
        syncJobsFromFlow();
        addActivity(`Ended arrangement for "${job.title}"`, 'fa-handshake-slash');
        const N = notifyApi();
        const agencyId = resolveAgencyRecipientId({ name: job.agencyName, id: job.agencyId });
        if (N) {
          N.notifyJob('agency', agencyId, 'Arrangement ended', `${getClientInfo().name} ended the arrangement for "${job.title}".`, job.id);
        }
        renderAll();
        successPopup('Ended', 'The Client–Agency arrangement is closed. Admin was not asked to decide fault.');
      } catch (err) {
        Swal.fire('Could not end', err.message || 'Try again from Contract Vault.', 'error');
      }
    });
  }

  function promptClientExtension(job) {
    const Flow = flowApi();
    const flow = Flow && job.agencyId ? Flow.getFlow(job.id, job.agencyId) : null;
    if (!flow) return Swal.fire('No partnership', 'Select an agency first.', 'info');
    Swal.fire({
      title: 'Request a job extension',
      html: `<p style="text-align:left;font-size:13px;">Use this when a typhoon, a holiday, or another delay keeps the job from finishing. The agency must confirm the new end date.</p>
        <input id="swalExtDate" type="date" class="swal2-input">
        <textarea id="swalExtReason" class="swal2-textarea" placeholder="Reason (typhoon, holiday, unfinished work…)"></textarea>`,
      showCancelButton: true,
      confirmButtonColor: '#1f7b3e',
      preConfirm: () => {
        const newEndDate = document.getElementById('swalExtDate')?.value;
        const reason = document.getElementById('swalExtReason')?.value?.trim() || '';
        if (!newEndDate) {
          Swal.showValidationMessage('Choose a new end date');
          return false;
        }
        return { newEndDate, reason };
      },
    }).then((res) => {
      if (!res.isConfirmed) return;
      try {
        Flow.requestExtension(flow, { ...res.value, by: 'client' });
        persistAll();
        syncJobsFromFlow();
        renderAll();
        successPopup('Sent', 'The agency must confirm this extension.');
      } catch (err) {
        Swal.fire('Could not request', err.message || 'Try again.', 'error');
      }
    });
  }

  function applyClientExtensionDecision(job, accept) {
    const Flow = flowApi();
    const flow = Flow && job.agencyId ? Flow.getFlow(job.id, job.agencyId) : null;
    if (!flow || !flow.extension || flow.extension.status !== 'pending') {
      return Swal.fire('No pending extension', 'There is no extension waiting for confirmation.', 'info');
    }
    try {
      if (accept) Flow.confirmExtension(flow, { by: 'client' });
      else Flow.declineExtension(flow);
      Flow.syncClientJob(job, flow);
      persistAll();
      syncJobsFromFlow();
      renderAll();
      successPopup(accept ? 'Extended' : 'Declined', accept ? `New end date: ${flow.endDate}.` : 'Original end date still applies.');
    } catch (err) {
      Swal.fire('Could not update', err.message || 'Try again.', 'error');
    }
  }

  function jobsInAnalyticsRange(jobs) {
    const Range = window.FarmEZAnalyticsRange;
    const preset = document.getElementById('anRangePreset')?.value || 'all';
    const from = document.getElementById('anRangeFrom')?.value || '';
    const to = document.getElementById('anRangeTo')?.value || '';
    if (!Range) return { current: jobs || [], previous: [], rangeLabel: 'All time', compare: null };
    const range = Range.resolveRange(preset, from, to);
    const prior = Range.previousRange(range);
    const current = (jobs || []).filter((j) => Range.inRange(j.datePosted || j.startDate, range));
    const previous = (jobs || []).filter((j) => Range.inRange(j.datePosted || j.startDate, prior));
    const label = preset === 'all'
      ? 'All time'
      : (preset === 'custom' ? `${range.fromYmd} to ${range.toYmd}` : document.getElementById('anRangePreset')?.selectedOptions?.[0]?.text || 'Selected range');
    return { current, previous, rangeLabel: label, compare: Range.percentDelta };
  }

  function renderAnalytics() {
    const { current: jobs, previous, rangeLabel, compare } = jobsInAnalyticsRange(state.jobs || []);
    const kpis = computeJobKpis(jobs);
    const prevKpis = computeJobKpis(previous);

    const skillCount = {};
    jobs.forEach((j) => {
      const tags = (j.skills && j.skills.length) ? j.skills : (j.workType ? [j.workType] : []);
      tags.forEach((s) => { skillCount[s] = (skillCount[s] || 0) + 1; });
    });
    const topSkill = Object.entries(skillCount).sort((a, b) => b[1] - a[1])[0]?.[0] || '—';

    const agencyCount = {};
    jobs.filter((j) => j.agencyId).forEach((j) => {
      const name = j.agencyName || 'Agency';
      agencyCount[name] = (agencyCount[name] || 0) + 1;
    });
    const topAgency = Object.entries(agencyCount).sort((a, b) => b[1] - a[1])[0]?.[0] || '—';

    const estCost = jobs.reduce((sum, j) => {
      const days = (j.startDate && j.endDate)
        ? inclusiveDayCount(j.startDate, j.endDate)
        : ((j.durationWeeks || 1) * 5);
      return sum + (j.hourlyRate || 0) * (j.workersNeeded || 0) * days;
    }, 0);

    const statusBreakdown = {};
    jobs.forEach((j) => { statusBreakdown[j.status || 'Unknown'] = (statusBreakdown[j.status || 'Unknown'] || 0) + 1; });

    const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    set('anTotalRequests', kpis.total);
    set('anActiveOngoing', kpis.active);
    set('anCompletedTotal', kpis.completed);
    set('anWorkersHired', kpis.workersHired);
    set('anTopService', topSkill);
    set('anTopAgency', topAgency);
    set('anEstCost', estCost ? ('₱' + estCost.toLocaleString('en-PH')) : '—');
    set('anRangeCaption', rangeLabel);
    const delta = (cur, prev) => (compare && document.getElementById('anRangePreset')?.value !== 'all') ? compare(cur, prev) : 'Job-request activity in the selected range';
    set('anTotalRequestsSub', delta(kpis.total, prevKpis.total));
    set('anActiveOngoingSub', 'Open requests still active in this range');
    set('anCompletedTotalSub', delta(kpis.completed, prevKpis.completed));
    set('anWorkersHiredSub', 'Sum of workers assigned on requests in this range');

    const breakdownEl = document.getElementById('anStatusBreakdown');
    if (breakdownEl) {
      breakdownEl.innerHTML = Object.entries(statusBreakdown).length
        ? Object.entries(statusBreakdown).map(([k, v]) =>
          `<div class="an-breakdown-row"><span>${escapeHtml(k)}</span><strong>${v}</strong></div>`).join('')
        : '<p class="empty-note">No job data yet.</p>';
    }

    const byService = buildJobsByServiceSeries(jobs);
    const overTime = buildRequestsOverTimeSeries(jobs, 6);
    const palette = ['#0f4b2b', '#1f7b3e', '#3d9a5c', '#6fbf86', '#a8d7b8', '#d7eee0', '#eef6f1', '#6f9a7c'];

    renderOrUpdateChart('jobsByService', 'anJobsByServiceChart', {
      type: 'doughnut',
      data: {
        labels: byService.labels.length ? byService.labels : ['No data'],
        datasets: [{
          data: byService.counts.length ? byService.counts : [1],
          backgroundColor: byService.counts.length ? palette.slice(0, byService.counts.length) : ['#e5e7eb'],
          borderWidth: 0,
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: 'bottom', labels: { boxWidth: 12, color: '#3d5246', font: { size: 11 } } },
        },
      },
    });

    renderOrUpdateChart('requestsOverTime', 'anRequestsOverTimeChart', {
      type: 'line',
      data: {
        labels: overTime.labels,
        datasets: [{
          label: 'Requests posted',
          data: overTime.counts,
          borderColor: '#1f7b3e',
          backgroundColor: 'rgba(31,123,62,0.08)',
          fill: true,
          tension: 0.35,
          pointBackgroundColor: '#1f7b3e',
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: chartScaleOptions(),
      },
    });

  }

  function chartScaleOptions() {
    const tick = { color: '#6f9a7c', font: { size: 11 } };
    return {
      x: {
        ticks: tick,
        grid: { display: false },
        border: { color: '#e8f0e4' },
      },
      y: {
        beginAtZero: true,
        ticks: { ...tick, stepSize: 1, precision: 0 },
        grid: { color: '#e8f0e4' },
        border: { color: '#e8f0e4' },
      },
    };
  }

  function renderDashboardTrendChart() {
    const sel = dashboardTrendSelection();
    const caption = document.getElementById('dashTrendCaption');
    if (caption) caption.textContent = sel.label;
    const spanDays = (sel.to - sel.from) / 86400000;
    const daily = sel.preset === '7d' || sel.preset === 'month' || (sel.preset === 'custom' && spanDays <= 45);
    let series;
    if (sel.preset === '6m') {
      series = buildRequestsOverTimeSeries(state.jobs || [], 6);
    } else if (sel.preset === 'all') {
      const dates = (state.jobs || [])
        .map((j) => new Date(j.datePosted || 0).getTime())
        .filter((t) => !Number.isNaN(t) && t > new Date(2000, 0, 1).getTime());
      const from = dates.length ? Math.min(...dates) : sel.from;
      series = buildSeriesBetween(state.jobs || [], from, Date.now(), 'month');
      if (!series.labels.length) series = buildRequestsOverTimeSeries(state.jobs || [], 6);
    } else {
      series = buildSeriesBetween(state.jobs || [], sel.from, sel.to, daily ? 'day' : 'month');
    }
    renderOrUpdateChart('dashboardTrend', 'spendingChart', {
      type: 'line',
      data: {
        labels: series.labels,
        datasets: [{
          label: 'Job requests',
          data: series.counts,
          borderColor: '#1f7b3e',
          backgroundColor: 'rgba(31,123,62,0.05)',
          fill: true,
          tension: 0.3,
          pointBackgroundColor: '#1f7b3e',
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: chartScaleOptions(),
      },
    });
  }

  function updateKpis() {
    const kpis = computeJobKpis(state.jobs || []);
    const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    set('kpiTotalRequests', kpis.total);
    set('kpiActiveOngoing', kpis.active);
    set('kpiCompleted', kpis.completed);
    set('kpiWorkersHired', kpis.workersHired);
    paintDeploymentSummary();
  }

  let serviceAutocomplete = null;
  let postingJob = false;
  let farmStepIndex = 0;
  let farmDrafts = [];

  function groupedCatalog(groups) {
    return (groups || []).flatMap((group) => (group.options || []).map((name) => ({ name, group: group.label })));
  }

  function currentWorkType(workType) {
    return workType != null ? workType : (document.getElementById('clientWorkType')?.value || '');
  }

  function skillCatalog(workType) {
    const type = currentWorkType(workType);
    // Keep skills empty until a type of work is chosen so the dropdown
    // cannot open over View request / Add another farm / Cancel.
    if (!type) return [];
    if (window.FarmEZLaborTypes?.skillGroupsForWorkType) {
      return groupedCatalog(window.FarmEZLaborTypes.skillGroupsForWorkType(type));
    }
    return groupedCatalog(window.FarmEZLaborTypes?.SKILL_GROUPS);
  }

  function preferredSkillGroup(workType) {
    const type = currentWorkType(workType);
    return window.FarmEZLaborTypes?.WORK_TYPE_SKILL_GROUP?.[type] || '';
  }

  function pruneSkillsForWorkType(workType) {
    const catalog = skillCatalog(workType);
    if (!catalog.length) {
      state.selectedSkills = [];
      return;
    }
    const allowed = new Set(catalog.map((item) => String(item.name || '').toLowerCase()));
    state.selectedSkills = (state.selectedSkills || []).filter((skill) => allowed.has(String(skill || '').toLowerCase()));
  }

  function fillWorkTypeSelect() {
    const sel = document.getElementById('clientWorkType');
    if (!sel || sel.dataset.ready === '1') return;
    const current = sel.value;
    const options = groupedCatalog(window.FarmEZLaborTypes?.WORK_TYPE_GROUPS);
    sel.innerHTML = `<option value="">Select a type of work</option>${options.map((item) => `<option value="${escapeHtml(item.name)}">${escapeHtml(item.name)}</option>`).join('')}`;
    if (current) sel.value = current;
    sel.dataset.ready = '1';
  }

  function applySkillsForWorkType(workType) {
    pruneSkillsForWorkType(workType);
    const catalog = skillCatalog(workType);
    const group = preferredSkillGroup(workType);
    const hint = document.getElementById('skillsFilterHint');
    if (hint) {
      hint.textContent = workType
        ? `Showing ${workType} skills only. Pick the ones this job needs.`
        : 'Choose a type of work first. Skills will only show for that type.';
    }
    const placeholder = group ? `Select ${group.toLowerCase()} skills` : 'Select a type of work first';
    if (serviceAutocomplete?.setCatalog) {
      serviceAutocomplete.setCatalog(catalog, { allowCustom: false });
      serviceAutocomplete.setPreferredGroup?.(group);
      serviceAutocomplete.setPlaceholder?.(placeholder);
      serviceAutocomplete.setSelected(state.selectedSkills);
      return;
    }
    renderSkillTags();
  }

  function renderSkillTags() {
    fillWorkTypeSelect();
    const el = document.getElementById('workTypePicker');
    if (!el || !window.FarmEZServiceAutocomplete?.mount) return;
    const workType = currentWorkType();
    if (workType) pruneSkillsForWorkType(workType);
    const catalog = skillCatalog(workType);
    const group = preferredSkillGroup(workType);
    const placeholder = group ? `Select ${group.toLowerCase()} skills` : 'Select a type of work first';
    const hint = document.getElementById('skillsFilterHint');
    if (hint) {
      hint.textContent = workType
        ? `Showing ${workType} skills only. Pick the ones this job needs.`
        : 'Choose a type of work first. Skills will only show for that type.';
    }
    if (serviceAutocomplete) {
      if (serviceAutocomplete.setCatalog) serviceAutocomplete.setCatalog(catalog, { allowCustom: false });
      serviceAutocomplete.setPreferredGroup?.(group);
      serviceAutocomplete.setPlaceholder?.(placeholder);
      serviceAutocomplete.setSelected(state.selectedSkills);
      return;
    }
    serviceAutocomplete = window.FarmEZServiceAutocomplete.mount(el, {
      initial: state.selectedSkills,
      catalog,
      preferredGroup: group,
      openOnFocus: true,
      allowCustom: false,
      label: 'Skills',
      placeholder,
      onChange: (list) => {
        state.selectedSkills = list;
      },
    });
  }

  function addOtherWorkType() {
    const input = document.getElementById('workTypeOther');
    const raw = input?.value?.trim() || '';
    if (!raw) return false;
    raw.split(/[,;\n]/).map((part) => part.trim()).filter(Boolean).forEach((job) => {
      if (!state.selectedSkills.includes(job)) state.selectedSkills.push(job);
    });
    if (input) input.value = '';
    renderSkillTags();
    return true;
  }

  function rankedMatchesForJob(job) {
    const stored = (job && state.matches[job.id]) || [];
    const ranked = stored.map((raw) => {
      const a = normalizeAgencyCard(mergeCatalogAgency(raw)) || raw;
      if (!a) return null;
      const scored = scoreAgencyMatch(job, a);
      const postingScore = Array.isArray(raw.perFarmScores) ? (Number(raw.compatibility) || scored.score) : scored.score;
      return {
        ...a,
        id: a.id || raw.agencyId || raw.agency_id,
        perFarmScores: raw.perFarmScores,
        score: postingScore,
        compatibility: postingScore,
        distanceKm: a.distanceKm ?? raw.distance_km ?? raw.distanceKm,
        breakdown: scored.breakdown,
      };
    }).filter(Boolean);
    return rankAgencies(job, ranked);
  }

  function closeMatchResultsModal() {
    const modal = document.getElementById('matchResultsModal');
    if (modal) modal.style.display = 'none';
  }

  function matchCardHtml(raw, idx, job, opts) {
    return crewFitCardHtml(raw, job, { ...(opts || {}), jobId: job?.id });
  }

  function profileRateLabel(agency, offerDaily) {
    if (offerDaily) return formatPeso(offerDaily);
    const min = agency?.rateMin;
    const max = agency?.rateMax;
    if (min && max && min !== max) return `₱${Number(min).toLocaleString('en-PH')}–₱${Number(max).toLocaleString('en-PH')}/day`;
    if (min) return formatPeso(min);
    return 'Not added yet';
  }

  function localRatings() {
    try {
      const raw = JSON.parse(localStorage.getItem('farmez_agency_ratings') || '[]');
      if (Array.isArray(raw)) return raw.filter((item) => item && typeof item === 'object');
      // Older/corrupt storage sometimes saved an object map instead of an array.
      if (raw && typeof raw === 'object') {
        return Object.values(raw).filter((item) => item && typeof item === 'object');
      }
      return [];
    } catch (e) {
      return [];
    }
  }

  function ratingKey(item) {
    return `${item.jobId || item.ratedAt || ''}|${item.clientId || ''}`;
  }

  function collectedRatings(agency) {
    const remote = Array.isArray(agency?.clientRatings) ? agency.clientRatings : [];
    const local = localRatings().filter((item) => String(item.agencyId) === String(agency?.id));
    const byJob = new Map();
    remote.forEach((item) => byJob.set(ratingKey(item), item));
    local.forEach((item) => byJob.set(ratingKey(item), item));
    return [...byJob.values()];
  }

  function ratingLine(agency) {
    const list = collectedRatings(agency).filter((item) => Number(item?.score) > 0);
    if (!list.length) return '0';
    const average = Math.round((list.reduce((sum, item) => sum + Number(item.score || 0), 0) / list.length) * 10) / 10;
    const rounded = Math.max(0, Math.min(5, Math.round(average)));
    const stars = `${'★'.repeat(rounded)}${'☆'.repeat(5 - rounded)}`;
    const comments = list.map((item) => String(item.comment || '').trim()).filter(Boolean).slice(-2);
    return `${stars} ${average} (${list.length} rating${list.length === 1 ? '' : 's'})${comments.length ? ` — ${escapeHtml(comments.join(' · '))}` : ''}`;
  }

  function yourRatingHtml(rating) {
    const score = Math.max(1, Math.min(5, Math.round(Number(rating?.score) || 0)));
    if (!score) return '';
    const stars = `${'★'.repeat(score)}${'☆'.repeat(5 - score)}`;
    const comment = String(rating.comment || '').trim();
    return `${stars} ${score}/5${comment ? ` — ${escapeHtml(comment)}` : ''}`;
  }

  function completedFlowFor(job, agencyId) {
    const Flow = flowApi();
    if (!Flow || !job || !agencyId) return null;
    const flow = Flow.getFlow(job.id, agencyId);
    if (!flow) return null;
    if (flow.flowStatus === Flow.FLOW.JOB_COMPLETED || flow.flowStatus === Flow.FLOW.RATED_ARCHIVED) return flow;
    return null;
  }

  function jobRatesAllowed(job, agencyId) {
    if (completedFlowFor(job, agencyId)) return true;
    if (!job || !agencyId || String(job.agencyId) !== String(agencyId)) return false;
    return ['Job Completed', 'Completed', 'Rated / Archived'].includes(String(job.status || ''));
  }

  function existingJobRating(job, agencyId) {
    if (!job) return null;
    const Flow = flowApi();
    const flow = Flow ? Flow.getFlow(job.id, agencyId || job.agencyId) : null;
    if (flow?.rating && Number(flow.rating.score)) {
      return { score: Number(flow.rating.score), comment: flow.rating.comment || '' };
    }
    const client = getClientInfo();
    const clientId = String(client.id || client.email || 'client');
    const hit = localRatings().find((item) =>
      String(item.agencyId) === String(agencyId || job.agencyId)
      && String(item.jobId || '') === String(job.id)
      && String(item.clientId) === clientId
    );
    if (!hit || !Number(hit.score)) return null;
    return { score: Number(hit.score), comment: hit.comment || '' };
  }

  function providerTransactionsFor(agency) {
    if (agency?.providerTransactions != null) return String(agency.providerTransactions);
    const Flow = flowApi();
    if (Flow?.getFlowsForAgency && agency) {
      const done = Flow.getFlowsForAgency(agency.name, agency.id).filter((flow) =>
        ['job_completed', 'rated_archived'].includes(flow.flowStatus)
      );
      if (done.length) return String(done.length);
    }
    return 'Not added yet';
  }

  async function saveClientRating(agencyId, agencyName, score, comment, jobId) {
    const client = getClientInfo();
    const clientId = client.id || client.email || 'client';
    const entry = {
      agencyId: String(agencyId),
      jobId: String(jobId || ''),
      clientId: String(clientId),
      clientName: client.name,
      score: Number(score),
      comment: comment || '',
      ratedAt: new Date().toISOString(),
    };
    const stored = localRatings().filter((item) => !(
      String(item.agencyId) === entry.agencyId
      && String(item.jobId || '') === entry.jobId
      && String(item.clientId) === entry.clientId
    ));
    stored.push(entry);
    localStorage.setItem('farmez_agency_ratings', JSON.stringify(stored));
    const catalog = getAgency(agencyId);
    let remote = Array.isArray(catalog?.clientRatings) ? catalog.clientRatings.slice() : [];
    try {
      if (window.farmezAPI?.getAgency) {
        const doc = await farmezAPI.getAgency(agencyId);
        if (Array.isArray(doc?.client_ratings)) remote = doc.client_ratings.slice();
      }
    } catch (e) { /* keep the ratings already on screen */ }
    const sameJob = (item) => String(item.clientId) === entry.clientId && String(item.jobId || '') === entry.jobId;
    const next = remote.filter((item) => !sameJob(item));
    next.push({
      clientId: entry.clientId,
      clientName: entry.clientName,
      jobId: entry.jobId,
      score: entry.score,
      comment: entry.comment,
      ratedAt: entry.ratedAt,
    });
    const average = Math.round((next.reduce((sum, item) => sum + Number(item.score || 0), 0) / next.length) * 10) / 10;
    if (catalog) {
      catalog.clientRatings = next;
      catalog.rating = average;
      catalog.ratingCount = next.length;
    }
    try {
      if (window.farmezAPI?.saveAgencyRating) {
        await farmezAPI.saveAgencyRating(entry);
      }
    } catch (e) {
      console.warn('Rating sync skipped', e);
    }
  }

  const RATE_WORDS = ['', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'];
  let rateDraft = null;

  function paintRateStars(score) {
    const box = document.getElementById('rateStars');
    const word = document.getElementById('rateWord');
    if (box) {
      box.dataset.score = String(score || 0);
      box.querySelectorAll('[data-star]').forEach((star) => {
        star.classList.toggle('is-on', Number(star.getAttribute('data-star')) <= score);
      });
    }
    if (word) word.textContent = RATE_WORDS[score] || '';
  }

  function closeRateAgency() {
    const modal = document.getElementById('rateAgencyModal');
    if (modal) modal.style.display = 'none';
    rateDraft = null;
  }

  function openRateAgency(agencyId, agencyName, job) {
    if (!jobRatesAllowed(job, agencyId)) return;
    const prior = existingJobRating(job, agencyId);
    const agency = getAgency(agencyId) || { id: agencyId, name: agencyName || 'Agency' };
    const name = agencyName || agency.name || 'Agency';
    rateDraft = { agencyId: agency.id || agencyId, name, job, locked: !!prior };
    const mark = document.getElementById('rateAgencyMark');
    const title = document.getElementById('rateAgencyName');
    const comment = document.getElementById('rateComment');
    const error = document.getElementById('rateError');
    const submit = document.getElementById('rateSubmitBtn');
    if (mark) mark.textContent = personInitials(name);
    if (title) title.textContent = name;
    if (comment) {
      comment.value = prior?.comment || '';
      comment.readOnly = !!prior;
    }
    if (error) error.hidden = true;
    if (submit) submit.hidden = !!prior;
    paintRateStars(prior ? Number(prior.score) : 0);
    const modal = document.getElementById('rateAgencyModal');
    if (modal) modal.style.display = 'flex';
  }

  async function submitRateAgency() {
    if (!rateDraft || rateDraft.locked) return;
    const score = Number(document.getElementById('rateStars')?.dataset.score || 0);
    const comment = document.getElementById('rateComment')?.value?.trim() || '';
    const error = document.getElementById('rateError');
    if (!score) {
      if (error) error.hidden = false;
      return;
    }
    if (error) error.hidden = true;
    const { agencyId, name, job } = rateDraft;
    await saveClientRating(agencyId, name, score, comment, job?.id);
    if (job) {
      const Flow = flowApi();
      const flow = Flow ? Flow.getFlow(job.id, agencyId || job.agencyId) : null;
      if (flow) Flow.rateAgency(flow, score, comment);
      job.status = Flow ? Flow.getClientLabel(Flow.FLOW.RATED_ARCHIVED) : 'Rated / Archived';
      persistAll();
      syncJobsFromFlow();
    }
    addActivity(`Rated ${name}`, 'fa-star');
    closeRateAgency();
    renderAll();
    if (document.getElementById('agencyComparisonModal')?.style.display === 'flex') {
      openAgencyComparison(agencyId, job?.id);
    }
    successPopup('Thank you', 'Your rating is now on this agency’s profile.');
  }

  function comparisonRow(job, raw) {
    const agency = normalizeAgencyCard(mergeCatalogAgency(raw)) || raw;
    const offer = flowsForJob(job).find((flow) => String(flow.agencyId) === String(agency.id))?.offer;
    const workers = agency.availableWorkers == null ? null : Number(agency.availableWorkers);
    const daily = offer?.workerDailySalary ? Number(offer.workerDailySalary) : null;
    const needed = Number(job?.workersNeeded) || 0;
    const total = offer?.total != null ? Number(offer.total) : (daily != null ? needed * daily : null);
    return {
      agency: {
        ...agency,
        breakdown: raw.breakdown || agency.breakdown,
        score: raw.score ?? agency.score,
        compatibility: raw.compatibility ?? agency.compatibility,
      },
      workers,
      daily,
      total,
      offer,
    };
  }

  function crewHeadcount(job, agency, fallback) {
    const crew = job ? qualifiedCrew(job, agency) : crewRecords(agency);
    if (crew.length) return crew.length;
    const all = crewRecords(agency);
    if (all.length) return all.length;
    return fallback == null ? null : fallback;
  }

  function crewExperienceShort(job, agency) {
    const team = job ? qualifiedCrew(job, agency) : crewRecords(agency);
    const source = team.length ? team : crewRecords(agency);
    if (!source.length) return '—';
    const average = source.reduce((sum, worker) => sum + (Number(worker.experience) || 0), 0) / source.length;
    return `${average.toFixed(1)} yrs`;
  }

  function ratingCompact(agency) {
    const list = collectedRatings(agency).filter((item) => Number(item?.score) > 0);
    if (!list.length) return '—';
    const average = list.reduce((sum, item) => sum + Number(item.score || 0), 0) / list.length;
    return `${average.toFixed(1)} (${list.length})`;
  }

  function plainRate(value) {
    return String(value || '—').replace('/day', '');
  }

  function profileLooksIncomplete(agency) {
    return !String(agency?.description || '').trim()
      || !String(agency?.serviceArea || '').trim()
      || !(agency?.jobTypes || []).length
      || agency?.yearsInBusiness == null
      || agency?.yearsInBusiness === ''
      || !(Number(agency?.rateMin) > 0);
  }

  function openCompareAgencies(job) {
    const modal = document.getElementById('compareAgenciesModal');
    const body = document.getElementById('compareAgenciesBody');
    const subtitle = document.getElementById('compareAgenciesSubtitle');
    if (!modal || !body || !job) return;
    state.viewingMatchJobId = job.id;
    state.activeJobId = job.id;
    const list = rankedMatchesForJob(job);
    const seenNames = new Set();
    const priced = list.map((raw) => comparisonRow(job, raw)).filter((row) => {
      const key = String(row.agency?.name || '').trim().toLowerCase();
      if (!key || seenNames.has(key)) return false;
      seenNames.add(key);
      return true;
    });
    if (subtitle) subtitle.textContent = `${job.title || 'Job posting'} · ${formatSchedule(job)}`;
    body.innerHTML = priced.length ? priced.map((row) => {
      const agency = row.agency;
      const scored = scoreAgencyMatch(job, agency);
      const breakdown = scored.breakdown || agency.breakdown || {};
      const score = toMatchPercent(scored.score ?? agency.compatibility ?? agency.score);
      const locked = agencyLockedOut(job, agency.id);
      const chosen = chosenAgencyId(job) && String(chosenAgencyId(job)) === String(agency.id);
      const headcount = crewHeadcount(job, agency, row.workers);
      const preview = shownCrew(job, agency).slice(0, 2);
      const extra = Math.max(0, (headcount || preview.length) - preview.length);
      const canRate = jobRatesAllowed(job, agency.id) && !existingJobRating(job, agency.id);
      const status = chosen ? 'Selected' : locked ? 'Closed' : 'Open';
      const statusClassName = chosen ? 'is-selected' : locked ? 'is-closed' : 'is-open';
      const previewSlots = [0, 1].map((index) => {
        const worker = preview[index];
        if (!worker) return '<li class="is-empty" aria-hidden="true"></li>';
        return `<li><span class="crew-fit-avatar">${escapeHtml(personInitials(worker.fullName))}</span><strong>${escapeHtml(worker.fullName || 'Worker')}</strong><em>${escapeHtml(plainRate(pesoDay(worker.dailyRate) || '—'))}</em></li>`;
      }).join('');
      const moreLine = extra ? `+ ${extra} more in this crew` : (preview.length ? '' : 'Crew not shared yet');
      const previewHtml = `<ul class="confirm-preview">${previewSlots}</ul><p class="confirm-more">${escapeHtml(moreLine)}</p>`;
      const actions = chosen
        ? `<button type="button" class="crew-fit-primary" data-action="confirm-selected">Confirm / Done</button>${canRate ? `<button type="button" class="crew-fit-ghost" data-action="rate-agency" data-agency-id="${escapeHtml(agency.id)}" data-agency-name="${escapeHtml(agency.name)}" data-job-id="${escapeHtml(job.id)}">Rate</button>` : ''}`
        : locked
          ? `<button type="button" class="crew-fit-primary" disabled tabindex="-1">Closed</button>`
          : `<button type="button" class="crew-fit-primary" data-action="send-request" data-agency-id="${escapeHtml(agency.id)}" data-job-id="${escapeHtml(job.id)}">Select agency</button><button type="button" class="crew-fit-ghost" data-action="view-profile" data-agency-id="${escapeHtml(agency.id)}">View</button>`;
      return `<article class="confirm-card ${statusClassName}${locked ? ' is-locked' : ''}"${locked ? ' aria-disabled="true"' : ''}>
        <div class="confirm-pills"><span class="confirm-status ${statusClassName}">${status}</span><span class="confirm-match">${score}% match</span></div>
        <h3>${escapeHtml(agency.name)}</h3>
        ${locked ? `<div class="scale-open is-static" aria-hidden="true"><span class="scale-open-copy"><strong>Match scales</strong><small>Closed after agency selection</small></span><em>${score}%</em></div>` : matchScaleButton(agency.id, job.id, score)}
        <dl class="confirm-stats">
          <div><dt>Workers</dt><dd>${headcount == null ? '—' : headcount}</dd></div>
          <div><dt>Daily pay</dt><dd>${escapeHtml(plainRate(crewRateRange((job ? qualifiedCrew(job, agency) : crewRecords(agency)), agency)))}</dd></div>
          <div><dt>Crew experience</dt><dd>${escapeHtml(crewExperienceShort(job, agency))}</dd></div>
          <div><dt>Rating</dt><dd>${escapeHtml(ratingCompact(agency))}</dd></div>
        </dl>
        <p class="confirm-kicker">Crew preview</p>
        ${previewHtml}
        <div class="confirm-actions">${actions}</div>
      </article>`;
    }).join('') : '<p class="empty-note">No agencies to compare yet.</p>';
    modal.style.display = 'flex';
    modal.classList.remove('is-open');
    void modal.offsetWidth;
    requestAnimationFrame(() => modal.classList.add('is-open'));
  }

  function closeCompareAgencies() {
    const modal = document.getElementById('compareAgenciesModal');
    if (!modal) return;
    modal.classList.remove('is-open');
    modal.style.display = 'none';
  }

  function openAgencyComparison(agencyId, jobId) {
    const job = state.jobs.find((j) => j.id === (jobId || state.viewingMatchJobId || state.activeJobId));
    const raw = (job && (state.matches[job.id] || []).find((a) => String(a.id) === String(agencyId))) || getAgency(agencyId);
    const agency = normalizeAgencyCard(mergeCatalogAgency(raw));
    const modal = document.getElementById('agencyComparisonModal');
    const body = document.getElementById('agencyComparisonBody');
    const actions = document.getElementById('agencyComparisonActions');
    if (!modal || !body || !agency) return;
    if (job) {
      state.viewingMatchJobId = job.id;
      state.activeJobId = job.id;
    }
    const row = comparisonRow(job || { workersNeeded: 1, hourlyRate: agency.hourlyRate }, agency);
    const chosen = !!(job && chosenAgencyId(job) && String(chosenAgencyId(job)) === String(agency.id));
    const locked = agencyLockedOut(job, agency.id);
    const skills = (agency.jobTypes || []).join(', ') || '—';
    const canRate = jobRatesAllowed(job, agency.id);
    const priorRating = canRate ? existingJobRating(job, agency.id) : null;
    const shift = scheduleLines(job || {});
    const ratings = collectedRatings(agency).filter((item) => Number(item?.score) > 0);
    const rateText = profileRateLabel(agency, row.daily);
    const yearsText = agency.yearsInBusiness == null || agency.yearsInBusiness === '' ? 'Not added' : yearsInServiceLabel(agency.yearsInBusiness).replace(' in service', '');
    const detailRow = (label, value) => `<div class="agency-detail-row"><span>${label}</span><strong>${value}</strong></div>`;
    body.innerHTML = `
      <div class="agency-sheet-head">
        <span class="crew-fit-avatar agency-sheet-mark">${escapeHtml(personInitials(agency.name))}</span>
        <div>
          <h2>${escapeHtml(agency.name)}</h2>
          <div class="agency-sheet-pills">
            <span class="confirm-status ${chosen ? 'is-selected' : 'is-open'}">${chosen ? 'Selected' : 'Not selected'}</span>
            ${profileLooksIncomplete(agency) ? '<span class="status-pill is-warn">Profile incomplete</span>' : ''}
          </div>
        </div>
      </div>
      <div class="agency-sheet-stats">
        <div><span>Daily rate</span><strong>${escapeHtml(/not added/i.test(rateText) ? 'Not added' : rateText)}</strong></div>
        <div><span>Years in service</span><strong>${escapeHtml(yearsText)}</strong></div>
        <div><span>Ratings</span><strong>${ratings.length ? escapeHtml(ratingCompact(agency).split(' ')[0]) : '0'}</strong></div>
      </div>
      <section class="agency-sheet-section">
        <h3>About</h3>
        <div class="agency-detail-list">
          ${detailRow('Description', escapeHtml(agency.description || 'Not added yet'))}
          ${detailRow('Service area', escapeHtml(agency.serviceArea || 'Not added yet'))}
          ${detailRow('Skills', escapeHtml(skills))}
          ${detailRow('Available workers', row.workers == null ? 'Not added yet' : escapeHtml(String(row.workers)))}
        </div>
      </section>
      <section class="agency-sheet-section">
        <h3>Your job</h3>
        <div class="agency-detail-list">
          ${detailRow('Dates', escapeHtml(shift.dates))}
          ${detailRow('Clock in', escapeHtml(shift.clockIn))}
          ${detailRow('Clock out', escapeHtml(shift.clockOut))}
          ${detailRow('Total', row.total == null ? '—' : `₱${row.total.toLocaleString('en-PH')}/day`)}
        </div>
      </section>
      <section class="agency-sheet-section">
        <h3>Activity</h3>
        <div class="agency-detail-list">
          ${detailRow('Provider transactions', escapeHtml(providerTransactionsFor(agency)))}
          ${detailRow('Ratings', ratings.length ? escapeHtml(ratingCompact(agency)) : '0')}
          ${priorRating ? detailRow('Your rating', yourRatingHtml(priorRating)) : ''}
        </div>
      </section>`;
    if (actions) {
      const selectLabel = chosen ? 'Selected' : locked ? 'Closed' : 'Select agency';
      actions.innerHTML = locked
        ? `<button type="button" class="crew-fit-primary" disabled tabindex="-1">Closed</button>`
        : `<button type="button" class="crew-fit-ghost" data-action="view-profile" data-agency-id="${escapeHtml(agency.id)}">View profile</button>
        <button type="button" class="crew-fit-primary" data-action="send-request" data-agency-id="${escapeHtml(agency.id)}" ${job?.id ? `data-job-id="${escapeHtml(job.id)}"` : ''} ${chosen ? 'disabled' : ''}>${selectLabel}</button>`;
    }
    modal.style.display = 'flex';
  }

  function closeAgencyComparison() {
    const modal = document.getElementById('agencyComparisonModal');
    if (modal) modal.style.display = 'none';
  }

  const CLIENT_FEE_RATE = 0.10;
  const PAY_METHODS = [
    { id: 'external_transfer', name: 'External transfer later', kind: 'external', mark: '↗', color: '#1f7b3e' },
    { id: 'pay_in_person', name: 'Pay at agency later', kind: 'person', mark: '₱', color: '#0f4b2b' },
  ];
  let payDraft = null;

  function payPeso(amount) {
    return `₱${Number(amount || 0).toLocaleString('en-PH')}`;
  }

  function payDayCount(job, flow) {
    const start = new Date(job?.startDate || job?.dateNeeded || flow?.startDate || flow?.dateNeeded || '');
    const end = new Date(job?.endDate || flow?.endDate || '');
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 1;
    return Math.max(1, Math.round((end.getTime() - start.getTime()) / 86400000) + 1);
  }

  function selectedPayMethod() {
    return PAY_METHODS.find((method) => method.id === payDraft?.method) || PAY_METHODS[0];
  }

  function clientFeeRate() {
    const rate = Number(flowApi()?.SERVICE_FEE_RATE);
    return Number.isFinite(rate) ? rate : CLIENT_FEE_RATE;
  }

  function openClientPayment(job) {
    const Flow = flowApi();
    if (!Flow || !job) return;
    const client = getClientInfo();
    const flow = Flow.getFlowsForClient(client.id, client.name).find((item) => item.jobId === job.id && item.flowStatus === Flow.FLOW.OFFER_PENDING);
    if (!flow || !flow.offer) return Swal.fire('No offer', 'This request has no pending agency offer.', 'info');
    const workers = Math.max(1, Number(flow.offer.availableWorkers) || Number(job.workersNeeded) || 1);
    const daily = Number(flow.offer.workerDailySalary) || Number(job.hourlyRate) || 450;
    const days = payDayCount(job, flow);
    const wages = Math.round(workers * daily * days);
    const feeRate = clientFeeRate();
    const fee = Math.round(wages * feeRate);
    payDraft = {
      jobId: job.id,
      flowId: flow.id,
      title: job.title || flow.jobTitle || 'Job',
      agency: flow.agencyName || 'the agency',
      workers,
      daily,
      days,
      wages,
      fee,
      feeRate,
      total: wages + fee,
      method: 'external_transfer',
      step: 1,
    };
    renderClientPayment();
    const modal = document.getElementById('clientPayModal');
    if (modal) modal.style.display = 'flex';
  }

  function closeClientPayment() {
    const modal = document.getElementById('clientPayModal');
    if (modal) modal.style.display = 'none';
  }

  function renderPayMethods() {
    const list = document.getElementById('payMethodList');
    if (!list || !payDraft) return;
    list.innerHTML = PAY_METHODS.map((method) => `
      <button type="button" class="pay-method${method.id === payDraft.method ? ' is-selected' : ''}" data-pay-method="${method.id}">
        <span class="pay-mark" style="background:${method.color}">${escapeHtml(method.mark)}</span>
        <span class="pay-method-copy">
          <strong>${escapeHtml(method.name)}</strong>
          <small>${method.kind === 'person' ? 'In person after the job' : 'GCash / bank after the job'}</small>
        </span>
        <i class="fas ${method.id === payDraft.method ? 'fa-check-circle' : 'fa-chevron-right'}"></i>
      </button>`).join('');
  }

  function renderClientPayment() {
    if (!payDraft) return;
    const step = payDraft.step;
    const title = document.getElementById('payTitle');
    if (title) title.textContent = step === 1 ? 'Confirm offer' : 'Offer confirmed';
    const steps = document.getElementById('paySteps');
    const visualStep = step >= 3 ? 2 : 1;
    if (steps) steps.style.setProperty('--pay-fill', visualStep === 1 ? '0' : '1');
    steps?.querySelectorAll('.pay-step').forEach((node) => {
      const number = Number(node.dataset.step);
      const done = number < visualStep || step >= 3;
      node.classList.toggle('is-done', done);
      node.classList.toggle('is-current', number === visualStep && step < 3);
      const bubble = node.querySelector('span');
      if (bubble) bubble.innerHTML = done ? '<i class="fas fa-check"></i>' : String(number);
    });
    const step1 = document.getElementById('payStep1');
    const step2 = document.getElementById('payStep2');
    const step3 = document.getElementById('payStep3');
    if (step1) step1.hidden = step !== 1;
    if (step2) step2.hidden = true;
    if (step3) step3.hidden = step !== 3;
    if (step === 1) {
      const total = document.getElementById('payHeroTotal');
      const meta = document.getElementById('payHeroMeta');
      const lines = document.getElementById('payLines');
      const feePct = Math.round((payDraft.feeRate || clientFeeRate()) * 100);
      if (total) total.textContent = payPeso(payDraft.total);
      if (meta) meta.textContent = `${payDraft.title} · ${payDraft.agency}`;
      if (lines) {
        lines.innerHTML = `
          <div><span>Worker wages</span><strong>${payPeso(payDraft.wages)}</strong></div>
          <div><span>${payDraft.workers} × ${payPeso(payDraft.daily)} × ${payDraft.days} ${payDraft.days === 1 ? 'day' : 'days'}</span><strong></strong></div>
          <div><span>FarmEZ service fee (${feePct}%)</span><strong>${payPeso(payDraft.fee)}</strong></div>
          <div><span>Estimated total</span><strong>${payPeso(payDraft.total)}</strong></div>`;
      }
      const error = document.getElementById('payFieldError');
      if (error) error.hidden = true;
      renderPayMethods();
    }
    if (step === 3) {
      const success = document.getElementById('paySuccessText');
      const method = selectedPayMethod();
      if (success) {
        success.textContent = `Offer confirmed with ${method.name}. You will pay FarmEZ after the job and upload proof — no charge now. ${payPeso(payDraft.wages)} goes to ${payDraft.agency} after verify; ${payPeso(payDraft.fee)} is the FarmEZ fee. The agency can now deploy workers.`;
      }
    }
  }

  function submitClientPayment() {
    if (!payDraft) return;
    const method = selectedPayMethod();
    const error = document.getElementById('payFieldError');
    if (error) error.hidden = true;
    const Flow = flowApi();
    const client = getClientInfo();
    const flow = Flow?.getFlowsForClient(client.id, client.name).find((item) => item.id === payDraft.flowId && item.flowStatus === Flow.FLOW.OFFER_PENDING);
    if (!flow) return Swal.fire('No offer', 'This offer is no longer waiting for confirmation.', 'info');
    const feeRate = payDraft.feeRate || clientFeeRate();
    flow.clientPayment = {
      method: method.id,
      methodLabel: method.name,
      wages: payDraft.wages,
      fee: payDraft.fee,
      feeRate,
      total: payDraft.total,
      recordedAt: new Date().toISOString(),
    };
    try {
      Flow.confirmClientOffer(flow);
    } catch (err) {
      Swal.fire('Could not confirm', err.message || 'Try again.', 'error');
      return;
    }
    syncJobsFromFlow();
    persistAll();
    renderAll();
    payDraft.step = 3;
    renderClientPayment();
  }

  function confirmClientOfferForJob(job) {
    openClientPayment(job);
  }

  function openMatchResultsModal(job, matches) {
    const modal = document.getElementById('matchResultsModal');
    const listEl = document.getElementById('matchResultsList');
    const summaryEl = document.getElementById('matchResultsJobSummary');
    const subtitleEl = document.getElementById('matchResultsSubtitle');
    if (!modal || !listEl) {
      successPopup('Matches ready', `We found ${(matches || []).length} agency match(es).`);
      return;
    }

    const jobId = job?.id;
    const alreadyChosen = !!(job && chosenAgencyId(job));
    const frozen = !!(jobId && state.matchMeta?.[jobId]?.frozen);
    // Keep the list the client already saw once an agency is chosen or the list is frozen.
    if (matches && Array.isArray(matches) && !alreadyChosen && !frozen) {
      state.matches[jobId] = matches;
    }
    state.viewingMatchJobId = jobId || state.viewingMatchJobId;

    const hasMatches = !!(jobId && state.matches[jobId]?.length);
    if (jobId && !alreadyChosen && !frozen && !hasMatches) {
      matchAgenciesForJob(job);
    }

    let list = rankedMatchesForJob(job).slice(0, 5);
    if (!list.length && jobId && !alreadyChosen && !frozen && getAgencyCatalog().length) {
      const closest = closestCatalogAgencies(job, 5);
      if (closest.length) {
        state.matches[job.id] = closest;
        state.matchMeta = state.matchMeta || {};
        state.matchMeta[job.id] = {
          ...(state.matchMeta[job.id] || {}),
          softFallback: true,
          totalRanked: closest.length,
          qualifyingCount: 0,
          postingWide: true,
          topWorkers: state.matchMeta[job.id]?.topWorkers || [],
        };
        save(storageKeys().matches, state.matches);
        list = rankedMatchesForJob(job).slice(0, 5);
      }
    }

    // After selection, only show the agencies from the frozen ranked set (selected + closed).
    if (alreadyChosen && list.length) {
      const chosen = String(chosenAgencyId(job));
      list = list.slice().sort((a, b) => {
        const aHit = String(a.id || a.agencyId) === chosen ? 0 : 1;
        const bHit = String(b.id || b.agencyId) === chosen ? 0 : 1;
        return aHit - bHit;
      });
    }

    const visible = list;

    if (subtitleEl) {
      if (alreadyChosen) {
        subtitleEl.textContent = 'Agency selected. Other ranked matches are closed for this posting.';
        subtitleEl.hidden = false;
        subtitleEl.style.display = '';
      } else {
        subtitleEl.textContent = 'Matching ranks agencies for review only. No agency is selected yet — choose who should receive this job, or search another agency below.';
        subtitleEl.hidden = false;
        subtitleEl.style.display = '';
      }
    }
    if (summaryEl) {
      summaryEl.innerHTML = '';
      summaryEl.style.display = 'none';
    }

    if (!list.length) {
      listEl.innerHTML = '<p class="empty-note" style="padding:4px;margin:8px 0 0;font-size:13px;">No ranked matches yet. Use the search below to look up another agency.</p>';
    } else {
      const heading = alreadyChosen
        ? 'Selected agency'
        : `Matching · top ${list.length} agencies closest to your requirements`;
      listEl.innerHTML = `<p style="font-size:13px;color:#0f4b2b;margin:14px 0 8px;"><strong>${heading}</strong></p>`
        + `<div class="crew-fit-grid">${visible.map((m, idx) => matchCardHtml(m, idx, job)).join('')}</div>`;
      if (!alreadyChosen && !state.matchShowAll && list.length > visible.length) {
        listEl.innerHTML += `<button type="button" class="btn-outline-sm" id="matchSeeMoreBtn" style="align-self:center;">See more agencies (${list.length - visible.length})</button>`;
      }
    }

    renderMatchAgencySearchPanel(job, list, alreadyChosen);

    modal.style.display = 'flex';
    document.getElementById('matchSeeMoreBtn')?.addEventListener('click', () => {
      state.matchShowAll = true;
      openMatchResultsModal(job, list);
    });
  }

  function setMatchAgencySearchVisible(visible) {
    const otherWrap = document.getElementById('matchOtherAgencies');
    if (!otherWrap) return null;
    if (visible) {
      otherWrap.hidden = false;
      otherWrap.removeAttribute('hidden');
      otherWrap.style.display = 'block';
      otherWrap.setAttribute('aria-hidden', 'false');
    } else {
      otherWrap.hidden = true;
      otherWrap.setAttribute('hidden', '');
      otherWrap.style.display = 'none';
      otherWrap.setAttribute('aria-hidden', 'true');
      const listOther = document.getElementById('matchOtherList');
      if (listOther) listOther.innerHTML = '';
    }
    return otherWrap;
  }

  function renderMatchAgencySearchPanel(job, rankedList, alreadyChosen) {
    const otherWrap = setMatchAgencySearchVisible(!alreadyChosen);
    const searchInput = document.getElementById('matchOtherSearch');
    if (!otherWrap || alreadyChosen) return;

    if (searchInput) {
      const keep = state.otherAgencyQuery || '';
      if (searchInput.value !== keep) searchInput.value = keep;
    }

    const q = (searchInput?.value || state.otherAgencyQuery || '').trim().toLowerCase();
    state.otherAgencyQuery = searchInput?.value || state.otherAgencyQuery || '';
    const rankedIds = new Set((rankedList || []).map((a) => a.id));
    let others = getAgencyCatalog().map(normalizeAgencyCard).filter(Boolean);
    if (q) {
      others = others.filter((a) => [a.name, a.serviceArea, ...(a.jobTypes || [])].join(' ').toLowerCase().includes(q));
    } else {
      others = others.filter((a) => !rankedIds.has(a.id)).slice(0, 6);
    }

    const listOther = document.getElementById('matchOtherList');
    if (!listOther) return;
    if (others.length) {
      listOther.innerHTML = `<div class="crew-fit-grid">${others.map((a) => matchCardHtml(a, 99, job, { other: true })).join('')}</div>`;
      return;
    }
    if (q) {
      listOther.innerHTML = '<p class="empty-note" style="padding:4px;margin:0;font-size:12px;">No agencies match that search.</p>';
      return;
    }
    listOther.innerHTML = !(rankedList || []).length
      ? '<p class="empty-note" style="padding:4px;margin:0;font-size:12px;">No other agencies listed yet. Try searching by name or area.</p>'
      : '<p class="empty-note" style="padding:4px;margin:0;font-size:12px;">Type a name or area to find an agency outside the ranked Matching list.</p>';
  }

  function nextFarmSiteId() {
    return `farm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  }

  function farmSiteCardHtml(site, index, canRemove) {
    const id = site.id || nextFarmSiteId();
    const name = site.name || `Farm ${index + 1}`;
    const location = site.location || '';
    const workers = site.workersNeeded != null ? site.workersNeeded : 0;
    const skills = Array.isArray(site.skills) ? site.skills.join(', ') : (site.role || '');
    const startDate = site.startDate || '';
    const duration = site.duration || '';
    const notes = site.notes || '';
    const lat = site.latitude != null && !Number.isNaN(Number(site.latitude)) ? site.latitude : '';
    const lng = site.longitude != null && !Number.isNaN(Number(site.longitude)) ? site.longitude : '';
    return `<div class="farm-site-card" data-farm-site-id="${escapeHtml(id)}" data-farm-index="${index}" data-active="0">
      <div class="farm-site-card-head">
        <strong>Farm ${index + 1}</strong>
        ${canRemove ? `<button type="button" class="farm-site-remove" data-remove-farm="${escapeHtml(id)}">Remove</button>` : ''}
      </div>
      <div class="farm-site-grid">
        <div>
          <label style="font-size:12px;">Farm name *</label>
          <input type="text" class="farm-site-name" value="${escapeHtml(name)}" placeholder="e.g., North field">
        </div>
        <div>
          <label style="font-size:12px;">Location *</label>
          <input type="text" class="farm-site-location" value="${escapeHtml(location)}" placeholder="e.g., Bacolod City, Negros Occidental">
        </div>
        <div>
          <label style="font-size:12px;">Workers here *</label>
          <input type="number" class="farm-site-workers" min="1" step="1" value="${escapeHtml(String(workers))}">
        </div>
      </div>
      <div class="farm-site-grid" style="margin-top:8px;">
        <div>
          <label style="font-size:12px;">Role / skills</label>
          <input type="text" class="farm-site-skills" value="${escapeHtml(skills)}" placeholder="Uses the skills above if blank">
        </div>
        <div>
          <label style="font-size:12px;">Start date</label>
          <input type="date" class="farm-site-start" value="${escapeHtml(startDate)}">
        </div>
        <div>
          <label style="font-size:12px;">Duration</label>
          <input type="text" class="farm-site-duration" value="${escapeHtml(duration)}" placeholder="e.g. 2 weeks">
        </div>
      </div>
      <label style="font-size:12px;display:block;margin-top:8px;">Notes</label>
      <textarea class="farm-site-notes" rows="2" placeholder="Optional notes for this farm">${escapeHtml(notes)}</textarea>
      <input type="hidden" class="farm-site-lat" value="${escapeHtml(String(lat))}">
      <input type="hidden" class="farm-site-lng" value="${escapeHtml(String(lng))}">
    </div>`;
  }

  const CLIENT_DAILY_RATE_MIN = 450;

  function parseRateInput(value) {
    const n = Number(String(value == null ? '' : value).replace(/,/g, '').trim());
    return Number.isFinite(n) ? n : NaN;
  }

  function blankFarmDraft() {
    return {
      id: nextFarmSiteId(),
      title: '',
      workType: '',
      skills: [],
      farmCategory: 'Grain Crops',
      hourlyRate: '',
      preferredOfferRate: '',
      experienceYears: '0',
      workersNeeded: '',
      street: '',
      barangay: '',
      city: '',
      province: '',
      biome: '',
      landmark: '',
      startDate: '',
      endDate: '',
      startTime: '',
      endTime: '',
      notes: '',
    };
  }

  function readJobFormDraft() {
    const current = farmDrafts[farmStepIndex] || blankFarmDraft();
    const field = (id) => document.getElementById(id)?.value || '';
    return {
      id: current.id || nextFarmSiteId(),
      title: field('jobTitle').trim(),
      workType: field('clientWorkType'),
      skills: [...(state.selectedSkills || [])],
      farmCategory: field('farmCategory') || 'Grain Crops',
      hourlyRate: field('hourlyRate').trim(),
      preferredOfferRate: field('preferredOfferRate').trim(),
      experienceYears: field('experienceYears') || '0',
      workersNeeded: field('workersNeeded').trim(),
      street: field('farmStreet').trim(),
      barangay: field('farmBarangay').trim(),
      city: field('farmCity').trim(),
      province: field('farmProvince').trim(),
      biome: field('farmBiome'),
      landmark: field('farmLandmark').trim(),
      startDate: field('startDate'),
      endDate: field('endDate'),
      startTime: field('startTime'),
      endTime: field('endTime'),
      notes: field('notes').trim(),
    };
  }

  function farmLocationLine(draft) {
    return [draft.street, draft.barangay, draft.city, draft.province].map((part) => String(part || '').trim()).filter(Boolean).join(', ');
  }

  function writeJobFormDraft(draft) {
    const data = draft || blankFarmDraft();
    const set = (id, value) => {
      const el = document.getElementById(id);
      if (el) el.value = value == null ? '' : String(value);
    };
    set('jobTitle', data.title);
    set('farmCategory', data.farmCategory || 'Grain Crops');
    set('hourlyRate', data.hourlyRate);
    set('preferredOfferRate', data.preferredOfferRate || '');
    set('experienceYears', data.experienceYears || '0');
    set('workersNeeded', data.workersNeeded);
    set('farmStreet', data.street);
    set('farmBarangay', data.barangay);
    set('farmCity', data.city);
    set('farmProvince', data.province);
    set('farmBiome', data.biome);
    set('farmLandmark', data.landmark);
    set('startDate', data.startDate);
    set('endDate', data.endDate);
    set('startTime', data.startTime);
    set('endTime', data.endTime);
    set('notes', data.notes);
    fillWorkTypeSelect();
    set('clientWorkType', data.workType);
    state.selectedSkills = Array.isArray(data.skills) ? [...data.skills] : [];
    const locEl = document.getElementById('workLocation');
    if (locEl) locEl.value = farmLocationLine(data);
    renderSkillTags();
    const label = document.getElementById('jobPostingFarmLabel');
    const count = Math.max(farmDrafts.length, 1);
    const number = farmStepIndex + 1;
    const heading = document.querySelector('#postJobModal h2');
    if (heading) {
      heading.innerHTML = number === 1
        ? '<i class="fas fa-clipboard-list"></i> Job Posting'
        : `<i class="fas fa-clipboard-list"></i> Job Posting ${number}`;
    }
    if (label) {
      label.textContent = number === 1
        ? 'Farm 1. Add another farm opens this same form again. Cancel closes this posting.'
        : `You are on farm ${number} of ${count}. Previous farm goes back. Cancel removes this farm.`;
    }
    syncDailyRateUi({ seedPreferred: false });
    const previous = document.getElementById('previousFarmBtn');
    if (previous) previous.hidden = farmStepIndex <= 0;
    const addBtn = document.getElementById('addFarmSiteBtn');
    if (addBtn) addBtn.hidden = farmDrafts.length >= 3;
    const cancelBtn = document.getElementById('cancelFarmBtn');
    if (cancelBtn) {
      cancelBtn.innerHTML = farmStepIndex > 0
        ? '<i class="fas fa-times"></i> Cancel this farm'
        : '<i class="fas fa-times"></i> Cancel';
    }
  }

  function syncDailyRateUi(options) {
    const opts = options || {};
    const rateInput = document.getElementById('hourlyRate');
    const preferredInput = document.getElementById('preferredOfferRate');
    const warning = document.getElementById('dailyRateWarning');
    const preferredGroup = document.getElementById('preferredOfferGroup');
    if (!rateInput) return { rate: NaN, belowMin: false };

    const rate = parseRateInput(rateInput.value);
    const belowMin = Number.isFinite(rate) && rate > 0 && rate < CLIENT_DAILY_RATE_MIN;
    rateInput.classList.toggle('is-below-min', belowMin);
    rateInput.setAttribute('min', String(CLIENT_DAILY_RATE_MIN));
    rateInput.setAttribute('aria-invalid', belowMin ? 'true' : 'false');

    if (warning) {
      warning.hidden = !belowMin;
    }
    if (preferredGroup) {
      const keepOpen = belowMin || !!(preferredInput && String(preferredInput.value || '').trim());
      preferredGroup.hidden = !keepOpen;
    }
    if (belowMin && preferredInput && opts.seedPreferred !== false) {
      const preferred = parseRateInput(preferredInput.value);
      if (!Number.isFinite(preferred) || preferred <= 0) {
        preferredInput.value = String(Math.round(rate));
      }
    }
    return { rate, belowMin };
  }

  function saveCurrentFarmDraft() {
    if (!farmDrafts.length) farmDrafts = [blankFarmDraft()];
    farmDrafts[farmStepIndex] = readJobFormDraft();
    const locEl = document.getElementById('workLocation');
    if (locEl) locEl.value = farmLocationLine(farmDrafts[farmStepIndex]);
  }

  function draftToFarmSite(draft, index) {
    const location = farmLocationLine(draft);
    const extra = [
      draft.biome ? `Biome: ${draft.biome}` : '',
      draft.landmark || '',
    ].filter(Boolean).join('. ');
    const notes = [draft.notes, extra].filter(Boolean).join(' ');
    return {
      id: draft.id || nextFarmSiteId(),
      name: draft.title || `Farm ${index + 1}`,
      location,
      workersNeeded: parseInt(draft.workersNeeded, 10) || 0,
      skills: Array.isArray(draft.skills) ? draft.skills : [],
      startDate: draft.startDate || '',
      endDate: draft.endDate || '',
      duration: '',
      notes,
      latitude: null,
      longitude: null,
    };
  }

  function syncFarmSitesLegacyFields() {
    saveCurrentFarmDraft();
    const list = farmDrafts.map(draftToFarmSite);
    const primary = list[0] || null;
    const locEl = document.getElementById('workLocation');
    if (locEl) locEl.value = primary?.location || '';
    return { list, total: list.reduce((sum, site) => sum + (Number(site.workersNeeded) || 0), 0), primary };
  }

  function collectFarmSitesFromForm() {
    saveCurrentFarmDraft();
    return farmDrafts.map(draftToFarmSite);
  }

  function setActiveFarmSite(siteId) {
    document.querySelectorAll('#farmSitesList .farm-site-card').forEach((card) => {
      const active = card.getAttribute('data-farm-site-id') === String(siteId);
      card.classList.toggle('is-active', active);
      card.setAttribute('data-active', active ? '1' : '0');
    });
  }

  function getActiveFarmSiteCard() {
    return document.querySelector('#farmSitesList .farm-site-card.is-active')
      || document.querySelector('#farmSitesList .farm-site-card');
  }

  function applyPinToActiveFarm(lat, lng, label) {
    const card = getActiveFarmSiteCard();
    if (!card || lat == null || lng == null) return;
    const latEl = card.querySelector('.farm-site-lat');
    const lngEl = card.querySelector('.farm-site-lng');
    const note = card.querySelector('.farm-site-pin-note');
    const locInput = card.querySelector('.farm-site-location');
    if (latEl) latEl.value = String(lat);
    if (lngEl) lngEl.value = String(lng);
    if (note) note.textContent = `Pinned: ${Number(lat).toFixed(4)}, ${Number(lng).toFixed(4)}`;
    if (label && locInput && !locInput.value.trim()) locInput.value = label;
    syncFarmSitesLegacyFields();
  }

  function renderFarmSites() {
    if (document.getElementById('jobTitle')) saveCurrentFarmDraft();
    if (!farmDrafts.length) {
      farmDrafts = [blankFarmDraft()];
      farmStepIndex = 0;
    }
    farmStepIndex = Math.max(0, Math.min(farmStepIndex, farmDrafts.length - 1));
    writeJobFormDraft(farmDrafts[farmStepIndex]);
  }

  function scrollJobPostingToTop() {
    const sheet = document.querySelector('#postJobModal .modal-content');
    if (sheet) sheet.scrollTop = 0;
    const title = document.getElementById('jobTitle');
    if (title) title.focus({ preventScroll: true });
  }

  function showFarmStep(index) {
    saveCurrentFarmDraft();
    if (!farmDrafts.length) farmDrafts = [blankFarmDraft()];
    farmStepIndex = Math.max(0, Math.min(index, farmDrafts.length - 1));
    writeJobFormDraft(farmDrafts[farmStepIndex]);
    const modal = document.getElementById('postJobModal');
    if (modal) modal.style.display = 'flex';
    requestAnimationFrame(scrollJobPostingToTop);
  }

  function summaryRow(label, value) {
    const text = value == null || value === '' ? '—' : String(value);
    return `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(text)}</dd>`;
  }

  function openRequestSummary() {
    const jobs = sortJobsNewestFirst(dedupeJobs(state.jobs || []));
    const posted = jobs.length
      ? jobs.map((job) => `
        <article class="request-summary-farm">
          <h3>${escapeHtml(job.title || 'Job posting')}</h3>
          <dl>
            ${summaryRow('Status', job.status)}
            ${summaryRow('Type of work', job.workType)}
            ${summaryRow('Location', job.location)}
            ${summaryRow('Workers', job.workersNeeded)}
            ${summaryRow('Farms', (job.farmSites || job.farms || []).map((site) => site.name).filter(Boolean).join(', '))}
            ${summaryRow('Posted', formatTime(job.datePosted) || formatDate(job.datePosted))}
          </dl>
        </article>`).join('')
      : '<p class="empty-note">No job postings yet. Confirm the form to post the first one.</p>';
    const draftFarms = collectFarmSitesFromForm();
    const draftTitle = document.getElementById('jobTitle')?.value?.trim();
    const draft = draftTitle ? `
      <article class="request-summary-farm">
        <h3>This form</h3>
        <dl>
          ${summaryRow('Job title', draftTitle)}
          ${summaryRow('Type of work', document.getElementById('clientWorkType')?.value)}
          ${summaryRow('Skills', (state.selectedSkills || []).join(', '))}
          ${summaryRow('Farms', draftFarms.map((site) => site.name).filter(Boolean).join(', '))}
          ${summaryRow('Workers', draftFarms.reduce((sum, site) => sum + (Number(site.workersNeeded) || 0), 0))}
        </dl>
      </article>` : '';
    const body = document.getElementById('viewRequestBody');
    if (body) body.innerHTML = `${draft}${posted}`;
    const modal = document.getElementById('viewRequestModal');
    if (modal) {
      if (modal.parentElement !== document.body) document.body.appendChild(modal);
      modal.style.display = 'flex';
      modal.setAttribute('aria-hidden', 'false');
    }
  }

  function closeRequestSummary() {
    const modal = document.getElementById('viewRequestModal');
    if (!modal) return;
    modal.style.display = 'none';
    modal.setAttribute('aria-hidden', 'true');
  }

  function addFarmSiteRow() {
    saveCurrentFarmDraft();
    if (farmDrafts.length >= 3) {
      Swal.fire('Three farms', 'A job posting can include up to 3 farms.', 'info');
      return;
    }
    farmDrafts.push(blankFarmDraft());
    farmStepIndex = farmDrafts.length - 1;
    writeJobFormDraft(farmDrafts[farmStepIndex]);
    const modal = document.getElementById('postJobModal');
    if (modal) modal.style.display = 'flex';
    requestAnimationFrame(scrollJobPostingToTop);
  }

  function closeJobPostingModal() {
    const modal = document.getElementById('postJobModal');
    if (modal) modal.style.display = 'none';
    closeRequestSummary();
    farmStepIndex = 0;
    farmDrafts = [];
    document.getElementById('jobRequestForm')?.reset();
    state.selectedSkills = [];
    const otherWork = document.getElementById('workTypeOther');
    if (otherWork) otherWork.value = '';
    renderFarmSites();
    renderSkillTags();
  }

  function removeFarmSiteRow() {
    if (!farmDrafts.length) {
      closeJobPostingModal();
      return;
    }
    if (farmDrafts.length === 1 || farmStepIndex <= 0) {
      closeJobPostingModal();
      return;
    }
    farmDrafts.splice(farmStepIndex, 1);
    farmStepIndex = Math.max(0, Math.min(farmStepIndex - 1, farmDrafts.length - 1));
    writeJobFormDraft(farmDrafts[farmStepIndex]);
    requestAnimationFrame(scrollJobPostingToTop);
  }

  function cancelJobPostingStep() {
    if (farmStepIndex > 0) {
      removeFarmSiteRow();
      return;
    }
    closeJobPostingModal();
  }

  function handleJobFormSubmit(e) {
    e.preventDefault();
    if (postingJob) return;
    addOtherWorkType();
    saveCurrentFarmDraft();
    const clientId = getClientId();
    if (!clientId) {
      return Swal.fire(
        'Sign in required',
        'Your session is missing a client account ID. Please sign in again before posting a job.',
        'error'
      );
    }
    if (!farmDrafts.length) farmDrafts = [blankFarmDraft()];
    if (farmDrafts.length > 3) {
      return Swal.fire('Three farms', 'A job posting can include up to 3 farms.', 'warning');
    }
    for (let i = 0; i < farmDrafts.length; i += 1) {
      const draft = farmDrafts[i];
      const which = `Farm ${i + 1}`;
      if (!draft.title) return Swal.fire('Required', `Enter a job title for ${which}.`, 'warning');
      if (!draft.workType) return Swal.fire('Required', `Choose the type of work for ${which}.`, 'warning');
      if (!draft.skills.length) return Swal.fire('Required', `Choose the skills for ${which}.`, 'warning');
      if (!draft.street || !draft.city || !draft.biome) {
        return Swal.fire('Farm location', `Enter the street, city, and biome for ${which}.`, 'warning');
      }
      const farmWorkers = parseInt(draft.workersNeeded, 10);
      if (!Number.isFinite(farmWorkers) || farmWorkers < 1) {
        return Swal.fire('Workers', `Enter how many workers ${which} needs.`, 'warning');
      }
      if (!draft.startDate || !draft.endDate) {
        return Swal.fire('Required', `Choose a start date and an end date for ${which}.`, 'warning');
      }
      if (new Date(draft.endDate) < new Date(draft.startDate)) {
        return Swal.fire('Invalid dates', `The end date for ${which} must be on or after the start date.`, 'warning');
      }
      if (!draft.startTime || !draft.endTime) {
        return Swal.fire('Required', `Choose a clock-in and clock-out for ${which}.`, 'warning');
      }
      if (draft.startDate === draft.endDate && draft.endTime <= draft.startTime) {
        return Swal.fire('Invalid time', `On the same day, clock-out for ${which} must be after clock-in.`, 'warning');
      }
      const draftRate = parseRateInput(draft.hourlyRate);
      if (!Number.isFinite(draftRate) || draftRate < CLIENT_DAILY_RATE_MIN) {
        syncDailyRateUi({ seedPreferred: true });
        return Swal.fire(
          'Daily rate',
          `The posted daily rate for ${which} has to be at least ₱${CLIENT_DAILY_RATE_MIN}. Amounts below that belong in Preferred offer below minimum.`,
          'warning'
        );
      }
      const preferred = parseRateInput(draft.preferredOfferRate);
      if (String(draft.preferredOfferRate || '').trim() && (!Number.isFinite(preferred) || preferred <= 0)) {
        return Swal.fire('Preferred offer', `Enter a valid preferred offer amount for ${which}, or clear that field.`, 'warning');
      }
      if (Number.isFinite(preferred) && preferred >= CLIENT_DAILY_RATE_MIN) {
        return Swal.fire(
          'Preferred offer',
          `Preferred offer for ${which} is only for amounts below ₱${CLIENT_DAILY_RATE_MIN}. Put ₱${CLIENT_DAILY_RATE_MIN}+ in Daily rate instead.`,
          'warning'
        );
      }
      const draftYears = parseInt(draft.experienceYears, 10);
      if (!Number.isFinite(draftYears) || draftYears < 0) {
        return Swal.fire('Years of experience', `Enter the years of experience for ${which}. Use 0 if any experience is fine.`, 'warning');
      }
    }

    const primaryDraft = farmDrafts[0];
    const title = primaryDraft.title;
    const workType = primaryDraft.workType;
    const farmSites = farmDrafts.map(draftToFarmSite);
    const workerDistributionMode = document.getElementById('workerDistributionMode')?.value || 'per_farm_quota';
    const workersNeeded = farmSites.reduce((sum, site) => sum + (Number(site.workersNeeded) || 0), 0);
    let location = farmLocationLine(primaryDraft);
    const lat = null;
    const lng = null;
    const startDate = primaryDraft.startDate;
    const endDate = primaryDraft.endDate;
    const startTime = primaryDraft.startTime;
    const endTime = primaryDraft.endTime;
    const durationWeeks = deriveDurationWeeks(startDate, endDate);
    const rateRaw = parseRateInput(primaryDraft.hourlyRate);
    const preferredOfferRate = parseRateInput(primaryDraft.preferredOfferRate);
    const experienceYears = parseInt(primaryDraft.experienceYears, 10);
    const preferredNote = Number.isFinite(preferredOfferRate) && preferredOfferRate > 0 && preferredOfferRate < CLIENT_DAILY_RATE_MIN
      ? `Preferred offer below minimum: ₱${Math.round(preferredOfferRate)}/day (posted salary remains ₱${Math.round(rateRaw)}+).`
      : '';
    const combinedNotes = [primaryDraft.notes || '', preferredNote].filter(Boolean).join(' ');
    farmSites.forEach((site, index) => {
      const draft = farmDrafts[index];
      site.role = (site.skills || []).join(', ');
      const weeks = deriveDurationWeeks(draft.startDate, draft.endDate);
      site.duration = `${weeks} week${weeks === 1 ? '' : 's'}`;
      site.durationWeeks = weeks;
    });

    const payload = {
      client_id: clientId,
      clientId,
      title,
      workType,
      skills: [...primaryDraft.skills],
      farmCategory: primaryDraft.farmCategory || 'General Agriculture',
      workersNeeded,
      experienceYears,
      location,
      farms: farmSites,
      farmSites,
      workerDistributionMode,
      startDate,
      endDate,
      startTime,
      endTime,
      durationWeeks,
      hourlyRate: rateRaw,
      preferredOfferRate: Number.isFinite(preferredOfferRate) && preferredOfferRate > 0 && preferredOfferRate < CLIENT_DAILY_RATE_MIN
        ? Math.round(preferredOfferRate)
        : null,
      notes: combinedNotes,
      latitude: lat != null && !Number.isNaN(lat) ? lat : null,
      longitude: lng != null && !Number.isNaN(lng) ? lng : null,
    };
    const postingCheck = window.FarmEZPostingValidation?.validateJobPosting(payload);
    if (postingCheck && !postingCheck.ok) {
      return Swal.fire('Check the posting', postingCheck.errors[0], 'warning');
    }
    if (postingCheck?.farms?.length) {
      payload.farms = postingCheck.farms;
      payload.farmSites = postingCheck.farms;
    }

    function finishSubmit(job, matches, matchNote) {
      job.datePosted = job.datePosted || new Date().toISOString();
      state.jobs = sortJobsNewestFirst([job, ...(state.jobs || []).filter((item) => String(item.id) !== String(job.id))]);
      state.matches[job.id] = matches || [];
      state.viewingMatchJobId = job.id;
      state.activeJobId = job.id;
      state.jobPostingPage = 1;
      state.matchShowAll = false;
      state.otherAgencyQuery = '';
      persistAll();
      addActivity(`Job request "${title}" posted`, 'fa-clipboard-list');
      const N = notifyApi();
      const notifyClientId = resolveClientRecipientId();
      if (N && matches && matches.length) {
        N.notifyMatch('client', notifyClientId, 'Agencies matched', `We found top agency matches for "${title}". Review them on this job posting.`, job.id);
      }

      document.getElementById('postJobModal').style.display = 'none';
      closeRequestSummary();
      farmStepIndex = 0;
      farmDrafts = [];
      document.getElementById('jobRequestForm')?.reset();
      state.selectedSkills = [];
      const otherWork = document.getElementById('workTypeOther');
      if (otherWork) otherWork.value = '';
      renderFarmSites();
      renderSkillTags();

      if (window.clientPortalShowView) {
        state.skipRefreshOnce = true;
        window.clientPortalShowView('requests');
      }
      showRequestPane('matches');
      const postedText = matchNote
        ? `Your job request is saved. ${matchNote}`
        : 'Your job request is saved. Review the matched agencies, then select the one you want to send it to.';
      successPopup('Posted', postedText).then(() => {
        window.setTimeout(() => {
          openMatchResultsModal(job, state.matches[job.id]);
        }, 300);
      });
      renderAll();
    }

    const submitBtn = e.target?.querySelector('[type="submit"]');
    postingJob = true;
    if (submitBtn) submitBtn.disabled = true;

    (async () => {
      try {
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const Places = flowApi();
        for (let i = 0; i < farmSites.length; i += 1) {
          const site = farmSites[i];
          const siteLat = site.latitude;
          const siteLng = site.longitude;
          if (Places?.locationLooksLikeCoords?.(site.location) || (!site.location && siteLat != null && siteLng != null)) {
            const coords = Places?.coordsFromRecord?.({
              location: site.location,
              latitude: siteLat,
              longitude: siteLng,
            });
            let city = '';
            if (coords && Places?.cityForCoordinates) {
              let timer;
              try {
                city = await Promise.race([
                  Places.cityForCoordinates(coords.lat, coords.lng),
                  new Promise((resolve) => { timer = setTimeout(() => resolve(''), 4000); }),
                ]);
              } finally {
                clearTimeout(timer);
              }
            }
            site.location = city || site.location || 'Pinned city';
          }
        }
        location = farmSites[0]?.location || location || 'Negros Occidental';
        payload.location = location;
        payload.farmSites = farmSites;
        payload.latitude = farmSites[0]?.latitude ?? payload.latitude;
        payload.longitude = farmSites[0]?.longitude ?? payload.longitude;
        const display = document.getElementById('selectedCoordsDisplay');
        if (display && location) display.innerHTML = `<i class="fas fa-map-pin"></i> ${escapeHtml(location)}`;

        if (typeof farmezAPI === 'undefined' || typeof farmezAPI.createLaborRequest !== 'function') {
          throw new Error('FarmEZ API is not available. Refresh the page and try again.');
        }

        const signedInId = typeof farmezAPI.waitForAuth === 'function'
          ? await farmezAPI.waitForAuth()
          : null;
        if (!signedInId) {
          throw new Error('Your sign-in expired. Sign in again, then post the job.');
        }
        payload.client_id = signedInId;
        payload.clientId = signedInId;
        try {
          const stored = JSON.parse(localStorage.getItem('farmez_user') || '{}');
          if (stored && String(stored.id || '') !== String(signedInId)) {
            stored.id = signedInId;
            localStorage.setItem('farmez_user', JSON.stringify(stored));
          }
        } catch (e) { /* keep the signed-in id on the request */ }

        let requestId;
        try {
          requestId = await farmezAPI.createLaborRequest(payload);
        } catch (postErr) {
          const code = postErr && (postErr.code || '');
          const raw = postErr && postErr.message ? postErr.message : '';
          if (code === 'permission-denied' || /permission/i.test(raw)) {
            throw new Error('This account cannot post a job yet. Sign out, sign in again, and retry.');
          }
          if (code === 'unavailable' || /network/i.test(raw)) {
            throw new Error('Network error while posting the job. Check your connection and try again.');
          }
          throw new Error(raw || 'Could not save this job request.');
        }
        state.useDatabase = true;
        const job = {
          id: requestId,
          title,
          workType: payload.workType,
          skills: payload.skills,
          farmCategory: payload.farmCategory,
          workersNeeded: payload.workersNeeded,
          workersAssigned: 0,
          deploymentStatus: 'Not Yet Assigned',
          location,
          farms: payload.farms || payload.farmSites,
          farmSites: payload.farmSites,
          workerDistributionMode: payload.workerDistributionMode,
          startDate: payload.startDate,
          endDate: payload.endDate,
          startTime: payload.startTime,
          endTime: payload.endTime,
          durationWeeks: payload.durationWeeks,
          hourlyRate: payload.hourlyRate,
          preferredOfferRate: payload.preferredOfferRate || null,
          experienceYears: payload.experienceYears,
          notes: payload.notes,
          status: 'Matching Agencies',
          agencyId: null,
          agencyName: '—',
          datePosted: new Date().toISOString(),
          lat: payload.latitude,
          lng: payload.longitude,
          latitude: payload.latitude,
          longitude: payload.longitude,
          profile: (window.FarmEZLaborTypes && window.FarmEZLaborTypes.profileLaborSkills)
            ? window.FarmEZLaborTypes.profileLaborSkills(payload.skills)
            : null,
        };
        const localMatches = matchAgenciesForJob(job);
        job.status = localMatches.length ? 'Matched Agencies Found' : 'Matching Agencies';
        setIdleLoader(false);
        finishSubmit(job, localMatches, null);

        const Flow = flowApi();
        if (Flow?.publishMatchedFlows && Array.isArray(localMatches) && localMatches.length) {
          Flow.publishMatchedFlows(job, localMatches, getClientInfo());
        }

        if (typeof farmezAPI.matchRequestToAgencies === 'function') {
          farmezAPI.matchRequestToAgencies(
            requestId,
            (window.FarmEZMatchingConfig?.getActiveWeights?.() || farmezAPI.DEFAULT_WEIGHTS),
            (window.FarmEZMatchingConfig?.TOP_N || 10)
          ).then((dbMatches) => {
            if (!Array.isArray(dbMatches) || !dbMatches.length) return;
            const posted = state.jobs.find((item) => item.id === requestId) || job;
            // Never expand/replace the ranked list after the client already picked an agency.
            if (posted && chosenAgencyId(posted)) return;
            if (state.matchMeta?.[requestId]?.frozen) return;

            state.matches[requestId] = dbMatches.map((m) => ({
              id: m.agency_id,
              agencyId: m.agency_id,
              name: m.agency_name || 'Matched Agency',
              score: toMatchPercent(m.score),
              distanceKm: m.distance_km,
              breakdown: m.breakdown || {},
              verified: true,
              fromFirebase: true,
            }));
            state.matchMeta = state.matchMeta || {};
            state.matchMeta[requestId] = {
              ...(state.matchMeta[requestId] || {}),
              softFallback: false,
              totalRanked: state.matches[requestId].length,
              qualifyingCount: state.matches[requestId].length,
              postingWide: true,
              topWorkers: state.matchMeta[requestId]?.topWorkers || [],
              fromFirebase: true,
            };
            if (posted) {
              posted.status = 'Matched Agencies Found';
              if (Flow?.publishMatchedFlows) {
                Flow.publishMatchedFlows(posted, state.matches[requestId], getClientInfo());
              }
            }
            persistAll();
            renderAll();
            if (document.getElementById('matchResultsModal')?.style.display === 'flex' && state.viewingMatchJobId === requestId) {
              openMatchResultsModal(posted || job, state.matches[requestId]);
            }
          }).catch((matchErr) => {
            console.warn('Firebase matching fallback:', matchErr);
          });
        }

        try {
          if (typeof farmezAPI.recordUnrecognizedServices === 'function') {
            await farmezAPI.recordUnrecognizedServices(payload.skills);
          }
        } catch (recErr) {
          console.warn('Unrecognized service recording skipped:', recErr);
        }
      } catch (err) {
        setIdleLoader(false);
        Swal.fire('Error', err.message || 'Network error while posting the job', 'error');
      } finally {
        postingJob = false;
        if (submitBtn) submitBtn.disabled = false;
      }
    })();
  }

  async function refreshFromDatabase() {
    if (!getClientId()) return false;
    const ok = await loadJobsFromDatabase();
    if (ok) {
      syncJobsFromFlow();
      syncAdminJobOverrides();
    }
    return ok;
  }

  function readAgencyRoster(agencyId) {
    try {
      const raw = JSON.parse(localStorage.getItem(`farmez_agency_${agencyId}_workers`) || '[]');
      return Array.isArray(raw) ? raw : [];
    } catch (e) {
      return [];
    }
  }

  function findAgencyWorker(agencyId, workerId) {
    let best = null;
    let bestAt = '';
    let bestDirect = false;
    const consider = (worker, direct) => {
      if (!worker || String(worker.id) !== String(workerId)) return;
      const at = String(worker.statusUpdatedAt || '');
      const unavailable = /unavailable|inactive/i.test(String(worker.status || ''));
      const bestUnavailable = /unavailable|inactive/i.test(String(best?.status || ''));
      const newer = !best || at > bestAt || (at === bestAt && unavailable && !bestUnavailable) || (at === bestAt && unavailable === bestUnavailable && direct && !bestDirect);
      if (newer) {
        best = worker;
        bestAt = at;
        bestDirect = !!direct;
      }
    };
    // Only this agency's roster — scanning every farmez_agency_*_workers key leaked DEMO-W-* across accounts.
    readAgencyRoster(agencyId).forEach((worker) => consider(worker, true));
    const catalog = getAgency(agencyId);
    (Array.isArray(catalog?.crew) ? catalog.crew : []).forEach((worker) => consider(worker, false));
    return best;
  }

  function impliedRoleSkills(title) {
    const text = String(title || '').toLowerCase();
    if (!text) return [];
    const tags = (window.FarmEZLaborTypes && window.FarmEZLaborTypes.SKILL_TAGS) || [
      'Planting', 'Harvesting', 'Cropping', 'Weeding', 'Fertilizing',
    ];
    const hits = tags.filter((tag) => {
      const word = String(tag).toLowerCase();
      const stem = word.replace(/ing$/, '');
      return text.includes(word) || (stem.length > 4 && text.includes(stem));
    });
    return hits.filter((tag) => !hits.some((other) => other !== tag && other.toLowerCase().includes(String(tag).toLowerCase().replace(/ing$/, ''))));
  }

  function formatDay(value) {
    if (!value) return '—';
    const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return formatDate(value);
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function readAvailabilityBoard() {
    try {
      const board = JSON.parse(localStorage.getItem('farmez_worker_availability') || '{}');
      return board && typeof board === 'object' && !Array.isArray(board) ? board : {};
    } catch (e) {
      return {};
    }
  }

  function availabilityFromMap(map, workerId, name) {
    if (!map || typeof map !== 'object') return null;
    const direct = map[String(workerId)];
    if (direct?.status) return direct;
    const wantedId = String(workerId || '');
    const wantedName = String(name || '').trim().toLowerCase();
    return Object.values(map).find((row) => {
      if (!row || !row.status) return false;
      if (wantedId && String(row.workerId || '') === wantedId) return true;
      return wantedName && String(row.name || '').trim().toLowerCase() === wantedName;
    }) || null;
  }

  function latestAvailability(workerId, name, flow, track, worker) {
    const posted = availabilityFromMap(flow?.workerAvailability, workerId, name || worker?.fullName);
    const board = availabilityFromMap(readAvailabilityBoard(), workerId, name || worker?.fullName);
    const options = [];
    if (worker?.status) options.push({ status: worker.status, reason: worker.unavailableReason || '', at: String(worker.statusUpdatedAt || ''), explicit: 0 });
    if (track?.availability) options.push({ status: track.availability, reason: track.unavailableReason || '', at: String(track.availabilityUpdatedAt || ''), explicit: 1 });
    if (board?.status) options.push({ status: board.status, reason: board.reason || '', at: String(board.at || ''), explicit: 1 });
    if (posted?.status) options.push({ status: posted.status, reason: posted.reason || '', at: String(posted.at || ''), explicit: 1 });
    if (!options.length) return { status: '', reason: '' };
    const off = (status) => (/unavailable|inactive/i.test(String(status || '')) ? 1 : 0);
    options.sort((a, b) => {
      if (a.at !== b.at) return a.at < b.at ? -1 : 1;
      if (off(a.status) !== off(b.status)) return off(a.status) - off(b.status);
      return a.explicit - b.explicit;
    });
    return options[options.length - 1];
  }

  function workerPlace(worker, flow, job) {
    const siteNamed = String(worker?.siteName || worker?.place || '').trim();
    if (siteNamed) return siteNamed;
    const farm = cityLabel(job?.location) || cityLabel(flow?.location) || cityLabel(job?.city) || cityLabel(flow?.city);
    if (farm) return farm;
    return cityLabel(worker?.city) || cityLabel(worker?.location) || cityLabel([worker?.street, worker?.city, worker?.province].filter(Boolean).join(', '));
  }

  function placeCell(worker, flow, job) {
    const named = workerPlace(worker, flow, job);
    if (named) return escapeHtml(named);
    const Places = flowApi();
    const coords = Places?.coordsFromRecord?.(job)
      || Places?.coordsFromRecord?.(flow)
      || Places?.coordsFromRecord?.(worker)
      || Places?.coordsFromRecord?.({ location: worker?.location || flow?.location || job?.location });
    if (!coords) return '—';
    const cached = Places.peekCity?.(coords.lat, coords.lng);
    if (cached) return escapeHtml(cached);
    return `<span data-place-lat="${coords.lat}" data-place-lng="${coords.lng}">Looking up the city…</span>`;
  }

  function workersForFlow(flow) {
    const tracks = Array.isArray(flow?.deployment?.workerTracks) ? flow.deployment.workerTracks : [];
    const ids = Array.isArray(flow?.deployment?.workerIds) ? flow.deployment.workerIds : [];
    const job = state.jobs.find((item) => item.id === flow.jobId);
    const postedSkills = [...new Set([].concat(
      flow.skills || [],
      job?.skills || [],
      job?.workType ? [job.workType] : [],
      impliedRoleSkills(flow.jobTitle || job?.title)
    ).map((skill) => String(skill || '').trim()).filter(Boolean))];
    const fromDate = flow.deployment?.startDate || flow.startDate || job?.startDate || '';
    const dueDate = flow.deployment?.endDate || flow.endDate || job?.endDate || '';
    const source = tracks.length ? tracks.slice() : ids.map((id) => ({ workerId: id, name: '' }));
    readAgencyRoster(flow.agencyId).forEach((person) => {
      if (String(person?.deployment?.flowId || '') !== String(flow.id)) return;
      if (source.some((row) => String(row.workerId) === String(person.id))) return;
      source.push({
        workerId: person.id,
        name: person.fullName || person.id,
        status: person.deployment?.fieldStatus || 'Scheduled',
        note: person.deployment?.fieldNote || '',
        place: person.deployment?.place || '',
        siteId: person.deployment?.siteId || null,
        siteName: person.deployment?.siteName || '',
        progress: person.deployment?.progress,
        scheduleMark: person.deployment?.scheduleMark || '',
        dailyLog: person.deployment?.dailyLog || [],
      });
    });
    return source.map((row) => {
      const worker = findAgencyWorker(flow.agencyId, row.workerId);
      const ownSkills = [...new Set((Array.isArray(worker?.skills) ? worker.skills : []).map((skill) => String(skill).trim()).filter(Boolean))];
      const skillKey = (skill) => String(skill).trim().toLowerCase();
      const neededKeys = new Set(postedSkills.map(skillKey));
      const forJob = ownSkills.filter((skill) => neededKeys.has(skillKey(skill)));
      const otherSkills = ownSkills.filter((skill) => !neededKeys.has(skillKey(skill)));
      const skills = forJob.length ? forJob : (ownSkills.length ? ownSkills : postedSkills);
      const chosen = latestAvailability(row.workerId, row.name || worker?.fullName, flow, row, worker);
      const agencyStatus = String(chosen.status || '').toLowerCase();
      const unavailable = agencyStatus === 'unavailable' || agencyStatus === 'inactive';
      const logProgress = []
        .concat(Array.isArray(row.dailyLog) ? row.dailyLog : [], Array.isArray(worker?.deployment?.dailyLog) ? worker.deployment.dailyLog : [])
        .reduce((sum, item) => sum + (item && item.dayShare != null && item.dayShare !== '' ? Number(item.dayShare) || 0 : 0), 0);
      const directProgress = row.progress != null && row.progress !== ''
        ? row.progress
        : worker?.deployment?.progress;
      const savedProgress = Number(directProgress) > 0 ? directProgress : (logProgress > 0 ? logProgress : directProgress);
      const completed = ['job_completed', 'rated_archived'].includes(String(flow.flowStatus || ''))
        || String(flow.deployment?.status || '') === 'completed';
      const siteId = row.siteId || worker?.deployment?.siteId || '';
      const siteName = row.siteName || worker?.deployment?.siteName || '';
      const mapped = {
        id: row.workerId || worker?.id || '',
        name: row.name || worker?.fullName || row.workerId || 'Worker',
        contact: worker?.contact || worker?.phone || row.contact || row.phone || '',
        skills: skills.join(', '),
        otherSkills,
        siteId,
        siteName,
        place: row.place || worker?.deployment?.place || '',
        fromDate: worker?.deployment?.startDate || fromDate,
        dueDate: worker?.deployment?.endDate || dueDate,
        availability: unavailable ? 'Unavailable' : 'Active',
        reason: unavailable ? (chosen.reason || (agencyStatus === 'inactive' ? 'Marked inactive by the agency.' : '')) : '',
        progress: completed ? 100 : clampProgress(savedProgress),
        jobCompleted: completed,
        schedule: ['On time', 'Delayed', 'Late'].includes(row.scheduleMark) ? row.scheduleMark : (['On time', 'Delayed', 'Late'].includes(worker?.deployment?.scheduleMark) ? worker.deployment.scheduleMark : ''),
        note: row.note || worker?.deployment?.fieldNote || '',
        fieldStatus: row.status || worker?.deployment?.fieldStatus || '',
        dailyLog: (Array.isArray(row.dailyLog) && row.dailyLog.length) ? row.dailyLog : (Array.isArray(worker?.deployment?.dailyLog) ? worker.deployment.dailyLog : []),
        trackAttendance: row.attendance || '',
        trackAttendanceDate: row.attendanceDate || '',
        agencyStatus,
        workAttendance: worker?.workAttendance || worker?.deployment?.attendance || null,
      };
      mapped.location = workerPlace(mapped, flow, job);
      return mapped;
    });
  }

  function clampProgress(value) {
    const number = Math.round(Number(value));
    if (!Number.isFinite(number)) return 0;
    return Math.max(0, Math.min(100, number));
  }

  function localDateKey(date = new Date()) {
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${date.getFullYear()}-${month}-${day}`;
  }

  function normalizeAttendance(value) {
    const raw = String(value || '').trim().toLowerCase();
    if (raw === 'present') return 'present';
    if (raw === 'absent') return 'absent';
    if (raw === 'excuse' || raw === 'excused' || raw === 'late') return 'excuse';
    if (raw === 'unmarked' || raw === 'not_marked' || raw === 'not marked' || raw === 'clear' || raw === 'none') return '';
    return '';
  }

  function isClearAttendanceMark(value) {
    const raw = String(value || '').trim().toLowerCase();
    return !raw || raw === 'unmarked' || raw === 'not_marked' || raw === 'not marked' || raw === 'clear' || raw === 'none';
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

  function clampAttendanceDate(flow, value) {
    const { start, end } = jobAttendanceBounds(flow);
    let date = String(value || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) date = localDateKey();
    if (start && date < start) date = start;
    if (end && date > end) date = end;
    return date;
  }

  function defaultAttendanceDate(flow) {
    const { start, end } = jobAttendanceBounds(flow);
    const today = localDateKey();
    if (start && end) {
      if (today >= start && today <= end) return today;
      if (today < start) return start;
      return end;
    }
    return today;
  }

  function attendanceDateForFlow(flow) {
    if (!flow?.id) return localDateKey();
    if (!state.attendanceDateByFlow || typeof state.attendanceDateByFlow !== 'object') {
      state.attendanceDateByFlow = {};
    }
    const key = String(flow.id);
    const next = clampAttendanceDate(flow, state.attendanceDateByFlow[key] || defaultAttendanceDate(flow));
    state.attendanceDateByFlow[key] = next;
    return next;
  }

  function clientWorkStatus(flow, person) {
    const agencyStatus = String(person?.agencyStatus || '').toLowerCase();
    const trackBlob = `${person?.availability || ''} ${person?.fieldStatus || ''} ${person?.reason || ''}`.toLowerCase();
    if (agencyStatus === 'inactive') return 'Inactive';
    if (agencyStatus === 'unavailable' || /unavailable|called away|called-away/.test(trackBlob)) return 'Unavailable';
    const flowStatus = String(flow?.flowStatus || '');
    const trackDone = String(person?.fieldStatus || '').toLowerCase() === 'finished'
      || String(person?.availability || '').toLowerCase() === 'completed';
    if (['job_completed', 'rated_archived'].includes(flowStatus) || String(flow?.deployment?.status || '') === 'completed' || trackDone || person?.jobCompleted) return 'Completed';
    if (flowStatus === 'job_in_progress' || flowStatus === 'extension_pending') return 'In progress';
    const ids = flow?.deployment?.workerIds || [];
    const tracks = flow?.deployment?.workerTracks || [];
    const hasCrew = ids.length > 0 || tracks.length > 0 || !!person?.id;
    const deployStatus = String(flow?.deployment?.status || '').toLowerCase();
    if (hasCrew && (
      flowStatus === 'workers_deployed'
      || flowStatus === 'agreement_confirmed'
      || flowStatus === 'agency_approved'
      || ['deployed', 'in_progress', 'scheduled'].includes(deployStatus)
    )) return 'Deployed';
    if (hasCrew) return 'Deployed';
    return 'Pending';
  }

  function clientAttendance(person, date) {
    const day = String(date || localDateKey()).slice(0, 10);
    const savedStamp = person?.workAttendance;
    if (savedStamp && savedStamp.date === day) {
      const mark = normalizeAttendance(savedStamp.mark);
      if (mark) return mark;
    }
    const logs = Array.isArray(person?.dailyLog) ? person.dailyLog : [];
    const entry = logs.find((item) => item && item.date === day);
    const fromLog = normalizeAttendance(entry?.attendance);
    if (fromLog) return fromLog;
    if (person?.trackAttendanceDate === day) {
      const mark = normalizeAttendance(person.trackAttendance);
      if (mark) return mark;
    }
    return '';
  }

  function workPill(label) {
    const key = String(label || 'pending').toLowerCase().replace(/\s+/g, '-');
    return `<span class="work-pill work-pill-${key}">${escapeHtml(label)}</span>`;
  }

  function attendancePill(mark) {
    if (!mark) return '<span class="work-note">Not marked</span>';
    return `<span class="work-pill attend-${mark}">${escapeHtml(attendanceLabel(mark))}</span>`;
  }

  function upsertDailyLog(existing, entry) {
    const list = Array.isArray(existing) ? existing.slice() : [];
    const date = String(entry?.date || '');
    if (!date) return list;
    const idx = list.findIndex((item) => item && item.date === date);
    if (isClearAttendanceMark(entry?.attendance)) {
      if (idx >= 0) list.splice(idx, 1);
      return list.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    }
    if (idx >= 0) list[idx] = { ...list[idx], ...entry };
    else list.push(entry);
    return list.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  }

  function attendanceSwitch(flowId, workerId, mark, name, date) {
    const fid = escapeHtml(flowId || '');
    const id = escapeHtml(workerId || '');
    const day = escapeHtml(date || '');
    const who = escapeHtml(name || 'this worker');
    const current = mark || 'unmarked';
    const options = [
      { value: 'present', label: 'Present' },
      { value: 'absent', label: 'Absent' },
      { value: 'excuse', label: 'Excuse' },
      { value: 'unmarked', label: 'Not marked' },
    ];
    return `<div class="attendance-switch" role="group" aria-label="Attendance for ${who} on ${day}">${options.map((option) => `<button type="button" class="attendance-choice${current === option.value ? ' is-on' : ''}${option.value === 'unmarked' ? ' is-unmarked' : ''}" data-action="set-attendance" data-flow-id="${fid}" data-worker-id="${id}" data-date="${day}" data-mark="${option.value}">${option.label}</button>`).join('')}</div>`;
  }

  function attendanceDateBarHtml(flow) {
    const bounds = jobAttendanceBounds(flow);
    const selected = attendanceDateForFlow(flow);
    const minAttr = bounds.start ? ` min="${escapeHtml(bounds.start)}"` : '';
    const maxAttr = bounds.end ? ` max="${escapeHtml(bounds.end)}"` : '';
    const rangeText = bounds.start
      ? `${formatDay(bounds.start)} – ${formatDay(bounds.end || bounds.start)}`
      : 'job dates';
    return `<div class="attendance-date-bar">
      <label>Attendance date
        <input type="date" data-action="attendance-date" data-flow-id="${escapeHtml(flow.id)}"${minAttr}${maxAttr} value="${escapeHtml(selected)}">
      </label>
      <p class="attendance-date-hint">Mark Present, Absent, Excuse, or Not marked for the selected date. Allowed range: ${escapeHtml(rangeText)}.</p>
    </div>`;
  }

  function setClientAttendance(flowId, workerId, mark, dateValue) {
    const Flow = flowApi();
    const flow = Flow?.getFlowById(flowId);
    const clearing = isClearAttendanceMark(mark);
    const normalized = clearing ? '' : normalizeAttendance(mark);
    const wid = String(workerId || '').trim();
    if (!flow) {
      Swal.fire('Could not save', 'This job could not be opened. Refresh and try again.', 'warning');
      return false;
    }
    if (!wid || (!clearing && !normalized)) {
      Swal.fire('Could not save', 'Pick Present, Absent, Excuse, or Not marked for a worker.', 'warning');
      return false;
    }
    if (!flow.deployment || typeof flow.deployment !== 'object') {
      flow.deployment = {
        workersAssigned: 0,
        workerIds: [],
        workerTracks: [],
        startDate: flow.startDate || '',
        endDate: flow.endDate || '',
        status: 'deployed',
      };
    }
    if (!Array.isArray(flow.deployment.workerIds)) flow.deployment.workerIds = [];
    if (!Array.isArray(flow.deployment.workerTracks)) flow.deployment.workerTracks = [];
    if (!flow.deployment.workerIds.some((id) => String(id) === wid)) {
      flow.deployment.workerIds.push(wid);
    }
    const day = clampAttendanceDate(flow, dateValue || attendanceDateForFlow(flow));
    if (!state.attendanceDateByFlow || typeof state.attendanceDateByFlow !== 'object') {
      state.attendanceDateByFlow = {};
    }
    state.attendanceDateByFlow[String(flow.id)] = day;
    let row = flow.deployment.workerTracks.find((item) => String(item.workerId) === wid);
    const people = workersForFlow(flow);
    const person = people.find((item) => String(item.id) === wid);
    if (!row) {
      row = {
        workerId: wid,
        name: person?.name || wid,
        status: person?.fieldStatus || 'Scheduled',
        note: '',
        place: person?.place || '',
        progress: Number(person?.progress) || 0,
        dailyLog: Array.isArray(person?.dailyLog) ? person.dailyLog.slice() : [],
        attendance: '',
        attendanceDate: '',
      };
      flow.deployment.workerTracks.push(row);
    }
    row.dailyLog = upsertDailyLog(row.dailyLog, {
      date: day,
      attendance: normalized,
      place: row.place || '',
      note: row.note || '',
      at: new Date().toISOString(),
      by: 'client',
    });
    if (clearing) {
      const next = (row.dailyLog || []).find((item) => normalizeAttendance(item?.attendance));
      row.attendance = next ? normalizeAttendance(next.attendance) : '';
      row.attendanceDate = next ? String(next.date || '') : '';
    } else {
      row.attendance = normalized;
      row.attendanceDate = day;
    }
    flow.deployment.workersAssigned = flow.deployment.workerIds.length;
    if (typeof Flow.upsertFlow === 'function') Flow.upsertFlow(flow);
    else if (typeof Flow.save === 'function') {
      const all = Flow.load?.() || [];
      const idx = all.findIndex((item) => String(item.id) === String(flow.id));
      if (idx >= 0) all[idx] = flow;
      else all.unshift(flow);
      Flow.save(all);
    }
    const N = notifyApi();
    if (N) {
      N.notifyJob(
        'agency',
        flow.agencyId,
        'Attendance updated',
        `${getClientInfo().name || 'Client'} marked ${row.name || 'a worker'} as ${attendanceLabel(normalized)} for ${day} on "${flow.jobTitle || 'the job'}".`,
        flow.jobId
      );
    }
    const mount = document.getElementById('matchedCrewList');
    if (mount) mount.removeAttribute('data-crew');
    renderMatchedCrew();
    return true;
  }

  function clientDeploymentSummary() {
    const Flow = flowApi();
    const client = getClientInfo();
    const flows = Flow?.getFlowsForClient ? Flow.getFlowsForClient(client.id, client.name) : [];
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
    const counts = clientDeploymentSummary();
    document.querySelectorAll('[data-deploy-count="deployed"]').forEach((el) => { el.textContent = String(counts.deployed); });
    document.querySelectorAll('[data-deploy-count="active"]').forEach((el) => { el.textContent = String(counts.active); });
    document.querySelectorAll('[data-deploy-count="completed"]').forEach((el) => { el.textContent = String(counts.completed); });
  }

  function flowIsUnderContract(flow) {
    const Flow = flowApi();
    if (!flow?.agencyId || !Flow) return false;
    if (flow.contract) return true;
    if ((state.contracts || []).some((row) => String(row.jobId) === String(flow.jobId) && String(row.agencyId) === String(flow.agencyId))) return true;
    return [
      Flow.FLOW.CONTRACT_PENDING,
      Flow.FLOW.REVISION_REQUESTED,
      Flow.FLOW.AGREEMENT_CONFIRMED,
      Flow.FLOW.WORKERS_DEPLOYED,
      Flow.FLOW.JOB_IN_PROGRESS,
      Flow.FLOW.JOB_COMPLETED,
      Flow.FLOW.RATED_ARCHIVED,
      Flow.FLOW.EXTENSION_PENDING,
      'workers-deployed',
    ].includes(flow.flowStatus);
  }

  function displayContact(value) {
    let digits = String(value || '').replace(/\D/g, '');
    if (digits.startsWith('63')) digits = digits.slice(2);
    if (digits.startsWith('0')) digits = digits.slice(1);
    digits = digits.slice(0, 10);
    if (digits.length !== 10) return '—';
    return `+63 ${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`;
  }

  function crewCanMarkAttendance(flow, status) {
    if (!flow?.id || !status) return false;
    if (['Completed', 'Inactive'].includes(status)) return false;
    return true;
  }

  function crewRowHtml(flow, job, worker, attendanceDate) {
    const status = clientWorkStatus(flow, worker);
    const day = attendanceDate || attendanceDateForFlow(flow);
    const mark = clientAttendance(worker, day);
    const canMark = crewCanMarkAttendance(flow, status) && !!worker?.id;
    const note = String(worker.note || worker.reason || '').trim();
    const noteHtml = note && !/^\d+\s*%/.test(note) ? `<p class="work-note">${escapeHtml(note)}</p>` : '';
    const farmLabel = worker.siteName || worker.place || workerPlace(worker, flow, job) || '—';
    const attendanceHtml = canMark
      ? `<div class="attendance-row"><span>${escapeHtml(formatDay(day))}</span>${attendanceSwitch(flow.id, worker.id, mark, worker.name, day)}</div>${noteHtml}`
      : `${attendancePill(mark)}${noteHtml}`;
    return `<tr>
      <td>${escapeHtml(worker.name)}</td>
      <td>${escapeHtml(displayContact(worker.contact))}</td>
      <td>${escapeHtml(worker.id || '—')}</td>
      <td class="crew-skills"><span class="crew-skill-line">${escapeHtml(worker.skills || '—')}</span>${worker.otherSkills.length ? `<button type="button" class="btn-outline-sm btn-icon" data-action="worker-skills" data-name="${escapeHtml(worker.name)}" data-skills="${encodeURIComponent(worker.otherSkills.join('|'))}" title="Other skills" aria-label="Other skills"><i class="fas fa-ellipsis-h" aria-hidden="true"></i></button>` : ''}</td>
      <td>${escapeHtml(farmLabel)}</td>
      <td>${placeCell(worker, flow, job)}</td>
      <td>${worker.progress}%</td>
      <td>${escapeHtml(formatDay(worker.fromDate))}</td>
      <td>${escapeHtml(formatDay(worker.dueDate))}</td>
      <td>${escapeHtml(formatClock(flow.startTime) || '—')}</td>
      <td>${escapeHtml(formatClock(flow.endTime) || '—')}</td>
      <td>${workPill(status)}</td>
      <td>${attendanceHtml}</td>
    </tr>`;
  }

  function crewGroupsByFarm(flow, people) {
    const sites = (Array.isArray(flow.farms) && flow.farms.length ? flow.farms : flow.farmSites) || [];
    if (!sites.length) return [{ title: 'Assigned workers', meta: '', people }];
    const used = new Set();
    const groups = sites.map((site) => {
      const members = people.filter((worker) => {
        const hit = (worker.siteId && String(worker.siteId) === String(site.id))
          || (worker.siteName && worker.siteName === site.name);
        if (hit) used.add(String(worker.id));
        return hit;
      });
      return {
        title: site.name || 'Farm',
        meta: [site.location, members.length ? `${members.length} deployed` : 'No workers yet'].filter(Boolean).join(' · '),
        people: members,
      };
    });
    const rest = people.filter((worker) => !used.has(String(worker.id)));
    if (rest.length) groups.push({ title: 'Assigned workers', meta: '', people: rest });
    return groups;
  }

  function sortFlowsNewestFirst(flows) {
    return [...(flows || [])].sort((a, b) => {
      const ta = new Date(a?.updatedAt || a?.createdAt || a?.deployment?.updatedAt || a?.startDate || 0).getTime();
      const tb = new Date(b?.updatedAt || b?.createdAt || b?.deployment?.updatedAt || b?.startDate || 0).getTime();
      if (Number.isFinite(tb) && Number.isFinite(ta) && tb !== ta) return tb - ta;
      return String(b?.id || '').localeCompare(String(a?.id || ''));
    });
  }

  function renderMatchedCrew() {
    const mount = document.getElementById('matchedCrewList');
    if (!mount) return;
    const Flow = flowApi();
    const client = getClientInfo();
    const flows = Flow
      ? sortFlowsNewestFirst(Flow.getFlowsForClient(client.id, client.name).filter(flowIsUnderContract))
      : [];
    const overviewMount = document.getElementById('jobProgressOverview');
    if (overviewMount) {
      overviewMount.innerHTML = flows.length
        ? `<p class="job-progress-overview-note">Progress boards below show per-farm fill and recent agency updates for each contracted job.</p>`
        : '';
      overviewMount.hidden = !flows.length;
    }
    const html = !flows.length
      ? '<p class="empty-note">Workers appear here after you have a contract with an agency.</p>'
      : flows.map((flow) => {
      const job = state.jobs.find((item) => item.id === flow.jobId) || {
        id: flow.jobId,
        agencyId: flow.agencyId,
        title: flow.jobTitle,
        agencyName: flow.agencyName,
        farmSites: flow.farmSites || [],
        deploymentDetails: {
          siteAssignments: flow.deployment?.siteAssignments || [],
          workerTracks: flow.deployment?.workerTracks || [],
          farmSites: flow.farmSites || [],
        },
      };
      const people = workersForFlow(flow);
      const payButton = crewPayButton(flow, job, people.length > 0);
      const canComplete = ['workers_deployed', 'job_in_progress'].includes(String(flow.flowStatus || ''));
      const completeButton = canComplete
        ? `<button type="button" class="btn-outline-sm" data-action="mark-job-complete" data-flow-id="${escapeHtml(flow.id)}">Mark completed</button>`
        : '';
      const attendanceDate = attendanceDateForFlow(flow);
      const groups = crewGroupsByFarm(flow, people);
      const tables = groups.map((group) => {
        const body = group.people.length
          ? group.people.map((worker) => crewRowHtml(flow, job, worker, attendanceDate)).join('')
          : `<tr><td colspan="13">No workers assigned to ${escapeHtml(group.title)} yet.</td></tr>`;
        return `<h4 style="margin:0 18px 8px;color:#0f4b2b;">${escapeHtml(group.title)}${group.meta ? ` <span style="font-weight:500;color:#6f9a7c;font-size:13px;">${escapeHtml(group.meta)}</span>` : ''}</h4>
          <div class="jobs-table-wrap" style="margin-bottom:14px;"><table class="jobs-table crew-table"><thead><tr><th>Worker</th><th>Contact</th><th>ID</th><th>Skills</th><th>Farm</th><th>Location</th><th>Progress</th><th>From</th><th>To</th><th>Clock in</th><th>Clock out</th><th>Work status</th><th>Attendance</th></tr></thead><tbody>${body}</tbody></table></div>`;
      }).join('');
      const rawLabel = Flow.getClientLabel ? Flow.getClientLabel(flow.flowStatus) : (flow.flowStatus || '');
      const label = rawLabel === flow.flowStatus
        ? String(flow.flowStatus || '').replace(/[_-]+/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase())
        : rawLabel;
      return `<div class="chart-card" style="padding:0;overflow:hidden;margin-bottom:16px;">
        <div style="padding:16px 18px 0;display:flex;justify-content:space-between;gap:12px;align-items:flex-start;flex-wrap:wrap;">
          <div>
            <h3 style="color:#0f4b2b;margin:0;">${escapeHtml(flow.agencyName || 'Agency')}</h3>
            <p style="font-size:13px;color:#6f9a7c;margin:4px 0 12px;">${escapeHtml(flow.jobTitle || 'Job')} · ${escapeHtml(label)}</p>
          </div>
          <div style="display:flex;gap:8px;margin:0 0 12px;flex-wrap:wrap;">${completeButton}${payButton || ''}</div>
        </div>
        <div style="padding:0 18px 12px;">${farmProgressBoardHtml(flow, job, { activityLimit: 3 })}</div>
        ${people.length ? attendanceDateBarHtml(flow) : ''}
        ${tables}
      </div>`;
    }).join('');
    if (mount.getAttribute('data-crew') === html) return;
    mount.setAttribute('data-crew', html);
    mount.innerHTML = html;
    fillCityLabels(mount);
    paintDeploymentSummary();
  }

  function renderMyAgencies() {
    const mount = document.getElementById('myAgenciesMount');
    const loading = document.getElementById('myAgenciesLoading');
    const error = document.getElementById('myAgenciesError');
    if (!mount) return;
    if (loading) loading.hidden = true;
    if (error) error.hidden = true;
    try {
      const Flow = flowApi();
      const Partnerships = window.FarmEZPartnerships;
      if (!Flow || !Partnerships) throw new Error('unavailable');
      const client = getClientInfo();
      const flows = Flow.getFlowsForClient(client.id, client.name);
      const agencies = {};
      getAgencyCatalog().forEach((agency) => {
        const card = normalizeAgencyCard(agency) || agency;
        if (!card || !card.id) return;
        agencies[String(card.id)] = {
          ...agency,
          ...card,
          phone: agency.phone || agency.contact_number || agency.contact || '',
          email: agency.email || '',
          repName: agency.repName || agency.contactPerson || agency.contact_person || '',
        };
      });
      const cards = Partnerships.partnershipsForClient(flows, agencies, client.id);
      const tab = state.myAgencyTab === 'completed' ? 'completed' : 'active';
      document.querySelectorAll('#myAgenciesTabs [data-tab]').forEach((button) => {
        button.classList.toggle('btn-primary-sm', button.dataset.tab === tab);
        button.classList.toggle('btn-outline-sm', button.dataset.tab !== tab);
      });
      if (state.myAgencyDetailId) {
        const detail = cards.find((card) => card.agencyId === state.myAgencyDetailId);
        if (!detail) {
          state.myAgencyDetailId = '';
        } else {
          mount.innerHTML = partnershipDetailHtml(detail, client);
          return;
        }
      }
      const visible = cards.filter((card) => card.tab === tab);
      if (!cards.length) {
        mount.innerHTML = '<p class="partner-note">No agencies yet. Post a job to get started.</p>';
        return;
      }
      if (!visible.length) {
        mount.innerHTML = `<p class="partner-note">${tab === 'completed' ? 'No completed partnerships yet.' : 'No active partnerships yet.'}</p>`;
        return;
      }
      mount.innerHTML = `<div class="partner-grid">${visible.map((card) => partnershipCardHtml(card)).join('')}</div>`;
    } catch (err) {
      mount.innerHTML = '';
      if (error) {
        error.hidden = false;
        error.textContent = 'Partnered agencies could not be loaded.';
      }
    }
  }

  function partnershipCardHtml(card) {
    const start = card.partnershipStart ? formatDay(card.partnershipStart) : '—';
    return `<button type="button" class="partner-card" data-action="open-agency" data-agency-id="${escapeHtml(card.agencyId)}">
      <span class="partner-badge">${escapeHtml(card.badge || '')}</span>
      <h3>${escapeHtml(card.name)}</h3>
      ${card.contact ? `<p>${escapeHtml(card.contact)}</p>` : ''}
      ${card.phone ? `<p>${escapeHtml(card.phone)}</p>` : ''}
      ${card.email ? `<p>${escapeHtml(card.email)}</p>` : ''}
      ${card.serviceArea ? `<p>${escapeHtml(card.serviceArea)}</p>` : ''}
      <p>Partner since ${escapeHtml(start)}</p>
      <p>${card.postings.length} linked posting${card.postings.length === 1 ? '' : 's'}</p>
    </button>`;
  }

  function partnershipDetailHtml(card, client) {
    const postings = card.postings.map((posting) => {
      const farms = (posting.farms || []).map((farm) => `<li>${escapeHtml(farm.name)} · ${escapeHtml(farm.location || 'Location not listed')} · ${farm.deployedWorkers} deployed</li>`).join('');
      const contract = posting.hasContract
        ? `<button type="button" class="btn-outline-sm" data-action="view-partnership-contract" data-flow-id="${escapeHtml(posting.flowId)}">View contract</button>`
        : '';
      return `<article class="partner-card" style="cursor:default;margin-bottom:12px;">
        <span class="partner-badge">${escapeHtml(posting.badge || '')}</span>
        <h3>${escapeHtml(posting.title)}</h3>
        <ul style="margin:8px 0;padding-left:18px;">${farms || '<li>No farms listed</li>'}</ul>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn-outline-sm" data-action="goto-crew">Assigned Workers</button>
          ${contract}
        </div>
      </article>`;
    }).join('');
    return `<button type="button" class="btn-outline-sm" data-action="close-agency" style="margin-bottom:12px;">Back</button>
      <div class="partner-card" style="cursor:default;margin-bottom:14px;">
        <span class="partner-badge">${escapeHtml(card.badge || '')}</span>
        <h3>${escapeHtml(card.name)}</h3>
        ${card.contact ? `<p>Contact: ${escapeHtml(card.contact)}</p>` : ''}
        ${card.phone ? `<p>Phone: ${escapeHtml(card.phone)}</p>` : ''}
        ${card.email ? `<p>Email: ${escapeHtml(card.email)}</p>` : ''}
        ${card.serviceArea ? `<p>Service area: ${escapeHtml(card.serviceArea)}</p>` : ''}
        <p>Partnership start: ${escapeHtml(card.partnershipStart ? formatDay(card.partnershipStart) : '—')}</p>
      </div>
      <h3 style="color:#0f4b2b;margin:0 0 10px;">History</h3>
      ${postings}
      <p class="partner-note" hidden>${escapeHtml(client.id || '')}</p>`;
  }

  function openPartnershipContract(flowId) {
    const Flow = flowApi();
    const flow = Flow?.getFlowById(flowId);
    const client = getClientInfo();
    const allowed = window.FarmEZPartnerships?.canViewContract(flow, { id: client.id, role: 'client' });
    if (!flow || !allowed || !window.FarmEZPartnerships.contractFileExists(flow)) {
      Swal.fire('Not available', 'Only the owning client and the assigned agency can open a contract that is on file.', 'warning');
      return;
    }
    const file = flow.contract?.fileData ? flow.contract : { fileData: flow.contractFileUrl, fileName: flow.contract?.fileName || 'contract' };
    if (!Flow.downloadContractFile(file)) {
      const url = flow.contractFileUrl || flow.contract?.fileUrl;
      if (url) window.open(url, '_blank', 'noopener');
    }
  }

  function renderAll() {
    syncJobsFromFlow();
    renderMyAgencies();
    renderRecommendedAgencies();
    renderActiveJobsTable();
    renderRequestsView();
    renderMatchedView();
    renderMatchedCrew();
    renderContractsView();
    renderAgreementsInPlace();
    renderRecentActivity();
    renderMessagesView();
    renderAnalytics();
    renderDashboardTrendChart();
    updateKpis();
    applyRequestPane();
  }

  function bindGlobalActions() {
    document.getElementById('workTypePicker')?.addEventListener('change', (e) => {
      if (e.target.id !== 'workTypeSelect') return;
      const job = e.target.value;
      if (!job || state.selectedSkills.includes(job)) return;
      state.selectedSkills.push(job);
      renderSkillTags();
    });
    document.getElementById('workTypePicker')?.addEventListener('click', (e) => {
      const button = e.target.closest('[data-remove-work]');
      if (!button) return;
      state.selectedSkills = state.selectedSkills.filter((skill) => skill !== button.dataset.removeWork);
      renderSkillTags();
    });
    document.getElementById('clientWorkType')?.addEventListener('change', (e) => {
      applySkillsForWorkType(e.target.value || '');
    });
    document.getElementById('addWorkTypeOther')?.addEventListener('click', addOtherWorkType);
    document.getElementById('workTypeOther')?.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      addOtherWorkType();
    });
    document.getElementById('addFarmSiteBtn')?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      addFarmSiteRow();
    });
    document.getElementById('previousFarmBtn')?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      showFarmStep(farmStepIndex - 1);
    });
    document.getElementById('cancelFarmBtn')?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      cancelJobPostingStep();
    });
    document.getElementById('viewRequestBtn')?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openRequestSummary();
    });
    document.getElementById('viewFarmRequestBtn')?.addEventListener('click', openRequestSummary);
    document.getElementById('closeViewRequestBtn')?.addEventListener('click', closeRequestSummary);
    document.getElementById('viewRequestModal')?.addEventListener('click', (e) => {
      if (e.target.id === 'viewRequestModal') closeRequestSummary();
    });
    document.getElementById('farmStepModal')?.addEventListener('click', (e) => {
      const removeBtn = e.target.closest('[data-remove-farm]');
      if (removeBtn) {
        e.preventDefault();
        removeFarmSiteRow(removeBtn.getAttribute('data-remove-farm'));
        return;
      }
      if (e.target.id === 'farmStepModal') showFarmStep(farmStepIndex - 1);
    });
    document.getElementById('jobRequestForm')?.addEventListener('click', (e) => {
      const removeBtn = e.target.closest('[data-remove-farm]');
      if (!removeBtn) return;
      e.preventDefault();
      removeFarmSiteRow(removeBtn.getAttribute('data-remove-farm'));
    });
    document.getElementById('jobRequestForm')?.addEventListener('input', (e) => {
      if (e.target.matches('.farm-site-name, .farm-site-location, .farm-site-workers')) {
        syncFarmSitesLegacyFields();
      }
      if (e.target?.id === 'hourlyRate' || e.target?.id === 'preferredOfferRate') {
        syncDailyRateUi({ seedPreferred: e.target.id === 'hourlyRate' });
        saveCurrentFarmDraft();
      }
    });
    document.getElementById('hourlyRate')?.addEventListener('blur', () => {
      const status = syncDailyRateUi({ seedPreferred: true });
      if (status.belowMin) {
        saveCurrentFarmDraft();
      }
    });
    document.getElementById('farmStepModal')?.addEventListener('input', (e) => {
      if (e.target.matches('.farm-site-name, .farm-site-location, .farm-site-workers')) {
        syncFarmSitesLegacyFields();
      }
    });
    renderFarmSites();
    document.getElementById('payBackBtn')?.addEventListener('click', () => {
      if (!payDraft || payDraft.step <= 1 || payDraft.step === 3) {
        closeClientPayment();
        return;
      }
      payDraft.step = 1;
      renderClientPayment();
    });
    document.getElementById('payContinueBtn')?.addEventListener('click', () => {
      if (!payDraft) return;
      if (payDraft.step === 1) submitClientPayment();
    });
    document.getElementById('payCancelBtn')?.addEventListener('click', closeClientPayment);
    document.getElementById('paySubmitBtn')?.addEventListener('click', submitClientPayment);
    document.getElementById('payDoneBtn')?.addEventListener('click', closeClientPayment);
    document.getElementById('settleLater')?.addEventListener('click', closeSettlement);
    document.getElementById('settleClose')?.addEventListener('click', closeSettlement);
    document.getElementById('settleDone')?.addEventListener('click', closeSettlement);
    document.getElementById('settleContinue')?.addEventListener('click', () => {
      if (!settleDraft) return;
      settleDraft.step = 2;
      showSettlePayError('');
      renderSettlement();
    });
    document.getElementById('settleBack')?.addEventListener('click', () => {
      if (!settleDraft) return;
      settleDraft.step = 1;
      showSettlePayError('');
      renderSettlement();
    });
    document.getElementById('settlePay')?.addEventListener('click', () => {
      if (!settleDraft?.flow) return;
      try {
        flowApi()?.acknowledgePaymentVisit?.(settleDraft.flow);
      } catch (err) {
        showSettlePayError(err.message || 'Could not save this step.');
      }
      settleDraft.step = 3;
      renderSettlement();
    });
    document.getElementById('settleCancelProof')?.addEventListener('click', () => {
      cancelSettlementProof();
    });
    document.getElementById('settleProofFile')?.addEventListener('change', (e) => {
      const name = document.getElementById('settleProofFileName');
      const file = e.target?.files?.[0];
      if (name) name.textContent = file?.name || 'No file chosen';
      showSettlePayError('');
    });
    document.getElementById('settleReceiptBtn')?.addEventListener('click', () => {
      if (!settleDraft) return;
      if (!settleDraft.flow?.settlement?.receipt) return;
      settleDraft.step = 4;
      renderSettlement();
    });
    document.getElementById('settleInvoiceBack')?.addEventListener('click', () => {
      if (!settleDraft) return;
      settleDraft.step = 3;
      renderSettlement();
    });
    document.getElementById('settleInvoiceDone')?.addEventListener('click', closeSettlement);
    document.getElementById('settleMethods')?.addEventListener('click', (e) => {
      const button = e.target.closest('[data-settle-method]');
      if (!button || !settleDraft) return;
      settleDraft.method = button.dataset.settleMethod;
      showSettlePayError('');
      renderSettlement();
    });
    document.getElementById('settlePayModal')?.addEventListener('click', (e) => {
      if (e.target.id === 'settlePayModal') closeSettlement();
    });
    document.getElementById('payMethodList')?.addEventListener('click', (e) => {
      const button = e.target.closest('[data-pay-method]');
      if (!button || !payDraft) return;
      payDraft.method = button.dataset.payMethod;
      renderPayMethods();
    });
    document.getElementById('clientPayModal')?.addEventListener('click', (e) => {
      if (e.target.id === 'clientPayModal') closeClientPayment();
    });
    document.getElementById('closeJobDetailModal')?.addEventListener('click', closeJobDetail);
    document.getElementById('jobDetailModal')?.addEventListener('click', (e) => {
      if (e.target.id === 'jobDetailModal') closeJobDetail();
    });
    document.getElementById('closeMatchResultsBtn')?.addEventListener('click', closeMatchResultsModal);
    document.getElementById('matchResultsDoneBtn')?.addEventListener('click', closeMatchResultsModal);
    document.getElementById('matchViewAllBtn')?.addEventListener('click', () => {
      const job = state.jobs.find((j) => j.id === state.viewingMatchJobId);
      if (job) openCompareAgencies(job);
    });
    document.getElementById('closeCompareAgenciesBtn')?.addEventListener('click', closeCompareAgencies);
    document.getElementById('compareAgenciesModal')?.addEventListener('click', (e) => {
      if (e.target.id === 'compareAgenciesModal') closeCompareAgencies();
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
    document.getElementById('closeAgencyComparisonBtn')?.addEventListener('click', closeAgencyComparison);
    document.getElementById('agencyComparisonModal')?.addEventListener('click', (e) => {
      if (e.target.id === 'agencyComparisonModal') closeAgencyComparison();
    });
    document.getElementById('closeRateAgencyBtn')?.addEventListener('click', closeRateAgency);
    document.getElementById('rateCancelBtn')?.addEventListener('click', closeRateAgency);
    document.getElementById('rateSubmitBtn')?.addEventListener('click', () => { submitRateAgency(); });
    document.getElementById('rateAgencyModal')?.addEventListener('click', (e) => {
      if (e.target.id === 'rateAgencyModal') closeRateAgency();
    });
    document.getElementById('rateStars')?.addEventListener('click', (e) => {
      if (rateDraft?.locked) return;
      const star = e.target.closest('[data-star]');
      if (!star) return;
      paintRateStars(Number(star.getAttribute('data-star')));
      const error = document.getElementById('rateError');
      if (error) error.hidden = true;
    });
    document.getElementById('matchResultsGoMatchedBtn')?.addEventListener('click', () => {
      closeMatchResultsModal();
      const job = state.jobs.find((j) => j.id === state.viewingMatchJobId);
      if (window.clientPortalShowView) window.clientPortalShowView('requests');
      if (job) openMatchResultsModal(job, state.matches[job.id] || []);
    });
    document.getElementById('matchResultsModal')?.addEventListener('click', (e) => {
      if (e.target.id === 'matchResultsModal') closeMatchResultsModal();
    });

    document.getElementById('anRangePreset')?.addEventListener('change', () => {
      const custom = document.getElementById('anRangeCustomWrap');
      if (custom) custom.style.display = document.getElementById('anRangePreset').value === 'custom' ? 'flex' : 'none';
      renderAnalytics();
    });
    document.getElementById('dashTrendPreset')?.addEventListener('change', () => {
      const custom = document.getElementById('dashTrendCustomWrap');
      if (custom) custom.style.display = document.getElementById('dashTrendPreset').value === 'custom' ? 'flex' : 'none';
      renderDashboardTrendChart();
    });
    document.getElementById('dashTrendFrom')?.addEventListener('change', renderDashboardTrendChart);
    document.getElementById('dashTrendTo')?.addEventListener('change', renderDashboardTrendChart);
    document.getElementById('anRangeFrom')?.addEventListener('change', renderAnalytics);
    document.getElementById('anRangeTo')?.addEventListener('change', renderAnalytics);
    const readJobPostingFilter = () => {
      state.jobPostingFilter = {
        search: document.getElementById('jobFilterSearch')?.value || '',
        status: document.getElementById('jobFilterStatus')?.value || '',
        from: document.getElementById('jobFilterFrom')?.value || '',
        to: document.getElementById('jobFilterTo')?.value || '',
      };
      state.jobPostingPage = 1;
      renderRequestsView();
    };
    ['jobFilterSearch', 'jobFilterFrom', 'jobFilterTo'].forEach((id) => {
      document.getElementById(id)?.addEventListener('input', readJobPostingFilter);
      document.getElementById(id)?.addEventListener('change', readJobPostingFilter);
    });
    document.getElementById('requestSectionTabs')?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-request-pane]');
      if (!btn) return;
      showRequestPane(btn.dataset.requestPane);
    });
    document.getElementById('postingStatusTabs')?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-posting-tab]');
      if (!btn) return;
      event.preventDefault();
      event.stopPropagation();
      state.postingStatusTab = btn.dataset.postingTab || 'all';
      state.jobPostingPage = 1;
      applyRequestPane();
      renderRequestsView();
    });
    document.getElementById('requestPostingsPane')?.addEventListener('click', (event) => {
      const pageBtn = event.target.closest('[data-job-page]');
      if (!pageBtn || pageBtn.disabled) return;
      event.preventDefault();
      event.stopPropagation();
      const raw = pageBtn.dataset.jobPage;
      const current = Number(state.jobPostingPage) || 1;
      if (raw === 'prev') state.jobPostingPage = Math.max(1, current - 1);
      else if (raw === 'next') state.jobPostingPage = current + 1;
      else state.jobPostingPage = Number(raw) || 1;
      renderRequestsView();
    });
    document.getElementById('requestsCostCompareBtn')?.addEventListener('click', () => {
      const job = state.jobs.find((item) => item.id === (state.viewingMatchJobId || state.activeJobId)) || getJobForRecommendations();
      if (job) openCompareAgencies(job);
      else Swal.fire('No posting', 'Post a job before comparing agencies.', 'info');
    });
    document.getElementById('matchResultsModal')?.addEventListener('input', (event) => {
      const input = event.target?.closest?.('#matchOtherSearch');
      if (!input) return;
      state.otherAgencyQuery = input.value || '';
      const job = state.jobs.find((j) => j.id === state.viewingMatchJobId);
      if (!job) return;
      renderMatchAgencySearchPanel(job, rankedMatchesForJob(job).slice(0, 5), !!chosenAgencyId(job));
    });
    document.getElementById('matchedOtherSearch')?.addEventListener('input', renderMatchedView);
    const startInput = document.getElementById('startDate');
    const endInput = document.getElementById('endDate');
    startInput?.addEventListener('change', () => {
      if (!endInput || !startInput.value) return;
      endInput.min = startInput.value;
      if (endInput.value && endInput.value < startInput.value) endInput.value = startInput.value;
    });
    endInput?.addEventListener('change', () => {
      if (!startInput || !endInput.value) return;
      if (startInput.value && endInput.value < startInput.value) {
        Swal.fire('Invalid dates', 'End date must be on or after the start date.', 'warning');
        endInput.value = startInput.value;
      }
    });

    document.body.addEventListener('click', (e) => {
      const reportBtn = e.target.closest('#reportAgencyUserBtn');
      if (reportBtn) {
        window.FarmEZSupportTickets?.openReportUserModal({
          reporterType: 'client',
          reportedParty: reportBtn.dataset.agencyName || 'Agency',
          reportedPartyId: reportBtn.dataset.agencyId || null,
          relatedJobId: reportBtn.dataset.jobId || reportBtn.dataset.flowId || null,
          subject: `Report regarding ${reportBtn.dataset.agencyName || 'agency'}`,
        });
      }
    });

    document.body.addEventListener('change', (e) => {
      const input = e.target.closest('[data-action="attendance-date"]');
      if (!input) return;
      const flowId = input.getAttribute('data-flow-id') || input.dataset.flowId;
      if (!flowId) return;
      if (!state.attendanceDateByFlow || typeof state.attendanceDateByFlow !== 'object') state.attendanceDateByFlow = {};
      const Flow = flowApi();
      const flow = Flow?.getFlowById(flowId);
      state.attendanceDateByFlow[String(flowId)] = clampAttendanceDate(flow, input.value);
      const mount = document.getElementById('matchedCrewList');
      if (mount) mount.removeAttribute('data-crew');
      renderMatchedCrew();
    });

    document.getElementById('matchedCrewList')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action="set-attendance"]');
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      setClientAttendance(
        btn.getAttribute('data-flow-id') || btn.dataset.flowId,
        btn.getAttribute('data-worker-id') || btn.dataset.workerId,
        btn.getAttribute('data-mark') || btn.dataset.mark,
        btn.getAttribute('data-date') || btn.dataset.date
      );
    });

    document.body.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      const agencyId = btn.dataset.agencyId;
      const jobId = btn.dataset.jobId;
      if (e.target.closest('.action-menu-btn')) return;
      if (action === 'delete-conversation') {
        askDeleteClientMessage(btn.dataset.flowId, btn.dataset.chatKey);
        return;
      }
      if (action === 'open-job' && jobId) {
        const clickedControl = e.target.closest('button, a, input, select, textarea');
        if (clickedControl && clickedControl !== btn) return;
        openJobDetail(jobId);
      }
      if (action === 'job-menu' && jobId) {
        const menuJob = state.jobs.find((j) => j.id === jobId);
        if (menuJob) handleJobAction(menuJob, btn.dataset.act || '');
        return;
      }
      if (action === 'open-agreement') openAgreementRecord(jobId, agencyId);
      // Non-selected Matching/Compare cards stay visible after lock but must not respond.
      if (btn.closest('.crew-fit-card.is-locked, .confirm-card.is-locked')) return;
      if (action === 'view-profile') showAgencyProfile(agencyId);
      if (action === 'rate-agency') {
        const rateJob = state.jobs.find((j) => j.id === (jobId || state.activeJobId || state.viewingMatchJobId));
        openRateAgency(agencyId, btn.dataset.agencyName, rateJob);
      }
      if (action === 'set-attendance') {
        e.preventDefault();
        e.stopPropagation();
        setClientAttendance(
          btn.getAttribute('data-flow-id') || btn.dataset.flowId,
          btn.getAttribute('data-worker-id') || btn.dataset.workerId,
          btn.getAttribute('data-mark') || btn.dataset.mark,
          btn.getAttribute('data-date') || btn.dataset.date
        );
        return;
      }
      if (action === 'worker-skills') {
        const name = btn.dataset.name || 'Worker';
        const list = decodeURIComponent(btn.dataset.skills || '').split('|').filter(Boolean);
        Swal.fire({
          title: `${name}'s other skills`,
          html: list.length ? `<ul style="text-align:left;line-height:1.8;margin:0;">${list.map((skill) => `<li>${escapeHtml(skill)}</li>`).join('')}</ul>` : '<p>No other skills listed.</p>',
          confirmButtonColor: '#1f7b3e',
        });
        return;
      }
      if (action === 'view-job-scales') {
        const scaleJob = state.jobs.find((item) => item.id === (jobId || state.viewingMatchJobId || state.activeJobId));
        if (scaleJob) openJobScaleDetails(scaleJob);
        return;
      }
      if (action === 'view-match-scales') {
        openMatchScaleDetails(agencyId, jobId);
        return;
      }
      if (action === 'view-comparison') openAgencyComparison(agencyId, jobId);
      if (action === 'chat-now') openChatWithAgency(agencyId, jobId || state.viewingMatchJobId, true);
      if (action === 'confirm-selected') closeCompareAgencies();
      if (action === 'agencies-tab') {
        state.myAgencyTab = btn.dataset.tab === 'completed' ? 'completed' : 'active';
        state.myAgencyDetailId = '';
        renderMyAgencies();
        return;
      }
      if (action === 'open-agency') {
        state.myAgencyDetailId = btn.dataset.agencyId || '';
        if (window.clientPortalShowView) window.clientPortalShowView('agencies');
        renderMyAgencies();
        return;
      }
      if (action === 'close-agency') {
        state.myAgencyDetailId = '';
        renderMyAgencies();
        return;
      }
      if (action === 'goto-crew') {
        if (window.clientPortalShowView) window.clientPortalShowView('crew');
        return;
      }
      if (action === 'view-partnership-contract') {
        openPartnershipContract(btn.dataset.flowId);
        return;
      }
      if (action === 'mark-job-complete') {
        const Flow = flowApi();
        const flow = Flow?.getFlowById(btn.dataset.flowId);
        if (!flow || !Flow?.completeJob) return;
        try {
          Flow.completeJob(flow);
          const N = notifyApi();
          if (N) N.notifyJob('client', resolveClientRecipientId(), 'Job completed', `"${flow.jobTitle}" is marked completed.`, flow.jobId);
          renderAll();
          successPopup('Completed', 'This job is marked completed.');
        } catch (err) {
          Swal.fire('Could not complete', err.message || 'This job cannot be completed yet.', 'warning');
        }
        return;
      }
      if (action === 'send-request') {
        if (jobId) state.activeJobId = jobId;
        else if (state.viewingMatchJobId) state.activeJobId = state.viewingMatchJobId;
        closeAgencyComparison();
        closeCompareAgencies();
        submitRequestToAgency(agencyId);
      }
      if (action === 'confirm-completion' && (jobId || btn.dataset.flowId)) {
        const settleJob = state.jobs.find((j) => String(j.id) === String(jobId)) || jobStubForPayment(jobId);
        openSettlement(settleJob || { id: jobId }, btn.dataset.flowId);
        return;
      }
      if (action === 'confirm-offer' && jobId) {
        const offerJob = state.jobs.find((j) => j.id === jobId);
        if (offerJob) confirmClientOfferForJob(offerJob);
      }
      if (action === 'confirm-agency' && jobId) {
        const approvedJob = state.jobs.find((j) => j.id === jobId);
        if (approvedJob) handleJobAction(approvedJob, 'Confirm Agency');
      }
      if ((action === 'accept-agreement' || action === 'upload-signed-scan') && jobId) {
        const agreeJob = state.jobs.find((j) => j.id === jobId);
        if (agreeJob) handleJobAction(agreeJob, 'Upload Signed Scan');
      }
      if (action === 'compare-costs' && jobId) {
        const compareJob = state.jobs.find((j) => j.id === jobId);
        if (compareJob) {
          matchAgenciesForJob(compareJob);
          openCompareAgencies(compareJob);
        }
      }
      if (action === 'view-matches' && jobId) {
        state.viewingMatchJobId = jobId;
        const job = state.jobs.find((j) => j.id === jobId);
        if (job) matchAgenciesForJob(job);
        persistAll();
        openMatchResultsModal(job, state.matches[jobId] || []);
      }
      if (action === 'chat-job' && jobId) {
        const job = state.jobs.find((j) => j.id === jobId);
        if (job?.agencyId) openChatWithAgency(job.agencyId, jobId);
        else Swal.fire('No agency selected', 'Match and select an agency first.', 'info');
      }
      if (action === 'review-contract' && jobId) {
        if (window.clientPortalShowView) window.clientPortalShowView('contracts');
      }
      if ((action === 'view-deployment' || action === 'job-progress') && jobId) {
        let job = state.jobs.find((j) => j.id === jobId);
        if (!job) {
          const Flow = flowApi();
          const client = getClientInfo();
          const flow = Flow?.getFlowsForClient?.(client.id, client.name)?.find((item) => String(item.jobId) === String(jobId));
          if (flow) {
            job = {
              id: flow.jobId,
              title: flow.jobTitle,
              agencyId: flow.agencyId,
              agencyName: flow.agencyName,
              status: Flow.getClientLabel ? Flow.getClientLabel(flow.flowStatus) : flow.flowStatus,
              farmSites: flow.farmSites || [],
              workersAssigned: flow.deployment?.workersAssigned || 0,
              deploymentStatus: flow.deployment?.status || '',
              deploymentDetails: {
                workersAssigned: flow.deployment?.workersAssigned || 0,
                deploymentStatus: flow.deployment?.status || '',
                agencyContactPerson: flow.deployment?.agencyContactPerson || flow.agencyName,
                agencyContactPhone: flow.deployment?.agencyContactPhone || '',
                workerTracks: flow.deployment?.workerTracks || [],
                siteAssignments: flow.deployment?.siteAssignments || [],
                farmSites: flow.farmSites || [],
              },
              startDate: flow.startDate,
              endDate: flow.endDate,
              startTime: flow.startTime,
              endTime: flow.endTime,
            };
          }
        }
        if (job) showDeploymentDetails(job);
      }
      if (action === 'end-arrangement' && jobId) {
        const job = state.jobs.find((j) => j.id === jobId);
        if (job) promptEndArrangement(job);
      }
      if (action === 'request-extension' && jobId) {
        const job = state.jobs.find((j) => j.id === jobId);
        if (job) promptClientExtension(job);
      }
      if (action === 'accept-workers' && jobId) {
        const job = state.jobs.find((j) => j.id === jobId);
        if (job) handleJobAction(job, 'Accept Proposed Workers');
      }
      if (action === 'confirm-extension' && jobId) {
        const job = state.jobs.find((j) => j.id === jobId);
        if (job) handleJobAction(job, 'Confirm Extension');
      }
      if (action === 'decline-extension' && jobId) {
        const job = state.jobs.find((j) => j.id === jobId);
        if (job) handleJobAction(job, 'Decline Extension');
      }
    });

    document.getElementById('conversationList')?.addEventListener('click', (e) => {
      const item = e.target.closest('.conv-item');
      if (!item) return;
      state.activeChatFlowId = item.dataset.flowId || null;
      state.activeChatAgencyId = item.dataset.agencyId;
      if (item.dataset.jobId) state.activeJobId = item.dataset.jobId;
      renderMessagesView();
    });

    document.getElementById('chatSendBtn')?.addEventListener('click', () => {
      const input = document.getElementById('chatMessageInput');
      if (input?.value.trim()) {
        sendChatMessage(input.value);
        input.value = '';
      }
    });

    document.getElementById('chatMessageInput')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        document.getElementById('chatSendBtn')?.click();
      }
    });

    document.getElementById('chatSubmitRequestBtn')?.addEventListener('click', () => {
      if (state.activeChatAgencyId) submitRequestToAgency(state.activeChatAgencyId);
    });

    document.body.addEventListener('click', (e) => {
      if (e.target.closest('#backToMatchesBtn')) {
        const job = state.jobs.find((j) => j.id === (state.viewingMatchJobId || state.activeJobId));
        if (window.clientPortalShowView) window.clientPortalShowView('requests');
        if (job) openMatchResultsModal(job, state.matches[job.id] || []);
      }
    });

    ['filterLocation', 'filterService', 'filterRate', 'filterRating', 'filterVerification'].forEach((id) => {
      document.getElementById(id)?.addEventListener('input', () => {
        state.filterMatched = {
          location: document.getElementById('filterLocation')?.value || '',
          service: document.getElementById('filterService')?.value || '',
          rate: document.getElementById('filterRate')?.value || '',
          rating: document.getElementById('filterRating')?.value || '',
          verification: document.getElementById('filterVerification')?.value || '',
        };
        renderMatchedView();
      });
      document.getElementById(id)?.addEventListener('change', () => {
        state.filterMatched.verification = document.getElementById('filterVerification')?.value || '';
        renderMatchedView();
      });
    });

    document.body.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-contract-action]');
      if (!btn) return;
      const con = state.contracts.find((c) => c.id === btn.dataset.contractId);
      if (!con) return;
      const act = btn.dataset.contractAction;
      const job = state.jobs.find((j) => j.id === con.jobId);
      if (act === 'view') {
        const Flow = flowApi();
        const file = (con.flowId && Flow?.getFlowById(con.flowId)?.contract) || Flow?.getFlow(con.jobId, con.agencyId)?.contract || con;
        Swal.fire({
          title: 'Signed contract scan',
          html: `<p style="text-align:left;">${escapeHtml(con.jobTitle || 'Job')} with <strong>${escapeHtml(con.agencyName || 'Agency')}</strong>.</p>
            ${file.fileName ? `<p style="text-align:left;font-size:13px;"><i class="fas fa-file-pdf"></i> ${escapeHtml(file.fileName)}</p>` : ''}
            <p style="text-align:left;font-size:13px;">Source: ${escapeHtml(contractUploadPartyLabel(file.uploadedBy ? file : con))}</p>
            ${file.fileOmitted ? `<p style="text-align:left;font-size:13px;">${escapeHtml(file.omitReason || 'This file was too large to open. Ask the agency to upload a smaller PDF.')}</p>` : ''}
            ${file.notes ? `<p style="text-align:left;font-size:13px;">Notes: ${escapeHtml(file.notes)}</p>` : ''}
            ${Flow?.contractFileHtml ? Flow.contractFileHtml(file) : ''}`,
          showCancelButton: !!file.fileData,
          cancelButtonText: 'Download',
          confirmButtonText: 'Close',
          confirmButtonColor: '#1f7b3e',
        }).then((res) => {
          if (res.dismiss === Swal.DismissReason.cancel) Flow?.downloadContractFile?.(file);
        });
      }
      if (act === 'download') {
        const Flow = flowApi();
        const file = (con.flowId && Flow?.getFlowById(con.flowId)?.contract) || Flow?.getFlow(con.jobId, con.agencyId)?.contract || con;
        if (!Flow?.downloadContractFile?.(file)) {
          Swal.fire('No file', 'No signed contract file is attached yet.', 'info');
        }
      }
      if (act === 'upload' && job) promptClientUploadContract(job);
      if (act === 'confirm' && job) promptClientUploadContract(job);
      if (act === 'revision' && job) handleJobAction(job, 'Request Revision');
      if (act === 'extend' && job) promptClientExtension(job);
      if (act === 'end' && job) handleJobAction(job, 'End Arrangement');
    });

    document.getElementById('clientUploadContractBtn')?.addEventListener('click', () => {
      openClientUploadContractPicker();
    });
  }

  function syncAdminJobOverrides() {
    const reg = window.FarmEZMockRegistry;
    if (!reg || !state.jobs) return;
    const adminJobs = reg.getJobRequests();
    state.jobs.forEach((job) => {
      const match = adminJobs.find((j) => j.jobId === job.id);
      if (!match) return;
      if (['terminated', 'cancelled'].includes(String(match.status).toLowerCase())) {
        job.status = match.status === 'terminated' ? 'Terminated by Admin' : 'Cancelled';
        job.adminNotice = match.terminatedReason;
      }
    });
  }

  function openLatestMatches() {
    const job = getJobForRecommendations();
    if (window.clientPortalShowView) window.clientPortalShowView('requests');
    if (!job) return;
    state.viewingMatchJobId = job.id;
    state.activeJobId = job.id;
    showRequestPane('matches');
    openMatchResultsModal(job, state.matches[job.id] || matchAgenciesForJob(job));
  }

  function openNotification(note) {
    const blob = `${note?.category || ''} ${note?.title || ''} ${note?.message || ''}`.toLowerCase();
    const jobId = note?.refId;
    if (blob.includes('contract') || blob.includes('agreement')) {
      window.clientPortalShowView?.('contracts');
      return;
    }
    if (blob.includes('message') || blob.includes('chat')) {
      window.clientPortalShowView?.('messages');
      return;
    }
    if (blob.includes('ticket') || blob.includes('help')) {
      window.clientPortalShowView?.('help');
      return;
    }
    const job = jobId ? state.jobs.find((item) => item.id === jobId) : null;
    if (job) {
      state.viewingMatchJobId = job.id;
      state.activeJobId = job.id;
    }
    window.clientPortalShowView?.('requests');
    if (blob.includes('match') || blob.includes('agenc')) {
      showRequestPane('matches');
      if (job) openMatchResultsModal(job, state.matches[job.id] || []);
      return;
    }
    showRequestPane('postings');
    renderAll();
  }

  function agencySelectionCell(job) {
    const name = job && job.agencyId ? (job.agencyName || "") : "";
    if (!name || name === "—") return "—";
    return escapeHtml(name);
  }

  window.ClientVerifiedPortal = {
    async init() {
      setIdleLoader(true, 'Please wait while we load your dashboard…');
      try {
        try {
          await withTimeout(loadAgenciesFromDatabase(), 10000, 'Agency load');
        } catch (err) {
          console.warn('Agency load skipped:', err);
        }
        const Flow = flowApi();
        let client = getClientInfo();
        // Prefer Firebase Auth uid so job_flows scoped by clientId are visible after deploy.
        try {
          const uid = window.farmezAPI?.waitForAuth
            ? await withTimeout(window.farmezAPI.waitForAuth(), 8000, 'Auth wait').catch(() => null)
            : null;
          if (uid) {
            if (String(client.id || '') !== String(uid)) {
              try {
                const stored = JSON.parse(localStorage.getItem('farmez_user') || '{}');
                stored.id = uid;
                localStorage.setItem('farmez_user', JSON.stringify(stored));
              } catch (e) { /* keep hydrate going with the signed-in uid */ }
              client = { ...client, id: uid };
            }
          }
        } catch (e) { /* hydrate with session id */ }
        if (Flow?.hydrate && (client.id || client.name)) {
          try {
            await withTimeout(Flow.hydrate({ clientId: client.id, clientName: client.name }), 10000, 'Flow hydrate');
          } catch (err) {
            console.warn('Flow hydrate skipped:', err);
          }
        }
        try {
          await withTimeout(loadJobsFromDatabase(), 10000, 'Jobs load');
        } catch (err) {
          console.warn('Jobs load skipped:', err);
        }
        initStorage();
        try { syncJobsFromFlow(); } catch (e) { /* renderAll will retry */ }
        window.addEventListener('farmez:job-flows', () => {
          syncJobsFromFlow();
          renderAll();
          if (!settleDraft) return;
          const modal = document.getElementById('settlePayModal');
          if (!modal || modal.style.display === 'none') return;
          const FlowLive = flowApi();
          const fresh = FlowLive?.getFlow?.(settleDraft.job?.id, settleDraft.flow?.agencyId) || FlowLive?.getFlowById?.(settleDraft.flow?.id);
          if (fresh) settleDraft.flow = fresh;
          renderSettlement();
        });
        const refreshCrewFromAgency = () => {
          if (document.getElementById('crewView')?.style.display !== 'block') return;
          window.JobRequestFlow?.absorbLocalStorage?.();
          renderMatchedCrew();
        };
        window.addEventListener('storage', (event) => {
          if (!event.key) return;
          if (/_workers$/.test(event.key) || event.key === 'farmez_job_flow' || event.key === 'farmez_worker_availability') {
            crewRecordCache.clear();
            refreshCrewFromAgency();
          }
        });
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') refreshCrewFromAgency();
        });
        window.addEventListener('focus', refreshCrewFromAgency);
        try {
          const crewChannel = new BroadcastChannel('farmez-worker-availability');
          crewChannel.onmessage = () => refreshCrewFromAgency();
        } catch (e) { /* this browser has no broadcast channel */ }
        setInterval(refreshCrewFromAgency, 2000);
        syncAdminJobOverrides();
        renderSkillTags();
        bindGlobalActions();
        window.FarmEZSupportTickets?.mountHelpTicketSection('clientHelpTicketMount', 'client');
        renderAll();
        window.clientPortalRefresh = async () => {
          if (state.skipRefreshOnce) {
            state.skipRefreshOnce = false;
            renderAll();
            return;
          }
          await refreshFromDatabase();
          renderAll();
        };
      } catch (err) {
        console.error('Client dashboard init failed:', err);
      } finally {
        setIdleLoader(false);
      }
    },
    handleJobSubmit: handleJobFormSubmit,
    applyPinToActiveFarm,
    getActiveFarmSiteCard,
    syncFarmSitesLegacyFields,
    renderFarmSites,
    renderAll,
    refreshFromDatabase,
    openLatestMatches,
    openNotification,
    openChatWithAgency,
    showAgencyProfile,
    renderDashboardTrendChart,
    getRequestsOverTimeSeries: () => buildRequestsOverTimeSeries(state.jobs || [], 6),
    SKILL_TAGS,
  };
})();

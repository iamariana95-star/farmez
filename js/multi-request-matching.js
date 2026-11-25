/**
 * FarmEZ — multi-request agency matching.
 *
 * Scoring is NOT implemented here. Pass the existing scorer as deps.scoreAgency
 * (client portal: scoreAgencyMatch, which already returns 0–100). This module
 * only filters, prices, and ranks those scores.
 *
 * Combined match % is a weighted average of the per-request scores, weighted
 * by workers needed:
 *   sum(score_i * workers_i) / sum(workers_i)
 * If the worker total is 0, it falls back to a simple average.
 * Combined cost is the sum of the per-request costs.
 *
 * Per-request cost:
 *   daily worker salary × workers needed × work days
 * Work days are the inclusive start/end dates when both exist, otherwise
 * durationDays, otherwise durationWeeks × 5 (the same weekday count the
 * client analytics estimate already uses), otherwise 1.
 *
 * A per-request list keeps agencies that handle that worker type and have
 * more than zero available workers for it. The combined list keeps only
 * agencies that qualify for every request: they handle each worker type and
 * have at least as many available workers as that request needs.
 * Each list is capped at 5, with no duplicate agency id inside a list.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.FarmEZMultiMatch = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const TOP_N = 5;
  const CLOSED_STATUS = /completed|cancelled|terminated|ended by|rated\/|rated |^draft$/i;

  function isAwaitingAgency(job) {
    if (!job) return false;
    return !CLOSED_STATUS.test(String(job.status || '').trim());
  }

  function workDays(request) {
    const start = request?.startDate || request?.start_date || request?.dateNeeded || '';
    const end = request?.endDate || request?.end_date || '';
    if (start && end) {
      const s = new Date(start);
      const e = new Date(end);
      if (!Number.isNaN(+s) && !Number.isNaN(+e) && e >= s) {
        return Math.floor((e - s) / 86400000) + 1;
      }
    }
    const explicit = Number(request?.workDays || request?.durationDays || request?.duration_days);
    if (explicit > 0) return explicit;
    const weeks = Number(request?.durationWeeks || request?.duration_weeks);
    if (weeks > 0) return weeks * 5;
    return 1;
  }

  function estimatedCost(dailySalary, workersNeeded, days) {
    const daily = Math.max(0, Number(dailySalary) || 0);
    const workers = Math.max(0, Number(workersNeeded) || 0);
    const span = Math.max(0, Number(days) || 0);
    return Math.round(daily * workers * span);
  }

  function percentScore(raw) {
    if (raw && typeof raw === 'object') return percentScore(raw.score ?? raw.total ?? raw.compatibility);
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.round(n * 10) / 10;
  }

  function readDeps(deps) {
    if (!deps || typeof deps.scoreAgency !== 'function') {
      throw new Error('scoreAgency is required');
    }
    return {
      scoreAgency: deps.scoreAgency,
      availableWorkers: deps.availableWorkers || function () { return 0; },
      dailySalary: deps.dailySalary || function () { return 0; },
      rating: deps.rating || function (agency) { return Number(agency && agency.rating) || 0; },
      handlesType: deps.handlesType || function () { return true; },
      workDays: deps.workDays || workDays,
    };
  }

  function compareRows(a, b, mode) {
    const score = (Number(b.score) || 0) - (Number(a.score) || 0);
    const rating = (Number(b.rating) || 0) - (Number(a.rating) || 0);
    const cost = (Number(a.totalCost) || 0) - (Number(b.totalCost) || 0);
    const name = String(a.name || '').localeCompare(String(b.name || ''));
    if (mode === 'rating') {
      if (rating) return rating;
      if (score) return score;
      if (cost) return cost;
      return name;
    }
    if (mode === 'cost') {
      if (cost) return cost;
      if (score) return score;
      if (rating) return rating;
      return name;
    }
    if (score) return score;
    if (rating) return rating;
    if (cost) return cost;
    return name;
  }

  function dedupe(rows) {
    const map = new Map();
    (rows || []).forEach((row) => {
      if (!row || !row.agencyId) return;
      const prev = map.get(row.agencyId);
      if (!prev || compareRows(row, prev, 'score') < 0) map.set(row.agencyId, row);
    });
    return [...map.values()];
  }

  function takeTop(rows, mode, limit) {
    const cap = limit == null ? TOP_N : Math.max(0, Number(limit) || 0);
    return [...rows].sort((a, b) => compareRows(a, b, mode || 'score')).slice(0, cap);
  }

  function scoreAgencyForRequest(request, agency, deps) {
    const available = Math.max(0, Number(deps.availableWorkers(request, agency)) || 0);
    const handles = !!deps.handlesType(request, agency);
    const days = deps.workDays(request);
    const daily = Number(deps.dailySalary(request, agency)) || 0;
    const workersNeeded = Math.max(0, Number(request.workersNeeded ?? request.workers_needed) || 0);
    const rating = Number(deps.rating(agency)) || 0;
    return {
      agencyId: String(agency.id || agency.agency_id || ''),
      agency,
      name: agency.name || agency.agency_name || 'Agency',
      score: percentScore(deps.scoreAgency(request, agency)),
      rating,
      available,
      dailySalary: daily,
      workDays: days,
      workersNeeded,
      totalCost: estimatedCost(daily, workersNeeded, days),
      handles,
      qualifies: handles && available > 0,
      qualifiesCombined: handles && workersNeeded > 0 && available >= workersNeeded,
      requestId: request.id,
      requestLabel: request.tabLabel || request.summaryLabel || request.title || '',
      chipLabel: request.chipLabel || '',
      jobTypes: agency.jobTypes || agency.job_types || [],
      serviceArea: agency.serviceArea || agency.service_area || '',
    };
  }

  function poolFor(request, agencies, deps) {
    return dedupe((agencies || []).map((agency) => scoreAgencyForRequest(request, agency, deps)));
  }

  function getMatchesForRequest(request, agencies, deps, options) {
    const api = readDeps(deps);
    const rows = poolFor(request, agencies, api).filter((row) => row.qualifies);
    return takeTop(rows, options && options.sort, options && options.limit);
  }

  function weightedScore(parts) {
    const weight = parts.reduce((sum, part) => sum + (Number(part.workersNeeded) || 0), 0);
    if (weight > 0) {
      return parts.reduce((sum, part) => sum + part.score * part.workersNeeded, 0) / weight;
    }
    if (!parts.length) return 0;
    return parts.reduce((sum, part) => sum + part.score, 0) / parts.length;
  }

  function getCombinedMatches(requests, agencies, deps, options) {
    const list = requests || [];
    if (list.length < 2) return [];
    const api = readDeps(deps);
    const pools = list.map((request) => new Map(poolFor(request, agencies, api).map((row) => [row.agencyId, row])));
    const combined = [];
    pools[0].forEach((row, id) => {
      const parts = [];
      for (let i = 0; i < pools.length; i += 1) {
        const hit = pools[i].get(id);
        if (!hit || !hit.qualifiesCombined) return;
        parts.push(hit);
      }
      combined.push({
        ...row,
        score: Math.round(weightedScore(parts) * 10) / 10,
        totalCost: parts.reduce((sum, part) => sum + part.totalCost, 0),
        perRequest: parts.map((part) => ({
          requestId: part.requestId,
          label: part.requestLabel,
          chipLabel: part.chipLabel,
          score: part.score,
          available: part.available,
          workersNeeded: part.workersNeeded,
          totalCost: part.totalCost,
          dailySalary: part.dailySalary,
        })),
        qualifiesCombined: true,
      });
    });
    return takeTop(dedupe(combined), options && options.sort, options && options.limit);
  }

  function decorateRequests(requests) {
    return (requests || []).filter(isAwaitingAgency).map((request, index) => {
      const n = index + 1;
      const work = request.workType || (Array.isArray(request.skills) && request.skills[0]) || 'Workers';
      const count = Number(request.workersNeeded) || 0;
      return {
        ...request,
        matchIndex: n,
        tabLabel: 'Farm Request ' + n,
        summaryLabel: 'Farm Request ' + n + ': ' + count + ' ' + work + ' Workers',
        chipLabel: 'Farm Request ' + n + ': ' + work,
      };
    });
  }

  function combinedChip(requests) {
    if (!requests || requests.length < 2) return '';
    if (requests.length === 2) return 'Matches Farm Request 1 + 2';
    return 'Matches ' + requests.map((request) => 'Farm Request ' + request.matchIndex).join(' + ');
  }

  function combinedLabel(requests) {
    if (!requests || requests.length < 2) return '';
    return requests.length === 2 ? 'Matches Both Requests' : 'Matches All Requests';
  }

  function buildBoard(requests, agencies, deps, options) {
    const labeled = decorateRequests(requests);
    return {
      requests: labeled,
      combinedLabel: combinedLabel(labeled),
      combinedChip: combinedChip(labeled),
      combined: labeled.length >= 2 ? getCombinedMatches(labeled, agencies, deps, options) : [],
      perRequest: labeled.map((request) => ({
        requestId: request.id,
        label: request.tabLabel,
        summary: request.summaryLabel,
        chip: request.chipLabel,
        request,
        matches: getMatchesForRequest(request, agencies, deps, options),
      })),
    };
  }

  function findAssignment(list, jobRequestId) {
    return (list || []).find((row) => String(row.job_request_id) === String(jobRequestId)) || null;
  }

  function upsertAssignment(list, record) {
    const next = (list || []).filter((row) => String(row.job_request_id) !== String(record.job_request_id));
    next.push(record);
    return next;
  }

  function createGroupId() {
    return 'grp_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }

  function assignmentRecord(request, agency, extra) {
    return {
      job_request_id: String(request.id),
      agency_id: String(agency.id || agency.agency_id),
      agency_name: agency.name || agency.agency_name || '',
      assignment_type: extra.assignment_type,
      selection_group_id: extra.selection_group_id || null,
      status: extra.status || 'pending',
      selected_at: extra.selected_at || new Date().toISOString(),
      estimated_cost: extra.estimated_cost == null ? null : Number(extra.estimated_cost),
    };
  }

  function lockedRow(list, requestId) {
    const row = findAssignment(list, requestId);
    return row && row.status === 'accepted' ? row : null;
  }

  function assignAll(list, requests, agency, extra) {
    const extras = extra || {};
    const locked = (requests || []).map((request) => lockedRow(list, request.id)).filter(Boolean);
    if (locked.length) return { ok: false, locked: true, list: list || [] };
    const groupId = extras.groupId || createGroupId();
    const selectedAt = extras.selectedAt || new Date().toISOString();
    let next = list || [];
    (requests || []).forEach((request) => {
      next = upsertAssignment(next, assignmentRecord(request, agency, {
        assignment_type: 'single_for_all',
        selection_group_id: groupId,
        status: 'pending',
        selected_at: selectedAt,
        estimated_cost: extras.costs ? extras.costs[request.id] : null,
      }));
    });
    return { ok: true, list: next, groupId };
  }

  function siblingsOf(list, record) {
    if (!record || record.assignment_type !== 'single_for_all' || !record.selection_group_id) return [];
    return (list || []).filter((row) => row.selection_group_id === record.selection_group_id
      && String(row.job_request_id) !== String(record.job_request_id)
      && row.status !== 'declined');
  }

  function assignIndividual(list, request, agency, extra) {
    const extras = extra || {};
    const current = findAssignment(list, request.id);
    if (current && current.status === 'accepted' && String(current.agency_id) !== String(agency.id)) {
      return { ok: false, locked: true, list: list || [] };
    }
    const siblings = siblingsOf(list, current);
    if (siblings.length && !extras.allowSplit) {
      return { ok: false, needsSplit: true, list: list || [], siblings, current };
    }
    let next = list || [];
    if (siblings.length && extras.allowSplit) {
      const groupId = current.selection_group_id;
      next = next.map((row) => {
        if (row.selection_group_id !== groupId || String(row.job_request_id) === String(request.id)) return row;
        return { ...row, assignment_type: 'individual', selection_group_id: null };
      });
    }
    next = upsertAssignment(next, assignmentRecord(request, agency, {
      assignment_type: 'individual',
      selection_group_id: null,
      status: 'pending',
      selected_at: extras.selectedAt || new Date().toISOString(),
      estimated_cost: extras.estimated_cost,
    }));
    return { ok: true, list: next, split: siblings.length > 0, siblings };
  }

  function releaseRequest(list, jobRequestId) {
    const current = findAssignment(list, jobRequestId);
    let next = (list || []).filter((row) => String(row.job_request_id) !== String(jobRequestId));
    if (current && current.selection_group_id) {
      const remaining = next.filter((row) => row.selection_group_id === current.selection_group_id && row.status !== 'declined');
      if (remaining.length < 2) {
        next = next.map((row) => (
          row.selection_group_id === current.selection_group_id
            ? { ...row, assignment_type: 'individual', selection_group_id: null }
            : row
        ));
      }
    }
    return next;
  }

  function statusFromFlow(flowStatus) {
    const status = String(flowStatus || '');
    if (status === 'rejected' || status === 'terminated_by_parties') return 'declined';
    if ([
      'agency_approved',
      'offer_pending',
      'offer_confirmed',
      'workers_confirmed',
      'contract_pending_review',
      'revision_requested',
      'agreement_confirmed',
      'workers_deployed',
      'job_in_progress',
      'job_completed',
      'rated_archived',
      'extension_pending',
    ].includes(status)) return 'accepted';
    return 'pending';
  }

  function selectionNotes(requests, type) {
    const labeled = (requests || []).map((request, index) => ({
      id: request.id,
      label: request.tabLabel || request.summaryLabel || ('Farm Request ' + (index + 1)),
    }));
    return labeled.map((request) => ({
      jobId: request.id,
      label: request.label,
      alsoAssigned: type === 'single_for_all'
        ? labeled.filter((other) => String(other.id) !== String(request.id)).map((other) => ({
          jobId: other.id,
          label: other.label,
        }))
        : [],
    }));
  }

  return {
    TOP_N,
    COMBINED_SCORE: 'weighted by workers needed: sum(score × workers) / sum(workers)',
    isAwaitingAgency,
    workDays,
    estimatedCost,
    percentScore,
    getMatchesForRequest,
    getCombinedMatches,
    buildBoard,
    decorateRequests,
    combinedLabel,
    combinedChip,
    compareRows,
    findAssignment,
    assignAll,
    assignIndividual,
    releaseRequest,
    siblingsOf,
    statusFromFlow,
    selectionNotes,
    createGroupId,
  };
});

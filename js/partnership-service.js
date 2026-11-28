/**
 * FarmEZ — partnered agencies for a client.
 * A partnership starts when a job flow reaches agency approval or later.
 * Declined requests are not partnerships.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FarmEZPartnerships = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PARTNER_STATUSES = [
    'agency_approved',
    'agreement_confirmed',
    'workers_deployed',
    'job_in_progress',
    'extension_pending',
    'job_completed',
    'rated_archived',
  ];

  const COMPLETED = {
    job_completed: true,
    rated_archived: true,
  };

  function isPartneredStatus(status) {
    return PARTNER_STATUSES.indexOf(String(status || '')) !== -1;
  }

  function badgeForStatus(status) {
    const value = String(status || '');
    if (COMPLETED[value]) return 'COMPLETED';
    if (value === 'workers_deployed' || value === 'job_in_progress' || value === 'extension_pending' || value === 'agreement_confirmed') {
      return 'ACTIVE';
    }
    if (value === 'agency_approved') return 'PENDING_CONTRACT';
    return '';
  }

  function contractFileExists(record) {
    if (!record) return false;
    if (record.contractFileUrl) return true;
    const contract = record.contract;
    return !!(contract && (contract.fileData || contract.fileUrl || contract.contractFileUrl || contract.fileName));
  }

  function canViewContract(record, viewer) {
    if (!record || !viewer) return false;
    const viewerId = String(viewer.id || viewer.uid || '');
    if (!viewerId) return false;
    const clientId = String(record.clientId || record.client_id || '');
    const agencyId = String(record.agencyId || record.agency_id || '');
    return viewerId === clientId || viewerId === agencyId;
  }

  function agencyRecord(agencies, agencyId) {
    if (!agencies) return {};
    if (typeof agencies.get === 'function') return agencies.get(agencyId) || {};
    return agencies[agencyId] || {};
  }

  function deployedCount(flow, farm) {
    const assignments = (flow.deployment && flow.deployment.siteAssignments) || [];
    const tracks = (flow.deployment && flow.deployment.workerTracks) || [];
    const farmId = farm && farm.id != null ? String(farm.id) : '';
    const farmName = farm && farm.name ? String(farm.name) : '';
    const fromAssignments = assignments.find(function (row) {
      return String(row.siteId || row.id || '') === farmId || (farmName && row.siteName === farmName);
    });
    if (fromAssignments && Array.isArray(fromAssignments.workerIds)) return fromAssignments.workerIds.length;
    return tracks.filter(function (row) {
      return (farmId && String(row.siteId || '') === farmId) || (farmName && row.siteName === farmName);
    }).length;
  }

  function summarizeFlow(flow) {
    const farms = Array.isArray(flow.farms) && flow.farms.length
      ? flow.farms
      : (Array.isArray(flow.farmSites) ? flow.farmSites : []);
    return {
      flowId: flow.id,
      jobId: flow.jobId,
      title: flow.jobTitle || flow.title || 'Job posting',
      status: flow.flowStatus,
      badge: badgeForStatus(flow.flowStatus),
      contractFileUrl: flow.contractFileUrl || (flow.contract && (flow.contract.fileUrl || flow.contract.contractFileUrl)) || '',
      hasContract: contractFileExists(flow),
      farms: farms.map(function (farm) {
        return {
          id: farm.id || '',
          name: farm.name || 'Farm',
          location: farm.location || '',
          workersNeeded: Number(farm.workersNeeded || farm.workers_needed) || 0,
          deployedWorkers: deployedCount(flow, farm),
        };
      }),
    };
  }

  function cardBadge(flows) {
    const open = flows.filter(function (flow) { return !COMPLETED[flow.flowStatus]; });
    if (!open.length) return 'COMPLETED';
    const pendingOnly = open.every(function (flow) { return flow.flowStatus === 'agency_approved'; });
    if (pendingOnly) return 'PENDING_CONTRACT';
    return 'ACTIVE';
  }

  function partnershipsForClient(flows, agencies, clientId) {
    const wanted = clientId == null || clientId === '' ? '' : String(clientId);
    const grouped = new Map();
    (Array.isArray(flows) ? flows : []).forEach(function (flow) {
      if (!flow || !isPartneredStatus(flow.flowStatus)) return;
      if (wanted && String(flow.clientId || flow.client_id || '') !== wanted) return;
      const agencyId = String(flow.agencyId || flow.agency_id || '');
      if (!agencyId) return;
      if (!grouped.has(agencyId)) grouped.set(agencyId, []);
      grouped.get(agencyId).push(flow);
    });
    const cards = [];
    grouped.forEach(function (list, agencyId) {
      const agency = agencyRecord(agencies, agencyId);
      const starts = list.map(function (flow) {
        return String(flow.partnershipStartedAt || flow.approvedAt || flow.createdAt || flow.updatedAt || '');
      }).filter(Boolean).sort();
      const open = list.filter(function (flow) { return !COMPLETED[flow.flowStatus]; });
      cards.push({
        agencyId: agencyId,
        name: agency.name || agency.agencyName || agency.agency_name || list[0].agencyName || 'Agency',
        contact: agency.repName || agency.contactPerson || agency.contact || agency.contact_person || '',
        phone: agency.phone || agency.contact_number || agency.contactNumber || '',
        email: agency.email || '',
        serviceArea: agency.serviceArea || agency.service_area || '',
        partnershipStart: starts[0] || '',
        badge: cardBadge(list),
        tab: open.length ? 'active' : 'completed',
        postings: list.map(summarizeFlow),
      });
    });
    cards.sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
    return cards;
  }

  return {
    PARTNER_STATUSES: PARTNER_STATUSES,
    isPartneredStatus: isPartneredStatus,
    badgeForStatus: badgeForStatus,
    contractFileExists: contractFileExists,
    canViewContract: canViewContract,
    partnershipsForClient: partnershipsForClient,
  };
});

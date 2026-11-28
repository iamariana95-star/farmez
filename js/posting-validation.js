/**
 * FarmEZ — validate one job posting with 1 to 3 farms before it is saved.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FarmEZPostingValidation = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_FARMS = 3;

  function cleanText(value) {
    return String(value == null ? '' : value).trim();
  }

  function asSkills(value) {
    if (Array.isArray(value)) return value.map(cleanText).filter(Boolean);
    const text = cleanText(value);
    if (!text) return [];
    return text.split(/[,;/|]/).map(cleanText).filter(Boolean);
  }

  function finiteOrNull(value) {
    if (value == null || value === '') return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function durationLabel(farm, posting) {
    const direct = cleanText(farm.duration || farm.durationLabel);
    if (direct) return direct;
    const weeks = Number(farm.durationWeeks ?? farm.duration_weeks ?? posting?.durationWeeks ?? posting?.duration_weeks);
    if (Number.isFinite(weeks) && weeks > 0) return weeks + (weeks === 1 ? ' week' : ' weeks');
    const start = cleanText(farm.startDate || farm.start_date || posting?.startDate || posting?.start_date);
    const end = cleanText(farm.endDate || farm.end_date || posting?.endDate || posting?.end_date);
    if (start && end) return start + ' to ' + end;
    return '';
  }

  function normalizeFarm(raw, index, posting) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const parent = posting && typeof posting === 'object' ? posting : {};
    const skills = asSkills(source.skills || source.role || source.roles);
    const inheritedSkills = skills.length ? skills : asSkills(parent.skills || parent.workType || parent.work_type);
    const startDate = cleanText(source.startDate || source.start_date || parent.startDate || parent.start_date);
    const endDate = cleanText(source.endDate || source.end_date || parent.endDate || parent.end_date);
    const workersNeeded = Number(source.workersNeeded ?? source.workers_needed);
    return {
      id: cleanText(source.id) || ('farm-' + (index + 1)),
      name: cleanText(source.name) || ('Farm ' + (index + 1)),
      location: cleanText(source.location || source.address),
      workersNeeded: Number.isFinite(workersNeeded) ? workersNeeded : 0,
      skills: inheritedSkills,
      role: inheritedSkills.join(', '),
      startDate: startDate,
      endDate: endDate,
      duration: durationLabel(Object.assign({}, source, { startDate: startDate, endDate: endDate }), parent),
      durationWeeks: Number(source.durationWeeks ?? source.duration_weeks ?? parent.durationWeeks ?? parent.duration_weeks) || null,
      notes: cleanText(source.notes || parent.notes),
      latitude: finiteOrNull(source.latitude != null ? source.latitude : source.lat),
      longitude: finiteOrNull(source.longitude != null ? source.longitude : source.lng),
    };
  }

  function farmsFromPosting(posting) {
    const raw = posting && (posting.farms || posting.farmSites || posting.farm_sites);
    const list = Array.isArray(raw) ? raw : [];
    return list.map(function (farm, index) {
      return normalizeFarm(farm, index, posting);
    });
  }

  function validateJobPosting(posting) {
    const errors = [];
    const record = posting && typeof posting === 'object' ? posting : {};
    const title = cleanText(record.title);
    const clientId = cleanText(record.client_id || record.clientId);
    if (!title) errors.push('Job title is required.');
    if (!clientId) errors.push('Client id is required.');
    const farms = farmsFromPosting(record);
    if (!farms.length) errors.push('Add at least one farm.');
    if (farms.length > MAX_FARMS) errors.push('A posting can include at most 3 farms.');
    farms.forEach(function (farm, index) {
      const label = farm.name || ('Farm ' + (index + 1));
      if (!cleanText(farm.name)) errors.push('Enter a name for farm ' + (index + 1) + '.');
      const hasPin = Number.isFinite(farm.latitude) && Number.isFinite(farm.longitude);
      if (!farm.location && !hasPin) errors.push('Enter a location for ' + label + '.');
      if (!Number.isFinite(farm.workersNeeded) || farm.workersNeeded < 1) {
        errors.push(label + ' needs at least 1 worker.');
      }
      if (!farm.skills.length) errors.push('Add a role or skills for ' + label + '.');
      if (!farm.startDate) errors.push('Choose a start date for ' + label + '.');
      if (!farm.duration && !farm.endDate) errors.push('Add a duration for ' + label + '.');
    });
    return {
      ok: errors.length === 0,
      errors: errors,
      farms: farms.slice(0, MAX_FARMS),
      title: title,
      clientId: clientId,
    };
  }

  return {
    MAX_FARMS: MAX_FARMS,
    validateJobPosting: validateJobPosting,
    farmsFromPosting: farmsFromPosting,
    normalizeFarm: normalizeFarm,
  };
});

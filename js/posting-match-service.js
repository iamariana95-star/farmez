/**
 * FarmEZ — one Top 5 agency list for a whole posting (all farms).
 * Per-farm points come from the existing scoreAgencyMatch. This file does not
 * replace that six-weight formula.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FarmEZPostingMatch = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const TOP_N = 5;

  function textList(value) {
    if (Array.isArray(value)) {
      return value.map(function (item) {
        return String(item || '').trim().toLowerCase();
      }).filter(Boolean);
    }
    if (value == null || value === '') return [];
    return String(value).split(/[,;/|]/).map(function (item) {
      return item.trim().toLowerCase();
    }).filter(Boolean);
  }

  function farmsOf(posting, deps) {
    if (deps && typeof deps.farmsFromPosting === 'function') return deps.farmsFromPosting(posting);
    const helper = rootSafe().FarmEZPostingValidation;
    if (helper && typeof helper.farmsFromPosting === 'function') return helper.farmsFromPosting(posting);
    const raw = posting && (posting.farms || posting.farmSites || posting.farm_sites);
    return Array.isArray(raw) ? raw : [];
  }

  function rootSafe() {
    return typeof globalThis !== 'undefined' ? globalThis : {};
  }

  function agencySkillSet(agency) {
    const have = new Set();
    textList(agency && agency.jobTypes)
      .concat(textList(agency && agency.job_types))
      .concat(textList(agency && agency.skills))
      .concat(textList(agency && agency.services))
      .concat(textList(agency && agency.service_types))
      .forEach(function (skill) { have.add(skill); });
    const crew = agency && Array.isArray(agency.crew) ? agency.crew : [];
    crew.forEach(function (worker) {
      textList(worker && (worker.skills || worker.skill_tags || worker.jobTypes)).forEach(function (skill) {
        have.add(skill);
      });
    });
    return have;
  }

  function farmSkillList(farm, posting) {
    const own = textList(farm && farm.skills).concat(textList(farm && (farm.role || farm.roles)));
    if (own.length) return Array.from(new Set(own));
    return textList(posting && posting.skills).concat(textList(posting && (posting.workType || posting.work_type)));
  }

  function skillCovered(needed, have) {
    if (!needed.length) return true;
    if (!have.size) return false;
    return needed.every(function (skill) {
      if (have.has(skill)) return true;
      let hit = false;
      have.forEach(function (known) {
        if (hit) return;
        if (known.indexOf(skill) !== -1 || skill.indexOf(known) !== -1) hit = true;
      });
      return hit;
    });
  }

  function areaList(agency) {
    return textList(agency && (agency.serviceArea || agency.service_area))
      .concat(textList(agency && (agency.serviceAreas || agency.service_areas)))
      .concat(textList(agency && agency.locations));
  }

  function locationCovered(farm, agency) {
    const loc = String((farm && farm.location) || '').trim().toLowerCase();
    if (!loc) return false;
    const areas = areaList(agency);
    if (!areas.length) return false;
    const city = loc.split(',')[0].trim();
    return areas.some(function (area) {
      if (!area) return false;
      if (area.indexOf(city) !== -1 || city.indexOf(area) !== -1) return true;
      if (loc.indexOf(area) !== -1 || area.indexOf(loc) !== -1) return true;
      if (loc.indexOf('negros') !== -1 && area.indexOf('negros') !== -1) return true;
      const skip = { city: true, town: true, province: true, municipality: true };
      const tokens = loc.split(/[\s,]+/).filter(function (token) {
        return token.length > 4 && !skip[token];
      });
      return tokens.some(function (token) { return area.indexOf(token) !== -1; });
    });
  }

  function availableCapacity(agency) {
    const direct = agency && (agency.availableWorkers != null ? agency.availableWorkers : agency.available_workers);
    if (direct != null && direct !== '') {
      const count = Number(direct);
      if (Number.isFinite(count)) return count;
    }
    const crew = agency && Array.isArray(agency.crew) ? agency.crew : [];
    if (!crew.length) return null;
    return crew.filter(function (worker) {
      if (!worker) return false;
      if (worker.is_available === false || worker.is_available === 0) return false;
      if (worker.deployment && worker.deployment.flowId) return false;
      const status = String(worker.status || 'available').trim().toLowerCase();
      if (status === 'deployed' || status === 'assigned' || status === 'unavailable' || status === 'inactive') return false;
      return status === 'available' || status === 'active' || status === '';
    }).length;
  }

  function agencyCoversPosting(agency, farms, posting) {
    if (!agency || !farms.length) return false;
    let left = availableCapacity(agency);
    for (let i = 0; i < farms.length; i += 1) {
      const farm = farms[i];
      const need = Math.max(1, Number(farm.workersNeeded ?? farm.workers_needed) || 1);
      if (!locationCovered(farm, agency)) return false;
      if (!skillCovered(farmSkillList(farm, posting), agencySkillSet(agency))) return false;
      if (left == null || left < need) return false;
      left -= need;
    }
    return true;
  }

  function jobForFarm(posting, farm) {
    const skills = Array.isArray(farm.skills) && farm.skills.length
      ? farm.skills
      : (Array.isArray(posting.skills) ? posting.skills : []);
    return Object.assign({}, posting, {
      location: farm.location || posting.location || '',
      skills: skills,
      workType: skills[0] || posting.workType || posting.work_type || '',
      workersNeeded: Number(farm.workersNeeded ?? farm.workers_needed) || 1,
      farmSites: [farm],
      farms: [farm],
      notes: farm.notes || posting.notes || '',
      startDate: farm.startDate || posting.startDate || '',
      hourlyRate: posting.hourlyRate != null ? posting.hourlyRate : posting.hourly_rate,
    });
  }

  function scoreValue(result) {
    if (typeof result === 'number') return result;
    if (result && typeof result.score === 'number') return result.score;
    return 0;
  }

  function ratingOf(agency) {
    const direct = Number(agency && (agency.rating != null ? agency.rating : (agency.averageRating != null ? agency.averageRating : agency.average_rating)));
    if (Number.isFinite(direct) && direct > 0) return direct;
    const list = (agency && (agency.clientRatings || agency.client_ratings)) || [];
    if (!Array.isArray(list) || !list.length) return 0;
    const sum = list.reduce(function (total, item) {
      return total + (Number(item && item.score) || 0);
    }, 0);
    return sum / list.length;
  }

  function costOf(agency) {
    const candidates = [
      agency && agency.cost,
      agency && agency.hourlyRate,
      agency && agency.rateMin,
      agency && agency.rate_min,
      agency && agency.dailyRate,
    ];
    for (let i = 0; i < candidates.length; i += 1) {
      const number = Number(candidates[i]);
      if (Number.isFinite(number) && number > 0) return number;
    }
    return null;
  }

  function getTopAgenciesForPosting(posting, agencies, deps) {
    const options = deps || {};
    if (typeof options.scoreAgencyMatch !== 'function') {
      throw new Error('scoreAgencyMatch is required');
    }
    const farms = farmsOf(posting || {}, options);
    const excluded = new Set((options.excludeAgencyIds || (posting && posting.excludedAgencyIds) || []).map(String));
    const rows = [];
    (Array.isArray(agencies) ? agencies : []).forEach(function (agency) {
      if (!agency) return;
      const id = String(agency.id || agency.agency_id || '');
      if (id && excluded.has(id)) return;
      if (!agencyCoversPosting(agency, farms, posting || {})) return;
      const perFarm = farms.map(function (farm) {
        return scoreValue(options.scoreAgencyMatch(jobForFarm(posting || {}, farm), agency));
      });
      const average = perFarm.length
        ? perFarm.reduce(function (sum, score) { return sum + score; }, 0) / perFarm.length
        : 0;
      rows.push({
        id: id,
        agencyId: id,
        name: agency.name || agency.agency_name || 'Agency',
        agency: agency,
        score: Math.round(average * 10) / 10,
        perFarmScores: perFarm,
        rating: ratingOf(agency),
        cost: costOf(agency),
      });
    });
    rows.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      if (b.rating !== a.rating) return b.rating - a.rating;
      if (a.cost != null && b.cost != null && a.cost !== b.cost) return a.cost - b.cost;
      return String(a.name).localeCompare(String(b.name));
    });
    return rows.slice(0, TOP_N);
  }

  return {
    TOP_N: TOP_N,
    getTopAgenciesForPosting: getTopAgenciesForPosting,
    agencyCoversPosting: agencyCoversPosting,
    jobForFarm: jobForFarm,
  };
});

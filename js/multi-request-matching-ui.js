/**
 * Client "Agency Matching" view for several open job requests.
 * Depends on FarmEZMultiMatch and a bridge from the client portal.
 */
(function (global) {
  'use strict';

  const Match = () => global.FarmEZMultiMatch;
  let bridge = null;
  let tab = 'combined';
  let sorts = {};
  let compareIds = [];
  let selecting = false;

  function money(value) {
    if (bridge && bridge.formatMoney) return bridge.formatMoney(value);
    const n = Number(value) || 0;
    return '₱' + n.toLocaleString('en-PH');
  }

  function esc(value) {
    if (bridge && bridge.escapeHtml) return bridge.escapeHtml(value);
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function stars(rating) {
    const n = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
    return '★'.repeat(n) + '☆'.repeat(5 - n);
  }

  function sortFor(key) {
    return sorts[key] || 'score';
  }

  function openRequests() {
    const rows = bridge.openRequests ? bridge.openRequests() : [];
    return Match().decorateRequests(rows);
  }

  function agencies() {
    return bridge.agencies ? bridge.agencies() : [];
  }

  function assignments() {
    return bridge.readAssignments ? bridge.readAssignments() : [];
  }

  function categoryMatches(requests, key) {
    const deps = bridge.deps();
    const options = { sort: sortFor(key) };
    if (key === 'combined') return Match().getCombinedMatches(requests, agencies(), deps, options);
    const request = requests.find((item) => String(item.id) === String(key));
    if (!request) return [];
    return Match().getMatchesForRequest(request, agencies(), deps, options);
  }

  function assignmentFor(requestId) {
    return Match().findAssignment(assignments(), requestId);
  }

  function selectedAgencyId(request, requests) {
    if (!request) return '';
    if (tab === 'combined') {
      const ids = requests.map((item) => assignmentFor(item.id)).filter((row) => row && row.status !== 'declined');
      if (ids.length !== requests.length) return '';
      const agencyId = String(ids[0].agency_id);
      const group = ids[0].selection_group_id;
      const same = ids.every((row) => String(row.agency_id) === agencyId && row.assignment_type === 'single_for_all' && row.selection_group_id && row.selection_group_id === group);
      return same ? agencyId : '';
    }
    const row = assignmentFor(request.id);
    if (!row || row.status === 'declined') return '';
    return String(row.agency_id);
  }

  function chipFor(requests, request) {
    if (tab === 'combined') return Match().combinedChip(requests);
    return request ? request.chipLabel : '';
  }

  function cardHtml(row, requests, request) {
    const chosenId = selectedAgencyId(request, requests);
    const chosen = chosenId && chosenId === String(row.agencyId);
    const types = (row.jobTypes || []).join(', ') || '—';
    const checked = compareIds.indexOf(String(row.agencyId)) !== -1;
    const breakdown = (row.perRequest || []).map((part) => (
      '<li><span>' + esc(part.label || 'Request') + '</span><strong>' + esc(part.score) + '%</strong>'
      + '<span>' + esc(part.available) + ' available</span><span>' + esc(money(part.totalCost)) + '</span></li>'
    )).join('');
    return '<article class="mm-card' + (chosen ? ' is-selected' : '') + '">'
      + '<div class="mm-card-top"><h3>' + esc(row.name) + '</h3>'
      + (chosen ? '<span class="mm-selected">Selected</span>' : '')
      + '</div>'
      + '<p class="mm-rating"><span aria-hidden="true">' + stars(row.rating) + '</span> <span>' + esc(Number(row.rating || 0).toFixed(1)) + '</span></p>'
      + '<div class="mm-score-row"><span class="mm-score">' + esc(row.score) + '% match</span>'
      + '<div class="mm-bar" aria-hidden="true"><span style="width:' + Math.max(0, Math.min(100, Number(row.score) || 0)) + '%"></span></div></div>'
      + '<p class="mm-chip">' + esc(chipFor(requests, request)) + '</p>'
      + (breakdown ? '<ul class="mm-break">' + breakdown + '</ul>' : '')
      + '<dl class="mm-meta">'
      + '<div><dt>Workers handled</dt><dd>' + esc(types) + '</dd></div>'
      + '<div><dt>Available</dt><dd>' + esc(row.available) + '</dd></div>'
      + '<div><dt>Service location</dt><dd>' + esc(row.serviceArea || '—') + '</dd></div>'
      + '<div><dt>Daily salary</dt><dd>' + esc(money(row.dailySalary)) + '/day</dd></div>'
      + '<div><dt>Total estimated cost</dt><dd>' + esc(money(row.totalCost)) + '</dd></div>'
      + '</dl>'
      + '<div class="mm-actions">'
      + '<button type="button" class="btn-outline-sm" data-mm-action="profile" data-agency-id="' + esc(row.agencyId) + '">View Agency Profile</button>'
      + '<label class="mm-compare"><input type="checkbox" data-mm-action="compare" data-agency-id="' + esc(row.agencyId) + '"' + (checked ? ' checked' : '') + '> Compare Agency</label>'
      + '<button type="button" class="btn-primary-sm" data-mm-action="select" data-agency-id="' + esc(row.agencyId) + '"' + (chosen ? ' disabled' : '') + '>' + (chosen ? 'Selected' : 'Select Agency') + '</button>'
      + '</div></article>';
  }

  function emptyHtml(requests) {
    const both = requests.length === 2;
    const message = tab === 'combined'
      ? (both
        ? 'No agency can fulfill both requests. Try selecting agencies individually.'
        : 'No agency can fulfill every request. Try selecting agencies individually.')
      : 'No agency with available workers matches this request.';
    const next = requests[0];
    const button = tab === 'combined' && next
      ? '<button type="button" class="btn-primary-sm" data-mm-action="goto" data-tab="' + esc(next.id) + '">Choose agencies individually</button>'
      : '';
    return '<div class="mm-empty"><p>' + message + '</p>' + button + '</div>';
  }

  function summaryHtml(requests) {
    if (!requests.length) {
      return '<p class="mm-empty">Post at least one job request to see agency matches.</p>';
    }
    return '<ol class="mm-summary">' + requests.map((request) => {
      const when = [request.startDate, request.endDate].filter(Boolean).join(' – ') || 'Dates not set';
      return '<li><strong>' + esc(request.summaryLabel) + '</strong><span>' + esc(when) + ' · ' + esc(request.location || 'Location not set') + '</span></li>';
    }).join('') + '</ol>';
  }

  function selectionsHtml(requests) {
    if (requests.length < 2) return '';
    const items = requests.map((request) => {
      const row = assignmentFor(request.id);
      const name = row && row.status !== 'declined' ? row.agency_name : '';
      const locked = row && row.status === 'accepted';
      return '<div class="mm-pick"><span>' + esc(request.tabLabel) + '</span><strong>' + esc(name || 'Not selected') + '</strong>'
        + (locked ? '' : '<button type="button" class="btn-outline-sm" data-mm-action="goto" data-tab="' + esc(request.id) + '">Change</button>')
        + '</div>';
    }).join('');
    return '<div class="mm-selections" aria-label="Your selections"><p>Your selections</p>' + items + '</div>';
  }

  function tabsHtml(requests, counts) {
    const tabs = [];
    if (requests.length >= 2) {
      tabs.push({ id: 'combined', label: Match().combinedLabel(requests), count: counts.combined });
    }
    requests.forEach((request) => {
      tabs.push({ id: String(request.id), label: request.tabLabel, count: counts[request.id] || 0 });
    });
    if (!tabs.length) return '';
    if (!tabs.some((item) => item.id === tab)) tab = tabs[0].id;
    return '<div class="mm-tabs" role="tablist" aria-label="Agency match categories">' + tabs.map((item) => {
      const selected = item.id === tab;
      return '<button type="button" class="mm-tab' + (selected ? ' is-active' : '') + '" role="tab" id="mm-tab-' + esc(item.id) + '" data-mm-action="tab" data-tab="' + esc(item.id) + '" aria-selected="' + (selected ? 'true' : 'false') + '" aria-controls="mm-panel" tabindex="' + (selected ? '0' : '-1') + '">'
        + esc(item.label) + ' <span class="mm-count">' + esc(item.count) + '</span></button>';
    }).join('') + '</div>';
  }

  function ensureTab(requests) {
    const ids = requests.map((request) => String(request.id));
    if (tab === 'combined' && requests.length >= 2) return;
    if (ids.indexOf(String(tab)) === -1) tab = requests.length >= 2 ? 'combined' : (ids[0] || 'combined');
  }

  function render() {
    const root = document.getElementById('multiMatchView');
    if (!root || !bridge || !Match()) return;
    const requests = openRequests();
    ensureTab(requests);
    const counts = { combined: 0 };
    if (requests.length >= 2) counts.combined = categoryMatches(requests, 'combined').length;
    requests.forEach((request) => {
      counts[request.id] = categoryMatches(requests, String(request.id)).length;
    });
    const activeRequest = requests.find((item) => String(item.id) === String(tab)) || null;
    const rows = requests.length ? categoryMatches(requests, tab === 'combined' ? 'combined' : String(activeRequest ? activeRequest.id : '')) : [];
    const sortKey = tab === 'combined' ? 'combined' : String(activeRequest ? activeRequest.id : tab);
    const cards = rows.length
      ? '<div class="mm-grid">' + rows.map((row) => cardHtml(row, requests, activeRequest)).join('') + '</div>'
      : emptyHtml(requests);
    const note = tab === 'combined' && requests.length >= 2
      ? '<p class="mm-note">Combined match % is the average of each request score, weighted by workers needed. Total cost adds each request.</p>'
      : '';
    root.innerHTML = '<div class="dashboard-header-row"><div class="welcome-area"><h1>Agency Matching</h1>'
      + '<p>Compare agencies that can cover every open request, or pick a different agency for each one.</p></div></div>'
      + summaryHtml(requests)
      + selectionsHtml(requests)
      + tabsHtml(requests, counts)
      + '<div class="mm-toolbar"><label for="mmSort">Sort <select id="mmSort">'
      + '<option value="score"' + (sortFor(sortKey) === 'score' ? ' selected' : '') + '>Best Match</option>'
      + '<option value="rating"' + (sortFor(sortKey) === 'rating' ? ' selected' : '') + '>Highest Rating</option>'
      + '<option value="cost"' + (sortFor(sortKey) === 'cost' ? ' selected' : '') + '>Lowest Cost</option>'
      + '</select></label></div>'
      + note
      + '<div id="mm-panel" role="tabpanel" aria-labelledby="mm-tab-' + esc(tab) + '">' + cards + '</div>'
      + compareBarHtml();
    const sort = document.getElementById('mmSort');
    if (sort) {
      sort.addEventListener('change', () => {
        sorts[sortKey] = sort.value;
        render();
      });
    }
    root.style.paddingBottom = compareIds.length >= 2 ? '84px' : '';
  }

  function compareBarHtml() {
    if (compareIds.length < 2) return '';
    return '<div class="mm-compare-bar" role="region" aria-label="Compare agencies"><span>Compare ' + compareIds.length + '</span>'
      + '<button type="button" class="btn-primary-sm" data-mm-action="open-compare">Compare</button>'
      + '<button type="button" class="btn-outline-sm" data-mm-action="clear-compare">Clear</button></div>';
  }

  function currentRows() {
    const requests = openRequests();
    const key = tab === 'combined' ? 'combined' : tab;
    return { requests, rows: categoryMatches(requests, key) };
  }

  function toggleCompare(agencyId, checked) {
    const id = String(agencyId);
    if (!checked) {
      compareIds = compareIds.filter((item) => item !== id);
      render();
      return;
    }
    if (compareIds.indexOf(id) !== -1) return;
    if (compareIds.length >= 3) {
      bridge.alert('info', 'Compare up to 3', 'Clear one agency before adding another.');
      render();
      return;
    }
    compareIds.push(id);
    render();
  }

  function openCompare() {
    const picked = currentRows().rows.filter((row) => compareIds.indexOf(String(row.agencyId)) !== -1);
    if (picked.length < 2) return;
    const modal = document.getElementById('mmCompareModal');
    const body = document.getElementById('mmCompareBody');
    if (!modal || !body) return;
    const headers = picked.map((row) => '<th>' + esc(row.name) + '</th>').join('');
    const line = (label, read) => '<tr><th scope="row">' + label + '</th>' + picked.map((row) => '<td>' + read(row) + '</td>').join('') + '</tr>';
    body.innerHTML = '<table class="mm-compare-table"><thead><tr><th scope="col"> </th>' + headers + '</tr></thead><tbody>'
      + line('Rating', (row) => esc(stars(row.rating) + ' ' + Number(row.rating || 0).toFixed(1)))
      + line('Match %', (row) => esc(row.score + '%'))
      + line('Available workers', (row) => esc(row.available))
      + line('Location', (row) => esc(row.serviceArea || '—'))
      + line('Daily salary', (row) => esc(money(row.dailySalary)))
      + line('Total cost', (row) => esc(money(row.totalCost)))
      + line('Availability', (row) => esc(row.available + ' available'))
      + '</tbody></table>'
      + '<div class="mm-compare-actions">' + picked.map((row) => (
        '<button type="button" class="btn-primary-sm" data-mm-action="select" data-agency-id="' + esc(row.agencyId) + '">Select ' + esc(row.name) + '</button>'
      )).join('') + '</div>';
    modal.style.display = 'flex';
    modal.setAttribute('aria-hidden', 'false');
  }

  function closeCompare() {
    const modal = document.getElementById('mmCompareModal');
    if (!modal) return;
    modal.style.display = 'none';
    modal.setAttribute('aria-hidden', 'true');
  }

  function activeSelectionRequests() {
    const requests = openRequests();
    if (tab === 'combined') return requests;
    const request = requests.find((item) => String(item.id) === String(tab));
    return request ? [request] : [];
  }

  async function selectAgency(agencyId) {
    if (selecting) return;
    selecting = true;
    try {
      const requests = openRequests();
      const targets = activeSelectionRequests();
      const row = categoryMatches(requests, tab === 'combined' ? 'combined' : tab).find((item) => String(item.agencyId) === String(agencyId));
      if (!row || !targets.length) return;
      const list = assignments();
      const type = targets.length > 1 ? 'single_for_all' : 'individual';
      if (type === 'single_for_all') {
        const probe = Match().assignAll(list, targets, row.agency, { costs: {} });
        if (probe.locked) {
          bridge.alert('info', 'Already accepted', 'An agency already accepted one of these requests. That selection stays in place.');
          return;
        }
      } else {
        const probe = Match().assignIndividual(list, targets[0], row.agency, {});
        if (probe.locked) {
          bridge.alert('info', 'Already accepted', 'This request already has an accepted agency.');
          return;
        }
        if (probe.needsSplit) {
          const kept = probe.siblings[0];
          const ok = await bridge.confirm({
            title: 'Change one request?',
            html: '<p>' + esc(row.name) + ' would be assigned to ' + esc(targets[0].tabLabel) + ' only. '
              + esc(kept.agency_name || 'The current agency') + ' stays on the other request as its own assignment.</p>',
            confirmText: 'Change this request',
          });
          if (!ok) return;
        }
      }
      const costBits = targets.map((request) => {
        const part = (row.perRequest || []).find((item) => String(item.requestId) === String(request.id));
        const amount = part ? part.totalCost : row.totalCost;
        return '<li>' + esc(request.tabLabel) + ': ' + esc(money(amount)) + '</li>';
      }).join('');
      const title = type === 'single_for_all'
        ? 'Assign ' + row.name + ' to ' + targets.map((request) => request.tabLabel).join(' and ') + '?'
        : 'Assign ' + row.name + ' to ' + targets[0].tabLabel + '?';
      const confirmed = await bridge.confirm({
        title: title,
        html: '<p>Total estimated cost</p><ul style="text-align:left;">' + costBits + '</ul><p><strong>' + esc(money(row.totalCost)) + '</strong></p>',
        confirmText: 'Assign agency',
      });
      if (!confirmed) return;
      const result = bridge.commit({
        requests: targets,
        agency: row.agency,
        type: type,
        totalCost: row.totalCost,
        perRequest: row.perRequest || [],
        allowSplit: type === 'individual',
      });
      if (!result || result.ok === false) {
        bridge.alert('error', 'Could not assign', (result && result.error) || 'Try again.');
        render();
        return;
      }
      closeCompare();
      compareIds = [];
      bridge.success('Agency selected', row.name + ' is assigned.');
      render();
    } finally {
      selecting = false;
    }
  }

  function onClick(event) {
    const button = event.target.closest('[data-mm-action]');
    if (!button || !document.getElementById('multiMatchView')?.contains(button) && !document.getElementById('mmCompareModal')?.contains(button) && !document.getElementById('mmCompareBarHost')) return;
    const action = button.dataset.mmAction;
    if (action === 'tab' || action === 'goto') {
      tab = button.dataset.tab || 'combined';
      compareIds = [];
      render();
      const selected = document.querySelector('.mm-tab.is-active');
      if (action === 'tab' && selected) selected.focus();
      return;
    }
    if (action === 'profile') {
      bridge.showProfile(button.dataset.agencyId);
      return;
    }
    if (action === 'select') {
      selectAgency(button.dataset.agencyId);
      return;
    }
    if (action === 'open-compare') openCompare();
    if (action === 'clear-compare') {
      compareIds = [];
      render();
    }
  }

  function onChange(event) {
    const input = event.target.closest('[data-mm-action="compare"]');
    if (!input) return;
    toggleCompare(input.dataset.agencyId, input.checked);
  }

  function onKeydown(event) {
    const list = event.target.closest('.mm-tabs');
    if (!list) return;
    const tabs = [...list.querySelectorAll('[role="tab"]')];
    const index = tabs.indexOf(document.activeElement);
    if (index < 0) return;
    let next = index;
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    else return;
    event.preventDefault();
    tabs[next].click();
    tabs[next].focus();
  }

  function open() {
    tab = 'combined';
    if (global.clientPortalShowView) global.clientPortalShowView('matching');
    render();
  }

  function attach(nextBridge) {
    bridge = nextBridge;
    if (!document.body.dataset.mmBound) {
      document.body.dataset.mmBound = '1';
      document.body.addEventListener('click', onClick);
      document.body.addEventListener('change', onChange);
      document.body.addEventListener('keydown', onKeydown);
      document.getElementById('mmCompareClose')?.addEventListener('click', closeCompare);
      document.getElementById('openMultiMatchBtn')?.addEventListener('click', open);
    }
    render();
  }

  function recordLegacySelection(job, agency) {
    if (!bridge || !Match() || !job || !agency) return;
    const days = Match().workDays(job);
    const daily = bridge.deps().dailySalary(job, agency);
    const cost = Match().estimatedCost(daily, job.workersNeeded, days);
    const result = Match().assignIndividual(assignments(), job, agency, { estimated_cost: cost });
    if (result.ok && bridge.writeAssignments) bridge.writeAssignments(result.list);
  }

  global.FarmEZMultiMatchUi = {
    attach,
    render,
    open,
    recordLegacySelection,
  };
})(window);

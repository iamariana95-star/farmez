/**
 * Unit tests for multi-request matching and assignment.
 * Run: node tests/multi-request-matching.test.js
 */
const fs = require('fs');
const path = require('path');
const match = require('../js/multi-request-matching.js');

const failures = [];
function must(label, ok) {
  if (!ok) failures.push(label);
}

const DAYS = 5;
const harvest = {
  id: 'req-h',
  title: 'Harvest crew',
  workType: 'Harvesting',
  skills: ['Harvesting'],
  workersNeeded: 10,
  startDate: '2026-12-01',
  endDate: '2026-12-05',
  location: 'Bacolod City',
  status: 'Matching Agencies',
};
const planting = {
  id: 'req-p',
  title: 'Planting crew',
  workType: 'Planting',
  skills: ['Planting'],
  workersNeeded: 5,
  startDate: '2026-12-01',
  endDate: '2026-12-05',
  location: 'Bacolod City',
  status: 'Matching Agencies',
};

function agency(spec) {
  return {
    id: spec.id,
    name: spec.name,
    rating: spec.rating,
    rate: spec.rate,
    handles: spec.handles,
    available: spec.available,
    scores: spec.scores,
    jobTypes: spec.handles,
    serviceArea: 'Bacolod City',
  };
}

const agencies = [
  agency({ id: 'both1', name: 'Verde', rating: 4.8, rate: 480, handles: ['Harvesting', 'Planting'], available: { 'req-h': 12, 'req-p': 8 }, scores: { 'req-h': 90, 'req-p': 80 } }),
  agency({ id: 'both2', name: 'CaneLink', rating: 4.2, rate: 450, handles: ['Harvesting', 'Planting'], available: { 'req-h': 10, 'req-p': 5 }, scores: { 'req-h': 85, 'req-p': 85 } }),
  agency({ id: 'both3', name: 'StarHarvest', rating: 4.9, rate: 500, handles: ['Harvesting', 'Planting'], available: { 'req-h': 15, 'req-p': 6 }, scores: { 'req-h': 88, 'req-p': 70 } }),
  agency({ id: 'both4', name: 'PlainField', rating: 3.5, rate: 460, handles: ['Harvesting', 'Planting'], available: { 'req-h': 11, 'req-p': 7 }, scores: { 'req-h': 60, 'req-p': 60 } }),
  agency({ id: 'both5', name: 'TwinAcre', rating: 4.0, rate: 470, handles: ['Harvesting', 'Planting'], available: { 'req-h': 10, 'req-p': 5 }, scores: { 'req-h': 70, 'req-p': 75 } }),
  agency({ id: 'hOnly', name: 'HarvestOnly', rating: 4.7, rate: 450, handles: ['Harvesting'], available: { 'req-h': 20, 'req-p': 0 }, scores: { 'req-h': 92, 'req-p': 10 } }),
  agency({ id: 'pOnly', name: 'Seedline', rating: 4.6, rate: 455, handles: ['Planting'], available: { 'req-h': 0, 'req-p': 12 }, scores: { 'req-h': 10, 'req-p': 91 } }),
  agency({ id: 'short', name: 'ShortBench', rating: 5, rate: 490, handles: ['Harvesting', 'Planting'], available: { 'req-h': 4, 'req-p': 2 }, scores: { 'req-h': 95, 'req-p': 95 } }),
  agency({ id: 'none', name: 'Empty Bench', rating: 4, rate: 450, handles: ['Harvesting'], available: { 'req-h': 0, 'req-p': 0 }, scores: { 'req-h': 99, 'req-p': 99 } }),
];

let scoreCalls = 0;
const deps = {
  scoreAgency(request, agencyRow) {
    scoreCalls += 1;
    return { score: agencyRow.scores[request.id] || 0 };
  },
  availableWorkers(request, agencyRow) {
    return agencyRow.available[request.id] || 0;
  },
  dailySalary(request, agencyRow) {
    return agencyRow.rate;
  },
  rating(agencyRow) {
    return agencyRow.rating;
  },
  handlesType(request, agencyRow) {
    return agencyRow.handles.indexOf(request.workType) !== -1;
  },
};

const board = match.buildBoard([harvest, planting], agencies, deps);

must('three categories exist', board.perRequest.length === 2 && board.combinedLabel === 'Matches Both Requests');
must('combined tab is populated', board.combined.length > 0);
must('request tabs are populated', board.perRequest.every((tab) => tab.matches.length > 0));
must('scorer is called instead of a second formula', scoreCalls > 0);

const combinedIds = board.combined.map((row) => row.agencyId);
must('combined excludes harvest-only', combinedIds.indexOf('hOnly') === -1);
must('combined excludes plant-only', combinedIds.indexOf('pOnly') === -1);
must('combined excludes short crew', combinedIds.indexOf('short') === -1);
must('combined excludes zero availability', combinedIds.indexOf('none') === -1);
must('combined is the five full crews', combinedIds.join(',') === 'both1,both2,both3,both5,both4');
must('combined cap is 5', board.combined.length <= 5);
must('combined has no duplicate ids', new Set(combinedIds).size === combinedIds.length);

const harvestIds = board.perRequest[0].matches.map((row) => row.agencyId);
const plantIds = board.perRequest[1].matches.map((row) => row.agencyId);
must('request 1 cap', harvestIds.length <= 5);
must('request 2 cap', plantIds.length <= 5);
must('request 1 unique', new Set(harvestIds).size === harvestIds.length);
must('request 2 unique', new Set(plantIds).size === plantIds.length);
must('request 1 includes harvest-only and not plant-only', harvestIds.indexOf('hOnly') !== -1 && harvestIds.indexOf('pOnly') === -1);
must('request 2 includes plant-only and not harvest-only', plantIds.indexOf('pOnly') !== -1 && plantIds.indexOf('hOnly') === -1);
must('short crew can appear on a single request', harvestIds.indexOf('short') !== -1 || plantIds.indexOf('short') !== -1);
must('an agency may appear in more than one tab', combinedIds.indexOf('both1') !== -1 && harvestIds.indexOf('both1') !== -1);
must('zero availability is excluded from request 1', harvestIds.indexOf('none') === -1);

const both1 = board.combined.find((row) => row.agencyId === 'both1');
must('weighted combined score', both1 && both1.score === 86.7);
must('combined cost is the sum', both1 && both1.totalCost === (480 * 10 * DAYS) + (480 * 5 * DAYS));
must('per-request cost uses days', board.perRequest[0].matches[0].workDays === DAYS);

const tieAgencies = [
  agency({ id: 'a', name: 'A', rating: 3, rate: 450, handles: ['Harvesting'], available: { 'req-h': 10 }, scores: { 'req-h': 80 } }),
  agency({ id: 'b', name: 'B', rating: 5, rate: 500, handles: ['Harvesting'], available: { 'req-h': 10 }, scores: { 'req-h': 80 } }),
  agency({ id: 'c', name: 'C', rating: 5, rate: 460, handles: ['Harvesting'], available: { 'req-h': 10 }, scores: { 'req-h': 80 } }),
];
const tied = match.getMatchesForRequest(harvest, tieAgencies, deps);
must('tie breaks by rating then lower cost', tied.map((row) => row.agencyId).join(',') === 'c,b,a');

const dupes = match.getMatchesForRequest(harvest, [agencies[0], agencies[0]], deps);
must('duplicate agency is listed once', dupes.length === 1);

const single = match.buildBoard([harvest], agencies, deps);
must('single request has no combined list', single.combined.length === 0 && single.perRequest.length === 1 && single.perRequest[0].matches.length > 0);

const three = match.decorateRequests([harvest, planting, { ...harvest, id: 'req-3', workType: 'Harvesting' }]);
must('three requests use Matches All Requests', match.combinedLabel(three) === 'Matches All Requests');
must('two requests use Matches Both Requests', match.combinedLabel(match.decorateRequests([harvest, planting])) === 'Matches Both Requests');

const agencyA = { id: 'A', name: 'Agency A' };
const agencyB = { id: 'B', name: 'Agency B' };
const agencyC = { id: 'C', name: 'Agency C' };
const bothPick = match.assignAll([], [harvest, planting], agencyA, {
  groupId: 'grp-test',
  costs: { 'req-h': 1000, 'req-p': 500 },
});
must('one agency for both creates two assignments', bothPick.ok && bothPick.list.length === 2);
must('both assignments share the agency and group', bothPick.list.every((row) => row.agency_id === 'A' && row.assignment_type === 'single_for_all' && row.selection_group_id === 'grp-test'));
const notes = match.selectionNotes(match.decorateRequests([harvest, planting]), 'single_for_all');
must('combined selection notes the other request', notes[0].alsoAssigned[0].label === 'Farm Request 2' && notes[1].alsoAssigned[0].label === 'Farm Request 1');

let individual = match.assignIndividual([], harvest, agencyB, { estimated_cost: 1000 });
must('request 1 assignment does not create request 2', individual.ok && individual.list.length === 1 && individual.list[0].job_request_id === 'req-h');
individual = match.assignIndividual(individual.list, planting, agencyC, { estimated_cost: 500 });
must('request 2 is saved separately', individual.ok && individual.list.length === 2);
must('request 2 agency is C', match.findAssignment(individual.list, 'req-p').agency_id === 'C');
must('request 1 agency is still B', match.findAssignment(individual.list, 'req-h').agency_id === 'B');

const changed = match.assignIndividual(individual.list, planting, { id: 'D', name: 'Agency D' }, { estimated_cost: 700 });
must('changing request 2 leaves request 1', changed.ok && match.findAssignment(changed.list, 'req-h').agency_id === 'B' && match.findAssignment(changed.list, 'req-p').agency_id === 'D');

const splitAsk = match.assignIndividual(bothPick.list, planting, agencyC, {});
must('changing one side of a both-selection asks first', splitAsk.needsSplit === true && splitAsk.list.length === 2 && match.findAssignment(splitAsk.list, 'req-h').agency_id === 'A');
const split = match.assignIndividual(bothPick.list, planting, agencyC, { allowSplit: true, estimated_cost: 500 });
must('split keeps request 1 agency', split.ok && match.findAssignment(split.list, 'req-h').agency_id === 'A' && match.findAssignment(split.list, 'req-h').assignment_type === 'individual');
must('split assigns only request 2 to the new agency', match.findAssignment(split.list, 'req-p').agency_id === 'C' && match.findAssignment(split.list, 'req-p').selection_group_id == null);

must('accepted flow maps to accepted', match.statusFromFlow('agency_approved') === 'accepted');
must('declined flow maps to declined', match.statusFromFlow('rejected') === 'declined');
must('sent flow stays pending', match.statusFromFlow('request_sent') === 'pending');

const root = path.join(__dirname, '..');
const portal = fs.readFileSync(path.join(root, 'js', 'client-verified-portal.js'), 'utf8');
const service = fs.readFileSync(path.join(root, 'js', 'multi-request-matching.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'Client_Verified_Dashboard.html'), 'utf8');
const ui = fs.readFileSync(path.join(root, 'js', 'multi-request-matching-ui.js'), 'utf8');
must('existing rankAgencies is still in the portal', portal.includes('function rankAgencies'));
must('existing scoreAgencyMatch is still in the portal', portal.includes('function scoreAgencyMatch'));
must('multi-request service does not copy the weight table', !service.includes('skillMatch: 0.30'));
must('dashboard has the matching view', html.includes('id="multiMatchView"'));
must('tabs expose tablist semantics', ui.includes('role="tablist"') && ui.includes('aria-selected'));
must('compare modal exists', html.includes('id="mmCompareModal"'));
must('matching script is included', html.includes('js/multi-request-matching.js'));

if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('multi-request-matching: ok');

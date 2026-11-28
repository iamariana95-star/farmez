const Partnerships = require("../js/partnership-service");

const failures = [];

function must(label, ok) {
  if (!ok) failures.push(label);
}

const flows = [
  {
    id: "flow-declined",
    clientId: "client-1",
    agencyId: "agency-declined",
    agencyName: "Declined Crew",
    flowStatus: "rejected",
    jobTitle: "Planting",
    createdAt: "2026-02-01",
  },
  {
    id: "flow-approved",
    clientId: "client-1",
    agencyId: "agency-green",
    agencyName: "Green Harvest",
    flowStatus: "agency_approved",
    jobTitle: "Harvest two farms",
    jobId: "job-1",
    createdAt: "2026-03-01",
    farmSites: [
      { id: "f1", name: "Farm 1", location: "Bacolod", workersNeeded: 2 },
      { id: "f2", name: "Farm 2", location: "Silay", workersNeeded: 1 },
    ],
    deployment: { siteAssignments: [{ siteId: "f1", workerIds: ["w1"] }] },
  },
  {
    id: "flow-other-client",
    clientId: "client-2",
    agencyId: "agency-green",
    flowStatus: "workers_deployed",
    jobTitle: "Other client job",
    createdAt: "2026-03-02",
  },
  {
    id: "flow-done",
    clientId: "client-1",
    agencyId: "agency-done",
    agencyName: "Finished Hands",
    flowStatus: "job_completed",
    jobTitle: "Completed harvest",
    jobId: "job-9",
    createdAt: "2026-01-15",
    contractFileUrl: "https://files.example/contract.pdf",
    farms: [{ id: "f9", name: "Farm 1", workersNeeded: 3 }],
    deployment: { siteAssignments: [{ siteId: "f9", workerIds: ["w2", "w3"] }] },
  },
];

const agencies = {
  "agency-green": {
    name: "Green Harvest",
    repName: "Ana Reyes",
    phone: "09170001111",
    email: "ana@green.example",
    serviceArea: "Negros Occidental",
  },
  "agency-done": {
    name: "Finished Hands",
    phone: "09170002222",
    email: "done@example",
    serviceArea: "Bacolod",
  },
};

const cards = Partnerships.partnershipsForClient(flows, agencies, "client-1");
const ids = cards.map((card) => card.agencyId);

must("declined agency is excluded", !ids.includes("agency-declined"));
must("approved agency is included", ids.includes("agency-green"));
must("other client's flow is not mixed in", cards.every((card) => card.postings.every((posting) => posting.title !== "Other client job")));
must("pending contract badge", cards.find((card) => card.agencyId === "agency-green").badge === "PENDING_CONTRACT");
must("completed tab", cards.find((card) => card.agencyId === "agency-done").tab === "completed");
must("uses agency contact fields", cards.find((card) => card.agencyId === "agency-green").contact === "Ana Reyes");
must("counts deployed workers on a farm", cards.find((card) => card.agencyId === "agency-done").postings[0].farms[0].deployedWorkers === 2);

const contract = {
  clientId: "client-1",
  agencyId: "agency-green",
  contract: { fileName: "signed.pdf", fileData: "data:application/pdf,abc" },
};

must("another client cannot view the contract", Partnerships.canViewContract(contract, { id: "client-9", role: "client" }) === false);
must("owning client can view the contract", Partnerships.canViewContract(contract, { id: "client-1", role: "client" }) === true);
must("assigned agency can view the contract", Partnerships.canViewContract(contract, { id: "agency-green", role: "agency" }) === true);
must("missing viewer is rejected", Partnerships.canViewContract(contract, {}) === false);

if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}

console.log("partnership: ok");

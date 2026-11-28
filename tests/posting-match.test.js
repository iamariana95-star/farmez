const { getTopAgenciesForPosting } = require("../js/posting-match-service");

const failures = [];

function must(label, ok) {
  if (!ok) failures.push(label);
}

const posting = {
  title: "Sugar harvest",
  clientId: "client-1",
  skills: ["Harvesting"],
  hourlyRate: 480,
  farms: [
    { id: "f1", name: "Farm 1", location: "Bacolod City, Negros Occidental", workersNeeded: 2, skills: ["Harvesting"], startDate: "2026-12-01", duration: "2 weeks" },
    { id: "f2", name: "Farm 2", location: "Silay City, Negros Occidental", workersNeeded: 1, skills: ["Harvesting"], startDate: "2026-12-03", duration: "1 week" },
  ],
};

function scoreAgencyMatch(job, agency) {
  return { score: Number(agency.baseScore) + Number(job.workersNeeded || 0) };
}

const agencies = [
  { id: "cover", name: "Cover All", serviceArea: "Bacolod City, Silay City", jobTypes: ["Harvesting"], availableWorkers: 6, rating: 4.5, hourlyRate: 470, baseScore: 70 },
  { id: "one-farm", name: "Bacolod Only", serviceArea: "Bacolod City", jobTypes: ["Harvesting"], availableWorkers: 8, rating: 5, hourlyRate: 400, baseScore: 90 },
  { id: "skills", name: "Wrong Skills", serviceArea: "Bacolod City, Silay City", jobTypes: ["Weeding"], availableWorkers: 8, rating: 5, baseScore: 90 },
  { id: "thin", name: "Too Few Workers", serviceArea: "Bacolod City, Silay City", jobTypes: ["Harvesting"], availableWorkers: 2, rating: 5, baseScore: 90 },
  { id: "high-cost", name: "Higher Cost", serviceArea: "Negros Occidental", jobTypes: ["Harvesting"], availableWorkers: 6, rating: 4, hourlyRate: 520, baseScore: 60 },
  { id: "low-cost", name: "Lower Cost", serviceArea: "Negros Occidental", jobTypes: ["Harvesting"], availableWorkers: 6, rating: 4, hourlyRate: 450, baseScore: 60 },
  { id: "better-rating", name: "Better Rating", serviceArea: "Negros Occidental", jobTypes: ["Harvesting"], availableWorkers: 6, rating: 4.8, hourlyRate: 600, baseScore: 60 },
];

const top = getTopAgenciesForPosting(posting, agencies, { scoreAgencyMatch });
const ids = top.map((row) => row.id);

must("ineligible agencies stay out", !ids.includes("one-farm") && !ids.includes("skills") && !ids.includes("thin"));
must("eligible agencies are returned", ids.includes("cover") && ids.includes("low-cost") && ids.includes("high-cost") && ids.includes("better-rating"));
must("at most five", top.length <= 5);
must("highest average score is first", ids[0] === "cover");

const cover = top.find((row) => row.id === "cover");
must("score is the average of per-farm scores", cover && cover.perFarmScores.join(",") === "72,71" && cover.score === 71.5);

const tied = top.filter((row) => row.score === 61.5).map((row) => row.id);
must("rating then lower cost breaks ties", tied.join(",") === "better-rating,low-cost,high-cost");

const excluded = getTopAgenciesForPosting(posting, agencies, {
  scoreAgencyMatch,
  excludeAgencyIds: ["cover"],
});
must("excluded agency is omitted", !excluded.some((row) => row.id === "cover"));

let threw = false;
try {
  getTopAgenciesForPosting(posting, agencies, {});
} catch (error) {
  threw = /scoreAgencyMatch/.test(error.message);
}
must("scorer is required", threw);

const many = [];
for (let i = 0; i < 8; i += 1) {
  many.push({
    id: "ag-" + i,
    name: "Agency " + i,
    serviceArea: "Bacolod City, Silay City",
    jobTypes: ["Harvesting"],
    availableWorkers: 10,
    rating: i,
    hourlyRate: 500 - i,
    baseScore: 10,
  });
}
const capped = getTopAgenciesForPosting(posting, many, { scoreAgencyMatch });
must("returns at most 5", capped.length === 5);
must("higher rating wins equal scores", capped[0].id === "ag-7");

if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}

console.log("posting-match: ok");

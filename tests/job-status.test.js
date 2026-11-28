const Flow = require("../js/job-request-flow");

const failures = [];

function must(label, ok) {
  if (!ok) failures.push(label);
}

function rejects(from, to) {
  try {
    Flow.assertLifecycleTransition(from, to);
    return false;
  } catch (error) {
    return error && error.code === "invalid_transition";
  }
}

const allowed = [
  ["request_posted", "request_sent"],
  ["request_sent", "agency_approved"],
  ["request_sent", "rejected"],
  ["WAITING_FOR_CONFIRMATION", "DECLINED"],
  ["WAITING_FOR_CONFIRMATION", "WAITING_FOR_CONTRACT_UPLOAD"],
  ["agency_approved", "agreement_confirmed"],
  ["agreement_confirmed", "workers_deployed"],
  ["workers_deployed", "job_completed"],
  ["job_in_progress", "job_completed"],
  ["DEPLOYED", "COMPLETED"],
];

allowed.forEach(function (pair) {
  let ok = true;
  try {
    Flow.assertLifecycleTransition(pair[0], pair[1]);
  } catch (error) {
    ok = false;
  }
  must("allows " + pair[0] + " → " + pair[1], ok);
});

must("blocks skipping to deploy", rejects("request_sent", "workers_deployed"));
must("blocks deploy before the contract", rejects("agency_approved", "workers_deployed"));
must("blocks reopening a decline", rejects("rejected", "agency_approved"));
must("blocks leaving completed", rejects("job_completed", "workers_deployed"));
must("blocks declining after the contract step", rejects("agreement_confirmed", "rejected"));
must("maps contract uploaded", Flow.LIFECYCLE.CONTRACT_UPLOADED === "agreement_confirmed");
must("maps deployed", Flow.LIFECYCLE.DEPLOYED === "workers_deployed");

let badType = false;
try {
  Flow.validateContractUpload({
    fileName: "notes.txt",
    fileData: "data:text/plain,hello",
    mimeType: "text/plain",
    size: 20,
  });
} catch (error) {
  badType = /PDF or image/.test(error.message);
}
must("rejects a non-pdf non-image contract", badType);

let bigFile = false;
try {
  Flow.validateContractUpload({
    fileName: "contract.pdf",
    fileData: "data:application/pdf,abc",
    mimeType: "application/pdf",
    size: 2 * 1024 * 1024,
  });
} catch (error) {
  bigFile = /900 KB/.test(error.message);
}
must("rejects an oversized contract", bigFile);

const okFile = Flow.validateContractUpload({
  fileName: "notarized.jpg",
  fileData: "data:image/jpeg,abc",
  mimeType: "image/jpeg",
  size: 1200,
});
must("accepts a jpeg contract", okFile && okFile.fileName === "notarized.jpg");

if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}

console.log("job-status: ok");

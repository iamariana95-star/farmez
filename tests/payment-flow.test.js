const Flow = require("../js/job-request-flow");

const failures = [];

function must(label, ok) {
  if (!ok) failures.push(label);
  else console.log("PASS", label);
}

function sampleFlow() {
  return {
    id: "job-1__ag-1",
    jobId: "job-1",
    agencyId: "ag-1",
    clientId: "client-1",
    jobTitle: "Harvest",
    clientName: "Farm owner",
    agencyName: "Agency",
    flowStatus: "workers_deployed",
    hourlyRate: 500,
    startDate: "2026-01-01",
    endDate: "2026-01-03",
    deployment: {
      status: "deployed",
      workerIds: ["w1", "w2"],
      startDate: "2026-01-01",
      endDate: "2026-01-03",
    },
    offer: { workerDailySalary: 500, availableWorkers: 2 },
  };
}

const proof = {
  fileName: "receipt.jpg",
  fileData: "data:image/jpeg;base64,abc",
  mimeType: "image/jpeg",
};

let notReady = false;
try {
  Flow.confirmOwnerCompletion({ id: "x", flowStatus: "request_sent", deployment: { workerIds: [] } });
} catch (error) {
  notReady = /Deploy workers/.test(error.message);
}
must("blocks payment before workers are deployed", notReady);

const flow = sampleFlow();
Flow.confirmOwnerCompletion(flow);
const quote = Flow.settlementQuote(flow);
must("summary uses the contract quote", flow.settlement.total === quote.total && quote.total === 3300);
must("summary is not a processed payment", flow.settlement.processed === false && flow.settlement.gateway === "none");
must("summary status is summary", flow.settlement.status === "summary");
must("opening payment issues a reference without marking it paid", /^FEZ-/.test(flow.settlement.transactionRef) && flow.settlement.status === "summary" && !flow.settlement.agencyConfirmedAt);
Flow.acknowledgePaymentVisit(flow);
const seenAt = flow.settlement.instructionsSeenAt;
must("finishing the three steps leaves the payment pending", flow.settlement.status === "summary" && !!seenAt && !flow.settlement.agencyConfirmedAt);
Flow.acknowledgePaymentVisit(flow);
Flow.confirmOwnerCompletion(flow);
must("opening payment again keeps the same finished step", flow.settlement.instructionsSeenAt === seenAt && flow.settlement.status === "summary");

const visit = sampleFlow();
visit.id = "job-9__ag-9";
visit.jobId = "job-9";
Flow.confirmOwnerCompletion(visit);
const visitRef = visit.settlement.transactionRef;
Flow.confirmOwnerCompletion(visit);
must("the same job keeps one payment reference", visit.settlement.transactionRef === visitRef && visit.settlement.status === "summary");
Flow.verifyAndReleasePayment(visit);
must("agency can verify an in-person payment that is still a summary", visit.settlement.status === "paid" && !!visit.settlement.agencyConfirmedAt && visit.settlement.total === 3300);

let missing = false;
try {
  Flow.recordOwnerPayment(flow, { method: "external_transfer", transactionRef: "AB" });
} catch (error) {
  missing = /reference|photo|JPG/.test(error.message);
}
must("rejects missing or short payment details", missing);
must("invalid details do not submit the proof", flow.settlement.status === "summary");

let badAmountKept = false;
try {
  Flow.recordOwnerPayment(flow, {
    method: "external_transfer",
    transactionRef: "GCASH1234",
    total: 1,
    wages: 1,
    fee: 1,
    proof,
  });
  badAmountKept = flow.settlement.total === 3300 && flow.settlement.wages === 3000 && flow.settlement.fee === 300;
} catch (error) {
  badAmountKept = false;
}
must("ignores amounts sent by the browser", badAmountKept);
must("successful proof waits for the agency", flow.settlement.status === "awaiting_agency");
must("proof is marked as not processed", flow.settlement.processed === false);

let duplicate = false;
try {
  Flow.recordOwnerPayment(flow, { method: "external_transfer", transactionRef: "GCASH9999", proof });
} catch (error) {
  duplicate = /already submitted/.test(error.message);
}
must("blocks a duplicate submission", duplicate);
must("duplicate attempt keeps the first reference", flow.settlement.transactionRef === "GCASH1234");

Flow.cancelOwnerPayment(flow);
must("client can cancel a proof that is still waiting", flow.settlement.status === "cancelled" && flow.settlement.paidAt === "");

Flow.recordOwnerPayment(flow, { method: "pay_in_person", transactionRef: "CASH5678", proof });
must("a cancelled proof can be submitted again", flow.settlement.status === "awaiting_agency" && flow.settlement.transactionRef === "CASH5678");

Flow.rejectOwnerPayment(flow, "Reference does not match the photo.");
must("agency can reject the proof", flow.settlement.status === "rejected" && flow.settlement.paidAt === "");
must("rejected proof is not processed", flow.settlement.processed === false);

Flow.recordOwnerPayment(flow, { method: "external_transfer", transactionRef: "MAYA4321", proof });
Flow.verifyAndReleasePayment(flow);
must("agency verification records a receipt", !!flow.settlement.receipt?.id && flow.settlement.status === "paid");
must("verification still is not a gateway charge", flow.settlement.processed === false && flow.settlement.gateway === "none");
must("verified amount stays the quoted total", flow.settlement.total === 3300 && flow.settlement.agencyNet === 3000);

let clientPaid = false;
try {
  Flow.recordOwnerPayment(flow, { method: "external_transfer", transactionRef: "AGAIN123", proof });
} catch (error) {
  clientPaid = /already submitted/.test(error.message);
}
must("client cannot submit again after verification", clientPaid);

const refunded = Flow.recordManualRefund(flow, "Manual ledger entry.");
must("admin refund is a manual ledger status", refunded.settlement.status === "refunded" && refunded.settlement.refund.processed === false);

let earlyRefund = false;
try {
  const other = sampleFlow();
  other.id = "job-2__ag-1";
  Flow.confirmOwnerCompletion(other);
  Flow.recordManualRefund(other);
} catch (error) {
  earlyRefund = /verified ledger/.test(error.message);
}
must("refund requires a verified record", earlyRefund);

if (failures.length) {
  console.error("FAIL");
  failures.forEach((label) => console.error(" -", label));
  process.exit(1);
}
console.log("All payment flow checks passed.");

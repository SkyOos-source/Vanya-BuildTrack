import assert from "node:assert/strict";
import test from "node:test";
import {
  attendance,
  activities,
  expenses,
  materialAllocations,
  materialUsageLogs,
  materials,
  payments,
  people,
  projects,
  quotations,
  restoreStoreSnapshot,
  snapshotStore
} from "../src/data/store";
import { getReport } from "../src/features/reports/service";

test("monthly reports filter transactions and summarize cash and material totals", () => {
  const original = snapshotStore();
  try {
    projects.push({
      id: "report-site",
      name: "Monthly site",
      site: "North site",
      engineer: "Test engineer",
      client: "Test client",
      status: "Active",
      progress: 45,
      budget: 1000,
      spent: 0,
      dueDate: "30 Apr 2026",
      image: ""
    });
    expenses.push(
      { id: "logged-apr", project: "Monthly site", category: "Other", description: "Fuel", amount: 25.5, date: "15 Apr 2026", submittedBy: "Engineer", status: "Logged", entryType: "log" },
      { id: "paid-apr", project: "Monthly site", category: "Other", description: "Tools", amount: 15, date: "20 Apr 2026", submittedBy: "Engineer", status: "Paid", entryType: "request" },
      { id: "pending-apr", project: "Monthly site", category: "Other", description: "Pending", amount: 100, date: "20 Apr 2026", submittedBy: "Engineer", status: "Pending review", entryType: "request" },
      { id: "logged-mar", project: "Monthly site", category: "Other", description: "Earlier", amount: 70, date: "20 Mar 2026", submittedBy: "Engineer", status: "Logged", entryType: "log" }
    );
    payments.push(
      { id: "payment-apr", project: "Monthly site", amount: 200, method: "Cash", recordedBy: "Client", recordedByRole: "Client", date: "18 Apr 2026" },
      { id: "payment-mar", project: "Monthly site", amount: 900, method: "Online", recordedBy: "Client", recordedByRole: "Client", date: "18 Mar 2026" }
    );
    materials.push({
      id: "report-stock",
      material: "Cement",
      category: "Cement",
      received: "20 bags",
      used: "12 bags",
      stock: "8 bags",
      lastUpdated: "Apr 2026"
    });
    materialUsageLogs.push(
      { id: "usage-apr", allocationId: "allocation-apr", material: "Cement", project: "Monthly site", quantity: 3, unit: "bags", engineer: "Test engineer", loggedAt: "Apr 18, 2026, 9:00 AM" },
      { id: "usage-mar", allocationId: "allocation-mar", material: "Cement", project: "Monthly site", quantity: 5, unit: "bags", engineer: "Test engineer", loggedAt: "Mar 18, 2026, 9:00 AM" }
    );
    materialAllocations.push({
      id: "allocation-apr",
      material: "Cement",
      project: "Monthly site",
      engineer: "Test engineer",
      quantity: 3,
      unit: "bags",
      usedQuantity: 3,
      assignedAt: "Apr 18, 2026, 9:00 AM",
      assignedBy: "Owner"
    });
    activities.push(
      { id: "progress-apr", actor: "Engineer", action: "Progress update", project: "Monthly site", time: "Just now", kind: "progress", createdAt: "2026-04-15T10:00:00.000Z" },
      { id: "progress-mar", actor: "Engineer", action: "Earlier update", project: "Monthly site", time: "Earlier", kind: "progress", createdAt: "2026-03-15T10:00:00.000Z" }
    );

    const expensesReport = getReport("expenses", "2026-04").body;
    assert.equal(expensesReport.month, "2026-04");
    assert.equal(expensesReport.summary.totalExpenses, 40.5);
    assert.equal(expensesReport.summary.cashOut, 40.5);
    assert.equal(expensesReport.summary.cashIn, 200);
    assert.deepEqual(expensesReport.records.map((record: { id: string }) => record.id), ["logged-apr", "paid-apr", "payment-apr"]);

    const materialsReport = getReport("materials", "2026-04").body;
    assert.deepEqual(materialsReport.summary.currentStock, [{ material: "Cement", quantity: 8, unit: "bags" }]);
    assert.deepEqual(materialsReport.summary.used, [{ material: "Cement", quantity: 3, unit: "bags" }]);

    const progressReport = getReport("progress", "2026-04").body;
    assert.equal(progressReport.summary.siteCount, 1);
    assert.equal(progressReport.summary.updatesCount, 1);
    assert.deepEqual(progressReport.records[0].updates.map((update: { id: string }) => update.id), ["progress-apr"]);
  } finally {
    restoreStoreSnapshot(original);
  }
});

test("monthly reports reject malformed month values", () => {
  const response = getReport("expenses", "2026-13");
  assert.equal(response.status, 400);
});

test("project financial reports paginate and aggregate records on the backend", () => {
  const original = snapshotStore();
  try {
    for (const name of ["Financial A", "Financial B", "Financial C"]) {
      projects.push({
        id: name,
        name,
        site: `${name} site`,
        engineer: "Test engineer",
        client: "Test client",
        status: "Active",
        progress: 0,
        budget: 1000,
        spent: 0,
        dueDate: "30 Apr 2026",
        image: ""
      });
    }
    quotations.push(
      { id: "financial-quote-apr", project: "Financial B", title: "Work", client: "Test client", amount: 200, date: "15 Apr 2026", status: "Available" },
      { id: "financial-quote-mar", project: "Financial B", title: "Earlier", client: "Test client", amount: 100, date: "15 Mar 2026", status: "Available" }
    );
    payments.push({
      id: "financial-payment-apr",
      project: "Financial B",
      amount: 500,
      method: "Cash",
      recordedBy: "Owner",
      recordedByRole: "Owner",
      date: "18 Apr 2026"
    });
    expenses.push({
      id: "financial-expense-apr",
      project: "Financial B",
      category: "Other",
      description: "Materials",
      amount: 125,
      date: "20 Apr 2026",
      submittedBy: "Owner",
      status: "Logged",
      entryType: "log"
    });

    const report = getReport("project-financials", "2026-04", 2, 1).body;
    assert.deepEqual(report.pagination, { page: 2, pageSize: 1, totalItems: 3, totalPages: 3 });
    assert.deepEqual(report.records.map((record: { project: { name: string } }) => record.project.name), ["Financial B"]);
    const financialB = report.records[0];
    assert.equal(financialB.quotations, 1);
    assert.equal(financialB.payments, 1);
    assert.equal(financialB.revenue, 500);
    assert.equal(financialB.expenses, 1);
    assert.equal(financialB.expenditure, 125);
    assert.equal(financialB.profit, 375);

    const filtered = getReport("project-financials", "2026-04", 1, 10, "Financial C").body;
    assert.equal(filtered.pagination.totalItems, 1);
    assert.deepEqual(filtered.records.map((record: { project: { name: string } }) => record.project.name), ["Financial C"]);
    assert.equal(getReport("project-financials", "2026-04", 99, 1).body.pagination.page, 3);
    assert.equal(getReport("project-financials", "2026-13", 1, 10).status, 400);
    assert.equal(getReport("project-financials", "2026-04", 0, 10).status, 400);
    assert.equal(getReport("project-financials", "2026-04", 1, 101).status, 400);
  } finally {
    restoreStoreSnapshot(original);
  }
});

test("monthly attendance reports include staff roles and calculate regularized and recorded hours", () => {
  const original = snapshotStore();
  try {
    const now = new Date();
    const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const month = date.slice(0, 7);
    const capturedAt = (hour: number) => new Date(
      now.getFullYear(), now.getMonth(), now.getDate(), hour
    ).toISOString();
    people.push(
      { id: "attendance-report-engineer", name: "Report Engineer", role: "Site Engineer", project: "", email: "report-engineer@example.test" },
      { id: "attendance-report-manager", name: "Report Manager", role: "Project Manager", project: "", email: "report-manager@example.test" }
    );
    attendance.push(
      {
        id: "attendance-report-regularized",
        engineer: "Report Engineer",
        present: "—",
        shift: "Full day",
        status: "Present",
        evidence: "Check-out regularized",
        date,
        checkIn: { image: "", capturedAt: capturedAt(8), latitude: 0, longitude: 0, accuracy: 0 },
        checkoutRegularization: {
          capturedAt: capturedAt(16),
          reason: "Missed check-out",
          regularizedBy: "Owner",
          regularizedAt: capturedAt(17)
        }
      },
      {
        id: "attendance-report-manager-record",
        engineer: "Report Manager",
        present: "—",
        shift: "Full day",
        status: "Present",
        evidence: "Check-in and check-out photos",
        date,
        checkIn: { image: "", capturedAt: capturedAt(9), latitude: 0, longitude: 0, accuracy: 0 },
        checkOut: { image: "", capturedAt: capturedAt(17), latitude: 0, longitude: 0, accuracy: 0 }
      }
    );

    const report = getReport("attendance", month).body;
    const regularizedRecord = report.records.find((record: { id: string }) => record.id === "attendance-report-regularized");
    const managerRecord = report.records.find((record: { id: string }) => record.id === "attendance-report-manager-record");
    assert.equal(regularizedRecord.role, "Site Engineer");
    assert.equal(regularizedRecord.durationMinutes, 480);
    assert.equal(regularizedRecord.checkOutAt, capturedAt(16));
    assert.equal(managerRecord.role, "Project Manager");
    assert.equal(managerRecord.durationMinutes, 480);
    assert.equal("checkIn" in regularizedRecord, false);
    assert.equal(report.summary.durationMinutes, report.records.reduce(
      (total: number, record: { durationMinutes?: number }) => total + (record.durationMinutes ?? 0),
      0
    ));
  } finally {
    restoreStoreSnapshot(original);
  }
});

import assert from "node:assert/strict";
import test from "node:test";
import {
  activities,
  attendance,
  attendanceLeaveRequests,
  attendanceRegularizationRequests,
  expenseAllocations,
  expenses,
  materialAllocations,
  materialCategories,
  materialRequests,
  materialUsageLogs,
  materials,
  ownerAccounts,
  ownerAuditLogs,
  paymentRequests,
  payments,
  pushSubscriptions,
  restoreStoreSnapshot,
  saveStore,
  siteVisits,
  snapshotStore,
  workRequests
} from "../src/data/store";
import { updateMyProfile } from "../src/features/profiles/service";

test("renaming an owner updates their identity references across workspace records", async () => {
  const original = snapshotStore();
  const email = "profile-owner-workflow@example.test";
  const previousName = "Old Owner Name";
  const nextName = "Updated Owner Name";
  try {
    ownerAccounts.push({ email, name: previousName, salt: "test-salt", passwordHash: "test-hash" });
    activities.push({ id: "owner-profile-activity", actor: previousName, action: "updated", project: "Site", time: "Today", kind: "progress" });
    attendance.push({
      id: "owner-profile-attendance",
      engineer: "Engineer",
      present: "—",
      shift: "Full day",
      status: "Scheduled",
      evidence: "None",
      checkoutRegularization: { capturedAt: "2026-12-01T10:00:00.000Z", reason: "Correction", regularizedBy: previousName, regularizedAt: "2026-12-01T11:00:00.000Z" }
    });
    attendanceLeaveRequests.push({ id: "owner-profile-leave", engineer: "Engineer", date: "2026-12-02", reason: "Leave", requestedAt: "2026-12-01", status: "Approved", reviewedBy: previousName });
    attendanceRegularizationRequests.push({ id: "owner-profile-regularization", attendanceId: "attendance", engineer: "Engineer", date: "2026-12-02", capturedAt: "2026-12-02T10:00:00.000Z", reason: "Correction", requestedAt: "2026-12-02", status: "Approved", reviewedBy: previousName });
    expenseAllocations.push({ id: "owner-profile-expense-allocation", engineer: "Engineer", project: "Site", amount: 1, assignedAt: "Today", assignedBy: previousName, editedBy: previousName });
    expenses.push({ id: "owner-profile-expense", category: "Other", description: "Expense", amount: 1, date: "Today", submittedBy: previousName, status: "Logged" });
    materialAllocations.push({
      id: "owner-profile-material-allocation",
      material: "Cement",
      project: "Site",
      engineer: "Engineer",
      quantity: 1,
      unit: "bags",
      usedQuantity: 0,
      returnedQuantity: 0,
      assignedAt: "Today",
      assignedBy: previousName,
      editedBy: previousName,
      returnedBy: previousName
    });
    materialCategories.push({ id: "owner-profile-category", name: "Cement", createdAt: "Today", createdBy: previousName });
    materialRequests.push({ id: "owner-profile-material-request", material: "Cement", project: "Site", quantity: "1 bag", requestedBy: previousName, requestedAt: "Today", status: "Approved", reviewedBy: previousName });
    materialUsageLogs.push({ id: "owner-profile-usage", allocationId: "allocation", material: "Cement", project: "Site", quantity: 1, unit: "bags", engineer: "Engineer", loggedBy: previousName, loggedAt: "Today" });
    materials.push({ id: "owner-profile-material", material: "Cement", received: "1 bag", used: "0", stock: "1 bag", lastUpdated: "Today", submittedBy: previousName });
    ownerAuditLogs.push({ id: "owner-profile-audit", ownerName: previousName, ownerEmail: email, action: "Updated", resource: "profile", createdAt: "Today" });
    paymentRequests.push({ id: "owner-profile-payment-request", project: "Site", amount: 1, requestedBy: previousName, requestedByEmail: email, requestedAt: "Today", status: "Pending", editedBy: previousName });
    payments.push({ id: "owner-profile-payment", project: "Site", amount: 1, method: "Cash", recordedBy: previousName, recordedByRole: "Owner", date: "Today", editedBy: previousName });
    pushSubscriptions.push({ endpoint: "https://example.test/push", keys: { p256dh: "key", auth: "auth" }, role: "owner", userName: previousName, userEmail: email });
    siteVisits.push({ id: "owner-profile-visit", project: "Site", site: "Site", engineer: previousName, date: "2026-12-01", status: "Checked in" });
    workRequests.push({ id: "owner-profile-work-request", project: "Site", requestedBy: "Engineer", requesterEmail: "engineer@example.test", description: "Work", photos: [], requestedAt: "Today", status: "Approved", reviewedBy: previousName });

    const response = await updateMyProfile("owner", email, { name: nextName, email }, {
      name: previousName,
      email,
      role: "owner"
    });

    assert.equal(response.body.profile.name, nextName);
    assert.equal(activities.find((item) => item.id === "owner-profile-activity")?.actor, nextName);
    assert.equal(attendance.find((item) => item.id === "owner-profile-attendance")?.checkoutRegularization?.regularizedBy, nextName);
    assert.equal(attendanceLeaveRequests.find((item) => item.id === "owner-profile-leave")?.reviewedBy, nextName);
    assert.equal(attendanceRegularizationRequests.find((item) => item.id === "owner-profile-regularization")?.reviewedBy, nextName);
    assert.equal(expenseAllocations.find((item) => item.id === "owner-profile-expense-allocation")?.assignedBy, nextName);
    assert.equal(expenses.find((item) => item.id === "owner-profile-expense")?.submittedBy, nextName);
    assert.equal(materialAllocations.find((item) => item.id === "owner-profile-material-allocation")?.returnedBy, nextName);
    assert.equal(materialCategories.find((item) => item.id === "owner-profile-category")?.createdBy, nextName);
    assert.equal(materialRequests.find((item) => item.id === "owner-profile-material-request")?.reviewedBy, nextName);
    assert.equal(materialUsageLogs.find((item) => item.id === "owner-profile-usage")?.loggedBy, nextName);
    assert.equal(materials.find((item) => item.id === "owner-profile-material")?.submittedBy, nextName);
    assert.equal(ownerAuditLogs.find((item) => item.id === "owner-profile-audit")?.ownerName, nextName);
    assert.equal(paymentRequests.find((item) => item.id === "owner-profile-payment-request")?.requestedBy, nextName);
    assert.equal(payments.find((item) => item.id === "owner-profile-payment")?.recordedBy, nextName);
    assert.equal(pushSubscriptions.find((item) => item.endpoint === "https://example.test/push")?.userName, nextName);
    assert.equal(siteVisits.find((item) => item.id === "owner-profile-visit")?.engineer, nextName);
    assert.equal(workRequests.find((item) => item.id === "owner-profile-work-request")?.reviewedBy, nextName);
  } finally {
    restoreStoreSnapshot(original);
    await saveStore();
  }
});

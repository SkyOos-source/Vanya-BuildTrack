import assert from "node:assert/strict";
import test from "node:test";
import type { Request } from "express";
import { attendance, attendanceLeaveRequests, attendanceRegularizationRequests, expenseAllocations, expenses, feedback, materialAllocations, materialRequests, materialUsageLogs, ownerAccounts, ownerProfiles, paymentRequests, people, projects, quotations, siteVisits, type Attendance, type AttendanceLeaveRequest, type AttendanceRegularizationRequest, type Project, type Quote } from "../src/data/store";
import { authorizeApiRequest, scopeApiResponse, scopeWorkspaceUpdate } from "../src/features/auth/access";
import type { AuthenticatedSession } from "../src/features/auth/session";
import { createAttendanceLeaveRequest, listAttendanceLeaveRequests, reviewAttendanceLeaveRequest } from "../src/features/attendance/service";
import { createProject } from "../src/features/projects/service";
import { createPerson, updatePerson } from "../src/features/people/service";
import { getWorkspaceOwnerContacts } from "../src/features/profiles/service";
import { updateSiteVisit } from "../src/features/site-visits/service";

const employee: AuthenticatedSession = { name: "Engineer One", email: "engineer@example.com", role: "employee" };
const client: AuthenticatedSession = { name: "Client One", email: "client@example.com", role: "client" };
const owner: AuthenticatedSession = { name: "Owner One", email: "owner@example.com", role: "owner" };
const projectManager: AuthenticatedSession = { name: "Manager One", email: "manager@example.com", role: "project_manager" };

function project(id: string, name: string, engineer: string, clientName: string): Project {
  return {
    id,
    name,
    engineer,
    client: clientName,
    site: `${name} site`,
    status: "Active",
    progress: 10,
    budget: 100,
    spent: 0,
    dueDate: "30 Nov 2026",
    image: "example.jpg"
  };
}

function quote(id: string, projectName: string, clientName: string): Quote {
  return {
    id,
    project: projectName,
    title: `${projectName} quote`,
    client: clientName,
    amount: 100,
    date: "16 Nov 2026",
    status: "Available"
  };
}

function request(method: string, path: string, body: Record<string, unknown> = {}, query: Record<string, unknown> = {}) {
  return { method, path, body, query } as unknown as Request;
}

test("unauthenticated requests are denied and project access is role-scoped", () => {
  const projectsBefore = [...projects];
  const peopleBefore = [...people];
  try {
    projects.splice(0, projects.length,
      project("p1", "Alpha", employee.name, client.name),
      project("p2", "Beta", "Another Engineer", "Another Client")
    );
    people.splice(0, people.length,
      { id: "e1", name: employee.name, email: employee.email, role: "Site Engineer", project: "No assigned sites" },
      { id: "c1", name: client.name, email: client.email, role: "Client", project: "Alpha" }
    );

    assert.deepEqual(authorizeApiRequest(request("GET", "/api/dashboard")), {
      allowed: false,
      status: 401,
      error: "Sign-in is required to access this API."
    });
    assert.deepEqual(scopeApiResponse("/api/projects", projects, client), [projects[0]]);
  } finally {
    projects.splice(0, projects.length, ...projectsBefore);
    people.splice(0, people.length, ...peopleBefore);
  }
});

test("project managers can access monthly reports except attendance", () => {
  const peopleBefore = [...people];
  try {
    people.splice(0, people.length, {
      id: "report-manager",
      name: projectManager.name,
      email: projectManager.email,
      role: "Project Manager",
      project: "No assigned sites"
    });

    for (const type of ["progress", "expenses", "materials"]) {
      assert.equal(authorizeApiRequest(request("GET", `/api/reports/${type}`), projectManager).allowed, true);
    }
    assert.equal(authorizeApiRequest(request("GET", "/api/reports/attendance"), projectManager).allowed, false);
    assert.equal(authorizeApiRequest(request("GET", "/api/reports/attendance"), owner).allowed, true);
    assert.equal(authorizeApiRequest(request("GET", "/api/reports/project-financials"), projectManager).allowed, false);
  } finally {
    people.splice(0, people.length, ...peopleBefore);
  }
});

test("project managers can review team attendance but not their own", () => {
  const peopleBefore = [...people];
  const attendanceBefore = [...attendance];
  const leaveRequestsBefore = [...attendanceLeaveRequests];
  const regularizationRequestsBefore = [...attendanceRegularizationRequests];
  const proof = {
    image: "proof.jpg",
    capturedAt: "2026-11-16T08:00:00.000Z",
    latitude: 1,
    longitude: 1,
    accuracy: 5
  };
  const records: Attendance[] = [
    { id: "manager-attendance", engineer: projectManager.name, present: "—", shift: "Full day", status: "Scheduled", evidence: "Check-in photo", date: "2026-11-16", checkIn: proof },
    { id: "engineer-attendance", engineer: employee.name, present: "—", shift: "Full day", status: "Scheduled", evidence: "Check-in photo", date: "2026-11-15", checkIn: proof },
    { id: "other-manager-attendance", engineer: "Manager Two", present: "—", shift: "Full day", status: "Scheduled", evidence: "Check-in photo", date: "2026-11-14", checkIn: proof }
  ];
  const leaveRequests: AttendanceLeaveRequest[] = [
    { id: "engineer-leave", engineer: employee.name, date: "2026-11-20", reason: "Personal", requestedAt: "2026-11-15T08:00:00.000Z", status: "Pending review" },
    { id: "manager-leave", engineer: projectManager.name, date: "2026-11-21", reason: "Personal", requestedAt: "2026-11-15T09:00:00.000Z", status: "Pending review" }
  ];
  const regularizationRequests: AttendanceRegularizationRequest[] = [
    { id: "engineer-regularization", attendanceId: "engineer-attendance", engineer: employee.name, date: "2026-11-15", capturedAt: "2026-11-15T16:00:00.000Z", reason: "Missed check-out", requestedAt: "2026-11-16T08:00:00.000Z", status: "Pending review" },
    { id: "manager-regularization", attendanceId: "manager-attendance", engineer: projectManager.name, date: "2026-11-16", capturedAt: "2026-11-16T16:00:00.000Z", reason: "Missed check-out", requestedAt: "2026-11-16T17:00:00.000Z", status: "Pending review" }
  ];
  try {
    people.splice(0, people.length,
      { id: "manager", name: projectManager.name, email: projectManager.email, role: "Project Manager", project: "Unassigned" },
      { id: "engineer", name: employee.name, email: employee.email, role: "Site Engineer", project: "Unassigned" },
      { id: "manager-two", name: "Manager Two", email: "manager-two@example.com", role: "Project Manager", project: "Unassigned" }
    );
    attendance.splice(0, attendance.length, ...records);
    attendanceLeaveRequests.splice(0, attendanceLeaveRequests.length, ...leaveRequests);
    attendanceRegularizationRequests.splice(0, attendanceRegularizationRequests.length, ...regularizationRequests);

    for (const path of ["/api/attendance", "/api/attendance/leave-requests", "/api/attendance/regularization-requests"]) {
      assert.equal(authorizeApiRequest(request("GET", path), projectManager).allowed, true);
    }
    assert.deepEqual(
      (scopeApiResponse("/api/attendance", records, projectManager) as Attendance[]).map((record) => record.id),
      records.map((record) => record.id)
    );
    assert.deepEqual(
      (scopeApiResponse("/api/attendance/leave-requests", leaveRequests, projectManager) as AttendanceLeaveRequest[]).map((item) => item.id),
      leaveRequests.map((item) => item.id)
    );

    const checkInBody = { engineer: employee.name, action: "check-in" };
    assert.equal(authorizeApiRequest(request("POST", "/api/attendance", checkInBody), projectManager).allowed, true);
    assert.equal(checkInBody.engineer, projectManager.name);
    const leaveRequestResult = createAttendanceLeaveRequest({
      engineer: projectManager.name,
      date: "2099-01-06",
      reason: "Personal day"
    });
    assert.equal(leaveRequestResult.status, 201);

    const leaveReviewBody = { decision: "Approved" };
    assert.equal(authorizeApiRequest(request("PATCH", "/api/attendance/leave-requests/engineer-leave", leaveReviewBody), projectManager).allowed, true);
    assert.equal(authorizeApiRequest(request("PATCH", "/api/attendance/leave-requests/manager-leave", leaveReviewBody), projectManager).allowed, false);
    assert.equal(authorizeApiRequest(request("PATCH", "/api/attendance/regularization-requests/engineer-regularization", leaveReviewBody), projectManager).allowed, true);
    assert.equal(authorizeApiRequest(request("PATCH", "/api/attendance/regularization-requests/manager-regularization", leaveReviewBody), projectManager).allowed, false);

    const regularizeBody = { capturedAt: "2026-11-15T16:00:00.000Z", reason: "Approved correction", regularizedBy: "Someone else" };
    assert.equal(authorizeApiRequest(request("PATCH", "/api/attendance/engineer-attendance/regularize", regularizeBody), projectManager).allowed, true);
    assert.equal(regularizeBody.regularizedBy, projectManager.name);
    assert.equal(authorizeApiRequest(request("PATCH", "/api/attendance/manager-attendance/regularize", {}), projectManager).allowed, false);
    assert.equal(authorizeApiRequest(request("PATCH", "/api/attendance/other-manager-attendance/regularize", {}), projectManager).allowed, true);

    const update = scopeWorkspaceUpdate({
      resource: "attendance",
      push: {
        title: "Attendance request",
        body: "A team member made an attendance request.",
        targets: [
          { role: "owner" },
          { role: "project_manager", userName: projectManager.name, userEmail: projectManager.email },
          { role: "project_manager", userName: "Manager Two", userEmail: "manager-two@example.com" }
        ]
      }
    }, projectManager);
    assert.deepEqual(update?.push?.targets, [
      { role: "project_manager", userName: projectManager.name, userEmail: projectManager.email }
    ]);
    assert.deepEqual(
      scopeWorkspaceUpdate({
        resource: "attendance",
        push: {
          title: "Attendance request",
          body: "A team member made an attendance request.",
          targets: [{ role: "owner", url: "/admin/attendance" }]
        }
      }, owner)?.push?.targets,
      [{ role: "owner", url: "/admin/attendance" }]
    );
  } finally {
    people.splice(0, people.length, ...peopleBefore);
    attendance.splice(0, attendance.length, ...attendanceBefore);
    attendanceLeaveRequests.splice(0, attendanceLeaveRequests.length, ...leaveRequestsBefore);
    attendanceRegularizationRequests.splice(0, attendanceRegularizationRequests.length, ...regularizationRequestsBefore);
  }
});

test("project managers receive owner-style non-attendance updates", () => {
  const peopleBefore = [...people];
  const projectsBefore = [...projects];
  try {
    people.splice(0, people.length, {
      id: "notification-manager",
      name: projectManager.name,
      email: projectManager.email,
      role: "Project Manager",
      project: "Alpha"
    });
    projects.splice(0, projects.length, {
      ...project("notification-project", "Alpha", employee.name, client.name),
      projectManager: projectManager.name
    });
    const targets = [
      { role: "owner" as const, url: "/admin/expenses" },
      {
        role: "project_manager" as const,
        userName: projectManager.name,
        userEmail: projectManager.email,
        url: "/project_manager/expenses"
      }
    ];

    const expenseUpdate = scopeWorkspaceUpdate({
      resource: "expenses",
      project: "Alpha",
      push: { title: "Expense request", body: "A request needs review.", targets }
    }, projectManager);
    assert.deepEqual(expenseUpdate?.push?.targets, [targets[1]]);

    const progressUpdate = scopeWorkspaceUpdate({
      resource: "progress",
      project: "Alpha",
      push: { title: "Work update", body: "A project update was shared.", targets }
    }, projectManager);
    assert.deepEqual(progressUpdate?.push?.targets, [targets[1]]);

    assert.equal(scopeWorkspaceUpdate({
      resource: "progress",
      project: "Alpha",
      push: { title: "Work update", body: "A project update was shared.", targets: [targets[0]] }
    }, projectManager)?.push?.targets.length, 0);
  } finally {
    people.splice(0, people.length, ...peopleBefore);
    projects.splice(0, projects.length, ...projectsBefore);
  }
});

test("project managers can view team fund balances", () => {
  const allocationsBefore = [...expenseAllocations];
  try {
    expenseAllocations.splice(0, expenseAllocations.length,
      {
        id: "manager-fund",
        engineer: "Engineer Two",
        assigneeRole: "Site Engineer",
        amount: 1000,
        assignedAt: "18 Dec 2026",
        assignedBy: owner.name,
        spentAmount: 250,
        remainingAmount: 750
      },
      {
        id: "manager-own-fund",
        engineer: projectManager.name,
        assigneeRole: "Project Manager",
        amount: 500,
        assignedAt: "18 Dec 2026",
        assignedBy: owner.name,
        spentAmount: 100,
        remainingAmount: 400
      }
    );

    const visibleAllocations = scopeApiResponse("/api/expenses/allocations", expenseAllocations, projectManager) as (typeof expenseAllocations)[number][];
    assert.deepEqual(visibleAllocations.map((allocation) => allocation.id), ["manager-fund", "manager-own-fund"]);
    assert.deepEqual(visibleAllocations.map((allocation) => ({
      spent: allocation.spentAmount,
      remaining: allocation.remainingAmount
    })), [
      { spent: 0, remaining: 1000 },
      { spent: 0, remaining: 500 }
    ]);
  } finally {
    expenseAllocations.splice(0, expenseAllocations.length, ...allocationsBefore);
  }
});

test("project managers can see all site visits and check in or out as themselves", () => {
  const projectsBefore = [...projects];
  const peopleBefore = [...people];
  const visitsBefore = [...siteVisits];
  try {
    projects.splice(0, projects.length,
      project("p1", "Alpha", employee.name, client.name),
      project("p2", "Beta", "Another Engineer", "Another Client")
    );
    people.splice(0, people.length,
      { id: "manager-visit", name: projectManager.name, email: projectManager.email, role: "Project Manager", project: "No assigned sites" },
      { id: "engineer-visit", name: employee.name, email: employee.email, role: "Site Engineer", project: "Alpha" }
    );
    siteVisits.splice(0, siteVisits.length,
      { id: "visit-manager", project: "Alpha", site: "Alpha site", engineer: projectManager.name, date: "2026-12-12", status: "Scheduled" },
      { id: "visit-engineer", project: "Beta", site: "Beta site", engineer: employee.name, date: "2026-12-12", status: "Scheduled" },
      { id: "visit-manager-site", project: "Remote site", site: "North entrance", siteOnly: true, engineer: projectManager.name, date: "2026-12-12", status: "Checked in" },
      { id: "visit-engineer-site", project: "Remote site", site: "South entrance", siteOnly: true, engineer: employee.name, date: "2026-12-12", status: "Checked in" }
    );

    assert.equal(authorizeApiRequest(request("GET", "/api/site-visits"), projectManager).allowed, true);
    assert.deepEqual(
      (scopeApiResponse("/api/site-visits", siteVisits, projectManager) as typeof siteVisits).map((visit) => visit.id),
      ["visit-manager", "visit-engineer", "visit-manager-site", "visit-engineer-site"]
    );
    assert.deepEqual(
      (scopeApiResponse("/api/site-visits", siteVisits, projectManager, { engineer: employee.name }) as typeof siteVisits)
        .map((visit) => visit.id),
      ["visit-engineer", "visit-engineer-site"]
    );

    const checkInBody = { action: "check-in", engineer: employee.name, project: "Alpha" };
    assert.equal(authorizeApiRequest(request("POST", "/api/site-visits", checkInBody), projectManager).allowed, true);
    assert.equal(checkInBody.engineer, projectManager.name);
    const newSiteBody = {
      action: "check-in",
      engineer: employee.name,
      project: "Remote site",
      site: "North entrance",
      createSite: true
    };
    assert.equal(authorizeApiRequest(request("POST", "/api/site-visits", newSiteBody), projectManager).allowed, true);
    assert.equal(newSiteBody.engineer, projectManager.name);

    const checkOutBody = { action: "check-out", engineer: employee.name };
    assert.equal(authorizeApiRequest(request("PATCH", "/api/site-visits/visit-manager", checkOutBody), projectManager).allowed, true);
    assert.equal(checkOutBody.engineer, projectManager.name);
    assert.equal(authorizeApiRequest(request("PATCH", "/api/site-visits/visit-manager-site", { action: "check-out" }), projectManager).allowed, true);
    assert.equal(authorizeApiRequest(request("PATCH", "/api/site-visits/visit-engineer", { action: "check-in" }), projectManager).allowed, false);

    assert.equal(scopeWorkspaceUpdate({
      resource: "siteVisits",
      visit: { id: "visit-engineer", project: "Beta", site: "Beta site", engineer: employee.name, date: "2026-12-12", status: "Checked in" }
    }, projectManager)?.resource, "siteVisits");
  } finally {
    projects.splice(0, projects.length, ...projectsBefore);
    people.splice(0, people.length, ...peopleBefore);
    siteVisits.splice(0, siteVisits.length, ...visitsBefore);
  }
});

test("engineers can create and manage standalone site visits as themselves", () => {
  const projectsBefore = [...projects];
  const peopleBefore = [...people];
  const visitsBefore = [...siteVisits];
  try {
    projects.splice(0, projects.length,
      project("p1", "Alpha", employee.name, client.name),
      project("p2", "Beta", "Another Engineer", "Another Client")
    );
    people.splice(0, people.length, {
      id: "engineer-site-visit",
      name: employee.name,
      email: employee.email,
      role: "Site Engineer",
      project: "Alpha"
    });
    siteVisits.splice(0, siteVisits.length,
      { id: "standalone-engineer-visit", project: "Remote site", site: "North entrance", siteOnly: true, engineer: employee.name, date: "2026-12-12", status: "Checked in" },
      { id: "assigned-project-other-engineer", project: "Alpha", site: "Alpha site", engineer: "Another Engineer", date: "2026-12-12", status: "Checked in" },
      { id: "unassigned-project-visit", project: "Beta", site: "Beta site", engineer: "Another Engineer", date: "2026-12-12", status: "Checked in" },
      { id: "other-engineer-standalone", project: "Remote site", site: "North entrance", siteOnly: true, engineer: "Another Engineer", date: "2026-12-12", status: "Checked in" }
    );

    const newSiteBody = {
      action: "check-in",
      engineer: "Forged Name",
      project: "Remote site",
      site: "North entrance",
      createSite: true
    };
    assert.equal(authorizeApiRequest(request("POST", "/api/site-visits", newSiteBody), employee).allowed, true);
    assert.equal(newSiteBody.engineer, employee.name);
    assert.deepEqual(
      (scopeApiResponse("/api/site-visits", siteVisits, employee) as typeof siteVisits).map((visit) => visit.id),
      ["standalone-engineer-visit", "assigned-project-other-engineer"]
    );
    assert.deepEqual(
      ((scopeApiResponse("/api/dashboard", { siteVisits }, employee) as { siteVisits: typeof siteVisits }).siteVisits)
        .map((visit) => visit.id),
      ["standalone-engineer-visit", "assigned-project-other-engineer"]
    );
    assert.equal(scopeWorkspaceUpdate({
      resource: "siteVisits",
      visit: { id: "assigned-project-other-engineer", project: "Alpha", site: "Alpha site", engineer: "Another Engineer", date: "2026-12-12", status: "Checked in" }
    }, employee)?.resource, "siteVisits");
    assert.equal(scopeWorkspaceUpdate({
      resource: "siteVisits",
      visit: { id: "unassigned-project-visit", project: "Beta", site: "Beta site", engineer: "Another Engineer", date: "2026-12-12", status: "Checked in" }
    }, employee), undefined);
    const checkOutBody = { action: "check-out", engineer: "Forged Name" };
    assert.equal(authorizeApiRequest(request("PATCH", "/api/site-visits/standalone-engineer-visit", checkOutBody), employee).allowed, true);
    assert.equal(checkOutBody.engineer, employee.name);
  } finally {
    projects.splice(0, projects.length, ...projectsBefore);
    people.splice(0, people.length, ...peopleBefore);
    siteVisits.splice(0, siteVisits.length, ...visitsBefore);
  }
});

test("site visit checkout rejects an invalid optional work photo without completing the visit", async () => {
  const visitsBefore = [...siteVisits];
  try {
    siteVisits.splice(0, siteVisits.length, {
      id: "work-photo-visit",
      project: "Alpha",
      site: "Alpha site",
      engineer: employee.name,
      date: "2026-12-18",
      status: "Checked in",
      checkIn: {
        image: "data:image/jpeg;base64,/9j/AA==",
        capturedAt: "2026-12-18T10:00:00.000Z",
        latitude: 12.9,
        longitude: 77.6,
        accuracy: 10
      }
    });

    const response = await updateSiteVisit("work-photo-visit", {
      action: "check-out",
      engineer: employee.name,
      proof: {
        image: "data:image/jpeg;base64,/9j/AA==",
        capturedAt: "2026-12-18T11:00:00.000Z",
        latitude: 12.9,
        longitude: 77.6,
        accuracy: 10
      },
      workDescription: "Completed the foundation work.",
      workImage: "not-an-image"
    });

    assert.equal(response.status, 400);
    assert.equal(response.body.error, "A valid work photo is required.");
    assert.equal(siteVisits[0].status, "Checked in");
  } finally {
    siteVisits.splice(0, siteVisits.length, ...visitsBefore);
  }
});

test("owners can start site visits and only update visits belonging to themselves", () => {
  const projectsBefore = [...projects];
  const visitsBefore = [...siteVisits];
  try {
    projects.splice(0, projects.length,
      project("p1", "Alpha", employee.name, client.name),
      project("p2", "Beta", "Another Engineer", "Another Client")
    );
    siteVisits.splice(0, siteVisits.length,
      { id: "owner-visit", project: "Alpha", site: "Alpha site", engineer: owner.name, date: "2026-12-12", status: "Checked in" },
      { id: "engineer-visit", project: "Beta", site: "Beta site", engineer: employee.name, date: "2026-12-12", status: "Scheduled" }
    );

    const checkInBody = { action: "check-in", engineer: employee.name, project: "Alpha" };
    assert.equal(authorizeApiRequest(request("POST", "/api/site-visits", checkInBody), owner).allowed, true);
    assert.equal(checkInBody.engineer, owner.name);

    const newSiteBody = { action: "check-in", engineer: employee.name, project: "Remote site", site: "North entrance", createSite: true };
    assert.equal(authorizeApiRequest(request("POST", "/api/site-visits", newSiteBody), owner).allowed, true);
    assert.equal(newSiteBody.engineer, owner.name);

    const scheduleBody = { project: "Alpha", engineer: employee.name, date: "2026-12-12" };
    assert.equal(authorizeApiRequest(request("POST", "/api/site-visits", scheduleBody), owner).allowed, false);
    assert.equal(authorizeApiRequest(request("POST", "/api/site-visits", { action: "check-in", createProject: true }), owner).allowed, false);

    const checkOutBody = { action: "check-out", engineer: employee.name };
    assert.equal(authorizeApiRequest(request("PATCH", "/api/site-visits/owner-visit", checkOutBody), owner).allowed, true);
    assert.equal(checkOutBody.engineer, owner.name);
    assert.equal(authorizeApiRequest(request("PATCH", "/api/site-visits/engineer-visit", { action: "check-in" }), owner).allowed, false);
  } finally {
    projects.splice(0, projects.length, ...projectsBefore);
    siteVisits.splice(0, siteVisits.length, ...visitsBefore);
  }
});

test("progress photo downloads are available to roles that can view progress", () => {
  const projectsBefore = [...projects];
  const peopleBefore = [...people];
  try {
    projects.splice(0, projects.length, {
      ...project("p1", "Alpha", employee.name, client.name),
      projectManager: projectManager.name,
      projectManagers: [projectManager.name]
    });
    people.splice(0, people.length,
      { id: "e1", name: employee.name, email: employee.email, role: "Site Engineer", project: "Alpha" },
      { id: "c1", name: client.name, email: client.email, role: "Client", project: "Alpha" },
      { id: "m1", name: projectManager.name, email: projectManager.email, role: "Project Manager", project: "Alpha" }
    );

    const photoPath = "/api/progress/progress-1/photos/0/download";
    for (const session of [employee, client, projectManager, owner]) {
      assert.equal(authorizeApiRequest(request("GET", photoPath), session).allowed, true);
    }
    assert.equal(authorizeApiRequest(request("GET", "/api/progress/progress-1/photos/0"), projectManager).allowed, false);
  } finally {
    projects.splice(0, projects.length, ...projectsBefore);
    people.splice(0, people.length, ...peopleBefore);
  }
});

test("completion exports are restricted to owners and assigned project managers", () => {
  const projectsBefore = [...projects];
  const peopleBefore = [...people];
  try {
    projects.splice(0, projects.length, {
      ...project("export-1", "Export site", employee.name, client.name),
      projectManager: projectManager.name,
      projectManagers: [projectManager.name]
    });
    people.splice(0, people.length,
      { id: "manager", name: projectManager.name, email: projectManager.email, role: "Project Manager", project: "Export site" },
      { id: "client", name: client.name, email: client.email, role: "Client", project: "Export site" }
    );

    const exportPath = "/api/projects/export-1/completion-export";
    const cleanupPath = `${exportPath}/550e8400-e29b-41d4-a716-446655440000/cleanup`;
    assert.equal(authorizeApiRequest(request("POST", exportPath), owner).allowed, true);
    assert.equal(authorizeApiRequest(request("POST", cleanupPath), owner).allowed, true);
    assert.equal(authorizeApiRequest(request("POST", exportPath), projectManager).allowed, true);
    assert.equal(authorizeApiRequest(request("POST", cleanupPath), projectManager).allowed, true);
    assert.equal(authorizeApiRequest(request("POST", exportPath), client).allowed, false);
    assert.equal(authorizeApiRequest(request("POST", "/api/projects/other/completion-export"), projectManager).allowed, false);
  } finally {
    projects.splice(0, projects.length, ...projectsBefore);
    people.splice(0, people.length, ...peopleBefore);
  }
});

test("workspace owner contacts include every owner account", () => {
  const ownerAccountsBefore = [...ownerAccounts];
  const ownerProfilesBefore = { ...ownerProfiles };
  try {
    ownerAccounts.splice(0, ownerAccounts.length,
      { email: "first@example.com", name: "First Owner", salt: "", passwordHash: "" },
      { email: "second@example.com", name: "Second Owner", salt: "", passwordHash: "" }
    );
    ownerProfiles["first@example.com"] = { phone: "+14155550111", image: "" };
    ownerProfiles["second@example.com"] = { phone: "+14155550112", image: "" };

    assert.deepEqual(getWorkspaceOwnerContacts().body.owners, [
      { id: "owner-first@example.com", name: "First Owner", phone: "+14155550111" },
      { id: "owner-second@example.com", name: "Second Owner", phone: "+14155550112" }
    ]);
  } finally {
    ownerAccounts.splice(0, ownerAccounts.length, ...ownerAccountsBefore);
    for (const email of Object.keys(ownerProfiles)) delete ownerProfiles[email];
    Object.assign(ownerProfiles, ownerProfilesBefore);
  }
});

test("clients can reload assigned payment requests and receive their realtime updates", () => {
  const projectsBefore = [...projects];
  const peopleBefore = [...people];
  const requestsBefore = [...paymentRequests];
  try {
    projects.splice(0, projects.length, project("p1", "Alpha", employee.name, client.name));
    people.splice(0, people.length, {
      id: "c1",
      name: client.name,
      email: client.email,
      role: "Client",
      project: "Alpha"
    });

    test("project managers can manage workspace-wide material workflows", () => {
      const projectsBefore = [...projects];
      const peopleBefore = [...people];
      const fundsBefore = [...expenseAllocations];
      const allocationsBefore = [...materialAllocations];
      const usageBefore = [...materialUsageLogs];
      const requestsBefore = [...materialRequests];
      try {
        projects.splice(0, projects.length,
          { ...project("p1", "Alpha", employee.name, client.name), projectManager: projectManager.name },
          project("p2", "Beta", "Another Engineer", "Another Client")
        );
        people.splice(0, people.length,
          {
            id: "manager-1",
            name: projectManager.name,
            email: projectManager.email,
            role: "Project Manager",
            project: "Alpha"
          },
          {
            id: "engineer-1",
            name: employee.name,
            email: employee.email,
            role: "Site Engineer",
            project: "Alpha"
          }
        );
        expenseAllocations.splice(0, expenseAllocations.length,
          { id: "f1", engineer: employee.name, assigneeRole: "Site Engineer", project: "Alpha", amount: 100, assignedAt: "Today", assignedBy: projectManager.name },
          { id: "f2", engineer: projectManager.name, assigneeRole: "Project Manager", project: "Alpha", amount: 100, assignedAt: "Today", assignedBy: owner.name }
        );
        materialAllocations.splice(0, materialAllocations.length,
          { id: "m1", material: "Cement", project: "Alpha", engineer: employee.name, quantity: 5, unit: "bags", usedQuantity: 0, assignedAt: "Today", assignedBy: projectManager.name },
          { id: "m2", material: "Sand", project: "Beta", engineer: "Another Engineer", quantity: 5, unit: "bags", usedQuantity: 0, assignedAt: "Today", assignedBy: owner.name }
        );
        materialUsageLogs.splice(0, materialUsageLogs.length,
          { id: "u1", allocationId: "m1", material: "Cement", project: "Alpha", quantity: 1, unit: "bags", engineer: employee.name, loggedBy: employee.name, loggedAt: "Today" },
          { id: "u2", allocationId: "m2", material: "Sand", project: "Beta", quantity: 1, unit: "bags", engineer: "Another Engineer", loggedAt: "Today" },
          { id: "u3", allocationId: "m1", material: "Cement", project: "Alpha", quantity: 1, unit: "bags", engineer: employee.name, loggedBy: projectManager.name, loggedAt: "Today" }
        );
        materialRequests.splice(0, materialRequests.length,
          { id: "r1", material: "Cement", project: "Alpha", quantity: "2 bags", requestedBy: employee.name, requestedAt: "Today", status: "Pending review" },
          { id: "r2", material: "Sand", project: "Beta", quantity: "2 bags", requestedBy: "Another Engineer", requestedAt: "Today", status: "Pending review" },
          { id: "r3", material: "Cement", project: "Alpha", quantity: "2 bags", requestedBy: projectManager.name, requestedByRole: "Project Manager", requestedAt: "Today", status: "Pending review" }
        );

        assert.equal(authorizeApiRequest(request("GET", "/api/material-requests"), projectManager).allowed, true);
        assert.deepEqual((scopeApiResponse("/api/material-requests", materialRequests, projectManager) as typeof materialRequests).map((item) => item.id), ["r1", "r2", "r3"]);
        assert.deepEqual((scopeApiResponse("/api/material-allocations", materialAllocations, projectManager) as typeof materialAllocations).map((item) => item.id), ["m1", "m2"]);
        assert.deepEqual((scopeApiResponse("/api/material-usage", materialUsageLogs, projectManager) as typeof materialUsageLogs).map((item) => item.id), ["u1", "u2", "u3"]);

        const requestBody = { project: "Beta", requestedBy: "Forged", requestedByRole: "Site Engineer" };
        assert.equal(authorizeApiRequest(request("POST", "/api/material-requests", requestBody), projectManager).allowed, true);
        assert.equal(requestBody.requestedBy, projectManager.name);
        assert.equal(requestBody.requestedByRole, "Project Manager");
        const restoreBody = { project: "Beta", material: "Sand", unit: "bags" };
        assert.equal(authorizeApiRequest(request("POST", "/api/material-allocations/restore", restoreBody), projectManager).allowed, true);
        assert.equal(restoreBody.restoredBy, projectManager.name);
        const reviewBody = { status: "Approved", reviewedBy: "Forged", assignedBy: "Forged" };
        assert.equal(authorizeApiRequest(request("PATCH", "/api/material-requests/r1", reviewBody), projectManager).allowed, true);
        assert.equal(reviewBody.reviewedBy, projectManager.name);
        assert.equal(reviewBody.assignedBy, projectManager.name);
        assert.equal(authorizeApiRequest(request("PATCH", "/api/material-requests/r3", { status: "Approved" }), projectManager).allowed, false);
        const fundEditBody = { assignee: employee.name, assigneeRole: "Site Engineer", project: "Alpha", amount: 120, editedBy: "Forged" };
        assert.equal(authorizeApiRequest(request("PATCH", "/api/expenses/allocations/f1", fundEditBody), projectManager).allowed, true);
        assert.equal(fundEditBody.editedBy, projectManager.name);
        const materialAssignmentEditBody = { material: "Cement", project: "Alpha", quantity: 6, editedBy: "Forged" };
        assert.equal(authorizeApiRequest(request("PATCH", "/api/material-allocations/m1", materialAssignmentEditBody), projectManager).allowed, true);
        assert.equal(materialAssignmentEditBody.editedBy, projectManager.name);
        assert.equal(authorizeApiRequest(request("PATCH", "/api/expenses/allocations/f1", { amount: 120 }), employee).allowed, false);
        assert.equal(authorizeApiRequest(request("PATCH", "/api/material-allocations/m1", { quantity: 6 }), employee).allowed, false);
        assert.ok(scopeWorkspaceUpdate({
          resource: "expenseAllocations",
          project: "Alpha",
          allocation: { ...expenseAllocations[0], engineer: "Different Engineer", editedBy: projectManager.name },
          previousAssignment: { engineer: employee.name, assigneeRole: "Site Engineer", project: "Alpha" }
        }, employee));
        assert.ok(scopeWorkspaceUpdate({
          resource: "materialAllocations",
          project: "Beta",
          materialAllocation: { ...materialAllocations[0], engineer: "Shared site stock", project: "Beta", shared: true },
          previousAssignment: { engineer: "Shared site stock", project: "Alpha", shared: true }
        }, employee));
        const managerUsageEdit = { quantity: 2, editedBy: "Forged" };
        assert.equal(authorizeApiRequest(request("PATCH", "/api/material-usage/u3", managerUsageEdit), projectManager).allowed, true);
        assert.equal(managerUsageEdit.editedBy, projectManager.name);
        assert.equal(authorizeApiRequest(request("PATCH", "/api/material-usage/u1", { quantity: 2 }), projectManager).allowed, false);
        const managerRequestEdit = { material: "Cement", project: "Alpha", quantity: "3 bags" };
        assert.equal(authorizeApiRequest(request("PATCH", "/api/material-requests/r3/edit", managerRequestEdit), projectManager).allowed, true);
        assert.equal(managerRequestEdit.editedBy, projectManager.name);
        assert.equal(authorizeApiRequest(request("PATCH", "/api/material-requests/r1/edit", { quantity: "3 bags" }), projectManager).allowed, false);

        const employeeUsageEdit = { quantity: 2 };
        assert.equal(authorizeApiRequest(request("PATCH", "/api/material-usage/u1", employeeUsageEdit), employee).allowed, true);
        assert.equal(employeeUsageEdit.editedBy, employee.name);
        assert.equal(authorizeApiRequest(request("PATCH", "/api/material-usage/u3", { quantity: 2 }), employee).allowed, false);
        const employeeRequestEdit = { material: "Cement", project: "Alpha", quantity: "3 bags" };
        assert.equal(authorizeApiRequest(request("PATCH", "/api/material-requests/r1/edit", employeeRequestEdit), employee).allowed, true);
        assert.equal(employeeRequestEdit.editedBy, employee.name);
        assert.equal(authorizeApiRequest(request("PATCH", "/api/material-requests/r3/edit", { quantity: "3 bags" }), employee).allowed, false);

        const categoryBody = { name: "Roofing", createdBy: "Forged" };
        assert.equal(authorizeApiRequest(request("POST", "/api/material-categories", categoryBody), projectManager).allowed, true);
        assert.equal(categoryBody.createdBy, projectManager.name);

        const allocationBody = { project: "Alpha", assignedBy: "Forged" };
        assert.equal(authorizeApiRequest(request("POST", "/api/material-allocations", allocationBody), projectManager).allowed, true);
        assert.equal(allocationBody.assignedBy, projectManager.name);
        assert.equal(authorizeApiRequest(request("POST", "/api/material-allocations", { project: "Beta" }), projectManager).allowed, true);

        const usageBody = { allocationId: "m1", project: "Alpha", engineer: "Forged", loggedBy: "Forged" };
        assert.equal(authorizeApiRequest(request("POST", "/api/material-usage", usageBody), projectManager).allowed, true);
        assert.equal(usageBody.engineer, employee.name);
        assert.equal(usageBody.loggedBy, projectManager.name);
        assert.equal(authorizeApiRequest(request("POST", "/api/material-usage", { allocationId: "m2" }), projectManager).allowed, true);
        const materialBody = { category: "Cement", received: "5 bags", submittedBy: "Forged" };
        assert.equal(authorizeApiRequest(request("POST", "/api/materials", materialBody), projectManager).allowed, true);
        assert.equal(materialBody.submittedBy, projectManager.name);

        const scopedDashboard = scopeApiResponse("/api/dashboard", { materialRequests }, projectManager) as { materialRequests: typeof materialRequests };
        assert.deepEqual(scopedDashboard.materialRequests.map((item) => item.id), ["r1", "r2", "r3"]);
      } finally {
        projects.splice(0, projects.length, ...projectsBefore);
        people.splice(0, people.length, ...peopleBefore);
        expenseAllocations.splice(0, expenseAllocations.length, ...fundsBefore);
        materialAllocations.splice(0, materialAllocations.length, ...allocationsBefore);
        materialUsageLogs.splice(0, materialUsageLogs.length, ...usageBefore);
        materialRequests.splice(0, materialRequests.length, ...requestsBefore);
      }
    });
    paymentRequests.splice(0, paymentRequests.length,
      {
        id: "PREQ-1",
        project: "Alpha",
        amount: 100,
        requestedBy: owner.name,
        requestedByEmail: owner.email,
        requestedAt: "2026-11-26T00:00:00.000Z",
        status: "Pending"
      },
      {
        id: "PREQ-2",
        project: "Beta",
        amount: 200,
        requestedBy: owner.name,
        requestedByEmail: owner.email,
        requestedAt: "2026-11-26T00:00:00.000Z",
        status: "Pending"
      }
    );

    assert.equal(authorizeApiRequest(request("GET", "/api/payment-requests"), client).allowed, true);
    assert.deepEqual(scopeApiResponse("/api/payment-requests", paymentRequests, client), [paymentRequests[0]]);
    assert.equal(scopeWorkspaceUpdate({ resource: "paymentRequests", project: "Alpha" }, client)?.resource, "paymentRequests");
    assert.equal(scopeWorkspaceUpdate({ resource: "paymentRequests", project: "Beta" }, client), undefined);
  } finally {
    projects.splice(0, projects.length, ...projectsBefore);
    people.splice(0, people.length, ...peopleBefore);
    paymentRequests.splice(0, paymentRequests.length, ...requestsBefore);
  }
});

test("engineers can only create project records for assigned projects and identity is session-derived", () => {
  const projectsBefore = [...projects];
  const peopleBefore = [...people];
  const allocationsBefore = [...expenseAllocations];
  try {
    projects.splice(0, projects.length,
      project("p1", "Alpha", employee.name, client.name),
      project("p2", "Beta", "Another Engineer", "Another Client")
    );
    people.splice(0, people.length, {
      id: "e1",
      name: employee.name,
      email: employee.email,
      role: "Site Engineer",
      project: "No assigned sites"
    });

    const deniedBody = { project: "Beta", actor: "Forged Name" };
    assert.equal(authorizeApiRequest(request("POST", "/api/progress", deniedBody), employee).allowed, false);
    assert.equal(authorizeApiRequest(request("GET", "/api/expenses/allocations"), employee).allowed, true);
    const selfAllocation = { assignee: employee.name, assigneeRole: "Site Engineer", amount: 100 };
    assert.equal(authorizeApiRequest(request("POST", "/api/expenses/allocations", selfAllocation), employee).allowed, true);
    assert.equal(selfAllocation.assignee, employee.name);
    assert.equal(selfAllocation.assignedBy, employee.name);
    assert.equal(authorizeApiRequest(request("POST", "/api/expenses/allocations", {
      assignee: "Another Engineer",
      assigneeRole: "Site Engineer",
      amount: 100
    }), employee).allowed, false);

    const allowedBody = { project: "Alpha", actor: "Forged Name", submittedBy: "Forged Name" };
    assert.equal(authorizeApiRequest(request("POST", "/api/progress", allowedBody), employee).allowed, true);
    assert.equal(allowedBody.actor, employee.name);
    assert.equal(allowedBody.submittedBy, employee.name);
  } finally {
    projects.splice(0, projects.length, ...projectsBefore);
    people.splice(0, people.length, ...peopleBefore);
    expenseAllocations.splice(0, expenseAllocations.length, ...allocationsBefore);
  }
});

test("engineers can read quotations only for their assigned projects", () => {
  const projectsBefore = [...projects];
  const peopleBefore = [...people];
  const quotationsBefore = [...quotations];
  try {
    projects.splice(0, projects.length,
      project("p1", "Alpha", employee.name, client.name),
      project("p2", "Beta", "Another Engineer", "Another Client")
    );
    people.splice(0, people.length,
      {
        id: "e1",
        name: employee.name,
        email: employee.email,
        role: "Site Engineer",
        project: "Alpha"
      },
      { id: "c1", name: client.name, email: client.email, role: "Client", project: "Alpha", phone: "+14155550123" },
      { id: "c2", name: "Client Two", email: "client2@example.com", role: "Client", project: "Beta", phone: "+14155550124" }
    );
    quotations.splice(0, quotations.length, quote("q1", "Alpha", client.name), quote("q2", "Beta", "Another Client"));

    assert.equal(authorizeApiRequest(request("GET", "/api/quotations"), employee).allowed, true);
    assert.deepEqual(scopeApiResponse("/api/quotations", quotations, employee), [quotations[0]]);
    const scopedPeople = scopeApiResponse("/api/people", people, employee) as typeof people;
    assert.deepEqual(scopedPeople.map((person) => person.name), [employee.name, client.name]);
    assert.equal(scopedPeople.find((person) => person.role === "Client")?.phone, "+14155550123");
  } finally {
    projects.splice(0, projects.length, ...projectsBefore);
    people.splice(0, people.length, ...peopleBefore);
    quotations.splice(0, quotations.length, ...quotationsBefore);
  }
});

test("engineers can read client feedback only for their assigned projects", () => {
  const projectsBefore = [...projects];
  const peopleBefore = [...people];
  const feedbackBefore = [...feedback];
  try {
    projects.splice(0, projects.length,
      project("p1", "Alpha", employee.name, client.name),
      project("p2", "Beta", "Another Engineer", "Another Client")
    );
    people.splice(0, people.length, {
      id: "e1",
      name: employee.name,
      email: employee.email,
      role: "Site Engineer",
      project: "Alpha"
    });
    feedback.splice(0, feedback.length,
      { id: "f1", project: "Alpha", client: client.name, rating: 5, comment: "Great work", date: "12 Dec 2026" },
      { id: "f2", project: "Beta", client: "Another Client", rating: 4, comment: "Good work", date: "12 Dec 2026" }
    );

    assert.equal(authorizeApiRequest(request("GET", "/api/feedback"), employee).allowed, true);
    assert.deepEqual(scopeApiResponse("/api/feedback", feedback, employee), [feedback[0]]);
  } finally {
    projects.splice(0, projects.length, ...projectsBefore);
    people.splice(0, people.length, ...peopleBefore);
    feedback.splice(0, feedback.length, ...feedbackBefore);
  }
});

test("engineers can log expenses for assigned projects with or without assigned funds", () => {
  const projectsBefore = [...projects];
  const peopleBefore = [...people];
  const allocationsBefore = [...expenseAllocations];
  const expensesBefore = [...expenses];
  try {
    projects.splice(0, projects.length,
      project("p1", "Alpha", employee.name, client.name),
      project("p2", "Beta", "Another Engineer", "Another Client")
    );
    people.splice(0, people.length, {
      id: "e1",
      name: employee.name,
      email: employee.email,
      role: "Site Engineer",
      project: "No assigned sites"
    });
    expenseAllocations.splice(0, expenseAllocations.length, {
      id: "allocation-e1",
      engineer: employee.name,
      amount: 100,
      assignedAt: "16 Nov 2026",
      assignedBy: owner.name
    });

    const forgedAllocation = { project: "Alpha", entryType: "log", allocationId: "allocation-other" };
    assert.equal(authorizeApiRequest(request("POST", "/api/expenses", forgedAllocation), employee).allowed, false);
    const unassignedProject = { project: "Beta", entryType: "log", allocationId: "allocation-e1" };
    assert.equal(authorizeApiRequest(request("POST", "/api/expenses", unassignedProject), employee).allowed, false);

    const directLog: Record<string, unknown> = { project: "Alpha", entryType: "log" };
    assert.equal(authorizeApiRequest(request("POST", "/api/expenses", directLog), employee).allowed, true);
    assert.equal(directLog.submittedBy, employee.name);
    assert.equal(directLog.submittedByRole, "Site Engineer");
    assert.equal(directLog.requireAllocation, undefined);
    assert.equal(authorizeApiRequest(request("POST", "/api/expenses", {
      project: "Beta",
      entryType: "log"
    }), employee).allowed, false);

    const validLog = { project: "Alpha", entryType: "log", allocationId: "allocation-e1", submittedBy: "Forged Name" };
    assert.equal(authorizeApiRequest(request("POST", "/api/expenses", validLog), employee).allowed, true);
    assert.equal(validLog.submittedBy, employee.name);
    assert.equal((validLog as Record<string, unknown>).requireAllocation, true);
    const fundRequest: Record<string, unknown> = { entryType: "request", description: "Additional funds", amount: 250 };
    assert.equal(authorizeApiRequest(request("POST", "/api/expenses", fundRequest), employee).allowed, true);
    assert.equal(fundRequest.submittedBy, employee.name);
    const ownRequest = { submittedBy: employee.name, entryType: "request" };
    const anotherRequest = { submittedBy: "Another Engineer", entryType: "request" };
    const scopedExpenses = scopeApiResponse("/api/expenses", [ownRequest, anotherRequest], employee) as typeof ownRequest[];
    assert.deepEqual(scopedExpenses, [ownRequest]);
    expenses.splice(0, expenses.length,
      {
        id: "own-logged-expense",
        project: "Alpha",
        category: "Other",
        description: "Receipt",
        amount: 25,
        date: "16 Nov 2026",
        submittedBy: employee.name,
        status: "Logged",
        entryType: "log",
        allocationId: "allocation-e1"
      },
      {
        id: "own-fund-request",
        category: "Other",
        description: "Additional funds",
        amount: 50,
        date: "16 Nov 2026",
        submittedBy: employee.name,
        status: "Pending review",
        entryType: "request"
      },
      {
        id: "other-logged-expense",
        project: "Beta",
        category: "Other",
        description: "Other receipt",
        amount: 25,
        date: "16 Nov 2026",
        submittedBy: "Another Engineer",
        status: "Logged",
        entryType: "log"
      }
    );
    assert.equal(authorizeApiRequest(request("PATCH", "/api/expenses/own-logged-expense", { amount: 30 }), employee).allowed, true);
    assert.equal(authorizeApiRequest(request("PATCH", "/api/expenses/own-fund-request", { amount: 60 }), employee).allowed, true);
    assert.equal(authorizeApiRequest(request("PATCH", "/api/expenses/other-logged-expense", { amount: 30 }), employee).allowed, false);
    assert.equal(authorizeApiRequest(request("PATCH", "/api/expenses/own-logged-expense", { project: "Beta" }), employee).allowed, false);
  } finally {
    projects.splice(0, projects.length, ...projectsBefore);
    people.splice(0, people.length, ...peopleBefore);
    expenseAllocations.splice(0, expenseAllocations.length, ...allocationsBefore);
    expenses.splice(0, expenses.length, ...expensesBefore);
  }
});

test("engineers can only log usage against their own material assignments", () => {
  const projectsBefore = [...projects];
  const peopleBefore = [...people];
  const materialAllocationsBefore = [...materialAllocations];
  try {
    projects.splice(0, projects.length,
      project("p1", "Alpha", employee.name, client.name),
      project("p2", "Beta", "Another Engineer", "Another Client")
    );
    people.splice(0, people.length, {
      id: "e1",
      name: employee.name,
      email: employee.email,
      role: "Site Engineer",
      project: "Alpha"
    });
    materialAllocations.splice(0, materialAllocations.length,
      { id: "material-a1", material: "Cement", project: "Alpha", engineer: employee.name, quantity: 10, unit: "bags", usedQuantity: 0, assignedAt: "16 Nov 2026", assignedBy: owner.name },
      { id: "material-shared1", material: "Sand", project: "Alpha", engineer: "Shared site stock", shared: true, quantity: 10, unit: "bags", usedQuantity: 0, assignedAt: "16 Nov 2026", assignedBy: owner.name },
      { id: "material-b1", material: "Sand", project: "Beta", engineer: "Another Engineer", quantity: 10, unit: "bags", usedQuantity: 0, assignedAt: "16 Nov 2026", assignedBy: owner.name }
    );

    assert.deepEqual(
      (scopeApiResponse("/api/material-allocations", materialAllocations, employee) as typeof materialAllocations).map((item) => item.id),
      ["material-a1", "material-shared1"]
    );
    assert.equal(authorizeApiRequest(request("POST", "/api/material-allocations", { project: "Alpha" }), employee).allowed, false);
    assert.equal(authorizeApiRequest(request("POST", "/api/materials", { project: "Alpha" }), employee).allowed, false);
    assert.equal(authorizeApiRequest(request("POST", "/api/material-usage", { project: "Alpha", allocationId: "material-b1" }), employee).allowed, false);
    assert.equal(authorizeApiRequest(request("POST", "/api/material-allocations/restore", { project: "Alpha", material: "Cement", unit: "bags" }), employee).allowed, false);
    const validLog = { project: "Alpha", allocationId: "material-a1", engineer: "Forged Name" };
    assert.equal(authorizeApiRequest(request("POST", "/api/material-usage", validLog), employee).allowed, true);
    assert.equal(validLog.engineer, employee.name);
    const sharedLog = { project: "Alpha", allocationId: "material-shared1", engineer: "Forged Name" };
    assert.equal(authorizeApiRequest(request("POST", "/api/material-usage", sharedLog), employee).allowed, true);
    assert.equal(sharedLog.engineer, employee.name);
    const ownerLog: Record<string, unknown> = { project: "Alpha", allocationId: "material-a1", engineer: employee.name };
    assert.equal(authorizeApiRequest(request("POST", "/api/material-usage", ownerLog), owner).allowed, true);
    assert.equal(ownerLog.loggedBy, owner.name);
    assert.equal(authorizeApiRequest(request("PATCH", "/api/material-requests/MREQ-1", { status: "Approved" }), employee).allowed, false);
    assert.equal(authorizeApiRequest(request("PATCH", "/api/material-requests/MREQ-1", { status: "Approved" }), owner).allowed, true);
  } finally {
    projects.splice(0, projects.length, ...projectsBefore);
    people.splice(0, people.length, ...peopleBefore);
    materialAllocations.splice(0, materialAllocations.length, ...materialAllocationsBefore);
  }
});

test("clients cannot review quotations", () => {
  const projectsBefore = [...projects];
  const peopleBefore = [...people];
  const quotationsBefore = [...quotations];
  try {
    projects.splice(0, projects.length,
      { ...project("p1", "Alpha", employee.name, client.name), projectManager: projectManager.name, projectManagers: [projectManager.name] },
      project("p2", "Beta", "Another Engineer", "Another Client")
    );
    people.splice(0, people.length,
      { id: "c1", name: client.name, email: client.email, role: "Client", project: "Alpha" },
      { id: "e1", name: employee.name, email: employee.email, role: "Site Engineer", project: "Alpha", phone: "+14155550123" },
      { id: "e2", name: "Engineer Two", email: "engineer2@example.com", role: "Site Engineer", project: "Beta", phone: "+14155550124" },
      { id: "m1", name: projectManager.name, email: projectManager.email, role: "Project Manager", project: "Alpha", phone: "+14155550125" },
      { id: "m2", name: "Manager Two", email: "manager2@example.com", role: "Project Manager", project: "Beta", phone: "+14155550126" }
    );
    quotations.splice(0, quotations.length,
      quote("q1", "Alpha", client.name),
      quote("q2", "Beta", "Another Client")
    );

    assert.equal(authorizeApiRequest(request("PATCH", "/api/quotations/q2"), client).allowed, false);
    assert.equal(authorizeApiRequest(request("PATCH", "/api/quotations/q1"), client).allowed, false);
    assert.equal(authorizeApiRequest(request("POST", "/api/projects"), client).allowed, false);
    assert.equal(authorizeApiRequest(request("GET", "/api/people"), client).allowed, true);
    const scopedPeople = scopeApiResponse("/api/people", people, client) as typeof people;
    assert.deepEqual(scopedPeople.map((person) => person.name), [client.name, employee.name, projectManager.name]);
    assert.equal(scopedPeople.find((person) => person.role === "Site Engineer")?.phone, "+14155550123");
    assert.equal(scopedPeople.find((person) => person.role === "Project Manager")?.phone, "+14155550125");
  } finally {
    projects.splice(0, projects.length, ...projectsBefore);
    people.splice(0, people.length, ...peopleBefore);
    quotations.splice(0, quotations.length, ...quotationsBefore);
  }
});

test("ambiguous same-role display names cannot access name-keyed assignments", () => {
  const projectsBefore = [...projects];
  const peopleBefore = [...people];
  try {
    projects.splice(0, projects.length, project("p1", "Alpha", employee.name, client.name));
    people.splice(0, people.length,
      { id: "e1", name: employee.name, email: employee.email, role: "Site Engineer", project: "Alpha" },
      { id: "e2", name: employee.name, email: "second@example.com", role: "Site Engineer", project: "Alpha" }
    );
    assert.equal(authorizeApiRequest(request("GET", "/api/projects"), employee).allowed, false);
  } finally {
    projects.splice(0, projects.length, ...projectsBefore);
    people.splice(0, people.length, ...peopleBefore);
  }
});

test("duplicate project names are excluded from scoped access", () => {
  const projectsBefore = [...projects];
  const peopleBefore = [...people];
  try {
    projects.splice(0, projects.length,
      project("p1", "Alpha", employee.name, client.name),
      project("p2", "Alpha", employee.name, client.name)
    );
    people.splice(0, people.length, {
      id: "e1",
      name: employee.name,
      email: employee.email,
      role: "Site Engineer",
      project: "Alpha"
    });
    assert.deepEqual(scopeApiResponse("/api/projects", projects, employee), []);
  } finally {
    projects.splice(0, projects.length, ...projectsBefore);
    people.splice(0, people.length, ...peopleBefore);
  }
});

test("duplicate project and person names are rejected at creation", async () => {
  const projectsBefore = [...projects];
  const peopleBefore = [...people];
  try {
    projects.splice(0, projects.length, project("p1", "Alpha", employee.name, client.name));
    people.splice(0, people.length, {
      id: "e1",
      name: employee.name,
      email: employee.email,
      role: "Site Engineer",
      project: "Alpha"
    });

    assert.equal((await createProject({ name: "alpha" })).status, 409);
    const projectWithoutQuotationAmount = await createProject({
      name: "Beta",
      site: "Beta site",
      engineer: employee.name,
      image: "data:image/jpeg;base64,/9j/4AAQ",
      quotationAmount: 250000
    }, async () => "https://images.example.test/beta-cover.jpg");
    assert.equal(projectWithoutQuotationAmount.status, 201);
    assert.equal(projectWithoutQuotationAmount.body.record?.quotationAmount, 0);
    assert.equal(createPerson({
      name: "engineer one",
      email: "new@example.com",
      role: "Site Engineer",
      password: "password123",
      phone: "+919876543210"
    }).status, 409);
  } finally {
    projects.splice(0, projects.length, ...projectsBefore);
    people.splice(0, people.length, ...peopleBefore);
  }
});

test("unassigning a client removes the project from both client and project records", () => {
  const projectsBefore = [...projects];
  const peopleBefore = [...people];
  try {
    projects.splice(0, projects.length, project("p1", "Alpha", "Engineer One", "Client One"));
    people.splice(0, people.length, {
      id: "c1",
      name: "Client One",
      email: "client@example.com",
      role: "Client",
      project: "Alpha",
      phone: "+14155550123"
    });

    const response = updatePerson("c1", {
      name: "Client One",
      email: "client@example.com",
      project: "No assigned sites"
    });

    assert.equal(response.status, 200);
    assert.equal(response.body.record?.project, "No assigned sites");
    assert.equal(projects[0].client, "Unassigned");
  } finally {
    projects.splice(0, projects.length, ...projectsBefore);
    people.splice(0, people.length, ...peopleBefore);
  }
});

test("owners retain access across workspace routes", () => {
  assert.equal(authorizeApiRequest(request("POST", "/api/projects"), owner).allowed, true);
});

test("leave requests can cover a multiple-day range", () => {
  const peopleBefore = [...people];
  const attendanceBefore = [...attendance];
  const leaveRequestsBefore = [...attendanceLeaveRequests];
  try {
    people.splice(0, people.length, {
      id: "range-engineer",
      name: employee.name,
      email: employee.email,
      role: "Site Engineer",
      project: "Alpha"
    });
    attendanceLeaveRequests.splice(0, attendanceLeaveRequests.length);

    const response = createAttendanceLeaveRequest({
      engineer: employee.name,
      date: "2099-01-08",
      endDate: "2099-01-12",
      reason: "Family trip"
    });

    assert.equal(response.status, 201);
    assert.equal(attendanceLeaveRequests.length, 1);
    assert.equal(response.body.request.date, "2099-01-08");
    assert.equal(response.body.request.endDate, "2099-01-12");

    const approval = reviewAttendanceLeaveRequest(response.body.request.id, { decision: "Approved" }, owner.name);
    assert.equal(approval.status, 200);
    assert.equal(approval.body.records.length, 4);
    assert.deepEqual(approval.body.records.map((record: Attendance) => record.date),
      ["2099-01-08", "2099-01-09", "2099-01-10", "2099-01-12"]);
  } finally {
    people.splice(0, people.length, ...peopleBefore);
    attendance.splice(0, attendance.length, ...attendanceBefore);
    attendanceLeaveRequests.splice(0, attendanceLeaveRequests.length, ...leaveRequestsBefore);
  }
});

test("legacy per-day leave rows are consolidated into one range request", () => {
  const peopleBefore = [...people];
  const attendanceBefore = [...attendance];
  const leaveRequestsBefore = [...attendanceLeaveRequests];
  try {
    people.splice(0, people.length, {
      id: "legacy-range-engineer",
      name: employee.name,
      email: employee.email,
      role: "Site Engineer",
      project: "Alpha"
    });
    attendanceLeaveRequests.splice(0, attendanceLeaveRequests.length,
      ...["2099-01-08", "2099-01-09", "2099-01-10", "2099-01-12"].map((date, index) => ({
        id: `legacy-leave-${index}`,
        engineer: employee.name,
        date,
        endDate: "2099-01-12",
        reason: "Family trip",
        requestedAt: "2098-12-01T10:00:00.000Z",
        status: "Pending review" as const
      }))
    );

    const requests = listAttendanceLeaveRequests(employee.name);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].date, "2099-01-08");
    assert.equal(requests[0].endDate, "2099-01-12");
    assert.equal(attendanceLeaveRequests.length, 1);

    const approval = reviewAttendanceLeaveRequest(requests[0].id, { decision: "Approved" }, owner.name);
    assert.equal(approval.status, 200);
    assert.equal(approval.body.records.length, 4);
  } finally {
    people.splice(0, people.length, ...peopleBefore);
    attendance.splice(0, attendance.length, ...attendanceBefore);
    attendanceLeaveRequests.splice(0, attendanceLeaveRequests.length, ...leaveRequestsBefore);
  }
});

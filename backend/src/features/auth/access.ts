import type { NextFunction, Request, Response } from "express";
import {
  attendance,
  attendanceLeaveRequests,
  attendanceRegularizationRequests,
  activities,
  expenseAllocations,
  expenses,
  feedback,
  getProjectEngineers,
  getProjectManagers,
  materialRequests,
  materialAllocations,
  materialUsageLogs,
  materials,
  paymentRequests,
  payments,
  people,
  projects,
  quotations,
  siteVisits,
  workRequests,
  type AccountRole,
  type Activity,
  type Expense
} from "../../data/store";
import type { WorkspaceUpdate } from "../../realtime";
import { authenticateBearerHeader, type AuthenticatedSession } from "./session";

type AuthorizationDecision = { allowed: true } | { allowed: false; status: 401 | 403; error: string };

const employeeReadRoutes = new Set([
  "/api/dashboard",
  "/api/projects",
  "/api/people",
  "/api/materials",
  "/api/material-categories",
  "/api/material-allocations",
  "/api/material-usage",
  "/api/material-requests",
  "/api/expenses",
  "/api/expenses/allocations",
  "/api/feedback",
  "/api/quotations",
  "/api/payments",
  "/api/progress",
  "/api/site-visits",
  "/api/work-requests",
  "/api/attendance",
  "/api/attendance/leaves",
  "/api/attendance/leave-requests",
  "/api/attendance/regularization-requests",
  "/api/events",
  "/api/profiles/me"
]);

const projectManagerReadRoutes = new Set([
  "/api/dashboard", "/api/projects", "/api/people", "/api/materials",
  "/api/material-categories",
  "/api/material-allocations", "/api/material-usage", "/api/material-requests",
  "/api/expenses", "/api/expenses/allocations", "/api/quotations", "/api/progress",
  "/api/site-visits", "/api/attendance", "/api/attendance/leaves",
  "/api/work-requests",
  "/api/attendance/leave-requests", "/api/attendance/regularization-requests",
  "/api/payments", "/api/payment-requests", "/api/feedback", "/api/events", "/api/profiles/me"
]);

const clientReadRoutes = new Set([
  "/api/dashboard",
  "/api/projects",
  "/api/people",
  "/api/people",
  "/api/progress",
  "/api/work-requests",
  "/api/quotations",
  "/api/feedback",
  "/api/events",
  "/api/profiles/me",
  "/api/payments",
  "/api/payment-requests"
]);

function isPublicEndpoint(method: string, pathname: string) {
  if (method === "GET" && (pathname === "/api/health" || pathname === "/api/push/config" ||
    pathname === "/api/auth/setup/status" || /^\/api\/profiles\/[^/]+$/.test(pathname) && pathname !== "/api/profiles/me")) {
    return true;
  }
  return method === "POST" && /^\/api\/auth\/(setup|login|send-code|verify-code|refresh|logout)$/.test(pathname);
}

function isAttendanceReadRoute(pathname: string) {
  return pathname === "/api/attendance" ||
    pathname === "/api/attendance/leaves" ||
    pathname === "/api/attendance/leave-requests" ||
    pathname === "/api/attendance/regularization-requests";
}

function isProgressPhotoDownloadRoute(pathname: string) {
  return /^\/api\/progress\/[^/]+\/photos\/\d+\/download$/.test(pathname);
}

function isProjectManagerReportRoute(pathname: string) {
  return /^\/api\/reports\/(progress|expenses|materials)$/.test(pathname);
}

function personForSession(session: AuthenticatedSession) {
  if (session.role === "owner") return undefined;
  const expectedRole = session.role === "employee" ? "Site Engineer" : session.role === "project_manager" ? "Project Manager" : "Client";
  const person = people.find((item) => item.role === expectedRole && typeof item.email === "string" &&
    item.email.toLowerCase() === session.email.toLowerCase());
  if (!person || typeof person.name !== "string") return undefined;
  const sameRoleNames = people.filter((item) => item.role === expectedRole && sameName(item.name, person.name));
  if (sameRoleNames.length !== 1) return undefined;
  return person;
}

function sameName(value: unknown, name: string) {
  return typeof value === "string" && value.toLowerCase() === name.toLowerCase();
}

function progressUpdateForUploader(id: string, session: AuthenticatedSession) {
  const activity = activities.find((item) => item.id === id && item.kind === "progress");
  if (!activity) return undefined;
  const uploaderMatches = activity.submittedByEmail
    ? activity.submittedByEmail.toLowerCase() === session.email.toLowerCase()
    : sameName(activity.actor, session.name);
  return uploaderMatches ? activity : undefined;
}

function assignedProjectNames(session: AuthenticatedSession) {
  if (session.role === "project_manager") {
    return new Set(projects.map((project) => project.name));
  }
  const person = personForSession(session);
  if (!person || typeof person.name !== "string") return new Set<string>();
  const assignedProjects = projects.filter((project) => session.role === "employee"
    ? getProjectEngineers(project).some((name) => sameName(name, person.name))
    : session.role === "project_manager"
      ? getProjectManagers(project).some((name) => sameName(name, person.name)) ||
        !Array.isArray(project.projectManagers) && typeof person.project === "string" && sameName(project.name, person.project)
      : sameName(project.client, person.name) || typeof person.project === "string" && sameName(project.name, person.project)
  );
  const nameCounts = new Map<string, number>();
  for (const project of projects) {
    const projectName = project.name.toLowerCase();
    nameCounts.set(projectName, (nameCounts.get(projectName) ?? 0) + 1);
  }
  return new Set(assignedProjects.filter((project) => nameCounts.get(project.name.toLowerCase()) === 1).map((project) => project.name));
}

function scopedExpenseAllocations(session: AuthenticatedSession) {
  return expenseAllocations
    .filter((allocation) => {
      if (session.role === "project_manager") return true;
      return sameName(allocation.engineer, session.name) &&
        (allocation.assigneeRole ?? "Site Engineer") === "Site Engineer";
    })
    .map((allocation) => {
      const spentCents = expenses.filter((expense) => expense.allocationId === allocation.id &&
        (expense.entryType === "log" || (!expense.entryType && expense.status === "Logged")))
        .reduce((total, expense) => total + Math.round(expense.amount * 100), 0);
      const allocationCents = Math.round(allocation.amount * 100);
      return { ...allocation, spentAmount: spentCents / 100, remainingAmount: (allocationCents - spentCents) / 100 };
    });
}

function belongsToAssignedProject(session: AuthenticatedSession, projectName: unknown) {
  return typeof projectName === "string" && assignedProjectNames(session).has(projectName);
}

function matchesProject(record: { project?: unknown }, projectNames: Set<string>) {
  return typeof record.project === "string" && projectNames.has(record.project);
}

function ownPushTarget(session: AuthenticatedSession, target: { role: AccountRole; userName?: string; userEmail?: string }) {
  return target.role === session.role &&
    (target.userEmail
      ? target.userEmail.toLowerCase() === session.email.toLowerCase()
      : target.userName?.toLowerCase() === session.name.toLowerCase());
}

function authorizeMutation(request: Request, session: AuthenticatedSession): AuthorizationDecision {
  const path = request.path;
  const method = request.method;
  const body = request.body && typeof request.body === "object" ? request.body as Record<string, unknown> : {};
  const projectNames = assignedProjectNames(session);

  if (session.role === "owner") {
    if ((method === "PATCH" || method === "DELETE") && /^\/api\/progress\/[^/]+$/.test(path)) {
      const id = path.slice("/api/progress/".length);
      if (!progressUpdateForUploader(id, session)) {
        return { allowed: false, status: 403, error: "You can only edit or delete progress updates you submitted." };
      }
      return { allowed: true };
    }
    if (method === "POST" && path === "/api/site-visits") {
      if (body.action !== "check-in" || body.createProject === true || body.createProject === "true") {
        return { allowed: false, status: 403, error: "Owners can check in at existing sites but cannot schedule engineer site visits." };
      }
      body.engineer = session.name;
      return { allowed: true };
    }
    if (method === "PATCH" && /^\/api\/site-visits\/[^/]+$/.test(path)) {
      const visit = siteVisits.find((item) => item.id === path.slice("/api/site-visits/".length));
      if (!visit || !sameName(visit.engineer, session.name)) {
        return { allowed: false, status: 403, error: "You can only update your own site visits." };
      }
      body.engineer = session.name;
      return { allowed: true };
    }
    if (method === "POST" && path === "/api/expenses/allocations") body.assignedBy = session.name;
    if (method === "PATCH" && /^\/api\/expenses\/allocations\/[^/]+$/.test(path)) {
      const allocation = expenseAllocations.find((item) =>
        item.id === path.slice("/api/expenses/allocations/".length)
      );
      if (!allocation || !sameName(allocation.assignedBy, session.name) &&
        !sameName(allocation.assignedBy, "Owner")) {
        return { allowed: false, status: 403, error: "You can only edit fund assignments you assigned." };
      }
      body.editedBy = session.name;
    }
    if (method === "PATCH" && /^\/api\/expenses\/[^/]+$/.test(path) && body.status === undefined) {
      const expense = expenses.find((item) => item.id === path.slice("/api/expenses/".length));
      if (!expense || !sameName(expense.submittedBy, session.name)) {
        return { allowed: false, status: 403, error: "You can only edit expenses or requests you submitted." };
      }
    }
    if (method === "PATCH" && /^\/api\/expenses\/[^/]+$/.test(path) && body.status === "Approved") body.assignedBy = session.name;
    if (method === "POST" && path === "/api/material-allocations") body.assignedBy = session.name;
    if (method === "PATCH" && /^\/api\/material-allocations\/[^/]+$/.test(path)) {
      const allocation = materialAllocations.find((item) =>
        item.id === path.slice("/api/material-allocations/".length)
      );
      if (!allocation || !sameName(allocation.assignedBy, session.name)) {
        return { allowed: false, status: 403, error: "You can only edit material assignments you assigned." };
      }
      body.editedBy = session.name;
    }
    if (method === "POST" && path === "/api/material-allocations/restore") body.restoredBy = session.name;
    if (method === "POST" && path === "/api/material-usage") body.loggedBy = session.name;
    if (method === "PATCH" && /^\/api\/material-usage\/[^/]+$/.test(path)) {
      const log = materialUsageLogs.find((item) => item.id === path.slice("/api/material-usage/".length));
      if (!log || !sameName(log.loggedBy ?? log.engineer, session.name)) {
        return { allowed: false, status: 403, error: "You can only edit material usage logs you submitted." };
      }
      body.editedBy = session.name;
    }
    if (method === "PATCH" && /^\/api\/material-requests\/[^/]+\/edit$/.test(path)) {
      const requestId = path.slice("/api/material-requests/".length, -"/edit".length);
      const request = materialRequests.find((item) => item.id === requestId);
      if (!request || !sameName(request.requestedBy, session.name)) {
        return { allowed: false, status: 403, error: "You can only edit your own pending material requests." };
      }
      body.editedBy = session.name;
    }
    if (method === "POST" && path === "/api/progress") {
      body.actor = session.name;
      body.submittedBy = session.name;
      body.submittedByEmail = session.email;
    }
    if (method === "POST" && path === "/api/payments") {
      body.recordedBy = session.name;
      body.recordedByRole = "Owner";
    }
    if (method === "PATCH" && /^\/api\/payments\/[^/]+$/.test(path)) {
      const payment = payments.find((item) => item.id === path.slice("/api/payments/".length));
      if (!payment || !sameName(payment.recordedBy, session.name)) {
        return { allowed: false, status: 403, error: "You can only edit payments you recorded." };
      }
      body.editedBy = session.name;
    }
    if (method === "POST" && path === "/api/payment-requests") {
      body.requestedBy = session.name;
      body.requestedByEmail = session.email;
      body.requestedByRole = "Owner";
    }
    if (method === "PATCH" && /^\/api\/payment-requests\/[^/]+\/edit$/.test(path)) {
      const requestId = path.slice("/api/payment-requests/".length, -"/edit".length);
      const paymentRequest = paymentRequests.find((item) => item.id === requestId);
      if (!paymentRequest || paymentRequest.status !== "Pending" ||
        !sameName(paymentRequest.requestedBy, session.name)) {
        return { allowed: false, status: 403, error: "You can only edit payment requests you submitted." };
      }
      body.editedBy = session.name;
    }
    if (method === "PATCH" && /^\/api\/material-requests\/[^/]+$/.test(path)) {
      body.reviewedBy = session.name;
      if (body.status === "Approved") body.assignedBy = session.name;
    }
    if (method === "POST" && path === "/api/work-requests") {
      return { allowed: false, status: 403, error: "Only clients can submit work requests." };
    }
    if (method === "PATCH" && /^\/api\/work-requests\/[^/]+$/.test(path)) {
      body.reviewedBy = session.name;
      body.reviewedByRole = "Owner";
    }
    if (method === "POST" && path === "/api/expenses") {
      body.submittedBy = session.name;
      body.submittedByRole = "Owner";
    }
    return { allowed: true };
  }

  if (session.role === "project_manager") {
    if ((method === "PATCH" || method === "DELETE") && /^\/api\/progress\/[^/]+$/.test(path)) {
      const id = path.slice("/api/progress/".length);
      const update = progressUpdateForUploader(id, session);
      if (!update || !projectNames.has(update.project)) {
        return { allowed: false, status: 403, error: "You can only edit or delete your own progress updates for assigned projects." };
      }
      return { allowed: true };
    }
    const completionExportRoute = method === "POST"
      ? /^\/api\/projects\/([^/]+)\/completion-export(?:\/[^/]+\/cleanup)?$/.exec(path)
      : null;
    if (completionExportRoute) {
      const project = projects.find((item) => item.id === completionExportRoute[1]);
      if (!project || !projectNames.has(project.name)) {
        return { allowed: false, status: 403, error: "You can only complete projects assigned to you." };
      }
      return { allowed: true };
    }
    if (method === "POST" && path === "/api/expenses/allocations") {
      body.assignedBy = session.name;
      return { allowed: true };
    }
    if (method === "PATCH" && /^\/api\/expenses\/allocations\/[^/]+$/.test(path)) {
      const allocation = expenseAllocations.find((item) =>
        item.id === path.slice("/api/expenses/allocations/".length)
      );
      if (!allocation || !sameName(allocation.assignedBy, session.name) ||
        typeof body.project === "string" && body.project.trim() && !projectNames.has(body.project)) {
        return { allowed: false, status: 403, error: "You can only edit fund assignments you assigned for your projects." };
      }
      body.editedBy = session.name;
      return { allowed: true };
    }
    if (method === "POST" && path === "/api/expenses") {
      body.submittedBy = session.name;
      if (body.entryType === "log") {
        const allocationId = typeof body.allocationId === "string" ? body.allocationId.trim() : "";
        if (allocationId) {
          const allocation = expenseAllocations.find((item) =>
            item.id === allocationId && item.assigneeRole === "Project Manager" &&
            sameName(item.engineer, session.name)
          );
          if (!allocation) {
            return { allowed: false, status: 403, error: "You can only log expenses against funds assigned to you." };
          }
          body.requireAllocation = true;
        } else if (!belongsToAssignedProject(session, body.project)) {
          return { allowed: false, status: 403, error: "You can only log expenses without an allocation for your assigned projects." };
        }
      } else if (typeof body.project === "string" && body.project.trim() && !projectNames.has(body.project)) {
        return { allowed: false, status: 403, error: "You can only add expenses to your assigned projects." };
      }
      body.submittedByRole = "Project Manager";
      return { allowed: true };
    }
    if (method === "POST" && path === "/api/payments") {
      if (!belongsToAssignedProject(session, body.project)) {
        return { allowed: false, status: 403, error: "You can only add payments to your projects." };
      }
      body.recordedBy = session.name;
      body.recordedByRole = "Project Manager";
      return { allowed: true };
    }
    if (method === "PATCH" && /^\/api\/payments\/[^/]+$/.test(path)) {
      const payment = payments.find((item) => item.id === path.slice("/api/payments/".length));
      const editedProject = typeof body.project === "string" ? body.project : payment?.project;
      if (!payment || !sameName(payment.recordedBy, session.name) ||
        !belongsToAssignedProject(session, payment.project) ||
        !belongsToAssignedProject(session, editedProject)) {
        return { allowed: false, status: 403, error: "You can only edit payments you recorded for your assigned projects." };
      }
      body.editedBy = session.name;
      return { allowed: true };
    }
    if (method === "POST" && path === "/api/payment-requests") {
      if (!belongsToAssignedProject(session, body.project)) {
        return { allowed: false, status: 403, error: "You can only request payments for your projects." };
      }
      body.requestedBy = session.name;
      body.requestedByEmail = session.email;
      body.requestedByRole = "Project Manager";
      return { allowed: true };
    }
    if (method === "PATCH" && /^\/api\/payment-requests\/[^/]+\/edit$/.test(path)) {
      const requestId = path.slice("/api/payment-requests/".length, -"/edit".length);
      const paymentRequest = paymentRequests.find((item) => item.id === requestId);
      const editedProject = typeof body.project === "string" ? body.project : paymentRequest?.project;
      if (!paymentRequest || paymentRequest.status !== "Pending" ||
        !sameName(paymentRequest.requestedBy, session.name) ||
        !belongsToAssignedProject(session, paymentRequest.project) ||
        !belongsToAssignedProject(session, editedProject)) {
        return { allowed: false, status: 403, error: "You can only edit your own pending payment requests for your projects." };
      }
      body.editedBy = session.name;
      return { allowed: true };
    }
    if (method === "PATCH" && /^\/api\/expenses\/[^/]+$/.test(path)) {
      const expenseId = path.slice("/api/expenses/".length);
      const expense = expenses.find((item) => item.id === expenseId);
      if (body.status === undefined) {
        if (!expense || (expense.entryType !== "log" && expense.status !== "Logged" &&
          (expense.entryType !== "request" || expense.status !== "Pending review"))) {
          return { allowed: false, status: 403, error: "Only logged expenses and pending extra-funds requests can be edited." };
        }
        if (!sameName(expense.submittedBy, session.name)) {
          return { allowed: false, status: 403, error: "You can only edit expenses or requests you submitted." };
        }
        const editedProject = typeof body.project === "string" ? body.project : expense.project;
        if (editedProject && !projectNames.has(editedProject)) {
          return { allowed: false, status: 403, error: "You can only edit expenses for your assigned projects." };
        }
        return { allowed: true };
      }
      const requester = expense && people.find((person) =>
        sameName(person.name, expense.submittedBy) &&
        (person.role === "Site Engineer" || person.role === "Project Manager")
      );
      if (!expense || expense.entryType === "log" || expense.status !== "Pending review" || !requester) {
        return { allowed: false, status: 403, error: "You can only review pending extra-funds requests from engineers and project managers." };
      }
      if (sameName(expense.submittedBy, session.name)) {
        return { allowed: false, status: 403, error: "You cannot review your own extra-funds request." };
      }
      if (body.status !== "Approved" && body.status !== "Declined") {
        return { allowed: false, status: 403, error: "You can only approve or decline extra-funds requests." };
      }
      if (body.status === "Approved") body.assignedBy = session.name;
      return { allowed: true };
    }
    if (method === "POST" && path === "/api/progress") {
      if (!belongsToAssignedProject(session, body.project)) {
        return { allowed: false, status: 403, error: "You can only add progress updates to your assigned projects." };
      }
      body.actor = session.name;
      body.submittedBy = session.name;
      body.submittedByEmail = session.email;
      return { allowed: true };
    }
    if (method === "POST" && path === "/api/material-categories") {
      body.createdBy = session.name;
      return { allowed: true };
    }
    if (method === "POST" && path === "/api/material-allocations") {
      if (!belongsToAssignedProject(session, body.project)) {
        return { allowed: false, status: 403, error: "You can only assign materials to your assigned projects." };
      }
      body.assignedBy = session.name;
      return { allowed: true };
    }
    if (method === "PATCH" && /^\/api\/material-allocations\/[^/]+$/.test(path)) {
      const allocation = materialAllocations.find((item) =>
        item.id === path.slice("/api/material-allocations/".length)
      );
      if (!allocation || !sameName(allocation.assignedBy, session.name) ||
        !projectNames.has(allocation.project) ||
        !belongsToAssignedProject(session, body.project)) {
        return { allowed: false, status: 403, error: "You can only edit material assignments you assigned for your projects." };
      }
      body.editedBy = session.name;
      return { allowed: true };
    }
    if (method === "POST" && path === "/api/material-allocations/restore") {
      if (!belongsToAssignedProject(session, body.project)) {
        return { allowed: false, status: 403, error: "You can only restore materials from your assigned projects." };
      }
      body.restoredBy = session.name;
      return { allowed: true };
    }
    if (method === "POST" && path === "/api/material-requests") {
      if (!belongsToAssignedProject(session, body.project)) {
        return { allowed: false, status: 403, error: "You can only request materials for your assigned projects." };
      }
      body.requestedBy = session.name;
      body.requestedByRole = "Project Manager";
      return { allowed: true };
    }
    if (method === "PATCH" && /^\/api\/material-usage\/[^/]+$/.test(path)) {
      const log = materialUsageLogs.find((item) => item.id === path.slice("/api/material-usage/".length));
      if (!log || !projectNames.has(log.project) ||
        !sameName(log.loggedBy ?? log.engineer, session.name)) {
        return { allowed: false, status: 403, error: "You can only edit material usage logs you submitted for your projects." };
      }
      body.editedBy = session.name;
      return { allowed: true };
    }
    if (method === "PATCH" && /^\/api\/material-requests\/[^/]+\/edit$/.test(path)) {
      const requestId = path.slice("/api/material-requests/".length, -"/edit".length);
      const request = materialRequests.find((item) => item.id === requestId);
      if (!request || request.status !== "Pending review" || !projectNames.has(request.project) ||
        !sameName(request.requestedBy, session.name)) {
        return { allowed: false, status: 403, error: "You can only edit your own pending material requests for your projects." };
      }
      body.editedBy = session.name;
      return { allowed: true };
    }
    if (method === "PATCH" && /^\/api\/material-requests\/[^/]+$/.test(path)) {
      const request = materialRequests.find((item) => item.id === path.slice("/api/material-requests/".length));
      if (!request || !projectNames.has(request.project) ||
        (sameName(request.requestedBy, session.name) && body.recordMissingMaterial !== true)) {
        return { allowed: false, status: 403, error: "You can only review material requests from other team members for your projects." };
      }
      body.reviewedBy = session.name;
      if (body.status === "Approved") body.assignedBy = session.name;
      return { allowed: true };
    }
    if (method === "POST" && path === "/api/material-usage") {
      const allocation = materialAllocations.find((item) => item.id === body.allocationId);
      if (!allocation || !projectNames.has(allocation.project) ||
        typeof body.project === "string" && body.project !== allocation.project) {
        return { allowed: false, status: 403, error: "You can only log material usage for your assigned projects." };
      }
      body.project = allocation.project;
      body.engineer = allocation.engineer;
      body.loggedBy = session.name;
      return { allowed: true };
    }
    if (method === "POST" && path === "/api/materials") {
      body.submittedBy = session.name;
      return { allowed: true };
    }
    if (method === "POST" && path === "/api/work-requests") {
      return { allowed: false, status: 403, error: "Only clients can submit work requests." };
    }
    if (method === "PATCH" && /^\/api\/work-requests\/[^/]+$/.test(path)) {
      const request = workRequests.find((item) => item.id === path.slice("/api/work-requests/".length));
      if (!request || !projectNames.has(request.project)) {
        return { allowed: false, status: 403, error: "You can only review work requests for your assigned projects." };
      }
      body.reviewedBy = session.name;
      body.reviewedByRole = "Project Manager";
      return { allowed: true };
    }
    if (method === "POST" && path === "/api/site-visits") {
      if (body.createSite === true || body.createSite === "true") {
        if (body.action !== "check-in" || body.createProject === true || body.createProject === "true") {
          return { allowed: false, status: 403, error: "A new site can only be added as a site visit." };
        }
        body.engineer = session.name;
        return { allowed: true };
      }
      if (body.action === "check-in") {
        body.engineer = session.name;
      } else if (body.action !== undefined) {
        return { allowed: false, status: 403, error: "Project managers can only check in when starting a site visit." };
      }
      if (!belongsToAssignedProject(session, body.project)) {
        return { allowed: false, status: 403, error: "You can only manage site visits for your assigned projects." };
      }
      if (body.action !== "check-in") body.engineer = body.engineer || session.name;
      return { allowed: true };
    }
    if (method === "PATCH" && /^\/api\/site-visits\/[^/]+$/.test(path)) {
      const visit = siteVisits.find((item) => item.id === path.slice("/api/site-visits/".length));
      if (!visit || !sameName(visit.engineer, session.name) || (!visit.siteOnly && !projectNames.has(visit.project))) {
        return { allowed: false, status: 403, error: "You can only update site visits assigned to you." };
      }
      body.engineer = session.name;
      return { allowed: true };
    }
    if (method === "PATCH" && /^\/api\/attendance\/(leave|regularization)-requests\/[^/]+$/.test(path)) {
      const requestId = path.slice(path.lastIndexOf("/") + 1);
      const attendanceRequest = path.includes("/leave-requests/")
        ? attendanceLeaveRequests.find((item) => item.id === requestId)
        : attendanceRegularizationRequests.find((item) => item.id === requestId);
      if (!attendanceRequest) {
        return { allowed: false, status: 403, error: "Attendance request was not found." };
      }
      if (sameName(attendanceRequest.engineer, session.name)) {
        return { allowed: false, status: 403, error: "You cannot review your own attendance request." };
      }
      return { allowed: true };
    }
    if (method === "PATCH" && /^\/api\/attendance\/[^/]+\/regularize$/.test(path)) {
      const recordId = path.split("/")[3];
      const record = attendance.find((item) => item.id === recordId);
      if (!record) return { allowed: false, status: 403, error: "Attendance record was not found." };
      if (!people.some((person) =>
        (person.role === "Site Engineer" || person.role === "Project Manager") && sameName(person.name, record.engineer)
      )) {
        return { allowed: false, status: 403, error: "You can only regularize engineer or project manager attendance." };
      }
      if (sameName(record.engineer, session.name)) {
        return { allowed: false, status: 403, error: "You cannot regularize your own attendance." };
      }
      body.regularizedBy = session.name;
      return { allowed: true };
    }
    if (method === "POST" && path === "/api/attendance") {
      body.engineer = session.name;
      return { allowed: true };
    }
    if (method === "POST" && (path === "/api/attendance/leave-requests" || path === "/api/attendance/regularization-requests")) {
      body.engineer = session.name;
      if (path.endsWith("regularization-requests")) {
        const record = attendance.find((item) => item.id === body.attendanceId);
        if (!record || !sameName(record.engineer, session.name)) {
          return { allowed: false, status: 403, error: "You can only regularize your own attendance." };
        }
      }
      return { allowed: true };
    }
    if (method === "POST" && path === "/api/projects") {
      return { allowed: true };
    }
    if (method === "POST" && path === "/api/people") {
      return { allowed: true };
    }
    if (method === "PATCH" && /^\/api\/people\/[^/]+$/.test(path)) {
      return { allowed: true };
    }
    if (method === "DELETE" && /^\/api\/projects\/[^/]+$/.test(path)) {
      return { allowed: false, status: 403, error: "Project managers cannot delete projects or people." };
    }
    if (method === "PATCH" && /^\/api\/profiles\/me$/.test(path)) return authorizeOwnProfile(request, session);
    if (typeof body.project === "string" && !belongsToAssignedProject(session, body.project)) {
      return { allowed: false, status: 403, error: "You can only manage records for your assigned projects." };
    }
    if (method === "PATCH" && /^\/api\/projects\/[^/]+$/.test(path)) {
      const id = path.slice("/api/projects/".length);
      const project = projects.find((item) => item.id === id);
      if (!project || !projectNames.has(project.name)) {
        return { allowed: false, status: 403, error: "You can only edit your assigned projects." };
      }
    }
    if (method === "POST" && ["/api/progress", "/api/material-requests", "/api/expenses", "/api/payments", "/api/quotations", "/api/expenses/allocations", "/api/feedback"].includes(path)) {
      if (typeof body.project === "string" && !belongsToAssignedProject(session, body.project)) {
        return { allowed: false, status: 403, error: "You can only manage records for your assigned projects." };
      }
    }
    if (method === "POST" && path === "/api/payments") {
      body.recordedBy = session.name;
      body.recordedByRole = "Owner";
    }
    if (method === "POST" && path === "/api/progress") {
      body.actor = session.name;
      body.submittedBy = session.name;
      body.submittedByEmail = session.email;
    }
    return { allowed: true };
  }
  if (path === "/api/push/subscriptions" && (method === "POST" || method === "DELETE")) return { allowed: true };

  if (session.role === "employee") {
    if ((method === "PATCH" || method === "DELETE") && /^\/api\/progress\/[^/]+$/.test(path)) {
      const id = path.slice("/api/progress/".length);
      const update = progressUpdateForUploader(id, session);
      if (!update || !projectNames.has(update.project)) {
        return { allowed: false, status: 403, error: "You can only edit or delete your own progress updates for assigned projects." };
      }
      return { allowed: true };
    }
    if (method === "PATCH" && /^\/api\/expenses\/allocations\/[^/]+$/.test(path)) {
      const allocation = expenseAllocations.find((item) =>
        item.id === path.slice("/api/expenses/allocations/".length)
      );
      if (!allocation || !sameName(allocation.assignedBy, session.name) ||
        !sameName(allocation.engineer, session.name)) {
        return { allowed: false, status: 403, error: "You can only edit fund assignments you added to yourself." };
      }
      body.editedBy = session.name;
      return { allowed: true };
    }
    if (method === "PATCH" && /^\/api\/material-usage\/[^/]+$/.test(path)) {
      const log = materialUsageLogs.find((item) => item.id === path.slice("/api/material-usage/".length));
      if (!log || !belongsToAssignedProject(session, log.project) ||
        !sameName(log.loggedBy ?? log.engineer, session.name)) {
        return { allowed: false, status: 403, error: "You can only edit material usage logs you submitted for your assigned projects." };
      }
      body.editedBy = session.name;
      return { allowed: true };
    }
    if (method === "PATCH" && /^\/api\/material-requests\/[^/]+\/edit$/.test(path)) {
      const requestId = path.slice("/api/material-requests/".length, -"/edit".length);
      const request = materialRequests.find((item) => item.id === requestId);
      if (!request || request.status !== "Pending review" ||
        !belongsToAssignedProject(session, request.project) ||
        !belongsToAssignedProject(session, body.project) ||
        !sameName(request.requestedBy, session.name)) {
        return { allowed: false, status: 403, error: "You can only edit your own pending material requests for assigned projects." };
      }
      body.editedBy = session.name;
      return { allowed: true };
    }
    if (method === "POST" && path === "/api/expenses/allocations") {
      if (body.assigneeRole !== "Site Engineer" || typeof body.assignee !== "string" ||
        !sameName(body.assignee, session.name)) {
        return { allowed: false, status: 403, error: "Site engineers can only add funds to themselves." };
      }
      if (typeof body.project === "string" && body.project.trim() && !belongsToAssignedProject(session, body.project)) {
        return { allowed: false, status: 403, error: "You can only add funds to your assigned projects." };
      }
      body.assignee = session.name;
      body.assigneeRole = "Site Engineer";
      body.assignedBy = session.name;
      return { allowed: true };
    }
    if (method === "POST" && path === "/api/material-categories") {
      body.createdBy = session.name;
      return { allowed: true };
    }
    if (method === "PATCH" && /^\/api\/work-requests\/[^/]+$/.test(path)) {
      const request = workRequests.find((item) => item.id === path.slice("/api/work-requests/".length));
      const assignedProject = request && projects.find((project) => project.name === request.project);
      if (!request || !assignedProject || !sameName(assignedProject.engineer, session.name)) {
        return { allowed: false, status: 403, error: "You can only review work requests for projects assigned to you." };
      }
      body.reviewedBy = session.name;
      body.reviewedByRole = "Site Engineer";
      return { allowed: true };
    }
    if (method === "POST" && path === "/api/site-visits") {
      if (body.createSite === true || body.createSite === "true") {
        if (body.action !== "check-in" || body.createProject === true || body.createProject === "true") {
          return { allowed: false, status: 403, error: "A new site can only be added as a site visit." };
        }
        body.engineer = session.name;
        return { allowed: true };
      }
      if (body.action !== "check-in") {
        return { allowed: false, status: 403, error: "Site engineers can check in directly but cannot schedule owner visits." };
      }
      body.engineer = session.name;
      if (body.createProject !== true && body.createProject !== "true" &&
        !belongsToAssignedProject(session, body.project)) {
        return { allowed: false, status: 403, error: "You can only check in at your assigned projects/sites." };
      }
      return { allowed: true };
    }
    if (method === "POST" && path === "/api/attendance") {
      body.engineer = session.name;
      return { allowed: true };
    }
    if (method === "POST" && path === "/api/attendance/leave-requests") {
      body.engineer = session.name;
      return { allowed: true };
    }
    if (method === "POST" && path === "/api/attendance/regularization-requests") {
      const record = attendance.find((item) => item.id === body.attendanceId);
      if (!record || !sameName(record.engineer, session.name)) {
        return { allowed: false, status: 403, error: "You can only request regularization for your own attendance." };
      }
      body.engineer = session.name;
      return { allowed: true };
    }
    if (method === "POST" && ["/api/progress", "/api/material-requests", "/api/material-usage", "/api/expenses"].includes(path)) {
      const isExpenseRequest = path === "/api/expenses" && body.entryType !== "log";
      if (!isExpenseRequest && !belongsToAssignedProject(session, body.project)) {
        return { allowed: false, status: 403, error: "You can only add records to your assigned projects." };
      }
      if (path === "/api/progress") {
        body.actor = session.name;
        body.submittedBy = session.name;
        body.submittedByEmail = session.email;
      } else if (path === "/api/materials") {
        body.submittedBy = session.name;
      } else if (path === "/api/material-requests") {
        body.requestedBy = session.name;
      } else if (path === "/api/material-usage") {
        const allocation = materialAllocations.find((item) => item.id === body.allocationId &&
          (sameName(item.engineer, session.name) || item.shared === true) && projectNames.has(item.project));
        if (!allocation) {
          return { allowed: false, status: 403, error: "You can only log usage against your own material assignments." };
        }
        body.engineer = session.name;
        body.loggedBy = session.name;
        body.project = allocation.project;
      } else {
        body.submittedBy = session.name;
        body.submittedByRole = "Site Engineer";
        if (body.entryType === "log") {
          const allocationId = typeof body.allocationId === "string" ? body.allocationId.trim() : "";
          if (allocationId) {
            const allocation = expenseAllocations.find((item) => item.id === allocationId &&
              sameName(item.engineer, session.name) &&
              (item.assigneeRole ?? "Site Engineer") === "Site Engineer" &&
              (!item.project || item.project === body.project));
            if (!allocation) {
              return { allowed: false, status: 403, error: "You can only log expenses against your own assigned funds." };
            }
            body.requireAllocation = true;
          } else if (!belongsToAssignedProject(session, body.project)) {
            return { allowed: false, status: 403, error: "You can only log expenses without an allocation for your assigned projects." };
          }
        } else if (typeof body.project === "string" && body.project.trim() && !belongsToAssignedProject(session, body.project)) {
          return { allowed: false, status: 403, error: "You can only add records to your assigned projects." };
        }
      }
      return { allowed: true };
    }
    if (method === "PATCH" && /^\/api\/expenses\/[^/]+$/.test(path)) {
      const expense = expenses.find((item) => item.id === path.slice("/api/expenses/".length));
      if (!expense || !sameName(expense.submittedBy, session.name) ||
        (expense.entryType !== "log" && expense.status !== "Logged" &&
          (expense.entryType !== "request" || expense.status !== "Pending review"))) {
        return { allowed: false, status: 403, error: "You can only edit your own logged expenses and pending extra-funds requests." };
      }
      const editedProject = typeof body.project === "string" ? body.project : expense.project;
      if (editedProject && !projectNames.has(editedProject)) {
        return { allowed: false, status: 403, error: "You can only edit expenses for your assigned projects." };
      }
      if (expense.allocationId) {
        const allocation = expenseAllocations.find((item) =>
          item.id === expense.allocationId && sameName(item.engineer, session.name) &&
          (item.assigneeRole ?? "Site Engineer") === "Site Engineer"
        );
        if (!allocation) {
          return { allowed: false, status: 403, error: "You can only edit expenses charged to your own assigned funds." };
        }
      }
      return { allowed: true };
    }
    if (method === "PATCH" && /^\/api\/site-visits\/[^/]+$/.test(path)) {
      const id = path.slice("/api/site-visits/".length);
      const visit = siteVisits.find((item) => item.id === id);
      if (!visit || !sameName(visit.engineer, session.name) || (!visit.siteOnly && !projectNames.has(visit.project))) {
        return { allowed: false, status: 403, error: "You can only update site visits assigned to you." };
      }
      body.engineer = session.name;
      return { allowed: true };
    }
    if (method === "PATCH" && path === "/api/profiles/me") return authorizeOwnProfile(request, session);
    return { allowed: false, status: 403, error: "This action is not available to site engineers." };
  }

  if (session.role === "client") {
    if (method === "POST" && path === "/api/work-requests") {
      if (!belongsToAssignedProject(session, body.project)) {
        return { allowed: false, status: 403, error: "You can only request work for your assigned projects." };
      }
      body.requestedBy = session.name;
      body.requesterEmail = session.email;
      return { allowed: true };
    }
    if (method === "PATCH" && /^\/api\/work-requests\/[^/]+$/.test(path)) {
      return { allowed: false, status: 403, error: "Clients cannot review work requests." };
    }
    if (method === "POST" && path === "/api/payments") {
      if (!belongsToAssignedProject(session, body.project)) {
        return { allowed: false, status: 403, error: "You can only add payments to your assigned project." };
      }
      body.recordedBy = session.name;
      body.recordedByRole = "Client";
      return { allowed: true };
    }
    if (method === "PATCH" && /^\/api\/payments\/[^/]+$/.test(path)) {
      const payment = payments.find((item) => item.id === path.slice("/api/payments/".length));
      const editedProject = typeof body.project === "string" ? body.project : payment?.project;
      if (!payment || !sameName(payment.recordedBy, session.name) ||
        !belongsToAssignedProject(session, payment.project) ||
        !belongsToAssignedProject(session, editedProject)) {
        return { allowed: false, status: 403, error: "You can only edit payments you recorded for your assigned projects." };
      }
      body.editedBy = session.name;
      return { allowed: true };
    }
    if (method === "POST" && path === "/api/payment-requests") {
      return { allowed: false, status: 403, error: "Only owners can send payment requests." };
    }
    if (method === "POST" && path === "/api/feedback") {
      if (!belongsToAssignedProject(session, body.project)) {
        return { allowed: false, status: 403, error: "You can only submit feedback for your assigned project." };
      }
      body.client = session.name;
      return { allowed: true };
    }
    return { allowed: false, status: 403, error: "This action is not available to clients." };
  }
  return { allowed: false, status: 403, error: "This action is not available to this account." };
}

function authorizeOwnProfile(request: Request, session: AuthenticatedSession): AuthorizationDecision {
  const expectedRole = session.role;
  const role = request.query.role;
  const email = request.query.email;
  if (role !== expectedRole || typeof email !== "string" || email.toLowerCase() !== session.email.toLowerCase()) {
    return { allowed: false, status: 403, error: "You can only access your own profile." };
  }
  return { allowed: true };
}

export function authorizeApiRequest(request: Request, session?: AuthenticatedSession): AuthorizationDecision {
  if (!session) return { allowed: false, status: 401, error: "Sign-in is required to access this API." };
  if (session.role === "owner") {
    return request.method === "GET" || request.method === "HEAD"
      ? { allowed: true }
      : authorizeMutation(request, session);
  }
  if (!personForSession(session)) {
    return { allowed: false, status: 403, error: "Your account profile is missing or ambiguous. Contact a workspace owner." };
  }

  const method = request.method;
  const path = request.path;
  if (path === "/api/push/subscriptions" && (method === "POST" || method === "DELETE")) return { allowed: true };
  if (method === "GET") {
    if (session.role === "project_manager" && (projectManagerReadRoutes.has(path) ||
      isProjectManagerReportRoute(path) || isProgressPhotoDownloadRoute(path))) {
      if (path === "/api/profiles/me") return authorizeOwnProfile(request, session);
      return { allowed: true };
    }
    if (session.role === "employee" && (employeeReadRoutes.has(path) || isAttendanceReadRoute(path) || isProgressPhotoDownloadRoute(path))) {
      if (path === "/api/profiles/me") return authorizeOwnProfile(request, session);
      return { allowed: true };
    }
    if (session.role === "client" && (clientReadRoutes.has(path) || isProgressPhotoDownloadRoute(path))) {
      if (path === "/api/profiles/me") return authorizeOwnProfile(request, session);
      return { allowed: true };
    }
    return { allowed: false, status: 403, error: "This resource is not available to this account." };
  }
  return authorizeMutation(request, session);
}

export function apiAccessMiddleware(request: Request, response: Response, next: NextFunction) {
  if (!request.path.startsWith("/api/") || request.method === "OPTIONS" ||
    isPublicEndpoint(request.method, request.path)) {
    next();
    return;
  }
  const session = authenticateBearerHeader(request.get("authorization"), request.get("cookie"));
  const decision = authorizeApiRequest(request, session);
  if (!decision.allowed) {
    response.status(decision.status).json({ error: decision.error });
    return;
  }
  response.locals.authSession = session;
  next();
}

function scopeDashboard(data: Record<string, unknown>, session: AuthenticatedSession) {
  const projectNames = assignedProjectNames(session);
  const ownName = session.name.toLowerCase();
  const isEmployee = session.role === "employee";
  const isProjectManager = session.role === "project_manager";
  const filterProjects = (items: unknown) => Array.isArray(items) ? items.filter((item) =>
    item && typeof item === "object" && matchesProject(item as { project?: unknown }, projectNames)
  ) : [];
  const filterActivities = (items: unknown) => Array.isArray(items) ? items.filter((value) => {
    if (!value || typeof value !== "object") return false;
    const item = value as Activity;
    return projectNames.has(item.project) && (isEmployee || item.kind === "progress");
  }) : [];
  const ownPeople = people.filter((person) => typeof person.email === "string" &&
    person.email.toLowerCase() === session.email.toLowerCase());
  return {
    ...data,
    materialCategories: isProjectManager || isEmployee ? data.materialCategories : [],
    projects: projects.filter((project) => projectNames.has(project.name)),
    quotes: isEmployee ? [] : filterProjects(data.quotes),
    expenses: isProjectManager
      ? Array.isArray(data.expenses) ? data.expenses : []
      : isEmployee
      ? Array.isArray(data.expenses) ? data.expenses.filter((item) => {
        if (!item || typeof item !== "object") return false;
        const expense = item as Expense;
        return matchesProject(expense, projectNames) || !expense.project && sameName(expense.submittedBy, session.name);
      }) : []
      : [],
    payments: filterProjects(data.payments),
    paymentRequests: isEmployee ? [] : filterProjects(data.paymentRequests),
    expenseAllocations: isEmployee || isProjectManager ? scopedExpenseAllocations(session) : [],
    siteVisits: isEmployee
      ? siteVisits.filter((visit) => visit.siteOnly
        ? sameName(visit.engineer, ownName)
        : projectNames.has(visit.project))
      : [],
    activities: filterActivities(data.activities),
    materials: isEmployee ? filterProjects(data.materials) : isProjectManager ? data.materials : [],
    materialAllocations: (isEmployee || isProjectManager)
      ? (Array.isArray(data.materialAllocations) ? data.materialAllocations as typeof materialAllocations : [])
        .filter((allocation) => isProjectManager
          ? projectNames.has(allocation.project)
          : projectNames.has(allocation.project) && (sameName(allocation.engineer, session.name) || allocation.shared === true))
      : [],
    materialUsageLogs: (isEmployee || isProjectManager)
      ? (Array.isArray(data.materialUsageLogs) ? data.materialUsageLogs as typeof materialUsageLogs : [])
        .filter((log) => isProjectManager ? projectNames.has(log.project) : sameName(log.engineer, session.name) && projectNames.has(log.project))
      : [],
    materialRequests: isProjectManager
      ? filterProjects(data.materialRequests)
      : isEmployee
      ? filterProjects(data.materialRequests).filter((request) =>
        request && typeof request === "object" && sameName((request as { requestedBy?: unknown }).requestedBy, session.name))
      : [],
    attendance: isProjectManager
      ? attendance
      : isEmployee ? attendance.filter((record) => sameName(record.engineer, ownName)) : [],
    attendanceLeaves: data.attendanceLeaves ?? [],
    attendanceLeaveRequests: isProjectManager
      ? attendanceLeaveRequests
      : isEmployee ? attendanceLeaveRequests.filter((item) => sameName(item.engineer, ownName)) : [],
    attendanceRegularizationRequests: isProjectManager
      ? attendanceRegularizationRequests
      : isEmployee ? attendanceRegularizationRequests.filter((item) => sameName(item.engineer, ownName)) : [],
    feedback: feedback.filter((item) => projectNames.has(item.project)),
    people: isProjectManager ? people : ownPeople
  };
}

export function scopeApiResponse(pathname: string, body: unknown, session?: AuthenticatedSession, query?: { offset?: unknown; limit?: unknown; search?: unknown; status?: unknown; engineer?: unknown; project?: unknown; date?: unknown; timezoneOffset?: unknown }): unknown {
  if (!session || session.role === "owner") return body;
  if (pathname === "/api/dashboard" && body && typeof body === "object" && !Array.isArray(body)) {
    return scopeDashboard(body as Record<string, unknown>, session);
  }
  if (!Array.isArray(body)) return body;
  const projectNames = assignedProjectNames(session);
  if (pathname === "/api/projects") {
    const search = typeof query?.search === "string" ? query.search.trim().toLowerCase() : "";
    const status = typeof query?.status === "string" ? query.status : "";
    const matchingProjects = projects.filter((project) =>
      projectNames.has(project.name) &&
      (!search || `${project.name} ${project.site} ${project.client}`.toLowerCase().includes(search)) &&
      (!status || status === "All" || project.status === status)
    );
    if (query?.offset === undefined && query?.limit === undefined) return matchingProjects;
    const offset = Number(query.offset);
    const limit = Number(query.limit);
    return matchingProjects.slice(offset, offset + limit);
  }
  if (pathname === "/api/people") {
    const ownPeople = people.filter((person) => typeof person.email === "string" &&
      person.email.toLowerCase() === session.email.toLowerCase());
    if (session.role === "project_manager") {
      return people;
    }
    if (session.role === "employee") {
      const assignedClientNames = new Set(projects
        .filter((project) => projectNames.has(project.name) && project.client.toLowerCase() !== "unassigned")
        .map((project) => project.client.toLowerCase()));
      return people.filter((person) => ownPeople.includes(person) ||
        person.role === "Client" && (
          typeof person.project === "string" && projectNames.has(person.project) ||
          assignedClientNames.has(person.name.toLowerCase())
        ));
    }
    if (session.role === "client") {
      const assignedEngineerNames = new Set(projects
        .filter((project) => projectNames.has(project.name))
        .flatMap(getProjectEngineers)
        .map((name) => name.toLowerCase()));
      const assignedProjectManagerNames = new Set(projects
        .filter((project) => projectNames.has(project.name))
        .flatMap(getProjectManagers)
        .map((name) => name.toLowerCase()));
      return people.filter((person) => ownPeople.includes(person) ||
        person.role === "Site Engineer" && assignedEngineerNames.has(person.name.toLowerCase()) ||
        person.role === "Project Manager" && assignedProjectManagerNames.has(person.name.toLowerCase()));
    }
    return ownPeople;
  }
  if (pathname === "/api/expenses/allocations") {
    return session.role === "employee" || session.role === "project_manager"
      ? scopedExpenseAllocations(session)
      : body;
  }
  if (pathname === "/api/expenses" && session.role === "project_manager") return body;
  if (pathname === "/api/attendance" || pathname === "/api/attendance/leave-requests" ||
    pathname === "/api/attendance/regularization-requests") {
    if (session.role === "project_manager") {
      if (pathname === "/api/attendance") {
        return body;
      }
      return body;
    }
    return body.filter((item) => item && typeof item === "object" &&
      "engineer" in item && sameName((item as { engineer: unknown }).engineer, session.name));
  }
  if (pathname === "/api/attendance/leaves") return body;
  if (pathname === "/api/work-requests") {
    return body.filter((item) => item && typeof item === "object" &&
      matchesProject(item as { project?: unknown }, projectNames) &&
      (session.role !== "client" ||
        (item as { requesterEmail?: unknown }).requesterEmail === session.email));
  }
  if (pathname === "/api/site-visits") {
    const engineer = typeof query?.engineer === "string" ? query.engineer : "";
    const project = typeof query?.project === "string" ? query.project : "";
    const date = typeof query?.date === "string" ? query.date : "";
    const visibleVisits = siteVisits.filter((visit) =>
      (session.role === "project_manager"
        ? true
        : visit.siteOnly
        ? sameName(visit.engineer, session.name)
        : projectNames.has(visit.project)) &&
      (!engineer || engineer === "All" || visit.engineer === engineer) &&
      (!project || project === "All" || visit.project === project || visit.site === project) &&
      (!date || visit.date === date)
    ).slice().sort((left, right) => right.date.localeCompare(left.date));
    if (query?.offset === undefined && query?.limit === undefined) return visibleVisits;
    const offset = Number(query.offset);
    const limit = Number(query.limit);
    return visibleVisits.slice(offset, offset + limit);
  }
  if (pathname === "/api/progress") {
    const project = typeof query?.project === "string" ? query.project : "";
    const date = typeof query?.date === "string" ? query.date : "";
    const timezoneOffset = Number(query?.timezoneOffset ?? 0);
    const visibleActivities = activities.filter((activity) => {
      if (activity.kind !== "progress" || !projectNames.has(activity.project) ||
        project && project !== "All" && activity.project !== project) return false;
      if (!date) return true;
      if (!activity.createdAt || !Number.isInteger(timezoneOffset)) return false;
      const timestamp = Date.parse(activity.createdAt);
      if (!Number.isFinite(timestamp)) return false;
      const localDate = new Date(timestamp - timezoneOffset * 60_000).toISOString().slice(0, 10);
      return localDate === date;
    });
    if (query?.offset === undefined && query?.limit === undefined) return visibleActivities;
    const offset = Number(query.offset);
    const limit = Number(query.limit);
    return visibleActivities.slice(offset, offset + limit);
  }
  if (pathname === "/api/material-allocations") {
    return session.role === "employee"
      ? body.filter((allocation) => allocation && typeof allocation === "object" &&
        (sameName((allocation as { engineer?: unknown }).engineer, session.name) ||
          (allocation as { shared?: unknown }).shared === true) &&
        matchesProject(allocation as { project?: unknown }, projectNames))
      : session.role === "project_manager"
        ? body.filter((allocation) => allocation && typeof allocation === "object" &&
          matchesProject(allocation as { project?: unknown }, projectNames))
        : body;
  }
  if (pathname === "/api/material-usage") {
    return session.role === "employee"
      ? body.filter((item) => item && typeof item === "object" && sameName((item as { engineer?: unknown }).engineer, session.name) && projectNames.has((item as { project?: string }).project ?? ""))
      : session.role === "project_manager"
        ? body.filter((item) => item && typeof item === "object" && matchesProject(item as { project?: unknown }, projectNames))
        : body;
  }
  if (pathname === "/api/materials" && session.role === "project_manager") return body;
  if (pathname === "/api/expenses" && session.role === "employee") {
    return body.filter((item) => item && typeof item === "object" &&
      (matchesProject(item as { project?: unknown }, projectNames) ||
        !(item as { project?: unknown }).project &&
        sameName((item as { submittedBy?: unknown }).submittedBy, session.name)));
  }
  if (["/api/quotations", "/api/expenses", "/api/payments", "/api/payment-requests", "/api/materials", "/api/material-requests", "/api/progress", "/api/feedback"].includes(pathname)) {
    return body.filter((item) => item && typeof item === "object" &&
      matchesProject(item as { project?: unknown }, projectNames) &&
      (pathname !== "/api/material-requests" || session.role !== "employee" ||
        sameName((item as { requestedBy?: unknown }).requestedBy, session.name)) &&
      (session.role !== "client" || pathname !== "/api/progress" || (item as Activity).kind === "progress"));
  }
  return body;
}

export function scopeWorkspaceUpdate(update: WorkspaceUpdate, session: AuthenticatedSession): WorkspaceUpdate | undefined {
  if (session.role === "owner") return update;
  if (session.role === "project_manager") {
    if (update.resource === "attendance") {
      return {
        ...update,
        ...(update.push ? {
          push: {
            ...update.push,
            targets: update.push.targets.filter((target) => ownPushTarget(session, target))
          }
        } : {})
      };
    }
    if (update.resource === "materialCategories" || update.resource === "materials") return update;
    if (update.resource === "expenses" && (!update.project || assignedProjectNames(session).has(update.project))) {
      return {
        ...update,
        ...(update.push ? { push: { ...update.push, targets: update.push.targets.filter((target) => ownPushTarget(session, target)) } } : {})
      };
    }
    if (update.resource === "expenseAllocations" && update.allocation &&
      ((update.allocation.assigneeRole === "Project Manager" &&
        sameName(update.allocation.engineer, session.name)) ||
        update.previousAssignment?.assigneeRole === "Project Manager" &&
        sameName(update.previousAssignment.engineer, session.name) ||
        sameName(update.allocation.assignedBy, session.name) ||
        sameName(update.allocation.editedBy, session.name)) &&
      (!update.allocation.project || assignedProjectNames(session).has(update.allocation.project)) &&
      (!update.previousAssignment?.project || assignedProjectNames(session).has(update.previousAssignment.project))) {
      return {
        ...update,
        ...(update.allocation.project ? { project: update.allocation.project } : {}),
        ...(update.push ? {
          push: {
            ...update.push,
            targets: update.push.targets.filter((target) =>
              target.role === "project_manager" && target.userName === session.name)
          }
        } : {})
      };
    }
    const project = update.project ?? update.visit?.project ?? update.materialAllocation?.project ??
      update.previousAssignment?.project ?? update.previousProject;
    if ((project && assignedProjectNames(session).has(project) ||
      update.previousProject && assignedProjectNames(session).has(update.previousProject)) &&
      ["materialAllocations", "materialRequests", "materialUsage", "expenseAllocations", "progress", "payments", "paymentRequests", "siteVisits"].includes(update.resource)) {
      return {
        ...update,
        ...(project ? { project } : {}),
        ...(update.push ? { push: { ...update.push, targets: update.push.targets.filter((target) => ownPushTarget(session, target)) } } : {})
      };
    }
    return undefined;
  }
  if (session.role === "employee") {
    if (update.resource === "materialCategories") return update;
    if (update.resource === "materialRequests" && update.materialRequest &&
      sameName(update.materialRequest.requestedBy, session.name) &&
      assignedProjectNames(session).has(update.materialRequest.project)) return update;
    if (update.resource === "expenses" && update.expense && sameName(update.expense.submittedBy, session.name)) return update;
    if (update.resource === "payments" &&
      (update.project && assignedProjectNames(session).has(update.project) ||
        update.previousProject && assignedProjectNames(session).has(update.previousProject))) {
      return { ...update, push: undefined };
    }
    const push = update.push;
    if (update.resource === "materialRequests" && push?.targets.some((target) => ownPushTarget(session, target))) {
      return { ...update, push: { ...push, targets: push.targets.filter((target) => ownPushTarget(session, target)) } };
    }
    if (update.resource === "expenseAllocations" && update.allocation &&
      ((update.allocation.assigneeRole ?? "Site Engineer") === "Site Engineer" &&
        sameName(update.allocation.engineer, session.name) ||
        (update.previousAssignment?.assigneeRole ?? "Site Engineer") === "Site Engineer" &&
        sameName(update.previousAssignment?.engineer, session.name))) return update;
    if (update.resource === "materialAllocations" && update.materialAllocation &&
      (sameName(update.materialAllocation.engineer, session.name) ||
        update.materialAllocation.shared === true && assignedProjectNames(session).has(update.materialAllocation.project) ||
        sameName(update.previousAssignment?.engineer, session.name) ||
        update.previousAssignment?.shared === true &&
        assignedProjectNames(session).has(update.previousAssignment.project ?? ""))) return update;
    if (update.resource === "materialUsage" && update.engineer &&
      (sameName(update.engineer, session.name) ||
        sameName(update.materialUsageLog?.loggedBy, session.name)) &&
      assignedProjectNames(session).has(update.project ?? "")) return update;
    if (update.resource === "siteVisits" && update.visit &&
      (update.visit.siteOnly
        ? sameName(update.visit.engineer, session.name)
        : assignedProjectNames(session).has(update.visit.project))) return update;
    if (update.resource === "workRequests" && update.project && assignedProjectNames(session).has(update.project)) {
      return {
        ...update,
        ...(push ? { push: { ...push, targets: push.targets.filter((target) => ownPushTarget(session, target)) } } : {})
      };
    }
    if (update.resource === "attendance" &&
      (sameName(update.engineer, session.name) || update.push?.targets.some((target) => ownPushTarget(session, target)))) {
      return {
        ...update,
        ...(update.push ? {
          push: {
            ...update.push,
            targets: update.push.targets.filter((target) => ownPushTarget(session, target))
          }
        } : {})
      };
    }
    return undefined;
  }
  if ((update.resource !== "progress" && update.resource !== "quotations" && update.resource !== "payments" &&
    update.resource !== "paymentRequests" && update.resource !== "workRequests") ||
    !(update.project && belongsToAssignedProject(session, update.project) ||
      update.previousProject && belongsToAssignedProject(session, update.previousProject))) return undefined;
  return {
    ...update,
    ...(update.push ? {
      push: {
        ...update.push,
        targets: update.push.targets.filter((target) => ownPushTarget(session, target))
      }
    } : {})
  };
}

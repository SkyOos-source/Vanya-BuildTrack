import "dotenv/config";
import "reflect-metadata";
import cors from "cors";
import express from "express";
import { existsSync } from "node:fs";
import path from "node:path";
import { RegisterRoutes } from "./generated/routes";
import { findOwnerAccount, getProjectEngineers, getProjectManagers, initializeStore, ownerAuditLogs, people, projects, recordOwnerAction, restoreStoreSnapshot, saveStore, snapshotStore, type Expense, type ExpenseAllocation, type MaterialAllocation, type Payment, type SiteVisit } from "./data/store";
import { getPushPublicKey, isPushSubscription, pushConfigured, removePushSubscription, savePushSubscription } from "./push";
import { publishWorkspaceUpdate, subscribeToWorkspaceUpdates } from "./realtime";
import { authenticateBearerHeader } from "./features/auth/session";
import { apiAccessMiddleware, scopeApiResponse, scopeWorkspaceUpdate } from "./features/auth/access";
import { createInitialOwnerSetupCode } from "./features/auth/service";

const app = express();
const port = Number(process.env.PORT ?? 3001);
let workspaceRequestQueue: Promise<void> = Promise.resolve();

function auditOwnerRequest(request: express.Request, body: unknown) {
  const session = authenticateBearerHeader(request.get("authorization"));
  const owner = session?.role === "owner" ? findOwnerAccount(session.email) : undefined;
  if (!owner || request.path.startsWith("/api/push/") || request.path.startsWith("/api/auth/")) return;
  const parts = request.path.split("/").filter(Boolean);
  const collection = parts[1] === "expenses" && parts[2] === "allocations"
    ? "expense-allocations"
    : parts[1] === "attendance" && ["leaves", "leave-requests", "regularization-requests"].includes(parts[2] ?? "")
      ? parts[2]
      : parts[1] ?? "workspace";
  const resources: Record<string, string> = {
    projects: "Project",
    quotations: "Quotation",
    expenses: "Expense",
    "expense-allocations": "Expense allocation",
    "site-visits": "Site visit",
    progress: "Progress update",
    materials: "Material",
    "material-requests": "Material request",
    "work-requests": "Work request",
    attendance: "Attendance",
    "leave-requests": "Leave request",
    "regularization-requests": "Regularization request",
    leaves: "Attendance leave",
    people: "Person",
    feedback: "Feedback",
    backups: "Backup",
    profiles: "Profile"
  };
  const resource = resources[collection] ?? collection.replace(/-/g, " ").replace(/s$/, "");
  const payload = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const record = payload.record && typeof payload.record === "object"
    ? payload.record as Record<string, unknown>
    : payload.request && typeof payload.request === "object"
      ? payload.request as Record<string, unknown>
      : {};
  const target = typeof record.id === "string"
    ? record.id
    : parts.find((part, index) => index > 1 && part !== "regularize" && part !== "download");
  const requestedStatus = payload.decision ?? payload.status ?? record.status;
  let action = request.method === "POST" ? "Created" : request.method === "DELETE" ? "Deleted" : "Updated";
  if (typeof requestedStatus === "string" && ["Approved", "Declined", "Paid"].includes(requestedStatus)) {
    action = requestedStatus;
  } else if (parts.includes("regularize")) {
    action = "Regularized";
  } else if (request.path === "/api/backups") {
    action = "Requested";
  }
  recordOwnerAction(owner, action, resource, target);
}

app.use(cors());
app.use(express.json({ limit: "15mb" }));
app.use((request, response, next) => {
  const attendanceReadMayMaterializeRecords = request.method === "GET" && (
    request.path === "/api/attendance" ||
    request.path === "/api/dashboard" ||
    request.path === "/api/reports/attendance"
  );
  const sendJson = response.json.bind(response);
  const releaseIfClosed = () => {
    if (response.locals.workspaceResponseClosed === true) {
      const release = response.locals.releaseWorkspaceRequest;
      if (typeof release === "function") release();
    }
  };
  const sendResponse = (body: unknown) => {
    if (response.statusCode >= 400 && typeof response.locals.storeSnapshot === "string") {
      try {
        restoreStoreSnapshot(response.locals.storeSnapshot);
      } catch (error) {
        console.error("Unable to roll back a failed workspace request:", error);
      }
      response.locals.storeSnapshot = undefined;
    } else if (response.statusCode < 400) {
      response.locals.storeSnapshot = undefined;
    }
    response.locals.persistencePending = false;
    if (response.statusCode < 400) {
      const record = (body as { record?: Record<string, unknown> } | null)?.record;
      if (request.method === "POST" && request.path === "/api/materials") {
        publishWorkspaceUpdate({ resource: "materials" });
      } else if (request.method === "POST" && request.path === "/api/material-categories") {
        publishWorkspaceUpdate({ resource: "materialCategories" });
      } else if (request.method === "POST" && request.path === "/api/material-requests") {
        publishWorkspaceUpdate({
          resource: "materialRequests",
          ...(typeof record?.project === "string" ? { project: record.project } : {}),
          push: {
            title: "Vanya BuildTrack",
            body: "Material request received. An engineer submitted a request for your review.",
            targets: [{ role: "owner", url: "/admin/materials" }]
          }
        });
      } else if (request.method === "POST" && request.path === "/api/attendance/regularization-requests") {
        publishWorkspaceUpdate({
          resource: "attendance",
          push: {
            title: "Attendance regularization requested",
            body: `${request.body?.engineer ?? "An engineer"} requested a missed check-out correction.`,
            targets: [{ role: "owner", url: "/admin/attendance" }]
          }
        });
      } else if (request.method === "POST" && request.path === "/api/attendance/leave-requests") {
        publishWorkspaceUpdate({
          resource: "attendance",
          push: {
            title: "Engineer leave requested",
            body: `${request.body?.engineer ?? "An engineer"} requested leave for ${request.body?.date ?? "a scheduled date"}.`,
            targets: [{ role: "owner", url: "/admin/attendance" }]
          }
        });
      } else if (request.method === "PATCH" && /^\/api\/attendance\/(leave|regularization)-requests\/[^/]+$/.test(request.path)) {
        const requestRecord = (body as { request?: { engineer?: string; status?: string; date?: string } } | null)?.request;
        const isLeaveRequest = request.path.includes("/leave-requests/");
        const engineer = people.find((person) => person.role === "Site Engineer" && person.name === requestRecord?.engineer);
        publishWorkspaceUpdate({
          resource: "attendance",
          ...(requestRecord?.engineer && requestRecord.status ? {
            push: {
              title: `${isLeaveRequest ? "Leave" : "Attendance"} ${requestRecord.status.toLowerCase()}`,
              body: isLeaveRequest
                ? `Your leave request for ${requestRecord.date ?? "the requested date"} was ${requestRecord.status.toLowerCase()}.`
                : `Your attendance regularization request was ${requestRecord.status.toLowerCase()}.`,
              targets: [{
                role: "employee",
                userName: requestRecord.engineer,
                ...(engineer ? { userEmail: engineer.email } : {}),
                url: "/engineer/attendance"
              }]
            }
          } : {})
        });
      } else if (request.method === "POST" && request.path === "/api/expenses") {
        publishWorkspaceUpdate({
          resource: "expenses",
          ...(record?.status === "Pending review" ? {
            push: {
              title: "Vanya BuildTrack",
              body: "Expense request received. An engineer submitted an expense request for your review.",
              targets: [{ role: "owner", url: "/admin/expenses" }]
            }
          } : {})
        });
      }
    }
    const scopedBody = scopeApiResponse(request.path, body, response.locals.authSession, request.query);
    const sentResponse = sendJson(scopedBody);
    releaseIfClosed();
    return sentResponse;
  };
  response.json = ((body: unknown) => {
    if (response.statusCode >= 400) return sendResponse(body);
    if (request.method !== "GET" && request.method !== "HEAD" && request.method !== "OPTIONS") {
      auditOwnerRequest(request, body);
    }
    const shouldPersist = request.method !== "GET" && request.method !== "HEAD" && request.method !== "OPTIONS" &&
      !request.path.startsWith("/api/auth/");
    if (!shouldPersist && !attendanceReadMayMaterializeRecords) return sendResponse(body);
    response.locals.persistencePending = true;
    void saveStore().then(() => {
      response.locals.storeSnapshot = undefined;
      if (request.method === "POST" && request.path === "/api/expenses/allocations") {
        const allocation = (body as { record?: ExpenseAllocation } | null)?.record;
        if (allocation) {
          const isProjectManager = allocation.assigneeRole === "Project Manager";
          publishWorkspaceUpdate({
            resource: "expenseAllocations",
            ...(allocation.project ? { project: allocation.project } : {}),
            allocation,
            push: {
              title: "Expense funds assigned",
              body: `${allocation.amount} assigned${allocation.project ? ` for ${allocation.project}` : ""} project expenses.`,
              targets: [{
                role: isProjectManager ? "project_manager" : "employee",
                userName: allocation.engineer,
                url: isProjectManager ? "/project_manager/expenses" : "/engineer/expenses"
              }]
            }
          });
        }
      }
      if (request.method === "PATCH" && /^\/api\/expenses\/[^/]+$/.test(request.path)) {
        const approval = body as { allocation?: ExpenseAllocation; record?: Expense } | null;
        if (approval?.record?.status === "Approved" && approval.allocation) {
          const allocation = approval.allocation;
          const isProjectManager = allocation.assigneeRole === "Project Manager";
          const assignee = people.find((person) => person.name.toLowerCase() === allocation.engineer.toLowerCase());
          publishWorkspaceUpdate({
            resource: "expenseAllocations",
            ...(allocation.project ? { project: allocation.project } : {}),
            allocation,
            push: {
              title: "Additional funds approved",
              body: `${allocation.amount} added to your assigned funds${allocation.project ? ` for ${allocation.project}` : ""}.`,
              targets: [{
                role: isProjectManager ? "project_manager" : "employee",
                userName: allocation.engineer,
                ...(assignee ? { userEmail: assignee.email } : {}),
                url: isProjectManager ? "/project_manager/expenses" : "/engineer/expenses"
              }]
            }
          });
          publishWorkspaceUpdate({
            resource: "expenses",
            ...(approval.record.project ? { project: approval.record.project } : {}),
            expense: approval.record
          });
        }
      }
      if (request.method === "POST" && request.path === "/api/material-allocations") {
        const allocation = (body as { record?: MaterialAllocation } | null)?.record;
        if (allocation) {
          publishWorkspaceUpdate({
            resource: "materialAllocations",
            project: allocation.project,
            materialAllocation: allocation,
            push: {
              title: "Materials assigned",
              body: `${allocation.quantity} ${allocation.unit} of ${allocation.material} assigned to ${allocation.project}.`,
              targets: [{ role: "employee", userName: allocation.engineer, url: "/engineer/materials" }]
            }
          });
          publishWorkspaceUpdate({ resource: "materials" });
        }
      }
      if (request.method === "POST" && request.path === "/api/material-usage") {
        const log = (body as { record?: { engineer?: string; project?: string } } | null)?.record;
        if (log?.engineer) publishWorkspaceUpdate({ resource: "materialUsage", project: log.project, engineer: log.engineer });
      }
      if (request.method === "POST" && request.path === "/api/payments") {
        const payment = (body as { record?: Payment } | null)?.record;
        if (payment) {
          const project = projects.find((item) => item.name === payment.project);
          const client = project && people.find((person) => person.role === "Client" &&
            (person.name === project.client || person.project === project.name));
          publishWorkspaceUpdate({
            resource: "payments",
            project: payment.project,
            push: payment.recordedByRole === "Client"
              ? {
                  title: "Payment recorded by client",
                  body: `${payment.recordedBy} recorded an ${payment.method.toLowerCase()} payment for ${payment.project}.`,
                  targets: [{ role: "owner", url: "/admin/projects-sites" }]
                }
              : client
                ? {
                    title: "Payment recorded by owner",
                    body: `A ${payment.method.toLowerCase()} payment was recorded for ${payment.project}.`,
                    targets: [{ role: "client", userName: client.name, userEmail: client.email, url: "/client/my-projects" }]
                  }
                : undefined
          });
        }
      }
      if (request.method === "PATCH" && /^\/api\/material-requests\/[^/]+$/.test(request.path)) {
        const payload = body as { record?: { project: string; requestedBy: string; status: string; material: string; quantity: string }; allocation?: MaterialAllocation; material?: import("./data/store").Material; materialCategory?: import("./data/store").MaterialCategory; engineerEmail?: string } | null;
        const requestRecord = payload?.record;
        if (requestRecord) {
          publishWorkspaceUpdate({
            resource: "materialRequests",
            project: requestRecord.project,
            ...(payload.allocation ? { materialAllocation: payload.allocation } : {}),
            push: {
              title: `Material request ${requestRecord.status.toLowerCase()}`,
              body: requestRecord.status === "Approved"
                ? `${requestRecord.quantity} of ${requestRecord.material} was assigned to ${requestRecord.project}.`
                : `Your request for ${requestRecord.material} at ${requestRecord.project} was declined.`,
              targets: [{
                role: "employee",
                userName: requestRecord.requestedBy,
                ...(payload.engineerEmail ? { userEmail: payload.engineerEmail } : {}),
                url: "/engineer/materials"
              }]
            }
          });
          if (payload.allocation) {
            publishWorkspaceUpdate({ resource: "materialAllocations", materialAllocation: payload.allocation });
          }
          if (payload.material) publishWorkspaceUpdate({ resource: "materials" });
          if (payload.materialCategory) publishWorkspaceUpdate({ resource: "materialCategories" });
        }
      }
      if (request.path === "/api/work-requests" || /^\/api\/work-requests\/[^/]+$/.test(request.path)) {
        const requestRecord = (body as { record?: { id: string; project: string; requestedBy: string; requesterEmail: string; status: string; description: string } } | null)?.record;
        if (requestRecord) {
          if (request.method === "POST") {
            const project = projects.find((item) => item.name === requestRecord.project);
            const engineers = project ? getProjectEngineers(project).flatMap((name) => {
              const engineer = people.find((person) => person.role === "Site Engineer" &&
                (person.name.toLowerCase() === name.toLowerCase() || person.email.toLowerCase() === name.toLowerCase()));
              return engineer ? [engineer] : [];
            }) : [];
            const managers = project ? getProjectManagers(project).flatMap((name) => {
              const manager = people.find((person) => person.role === "Project Manager" &&
                (person.name.toLowerCase() === name.toLowerCase() || person.email.toLowerCase() === name.toLowerCase()));
              return manager ? [manager] : [];
            }) : [];
            publishWorkspaceUpdate({
              resource: "workRequests",
              project: requestRecord.project,
              push: {
                title: "New client work request",
                body: `${requestRecord.requestedBy} requested additional work for ${requestRecord.project}.`,
                targets: [
                  { role: "owner", url: "/admin/work-requests" },
                  ...engineers.map((engineer) => ({ role: "employee" as const, userName: engineer.name, userEmail: engineer.email, url: "/employee/work-requests" })),
                  ...managers.map((manager) => ({ role: "project_manager" as const, userName: manager.name, userEmail: manager.email, url: "/project_manager/work-requests" }))
                ]
              }
            });
          } else {
            publishWorkspaceUpdate({
              resource: "workRequests",
              project: requestRecord.project,
              push: {
                title: `Work request ${requestRecord.status.toLowerCase()}`,
                body: `Your request for ${requestRecord.project} was ${requestRecord.status.toLowerCase()}.`,
                targets: [{ role: "client", userName: requestRecord.requestedBy, userEmail: requestRecord.requesterEmail, url: "/client/work-requests" }]
              }
            });
          }
        }
      }
      if (request.path === "/api/site-visits" || /^\/api\/site-visits\/[^/]+$/.test(request.path)) {
        const visit = (body as { record?: SiteVisit } | null)?.record;
        if (visit) {
          const action = request.method === "POST" ? "scheduled" : request.body?.action;
          if (action === "scheduled" || action === "check-in" || action === "check-out") {
            const isScheduled = action === "scheduled";
            publishWorkspaceUpdate({
              resource: "siteVisits",
              visit: {
                id: visit.id,
                project: visit.project,
                site: visit.site,
                engineer: visit.engineer,
                date: visit.date,
                purpose: visit.purpose,
                status: visit.status
              },
              action,
              ...(isScheduled ? {
                push: {
                  title: "New site visit scheduled",
                  body: `${visit.project} is scheduled for ${new Date(`${visit.date}T00:00:00`).toLocaleDateString()}.`,
                  targets: [{ role: "employee" as const, userName: visit.engineer, url: "/engineer/site-visits" }]
                }
              } : {})
            });
          }
        }
      }
      return sendResponse(body);
    }).catch((error: unknown) => {
      console.error("Unable to persist workspace data:", error);
      if (typeof response.locals.storeSnapshot === "string") {
        try {
          restoreStoreSnapshot(response.locals.storeSnapshot);
        } catch (restoreError) {
          console.error("Unable to roll back a failed workspace request:", restoreError);
        }
        response.locals.storeSnapshot = undefined;
      }
      response.status(500);
      response.locals.persistencePending = false;
      sendJson({ error: "The record could not be saved to the database." });
      releaseIfClosed();
    });
    return response;
  }) as typeof response.json;
  next();
});

app.use(apiAccessMiddleware);

app.use((request, response, next) => {
  const isWorkspaceWrite = request.method !== "GET" && request.method !== "HEAD" && request.method !== "OPTIONS" &&
    !request.path.startsWith("/api/auth/");
  const isAuthStoreWrite = request.method === "POST" &&
    (request.path === "/api/auth/setup" || request.path === "/api/auth/verify-code");
  const materializesAttendance = request.method === "GET" && (
    request.path === "/api/attendance" ||
    request.path === "/api/dashboard" ||
    request.path === "/api/reports/attendance"
  );
  if (!isWorkspaceWrite && !isAuthStoreWrite && !materializesAttendance) {
    next();
    return;
  }

  const queuedRequest = workspaceRequestQueue.then(() => new Promise<void>((resolve) => {
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      response.removeListener("finish", release);
      response.removeListener("close", onClose);
      resolve();
    };
    const onClose = () => {
      response.locals.workspaceResponseClosed = true;
      if (response.locals.persistencePending !== true) release();
    };
    response.once("finish", release);
    response.locals.workspaceResponseClosed = false;
    response.locals.persistencePending = true;
    response.locals.releaseWorkspaceRequest = release;
    response.once("close", onClose);
    if (request.aborted || response.destroyed) {
      release();
      return;
    }
    response.locals.storeSnapshot = snapshotStore();
    next();
  }));
  workspaceRequestQueue = queuedRequest.catch((error: unknown) => {
    console.error("Unable to serialize a workspace request:", error);
  });
});

app.get("/api/events", (_request, response) => {
  const session = response.locals.authSession;
  response.status(200).set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive"
  });
  response.flushHeaders();
  response.write(": connected\n\n");

  const unsubscribe = subscribeToWorkspaceUpdates((update) => {
    if (!response.destroyed && !response.writableEnded) {
      const scopedUpdate = scopeWorkspaceUpdate(update, session);
      if (scopedUpdate) response.write(`data: ${JSON.stringify(scopedUpdate)}\n\n`);
    }
  });
  const heartbeat = setInterval(() => {
    if (!response.destroyed && !response.writableEnded) response.write(": keep-alive\n\n");
  }, 25_000);

  response.on("close", () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
});

app.get("/api/push/config", (_request, response) => {
  response.json({ enabled: pushConfigured, publicKey: pushConfigured ? getPushPublicKey() : null });
});

app.post("/api/push/subscriptions", (request, response) => {
  if (!pushConfigured) {
    response.status(503).json({ error: "Web Push is not configured on the server." });
    return;
  }
  const body = request.body && typeof request.body === "object" ? request.body as Record<string, unknown> : {};
  const { subscription } = body;
  const session = response.locals.authSession;
  if (!session || !isPushSubscription(subscription)) {
    response.status(400).json({ error: "A valid push subscription is required." });
    return;
  }
  if (!savePushSubscription(subscription, session.name, session.role, session.email)) {
    response.status(409).json({ error: "This push subscription belongs to another account." });
    return;
  }
  response.status(201).json({ enabled: true });
});

app.delete("/api/push/subscriptions", (request, response) => {
  const endpoint = request.body?.endpoint;
  const session = response.locals.authSession;
  if (typeof endpoint !== "string" || !endpoint.startsWith("https://")) {
    response.status(400).json({ error: "A valid push subscription endpoint is required." });
    return;
  }
  if (session) removePushSubscription(endpoint, { role: session.role, email: session.email, name: session.name });
  response.json({ enabled: false });
});

app.get("/api/audit-logs", (request, response) => {
  const session = authenticateBearerHeader(request.get("authorization"));
  if (!session) {
    response.status(401).json({ error: "Sign-in is required to view audit logs." });
    return;
  }
  if (session.role !== "owner" || !findOwnerAccount(session.email)) {
    response.status(403).json({ error: "Owner access is required to view audit logs." });
    return;
  }
  response.json(ownerAuditLogs);
});

RegisterRoutes(app);

const frontendDirectory = path.resolve(__dirname, "../public");
if (existsSync(frontendDirectory)) {
  app.use(express.static(frontendDirectory));
  app.get("*", (request, response, next) => {
    if (request.path === "/api" || request.path.startsWith("/api/")) {
      next();
      return;
    }
    response.sendFile(path.join(frontendDirectory, "index.html"));
  });
}

app.use((error: unknown, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
  console.error("API request failed:", error);
  response.status(500).json({ error: "The API could not process this request." });
});

void initializeStore().then(() => {
  const setupCode = createInitialOwnerSetupCode();
  if (setupCode) {
    console.info(`Initial owner setup code: ${setupCode}`);
  }
  app.listen(port, () => {
    console.log(`BuildTrack API listening on http://localhost:${port}`);
  });
}).catch((error: unknown) => {
  console.error("Unable to initialize the workspace database:", error);
  process.exitCode = 1;
});

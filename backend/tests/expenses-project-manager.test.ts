import assert from "node:assert/strict";
import test from "node:test";
import {
  expenseAllocations,
  expenses,
  people,
  projects,
  restoreStoreSnapshot,
  snapshotStore
} from "../src/data/store";
import { authorizeApiRequest, scopeApiResponse, scopeWorkspaceUpdate } from "../src/features/auth/access";
import type { AuthenticatedSession } from "../src/features/auth/session";
import { createExpense, createExpenseAllocation, updateExpense } from "../src/features/expenses/service";
import type { Request } from "express";

const manager: AuthenticatedSession = {
  name: "Manager One",
  email: "manager@example.com",
  role: "project_manager"
};
const owner: AuthenticatedSession = {
  name: "Owner One",
  email: "owner@example.com",
  role: "owner"
};

function request(method: string, path: string, body: Record<string, unknown> = {}) {
  return { method, path, body } as unknown as Request;
}

test("project managers can assign funds and spend their allocation on any project", async () => {
  const original = snapshotStore();
  try {
    projects.push(
      {
        id: "manager-site",
        name: "Manager site",
        site: "North site",
        engineer: "Engineer One",
        projectManager: manager.name,
        client: "Client One",
        status: "Active",
        progress: 10,
        budget: 1000,
        spent: 0,
        dueDate: "30 Nov 2026",
        image: ""
      },
      {
        id: "other-site",
        name: "Other site",
        site: "South site",
        engineer: "Engineer Two",
        projectManager: "Another Manager",
        client: "Client Two",
        status: "Active",
        progress: 10,
        budget: 1000,
        spent: 0,
        dueDate: "30 Nov 2026",
        image: ""
      }
    );
    people.push(
      {
        id: "manager-one",
        name: manager.name,
        email: manager.email,
        role: "Project Manager",
        project: "No assigned sites"
      },
      {
        id: "engineer-one",
        name: "Engineer One",
        email: "engineer@example.com",
        role: "Site Engineer",
        project: "No assigned sites"
      }
    );

    const allocationResult = await createExpenseAllocation({
      assignee: manager.name,
      assigneeRole: "Project Manager",
      amount: 100,
      assignedBy: owner.name
    });
    assert.equal(allocationResult.status, 201);
    const allocation = allocationResult.body.record;
    assert.equal(allocation.assigneeRole, "Project Manager");
    assert.equal(allocation.project, undefined);

    const validLog = {
      allocationId: allocation.id,
      entryType: "log",
      project: "Other site",
      submittedBy: "Forged"
    };
    assert.equal(authorizeApiRequest(request("POST", "/api/expenses", validLog), manager).allowed, true);
    assert.equal(validLog.project, "Other site");
    assert.equal(validLog.submittedBy, manager.name);
    assert.equal(validLog.requireAllocation, true);

    const invalidLog = {
      allocationId: "not-your-allocation",
      entryType: "log",
      project: "Other site"
    };
    assert.equal(authorizeApiRequest(request("POST", "/api/expenses", invalidLog), manager).allowed, false);

    const loggedExpense = await createExpense({
      ...validLog,
      description: "Site transport",
      amount: 25,
      attachment: "data:image/jpeg;base64,/9j/4AAQ"
    }, async () => "https://images.example.test/manager-expense.jpg");
    assert.equal(loggedExpense.status, 201);
    assert.equal(loggedExpense.body.record.project, "Other site");
    assert.equal(loggedExpense.body.record.allocationId, allocation.id);

    const visibleAllocations = scopeApiResponse("/api/expenses/allocations", expenseAllocations, manager) as typeof expenseAllocations;
    assert.equal(authorizeApiRequest(request("GET", "/api/expenses/allocations"), manager).allowed, true);
    assert.deepEqual(visibleAllocations.map((item) => item.id), [allocation.id]);
    const scopedDashboard = scopeApiResponse("/api/dashboard", { expenseAllocations }, manager) as { expenseAllocations: typeof expenseAllocations };
    assert.deepEqual(scopedDashboard.expenseAllocations.map((item) => item.id), [allocation.id]);
    assert.equal(scopeWorkspaceUpdate({
      resource: "expenseAllocations",
      allocation,
      project: "Manager site"
    }, manager)?.resource, "expenseAllocations");
    assert.equal(scopeWorkspaceUpdate({
      resource: "expenseAllocations",
      allocation
    }, manager)?.resource, "expenseAllocations");

    const managerAssignment = {
      assignee: manager.name,
      assigneeRole: "Project Manager",
      amount: 100
    };
    assert.equal(authorizeApiRequest(request("POST", "/api/expenses/allocations", managerAssignment), manager).allowed, true);
    assert.equal(managerAssignment.assignedBy, manager.name);
    const assignedToSelf = await createExpenseAllocation(managerAssignment);
    assert.equal(assignedToSelf.status, 201);
    assert.equal(assignedToSelf.body.record.engineer, manager.name);
    assert.equal(assignedToSelf.body.record.assignedBy, manager.name);
    const assignedToEngineer = await createExpenseAllocation({
      assignee: "Engineer One",
      assigneeRole: "Site Engineer",
      amount: 100,
      assignedBy: managerAssignment.assignedBy
    });
    assert.equal(assignedToEngineer.status, 201);
    assert.equal(assignedToEngineer.body.record.engineer, "Engineer One");
    assert.equal(assignedToEngineer.body.record.assignedBy, manager.name);
    const updatedVisibleAllocations = scopeApiResponse("/api/expenses/allocations", expenseAllocations, manager) as typeof expenseAllocations;
    assert.equal(updatedVisibleAllocations.some((item) => item.id === assignedToEngineer.body.record.id), true);
    const updatedDashboard = scopeApiResponse("/api/dashboard", { expenseAllocations }, manager) as { expenseAllocations: typeof expenseAllocations };
    assert.equal(updatedDashboard.expenseAllocations.some((item) => item.id === assignedToEngineer.body.record.id), true);
    assert.equal(scopeWorkspaceUpdate({
      resource: "expenseAllocations",
      allocation: assignedToEngineer.body.record
    }, manager)?.resource, "expenseAllocations");

    const invalidAssignment = await createExpenseAllocation({
      assignee: manager.name,
      assigneeRole: "Project Manager",
      project: "Missing site",
      amount: 100
    });
    assert.equal(invalidAssignment.status, 400);
    assert.equal(expenses[0].allocationId, allocation.id);
  } finally {
    restoreStoreSnapshot(original);
  }
});

test("project managers can log expenses on assigned sites without a fund allocation", async () => {
  const original = snapshotStore();
  try {
    projects.push({
      id: "manager-unfunded-site",
      name: "Manager unfunded site",
      site: "Unfunded site",
      engineer: "Engineer One",
      projectManager: manager.name,
      client: "Client One",
      status: "Active",
      progress: 10,
      budget: 1000,
      spent: 0,
      dueDate: "30 Nov 2026",
      image: ""
    });
    people.push({
      id: "manager-unfunded-person",
      name: manager.name,
      email: manager.email,
      role: "Project Manager",
      project: "No assigned sites"
    });
    const body: Record<string, unknown> = {
      project: "Manager unfunded site",
      entryType: "log",
      description: "Unfunded site expense",
      amount: 125,
      paymentMethod: "Cash"
    };
    assert.equal(authorizeApiRequest(request("POST", "/api/expenses", body), manager).allowed, true);
    assert.equal(body.submittedByRole, "Project Manager");
    assert.equal(body.requireAllocation, undefined);

    const loggedExpense = await createExpense(body);
    assert.equal(loggedExpense.status, 201);
    assert.equal(loggedExpense.body.record.allocationId, undefined);
    assert.equal(loggedExpense.body.record.submittedByRole, "Project Manager");
    assert.equal(expenseAllocations.length, 0);

    const otherProjectBody = {
      ...body,
      project: "Unassigned site",
      submittedBy: manager.name,
      submittedByRole: "Project Manager"
    };
    assert.equal(authorizeApiRequest(request("POST", "/api/expenses", otherProjectBody), manager).allowed, false);
  } finally {
    restoreStoreSnapshot(original);
  }
});

test("project managers can review other team members' extra-funds requests and see all expenses", async () => {
  const original = snapshotStore();
  try {
    projects.push({
      id: "request-review-site",
      name: "Request review site",
      site: "Review site",
      engineer: "Engineer One",
      client: "Client One",
      status: "Active",
      progress: 10,
      budget: 1000,
      spent: 0,
      dueDate: "30 Nov 2026",
      image: ""
    });
    people.push(
      { id: "review-manager", name: manager.name, email: manager.email, role: "Project Manager", project: "No assigned sites" },
      { id: "review-engineer", name: "Engineer One", email: "engineer@example.com", role: "Site Engineer", project: "Request review site" },
      { id: "review-other-manager", name: "Another Manager", email: "another-manager@example.com", role: "Project Manager", project: "No assigned sites" }
    );

    const engineerRequestResult = await createExpense({
      project: "Request review site",
      description: "Engineer extra funds",
      amount: 150,
      submittedBy: "Engineer One",
      entryType: "request"
    });
    const managerRequestResult = await createExpense({
      description: "Manager extra funds",
      amount: 250,
      submittedBy: "Another Manager",
      entryType: "request"
    });
    const ownRequestBody = {
      description: "Own extra funds",
      amount: 300,
      submittedBy: "Forged",
      entryType: "request"
    };
    assert.equal(authorizeApiRequest(request("POST", "/api/expenses", ownRequestBody), manager).allowed, true);
    assert.equal(ownRequestBody.submittedBy, manager.name);
    const ownRequestResult = await createExpense(ownRequestBody);
    assert.equal(engineerRequestResult.status, 201);
    assert.equal(managerRequestResult.status, 201);
    assert.equal(ownRequestResult.status, 201);
    const engineerRequest = engineerRequestResult.body.record;
    const managerRequest = managerRequestResult.body.record;
    const ownRequest = ownRequestResult.body.record;

    assert.equal(authorizeApiRequest(request("PATCH", `/api/expenses/${ownRequest.id}`, { amount: 350 }), manager).allowed, true);
    assert.equal(authorizeApiRequest(request("PATCH", `/api/expenses/${engineerRequest.id}`, { amount: 175 }), manager).allowed, false);

    const engineerApproval = { status: "Approved", assignedBy: "Forged" };
    assert.equal(authorizeApiRequest(request("PATCH", `/api/expenses/${engineerRequest.id}`, engineerApproval), manager).allowed, true);
    assert.equal(engineerApproval.assignedBy, manager.name);
    const approvedEngineerRequest = await updateExpense(engineerRequest.id, {
      ...engineerApproval,
      receipt: "data:image/jpeg;base64,/9j/4A=="
    }, async () => "https://images.example.test/engineer-payment.jpg");
    assert.equal(approvedEngineerRequest.status, 200);
    assert.equal(approvedEngineerRequest.body.allocation.assigneeRole, "Site Engineer");
    assert.equal(approvedEngineerRequest.body.allocation.assignedBy, manager.name);

    const managerApproval = { status: "Approved", assignedBy: "Forged" };
    assert.equal(authorizeApiRequest(request("PATCH", `/api/expenses/${managerRequest.id}`, managerApproval), manager).allowed, true);
    assert.equal(managerApproval.assignedBy, manager.name);
    const approvedManagerRequest = await updateExpense(managerRequest.id, {
      ...managerApproval,
      receipt: "data:image/jpeg;base64,/9j/4A=="
    }, async () => "https://images.example.test/manager-payment.jpg");
    assert.equal(approvedManagerRequest.status, 200);
    assert.equal(approvedManagerRequest.body.allocation.assigneeRole, "Project Manager");
    assert.equal(approvedManagerRequest.body.allocation.assignedBy, manager.name);

    assert.equal(authorizeApiRequest(request("PATCH", `/api/expenses/${ownRequest.id}`, { status: "Approved" }), manager).allowed, false);
    assert.equal(authorizeApiRequest(request("PATCH", `/api/expenses/${engineerRequest.id}`, { status: "Paid" }), manager).allowed, false);

    const visibleExpenses = scopeApiResponse("/api/expenses", expenses, manager) as typeof expenses;
    assert.equal(visibleExpenses.some((expense) => expense.id === ownRequest.id), true);
    assert.equal(visibleExpenses.some((expense) => expense.id === managerRequest.id), true);
    const dashboard = scopeApiResponse("/api/dashboard", { expenses }, manager) as { expenses: typeof expenses };
    assert.deepEqual(dashboard.expenses.map((expense) => expense.id), expenses.map((expense) => expense.id));
    assert.equal(scopeWorkspaceUpdate({ resource: "expenses", expense: ownRequest }, manager)?.resource, "expenses");
  } finally {
    restoreStoreSnapshot(original);
  }
});

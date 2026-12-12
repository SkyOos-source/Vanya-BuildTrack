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
import { createExpense, createExpenseAllocation } from "../src/features/expenses/service";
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
      amount: 25
    });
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

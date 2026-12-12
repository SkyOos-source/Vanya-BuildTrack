import assert from "node:assert/strict";
import test from "node:test";
import { paymentRequests, people, payments, projects, restoreStoreSnapshot, snapshotStore, type Project } from "../src/data/store";
import { authorizeApiRequest, scopeApiResponse, scopeWorkspaceUpdate } from "../src/features/auth/access";
import { createPayment } from "../src/features/payments/service";
import { createPaymentRequest } from "../src/features/payments/request-service";
import { R2StorageError } from "../src/object-storage/r2";
import type { AuthenticatedSession } from "../src/features/auth/session";
import type { Request } from "express";

const client: AuthenticatedSession = { name: "Payment Client", email: "payment-client@example.com", role: "client" };
const owner: AuthenticatedSession = { name: "Payment Owner", email: "payment-owner@example.com", role: "owner" };
const engineer: AuthenticatedSession = { name: "Payment Engineer", email: "payment-engineer@example.com", role: "employee" };
const projectManager: AuthenticatedSession = { name: "Payment Manager", email: "payment-manager@example.com", role: "project_manager" };

function request(method: string, path: string, body: Record<string, unknown> = {}) {
  return { method, path, body, query: {} } as unknown as Request;
}

function project(id: string, name: string, assignedClient: string): Project {
  return {
    id,
    name,
    site: `${name} site`,
    client: assignedClient,
    engineer: "Unassigned",
    status: "Active",
    progress: 10,
    budget: 0,
    spent: 0,
    dueDate: "To be confirmed",
    image: ""
  };
}

test("owners and assigned clients can record project payments with online proof", async () => {
  const original = snapshotStore();
  try {
    projects.push(project("payment-project", "Payment Project", client.name), project("other-project", "Other Project", "Other Client"));
    people.push({
      id: "payment-client-person",
      name: client.name,
      email: client.email,
      role: "Client",
      project: "Payment Project"
    });

    assert.equal(authorizeApiRequest(request("GET", "/api/payments"), client).allowed, true);
    assert.equal((await createPayment({
      project: "Payment Project",
      amount: 10,
      method: "Online",
      recordedBy: client.name,
      recordedByRole: "Client"
    })).status, 400);
    assert.equal((await createPayment({
      project: "Payment Project",
      amount: 10.001,
      method: "Cash",
      recordedBy: client.name,
      recordedByRole: "Client"
    })).status, 400);

    const clientBody = { project: "Payment Project", recordedBy: "Forged", recordedByRole: "Owner" };
    assert.equal(authorizeApiRequest(request("POST", "/api/payments", clientBody), client).allowed, true);
    assert.equal(clientBody.recordedBy, client.name);
    assert.equal(clientBody.recordedByRole, "Client");
    const paymentImage = "data:image/jpeg;base64,/9j/AA==";
    const online = await createPayment({
      project: "Payment Project",
      amount: 10.25,
      method: "Online",
      proofImage: paymentImage,
      recordedBy: client.name,
      recordedByRole: "Client"
    }, async () => { throw new R2StorageError("Storage disabled in tests."); });
    assert.equal(online.status, 503);

    const ownerBody = { project: "Other Project", recordedBy: "Forged", recordedByRole: "Client" };
    assert.equal(authorizeApiRequest(request("POST", "/api/payments", ownerBody), owner).allowed, true);
    assert.equal(ownerBody.recordedBy, owner.name);
    assert.equal(ownerBody.recordedByRole, "Owner");
    const cash = await createPayment({ ...ownerBody, amount: 50, method: "Cash" });
    assert.equal(cash.status, 201);
    assert.equal((cash.body.record as { proofImage?: string }).proofImage, undefined);
    const ownerRequestBody: Record<string, unknown> = { project: "Payment Project", amount: 40, requestedBy: "Forged sender" };
    assert.equal(authorizeApiRequest(request("POST", "/api/payment-requests", ownerRequestBody), owner).allowed, true);
    assert.equal(ownerRequestBody.requestedBy, owner.name);
    assert.equal(ownerRequestBody.requestedByRole, "Owner");
    const ownerRequest = await createPaymentRequest(ownerRequestBody);
    assert.equal(ownerRequest.status, 201);
    assert.equal((ownerRequest.body.record as { requestedByRole: string }).requestedByRole, "Owner");

    assert.equal(authorizeApiRequest(request("POST", "/api/payments", { project: "Other Project" }), client).allowed, false);
    assert.deepEqual((scopeApiResponse("/api/payments", payments, client) as Array<{ project: string }>).map((item) => item.project), []);
  } finally {
    restoreStoreSnapshot(original);
  }
});

test("engineers can read payment details only for assigned projects", () => {
  const original = snapshotStore();
  try {
    projects.push(
      { ...project("engineer-project", "Engineer Project", "Payment Client"), engineer: engineer.name },
      project("other-project", "Other Project", "Other Client")
    );
    people.push({
      id: "payment-engineer-person",
      name: engineer.name,
      email: engineer.email,
      role: "Site Engineer",
      project: "Engineer Project"
    });

    payments.push(
      {
        id: "PAY-ENGINEER",
        project: "Engineer Project",
        amount: 125,
        method: "Cash",
        recordedBy: owner.name,
        recordedByRole: "Owner",
        date: "02 Dec 2026"
      },
      {
        id: "PAY-OTHER",
        project: "Other Project",
        amount: 250,
        method: "Cash",
        recordedBy: owner.name,
        recordedByRole: "Owner",
        date: "02 Dec 2026"
      }
    );

    assert.equal(authorizeApiRequest(request("GET", "/api/payments"), engineer).allowed, true);
    assert.deepEqual(
      (scopeApiResponse("/api/payments", payments, engineer) as typeof payments).map((payment) => payment.id),
      ["PAY-ENGINEER"]
    );
    const scopedDashboard = scopeApiResponse("/api/dashboard", { payments }, engineer) as { payments: typeof payments };
    assert.deepEqual(scopedDashboard.payments.map((payment) => payment.id), ["PAY-ENGINEER"]);
    assert.equal(scopeWorkspaceUpdate({ resource: "payments", project: "Engineer Project" }, engineer)?.resource, "payments");
    assert.equal(scopeWorkspaceUpdate({ resource: "payments", project: "Other Project" }, engineer), undefined);
  } finally {
    restoreStoreSnapshot(original);
  }
});

test("project managers can request payments from clients and record payments across projects", async () => {
  const original = snapshotStore();
  try {
    projects.push(project("manager-payment-project", "Manager Payment Project", client.name));
    people.push(
      {
        id: "manager-payment-client",
        name: client.name,
        email: client.email,
        role: "Client",
        project: "Manager Payment Project"
      },
      {
        id: "manager-payment-manager",
        name: projectManager.name,
        email: projectManager.email,
        role: "Project Manager",
        project: "No assigned sites"
      }
    );

    const requestBody = {
      project: "Manager Payment Project",
      amount: 75,
      requestedBy: "Forged sender",
      requestedByEmail: "forged@example.com",
      requestedByRole: "Owner"
    };
    assert.equal(authorizeApiRequest(request("POST", "/api/payment-requests", requestBody), projectManager).allowed, true);
    assert.equal(requestBody.requestedBy, projectManager.name);
    assert.equal(requestBody.requestedByEmail, projectManager.email);
    assert.equal(requestBody.requestedByRole, "Project Manager");
    const paymentRequest = await createPaymentRequest(requestBody);
    assert.equal(paymentRequest.status, 201);
    const savedRequest = paymentRequest.body.record as typeof paymentRequests[number];
    assert.equal(savedRequest.requestedByRole, "Project Manager");
    assert.equal(
      (scopeApiResponse("/api/payment-requests", paymentRequests, projectManager) as typeof paymentRequests)
        .some((item) => item.id === savedRequest.id),
      true
    );
    assert.equal(scopeWorkspaceUpdate({ resource: "paymentRequests", project: savedRequest.project }, projectManager)?.resource, "paymentRequests");

    const paymentBody: Record<string, unknown> = { project: savedRequest.project, amount: 75, method: "Cash", requestId: savedRequest.id };
    assert.equal(authorizeApiRequest(request("POST", "/api/payments", paymentBody), projectManager).allowed, true);
    assert.equal(paymentBody["recordedBy"], projectManager.name);
    assert.equal(paymentBody["recordedByRole"], "Project Manager");
    const payment = await createPayment(paymentBody);
    assert.equal(payment.status, 201);
    assert.equal((payment.body.record as { recordedByRole: string }).recordedByRole, "Project Manager");
    assert.equal(savedRequest.status, "Paid");
    assert.equal(
      (scopeApiResponse("/api/payments", payments, projectManager) as typeof payments)
        .some((item) => item.recordedBy === projectManager.name),
      true
    );

    const invalidRequest = { project: "Unknown Project", amount: 10 };
    assert.equal(authorizeApiRequest(request("POST", "/api/payment-requests", invalidRequest), projectManager).allowed, false);
  } finally {
    restoreStoreSnapshot(original);
  }
});

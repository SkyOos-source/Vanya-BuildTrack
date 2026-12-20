import assert from "node:assert/strict";
import test from "node:test";
import { expenseAllocations, expenses, people, projects, restoreStoreSnapshot, snapshotStore } from "../src/data/store";
import { createExpense, createExpenseAllocation, listExpenseAllocations, updateExpense } from "../src/features/expenses/service";

test("allocated funds are reduced only by logged project expenses", async () => {
  const original = snapshotStore();
  try {
    people.push({
      id: "expense-test-engineer",
      name: "Expense Test Engineer",
      role: "Site Engineer",
      project: "Expense Test Project",
      email: "expense-test@example.com"
    });
    projects.push({
      id: "expense-test-project",
      name: "Expense Test Project",
      site: "Test site",
      client: "Test client",
      engineer: "Expense Test Engineer",
      status: "Active",
      progress: 0,
      budget: 0,
      spent: 0,
      dueDate: "To be confirmed",
      image: "test.jpg"
    });

    const allocationResult = await createExpenseAllocation({ engineer: "Expense Test Engineer", amount: 1000 });
    assert.equal(allocationResult.status, 201);
    const allocation = allocationResult.body.record as { id: string; remainingAmount: number };
    assert.equal(allocation.remainingAmount, 1000);
    for (const invalidAmount of [0, -1, 1.234]) {
      assert.equal((await createExpenseAllocation({ engineer: "Expense Test Engineer", amount: invalidAmount })).status, 400);
    }
    assert.equal((await createExpenseAllocation({ engineer: "Missing Engineer", amount: 100 })).status, 400);

    const requestResult = await createExpense({
      project: "Expense Test Project",
      description: "Request additional funds",
      amount: 300,
      submittedBy: "Expense Test Engineer",
      entryType: "request"
    });
    assert.equal(requestResult.status, 201);
    assert.equal(listExpenseAllocations("Expense Test Engineer")[0].remainingAmount, 1000);
    const sampleImage = "data:image/jpeg;base64,/9j/4AAQ";
    const missingReceipt = await createExpense({
      project: "Expense Test Project",
      description: "Expense without receipt",
      amount: 10,
      submittedBy: "Expense Test Engineer",
      entryType: "log",
      allocationId: allocation.id
    });
    assert.equal(missingReceipt.status, 400);
    assert.equal((missingReceipt.body as { error: string }).error, "Attach at least one receipt image before logging an expense.");
    for (const invalidAmount of [0, -1, 0.001]) {
      assert.equal((await createExpense({
        project: "Expense Test Project",
        description: "Invalid amount",
        amount: invalidAmount,
        submittedBy: "Expense Test Engineer",
        entryType: "log",
        allocationId: allocation.id,
        attachment: sampleImage
      })).status, 400);
    }
    assert.equal((await createExpense({
      project: "Expense Test Project",
      description: "Unsupported attachment",
      amount: 10,
      submittedBy: "Expense Test Engineer",
      entryType: "log",
      allocationId: allocation.id,
      attachment: "not-an-image-or-pdf"
    })).status, 400);
    assert.equal((await createExpense({
      project: "Expense Test Project",
      description: "Too many attachments",
      amount: 10,
      submittedBy: "Expense Test Engineer",
      entryType: "log",
      attachments: Array(6).fill(sampleImage)
    })).status, 400);
    assert.equal((await createExpense({
      project: "Expense Test Project",
      description: "Invalid attachment in list",
      amount: 10,
      submittedBy: "Expense Test Engineer",
      entryType: "log",
      attachments: [sampleImage, "not-an-image"]
    })).status, 400);
    assert.equal((await createExpense({
      project: "Expense Test Project",
      description: "PDF receipt",
      amount: 10,
      submittedBy: "Expense Test Engineer",
      entryType: "log",
      allocationId: allocation.id,
      attachment: "data:application/pdf;base64,JVBERi0xLjQ="
    })).status, 400);
    assert.equal(listExpenseAllocations("Expense Test Engineer")[0].remainingAmount, 1000);
    assert.equal((await createExpense({
      project: "Missing Project",
      description: "Invalid project",
      amount: 10,
      submittedBy: "Expense Test Engineer",
      entryType: "log",
      allocationId: allocation.id,
      attachment: sampleImage
    })).status, 400);
    assert.equal((await createExpense({
      project: "Expense Test Project",
      description: "Invalid allocation owner",
      amount: 10,
      submittedBy: "Another Engineer",
      entryType: "log",
      allocationId: allocation.id,
      attachment: sampleImage
    })).status, 400);

    const logResult = await createExpense({
      project: "Expense Test Project",
      description: "Cement purchase",
      amount: 400,
      submittedBy: "Expense Test Engineer",
      entryType: "log",
      allocationId: allocation.id,
      attachment: sampleImage
    }, async () => "https://images.example.test/expense.jpg");
    assert.equal(logResult.status, 201);
    assert.equal(listExpenseAllocations("Expense Test Engineer")[0].remainingAmount, 600);
    const loggedRecord = logResult.body.record as { id: string; createdAt?: string };
    assert.ok(loggedRecord.createdAt && Number.isFinite(Date.parse(loggedRecord.createdAt)));
    const approvalResult = await updateExpense(loggedRecord.id, { status: "Approved" });
    assert.equal(approvalResult.status, 400);
    assert.equal((approvalResult.body as { error: string }).error, "Logged expenses are recorded immediately and do not require approval.");
    assert.equal(expenses.find((expense) => expense.id === loggedRecord.id)?.status, "Logged");

    const editedLog = await updateExpense(loggedRecord.id, {
      project: "Expense Test Project",
      description: "Updated cement purchase",
      amount: 450
    });
    assert.equal(editedLog.status, 200);
    assert.equal((editedLog.body as { record: { editedAt?: string; amount: number; description: string } }).record.amount, 450);
    assert.equal((editedLog.body as { record: { editedAt?: string; amount: number; description: string } }).record.description, "Updated cement purchase");
    assert.ok((editedLog.body as { record: { editedAt?: string } }).record.editedAt);
    assert.equal((editedLog.body as { allocation: { remainingAmount: number } }).allocation.remainingAmount, 550);
    assert.equal(listExpenseAllocations("Expense Test Engineer")[0].remainingAmount, 550);

    const overspendResult = await createExpense({
      project: "Expense Test Project",
      description: "Overspend",
      amount: 700,
      submittedBy: "Expense Test Engineer",
      entryType: "log",
      allocationId: allocation.id,
      attachment: sampleImage
    }, async () => "https://images.example.test/expense.jpg");
    assert.equal(overspendResult.status, 201);
    assert.equal(listExpenseAllocations("Expense Test Engineer").find((item) => item.id === allocation.id)?.remainingAmount, -150);
    assert.equal(expenses.filter((expense) => expense.description === "Overspend").length, 1);

    const additionalAllocationResult = await createExpenseAllocation({ engineer: "Expense Test Engineer", amount: 50 });
    assert.equal(additionalAllocationResult.status, 201);
    const additionalAllocation = additionalAllocationResult.body.record as { id: string; remainingAmount: number };
    assert.equal(additionalAllocation.remainingAmount, 50);
    const allocationBalances = listExpenseAllocations("Expense Test Engineer");
    assert.equal(allocationBalances.find((item) => item.id === allocation.id)?.remainingAmount, -150);
    assert.equal(allocationBalances.reduce((total, item) => total + item.remainingAmount, 0), -100);

    const decimalAllocationResult = await createExpenseAllocation({ engineer: "Expense Test Engineer", amount: 0.3 });
    assert.equal(decimalAllocationResult.status, 201);
    const decimalAllocation = decimalAllocationResult.body.record as { id: string };
    for (const [description, amount] of [["Ten paise", 0.1], ["Twenty paise", 0.2]] as const) {
      assert.equal((await createExpense({
        project: "Expense Test Project",
        description,
        amount,
        submittedBy: "Expense Test Engineer",
        entryType: "log",
        allocationId: decimalAllocation.id,
        attachment: sampleImage
      }, async () => "https://images.example.test/expense.jpg")).status, 201);
    }
    assert.equal(listExpenseAllocations("Expense Test Engineer").find((item) => item.id === decimalAllocation.id)?.remainingAmount, 0);
    assert.equal((await createExpense({
      project: "Expense Test Project",
      description: "One paise overspend",
      amount: 0.01,
      submittedBy: "Expense Test Engineer",
      entryType: "log",
      allocationId: decimalAllocation.id,
      attachment: sampleImage
    }, async () => "https://images.example.test/expense.jpg")).status, 201);
    assert.equal(listExpenseAllocations("Expense Test Engineer").find((item) => item.id === decimalAllocation.id)?.remainingAmount, -0.01);
    assert.equal(expenseAllocations.length, 3);
  } finally {
    restoreStoreSnapshot(original);
  }
});

test("approving an extra-funds request requires payment evidence and leaves balances unchanged otherwise", async () => {
  const original = snapshotStore();
  try {
    people.push({
      id: "expense-approval-test-engineer",
      name: "Expense Approval Test Engineer",
      role: "Site Engineer",
      project: "Expense Approval Test Project",
      email: "expense-approval-test@example.com"
    });
    projects.push({
      id: "expense-approval-test-project",
      name: "Expense Approval Test Project",
      site: "Test site",
      client: "Test client",
      engineer: "Expense Approval Test Engineer",
      status: "Active",
      progress: 0,
      budget: 0,
      spent: 0,
      dueDate: "To be confirmed",
      image: "test.jpg"
    });
    const request = await createExpense({
      description: "Additional site funds",
      amount: 250,
      submittedBy: "Expense Approval Test Engineer",
      entryType: "request"
    });
    assert.equal(request.status, 201);
    const record = request.body.record as { id: string; status: string };
    const editedRequest = await updateExpense(record.id, {
      description: "Updated additional site funds",
      amount: 275
    });
    assert.equal(editedRequest.status, 200);
    assert.equal((editedRequest.body as { record: { amount: number; updatedAt?: string } }).record.amount, 275);
    assert.ok((editedRequest.body as { record: { updatedAt?: string } }).record.updatedAt);
    const approval = await updateExpense(record.id, { status: "Approved" });
    assert.equal(approval.status, 400);
    assert.equal((approval.body as { error: string }).error, "Upload a valid payment image before approving this extra-funds request.");
    assert.equal(expenses.find((expense) => expense.id === record.id)?.status, "Pending review");
    assert.equal(listExpenseAllocations("Expense Approval Test Engineer").length, 0);
    const approved = await updateExpense(record.id, {
      status: "Approved",
      receipt: "data:image/jpeg;base64,/9j/4A==",
      assignedBy: "Test Owner"
    }, async () => "https://images.example.test/payment-proof.jpg");
    assert.equal(approved.status, 200);
    const allocation = (approved.body as { allocation: { amount: number; remainingAmount: number; receipt: string } }).allocation;
    assert.equal(allocation.amount, 275);
    assert.equal(allocation.remainingAmount, 275);
    assert.equal(allocation.receipt, "https://images.example.test/payment-proof.jpg");
    assert.equal(expenses.find((expense) => expense.id === record.id)?.status, "Approved");
    assert.equal(expenses.find((expense) => expense.id === record.id)?.project, undefined);
    assert.equal(listExpenseAllocations("Expense Approval Test Engineer").length, 1);
    assert.equal(listExpenseAllocations("Expense Approval Test Engineer")[0].project, undefined);
  } finally {
    restoreStoreSnapshot(original);
  }
});

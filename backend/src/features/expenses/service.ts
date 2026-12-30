import * as yup from "yup";
import { nextId, people, projects, readAmount, readCompressedImage, readText, type ExpenseAllocation } from "../../data/store";
import { expenses, expenseAllocations } from "./data";
import { failure, isValidCalendarDate, result, today } from "../shared";
import { R2StorageError, uploadBase64Image } from "../../object-storage/r2";
import { commonRecordFields, optionalBooleanInput, optionalNumberInput, optionalPayloadInput, optionalTextInput, validateWithYup } from "../../security/validation";

const expenseBodySchema = yup.object({
  ...commonRecordFields,
  assignee: optionalTextInput,
  engineer: optionalTextInput,
  assigneeRole: optionalTextInput,
  amount: optionalNumberInput,
  receipt: optionalPayloadInput,
  project: optionalTextInput,
  description: optionalTextInput,
  attachment: optionalPayloadInput,
  attachments: yup.mixed().test("attachments", "Attachments must be a list of at most five strings.", (value) =>
    value === undefined || value === null ||
    Array.isArray(value) && value.length <= 5 && value.every((item) => typeof item === "string" && item.length <= 3_500_000)
  ),
  entryType: yup.mixed().test("entry-type", "Entry type is invalid.", (value) =>
    value === undefined || value === "log" || value === "request"
  ),
  allocationId: optionalTextInput,
  requireAllocation: optionalBooleanInput,
  paymentMethod: yup.mixed().test("payment-method", "Payment method must be Cash or Online.", (value) =>
    value === undefined || value === "Cash" || value === "Online"
  ),
  submittedBy: optionalTextInput,
  submittedByRole: yup.mixed().test("submitted-by-role", "Submitter role is invalid.", (value) =>
    value === undefined || value === "Owner" || value === "Project Manager" || value === "Site Engineer"
  ),
  assignedBy: optionalTextInput,
  editedBy: optionalTextInput,
  status: yup.mixed().test("expense-status", "Expense status is invalid.", (value) =>
    value === undefined || ["Approved", "Declined", "Paid"].includes(value as string)
  )
}).required();

export const listExpenses = () => expenses;

function readPositiveCurrencyAmount(value: unknown) {
  const amount = readAmount(value);
  if (amount === null || amount <= 0) return null;
  const cents = Math.round(amount * 100);
  if (!Number.isSafeInteger(cents) || Math.abs(amount * 100 - cents) > 1e-7) return null;
  return cents / 100;
}

function amountInCents(amount: number) {
  return Math.round(amount * 100);
}

function allocationTotals(allocation: ExpenseAllocation) {
  const spentCents = expenses
    .filter((expense) => expense.allocationId === allocation.id &&
      (expense.entryType === "log" || (!expense.entryType && expense.status === "Logged")))
    .reduce((total, expense) => total + amountInCents(expense.amount), 0);
  const allocationCents = amountInCents(allocation.amount);
  return {
    ...allocation,
    spentAmount: spentCents / 100,
    remainingAmount: (allocationCents - spentCents) / 100
  };
}

export const listExpenseAllocations = (engineer?: string) =>
  expenseAllocations.filter((allocation) => !engineer || allocation.engineer.toLowerCase() === engineer.toLowerCase())
    .map(allocationTotals);

export async function createExpenseAllocation(body: any) {
  const validation = validateWithYup(expenseBodySchema, body);
  if (validation.error) return failure(400, validation.error);
  body = validation.value;
  const engineer = readText(body?.assignee) ?? readText(body?.engineer);
  const assigneeRole = body?.assigneeRole ?? "Site Engineer";
  const amount = readPositiveCurrencyAmount(body?.amount);
  const date = body?.date === undefined ? today() : readText(body.date);
  const receipt = readCompressedImage(body?.receipt);
  const paymentMethod = body?.paymentMethod ?? (receipt ? "Online" : "Cash");
  if ((assigneeRole !== "Site Engineer" && assigneeRole !== "Project Manager") || !engineer || amount === null) {
    return failure(400, "Select a team member and enter a positive allocation amount with no more than two decimal places.");
  }
  if (!date || body?.date !== undefined && !isValidCalendarDate(date)) {
    return failure(400, "Enter a valid fund assignment date.");
  }
  if (body?.receipt && !receipt) {
    return failure(400, "Upload a valid image receipt.");
  }
  if (paymentMethod === "Online" && !receipt) {
    return failure(400, "Upload a payment image for online fund assignments.");
  }
  const assignee = people.find((person) =>
    person.role === assigneeRole && person.name.toLowerCase() === engineer.toLowerCase()
  );
  if (!assignee) {
    return failure(400, `Select an existing ${assigneeRole.toLowerCase()}.`);
  }
  const project = readText(body?.project);
  if (project && !projects.some((item) => item.name === project)) {
    return failure(400, "Select an existing project for this fund allocation.");
  }
  let uploadedReceipt: string | undefined;
  if (receipt) {
    try {
      uploadedReceipt = await uploadBase64Image(receipt, "expense-allocations");
    } catch (error) {
      return failure(error instanceof R2StorageError ? 503 : 500, error instanceof R2StorageError ? error.message : "Fund allocation receipt could not be uploaded.");
    }
  }
  const allocation = {
    id: nextId("expense-allocation"),
    engineer,
    assigneeRole,
    ...(project ? { project } : {}),
    amount,
    paymentMethod,
    assignedAt: date,
    createdAt: new Date().toISOString(),
    assignedBy: readText(body?.assignedBy) ?? "Owner",
    ...(uploadedReceipt ? { receipt: uploadedReceipt } : {})
  };
  expenseAllocations.unshift(allocation);
  return result({ record: allocationTotals(allocation) }, 201);
}

export async function editExpenseAllocation(
  id: string,
  body: any,
  uploadImage: typeof uploadBase64Image = uploadBase64Image
) {
  const validation = validateWithYup(expenseBodySchema, body);
  if (validation.error) return failure(400, validation.error);
  body = validation.value;
  const allocation = expenseAllocations.find((item) => item.id === id);
  if (!allocation) return failure(404, "Fund allocation not found.");
  const engineer = readText(body?.assignee);
  const assigneeRole = body?.assigneeRole;
  const amount = readPositiveCurrencyAmount(body?.amount);
  const date = body?.date === undefined ? allocation.assignedAt : readText(body.date);
  const project = readText(body?.project);
  const paymentMethod = body?.paymentMethod ?? allocation.paymentMethod ?? "Cash";
  const receipt = readCompressedImage(body?.receipt);
  if (!engineer || (assigneeRole !== "Site Engineer" && assigneeRole !== "Project Manager") || amount === null) {
    return failure(400, "Select a team member and enter a positive allocation amount with no more than two decimal places.");
  }
  if (!date || body?.date !== undefined && !isValidCalendarDate(date)) {
    return failure(400, "Enter a valid fund assignment date.");
  }
  if (body?.receipt && !receipt) return failure(400, "Upload a valid image receipt.");
  if (project && !projects.some((item) => item.name === project)) {
    return failure(400, "Select an existing project for this fund allocation.");
  }
  const assignee = people.find((person) =>
    person.role === assigneeRole && person.name.toLowerCase() === engineer.toLowerCase()
  );
  if (!assignee) return failure(400, `Select an existing ${assigneeRole.toLowerCase()}.`);

  const totals = allocationTotals(allocation);
  const previousAssignment = {
    engineer: allocation.engineer,
    assigneeRole: allocation.assigneeRole,
    project: allocation.project
  };
  const assigneeChanged = allocation.engineer.toLowerCase() !== assignee.name.toLowerCase() ||
    (allocation.assigneeRole ?? "Site Engineer") !== assigneeRole;
  if (totals.spentAmount > 0 &&
    (assigneeChanged || (allocation.project ?? "") !== (project ?? ""))) {
    return failure(409, "The recipient and project cannot be changed after expenses have been logged against this allocation.");
  }
  if (amount < totals.spentAmount) {
    return failure(400, `The allocation amount cannot be lower than its ${totals.spentAmount} already-spent balance.`);
  }

  let uploadedReceipt: string | undefined;
  if (receipt) {
    try {
      uploadedReceipt = await uploadImage(receipt, "expense-allocations");
    } catch (error) {
      return failure(error instanceof R2StorageError ? 503 : 500,
        error instanceof R2StorageError ? error.message : "Fund allocation receipt could not be uploaded.");
    }
  }
  if (paymentMethod === "Online" && !uploadedReceipt && !allocation.receipt) {
    return failure(400, "Upload a payment image for online fund assignments.");
  }

  allocation.engineer = assignee.name;
  allocation.assigneeRole = assigneeRole;
  if (project) allocation.project = project;
  else delete allocation.project;
  allocation.amount = amount;
  allocation.assignedAt = date;
  allocation.paymentMethod = paymentMethod;
  if (uploadedReceipt) allocation.receipt = uploadedReceipt;
  allocation.editedAt = new Date().toISOString();
  allocation.editedBy = readText(body?.editedBy) ?? allocation.editedBy;
  return result({ record: allocationTotals(allocation), previousAssignment });
}

export async function createExpense(body: any, uploadImage: typeof uploadBase64Image = uploadBase64Image) {
  const validation = validateWithYup(expenseBodySchema, body);
  if (validation.error) return failure(400, validation.error);
  body = validation.value;
  const description = readText(body?.description);
  const project = readText(body?.project);
  const amount = readPositiveCurrencyAmount(body?.amount);
  const isLog = body?.entryType === "log";
  const date = isLog && body?.date !== undefined ? readText(body.date) : today();
  const attachmentValues = body?.attachments === undefined
    ? body?.attachment ? [body.attachment] : []
    : body.attachments;
  const paymentMethod = isLog ? body?.paymentMethod ?? "Online" : undefined;
  if ((project && !projects.some((item) => item.name === project)) || (isLog && !project)) {
    return failure(400, "Select an existing project for this expense.");
  }
  if (!date || isLog && body?.date !== undefined && !isValidCalendarDate(date)) {
    return failure(400, "Enter a valid expense date.");
  }
  if (isLog && paymentMethod === "Online" && Array.isArray(attachmentValues) && attachmentValues.length === 0) {
    return failure(400, "Attach at least one receipt image for online expenses.");
  }
  if (!description || amount === null || !Array.isArray(attachmentValues) || attachmentValues.length > 5) {
    return failure(400, "Expense description and a positive amount with no more than two decimal places are required; up to 5 image attachments are allowed.");
  }
  const attachments = attachmentValues.map(readCompressedImage);
  if (attachments.some((attachment) => !attachment)) {
    return failure(400, "Expense description, positive amount with no more than two decimal places, and valid image attachments are required.");
  }
  const uploadedAttachments: string[] = [];
  for (const attachment of attachments) {
    if (!attachment) continue;
    try {
      uploadedAttachments.push(await uploadImage(attachment, "expenses"));
    } catch (error) {
      return failure(error instanceof R2StorageError ? 503 : 500, error instanceof R2StorageError ? error.message : "Expense attachment could not be uploaded.");
    }
  }
  let allocation: ExpenseAllocation | undefined;
  const allocationId = readText(body?.allocationId);
  if (body?.requireAllocation === true && !allocationId) {
    return failure(400, "Select an expense allocation before logging the expense.");
  }
  if (allocationId) {
    allocation = expenseAllocations.find((item) => item.id === allocationId);
    const submitter = people.find((person) =>
      person.name.toLowerCase() === String(body?.submittedBy ?? "").toLowerCase()
    );
    const expectedRole = submitter?.role === "Project Manager" ? "Project Manager" : "Site Engineer";
    if (!allocation || allocation.engineer.toLowerCase() !== String(body?.submittedBy ?? "").toLowerCase() ||
      (allocation.assigneeRole ?? "Site Engineer") !== expectedRole) {
      return failure(400, "Select one of your assigned expense allocations.");
    }
    if (allocation.project && allocation.project !== project && allocation.assigneeRole !== "Project Manager") {
      return failure(400, "The expense project must match the site assigned to these funds.");
    }
    if (!isLog) return failure(400, "Expense requests cannot be charged to an allocation.");
  }
  const expense = {
    id: nextId("expense"), ...(project ? { project } : {}), category: "Other", description, amount, date,
    createdAt: new Date().toISOString(),
    submittedBy: readText(body?.submittedBy) ?? "Arjun Mehta",
    ...(body?.submittedByRole ? { submittedByRole: body.submittedByRole } : {}),
    ...(uploadedAttachments.length ? { attachment: uploadedAttachments[0], attachments: uploadedAttachments } : {}),
    status: isLog ? "Logged" : "Pending review",
    entryType: isLog ? "log" as const : "request" as const,
    ...(paymentMethod ? { paymentMethod } : {}),
    ...(allocation ? { allocationId: allocation.id } : {})
  };
  expenses.unshift(expense);
  return result({ record: expense }, 201);
}

export async function updateExpense(id: string, body: any, uploadImage: typeof uploadBase64Image = uploadBase64Image) {
  const validation = validateWithYup(expenseBodySchema, body);
  if (validation.error) return failure(400, validation.error);
  body = validation.value;
  const expense = expenses.find((item) => item.id === id);
  if (!expense) return failure(404, "Expense not found.");
  if (body?.status === undefined) {
    const isLog = expense.entryType === "log" || expense.status === "Logged";
    const paymentMethod = isLog ? body?.paymentMethod ?? expense.paymentMethod ?? "Online" : undefined;
    if (!isLog && (expense.entryType !== "request" || expense.status !== "Pending review")) {
      return failure(400, "Only logged expenses and pending extra-funds requests can be edited.");
    }

    const description = readText(body?.description);
    const amount = readPositiveCurrencyAmount(body?.amount);
    const project = (body?.project === undefined ? expense.project : readText(body.project)) ?? undefined;
    const date = isLog && body?.date !== undefined ? readText(body.date) : expense.date;
    if (!description || amount === null) {
      return failure(400, "Expense description and a positive amount with no more than two decimal places are required.");
    }
    if (!date || isLog && body?.date !== undefined && !isValidCalendarDate(date)) {
      return failure(400, "Enter a valid expense date.");
    }
    if ((project && !projects.some((item) => item.name === project)) || (isLog && !project)) {
      return failure(400, "Select an existing project for this expense.");
    }

    let updatedAttachments = expense.attachments?.length
      ? [...expense.attachments]
      : expense.attachment ? [expense.attachment] : [];
    if (body?.attachments !== undefined || body?.attachment !== undefined) {
      const attachmentValues = body.attachments === undefined
        ? body.attachment ? [body.attachment] : []
        : body.attachments;
      if (!Array.isArray(attachmentValues) || attachmentValues.length > 5) {
        return failure(400, "Up to five image attachments are allowed.");
      }
      const attachments = attachmentValues.map(readCompressedImage);
      if (attachments.some((attachment) => !attachment)) {
        return failure(400, "Expense attachments must be valid images.");
      }
      updatedAttachments = [];
      for (const attachment of attachments) {
        if (!attachment) continue;
        try {
          updatedAttachments.push(await uploadImage(attachment, "expenses"));
        } catch (error) {
          return failure(error instanceof R2StorageError ? 503 : 500, error instanceof R2StorageError ? error.message : "Expense attachment could not be uploaded.");
        }
      }
    }

    const allocation = isLog && expense.allocationId
      ? expenseAllocations.find((item) => item.id === expense.allocationId)
      : undefined;
    if (isLog && expense.allocationId && (!allocation ||
      allocation.engineer.toLowerCase() !== expense.submittedBy.toLowerCase() ||
      (allocation.project && allocation.project !== project && allocation.assigneeRole !== "Project Manager"))) {
      return failure(400, "The expense must remain attached to its assigned project funds.");
    }
    if (isLog && paymentMethod === "Online" && updatedAttachments.length === 0) {
      return failure(400, "Attach at least one receipt image for online expenses.");
    }

    expense.description = description;
    expense.amount = amount;
    expense.project = project;
    expense.date = date;
    if (paymentMethod) expense.paymentMethod = paymentMethod;
    expense.updatedAt = new Date().toISOString();
    expense.editedAt = expense.updatedAt;
    if (updatedAttachments.length) {
      expense.attachment = updatedAttachments[0];
      expense.attachments = updatedAttachments;
    } else {
      delete expense.attachment;
      delete expense.attachments;
    }
    return result({
      record: expense,
      ...(allocation ? { allocation: allocationTotals(allocation) } : {})
    });
  }
  if (expense.entryType === "log" || expense.status === "Logged") {
    return failure(400, "Logged expenses are recorded immediately and do not require approval.");
  }
  const status = body?.status;
  if (!["Approved", "Declined", "Paid"].includes(status)) return failure(400, "Expense status must be Approved, Declined, or Paid.");
  if (status !== "Approved") {
    expense.status = status;
    expense.updatedAt = new Date().toISOString();
    return result({ record: expense });
  }
  if (expense.status !== "Pending review") {
    return failure(400, "Only pending extra-funds requests can be approved.");
  }
  const receipt = readCompressedImage(body?.receipt);
  const paymentMethod = body?.paymentMethod ?? "Online";
  if (body?.receipt && !receipt) return failure(400, "Upload a valid payment image.");
  if (paymentMethod === "Online" && !receipt) return failure(400, "Upload a valid payment image for online fund assignments.");
  const assignee = people.find((person) =>
    person.name.toLowerCase() === expense.submittedBy.toLowerCase() &&
    (person.role === "Site Engineer" || person.role === "Project Manager")
  );
  if (!assignee) return failure(400, "The requesting engineer could not be found.");
  let uploadedReceipt: string | undefined;
  if (receipt) {
    try {
      uploadedReceipt = await uploadImage(receipt, "expense-allocations");
    } catch (error) {
      return failure(error instanceof R2StorageError ? 503 : 500, error instanceof R2StorageError ? error.message : "Payment image could not be uploaded.");
    }
  }
  if (expense.status !== "Pending review") {
    return failure(400, "Only pending extra-funds requests can be approved.");
  }
  const allocation: ExpenseAllocation = {
    id: nextId("expense-allocation"),
    engineer: assignee.name,
    assigneeRole: assignee.role === "Project Manager" ? "Project Manager" : "Site Engineer",
    ...(expense.project ? { project: expense.project } : {}),
    amount: expense.amount,
    paymentMethod,
    assignedAt: today(),
    createdAt: new Date().toISOString(),
    assignedBy: readText(body?.assignedBy) ?? "Owner",
    ...(uploadedReceipt ? { receipt: uploadedReceipt } : {})
  };
  expense.status = status;
  expense.paymentMethod = paymentMethod;
  expense.updatedAt = new Date().toISOString();
  expense.allocationId = allocation.id;
  if (uploadedReceipt) expense.approvalReceipt = uploadedReceipt;
  expenseAllocations.unshift(allocation);
  return result({ record: expense, allocation: allocationTotals(allocation) });
}

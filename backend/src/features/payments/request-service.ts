import * as yup from "yup";
import { nextId, paymentRequests, people, projects, readAmount, readText } from "../../data/store";
import { publishWorkspaceUpdate } from "../../realtime";
import { failure, result, today } from "../shared";
import { commonRecordFields, optionalNumberInput, optionalTextInput, validateWithYup } from "../../security/validation";

const paymentRequestBodySchema = yup.object({
  ...commonRecordFields,
  project: optionalTextInput,
  amount: optionalNumberInput,
  requestedBy: optionalTextInput,
  requestedByEmail: optionalTextInput,
  requestedByRole: yup.mixed().test("requester-role", "Payment request sender role is invalid.", (value) =>
    value === undefined || value === "Owner" || value === "Project Manager"
  ),
  editedBy: optionalTextInput,
  dueDate: optionalTextInput,
  note: optionalTextInput
}).required();

export const listPaymentRequests = () => paymentRequests;

export function editPaymentRequest(id: string, body: any) {
  const validation = validateWithYup(paymentRequestBodySchema, body);
  if (validation.error) return failure(400, validation.error);
  body = validation.value;
  const request = paymentRequests.find((item) => item.id === id);
  if (!request) return failure(404, "Payment request not found.");
  if (request.status !== "Pending") return failure(409, "Only pending payment requests can be edited.");
  const project = readText(body?.project);
  const amount = readAmount(body?.amount);
  const dueDate = readText(body?.dueDate);
  const note = readText(body?.note);
  if (!project || !projects.some((item) => item.name === project)) {
    return failure(400, "Select an existing project for this payment request.");
  }
  if (amount === null || amount <= 0 || !Number.isSafeInteger(Math.round(amount * 100)) ||
    Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-7) {
    return failure(400, "Enter a positive payment request amount with no more than two decimal places.");
  }
  const now = new Date().toISOString();
  const previousProject = request.project;
  request.project = project;
  request.amount = Math.round(amount * 100) / 100;
  if (dueDate) request.dueDate = dueDate;
  else delete request.dueDate;
  request.note = note ? note.slice(0, 500) : undefined;
  request.updatedAt = now;
  request.editedAt = now;
  request.editedBy = readText(body?.editedBy) ?? request.editedBy;
  return result({ record: request, previousProject });
}

export function createPaymentRequest(body: any) {
  const validation = validateWithYup(paymentRequestBodySchema, body);
  if (validation.error) return failure(400, validation.error);
  body = validation.value;
  const project = readText(body?.project);
  const amount = readAmount(body?.amount);
  const requestedBy = readText(body?.requestedBy);
  const requestedByEmail = readText(body?.requestedByEmail);
  const requestedByRole = body?.requestedByRole;
  const dueDate = readText(body?.dueDate);
  const note = readText(body?.note);

  if (!project || !projects.some((item) => item.name === project)) {
    return failure(400, "Select an existing project for this payment request.");
  }
  if (amount === null || amount <= 0 || !Number.isSafeInteger(Math.round(amount * 100)) ||
    Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-7) {
    return failure(400, "Enter a positive payment request amount with no more than two decimal places.");
  }
  if (!requestedBy || !requestedByEmail || (requestedByRole !== "Owner" && requestedByRole !== "Project Manager")) {
    return failure(400, "The payment request sender could not be verified.");
  }

  const projectRecord = projects.find((item) => item.name === project);
  const client = people.find((person) => person.role === "Client" &&
    (person.project === project || person.name === projectRecord?.client));
  const request = {
    id: nextId("payment-request"),
    project,
    amount,
    requestedBy,
    requestedByEmail: requestedByEmail.toLowerCase(),
    requestedByRole,
    requestedAt: new Date().toISOString(),
    ...(dueDate ? { dueDate } : {}),
    ...(note ? { note: note.slice(0, 500) } : {}),
    status: "Pending" as const
  };
  paymentRequests.unshift(request);
  publishWorkspaceUpdate({
    resource: "paymentRequests",
    project,
    ...(client ? {
      push: {
        title: "Payment request received",
        body: `${requestedBy} requested ${amount.toLocaleString("en-IN", { style: "currency", currency: "INR" })} for ${project}.`,
        targets: [{ role: "client" as const, userName: client.name, userEmail: client.email, url: "/client/payments" }]
      }
    } : {})
  });
  return result({ record: request }, 201);
}

export function cancelPaymentRequest(id: string) {
  const request = paymentRequests.find((item) => item.id === id);
  if (!request) return failure(404, "Payment request not found.");
  if (request.status !== "Pending") return failure(409, "This payment request is no longer pending.");
  request.status = "Cancelled";
  request.updatedAt = new Date().toISOString();
  publishWorkspaceUpdate({ resource: "paymentRequests", project: request.project });
  return result({ record: request });
}

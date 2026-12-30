import * as yup from "yup";
import { nextId, paymentRequests, payments, projects, readAmount, readCompressedImage, readText } from "../../data/store";
import { failure, isValidCalendarDate, result, today } from "../shared";
import { R2StorageError, uploadBase64Image } from "../../object-storage/r2";
import { publishWorkspaceUpdate } from "../../realtime";
import { commonRecordFields, optionalNumberInput, optionalPayloadInput, optionalTextInput, validateWithYup } from "../../security/validation";

const paymentBodySchema = yup.object({
  ...commonRecordFields,
  project: optionalTextInput,
  amount: optionalNumberInput,
  method: yup.mixed().test("payment-method", "Choose Cash or Online.", (value) =>
    value === undefined || value === "Cash" || value === "Online"
  ),
  proofImage: optionalPayloadInput,
  recordedBy: optionalTextInput,
  recordedByRole: yup.mixed().test("recorder-role", "Payment recorder role is invalid.", (value) =>
    value === undefined || value === "Owner" || value === "Project Manager" || value === "Client"
  ),
  editedBy: optionalTextInput,
  note: optionalTextInput,
  requestId: optionalTextInput
}).required();

export const listPayments = () => payments;

export async function editPayment(
  id: string,
  body: any,
  uploadImage: typeof uploadBase64Image = uploadBase64Image
) {
  const validation = validateWithYup(paymentBodySchema, body);
  if (validation.error) return failure(400, validation.error);
  body = validation.value;
  const payment = payments.find((item) => item.id === id);
  if (!payment) return failure(404, "Payment not found.");
  const project = readText(body?.project);
  const amount = readAmount(body?.amount);
  const method = body?.method;
  const proofImage = readCompressedImage(body?.proofImage);
  const note = readText(body?.note);
  const date = body?.date === undefined ? payment.date : readText(body.date);
  if (!project || !projects.some((item) => item.name === project)) {
    return failure(400, "Select an existing project for this payment.");
  }
  if (!date || body?.date !== undefined && !isValidCalendarDate(date)) {
    return failure(400, "Enter a valid payment date.");
  }
  if (amount === null || amount <= 0 || !Number.isSafeInteger(Math.round(amount * 100)) ||
    Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-7) {
    return failure(400, "Enter a positive payment amount with no more than two decimal places.");
  }
  if (method !== "Cash" && method !== "Online") {
    return failure(400, "Choose Cash or Online as the payment method.");
  }
  if (method === "Cash" && body?.proofImage) {
    return failure(400, "Payment proof images are only accepted for online payments.");
  }

  const linkedRequest = paymentRequests.find((request) => request.paidPaymentId === payment.id);
  const previousProject = payment.project;
  const previousRequestProject = linkedRequest?.project;
  let uploadedProof: string | undefined;
  if (proofImage) {
    try {
      uploadedProof = await uploadImage(proofImage, "payments");
    } catch (error) {
      return failure(error instanceof R2StorageError ? 503 : 500,
        error instanceof R2StorageError ? error.message : "Payment proof could not be uploaded.");
    }
  }
  if (method === "Online" && !uploadedProof && !payment.proofImage) {
    return failure(400, "Upload a valid payment proof image for online payments.");
  }

  const now = new Date().toISOString();
  payment.project = project;
  payment.amount = Math.round(amount * 100) / 100;
  payment.date = date;
  payment.method = method;
  payment.note = note ? note.slice(0, 500) : undefined;
  if (method === "Cash") delete payment.proofImage;
  else if (uploadedProof) payment.proofImage = uploadedProof;
  payment.editedAt = now;
  payment.editedBy = readText(body?.editedBy) ?? payment.editedBy;
  if (linkedRequest) {
    linkedRequest.project = project;
    linkedRequest.amount = payment.amount;
    linkedRequest.updatedAt = now;
    linkedRequest.editedAt = now;
    linkedRequest.editedBy = payment.editedBy;
  }
  return result({
    record: payment,
    previousProject,
    ...(linkedRequest ? { request: linkedRequest, previousRequestProject } : {})
  });
}

export async function createPayment(body: any, uploadImage: typeof uploadBase64Image = uploadBase64Image) {
  const validation = validateWithYup(paymentBodySchema, body);
  if (validation.error) return failure(400, validation.error);
  body = validation.value;
  const project = readText(body?.project);
  const amount = readAmount(body?.amount);
  const method = body?.method;
  const proofImage = readCompressedImage(body?.proofImage);
  const recordedBy = readText(body?.recordedBy);
  const recordedByRole = body?.recordedByRole;
  const note = readText(body?.note);
  const requestId = readText(body?.requestId);
  const date = body?.date === undefined ? today() : readText(body.date);
  if (!project || !projects.some((item) => item.name === project)) {
    return failure(400, "Select an existing project for this payment.");
  }
  if (!date || body?.date !== undefined && !isValidCalendarDate(date)) {
    return failure(400, "Enter a valid payment date.");
  }
  if (amount === null || amount <= 0 || !Number.isSafeInteger(Math.round(amount * 100)) ||
    Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-7) {
    return failure(400, "Enter a positive payment amount with no more than two decimal places.");
  }
  if (method !== "Cash" && method !== "Online") {
    return failure(400, "Choose Cash or Online as the payment method.");
  }
  if (method === "Online" && !proofImage) {
    return failure(400, "Upload a valid payment proof image for online payments.");
  }
  if (method === "Cash" && body?.proofImage) {
    return failure(400, "Payment proof images are only accepted for online payments.");
  }
  if (!recordedBy || (recordedByRole !== "Owner" && recordedByRole !== "Project Manager" && recordedByRole !== "Client")) {
    return failure(400, "The payment recorder could not be verified.");
  }
  if (requestId) {
    const request = paymentRequests.find((item) => item.id === requestId);
    if (!request || request.status !== "Pending" || request.project !== project) {
      return failure(409, "This payment request is not available.");
    }
    if (request.amount !== amount) {
      return failure(400, "The payment amount must match the requested amount.");
    }
  }
  let uploadedProof: string | undefined;
  if (proofImage) {
    try {
      uploadedProof = await uploadImage(proofImage, "payments");
    } catch (error) {
      return failure(error instanceof R2StorageError ? 503 : 500, error instanceof R2StorageError ? error.message : "Payment proof could not be uploaded.");
    }
  }
  const payment = {
    id: nextId("payment"),
    project,
    amount,
    method,
    recordedBy,
    recordedByRole,
    date,
    createdAt: new Date().toISOString(),
    ...(note ? { note: note.slice(0, 500) } : {}),
    ...(proofImage ? { proofImage: uploadedProof } : {})
  };
  payments.unshift(payment);
  if (requestId) {
    const request = paymentRequests.find((item) => item.id === requestId);
    if (request && request.status === "Pending" && request.project === project && request.amount === amount) {
      request.status = "Paid";
      request.updatedAt = new Date().toISOString();
      request.paidPaymentId = payment.id;
      publishWorkspaceUpdate({ resource: "paymentRequests", project: request.project });
    }
  }
  return result({ record: payment }, 201);
}

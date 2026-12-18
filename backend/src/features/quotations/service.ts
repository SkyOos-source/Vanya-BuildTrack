import * as yup from "yup";
import { nextId, people, projects, readAmount, readPdfAttachment, readText } from "../../data/store";
import { publishWorkspaceUpdate } from "../../realtime";
import { listQuotationsWithClientEmails, quotations } from "./data";
import { failure, result, today } from "../shared";
import { R2StorageError, uploadBase64Pdf } from "../../object-storage/r2";
import { commonRecordFields, optionalNumberInput, optionalPayloadInput, optionalTextInput, validateWithYup } from "../../security/validation";

const quotationBodySchema = yup.object({
  ...commonRecordFields,
  title: optionalTextInput,
  project: optionalTextInput,
  amount: optionalNumberInput,
  quotationAttachment: optionalPayloadInput
}).required();

export const listQuotations = () => listQuotationsWithClientEmails();

export async function createQuotation(body: any) {
  const validation = validateWithYup(quotationBodySchema, body);
  if (validation.error) return failure(400, validation.error);
  body = validation.value;
  const title = readText(body?.title);
  const project = readText(body?.project);
  const amount = readAmount(body?.amount);
  const attachment = readPdfAttachment(body?.quotationAttachment);
  if (!title || !project || amount === null) return failure(400, "Quotation title, project, and non-negative amount are required.");
  if (body?.quotationAttachment && !attachment) return failure(400, "Quotation attachment must be a valid PDF file.");
  let uploadedAttachment: string | undefined;
  if (attachment) {
    try {
      uploadedAttachment = await uploadBase64Pdf(attachment, "quotations");
    } catch (error) {
      return failure(error instanceof R2StorageError ? 503 : 500, error instanceof R2StorageError ? error.message : "Quotation PDF could not be uploaded.");
    }
  }
  const client = people.find((person) => person.role === "Client" && person.project === project);
  const quote = {
    id: nextId("quotation"),
    project,
    title,
    client: projects.find((item) => item.name === project)?.client ?? "Unassigned",
    ...(client ? { clientEmail: client.email.toLowerCase() } : {}),
    amount,
    date: today(),
    createdAt: new Date().toISOString(),
    status: "Available",
    ...(uploadedAttachment ? { attachment: uploadedAttachment } : {})
  };
  quotations.unshift(quote);
  const projectRecord = projects.find((item) => item.name === project);
  if (projectRecord) {
    projectRecord.quotationAmount = quotations
      .filter((item) => item.project === project)
      .reduce((total, item) => total + item.amount, 0);
  }
  publishWorkspaceUpdate({
    resource: "quotations",
    project: quote.project,
    ...(quote.client !== "Unassigned" ? {
      push: {
        title: "New quotation from Vanya BuildTrack",
        body: `A new quotation for ${quote.project} is available to view.`,
        targets: [{ role: "client" as const, userName: quote.client, url: "/client/my-projects" }]
      }
    } : {})
  });
  return result({ record: quote }, 201);
}


import * as yup from "yup";
import { nextId, projects, readAmount, readAttachment, readText } from "../../data/store";
import { projectManagerPushTargets } from "../../push";
import { publishWorkspaceUpdate } from "../../realtime";
import { failure, result } from "../shared";
import { R2StorageError, uploadBase64Image } from "../../object-storage/r2";
import { activities, progressUpdates } from "./data";
import { commonRecordFields, optionalNumberInput, optionalPayloadInput, optionalTextInput, validateWithYup } from "../../security/validation";

const progressBodySchema = yup.object({
  ...commonRecordFields,
  description: optionalTextInput,
  project: optionalTextInput,
  attachment: optionalPayloadInput,
  attachments: yup.mixed().test("progress-attachments", "Attachments must be a list of at most five strings.", (value) =>
    value === undefined || value === null ||
    Array.isArray(value) && value.length <= 5 && value.every((item) => typeof item === "string")
  ),
  stage: yup.mixed().test("progress-stage", "Progress stage is invalid.", (value) =>
    value === undefined || value === "Start" || value === "Progress" || value === "Completion"
  ),
  progress: optionalNumberInput,
  completionSummary: optionalTextInput,
  actor: optionalTextInput,
  submittedBy: optionalTextInput
}).required();

export function listProgress(options: { offset?: number; limit?: number; project?: string; member?: string; date?: string; timezoneOffset?: number } = {}) {
  const matchingUpdates = progressUpdates().filter((activity) => {
    if (options.project && options.project !== "All" && activity.project !== options.project) return false;
    if (options.member && options.member !== "All" && activity.actor.toLowerCase() !== options.member.toLowerCase()) return false;
    if (options.date) {
      if (!activity.createdAt || !Number.isInteger(options.timezoneOffset ?? 0)) return false;
      const timestamp = Date.parse(activity.createdAt);
      if (!Number.isFinite(timestamp)) return false;
      const localDate = new Date(timestamp - (options.timezoneOffset ?? 0) * 60_000).toISOString().slice(0, 10);
      if (localDate !== options.date) return false;
    }
    return true;
  });
  const offset = options.offset ?? 0;
  return options.limit === undefined
    ? matchingUpdates.slice(offset)
    : matchingUpdates.slice(offset, offset + options.limit);
}

export async function createProgress(body: any, uploadImage: typeof uploadBase64Image = uploadBase64Image) {
  const validation = validateWithYup(progressBodySchema, body);
  if (validation.error) return failure(400, validation.error);
  body = validation.value;
  const description = readText(body?.description);
  const project = readText(body?.project);
  const attachment = readAttachment(body?.attachment);
  const rawAttachments: unknown = body?.attachments;
  const attachments = Array.isArray(rawAttachments)
    ? rawAttachments.map(readAttachment)
    : attachment ? [attachment] : [];
  const validAttachments = attachments.filter((item): item is string => item !== null);
  const stage = body?.stage === undefined ? "Progress" : body.stage;
  const progressValue = body?.progress;
  const hasProgressValue = progressValue !== undefined && progressValue !== "";
  const completionProgress = hasProgressValue && progressValue !== null ? readAmount(progressValue) : null;
  const completionSummary = readText(body?.completionSummary);
  if (!description || !project || (stage !== "Start" && stage !== "Progress" && stage !== "Completion") ||
    (hasProgressValue && (completionProgress === null || completionProgress > 100)) ||
    (completionProgress === 100 && !completionSummary) ||
    (body?.attachment && !attachment) ||
    (rawAttachments !== undefined &&
      (!Array.isArray(rawAttachments) || rawAttachments.length > 5 || rawAttachments.some((item, index) =>
        !attachments[index] || !attachments[index]?.startsWith("data:image/"))))) {
    return failure(400, "Progress description, project, valid photo stage, completion percentage from 0 to 100, a completion summary at 100%, and up to 5 valid images are required.");
  }
  const imageAttachments = validAttachments.filter((item) => item.startsWith("data:image/"));
  if (!imageAttachments.length) return failure(400, "Attach at least one progress image.");
  let uploadedAttachments: string[] = [];
  try {
    uploadedAttachments = await Promise.all(imageAttachments.map((item) => uploadImage(item, `progress/${project}`)));
  } catch (error) {
    return failure(error instanceof R2StorageError ? 503 : 500, error instanceof R2StorageError ? error.message : "Progress photos could not be uploaded.");
  }
  if (attachment && attachment.startsWith("data:image/") && uploadedAttachments.length === 0) {
    return failure(503, "Progress photos could not be uploaded.");
  }
  const assignedProject = projects.find((item) => item.name === project);
  if (hasProgressValue && !assignedProject) {
    return failure(400, "A valid project is required to update completion.");
  }
  const activity = {
    id: nextId("progress"),
    actor: readText(body?.submittedBy) ?? readText(body?.actor) ?? "Arjun Mehta",
    action: `submitted a progress update: ${description}`,
    project,
    time: "Just now",
    kind: "progress",
    stage,
    description,
    ...(completionSummary ? { completionSummary } : {}),
    attachment: uploadedAttachments[0] ?? (attachment?.startsWith("data:") ? undefined : attachment) ?? undefined,
    ...(uploadedAttachments.length ? { attachments: uploadedAttachments } : {}),
    createdAt: new Date().toISOString()
  };
  activities.unshift(activity);
  if (assignedProject) {
    if (completionProgress === 100) {
      assignedProject.progress = 100;
      assignedProject.status = "Completed";
    } else {
      if (hasProgressValue && completionProgress !== null) assignedProject.progress = completionProgress;
      if (assignedProject.status === "Planning") assignedProject.status = "In progress";
    }
  }
  const push = {
    title: "Work update from Vanya BuildTrack",
    body: `${activity.actor} shared a work update for ${project}.`,
    targets: [
      { role: "owner" as const, url: "/admin/work-progress" },
      ...projectManagerPushTargets("/project_manager/work-progress"),
      ...(assignedProject?.client ? [{ role: "client" as const, userName: assignedProject.client, url: "/client/timeline" }] : [])
    ]
  };
  publishWorkspaceUpdate({ resource: "progress", project, push });
  return result({ record: activity, project: assignedProject }, 201);
}

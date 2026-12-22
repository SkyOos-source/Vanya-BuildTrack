import * as yup from "yup";
import { nextId, projects, readAmount, readAttachment, readText, saveStore, type Activity } from "../../data/store";
import { projectManagerPushTargets } from "../../push";
import { publishWorkspaceUpdate } from "../../realtime";
import { failure, result } from "../shared";
import { R2StorageError, uploadBase64Image } from "../../object-storage/r2";
import { activities, progressUpdates } from "./data";
import { commonRecordFields, optionalNumberInput, optionalPayloadInput, optionalTextInput, validateWithYup } from "../../security/validation";
import type { AuthenticatedSession } from "../auth/session";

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
  submittedBy: optionalTextInput,
  submittedByEmail: yup.string().trim().email().optional()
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

function syncProjectProgress(projectName: string) {
  const project = projects.find((item) => item.name === projectName);
  if (!project || project.completionConfirmed) return;
  const latestProgressUpdate = activities
    .filter((item) =>
      item.kind === "progress" &&
      item.project === projectName &&
      typeof item.progress === "number"
    )
    .sort((left, right) => {
      const leftTime = left.createdAt ? Date.parse(left.createdAt) : Number.NaN;
      const rightTime = right.createdAt ? Date.parse(right.createdAt) : Number.NaN;
      if (Number.isFinite(leftTime) && Number.isFinite(rightTime) && leftTime !== rightTime) return rightTime - leftTime;
      if (Number.isFinite(leftTime) !== Number.isFinite(rightTime)) return Number.isFinite(rightTime) ? 1 : -1;
      return activities.indexOf(left) - activities.indexOf(right);
    })[0];
  project.progress = latestProgressUpdate?.progress ?? 0;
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
  const recordedProgress = completionProgress ?? assignedProject?.progress ?? null;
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
    ...(recordedProgress !== null ? { progress: recordedProgress } : {}),
    ...(typeof body?.submittedByEmail === "string" ? { submittedByEmail: body.submittedByEmail } : {}),
    attachment: uploadedAttachments[0] ?? (attachment?.startsWith("data:") ? undefined : attachment) ?? undefined,
    ...(uploadedAttachments.length ? { attachments: uploadedAttachments } : {}),
    createdAt: new Date().toISOString()
  };
  activities.unshift(activity);
  if (assignedProject) {
    if (recordedProgress !== null) assignedProject.progress = recordedProgress;
    if (assignedProject.status === "Planning") assignedProject.status = "In progress";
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

export async function updateProgress(
  id: string,
  body: unknown,
  session: AuthenticatedSession | undefined,
  uploadImage: typeof uploadBase64Image = uploadBase64Image,
  persistStore: typeof saveStore = saveStore
) {
  if (!session) return failure(401, "Sign-in is required to edit progress updates.");
  const activity = activities.find((item) => item.id === id && item.kind === "progress");
  if (!activity) return failure(404, "Progress update not found.");
  const uploaderMatches = activity.submittedByEmail
    ? activity.submittedByEmail.toLowerCase() === session.email.toLowerCase()
    : activity.actor.toLowerCase() === session.name.toLowerCase();
  if (!uploaderMatches) return failure(403, "You can only edit progress updates you submitted.");
  const project = projects.find((item) => item.name === activity.project);
  if (project?.completionConfirmed) return failure(409, "Progress updates for completed projects cannot be edited.");

  const validation = validateWithYup<{
    description?: unknown;
    stage?: unknown;
    completionSummary?: unknown;
    progress?: unknown;
    attachments?: unknown;
  }>(progressBodySchema, body);
  if (validation.error) return failure(400, validation.error);
  const input = validation.value!;
  const description = Object.hasOwn(input, "description") ? readText(input.description) : activity.description;
  const stageValue = Object.hasOwn(input, "stage") ? input.stage : activity.stage ?? "Progress";
  const stage = stageValue === "Start" || stageValue === "Completion" ? stageValue : "Progress";
  const completionSummary = Object.hasOwn(input, "completionSummary")
    ? readText(input.completionSummary)
    : activity.completionSummary;
  const hasProgressValue = Object.hasOwn(input, "progress") && input.progress !== "";
  const nextProgress = hasProgressValue && input.progress !== null ? readAmount(input.progress) : null;
  if (!description || (stage !== "Start" && stage !== "Progress" && stage !== "Completion") ||
    (hasProgressValue && (nextProgress === null || nextProgress > 100)) ||
    (nextProgress === 100 && !completionSummary)) {
    return failure(400, "Enter a valid description, stage, completion percentage from 0 to 100, and a summary when progress is 100%.");
  }

  const rawAttachments: unknown = input.attachments;
  let uploadedAttachments: string[] | undefined;
  if (rawAttachments !== undefined && rawAttachments !== null) {
    if (!Array.isArray(rawAttachments) || rawAttachments.length > 5) {
      return failure(400, "Choose up to five valid progress photos.");
    }
    const attachments = rawAttachments.map(readAttachment);
    if (attachments.some((item) => !item?.startsWith("data:image/"))) {
      return failure(400, "Progress photos must be valid images.");
    }
    try {
      uploadedAttachments = await Promise.all(
        (attachments as string[]).map((item) => uploadImage(item, `progress/${activity.project}`))
      );
    } catch (error) {
      return failure(error instanceof R2StorageError ? 503 : 500, error instanceof R2StorageError ? error.message : "Progress photos could not be uploaded.");
    }
  }

  activity.description = description;
  activity.action = `submitted a progress update: ${description}`;
  activity.stage = stage;
  if (completionSummary) activity.completionSummary = completionSummary;
  else delete activity.completionSummary;
  if (hasProgressValue && nextProgress !== null) activity.progress = nextProgress;
  if (input.progress === "") delete activity.progress;
  if (uploadedAttachments?.length) {
    activity.attachments = uploadedAttachments;
    activity.attachment = uploadedAttachments[0];
  }
  syncProjectProgress(activity.project);
  activity.editedAt = new Date().toISOString();
  await persistStore();
  publishWorkspaceUpdate({ resource: "progress", project: activity.project });
  return result({
    record: activity,
    projectProgress: project ? { id: project.id, progress: project.progress } : undefined
  });
}

export async function deleteProgress(
  id: string,
  session: AuthenticatedSession | undefined,
  persistStore: typeof saveStore = saveStore
) {
  if (!session) return failure(401, "Sign-in is required to delete progress updates.");
  const activityIndex = activities.findIndex((item) => item.id === id && item.kind === "progress");
  if (activityIndex < 0) return failure(404, "Progress update not found.");
  const activity = activities[activityIndex];
  const uploaderMatches = activity.submittedByEmail
    ? activity.submittedByEmail.toLowerCase() === session.email.toLowerCase()
    : activity.actor.toLowerCase() === session.name.toLowerCase();
  if (!uploaderMatches) return failure(403, "You can only delete progress updates you submitted.");
  const project = projects.find((item) => item.name === activity.project);
  if (project?.completionConfirmed) {
    return failure(409, "Progress updates for completed projects cannot be deleted.");
  }

  const previousProjectProgress = project?.progress;
  activities.splice(activityIndex, 1);
  syncProjectProgress(activity.project);
  try {
    await persistStore();
  } catch (error) {
    activities.splice(activityIndex, 0, activity);
    if (project && previousProjectProgress !== undefined) project.progress = previousProjectProgress;
    throw error;
  }
  publishWorkspaceUpdate({ resource: "progress", project: activity.project });
  return result({
    status: "deleted",
    projectProgress: project ? { id: project.id, progress: project.progress } : undefined
  });
}

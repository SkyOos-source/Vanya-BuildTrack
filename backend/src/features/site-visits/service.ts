import * as yup from "yup";
import { nextId, people, projects, readCompressedImage, readProject, readText, type SiteVisitProof } from "../../data/store";
import { siteVisits } from "./data";
import { failure, result } from "../shared";
import { R2StorageError, uploadBase64Image } from "../../object-storage/r2";
import { commonRecordFields, optionalBooleanInput, optionalPayloadInput, optionalTextInput, validateWithYup } from "../../security/validation";

const siteVisitBodySchema = yup.object({
  ...commonRecordFields,
  action: yup.mixed().test("site-visit-action", "Site visit action is invalid.", (value) =>
    value === undefined || value === "check-in" || value === "check-out"
  ),
  engineer: optionalTextInput,
  project: optionalTextInput,
  site: optionalTextInput,
  date: optionalTextInput,
  description: optionalTextInput,
  workDescription: optionalTextInput.test("site-visit-work-description", "Work notes must be 2,000 characters or fewer.", (value) =>
    typeof value !== "string" || value.length <= 2_000
  ),
  workImage: optionalPayloadInput,
  createProject: optionalBooleanInput,
  createSite: optionalBooleanInput,
  name: optionalTextInput,
  proof: yup.mixed().test("site-visit-proof", "Site visit proof must be an object.", (value) =>
    value === undefined || value !== null && typeof value === "object" && !Array.isArray(value) &&
    typeof (value as Record<string, unknown>).image === "string" &&
    typeof (value as Record<string, unknown>).capturedAt === "string" &&
    typeof (value as Record<string, unknown>).latitude === "number" &&
    typeof (value as Record<string, unknown>).longitude === "number" &&
    typeof (value as Record<string, unknown>).accuracy === "number" &&
    ((value as Record<string, unknown>).locationName === undefined || typeof (value as Record<string, unknown>).locationName === "string")
  )
}).required();

export function listSiteVisits(options: { offset?: number; limit?: number; engineer?: string; project?: string; date?: string } = {}) {
  const filteredVisits = siteVisits
    .filter((visit) =>
      (!options.engineer || options.engineer === "All" || visit.engineer === options.engineer) &&
      (!options.project || options.project === "All" || visit.project === options.project || visit.site === options.project) &&
      (!options.date || visit.date === options.date)
    )
    .slice()
    .sort((left, right) => right.date.localeCompare(left.date));
  const offset = options.offset ?? 0;
  return options.limit === undefined
    ? filteredVisits.slice(offset)
    : filteredVisits.slice(offset, offset + options.limit);
}

function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function readSiteVisitProof(value: unknown): SiteVisitProof | null {
  if (!value || typeof value !== "object") return null;
  const proof = value as Record<string, unknown>;
  const image = readCompressedImage(proof.image);
  if (!image ||
    typeof proof.capturedAt !== "string" ||
    !Number.isFinite(Date.parse(proof.capturedAt)) ||
    typeof proof.latitude !== "number" ||
    typeof proof.longitude !== "number" ||
    typeof proof.accuracy !== "number" ||
    !Number.isFinite(proof.latitude) ||
    !Number.isFinite(proof.longitude) ||
    !Number.isFinite(proof.accuracy) ||
    proof.latitude < -90 || proof.latitude > 90 ||
    proof.longitude < -180 || proof.longitude > 180 ||
    proof.accuracy < 0) return null;
  return {
    image,
    capturedAt: new Date(proof.capturedAt).toISOString(),
    latitude: proof.latitude,
    longitude: proof.longitude,
    accuracy: proof.accuracy,
    ...(typeof proof.locationName === "string" && proof.locationName.trim()
      ? { locationName: proof.locationName.trim().slice(0, 300) }
      : {})
  };
}

export async function createSiteVisit(body: any) {
  const validation = validateWithYup(siteVisitBodySchema, body);
  if (validation.error) return failure(400, validation.error);
  body = validation.value;
  const action = body?.action;
  if (action === "check-in") {
    const engineer = readText(body?.engineer);
    let projectName = readText(body?.project);
    let siteName = readText(body?.site);
    const createSiteOnly = body?.createSite === true || body?.createSite === "true";
    if (createSiteOnly && (body?.createProject === true || body?.createProject === "true")) {
      return failure(400, "A new site visit cannot also create a project.");
    }
    if (createSiteOnly && !projectName) return failure(400, "A new site name is required.");
    const proof = readSiteVisitProof(body?.proof);
    if (!engineer) return failure(400, "Engineer name is required.");
    if (!proof) return failure(400, "A valid site photo and capture time are required.");
    const activeVisit = siteVisits.find((item) => item.engineer === engineer && item.status === "Checked in");
    if (activeVisit) return failure(409, "Check out of the current site before starting another visit.");
    let uploadedProof: typeof proof = proof;
    try {
      uploadedProof = { ...proof, image: await uploadBase64Image(proof.image, "site-visits") };
    } catch (error) {
      return failure(error instanceof R2StorageError ? 503 : 500, error instanceof R2StorageError ? error.message : "Site visit photo could not be uploaded.");
    }

    const date = /^\d{4}-\d{2}-\d{2}$/.test(readText(body?.date) ?? "")
      ? readText(body?.date)!
      : new Date().toISOString().slice(0, 10);
    if (createSiteOnly) {
      if (!projectName) return failure(400, "A new site name is required.");
      const visit = {
        id: nextId("visit"),
        project: projectName,
        site: siteName ?? projectName,
        siteOnly: true,
        engineer,
        date,
        createdAt: new Date().toISOString(),
        purpose: readText(body?.description) ?? undefined,
        status: "Checked in",
        checkIn: uploadedProof
      };
      siteVisits.unshift(visit);
      return result({ record: visit }, 201);
    }
    if (body?.createProject === true || body?.createProject === "true") {
      const newProjectName = readText(body?.name);
      if (!newProjectName) return failure(400, "A new project/site name is required.");
      projectName = newProjectName;
      siteName = readText(body?.site) ?? newProjectName;
      if (projects.some((item) => item.name.toLowerCase() === newProjectName.toLowerCase())) {
        return failure(409, "A project/site with this name already exists.");
      }
      const project = readProject({
        name: projectName,
        site: siteName,
        engineer,
        status: "Planning",
        progress: 0,
        budget: 0,
        spent: 0,
        quotationAmount: 0,
        dueDate: "To be confirmed"
      }, nextId("project"));
      if (!project) return failure(400, "Could not create the new project/site.");
      projects.unshift(project);
    }
    if (!projectName) return failure(400, "Choose a project/site or create a new one.");
    const selectedProject = projects.find((item) => item.name === projectName);
    if (!selectedProject) return failure(400, "Choose a valid project/site.");

    const visit = {
      id: nextId("visit"),
      project: selectedProject.name,
      site: selectedProject.site,
      engineer,
      date,
      createdAt: new Date().toISOString(),
      purpose: readText(body?.description) ?? undefined,
      status: "Checked in",
      checkIn: uploadedProof
    };
    siteVisits.unshift(visit);
    return result({ record: visit, project: body?.createProject ? selectedProject : undefined }, 201);
  }

  const project = readText(body?.project);
  const engineer = readText(body?.engineer);
  const date = readText(body?.date);
  if (!project || !engineer || !date || !validDate(date)) {
    return failure(400, "A project, engineer, and valid visit date are required.");
  }
  const selectedProject = projects.find((item) => item.name === project);
  if (!selectedProject) return failure(400, "Choose a valid project.");
  if (!people.some((person) => person.role === "Site Engineer" && person.name === engineer) &&
    selectedProject.engineer !== engineer) {
    return failure(400, "Choose a valid site engineer.");
  }
  const visit = {
    id: nextId("visit"),
    project,
    site: selectedProject.site,
    engineer,
    date,
    createdAt: new Date().toISOString(),
    purpose: readText(body?.description) ?? undefined,
    status: "Scheduled"
  };
  siteVisits.unshift(visit);
  return result({ record: visit }, 201);
}

export async function updateSiteVisit(id: string, body: any) {
  const validation = validateWithYup(siteVisitBodySchema, body);
  if (validation.error) return failure(400, validation.error);
  body = validation.value;
  const visit = siteVisits.find((item) => item.id === id);
  if (!visit) return failure(404, "Site visit not found.");
  const action = body?.action;
  const engineer = readText(body?.engineer);
  const proof = readSiteVisitProof(body?.proof);
  const workDescription = readText(body?.workDescription);
  const workImage = body?.workImage ? readCompressedImage(body.workImage) : null;
  if (!engineer || engineer !== visit.engineer) return failure(403, "This site visit is assigned to another engineer.");
  if (action !== "check-in" && action !== "check-out") {
    return failure(400, "Choose check-in or check-out for this site visit.");
  }
  if (!proof) return failure(400, "A valid site photo and capture time are required.");
  if (body?.workImage && !workImage) return failure(400, "A valid work photo is required.");
  if (action === "check-in" && (workDescription || workImage)) {
    return failure(400, "Work notes and photos can only be added at check-out.");
  }
  let uploadedProof: typeof proof = proof;
  let uploadedWorkImage: string | undefined;
  try {
    const [proofImage, workPhoto] = await Promise.all([
      uploadBase64Image(proof.image, "site-visits"),
      workImage ? uploadBase64Image(workImage, "site-visit-work") : Promise.resolve(undefined)
    ]);
    uploadedProof = { ...proof, image: proofImage };
    uploadedWorkImage = workPhoto;
  } catch (error) {
    return failure(error instanceof R2StorageError ? 503 : 500, error instanceof R2StorageError ? error.message : "Site visit photo or work photo could not be uploaded.");
  }
  if (action === "check-in") {
    if (visit.status !== "Scheduled") return failure(409, "This visit is no longer scheduled for check-in.");
    visit.checkIn = uploadedProof;
    visit.status = "Checked in";
  } else {
    if (visit.status !== "Checked in" || !visit.checkIn) {
      return failure(409, "Check in with a photo before checking out.");
    }
    if (Date.parse(proof.capturedAt) <= Date.parse(visit.checkIn.capturedAt)) {
      return failure(400, "The check-out photo must be captured after check-in.");
    }
    visit.workDescription = workDescription ?? undefined;
    visit.workImage = uploadedWorkImage;
    visit.checkOut = uploadedProof;
    visit.status = "Completed";
  }
  return result({ record: visit });
}

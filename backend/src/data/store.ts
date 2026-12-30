import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import { prisma } from "../prisma";
import { migrateLegacyBase64Images } from "../object-storage/r2";


export type Project = {
  id: string;
  name: string;
  site: string;
  client: string;
  engineer: string;
  engineers?: string[];
  projectManager?: string;
  projectManagers?: string[];
  status: string;
  progress: number;
  completionConfirmed?: boolean;
  quotationAmount?: number;
  budget: number;
  spent: number;
  dueDate: string;
  image: string;
};

export type Quote = {
  id: string;
  project: string;
  title: string;
  client: string;
  clientEmail?: string;
  amount: number;
  date: string;
  createdAt?: string;
  status: string;
  attachment?: string;
};

export type Expense = {
  id: string;
  project?: string;
  category: string;
  description: string;
  amount: number;
  date: string;
  createdAt?: string;
  updatedAt?: string;
  editedAt?: string;
  submittedBy: string;
  submittedByRole?: "Owner" | "Project Manager" | "Site Engineer";
  status: string;
  attachment?: string;
  attachments?: string[];
  entryType?: "request" | "log";
  paymentMethod?: "Cash" | "Online";
  allocationId?: string;
  approvalReceipt?: string;
};

export type Payment = {
  id: string;
  project: string;
  amount: number;
  method: "Cash" | "Online";
  recordedBy: string;
  recordedByRole: "Owner" | "Project Manager" | "Client";
  date: string;
  createdAt?: string;
  editedAt?: string;
  editedBy?: string;
  note?: string;
  proofImage?: string;
};

export type PaymentRequest = {
  id: string;
  project: string;
  amount: number;
  requestedBy: string;
  requestedByEmail: string;
  requestedByRole?: "Owner" | "Project Manager";
  requestedAt: string;
  updatedAt?: string;
  editedAt?: string;
  editedBy?: string;
  dueDate?: string;
  note?: string;
  status: "Pending" | "Paid" | "Cancelled";
  paidPaymentId?: string;
};

export type ExpenseAllocation = {
  id: string;
  engineer: string;
  assigneeRole?: "Site Engineer" | "Project Manager";
  project?: string;
  amount: number;
  paymentMethod?: "Cash" | "Online";
  assignedAt: string;
  createdAt?: string;
  editedAt?: string;
  editedBy?: string;
  assignedBy: string;
  receipt?: string;
};

export type SiteVisit = {
  id: string;
  project: string;
  site: string;
  siteOnly?: boolean;
  engineer: string;
  date: string;
  createdAt?: string;
  status: string;
  purpose?: string;
  workDescription?: string;
  workImage?: string;
  checkIn?: SiteVisitProof;
  checkOut?: SiteVisitProof;
};

export type SiteVisitProof = { image: string; capturedAt: string; latitude: number; longitude: number; accuracy: number; locationName?: string };

export type Activity = {
  id: string;
  actor: string;
  action: string;
  project: string;
  time: string;
  kind: string;
  stage?: "Start" | "Progress" | "Completion";
  progress?: number;
  description?: string;
  completionSummary?: string;
  submittedByEmail?: string;
  editedAt?: string;
  attachment?: string;
  attachments?: string[];
  createdAt?: string;
};
export type OwnerAuditLog = { id: string; ownerName: string; ownerEmail: string; action: string; resource: string; target?: string; createdAt: string };
export type MaterialCategory = { id: string; name: string; createdAt: string; createdBy?: string };
export type Material = { id: string; material: string; category?: string; project?: string; received: string; used: string; stock: string; lastUpdated: string; updatedAt?: string; submittedBy?: string };
export type MaterialAllocation = { id: string; material: string; project: string; engineer: string; shared?: boolean; quantity: number; unit: string; usedQuantity: number; returnedQuantity?: number; returnedAt?: string; returnedBy?: string; assignedAt: string; createdAt?: string; editedAt?: string; editedBy?: string; assignedBy: string; requestId?: string };
export type MaterialUsageLog = { id: string; allocationId: string; material: string; project: string; quantity: number; unit: string; engineer: string; loggedBy?: string; note?: string; loggedAt: string; editedAt?: string };
export type MaterialRequest = { id: string; material: string; project: string; quantity: string; requestedBy: string; requestedByRole?: "Site Engineer" | "Project Manager"; note?: string; requestedAt: string; status: string; reviewedBy?: string; reviewedAt?: string; editedAt?: string };
export type WorkRequest = { id: string; project: string; requestedBy: string; requesterEmail: string; description: string; photos: string[]; requestedAt: string; status: "Pending review" | "Approved" | "Declined"; reviewedBy?: string; reviewedByRole?: "Owner" | "Project Manager" | "Site Engineer"; reviewedAt?: string };
export type AttendanceProof = { image: string; capturedAt: string; latitude: number; longitude: number; accuracy: number; locationName?: string };
export type AttendanceRegularization = { capturedAt: string; reason: string; regularizedBy: string; regularizedAt: string };
export type Attendance = { id: string; project?: string; engineer: string; present: string; shift: string; status: string; evidence: string; date?: string; checkIn?: AttendanceProof; checkOut?: AttendanceProof; checkoutRegularization?: AttendanceRegularization };
export type AttendanceLeave = { id: string; title: string; date: string };
export type AttendanceLeaveRequest = { id: string; engineer: string; date: string; endDate?: string; reason: string; requestedAt: string; status: "Pending review" | "Approved" | "Declined"; reviewedBy?: string; reviewedAt?: string };
export type AttendanceRegularizationRequest = { id: string; attendanceId: string; engineer: string; date: string; capturedAt: string; reason: string; requestedAt: string; status: "Pending review" | "Approved" | "Declined"; reviewedBy?: string; reviewedAt?: string };
export type Feedback = { id: string; project: string; client: string; rating: number; comment: string; date: string };
export type Person = { id: string; name: string; role: "Client" | "Site Engineer" | "Project Manager"; project: string; email: string; phone?: string; phoneVerified?: boolean; image?: string };
export type OwnerProfile = { phone: string; phoneVerified?: boolean; image: string };
export const ownerProfiles: Record<string, OwnerProfile> = {};
export type OwnerAccount = { email: string; name: string; salt: string; passwordHash: string };
export type PushSubscriptionRecord = { endpoint: string; keys: { p256dh: string; auth: string }; role: AccountRole; userName: string; userEmail?: string };
export type EmployeeCredential = { email: string; salt: string; passwordHash: string };
export type AccountRole = "owner" | "employee" | "project_manager" | "client";

export const projects: Project[] = [];

export const quotations: Quote[] = [];

export const expenses: Expense[] = [];

export const payments: Payment[] = [];

export const paymentRequests: PaymentRequest[] = [];

export const expenseAllocations: ExpenseAllocation[] = [];

export const siteVisits: SiteVisit[] = [];

export const activities: Activity[] = [];
export const materials: Material[] = [];
export const materialCategories: MaterialCategory[] = [];
export const materialAllocations: MaterialAllocation[] = [];
export const materialUsageLogs: MaterialUsageLog[] = [];
export const materialRequests: MaterialRequest[] = [];
export const workRequests: WorkRequest[] = [];
export const attendance: Attendance[] = [];
export const attendanceLeaves: AttendanceLeave[] = [];
export const attendanceLeaveRequests: AttendanceLeaveRequest[] = [];
export const attendanceRegularizationRequests: AttendanceRegularizationRequest[] = [];
export const feedback: Feedback[] = [];
export const people: Person[] = [];
export const ownerAuditLogs: OwnerAuditLog[] = [];

export const employeeCredentials: EmployeeCredential[] = [];
export const clientCredentials: EmployeeCredential[] = [];
export const pushSubscriptions: PushSubscriptionRecord[] = [];
export const ownerAccounts: OwnerAccount[] = [];

export const store = { projects, quotations, expenses, payments, paymentRequests, expenseAllocations, siteVisits, activities, materials, materialCategories, materialAllocations, materialUsageLogs, materialRequests, workRequests, attendance, attendanceLeaves, attendanceLeaveRequests, attendanceRegularizationRequests, feedback, people, pushSubscriptions, ownerProfiles, ownerAccounts, ownerAuditLogs };
let projectSequence = 1;
let quotationSequence = 1;
let expenseSequence = 1;
let paymentSequence = 1;
let paymentRequestSequence = 1;
let expenseAllocationSequence = 1;
let visitSequence = 1;
let updateSequence = 1;
let attendanceSequence = 1;
let attendanceLeaveRequestSequence = 1;
let attendanceRegularizationRequestSequence = 1;
let materialSequence = 1;
let materialCategorySequence = 1;
let materialAllocationSequence = 1;
let materialUsageSequence = 1;
let materialRequestSequence = 1;
let workRequestSequence = 1;
let personSequence = 1;

export function readText(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

export function readAmount(value: unknown): number | null {
  const amount = typeof value === "number" ? value : Number(value);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

function uniqueNames(values: unknown[]) {
  const names = new Map<string, string>();
  for (const value of values) {
    const name = readText(value);
    if (name && name.toLowerCase() !== "unassigned" && !names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
  }
  return [...names.values()];
}

export function getProjectEngineers(project: Pick<Project, "engineer" | "engineers">) {
  return uniqueNames([...(project.engineers ?? []), project.engineer]);
}

export function getProjectManagers(project: Pick<Project, "projectManager" | "projectManagers">) {
  return uniqueNames([...(project.projectManagers ?? []), project.projectManager]);
}

export function readProject(value: unknown, id: string): Project | null {
  if (!value || typeof value !== "object") return null;
  const input = value as Record<string, unknown>;
  const name = readText(input.name);
  const engineers = uniqueNames([
    ...(Array.isArray(input.engineers) ? input.engineers : []),
    input.engineer
  ]);
  const projectManagers = uniqueNames([
    ...(Array.isArray(input.projectManagers) ? input.projectManagers : []),
    input.projectManager
  ]);
  const budget = input.budget === undefined ? 0 : readAmount(input.budget);
  const quotationAmount = input.quotationAmount === undefined ? 0 : readAmount(input.quotationAmount);
  const spent = input.spent === undefined ? 0 : readAmount(input.spent);
  const progress = input.progress === undefined ? 0 : readAmount(input.progress);
  if (!name || quotationAmount === null || budget === null || spent === null || progress === null || progress > 100) return null;
  return {
    id,
    name,
    site: readText(input.site) ?? "New project site",
    client: readText(input.client) ?? "Unassigned",
    engineer: engineers[0] ?? "Unassigned",
    engineers,
    projectManager: projectManagers[0] ?? "Unassigned",
    ...(Array.isArray(input.projectManagers) || projectManagers.length > 0 ? { projectManagers } : {}),
    status: readText(input.status) ?? "Planning",
    progress,
    ...(input.completionConfirmed === true ? { completionConfirmed: true } : {}),
    quotationAmount,
    budget,
    spent,
    dueDate: readText(input.dueDate) ?? "To be confirmed",
    image: readText(input.image) ?? ""
  };
}

export function readCompressedImage(value: unknown): string | null {
  if (typeof value !== "string" || !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/.test(value)) return null;
  const contents = Buffer.from(value.slice("data:image/jpeg;base64,".length), "base64");
  if (contents.length > 500 * 1024 || contents.length < 3 || contents[0] !== 0xff || contents[1] !== 0xd8 || contents[2] !== 0xff) return null;
  return value;
}

export function readAttachment(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.length > 2_500_000) {
    return null;
  }
  if (value.startsWith("data:application/pdf;base64,")) {
    return /^data:application\/pdf;base64,[A-Za-z0-9+/]+=*$/.test(value) ? value : null;
  }
  return readCompressedImage(value);
}

export function readPdfAttachment(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" ||
    !/^data:application\/pdf;base64,[A-Za-z0-9+/]+=*$/.test(value) ||
    value.length > 2_500_000) {
    return null;
  }
  const contents = Buffer.from(value.slice("data:application/pdf;base64,".length), "base64");
  return contents.subarray(0, 5).toString("ascii") === "%PDF-" ? value : null;
}

export function readAttendanceProof(value: unknown): AttendanceProof | null {
  if (!value || typeof value !== "object") return null;
  const proof = value as Record<string, unknown>;
  const image = readCompressedImage(proof.image);
  if (!image ||
    typeof proof.capturedAt !== "string" ||
    !Number.isFinite(Date.parse(proof.capturedAt)) ||
    typeof proof.latitude !== "number" || proof.latitude < -90 || proof.latitude > 90 ||
    typeof proof.longitude !== "number" || proof.longitude < -180 || proof.longitude > 180 ||
    typeof proof.accuracy !== "number" || !Number.isFinite(proof.accuracy) || proof.accuracy < 0) {
    return null;
  }
  return {
    image,
    capturedAt: proof.capturedAt,
    latitude: proof.latitude,
    longitude: proof.longitude,
    accuracy: proof.accuracy,
    ...(typeof proof.locationName === "string" && proof.locationName.trim()
      ? { locationName: proof.locationName.trim().slice(0, 300) }
      : {})
  };
}

export function isAccountRole(value: unknown): value is AccountRole {
  return value === "owner" || value === "employee" || value === "project_manager" || value === "client";
}

function hashOwnerAccounts(accounts: Array<{ email: string; name: string; password: string }>): OwnerAccount[] {
  return accounts.map((account) => {
    return {
      email: account.email.toLowerCase(),
      name: account.name,
      salt: "",
      passwordHash: bcrypt.hashSync(account.password, 12)
    };
  });
}

export async function initializeStore() {
  const savedState = await prisma.appState.findUnique({ where: { id: "workspace" } });
  if (!savedState) {
    await saveStore();
    return;
  }
  const parsed: unknown = JSON.parse(savedState.payload);
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Database workspace state has an invalid top-level structure.");
  }
  const saved = parsed as Record<string, unknown>;
  let ownerAccountsNeedSaving = false;
  const restore = <T>(target: T[], key: string) => {
    const records = saved[key];
    if (records === undefined) return;
    if (!Array.isArray(records)) throw new Error(`Database workspace state field '${key}' must be an array.`);
    target.splice(0, target.length, ...(records as T[]));
  };
  restore(projects, "projects");
  restore(quotations, "quotations");
  restore(expenses, "expenses");
  restore(payments, "payments");
  restore(paymentRequests, "paymentRequests");
  restore(expenseAllocations, "expenseAllocations");
  restore(siteVisits, "siteVisits");
  restore(activities, "activities");
  restore(materials, "materials");
  restore(materialCategories, "materialCategories");
  restore(materialAllocations, "materialAllocations");
  restore(materialUsageLogs, "materialUsageLogs");
  restore(materialRequests, "materialRequests");
  restore(workRequests, "workRequests");
  restore(attendance, "attendance");
  restore(attendanceLeaves, "attendanceLeaves");
  restore(attendanceLeaveRequests, "attendanceLeaveRequests");
  restore(attendanceRegularizationRequests, "attendanceRegularizationRequests");
  restore(feedback, "feedback");
  restore(people, "people");
  restore(ownerAuditLogs, "ownerAuditLogs");
  restore(employeeCredentials, "employeeCredentials");
  restore(clientCredentials, "clientCredentials");
  restore(pushSubscriptions, "pushSubscriptions");
  if (saved.ownerAccounts === undefined) {
    ownerAccounts.splice(0, ownerAccounts.length);
    ownerAccountsNeedSaving = true;
  } else if (Array.isArray(saved.ownerAccounts) && saved.ownerAccounts.every((account) =>
    account && typeof account === "object" &&
    typeof account.email === "string" && typeof account.name === "string" &&
    typeof account.salt === "string" && typeof account.passwordHash === "string"
  )) {
    ownerAccounts.splice(0, ownerAccounts.length, ...saved.ownerAccounts as OwnerAccount[]);
  } else {
    throw new Error("Database workspace state field 'ownerAccounts' must contain valid owner credentials.");
  }
  if (saved.ownerProfiles && typeof saved.ownerProfiles === "object" && !Array.isArray(saved.ownerProfiles)) {
    for (const [email, value] of Object.entries(saved.ownerProfiles)) {
      if (!value || typeof value !== "object") continue;
      const profile = value as { phone?: unknown; phoneVerified?: unknown; image?: unknown };
      ownerProfiles[email.toLowerCase()] = {
        phone: typeof profile.phone === "string" ? profile.phone : "",
        phoneVerified: profile.phoneVerified === true,
        image: typeof profile.image === "string" ? profile.image : ""
      };
    }
  } else if (saved.ownerProfile && typeof saved.ownerProfile === "object" && ownerAccounts[0]) {
    const savedOwnerProfile = saved.ownerProfile as { phone?: unknown; image?: unknown };
    ownerProfiles[ownerAccounts[0].email] = {
      phone: typeof savedOwnerProfile.phone === "string" ? savedOwnerProfile.phone : "",
      image: typeof savedOwnerProfile.image === "string" ? savedOwnerProfile.image : ""
    };
  }
  projectSequence = nextSequence(projects, "PRJ-", projectSequence);
  quotationSequence = nextSequence(quotations, "QT-", quotationSequence);
  expenseSequence = nextSequence(expenses, "EXP-", expenseSequence);
  paymentSequence = nextSequence(payments, "PAY-", paymentSequence);
  paymentRequestSequence = nextSequence(paymentRequests, "PREQ-", paymentRequestSequence);
  expenseAllocationSequence = nextSequence(expenseAllocations, "EAL-", expenseAllocationSequence);
  visitSequence = nextSequence(siteVisits, "VIS-", visitSequence);
  attendanceSequence = nextSequence(attendance, "ATT-", attendanceSequence);
  attendanceLeaveRequestSequence = nextSequence(attendanceLeaveRequests, "ALREQ-", attendanceLeaveRequestSequence);
  attendanceRegularizationRequestSequence = nextSequence(attendanceRegularizationRequests, "AREQ-", attendanceRegularizationRequestSequence);
  materialSequence = nextSequence(materials, "MAT-", materialSequence);
  materialCategorySequence = nextSequence(materialCategories, "MCAT-", materialCategorySequence);
  materialAllocationSequence = nextSequence(materialAllocations, "MAL-", materialAllocationSequence);
  materialUsageSequence = nextSequence(materialUsageLogs, "MUSE-", materialUsageSequence);
  materialRequestSequence = nextSequence(materialRequests, "MREQ-", materialRequestSequence);
  workRequestSequence = nextSequence(workRequests, "WREQ-", workRequestSequence);
  personSequence = nextSequence(people, "USR-", personSequence);
  updateSequence = nextSequence(activities, "UPD-", updateSequence);
  let projectStatusNeedSaving = false;
  for (const project of projects) {
    if (project.completionConfirmed === true) {
      if (project.status !== "Completed") {
        project.status = "Completed";
        projectStatusNeedSaving = true;
      }
      continue;
    }
    const hasProgressUpdate = activities.some((activity) =>
      activity.kind === "progress" &&
      typeof activity.project === "string" &&
      activity.project.toLowerCase() === project.name.toLowerCase()
    );
    if (project.status === "Completed") {
      project.status = project.progress > 0 || hasProgressUpdate ? "In progress" : "Planning";
      projectStatusNeedSaving = true;
    }
    if (hasProgressUpdate && project.status === "Planning") {
      project.status = "In progress";
      projectStatusNeedSaving = true;
    }
  }
  if (ownerAccountsNeedSaving) await saveStore();
  if (projectStatusNeedSaving) await saveStore();
  if (await migrateLegacyBase64Images(store)) await saveStore();
}

export function isInitialOwnerSetupRequired() {
  return ownerAccounts.length === 0;
}

export async function completeInitialOwnerSetup(accounts: Array<{ email: string; name: string; password: string; phone: string }>) {
  const savedState = await prisma.appState.findUnique({ where: { id: "workspace" } });
  if (!savedState) throw new Error("Database workspace state is not initialized.");
  if (ownerAccounts.length > 0) return false;

  const parsed: unknown = JSON.parse(savedState.payload);
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Database workspace state has an invalid top-level structure.");
  }
  const saved = parsed as Record<string, unknown>;
  if (!Array.isArray(saved.ownerAccounts) || saved.ownerAccounts.length > 0) return false;

  const createdAccounts = hashOwnerAccounts(accounts);
  const updatedProfiles = { ...((saved.ownerProfiles && typeof saved.ownerProfiles === "object" ? saved.ownerProfiles : {}) as Record<string, OwnerProfile>) };
  for (const account of accounts) {
    updatedProfiles[account.email.toLowerCase()] = { phone: account.phone, phoneVerified: false, image: "" };
  }
  const updatedPayload = JSON.stringify({ ...saved, ownerAccounts: createdAccounts, ownerProfiles: updatedProfiles });
  const updated = await prisma.appState.updateMany({
    where: { id: "workspace", payload: savedState.payload },
    data: { payload: updatedPayload }
  });
  if (updated.count !== 1) return false;

  ownerAccounts.splice(0, ownerAccounts.length, ...createdAccounts);
  Object.assign(ownerProfiles, updatedProfiles);
  return true;
}

export function nextSequence(records: Array<{ id: string }>, prefix: string, fallback: number) {
  const highest = records.reduce((max, record) => {
    const sequence = Number(record.id.replace(prefix, ""));
    return Number.isFinite(sequence) ? Math.max(max, sequence) : max;
  }, 0);
  return Math.max(fallback, highest + 1);
}

function serializeStore() {
  return JSON.stringify({ ...store, employeeCredentials, clientCredentials });
}

export function snapshotStore() {
  return serializeStore();
}

export function restoreStoreSnapshot(snapshot: string) {
  const parsed: unknown = JSON.parse(snapshot);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Cannot restore an invalid workspace snapshot.");
  }
  const saved = parsed as Record<string, unknown>;
  const restoreArray = (target: unknown[], key: string) => {
    const records = saved[key];
    if (!Array.isArray(records)) throw new Error(`Workspace snapshot field '${key}' must be an array.`);
    target.splice(0, target.length, ...records);
  };
  restoreArray(projects, "projects");
  restoreArray(quotations, "quotations");
  restoreArray(expenses, "expenses");
  restoreArray(payments, "payments");
  if (Array.isArray(saved.paymentRequests)) {
    paymentRequests.splice(0, paymentRequests.length, ...saved.paymentRequests as PaymentRequest[]);
  } else if (saved.paymentRequests !== undefined) {
    throw new Error("Workspace snapshot field 'paymentRequests' must be an array.");
  }
  if (Array.isArray(saved.expenseAllocations)) {
    expenseAllocations.splice(0, expenseAllocations.length, ...saved.expenseAllocations as ExpenseAllocation[]);
  } else if (saved.expenseAllocations !== undefined) {
    throw new Error("Workspace snapshot field 'expenseAllocations' must be an array.");
  }
  restoreArray(siteVisits, "siteVisits");
  restoreArray(activities, "activities");
  restoreArray(materials, "materials");
  if (Array.isArray(saved.materialCategories)) {
    materialCategories.splice(0, materialCategories.length, ...saved.materialCategories as MaterialCategory[]);
  } else if (saved.materialCategories === undefined) {
    materialCategories.splice(0, materialCategories.length);
  } else {
    throw new Error("Workspace snapshot field 'materialCategories' must be an array.");
  }
  restoreArray(materialAllocations, "materialAllocations");
  restoreArray(materialUsageLogs, "materialUsageLogs");
  restoreArray(materialRequests, "materialRequests");
  if (Array.isArray(saved.workRequests)) {
    workRequests.splice(0, workRequests.length, ...saved.workRequests as WorkRequest[]);
  } else if (saved.workRequests !== undefined) {
    throw new Error("Workspace snapshot field 'workRequests' must be an array.");
  }
  restoreArray(attendance, "attendance");
  restoreArray(attendanceLeaves, "attendanceLeaves");
  restoreArray(attendanceLeaveRequests, "attendanceLeaveRequests");
  restoreArray(attendanceRegularizationRequests, "attendanceRegularizationRequests");
  restoreArray(feedback, "feedback");
  restoreArray(people, "people");
  restoreArray(ownerAuditLogs, "ownerAuditLogs");
  restoreArray(pushSubscriptions, "pushSubscriptions");
  restoreArray(ownerAccounts, "ownerAccounts");
  restoreArray(employeeCredentials, "employeeCredentials");
  restoreArray(clientCredentials, "clientCredentials");

  const profiles = saved.ownerProfiles;
  if (!profiles || typeof profiles !== "object" || Array.isArray(profiles)) {
    throw new Error("Workspace snapshot field 'ownerProfiles' must be an object.");
  }
  for (const key of Object.keys(ownerProfiles)) delete ownerProfiles[key];
  Object.assign(ownerProfiles, profiles);
}

let pendingStoreWrite: Promise<void> = Promise.resolve();

export async function saveStore() {
  const payload = serializeStore();
  const write = pendingStoreWrite.catch(() => undefined).then(async () => {
    await prisma.appState.upsert({
      where: { id: "workspace" },
      create: { id: "workspace", payload },
      update: { payload }
    });
  });
  pendingStoreWrite = write;
  await write;
}

export async function consumeDailyLoginQuota(email: string): Promise<boolean> {
  const day = new Date().toISOString().slice(0, 10);
  const rows = await prisma.$queryRaw<Array<{ loginCount: number }>>`
    INSERT INTO "ClientLoginQuota" ("email", "day", "loginCount")
    VALUES (${email.toLowerCase()}, ${day}, 1)
    ON CONFLICT ("email") DO UPDATE SET
      "day" = excluded."day",
      "loginCount" = CASE
        WHEN "ClientLoginQuota"."day" = excluded."day" THEN "ClientLoginQuota"."loginCount" + 1
        ELSE 1
      END
    WHERE "ClientLoginQuota"."day" != excluded."day"
      OR "ClientLoginQuota"."loginCount" < 5
    RETURNING "loginCount"
  `;
  return rows.length > 0;
}

const maxFailedLoginAttempts = 5;
const failedLoginWindowMs = 24 * 60 * 60 * 1000;
const loginLockoutDurationMs = 24 * 60 * 60 * 1000;

export async function getLoginLockoutUntil(email: string): Promise<number | undefined> {
  const rows = await prisma.$queryRaw<Array<{ lockedUntil: number | null }>>`
    SELECT "lockedUntil" FROM "LoginAttemptLockout" WHERE "email" = ${email.trim().toLowerCase()}
  `;
  const lockedUntil = Number(rows[0]?.lockedUntil);
  return Number.isFinite(lockedUntil) && lockedUntil > Date.now() ? lockedUntil : undefined;
}

export async function recordFailedLoginAttempt(email: string): Promise<number | undefined> {
  const normalizedEmail = email.trim().toLowerCase();
  const now = Date.now();
  const windowThreshold = now - failedLoginWindowMs;
  const lockoutUntil = now + loginLockoutDurationMs;
  const rows = await prisma.$queryRaw<Array<{ failedAttempts: number; lockedUntil: number | null }>>`
    INSERT INTO "LoginAttemptLockout" ("email", "failedAttempts", "windowStartedAt", "lockedUntil")
    VALUES (${normalizedEmail}, 1, ${now}, NULL)
    ON CONFLICT ("email") DO UPDATE SET
      "failedAttempts" = CASE
        WHEN "LoginAttemptLockout"."lockedUntil" > ${now} THEN "LoginAttemptLockout"."failedAttempts"
        WHEN "LoginAttemptLockout"."lockedUntil" IS NOT NULL
          OR "LoginAttemptLockout"."windowStartedAt" <= ${windowThreshold} THEN 1
        ELSE "LoginAttemptLockout"."failedAttempts" + 1
      END,
      "windowStartedAt" = CASE
        WHEN "LoginAttemptLockout"."lockedUntil" > ${now} THEN "LoginAttemptLockout"."windowStartedAt"
        WHEN "LoginAttemptLockout"."lockedUntil" IS NOT NULL
          OR "LoginAttemptLockout"."windowStartedAt" <= ${windowThreshold} THEN ${now}
        ELSE "LoginAttemptLockout"."windowStartedAt"
      END,
      "lockedUntil" = CASE
        WHEN "LoginAttemptLockout"."lockedUntil" > ${now} THEN "LoginAttemptLockout"."lockedUntil"
        WHEN "LoginAttemptLockout"."lockedUntil" IS NOT NULL
          OR "LoginAttemptLockout"."windowStartedAt" <= ${windowThreshold} THEN NULL
        WHEN "LoginAttemptLockout"."failedAttempts" + 1 >= ${maxFailedLoginAttempts} THEN ${lockoutUntil}
        ELSE NULL
      END
    RETURNING "failedAttempts", "lockedUntil"
  `;
  const nextLockedUntil = Number(rows[0]?.lockedUntil);
  return Number.isFinite(nextLockedUntil) && nextLockedUntil > now ? nextLockedUntil : undefined;
}

export async function clearLoginAttemptLockout(email: string): Promise<void> {
  await prisma.$executeRaw`
    DELETE FROM "LoginAttemptLockout" WHERE "email" = ${email.trim().toLowerCase()}
  `;
}

function verifyPasswordCredential(credential: EmployeeCredential | OwnerAccount, password: string): boolean {
  if (credential.passwordHash.startsWith("$2")) {
    return bcrypt.compareSync(password, credential.passwordHash);
  }
  if (!credential.salt || !/^[a-f0-9]{128}$/i.test(credential.passwordHash)) return false;
  const actual = scryptSync(password, credential.salt, 64);
  const expected = Buffer.from(credential.passwordHash, "hex");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return false;
  credential.passwordHash = bcrypt.hashSync(password, 12);
  credential.salt = "";
  return true;
}

export function verifyOwnerCredential(email: string, password: string) {
  const account = ownerAccounts.find((item) => item.email === email);
  if (!account?.passwordHash) return false;
  return verifyPasswordCredential(account, password);
}

export function updateOwnerCredential(email: string, password: string) {
  const account = ownerAccounts.find((item) => item.email === email.trim().toLowerCase());
  if (!account) return false;
  account.salt = "";
  account.passwordHash = bcrypt.hashSync(password, 12);
  return true;
}

export function findOwnerAccount(email: string) {
  return ownerAccounts.find((item) => item.email === email.trim().toLowerCase());
}

export function recordOwnerAction(owner: OwnerAccount, action: string, resource: string, target?: string) {
  ownerAuditLogs.unshift({
    id: `AUD-${randomUUID()}`,
    ownerName: owner.name,
    ownerEmail: owner.email,
    action,
    resource,
    ...(target ? { target } : {}),
    createdAt: new Date().toISOString()
  });
  if (ownerAuditLogs.length > 500) ownerAuditLogs.length = 500;
}

export function createEmployeeCredential(email: string, password: string) {
  employeeCredentials.push({ email, salt: "", passwordHash: bcrypt.hashSync(password, 12) });
}

export function verifyEmployeeCredential(email: string, password: string) {
  const credential = employeeCredentials.find((item) => item.email === email);
  if (!credential) return false;
  return verifyPasswordCredential(credential, password);
}

export function updateEmployeeCredential(email: string, password: string) {
  const credential = employeeCredentials.find((item) => item.email === email.trim().toLowerCase());
  if (!credential) return false;
  credential.salt = "";
  credential.passwordHash = bcrypt.hashSync(password, 12);
  return true;
}

export function deleteEmployeeCredential(email: string) {
  const index = employeeCredentials.findIndex((item) => item.email === email);
  if (index >= 0) employeeCredentials.splice(index, 1);
}

export function updatePersonCredentialEmail(role: "Client" | "Site Engineer" | "Project Manager", currentEmail: string, nextEmail: string) {
  const credentials = role === "Client" ? clientCredentials : employeeCredentials;
  const credential = credentials.find((item) => item.email === currentEmail);
  if (credential) credential.email = nextEmail;
}

export function createClientCredential(email: string, password: string) {
  clientCredentials.push({ email, salt: "", passwordHash: bcrypt.hashSync(password, 12) });
}

export function verifyClientCredential(email: string, password: string) {
  const credential = clientCredentials.find((item) => item.email === email);
  if (!credential) return false;
  return verifyPasswordCredential(credential, password);
}

export function updateClientCredential(email: string, password: string) {
  const credential = clientCredentials.find((item) => item.email === email.trim().toLowerCase());
  if (!credential) return false;
  credential.salt = "";
  credential.passwordHash = bcrypt.hashSync(password, 12);
  return true;
}

export function deleteClientCredential(email: string) {
  const index = clientCredentials.findIndex((item) => item.email === email);
  if (index >= 0) clientCredentials.splice(index, 1);
}

export function nextAttendanceLeaveId() {
  const sequence = attendanceLeaves.reduce((max, leave) => {
    const number = Number(leave.id.replace("LEV-", ""));
    return Number.isFinite(number) ? Math.max(max, number) : max;
  }, 0) + 1;
  return `LEV-${String(sequence).padStart(3, "0")}`;
}

export function nextId(kind: string): string {
  const values: Record<string, { prefix: string; next: () => number }> = {
    project: { prefix: "PRJ-", next: () => projectSequence++ },
    quotation: { prefix: "QT-", next: () => quotationSequence++ },
    expense: { prefix: "EXP-", next: () => expenseSequence++ },
    payment: { prefix: "PAY-", next: () => paymentSequence++ },
    "payment-request": { prefix: "PREQ-", next: () => paymentRequestSequence++ },
    "expense-allocation": { prefix: "EAL-", next: () => expenseAllocationSequence++ },
    visit: { prefix: "VIS-", next: () => visitSequence++ },
    progress: { prefix: "UPD-", next: () => updateSequence++ },
    attendance: { prefix: "ATT-", next: () => attendanceSequence++ },
    "attendance-leave-request": { prefix: "ALREQ-", next: () => attendanceLeaveRequestSequence++ },
    "attendance-regularization-request": { prefix: "AREQ-", next: () => attendanceRegularizationRequestSequence++ },
    material: { prefix: "MAT-", next: () => materialSequence++ },
    "material-category": { prefix: "MCAT-", next: () => materialCategorySequence++ },
    "material-allocation": { prefix: "MAL-", next: () => materialAllocationSequence++ },
    "material-usage": { prefix: "MUSE-", next: () => materialUsageSequence++ },
    "material-request": { prefix: "MREQ-", next: () => materialRequestSequence++ },
    "work-request": { prefix: "WREQ-", next: () => workRequestSequence++ },
    person: { prefix: "USR-", next: () => personSequence++ }
  };
  const sequence = values[kind];
  if (!sequence) throw new Error(`Unknown sequence: ${kind}`);
  const number = sequence.next();
  const width = kind === "project" || kind === "person" ? 3 : kind === "attendance" || kind === "material" ? 2 : 0;
  return `${sequence.prefix}${width ? String(number).padStart(width, "0") : number}`;
}

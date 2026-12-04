import * as yup from "yup";

export function hasUnsafeObjectKeys(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some(hasUnsafeObjectKeys);
  for (const [key, child] of Object.entries(value)) {
    if (key === "__proto__" || key === "prototype" || key === "constructor" || key.includes("\0") ||
      hasUnsafeObjectKeys(child)) {
      return true;
    }
  }
  return false;
}

function validInputTree(value: unknown, depth = 0): boolean {
  if (depth > 32) return false;
  if (value === null || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value === "string") return value.length <= 3_500_000;
  if (Array.isArray(value)) {
    return value.length <= 1000 && value.every((item) => validInputTree(item, depth + 1));
  }
  if (!value || typeof value !== "object") return false;
  const entries = Object.entries(value);
  return entries.length <= 1000 && entries.every(([key, child]) =>
    key.length > 0 && key.length <= 200 && validInputTree(child, depth + 1)
  );
}

const requestInputSchema = yup.mixed().test(
  "bounded-json-input",
  "The request contains an invalid or oversized value.",
  (value) => validInputTree(value) && !hasUnsafeObjectKeys(value)
);

const queryInputSchema = yup.mixed().test(
  "bounded-query",
  "The query contains an invalid or oversized value.",
  (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value) &&
    Object.entries(value as Record<string, unknown>).length <= 100 &&
    Object.entries(value as Record<string, unknown>).every(([key, item]) =>
      key.length > 0 && key.length <= 100 &&
      (typeof item === "string" && item.length <= 2000 ||
        Array.isArray(item) && item.length <= 100 && item.every((entry) => typeof entry === "string" && entry.length <= 2000)) &&
      validateKnownQueryValue(key, item)
    ) && !hasUnsafeObjectKeys(value)
);

const pathSegmentSchema = yup.string().max(256).matches(/^[^\u0000-\u001f\u007f]*$/u);

function validateKnownQueryValue(key: string, value: unknown): boolean {
  if (typeof value !== "string") return !["offset", "limit", "page", "pageSize", "timezoneOffset", "date", "month"].includes(key);
  if (["offset", "limit", "page", "pageSize", "timezoneOffset"].includes(key)) {
    if (!/^-?\d+$/.test(value)) return false;
    const number = Number(value);
    if (!Number.isSafeInteger(number)) return false;
    if (key === "timezoneOffset") return number >= -840 && number <= 840;
    if (key === "page") return number >= 1 && number <= 1_000_000;
    if (key === "limit" || key === "pageSize") return number >= 1 && number <= 1000;
    return number >= 0 && number <= 1_000_000_000;
  }
  if (key === "date") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }
  if (key === "month") {
    if (!/^\d{4}-\d{2}$/.test(value)) return false;
    const month = Number(value.slice(5, 7));
    return month >= 1 && month <= 12;
  }
  return true;
}

export const optionalTextInput = yup.mixed().test(
  "optional-text",
  "Must be text.",
  (value) => value === undefined || value === null || typeof value === "string" && value.length <= 10_000
);

export const optionalPayloadInput = yup.mixed().test(
  "optional-payload",
  "Must be text no larger than the supported upload limit.",
  (value) => value === undefined || value === null || typeof value === "string" && value.length <= 3_500_000
);

export const optionalNumberInput = yup.mixed().test(
  "optional-number",
  "Must be a finite number.",
  (value) => value === undefined || value === null || value === "" ||
    typeof value === "number" && Number.isFinite(value) ||
    typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))
);

export const optionalBooleanInput = yup.mixed().test(
  "optional-boolean",
  "Must be a boolean.",
  (value) => value === undefined || value === null || value === true || value === false ||
    value === "true" || value === "false"
);

export const optionalTextListInput = yup.mixed().test(
  "optional-text-list",
  "Must be a list of text values.",
  (value) => value === undefined || value === null ||
    Array.isArray(value) && value.length <= 100 && value.every((item) => typeof item === "string")
);

export const commonRecordFields = {
  name: optionalTextInput,
  title: optionalTextInput,
  description: optionalTextInput,
  amount: optionalNumberInput,
  project: optionalTextInput,
  engineer: optionalTextInput,
  engineers: optionalTextListInput,
  projectManager: optionalTextInput,
  projectManagers: optionalTextListInput,
  assignee: optionalTextInput,
  assigneeRole: optionalTextInput,
  date: optionalTextInput,
  site: optionalTextInput,
  client: optionalTextInput,
  dueDate: optionalTextInput,
  image: optionalPayloadInput,
  material: optionalTextInput,
  category: optionalTextInput,
  quantity: yup.mixed().test("optional-quantity", "Quantity must be text or a finite number.", (value) =>
    value === undefined || value === null || typeof value === "string" ||
    typeof value === "number" && Number.isFinite(value)
  ),
  note: optionalTextInput,
  received: optionalTextInput,
  used: optionalTextInput,
  stock: optionalTextInput,
  unit: optionalTextInput,
  email: optionalTextInput,
  phone: optionalTextInput,
  role: optionalTextInput,
  password: yup.mixed().test("optional-password", "Password must be text.", (value) =>
    value === undefined || value === null || typeof value === "string" && value.length <= 256
  ),
  submittedBy: optionalTextInput,
  createdBy: optionalTextInput,
  loggedBy: optionalTextInput,
  assignedBy: optionalTextInput,
  actor: optionalTextInput,
  entryType: yup.mixed().test("entry-type", "Entry type is invalid.", (value) =>
    value === undefined || value === "log" || value === "request"
  ),
  method: optionalTextInput,
  proofImage: optionalPayloadInput,
  receipt: optionalPayloadInput,
  requestId: optionalTextInput,
  allocationId: optionalTextInput,
  attachment: optionalPayloadInput,
  attachments: yup.mixed().test("attachments", "Attachments must be a list of at most five strings.", (value) =>
    value === undefined || value === null ||
    Array.isArray(value) && value.length <= 5 && value.every((item) => typeof item === "string" && item.length <= 3_500_000)
  ),
  quotationAttachment: optionalPayloadInput,
  stage: optionalTextInput,
  progress: optionalNumberInput,
  completionSummary: optionalTextInput,
  requesterEmail: optionalTextInput,
  requestedBy: optionalTextInput,
  requestedByEmail: optionalTextInput,
  photos: yup.mixed().test("photos", "Photos must be a list of at most five strings.", (value) =>
    value === undefined || value === null ||
    Array.isArray(value) && value.length <= 5 && value.every((item) => typeof item === "string" && item.length <= 3_500_000)
  ),
  reviewedBy: optionalTextInput,
  reviewedByRole: optionalTextInput,
  decision: optionalTextInput,
  capturedAt: optionalTextInput,
  attendanceId: optionalTextInput,
  reason: optionalTextInput,
  regularizedBy: optionalTextInput,
  action: optionalTextInput,
  createProject: optionalBooleanInput,
  addStock: optionalBooleanInput,
  recordMissingMaterial: optionalBooleanInput,
  requireAllocation: optionalBooleanInput
};

export function validateRequestInput(value: unknown): string | undefined {
  try {
    requestInputSchema.validateSync(value, { strict: true });
    return undefined;
  } catch (error) {
    return error instanceof yup.ValidationError ? error.message : "The request contains invalid values.";
  }
}

export function validateQueryInput(value: unknown): string | undefined {
  try {
    queryInputSchema.validateSync(value, { strict: true });
    return undefined;
  } catch (error) {
    return error instanceof yup.ValidationError ? error.message : "The query contains invalid values.";
  }
}

export function validatePathSegments(value: string[]): boolean {
  return value.every((segment) => {
    try {
      return pathSegmentSchema.isValidSync(decodeURIComponent(segment), { strict: true });
    } catch {
      return false;
    }
  });
}

export function validateWithYup<T>(
  schema: yup.ObjectSchema<Record<string, unknown>>,
  body: unknown,
  allowUnknownFields = false
): { value?: T; error?: string } {
  if (hasUnsafeObjectKeys(body)) return { error: "The request contains unsupported fields." };
  try {
    return { value: schema.strict(true).noUnknown(!allowUnknownFields).validateSync(body, { abortEarly: true }) as T };
  } catch (error) {
    return { error: error instanceof yup.ValidationError ? error.message : "The request contains invalid values." };
  }
}

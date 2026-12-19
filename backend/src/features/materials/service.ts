import * as yup from "yup";
import { getProjectEngineers, materialAllocations, materialCategories, materialRequests, materialUsageLogs, nextId, people, projects, readAmount, readText } from "../../data/store";
import { materials } from "./data";
import { failure, result } from "../shared";
import { commonRecordFields, optionalBooleanInput, optionalTextInput, validateWithYup } from "../../security/validation";

const materialBodySchema = yup.object({
  ...commonRecordFields,
  material: optionalTextInput,
  project: optionalTextInput,
  category: optionalTextInput,
  quantity: yup.mixed().test("quantity", "Quantity must be text or a finite number.", (value) =>
    value === undefined || value === null || typeof value === "string" ||
    typeof value === "number" && Number.isFinite(value)
  ),
  unit: optionalTextInput,
  engineer: optionalTextInput,
  assignedBy: optionalTextInput,
  allocationId: optionalTextInput,
  loggedBy: optionalTextInput,
  restoredBy: optionalTextInput,
  note: optionalTextInput,
  requestedBy: optionalTextInput,
  requestedByRole: yup.mixed().test("material-requester-role", "Material requester role is invalid.", (value) =>
    value === undefined || value === "Site Engineer" || value === "Project Manager"
  ),
  status: yup.mixed().test("material-status", "Material status is invalid.", (value) =>
    value === undefined || value === "Approved" || value === "Declined"
  ),
  reviewedBy: optionalTextInput,
  addStock: optionalBooleanInput,
  recordMissingMaterial: optionalBooleanInput,
  received: optionalTextInput,
  submittedBy: optionalTextInput,
  name: optionalTextInput,
  createdBy: optionalTextInput
}).required();

function validateMaterialBody(body: unknown) {
  const validation = validateWithYup(materialBodySchema, body);
  return validation.error ? failure(400, validation.error) : undefined;
}

export const listMaterials = () => materials;
export const listMaterialCategories = () => materialCategories;
export const listMaterialRequests = () => materialRequests;
export const listMaterialAllocations = () => materialAllocations.map((allocation) => ({
  ...allocation,
  remainingQuantity: remainingQuantity(allocation)
}));
export const listMaterialUsage = () => materialUsageLogs;

function quantityToThousandths(quantity: number) {
  return Math.round(quantity * 1000);
}

function readPositiveQuantity(value: unknown) {
  const quantity = readAmount(value);
  if (quantity === null || quantity <= 0) return null;
  const thousandths = quantityToThousandths(quantity);
  if (!Number.isSafeInteger(thousandths) || Math.abs(quantity * 1000 - thousandths) > 1e-7) return null;
  return thousandths / 1000;
}

function parseQuantityText(value: unknown) {
  const text = readText(value);
  const match = text?.match(/^(\d+(?:\.\d{1,3})?)\s*(.*?)$/);
  if (!match) return null;
  const quantity = readPositiveQuantity(match[1]);
  const unit = match[2].trim();
  return quantity === null ? null : { quantity, unit };
}

function parseNonNegativeQuantityText(value: unknown) {
  const text = readText(value);
  const match = text?.match(/^(\d+(?:\.\d{1,3})?)\s*(.*?)$/);
  if (!match) return null;
  const quantity = Number(match[1]);
  return Number.isFinite(quantity) && quantity >= 0
    ? { quantity: quantityToThousandths(quantity) / 1000, unit: match[2].trim() }
    : null;
}

function addQuantityText(left: unknown, right: unknown) {
  const leftQuantity = parseQuantityText(left);
  const rightQuantity = parseQuantityText(right);
  if (!leftQuantity || !rightQuantity) return null;
  const leftUnit = leftQuantity.unit.toLowerCase();
  const rightUnit = rightQuantity.unit.toLowerCase();
  if (leftUnit !== rightUnit && !(leftQuantity.quantity === 0 && !leftUnit)) return null;
  const total = quantityToThousandths(leftQuantity.quantity) + quantityToThousandths(rightQuantity.quantity);
  if (!Number.isSafeInteger(total)) return null;
  const unit = rightQuantity.unit || leftQuantity.unit;
  return `${total / 1000}${unit ? ` ${unit}` : ""}`;
}

function formatQuantity(quantity: number, unit: string) {
  return `${quantity}${unit ? ` ${unit}` : ""}`;
}

function remainingQuantity(allocation: { quantity: number; usedQuantity: number; returnedQuantity?: number }) {
  return (quantityToThousandths(allocation.quantity) - quantityToThousandths(allocation.usedQuantity) -
    quantityToThousandths(allocation.returnedQuantity ?? 0)) / 1000;
}

function buildAllocation(body: any, project: string, material: string, quantity: number, unit: string, requestId?: string) {
  const projectRecord = projects.find((item) => item.name === project);
  if (!projectRecord) return null;
  return {
    id: nextId("material-allocation"),
    material,
    project,
    engineer: "Shared site stock",
    shared: true,
    quantity,
    unit,
    usedQuantity: 0,
    returnedQuantity: 0,
    assignedAt: new Date().toLocaleString("en", { dateStyle: "medium", timeStyle: "short" }),
    createdAt: new Date().toISOString(),
    assignedBy: readText(body?.assignedBy) ?? "Owner",
    ...(requestId ? { requestId } : {})
  };
}

export function createMaterialAllocation(body: any) {
  const invalid = validateMaterialBody(body);
  if (invalid) return invalid;
  const material = readText(body?.material);
  const project = readText(body?.project);
  const quantity = readPositiveQuantity(body?.quantity);
  const inventory = materials.find((item) => item.material.toLowerCase() === material?.toLowerCase());
  const available = inventory && parseQuantityText(inventory.stock);
  if (!material || !project || quantity === null || !inventory || !available || !projects.some((item) => item.name === project)) {
    return failure(400, "Select a material with available stock and an existing site or project.");
  }
  if (available.unit.toLowerCase() !== (readText(body?.unit) ?? available.unit).toLowerCase()) {
    return failure(400, "Material assignment unit must match the available stock unit.");
  }
  const availableThousandths = quantityToThousandths(available.quantity);
  const assignedThousandths = quantityToThousandths(quantity);
  if (assignedThousandths > availableThousandths) {
    return failure(400, `Only ${inventory.stock} is available to assign.`);
  }
  const allocation = buildAllocation(body, project, material, quantity, available.unit);
  if (!allocation) return failure(400, "Select an existing site or project.");
  inventory.stock = formatQuantity((availableThousandths - assignedThousandths) / 1000, available.unit);
  inventory.lastUpdated = new Date().toLocaleString("en", { dateStyle: "medium", timeStyle: "short" });
  inventory.updatedAt = new Date().toISOString();
  materialAllocations.unshift(allocation);
  return result({ record: { ...allocation, remainingQuantity: remainingQuantity(allocation) }, material: inventory }, 201);
}

export function restoreSiteMaterial(body: any) {
  const invalid = validateMaterialBody(body);
  if (invalid) return invalid;
  const project = readText(body?.project);
  const material = readText(body?.material);
  const unit = readText(body?.unit) ?? "";
  if (!project || !material || !projects.some((item) => item.name === project)) {
    return failure(400, "Select a valid site, material, and unit to restore.");
  }
  const restorable = materialAllocations
    .filter((allocation) => allocation.project === project &&
      allocation.material.toLowerCase() === material.toLowerCase() &&
      allocation.unit.toLowerCase() === unit.toLowerCase())
    .map((allocation) => ({
      allocation,
      remainingThousandths: quantityToThousandths(remainingQuantity(allocation))
    }))
    .filter((item) => item.remainingThousandths > 0);
  const restoredThousandths = restorable.reduce((total, item) => total + item.remainingThousandths, 0);
  if (restoredThousandths <= 0) {
    return failure(409, "There is no remaining site material to restore.");
  }
  if (!Number.isSafeInteger(restoredThousandths)) {
    return failure(400, "The remaining quantity is too large to restore.");
  }
  const inventory = materials.find((item) =>
    (item.category ?? item.material).toLowerCase() === material.toLowerCase()
  );
  const stock = inventory && parseNonNegativeQuantityText(inventory.stock);
  if (!inventory || !stock || stock.unit.toLowerCase() !== unit.toLowerCase()) {
    return failure(409, "The matching company material stock record is unavailable.");
  }
  const currentStockThousandths = quantityToThousandths(stock.quantity);
  const updatedStockThousandths = currentStockThousandths + restoredThousandths;
  if (!Number.isSafeInteger(updatedStockThousandths)) {
    return failure(400, "The restored stock quantity is too large.");
  }

  const now = new Date();
  const restoredBy = readText(body?.restoredBy) ?? "Owner";
  for (const { allocation, remainingThousandths } of restorable) {
    allocation.returnedQuantity = (quantityToThousandths(allocation.returnedQuantity ?? 0) +
      remainingThousandths) / 1000;
    allocation.returnedAt = now.toISOString();
    allocation.returnedBy = restoredBy;
  }
  inventory.stock = formatQuantity(updatedStockThousandths / 1000, stock.unit);
  inventory.lastUpdated = now.toLocaleString("en", { dateStyle: "medium", timeStyle: "short" });
  inventory.updatedAt = now.toISOString();
  inventory.submittedBy = restoredBy;

  return result({
    records: restorable.map(({ allocation }) => ({
      ...allocation,
      remainingQuantity: remainingQuantity(allocation)
    })),
    material: inventory,
    project,
    restoredQuantity: formatQuantity(restoredThousandths / 1000, unit)
  });
}

export function createMaterialUsage(body: any) {
  const invalid = validateMaterialBody(body);
  if (invalid) return invalid;
  const allocationId = readText(body?.allocationId);
  const quantity = readPositiveQuantity(body?.quantity);
  const engineer = readText(body?.engineer);
  const allocation = materialAllocations.find((item) => item.id === allocationId);
  const project = allocation && projects.find((item) => item.name === allocation.project);
  const canUseSharedAllocation = Boolean(allocation?.shared && project && engineer &&
    (engineer.toLowerCase() === allocation.engineer.toLowerCase() ||
      getProjectEngineers(project).some((name) => name.toLowerCase() === engineer.toLowerCase()) ||
      people.some((person) => person.role === "Project Manager" && person.name.toLowerCase() === engineer.toLowerCase())));
  if (!allocation || !engineer ||
    allocation.engineer.toLowerCase() !== engineer.toLowerCase() && !canUseSharedAllocation) {
    return failure(400, "Select one of your assigned materials.");
  }
  if (quantity === null) {
    return failure(400, "Used quantity must be positive and have no more than three decimal places.");
  }
  if (quantityToThousandths(quantity) > quantityToThousandths(remainingQuantity(allocation))) {
    return failure(400, `Only ${remainingQuantity(allocation)} ${allocation.unit} remains in this assignment.`);
  }
  const log = {
    id: nextId("material-usage"),
    allocationId: allocation.id,
    material: allocation.material,
    project: allocation.project,
    quantity,
    unit: allocation.unit,
    engineer,
    loggedBy: readText(body?.loggedBy) ?? engineer,
    note: readText(body?.note) ?? undefined,
    loggedAt: new Date().toISOString()
  };
  allocation.usedQuantity = (quantityToThousandths(allocation.usedQuantity) + quantityToThousandths(quantity)) / 1000;
  materialUsageLogs.unshift(log);
  return result({
    record: log,
    allocation: { ...allocation, remainingQuantity: remainingQuantity(allocation) }
  }, 201);
}

export function createMaterialRequest(body: any) {
  const invalid = validateMaterialBody(body);
  if (invalid) return invalid;
  const material = readText(body?.material);
  const project = readText(body?.project);
  const quantityText = readText(body?.quantity);
  const parsedQuantity = parseQuantityText(quantityText);
  const requestedBy = readText(body?.requestedBy);
  if (!material || !materialCategories.some((category) => category.name.toLowerCase() === material.toLowerCase()) ||
    !project || !parsedQuantity || !requestedBy || !projects.some((item) => item.name === project)) {
    return failure(400, "Select an existing material category, project, and positive requested quantity.");
  }
  const request = {
    id: nextId("material-request"),
    material,
    project,
    quantity: `${parsedQuantity.quantity}${parsedQuantity.unit ? ` ${parsedQuantity.unit}` : ""}`,
    requestedBy,
    ...(body?.requestedByRole ? { requestedByRole: body.requestedByRole } : {}),
    note: readText(body?.note) ?? undefined,
    requestedAt: new Date().toISOString(),
    status: "Pending review"
  };
  materialRequests.unshift(request);
  return result({ record: request }, 201);
}

export function updateMaterialRequest(id: string, body: any) {
  const invalid = validateMaterialBody(body);
  if (invalid) return invalid;
  const request = materialRequests.find((item) => item.id === id);
  if (!request) return failure(404, "Material request not found.");
  if (body?.recordMissingMaterial === true) {
    if (request.status !== "Approved") return failure(400, "Only approved material requests can be recorded in inventory.");
    if (materials.some((item) =>
      (item.category ?? item.material).toLowerCase() === request.material.toLowerCase()
    )) {
      return failure(409, "This material already has an inventory record.");
    }
    const parsedQuantity = parseQuantityText(request.quantity);
    if (!parsedQuantity) return failure(400, "The requested quantity is invalid and cannot be recorded.");
    let materialCategory = materialCategories.find((item) => item.name.toLowerCase() === request.material.toLowerCase());
    if (!materialCategory) {
      const categoryResult = createMaterialCategory({
        name: request.material,
        createdBy: readText(request.reviewedBy) ?? "Owner"
      });
      if (categoryResult.body.error) return failure(categoryResult.status ?? 400, categoryResult.body.error);
      materialCategory = categoryResult.body.record;
    }
    if (!materialCategory) return failure(400, "The material category could not be created.");
    const stockResult = createMaterial({
      category: materialCategory.name,
      received: request.quantity,
      submittedBy: readText(request.reviewedBy) ?? "Owner"
    });
    if (stockResult.body.error) return failure(stockResult.status ?? 400, stockResult.body.error);
    const inventory = materials.find((item) =>
      (item.category ?? item.material).toLowerCase() === request.material.toLowerCase()
    );
    if (!inventory) return failure(500, "The approved material could not be recorded in inventory.");
    inventory.stock = formatQuantity(0, parsedQuantity.unit);
    inventory.lastUpdated = new Date().toLocaleString("en", { dateStyle: "medium", timeStyle: "short" });
    inventory.updatedAt = new Date().toISOString();
    return result({ record: request, material: inventory, materialCategory });
  }
  if (request.status !== "Pending review") return failure(400, "Only pending material requests can be reviewed.");
  const status = body?.status;
  if (status !== "Approved" && status !== "Declined") {
    return failure(400, "Material request status must be Approved or Declined.");
  }
  if (status === "Approved") {
    const parsedQuantity = parseQuantityText(request.quantity);
    if (!parsedQuantity) return failure(400, "The requested quantity is invalid and cannot be assigned.");
    const requester = people.find((person) =>
      person.name.toLowerCase() === request.requestedBy.toLowerCase() &&
      (person.role === "Site Engineer" || person.role === "Project Manager")
    );
    const allocation = buildAllocation(
      body,
      request.project,
      request.material,
      parsedQuantity.quantity,
      parsedQuantity.unit,
      request.id
    );
    if (!allocation) return failure(400, "The request site or project no longer exists.");
    const reviewedBy = readText(body?.reviewedBy) ?? "Owner";
    let materialCategory = materialCategories.find((item) => item.name.toLowerCase() === request.material.toLowerCase());
    let inventory = materials.find((item) =>
      (item.category ?? item.material).toLowerCase() === request.material.toLowerCase()
    );
    let available = inventory && parseQuantityText(inventory.stock);
    let hasEnoughStock = Boolean(available &&
      available.unit.toLowerCase() === parsedQuantity.unit.toLowerCase() &&
      quantityToThousandths(available.quantity) >= quantityToThousandths(parsedQuantity.quantity));
    if (!hasEnoughStock && body?.addStock !== true) {
      return failure(409, "Material stock is missing or insufficient. Add the requested quantity before approving.");
    }
    if (!hasEnoughStock && body?.addStock === true) {
      if (!materialCategory) {
        const categoryResult = createMaterialCategory({ name: request.material, createdBy: reviewedBy });
        if (categoryResult.body.error) return failure(categoryResult.status ?? 400, categoryResult.body.error);
        materialCategory = categoryResult.body.record;
      }
      if (!materialCategory) return failure(400, "The material category could not be created.");
      const stockResult = createMaterial({
        category: materialCategory.name,
        received: request.quantity,
        submittedBy: reviewedBy
      });
      if (stockResult.body.error) return failure(stockResult.status ?? 400, stockResult.body.error);
      inventory = materials.find((item) =>
        (item.category ?? item.material).toLowerCase() === request.material.toLowerCase()
      );
      available = inventory && parseQuantityText(inventory.stock);
      hasEnoughStock = Boolean(available &&
        available.unit.toLowerCase() === parsedQuantity.unit.toLowerCase() &&
        quantityToThousandths(available.quantity) >= quantityToThousandths(parsedQuantity.quantity));
    }
    if (!inventory || !available || !hasEnoughStock) {
      return failure(409, "Material stock is still insufficient after recording the requested quantity.");
    }
    inventory.stock = formatQuantity(
      (quantityToThousandths(available.quantity) - quantityToThousandths(parsedQuantity.quantity)) / 1000,
      available.unit
    );
    inventory.lastUpdated = new Date().toLocaleString("en", { dateStyle: "medium", timeStyle: "short" });
    inventory.updatedAt = new Date().toISOString();
    materialAllocations.unshift(allocation);
    request.status = status;
    request.reviewedBy = reviewedBy;
    request.reviewedAt = new Date().toISOString();
    return result({
      record: request,
      allocation: { ...allocation, remainingQuantity: remainingQuantity(allocation) },
      requesterEmail: requester?.email,
      material: inventory,
      ...(body?.addStock === true && materialCategory ? { materialCategory } : {})
    });
  }
  request.status = status;
  request.reviewedBy = readText(body?.reviewedBy) ?? "Owner";
  request.reviewedAt = new Date().toISOString();
  return result({ record: request });
}

export function createMaterial(body: any) {
  const invalid = validateMaterialBody(body);
  if (invalid) return invalid;
  const category = readText(body?.category);
  const receivedQuantity = parseQuantityText(readText(body?.received) ?? readText(body?.quantity));
  const selectedCategory = materialCategories.find((item) => item.name.toLowerCase() === category?.toLowerCase());
  if (!selectedCategory || !receivedQuantity) {
    return failure(400, "Select an existing category and enter a positive quantity with no more than three decimal places.");
  }
  const received = `${receivedQuantity.quantity}${receivedQuantity.unit ? ` ${receivedQuantity.unit}` : ""}`;
  const updatedAt = new Date().toISOString();
  const existing = materials.find((item) =>
    (item.category ?? item.material).toLowerCase() === selectedCategory.name.toLowerCase()
  );
  const now = new Date().toLocaleString("en", { dateStyle: "medium", timeStyle: "short" });
  if (existing) {
    const totalReceived = addQuantityText(existing.received, received);
    const totalStock = addQuantityText(existing.stock, received);
    if (totalReceived === null || totalStock === null) {
      return failure(400, "The added quantity must use the same unit as the existing category stock.");
    }
    existing.material = selectedCategory.name;
    existing.category = selectedCategory.name;
    existing.received = totalReceived;
    existing.stock = totalStock;
    existing.lastUpdated = now;
    existing.updatedAt = updatedAt;
    existing.submittedBy = readText(body?.submittedBy) ?? existing.submittedBy;
    return result({ record: existing });
  }
  const material = {
    id: nextId("material"),
    material: selectedCategory.name,
    category: selectedCategory.name,
    received,
    used: "0",
    stock: received,
    lastUpdated: now,
    updatedAt,
    submittedBy: readText(body?.submittedBy) ?? undefined
  };
  materials.unshift(material);
  return result({ record: material }, 201);
}

export function createMaterialCategory(body: any) {
  const invalid = validateMaterialBody(body);
  if (invalid) return invalid;
  const name = readText(body?.name);
  if (!name) return failure(400, "Category name is required.");
  if (materialCategories.some((category) => category.name.toLowerCase() === name.toLowerCase())) {
    return failure(409, "That material category already exists.");
  }
  const category = {
    id: nextId("material-category"),
    name,
    createdAt: new Date().toISOString(),
    createdBy: readText(body?.createdBy) ?? undefined
  };
  materialCategories.unshift(category);
  return result({ record: category }, 201);
}

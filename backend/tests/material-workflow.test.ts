import assert from "node:assert/strict";
import test from "node:test";
import { materialAllocations, materialCategories, materialRequests, materialUsageLogs, materials, people, projects, restoreStoreSnapshot, snapshotStore } from "../src/data/store";
import { createMaterial, createMaterialAllocation, createMaterialCategory, createMaterialRequest, createMaterialUsage, editMaterialAllocation, editMaterialRequest, editMaterialUsage, listMaterialAllocations, restoreSiteMaterial, updateMaterialRequest } from "../src/features/materials/service";

test("engineers can consume site material and approved requests create site stock", () => {
  const original = snapshotStore();
  try {
    people.push(
      {
        id: "material-test-engineer",
        name: "Material Test Engineer",
        role: "Site Engineer",
        project: "Material Test Project",
        email: "material-test@example.com"
      },
      {
        id: "material-test-engineer-2",
        name: "Another Engineer",
        role: "Site Engineer",
        project: "Material Test Project",
        email: "another-engineer@example.com"
      }
    );

    projects.push({
      id: "material-test-project",
      name: "Material Test Project",
      site: "Test site",
      client: "Test client",
      engineer: "Material Test Engineer",
      engineers: ["Material Test Engineer", "Another Engineer"],
      status: "Active",
      progress: 0,
      budget: 0,
      spent: 0,
      dueDate: "To be confirmed",
      image: "test.jpg"
    });

    const category = createMaterialCategory({ name: "Cement", createdBy: "Test Owner" });
    assert.equal(category.status, 201);
    assert.equal(createMaterialCategory({ name: "cement" }).status, 409);
    const stock = createMaterial({
      category: "Cement",
      received: "10 bags",
      submittedBy: "Test Owner"
    });
    assert.equal(stock.status, 201);
    assert.equal(createMaterial({ category: "Missing", received: "2 bags" }).status, 400);
    const repeatedStock = createMaterial({ category: "CEMENT", received: "5 bags" });
    assert.equal(repeatedStock.status, 200);
    assert.equal(repeatedStock.body.record.id, stock.body.record.id);
    assert.equal(repeatedStock.body.record.received, "15 bags");
    assert.equal(repeatedStock.body.record.stock, "15 bags");
    assert.equal(createMaterial({ category: "Cement", received: "2 kg" }).status, 400);
    assert.equal(materials[0].stock, "15 bags");
    createMaterialCategory({ name: "Sand" });
    assert.equal(createMaterialAllocation({
      material: "Unrecorded material",
      project: "Material Test Project",
      quantity: 1
    }).status, 400);

    const assigned = createMaterialAllocation({
      material: "Cement",
      project: "Material Test Project",
      quantity: 10,
      assignedBy: "Test Owner"
    });
    assert.equal(assigned.status, 201);
    const allocation = assigned.body.record as { id: string; engineer: string; shared: boolean; remainingQuantity: number };
    assert.equal(allocation.engineer, "Shared site stock");
    assert.equal(allocation.shared, true);
    assert.equal(allocation.remainingQuantity, 10);
    assert.equal(assigned.body.record.unit, "bags");
    assert.equal(materials[0].stock, "5 bags");
    assert.equal(createMaterialAllocation({ material: "Cement", project: "Material Test Project", quantity: 6 }).status, 400);
    assert.equal(createMaterialAllocation({ material: "Cement", project: "Material Test Project", quantity: 0, unit: "bags" }).status, 400);

    const logged = createMaterialUsage({
      allocationId: allocation.id,
      engineer: "Material Test Engineer",
      loggedBy: "Test Owner",
      quantity: 4
    });
    assert.equal(logged.status, 201);
    assert.ok(Number.isFinite(Date.parse(logged.body.record.loggedAt)));
    assert.equal(logged.body.allocation.remainingQuantity, 6);
    assert.equal(logged.body.record.loggedBy, "Test Owner");
    assert.equal(createMaterialUsage({ allocationId: allocation.id, engineer: "Material Test Engineer", quantity: 7 }).status, 400);
    const secondEngineerUsage = createMaterialUsage({
      allocationId: allocation.id,
      engineer: "Another Engineer",
      quantity: 1
    });
    assert.equal(secondEngineerUsage.status, 201);
    assert.equal(secondEngineerUsage.body.allocation.remainingQuantity, 5);
    assert.equal(createMaterialUsage({ allocationId: allocation.id, engineer: "Unassigned Engineer", quantity: 1 }).status, 400);
    assert.equal(listMaterialAllocations().find((item) => item.id === allocation.id)?.remainingQuantity, 5);

    assert.equal(createMaterialRequest({
      material: "Unlisted category",
      project: "Material Test Project",
      quantity: "5 bags",
      requestedBy: "Material Test Engineer"
    }).status, 400);
    const requested = createMaterialRequest({
      material: "Sand",
      project: "Material Test Project",
      quantity: "5 bags",
      requestedBy: "Material Test Engineer"
    });
    assert.equal(requested.status, 201);
    const request = requested.body.record as { id: string; status: string };
    assert.equal(updateMaterialRequest(request.id, { status: "Approved", reviewedBy: "Test Owner" }).status, 409);
    assert.equal(request.status, "Pending review");
    const approved = updateMaterialRequest(request.id, { status: "Approved", addStock: true, reviewedBy: "Test Owner" });
    assert.equal(approved.status, 200);
    assert.equal(approved.body.record.status, "Approved");
    assert.equal(approved.body.allocation.remainingQuantity, 5);
    assert.equal(materials.find((item) => item.category === "Sand")?.stock, "0 bags");
    assert.equal(updateMaterialRequest(request.id, { status: "Declined" }).status, 400);
    const stockedRequest = createMaterialRequest({
      material: "Cement",
      project: "Material Test Project",
      quantity: "1 bags",
      requestedBy: "Material Test Engineer"
    });
    const stockedApproval = updateMaterialRequest(stockedRequest.body.record.id, { status: "Approved" });
    assert.equal(stockedApproval.status, 200);
    assert.equal(materials.find((item) => item.category === "Cement")?.stock, "4 bags");
    const shortStockRequest = createMaterialRequest({
      material: "Cement",
      project: "Material Test Project",
      quantity: "6 bags",
      requestedBy: "Material Test Engineer"
    });
    const toppedUpApproval = updateMaterialRequest(shortStockRequest.body.record.id, { status: "Approved", addStock: true });
    assert.equal(toppedUpApproval.status, 200);
    assert.equal(materials.find((item) => item.category === "Cement")?.received, "17 bags");
    assert.equal(materials.find((item) => item.category === "Cement")?.stock, "0 bags");
    materialRequests.push({
      id: "legacy-material-request",
      material: "Bricks",
      project: "Material Test Project",
      quantity: "3 bags",
      requestedBy: "Material Test Engineer",
      requestedAt: "Today",
      status: "Pending review"
    });
    const addedStockApproval = updateMaterialRequest("legacy-material-request", { status: "Approved", addStock: true, reviewedBy: "Test Owner" });
    assert.equal(addedStockApproval.status, 200);
    assert.equal(materialCategories.some((item) => item.name === "Bricks"), true);
    assert.equal(materials.find((item) => item.category === "Bricks")?.received, "3 bags");
    assert.equal(materials.find((item) => item.category === "Bricks")?.stock, "0 bags");
    createMaterialCategory({ name: "Legacy tiles" });
    const legacyApprovedRequest = createMaterialRequest({
      material: "Legacy tiles",
      project: "Material Test Project",
      quantity: "2 bags",
      requestedBy: "Material Test Engineer"
    }).body.record as { id: string; status: string };
    legacyApprovedRequest.status = "Approved";
    const allocationsBeforeInventoryRepair = materialAllocations.length;
    const repairedInventory = updateMaterialRequest(legacyApprovedRequest.id, { recordMissingMaterial: true });
    assert.equal(repairedInventory.status, 200);
    assert.equal(repairedInventory.body.material.received, "2 bags");
    assert.equal(repairedInventory.body.material.stock, "0 bags");
    assert.equal(materialAllocations.length, allocationsBeforeInventoryRepair);
    assert.equal(updateMaterialRequest(legacyApprovedRequest.id, { recordMissingMaterial: true }).status, 409);
    assert.equal(materialAllocations.length, 5);
    assert.equal(materialCategories.length, 4);
    assert.equal(materials.length, 4);
    assert.equal(materialUsageLogs.length, 2);
    assert.equal(materialRequests.length, 5);
    const legacySnapshot = JSON.parse(original) as Record<string, unknown>;
    delete legacySnapshot.materialCategories;
    restoreStoreSnapshot(JSON.stringify(legacySnapshot));
    assert.equal(materialCategories.length, 0);
  } finally {
    restoreStoreSnapshot(original);
  }
});

test("project-manager requests create shared site allocations usable by assigned engineers", () => {
  const original = snapshotStore();
  try {
    people.push(
      { id: "shared-site-engineer", name: "Shared Site Engineer", role: "Site Engineer", project: "Shared Site", email: "shared-engineer@example.com" },
      { id: "shared-site-manager", name: "Shared Site Manager", role: "Project Manager", project: "Shared Site", email: "shared-manager@example.com" }
    );
    projects.push({
      id: "shared-site-project",
      name: "Shared Site",
      site: "Shared site location",
      client: "Shared site client",
      engineer: "Shared Site Engineer",
      projectManager: "Shared Site Manager",
      status: "Active",
      progress: 0,
      budget: 0,
      spent: 0,
      dueDate: "To be confirmed",
      image: ""
    });
    createMaterialCategory({ name: "Shared Site Cement" });
    createMaterial({ category: "Shared Site Cement", received: "20 bags" });

    const request = createMaterialRequest({
      material: "Shared Site Cement",
      project: "Shared Site",
      quantity: "5 bags",
      requestedBy: "Shared Site Manager",
      requestedByRole: "Project Manager"
    });
    assert.equal(request.status, 201);

    const approved = updateMaterialRequest(request.body.record.id, {
      status: "Approved",
      reviewedBy: "Owner",
      assignedBy: "Owner"
    });
    assert.equal(approved.status, 200);
    const allocation = approved.body.allocation as { id: string; shared?: boolean; remainingQuantity: number };
    assert.equal(allocation.shared, true);
    assert.equal(allocation.remainingQuantity, 5);
    assert.equal(approved.body.requesterEmail, "shared-manager@example.com");

    const usage = createMaterialUsage({
      allocationId: allocation.id,
      engineer: "Shared Site Engineer",
      loggedBy: "Shared Site Engineer",
      quantity: 2
    });
    assert.equal(usage.status, 201);
    assert.equal(usage.body.allocation.remainingQuantity, 3);
    assert.equal(createMaterialUsage({
      allocationId: allocation.id,
      engineer: "Unassigned Engineer",
      quantity: 1
    }).status, 400);
    const additionalSiteAllocation = createMaterialAllocation({
      project: "Shared Site",
      material: "Shared Site Cement",
      quantity: 2,
      assignedBy: "Owner"
    });
    assert.equal(additionalSiteAllocation.status, 201);
    const restored = restoreSiteMaterial({
      project: "Shared Site",
      material: "Shared Site Cement",
      unit: "bags",
      restoredBy: "Shared Site Manager"
    });
    assert.equal(restored.status, 200);
    assert.equal(restored.body.restoredQuantity, "5 bags");
    assert.equal(restored.body.material.stock, "18 bags");
    assert.equal(restored.body.records.length, 2);
    assert.equal(restored.body.records.find((record) => record.id === allocation.id)?.returnedQuantity, 3);
    assert.equal(restored.body.records.every((record) => record.remainingQuantity === 0), true);
    assert.equal(restoreSiteMaterial({
      project: "Shared Site",
      material: "Shared Site Cement",
      unit: "bags"
    }).status, 409);
    assert.equal(createMaterialUsage({
      allocationId: allocation.id,
      engineer: "Shared Site Engineer",
      quantity: 1
    }).status, 400);
  } finally {
    restoreStoreSnapshot(original);
  }
});

test("approving unitless material requests inherits the existing stock unit", () => {
  const original = snapshotStore();
  try {
    projects.push({
      id: "unit-inheritance-project",
      name: "Unit Inheritance Project",
      site: "Unit inheritance site",
      client: "Unit inheritance client",
      engineer: "Unit Inheritance Engineer",
      status: "Active",
      progress: 0,
      budget: 0,
      spent: 0,
      dueDate: "To be confirmed",
      image: ""
    });
    createMaterialCategory({ name: "Unit Inheritance Cement" });
    createMaterial({ category: "Unit Inheritance Cement", received: "50 bags" });

    const sufficientStockRequest = createMaterialRequest({
      material: "Unit Inheritance Cement",
      project: "Unit Inheritance Project",
      quantity: "2",
      requestedBy: "Unit Inheritance Engineer"
    });
    const approvedWithExistingStock = updateMaterialRequest(sufficientStockRequest.body.record.id, {
      status: "Approved"
    });
    assert.equal(approvedWithExistingStock.status, 200);
    assert.equal(approvedWithExistingStock.body.allocation.unit, "bags");
    assert.equal(materials.find((item) => item.category === "Unit Inheritance Cement")?.stock, "48 bags");

    const insufficientStockRequest = createMaterialRequest({
      material: "Unit Inheritance Cement",
      project: "Unit Inheritance Project",
      quantity: "100",
      requestedBy: "Unit Inheritance Engineer"
    });
    const toppedUpApproval = updateMaterialRequest(insufficientStockRequest.body.record.id, {
      status: "Approved",
      addStock: true
    });
    assert.equal(toppedUpApproval.status, 200);
    assert.equal(toppedUpApproval.body.allocation.unit, "bags");
    assert.equal(toppedUpApproval.body.allocation.remainingQuantity, 100);
    assert.equal(materials.find((item) => item.category === "Unit Inheritance Cement")?.received, "102 bags");
    assert.equal(materials.find((item) => item.category === "Unit Inheritance Cement")?.stock, "0 bags");

    const zeroStockRequest = createMaterialRequest({
      material: "Unit Inheritance Cement",
      project: "Unit Inheritance Project",
      quantity: "1",
      requestedBy: "Unit Inheritance Engineer"
    });
    const approvedFromZeroStock = updateMaterialRequest(zeroStockRequest.body.record.id, {
      status: "Approved",
      addStock: true
    });
    assert.equal(approvedFromZeroStock.status, 200);
    assert.equal(materials.find((item) => item.category === "Unit Inheritance Cement")?.received, "103 bags");
    assert.equal(materials.find((item) => item.category === "Unit Inheritance Cement")?.stock, "0 bags");
  } finally {
    restoreStoreSnapshot(original);
  }
});

test("material usage and pending requests can be edited without losing allocation accounting", () => {
  const original = snapshotStore();
  try {
    projects.push({
      id: "material-edit-project",
      name: "Material Edit Project",
      site: "Edit site",
      client: "Edit client",
      engineer: "Material Editor",
      status: "Active",
      progress: 0,
      budget: 0,
      spent: 0,
      dueDate: "To be confirmed",
      image: ""
    });
    createMaterialCategory({ name: "Material Edit Cement" });
    createMaterialCategory({ name: "Material Edit Sand" });
    createMaterial({ category: "Material Edit Cement", received: "20 bags" });
    const assigned = createMaterialAllocation({
      material: "Material Edit Cement",
      project: "Material Edit Project",
      quantity: 10
    });
    assert.equal(assigned.status, 201);

    const logged = createMaterialUsage({
      allocationId: assigned.body.record.id,
      engineer: "Material Editor",
      loggedBy: "Material Editor",
      quantity: 4,
      note: "Initial log"
    });
    assert.equal(logged.status, 201);

    const editedLog = editMaterialUsage(logged.body.record.id, {
      quantity: 2.5,
      note: "Corrected log",
      editedBy: "Material Editor"
    });
    assert.equal(editedLog.status, 200);
    assert.equal(editedLog.body.record.quantity, 2.5);
    assert.equal(editedLog.body.record.note, "Corrected log");
    assert.ok(Number.isFinite(Date.parse(editedLog.body.record.editedAt)));
    assert.equal(editedLog.body.allocation.usedQuantity, 2.5);
    assert.equal(editedLog.body.allocation.remainingQuantity, 7.5);

    assert.equal(editMaterialUsage(logged.body.record.id, {
      quantity: 11,
      note: "Exceeds allocation"
    }).status, 400);
    assert.equal(materialUsageLogs.find((item) => item.id === logged.body.record.id)?.quantity, 2.5);
    assert.equal(materialAllocations.find((item) => item.id === assigned.body.record.id)?.usedQuantity, 2.5);
    const materialAllocation = materialAllocations.find((item) => item.id === assigned.body.record.id)!;
    materialAllocation.returnedQuantity = 1;
    assert.equal(editMaterialUsage(logged.body.record.id, { quantity: 2 }).status, 409);
    materialAllocation.returnedQuantity = 0;

    const requested = createMaterialRequest({
      material: "Material Edit Cement",
      project: "Material Edit Project",
      quantity: "5 bags",
      requestedBy: "Material Editor",
      note: "Initial request"
    });
    assert.equal(requested.status, 201);
    const editedRequest = editMaterialRequest(requested.body.record.id, {
      material: "Material Edit Sand",
      project: "Material Edit Project",
      quantity: "3 bags",
      note: "Corrected request"
    });
    assert.equal(editedRequest.status, 200);
    assert.equal(editedRequest.body.record.material, "Material Edit Sand");
    assert.equal(editedRequest.body.record.quantity, "3 bags");
    assert.equal(editedRequest.body.record.note, "Corrected request");
    assert.ok(Number.isFinite(Date.parse(editedRequest.body.record.editedAt)));

    requested.body.record.status = "Approved";
    assert.equal(editMaterialRequest(requested.body.record.id, {
      material: "Material Edit Sand",
      project: "Material Edit Project",
      quantity: "4 bags"
    }).status, 400);
  } finally {
    restoreStoreSnapshot(original);
  }
});

test("editing material assignments reconciles company stock and preserves used material history", () => {
  const original = snapshotStore();
  try {
    projects.push({
      id: "material-allocation-edit-project",
      name: "Material Allocation Edit Project",
      site: "Assignment site",
      client: "Assignment client",
      engineer: "Material Assignment User",
      status: "Active",
      progress: 0,
      budget: 0,
      spent: 0,
      dueDate: "To be confirmed",
      image: ""
    });
    createMaterialCategory({ name: "Assignment Edit Cement" });
    createMaterialCategory({ name: "Assignment Edit Sand" });
    createMaterial({ category: "Assignment Edit Cement", received: "20 bags" });
    createMaterial({ category: "Assignment Edit Sand", received: "10 bags" });
    const assigned = createMaterialAllocation({
      material: "Assignment Edit Cement",
      project: "Material Allocation Edit Project",
      quantity: 10
    });
    assert.equal(assigned.status, 201);

    const reduced = editMaterialAllocation(assigned.body.record.id, {
      material: "Assignment Edit Cement",
      project: "Material Allocation Edit Project",
      quantity: 6,
      editedBy: "Owner"
    });
    assert.equal(reduced.status, 200);
    assert.equal(reduced.body.record.remainingQuantity, 6);
    assert.equal(reduced.body.materials.find((item) => item.category === "Assignment Edit Cement")?.stock, "14 bags");

    const switched = editMaterialAllocation(assigned.body.record.id, {
      material: "Assignment Edit Sand",
      project: "Material Allocation Edit Project",
      quantity: 4
    });
    assert.equal(switched.status, 200);
    assert.equal(switched.body.record.material, "Assignment Edit Sand");
    assert.equal(switched.body.record.quantity, 4);
    assert.equal(switched.body.record.unit, "bags");
    assert.equal(switched.body.materials.find((item) => item.category === "Assignment Edit Cement")?.stock, "20 bags");
    assert.equal(switched.body.materials.find((item) => item.category === "Assignment Edit Sand")?.stock, "6 bags");
    assert.ok(Number.isFinite(Date.parse(switched.body.record.editedAt)));

    assert.equal(editMaterialAllocation(assigned.body.record.id, {
      material: "Assignment Edit Sand",
      project: "Material Allocation Edit Project",
      quantity: 20
    }).status, 400);
    const usage = createMaterialUsage({
      allocationId: assigned.body.record.id,
      engineer: "Material Assignment User",
      quantity: 2
    });
    assert.equal(usage.status, 201);
    assert.equal(editMaterialAllocation(assigned.body.record.id, {
      material: "Assignment Edit Cement",
      project: "Material Allocation Edit Project",
      quantity: 4
    }).status, 409);
    const adjusted = editMaterialAllocation(assigned.body.record.id, {
      material: "Assignment Edit Sand",
      project: "Material Allocation Edit Project",
      quantity: 5
    });
    assert.equal(adjusted.status, 200);
    assert.equal(adjusted.body.record.remainingQuantity, 3);
    assert.equal(adjusted.body.materials.find((item) => item.category === "Assignment Edit Sand")?.stock, "5 bags");
    assert.equal(editMaterialAllocation(assigned.body.record.id, {
      material: "Assignment Edit Sand",
      project: "Material Allocation Edit Project",
      quantity: 1
    }).status, 400);
  } finally {
    restoreStoreSnapshot(original);
  }
});

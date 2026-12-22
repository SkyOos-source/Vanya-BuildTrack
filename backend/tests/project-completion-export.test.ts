import assert from "node:assert/strict";
import test from "node:test";
import JSZip from "jszip";
import { activities, projects, quotations, restoreStoreSnapshot, snapshotStore } from "../src/data/store";
import { updateProject } from "../src/features/projects/service";
import type { AuthenticatedSession } from "../src/features/auth/session";
import {
  cleanupProjectCompletionArchive,
  createProjectCompletionArchive,
  ProjectCompletionExportError
} from "../src/features/projects/completion-export";

const owner: AuthenticatedSession = { name: "Owner One", email: "owner@example.com", role: "owner" };

test("completion export contains project images, quotation PDFs, workbook tables, and the completion report", async () => {
  const original = snapshotStore();
  try {
    projects.splice(0, projects.length, {
      id: "project-export",
      name: "Export project",
      site: "Export site",
      client: "Client One",
      engineer: "Engineer One",
      projectManager: "Unassigned",
      status: "Completed",
      progress: 100,
      budget: 1000,
      spent: 0,
      dueDate: "30 Nov 2026",
      image: ""
    });

    activities.splice(0, activities.length, {
      id: "progress-export",
      actor: "Engineer One",
      action: "submitted a progress update",
      project: "Export project",
      time: "Just now",
      kind: "progress",
      stage: "Start",
      description: "Initial site condition",
      attachment: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=",
      createdAt: "2026-11-30T12:00:00.000Z"
    });
    quotations.splice(0, quotations.length, {
      id: "quotation-export",
      project: "Export project",
      title: "Export quotation",
      client: "Client One",
      amount: 1000,
      date: "30 Nov 2026",
      status: "Available",
      attachment: "data:application/pdf;base64,JVBERi0xLjQK"
    });

    const { archive, exportId } = await createProjectCompletionArchive("project-export", owner);
    const zip = await JSZip.loadAsync(archive);
    const imagePath = Object.keys(zip.files).find((path) => path.startsWith("Images/progress/") && !zip.files[path].dir);
    assert.ok(imagePath, "progress photo should be in the archive");
    const quotationPdfPath = Object.keys(zip.files).find((path) => path.startsWith("Documents/quotations/") && !zip.files[path].dir);
    assert.ok(quotationPdfPath, "quotation PDF should be in the archive");
    assert.equal((await zip.file(quotationPdfPath)!.async("nodebuffer")).subarray(0, 5).toString("ascii"), "%PDF-");
    assert.ok(zip.file("Project Data.xlsx"));
    assert.ok(zip.file("Project Completion Report.pdf"));

    const workbookZip = await JSZip.loadAsync(await zip.file("Project Data.xlsx")!.async("nodebuffer"));
    const workbookXml = await workbookZip.file("xl/workbook.xml")!.async("string");
    const progressSheet = await workbookZip.file("xl/worksheets/sheet2.xml")!.async("string");
    const quotationsSheet = await workbookZip.file("xl/worksheets/sheet3.xml")!.async("string");
    assert.match(workbookXml, /name="Progress Updates"/);
    assert.match(workbookXml, /name="Project Summary"/);
    assert.match(progressSheet, /Initial site condition/);
    assert.match(quotationsSheet, /Documents\/quotations\/quotation-export\.pdf/);
    const report = await zip.file("Project Completion Report.pdf")!.async("nodebuffer");
    assert.equal(report.subarray(0, 5).toString("ascii"), "%PDF-");

    projects.splice(0, projects.length);
    await assert.rejects(
      cleanupProjectCompletionArchive("project-export", exportId, owner),
      (error: unknown) => error instanceof ProjectCompletionExportError && error.status === 404
    );
  } finally {
    restoreStoreSnapshot(original);
  }
});

test("cleaning up the completion package marks the project explicitly completed", async () => {
  const original = snapshotStore();
  try {
    projects.splice(0, projects.length, {
      id: "project-finalize",
      name: "Finalize project",
      site: "Finalize site",
      client: "Client One",
      engineer: "Engineer One",
      status: "In progress",
      progress: 100,
      budget: 1000,
      spent: 0,
      dueDate: "30 Nov 2026",
      image: ""
    });

    const { exportId } = await createProjectCompletionArchive("project-finalize", owner);
    await cleanupProjectCompletionArchive("project-finalize", exportId, owner, async () => {});

    assert.equal(projects[0].status, "Completed");
    assert.equal(projects[0].completionConfirmed, true);
  } finally {
    restoreStoreSnapshot(original);
  }
});

test("projects cannot be completed or reopened by directly changing their status", async () => {
  const original = snapshotStore();
  try {
    const project = {
      id: "project-status",
      name: "Project status test",
      site: "Status site",
      client: "Client One",
      engineer: "Unassigned",
      status: "In progress",
      progress: 100,
      budget: 1000,
      spent: 0,
      dueDate: "30 Nov 2026",
      image: ""
    };
    projects.splice(0, projects.length, project);

    const prematureCompletion = await updateProject(project.id, { status: "Completed" });
    assert.equal(prematureCompletion.status, 409);
    assert.equal(project.status, "In progress");

    project.status = "Completed";
    project.completionConfirmed = true;
    const reopening = await updateProject(project.id, { status: "In progress" });
    assert.equal(reopening.status, 409);
    assert.equal(project.status, "Completed");
  } finally {
    restoreStoreSnapshot(original);
  }
});

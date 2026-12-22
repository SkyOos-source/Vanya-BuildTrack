import { randomUUID } from "node:crypto";
import PDFDocument from "pdfkit";
import JSZip from "jszip";
import {
  activities,
  attendance,
  expenseAllocations,
  expenses,
  feedback,
  getProjectEngineers,
  getProjectManagers,
  findOwnerAccount,
  materialAllocations,
  materialRequests,
  materialUsageLogs,
  materials,
  people,
  paymentRequests,
  payments,
  projects,
  quotations,
  recordOwnerAction,
  saveStore,
  siteVisits,
  workRequests,
  type Activity,
  type Project
} from "../../data/store";
import type { AuthenticatedSession } from "../auth/session";
import {
  R2StorageError,
  deleteR2Image,
  downloadProjectImage,
  downloadProjectPdf,
  isR2ProjectAssetUrl
} from "../../object-storage/r2";
import { publishWorkspaceUpdate } from "../../realtime";

type ExportErrorStatus = 403 | 404 | 409 | 502;

export class ProjectCompletionExportError extends Error {
  constructor(public readonly status: ExportErrorStatus, message: string) {
    super(message);
    this.name = "ProjectCompletionExportError";
  }
}

type ImageReference = {
  source: string;
  category: string;
  filename: string;
  description: string;
};

type ExportedImage = ImageReference & {
  archivePath: string;
  bytes: Buffer;
  contentType: string;
  isR2: boolean;
};

type ExportJob = {
  projectId: string;
  projectName: string;
  requesterEmail: string;
  requesterRole: AuthenticatedSession["role"];
  r2ImageUrls: string[];
  r2PdfUrls: string[];
  expiresAt: number;
  cleanupResult?: {
    deletedImages: number;
    preservedSharedImages: number;
    failedImages: number;
    deletedPdfs: number;
    preservedSharedPdfs: number;
    failedPdfs: number;
  };
};

const exportJobs = new Map<string, ExportJob>();
const MAX_PROJECT_EXPORT_IMAGES = 500;
const MAX_PROJECT_EXPORT_PDFS = 100;
const MAX_PROJECT_EXPORT_BYTES = 100 * 1024 * 1024;
const PROJECT_IMAGE_DOWNLOAD_CONCURRENCY = 4;
const EXPORT_JOB_LIFETIME_MS = 15 * 60 * 1000;

type ExportedQuotationPdf = {
  source: string;
  quotationId: string;
  archivePath: string;
  bytes: Buffer;
  isR2: boolean;
};

function safeFilename(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "project";
}

function imageExtension(source: string) {
  const dataType = /^data:image\/(jpeg|png|webp);/i.exec(source)?.[1]?.toLowerCase();
  if (dataType) return dataType === "jpeg" ? "jpg" : dataType;
  try {
    const extension = new URL(source).pathname.split(".").pop()?.toLowerCase();
    return extension && ["jpg", "jpeg", "png", "webp"].includes(extension)
      ? extension === "jpeg" ? "jpg" : extension
      : "jpg";
  } catch {
    return "jpg";
  }
}

function collectImageReferences(projectName?: string): ImageReference[] {
  const references: ImageReference[] = [];
  const add = (source: unknown, category: string, filename: string, description: string) => {
    if (typeof source !== "string" || (!source.startsWith("data:image/") && !/^https:\/\//i.test(source))) return;
    references.push({ source, category, filename: `${safeFilename(filename)}.${imageExtension(source)}`, description });
  };
  const addMany = (sources: string[] | undefined, category: string, filename: string, description: string) => {
    sources?.forEach((source, index) => add(source, category, `${filename}-${index + 1}`, description));
  };

  for (const project of projects.filter((item) => !projectName || item.name === projectName)) {
    add(project.image, "project", `${project.id}-cover`, "Project cover");
  }
  for (const activity of activities.filter((item) => item.kind === "progress" && (!projectName || item.project === projectName))) {
    addMany(activity.attachments, "progress", activity.id, `Progress photo · ${activity.description ?? activity.action}`);
    add(activity.attachment, "progress", `${activity.id}-legacy`, `Progress photo · ${activity.description ?? activity.action}`);
  }
  for (const expense of expenses.filter((item) => !projectName || item.project === projectName)) {
    addMany(expense.attachments, "expenses", `${expense.id}-attachment`, `Expense attachment · ${expense.description}`);
    add(expense.attachment, "expenses", `${expense.id}-attachment`, `Expense attachment · ${expense.description}`);
    add(expense.approvalReceipt, "expenses", `${expense.id}-payment-proof`, `Expense payment proof · ${expense.description}`);
  }
  for (const allocation of expenseAllocations.filter((item) => !projectName || item.project === projectName)) {
    add(allocation.receipt, "expense-allocations", `${allocation.id}-receipt`, `Expense allocation receipt · ${allocation.engineer}`);
  }
  for (const payment of payments.filter((item) => !projectName || item.project === projectName)) {
    add(payment.proofImage, "payments", `${payment.id}-proof`, `Payment proof · ${payment.recordedBy}`);
  }
  for (const visit of siteVisits.filter((item) => !projectName || item.project === projectName)) {
    add(visit.checkIn?.image, "site-visits", `${visit.id}-check-in`, `Site visit check-in · ${visit.engineer}`);
    add(visit.checkOut?.image, "site-visits", `${visit.id}-check-out`, `Site visit check-out · ${visit.engineer}`);
  }
  for (const record of attendance.filter((item) => !projectName || item.project === projectName)) {
    add(record.checkIn?.image, "attendance", `${record.id}-check-in`, `Attendance check-in · ${record.engineer}`);
    add(record.checkOut?.image, "attendance", `${record.id}-check-out`, `Attendance check-out · ${record.engineer}`);
  }
  for (const request of workRequests.filter((item) => !projectName || item.project === projectName)) {
    addMany(request.photos, "work-requests", request.id, `Work request photo · ${request.id}`);
  }
  return references;
}

function collectQuotationPdfReferences(projectName?: string) {
  return quotations
    .filter((quotation) => !projectName || quotation.project === projectName)
    .flatMap((quotation) => typeof quotation.attachment === "string" && quotation.attachment
      ? [{ source: quotation.attachment, quotationId: quotation.id }]
      : []);
}

function columnName(index: number) {
  let value = index;
  let name = "";
  while (value > 0) {
    const remainder = (value - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    value = Math.floor((value - 1) / 26);
  }
  return name;
}

type WorkbookSheet = { name: string; headers: string[]; rows: Array<Array<string | number>> };

function addTableSheet(workbook: WorkbookSheet[], name: string, headers: string[], rows: Array<Array<string | number>>) {
  workbook.push({ name, headers, rows });
}

function escapeXml(value: string) {
  return value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function makeWorksheetXml(sheet: WorkbookSheet) {
  const rows = [sheet.headers, ...sheet.rows].map((values, rowIndex) => {
    const rowNumber = rowIndex + 1;
    const cells = values.map((value, columnIndex) => {
      const reference = `${columnName(columnIndex + 1)}${rowNumber}`;
      if (typeof value === "number" && Number.isFinite(value)) {
        const summaryCurrency = sheet.name === "Project Summary" && rowIndex > 0 &&
          /quotation total|payments received|logged expenses/i.test(String(sheet.rows[rowIndex - 1]?.[0] ?? ""));
        const currency = rowIndex > 0 && (/amount|budget|spent|quotation|total/i.test(sheet.headers[columnIndex]) || summaryCurrency);
        const style = currency ? rowIndex % 2 === 0 ? 4 : 3 : rowIndex > 0 && rowIndex % 2 === 0 ? 2 : 0;
        return `<c r="${reference}" s="${style}" t="n"><v>${value}</v></c>`;
      }
      const text = value === undefined || value === null ? "" : String(value);
      const style = rowIndex === 0 ? 1 : rowIndex % 2 === 0 ? 2 : 0;
      return `<c r="${reference}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`;
    }).join("");
    return `<row r="${rowNumber}"${rowIndex === 0 ? ' ht="24" customHeight="1"' : ""}>${cells}</row>`;
  }).join("");
  const columns = sheet.headers.map((header, index) =>
    `<col min="${index + 1}" max="${index + 1}" width="${Math.min(Math.max(header.length + 4, 14), 36)}" customWidth="1"/>`
  ).join("");
  const lastRow = sheet.rows.length + 1;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="18"/><cols>${columns}</cols><sheetData>${rows}</sheetData><autoFilter ref="A1:${columnName(sheet.headers.length)}${lastRow}"/></worksheet>`;
}

async function makeWorkbookBuffer(sheets: WorkbookSheet[]) {
  const zip = new JSZip();
  const contentTypes = sheets.map((_, index) =>
    `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
  ).join("");
  const workbookSheets = sheets.map((sheet, index) =>
    `<sheet name="${escapeXml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`
  ).join("");
  const workbookRelationships = sheets.map((_, index) =>
    `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`
  ).join("");
  zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${contentTypes}</Types>`);
  zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file("xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${workbookSheets}</sheets></workbook>`);
  zip.file("xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${workbookRelationships}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  zip.file("xl/styles.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;₹&quot;#,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF284B63"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF2F6F8"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="0" fillId="3" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`);
  sheets.forEach((sheet, index) => zip.file(`xl/worksheets/sheet${index + 1}.xml`, makeWorksheetXml(sheet)));
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 6 } });
}

function imagePathsBySource(images: ExportedImage[]) {
  const paths = new Map<string, string[]>();
  for (const image of images) {
    const current = paths.get(image.source) ?? [];
    current.push(image.archivePath);
    paths.set(image.source, current);
  }
  return paths;
}

function makeWorkbook(
  project: Project,
  images: ExportedImage[],
  quotationPdfs: ExportedQuotationPdf[],
  reportId: string,
  generatedAt: Date,
  preparedFor: string
) {
  const workbook: WorkbookSheet[] = [];
  const imagePaths = imagePathsBySource(images);
  const quotationPdfPaths = new Map(quotationPdfs.map((pdf) => [pdf.source, pdf.archivePath]));
  const pathsFor = (sources: Array<string | undefined>) =>
    sources.filter((source): source is string => Boolean(source)).flatMap((source) => imagePaths.get(source) ?? []).join("\n");

  const projectActivities = activities.filter((item) => item.project === project.name && item.kind === "progress");
  const projectQuotes = quotations.filter((item) => item.project === project.name);
  const projectPayments = payments.filter((item) => item.project === project.name);
  const projectExpenses = expenses.filter((item) => item.project === project.name);
  const projectVisits = siteVisits.filter((item) => item.project === project.name);
  const projectAttendance = attendance.filter((item) => item.project === project.name);
  const projectRequests = workRequests.filter((item) => item.project === project.name);
  const projectPaymentRequests = paymentRequests.filter((item) => item.project === project.name);
  const projectMaterials = materials.filter((item) => item.project === project.name);
  const projectMaterialAllocations = materialAllocations.filter((item) => item.project === project.name);
  const projectMaterialRequests = materialRequests.filter((item) => item.project === project.name);
  const projectMaterialUsage = materialUsageLogs.filter((item) => item.project === project.name);
  const projectFeedback = feedback.filter((item) => item.project === project.name);
  const projectExpenseAllocations = expenseAllocations.filter((item) => item.project === project.name);
  const completedExpenses = projectExpenses.filter((item) => item.entryType === "log" || (!item.entryType && item.status === "Logged"));
  const projectTotal = (rows: Array<{ amount: number }>) => rows.reduce((total, item) => total + item.amount, 0);

  addTableSheet(workbook, "Project Summary", ["Field", "Value"], [
    ["Report ID", reportId],
    ["Generated", generatedAt.toISOString()],
    ["Report prepared for", preparedFor],
    ["Project", project.name],
    ["Project ID", project.id],
    ["Site", project.site],
    ["Client", project.client],
    ["Status", project.status],
    ["Completion", `${project.progress}%`],
    ["Due date", project.dueDate],
    ["Site engineers", getProjectEngineers(project).join(", ") || "Not assigned"],
    ["Project managers", getProjectManagers(project).join(", ") || "Not assigned"],
    ["Quotation total", projectTotal(projectQuotes)],
    ["Payments received", projectTotal(projectPayments)],
    ["Logged expenses", projectTotal(completedExpenses)],
    ["Progress updates", projectActivities.length],
    ["Site visits", projectVisits.length],
    ["Attendance records", projectAttendance.length],
    ["Work requests", projectRequests.length]
  ]);
  addTableSheet(workbook, "Progress Updates", ["ID", "Date", "Stage", "Description", "Completion summary", "Actor", "Action", "Photo files"], projectActivities.map((item) => [
    item.id, item.createdAt ?? item.time, item.stage ?? "", item.description ?? "", item.completionSummary ?? "", item.actor, item.action,
    pathsFor([...(item.attachments ?? []), item.attachment])
  ]));
  addTableSheet(workbook, "Quotations", ["ID", "Title", "Date", "Client", "Amount", "Status", "PDF file"], projectQuotes.map((item) => [
    item.id, item.title, item.date, item.client, item.amount, item.status,
    item.attachment ? quotationPdfPaths.get(item.attachment) ?? "Not included" : ""
  ]));
  addTableSheet(workbook, "Payments", ["ID", "Date", "Amount", "Method", "Recorded by", "Role", "Note", "Proof image"], projectPayments.map((item) => [
    item.id, item.date, item.amount, item.method, item.recordedBy, item.recordedByRole, item.note ?? "", pathsFor([item.proofImage])
  ]));
  addTableSheet(workbook, "Payment Requests", ["ID", "Requested at", "Amount", "Requested by", "Due date", "Status", "Note", "Paid payment ID"], projectPaymentRequests.map((item) => [
    item.id, item.requestedAt, item.amount, item.requestedBy, item.dueDate ?? "", item.status, item.note ?? "", item.paidPaymentId ?? ""
  ]));
  addTableSheet(workbook, "Expenses", ["ID", "Date", "Category", "Description", "Amount", "Status", "Submitted by", "Attachments"], projectExpenses.map((item) => [
    item.id, item.date, item.category, item.description, item.amount, item.status, item.submittedBy,
    pathsFor([...(item.attachments ?? []), item.attachment, item.approvalReceipt])
  ]));
  addTableSheet(workbook, "Expense Allocations", ["ID", "Assigned at", "Assignee", "Role", "Amount", "Assigned by", "Receipt"], projectExpenseAllocations.map((item) => [
    item.id, item.assignedAt, item.engineer, item.assigneeRole ?? "Site Engineer", item.amount, item.assignedBy, pathsFor([item.receipt])
  ]));
  addTableSheet(workbook, "Site Visits", ["ID", "Date", "Engineer", "Status", "Purpose", "Check-in", "Check-out"], projectVisits.map((item) => [
    item.id, item.date, item.engineer, item.status, item.purpose ?? "",
    pathsFor([item.checkIn?.image]), pathsFor([item.checkOut?.image])
  ]));
  addTableSheet(workbook, "Attendance", ["ID", "Date", "Engineer", "Shift", "Status", "Evidence", "Check-in photo", "Check-out photo"], projectAttendance.map((item) => [
    item.id, item.date ?? "", item.engineer, item.shift, item.status, item.evidence,
    pathsFor([item.checkIn?.image]), pathsFor([item.checkOut?.image])
  ]));
  addTableSheet(workbook, "Materials", ["ID", "Material", "Category", "Received", "Used", "Stock", "Last updated", "Submitted by"], projectMaterials.map((item) => [
    item.id, item.material, item.category ?? "", item.received, item.used, item.stock, item.lastUpdated, item.submittedBy ?? ""
  ]));
  addTableSheet(workbook, "Material Allocations", ["ID", "Material", "Engineer", "Quantity", "Unit", "Used quantity", "Assigned at", "Assigned by"], projectMaterialAllocations.map((item) => [
    item.id, item.material, item.engineer, item.quantity, item.unit, item.usedQuantity, item.assignedAt, item.assignedBy
  ]));
  addTableSheet(workbook, "Material Requests", ["ID", "Material", "Quantity", "Requested by", "Requested at", "Status", "Note", "Reviewed by"], projectMaterialRequests.map((item) => [
    item.id, item.material, item.quantity, item.requestedBy, item.requestedAt, item.status, item.note ?? "", item.reviewedBy ?? ""
  ]));
  addTableSheet(workbook, "Material Usage", ["ID", "Material", "Quantity", "Unit", "Engineer", "Logged at", "Note"], projectMaterialUsage.map((item) => [
    item.id, item.material, item.quantity, item.unit, item.engineer, item.loggedAt, item.note ?? ""
  ]));
  addTableSheet(workbook, "Work Requests", ["ID", "Requested at", "Requested by", "Description", "Status", "Reviewed by", "Photo files"], projectRequests.map((item) => [
    item.id, item.requestedAt, item.requestedBy, item.description, item.status, item.reviewedBy ?? "", pathsFor(item.photos)
  ]));
  addTableSheet(workbook, "Feedback", ["ID", "Date", "Client", "Rating", "Comment"], projectFeedback.map((item) => [
    item.id, item.date, item.client, item.rating, item.comment
  ]));
  addTableSheet(workbook, "Image Files", ["Archive path", "Description"], images.map((image) => [image.archivePath, image.description]));
  addTableSheet(workbook, "Quotation PDFs", ["Quotation ID", "Archive path"], quotationPdfs.map((pdf) => [pdf.quotationId, pdf.archivePath]));
  return makeWorkbookBuffer(workbook);
}

function makeCompletionReport(project: Project, reportId: string, generatedAt: Date, images: ExportedImage[], preparedFor: string) {
  const document = new PDFDocument({ size: "A4", margin: 48, bufferPages: true });
  const chunks: Buffer[] = [];
  const output = new Promise<Buffer>((resolve, reject) => {
    document.on("data", (chunk: Buffer) => chunks.push(chunk));
    document.on("end", () => resolve(Buffer.concat(chunks)));
    document.on("error", reject);
  });
  const projectActivities = activities
    .filter((item) => item.project === project.name && item.kind === "progress")
    .sort((left, right) => (left.createdAt ? Date.parse(left.createdAt) : 0) - (right.createdAt ? Date.parse(right.createdAt) : 0));
  const updatesWithPhotos = projectActivities.filter((item) => item.attachments?.length || item.attachment);
  const startingUpdate = updatesWithPhotos.find((item) => item.stage === "Start") ?? updatesWithPhotos[0];
  const completionUpdate = [...updatesWithPhotos].reverse().find((item) => item.stage === "Completion") ?? updatesWithPhotos[updatesWithPhotos.length - 1];
  const summaryUpdate = [...projectActivities].reverse().find((item) => item.completionSummary) ??
    [...projectActivities].reverse().find((item) => item.stage === "Completion") ?? projectActivities[projectActivities.length - 1];
  const paths = imagePathsBySource(images);
  const byPath = new Map(images.map((image) => [image.archivePath, image]));
  const listPhotos = (update?: Activity) => (update
    ? update.attachments?.length ? update.attachments : update.attachment ? [update.attachment] : []
    : []);

  document.fillColor("#284b63").font("Helvetica-Bold").fontSize(21).text("Vanya BuildTrack");
  document.fillColor("#4a4948").fontSize(15).text("Project completion report", { continued: false });
  document.moveDown(0.5).font("Helvetica").fontSize(9).fillColor("#777777")
    .text(`Report ID: ${reportId}    Generated: ${generatedAt.toLocaleString()}`);
  document.moveDown().font("Helvetica-Bold").fontSize(16).fillColor("#222222").text(project.name);
  document.moveDown(0.8);

  const detailRows: Array<[string, string]> = [
    ["Site", project.site],
    ["Client", project.client],
    ["Report prepared for", preparedFor],
    ["Site engineers", getProjectEngineers(project).join(", ") || "Not assigned"],
    ["Project managers", getProjectManagers(project).join(", ") || "Not assigned"],
    ["Completion status", `Completed · ${project.progress}%`],
    ["Started", startingUpdate?.createdAt ? new Date(startingUpdate.createdAt).toLocaleDateString() : "Date not recorded"],
    ["Completed", completionUpdate?.createdAt ? new Date(completionUpdate.createdAt).toLocaleDateString() : "Date not recorded"],
    ["Due date", project.dueDate || "Not recorded"]
  ];
  document.font("Helvetica-Bold").fontSize(11).fillColor("#284b63").text("PROJECT OVERVIEW");
  document.moveDown(0.35);
  for (const [label, value] of detailRows) {
    document.font("Helvetica-Bold").fontSize(9).fillColor("#555555").text(label, { continued: true, width: 140 });
    document.font("Helvetica").fillColor("#222222").text(value || "Not recorded");
    document.moveDown(0.2);
  }
  document.moveDown(0.5).font("Helvetica-Bold").fontSize(11).fillColor("#284b63").text("COMPLETION SUMMARY");
  document.moveDown(0.35).font("Helvetica").fontSize(10).fillColor("#333333")
    .text(summaryUpdate?.completionSummary || summaryUpdate?.description || "No completion summary was provided.", { lineGap: 3 });
  if (summaryUpdate) {
    document.moveDown(0.25).fontSize(8).fillColor("#777777").text(
      `${summaryUpdate.stage === "Completion" ? "Completion update" : "Latest progress update"} · ${summaryUpdate.createdAt ? new Date(summaryUpdate.createdAt).toLocaleDateString() : "Date not recorded"} · ${summaryUpdate.actor}`
    );
  }

  for (const [title, update] of [["Starting site condition", startingUpdate], ["Completed site condition", completionUpdate]] as const) {
    if (!update) continue;
    document.addPage();
    document.font("Helvetica-Bold").fontSize(14).fillColor("#284b63").text(title);
    document.moveDown(0.4).font("Helvetica").fontSize(9).fillColor("#555555")
      .text(`${update.createdAt ? new Date(update.createdAt).toLocaleDateString() : "Date not recorded"} · ${update.actor}`);
    const photoSources = listPhotos(update);
    if (!photoSources.length) {
      document.moveDown().text("No site photo was uploaded for this stage.");
      continue;
    }
    for (const source of photoSources) {
      const archivePath = paths.get(source)?.[0];
      const image = archivePath ? byPath.get(archivePath) : undefined;
      if (!image || !["image/jpeg", "image/png"].includes(image.contentType)) continue;
      if (document.y > 490) document.addPage();
      const y = document.y + 8;
      document.image(image.bytes, 58, y, { fit: [480, 330], align: "center", valign: "center" });
      document.y = y + 345;
    }
    if (photoSources.every((source) => {
      const path = paths.get(source)?.[0];
      const image = path ? byPath.get(path) : undefined;
      return !image || !["image/jpeg", "image/png"].includes(image.contentType);
    })) {
      document.moveDown().text("Photos are included in the Images folder in this export.");
    }
  }
  document.end();
  return output;
}

function clearProjectImageReference(projectName: string, source: string) {
  for (const project of projects.filter((item) => item.name === projectName)) {
    if (project.image === source) project.image = "";
  }
  for (const activity of activities.filter((item) => item.project === projectName && item.kind === "progress")) {
    if (activity.attachment === source) delete activity.attachment;
    if (activity.attachments) {
      activity.attachments = activity.attachments.filter((item) => item !== source);
      if (!activity.attachments.length) delete activity.attachments;
    }
  }
  for (const expense of expenses.filter((item) => item.project === projectName)) {
    if (expense.attachment === source) delete expense.attachment;
    if (expense.approvalReceipt === source) delete expense.approvalReceipt;
    if (expense.attachments) {
      expense.attachments = expense.attachments.filter((item) => item !== source);
      if (!expense.attachments.length) delete expense.attachments;
    }
  }
  for (const allocation of expenseAllocations.filter((item) => item.project === projectName)) {
    if (allocation.receipt === source) delete allocation.receipt;
  }
  for (const payment of payments.filter((item) => item.project === projectName)) {
    if (payment.proofImage === source) delete payment.proofImage;
  }
  for (const visit of siteVisits.filter((item) => item.project === projectName)) {
    if (visit.checkIn?.image === source) visit.checkIn.image = "";
    if (visit.checkOut?.image === source) visit.checkOut.image = "";
  }
  for (const record of attendance.filter((item) => item.project === projectName)) {
    if (record.checkIn?.image === source) record.checkIn.image = "";
    if (record.checkOut?.image === source) record.checkOut.image = "";
  }
  for (const request of workRequests.filter((item) => item.project === projectName)) {
    request.photos = request.photos.filter((item) => item !== source);
  }
}

function clearProjectQuotationPdfReference(projectName: string, source: string) {
  for (const quotation of quotations.filter((item) => item.project === projectName && item.attachment === source)) {
    delete quotation.attachment;
  }
}

function projectReferenceCount(projectName: string, source: string) {
  return collectImageReferences(projectName).filter((reference) => reference.source === source).length;
}

function pruneExpiredJobs() {
  const now = Date.now();
  for (const [id, job] of exportJobs) {
    if (job.expiresAt <= now) exportJobs.delete(id);
  }
}

function assertProjectManagerAssignment(project: Project, session: AuthenticatedSession) {
  if (session.role === "project_manager") {
    const assignedByProject = getProjectManagers(project).some((name) => name.toLowerCase() === session.name.toLowerCase());
    const manager = people.find((person) => person.role === "Project Manager" && person.email.toLowerCase() === session.email.toLowerCase());
    const assignedByLegacyProfile = !Array.isArray(project.projectManagers) &&
      typeof manager?.project === "string" && manager.project.toLowerCase() === project.name.toLowerCase();
    if (!assignedByProject && !assignedByLegacyProfile) {
      throw new ProjectCompletionExportError(403, "You can only complete projects assigned to you.");
    }
  }
  if (session.role !== "owner" && session.role !== "project_manager") {
    throw new ProjectCompletionExportError(403, "Owner or project manager access is required.");
  }
}

export async function createProjectCompletionArchive(projectId: string, session: AuthenticatedSession) {
  const project = projects.find((item) => item.id === projectId);
  if (!project) throw new ProjectCompletionExportError(404, "Project not found.");
  assertProjectManagerAssignment(project, session);
  if (project.progress < 100) throw new ProjectCompletionExportError(409, "A project must reach 100% before it can be completed.");

  const references = collectImageReferences(project.name);
  if (references.length > MAX_PROJECT_EXPORT_IMAGES) {
    throw new ProjectCompletionExportError(409, "This project has too many images for one completion package.");
  }
  const quotationPdfReferences = [...new Map(
    collectQuotationPdfReferences(project.name).map((reference) => [reference.source, reference])
  ).values()];
  if (quotationPdfReferences.length > MAX_PROJECT_EXPORT_PDFS) {
    throw new ProjectCompletionExportError(409, "This project has too many quotation PDFs for one completion package.");
  }
  const uniqueReferences = [...new Map(references.map((reference) => [reference.source, reference])).values()];
  const downloadedImages: ExportedImage[] = [];
  const quotationPdfs: ExportedQuotationPdf[] = [];
  let totalImageBytes = 0;
  try {
    for (let offset = 0; offset < uniqueReferences.length; offset += PROJECT_IMAGE_DOWNLOAD_CONCURRENCY) {
      const batch = await Promise.allSettled(uniqueReferences.slice(offset, offset + PROJECT_IMAGE_DOWNLOAD_CONCURRENCY).map(async (reference) => {
        if (/^https:\/\//i.test(reference.source) && !isR2ProjectAssetUrl(reference.source)) {
          if (reference.category === "progress") {
            throw new R2StorageError("A progress photo is outside the configured R2 bucket and cannot be included safely.");
          }
          return undefined;
        }
        const downloaded = await downloadProjectImage(reference.source);
        const extension = downloaded.contentType === "image/jpeg" ? "jpg"
          : downloaded.contentType === "image/png" ? "png" : "webp";
        return {
          ...reference,
          archivePath: `Images/${reference.category}/${reference.filename.replace(/\.[^.]+$/, `.${extension}`)}`,
          ...downloaded
        };
      }));
      for (const result of batch) {
        if (result.status === "rejected") throw result.reason;
        if (!result.value) continue;
        totalImageBytes += result.value.bytes.length;
        if (totalImageBytes > MAX_PROJECT_EXPORT_BYTES) {
          throw new R2StorageError("Project images exceed the completion package size limit.");
        }
        downloadedImages.push(result.value);
      }
    }
    for (let offset = 0; offset < quotationPdfReferences.length; offset += PROJECT_IMAGE_DOWNLOAD_CONCURRENCY) {
      const batch = await Promise.allSettled(quotationPdfReferences.slice(offset, offset + PROJECT_IMAGE_DOWNLOAD_CONCURRENCY).map(async (reference) => {
        if (/^https:\/\//i.test(reference.source) && !isR2ProjectAssetUrl(reference.source)) {
          throw new R2StorageError("A quotation PDF is outside the configured R2 bucket and cannot be included safely.");
        }
        const downloaded = await downloadProjectPdf(reference.source);
        return {
          ...reference,
          archivePath: `Documents/quotations/${safeFilename(reference.quotationId)}.pdf`,
          ...downloaded
        };
      }));
      for (const result of batch) {
        if (result.status === "rejected") throw result.reason;
        totalImageBytes += result.value.bytes.length;
        if (totalImageBytes > MAX_PROJECT_EXPORT_BYTES) {
          throw new R2StorageError("Project images and quotation PDFs exceed the completion package size limit.");
        }
        quotationPdfs.push(result.value);
      }
    }
  } catch (error) {
    throw new ProjectCompletionExportError(502, error instanceof Error ? error.message : "Project files could not be collected.");
  }

  const generatedAt = new Date();
  const reportId = `VBT-${project.id}-${generatedAt.getTime().toString(36).toUpperCase()}`;
  let workbookBuffer: Buffer;
  let reportBuffer: Buffer;
  try {
    workbookBuffer = await makeWorkbook(project, downloadedImages, quotationPdfs, reportId, generatedAt, session.name);
    reportBuffer = await makeCompletionReport(project, reportId, generatedAt, downloadedImages, session.name);
  } catch (error) {
    throw new ProjectCompletionExportError(502, error instanceof Error ? error.message : "Project reports could not be generated.");
  }

  const zip = new JSZip();
  for (const image of downloadedImages) zip.file(image.archivePath, image.bytes);
  for (const pdf of quotationPdfs) zip.file(pdf.archivePath, pdf.bytes);
  zip.file("Project Data.xlsx", workbookBuffer);
  zip.file("Project Completion Report.pdf", reportBuffer);
  let archive: Buffer;
  try {
    archive = await zip.generateAsync({ type: "nodebuffer", compression: "STORE" });
  } catch (error) {
    throw new ProjectCompletionExportError(502, error instanceof Error ? error.message : "The completion package could not be generated.");
  }

  pruneExpiredJobs();
  const exportId = randomUUID();
  exportJobs.set(exportId, {
    projectId,
    projectName: project.name,
    requesterEmail: session.email.toLowerCase(),
    requesterRole: session.role,
    r2ImageUrls: [...new Set(downloadedImages.filter((image) => image.isR2).map((image) => image.source))],
    r2PdfUrls: [...new Set(quotationPdfs.filter((pdf) => pdf.isR2).map((pdf) => pdf.source))],
    expiresAt: Date.now() + EXPORT_JOB_LIFETIME_MS
  });
  return { archive, exportId, filename: `${safeFilename(project.name)}-completion-package.zip` };
}

export async function cleanupProjectCompletionArchive(
  projectId: string,
  exportId: string,
  session: AuthenticatedSession,
  persistStore: typeof saveStore = saveStore
) {
  pruneExpiredJobs();
  const job = exportJobs.get(exportId);
  if (!job || job.projectId !== projectId || job.requesterEmail !== session.email.toLowerCase() ||
    job.requesterRole !== session.role) {
    throw new ProjectCompletionExportError(404, "The completion export is no longer available for cleanup.");
  }
  if (job.cleanupResult) return job.cleanupResult;
  const project = projects.find((item) => item.id === job.projectId);
  if (!project) throw new ProjectCompletionExportError(404, "Project not found.");
  assertProjectManagerAssignment(project, session);

  const imagesToDelete: string[] = [];
  const pdfsToDelete: string[] = [];
  let preservedSharedImages = 0;
  let preservedSharedPdfs = 0;
  let changedReferences = false;
  for (const source of job.r2ImageUrls) {
    const referenceCount = projectReferenceCount(job.projectName, source);
    const allReferenceCount = collectImageReferences().filter((reference) => reference.source === source).length;
    const isShared = allReferenceCount > referenceCount;
    if (isShared) preservedSharedImages += 1;
    else imagesToDelete.push(source);
    if (referenceCount > 0) {
      clearProjectImageReference(job.projectName, source);
      changedReferences = true;
    }
  }
  for (const source of job.r2PdfUrls) {
    const referenceCount = collectQuotationPdfReferences(job.projectName).filter((reference) => reference.source === source).length;
    const allReferenceCount = collectQuotationPdfReferences().filter((reference) => reference.source === source).length;
    if (allReferenceCount > referenceCount) preservedSharedPdfs += 1;
    else pdfsToDelete.push(source);
    if (referenceCount > 0) {
      clearProjectQuotationPdfReference(job.projectName, source);
      changedReferences = true;
    }
  }
  const owner = session.role === "owner" ? findOwnerAccount(session.email) : undefined;
  if (owner) recordOwnerAction(owner, "Completed project and removed image and quotation PDF files", "Project", job.projectId);
  if (changedReferences || owner) await persistStore();
  if (changedReferences) {
    for (const resource of ["progress", "expenses", "payments", "attendance", "workRequests", "quotations"] as const) {
      publishWorkspaceUpdate({ resource, project: job.projectName });
    }
  }

  let deletedImages = 0;
  const failedImages: string[] = [];
  for (const source of imagesToDelete) {
    try {
      await deleteR2Image(source);
      deletedImages += 1;
    } catch (error) {
      console.error("Unable to remove exported project image from R2:", error);
      failedImages.push(source);
    }
  }
  let deletedPdfs = 0;
  const failedPdfs: string[] = [];
  for (const source of pdfsToDelete) {
    try {
      await deleteR2Image(source);
      deletedPdfs += 1;
    } catch (error) {
      console.error("Unable to remove exported quotation PDF from R2:", error);
      failedPdfs.push(source);
    }
  }
  const cleanupResult = {
    deletedImages,
    preservedSharedImages,
    failedImages: failedImages.length,
    deletedPdfs,
    preservedSharedPdfs,
    failedPdfs: failedPdfs.length
  };
  if (!failedImages.length && !failedPdfs.length) {
    const previousStatus = project.status;
    const previousCompletionConfirmed = project.completionConfirmed;
    project.status = "Completed";
    project.completionConfirmed = true;
    try {
      await persistStore();
    } catch (error) {
      project.status = previousStatus;
      if (previousCompletionConfirmed === undefined) delete project.completionConfirmed;
      else project.completionConfirmed = previousCompletionConfirmed;
      throw error;
    }
    publishWorkspaceUpdate({ resource: "progress", project: project.name });
    job.cleanupResult = cleanupResult;
  }
  return cleanupResult;
}

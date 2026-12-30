import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { Activity, Attendance, AttendanceLeaveRequest, AttendanceProof, AttendanceRegularizationRequest, DashboardData, Expense, ExpenseAllocation, MaterialAllocation, MaterialRequest, OwnerAuditLog, Payment, PaymentRequest, Project, Quote, RecordModalType, Role, SiteVisit, SiteVisitProof, Person } from "./types";
import { apiFetch } from "./api";
import { buildWorkProgressQuery, filterAssignedProgressUpdates } from "./progress-query";
import { compressImageFile, formatCalendarDate, formatCurrency, initials, isLoggedExpense, toDateInputValue, withRetryGuidance } from "./utils";
import { DateInput, ExpenseRows, ImageAttachments, ProjectCards, StatusBadge } from "./components";
import { AttendancePage } from "./attendance-page";
import { ProjectDetails } from "./project-details";
import { QuotationPdfPreview } from "./quotation-pdf-preview";
import { SiteVisitsPage, type SiteVisitAction } from "./site-visits-page";
import { PalettePicker } from "./palette";
import { WorkRequestsPage } from "./work-requests-page";
import { ReportsPage } from "./reports-page";
import { getProjectEngineers, sameAssignmentName } from "./project-assignments";
import { RecordPagination, useResponsivePageSize } from "./pagination";

type FeaturePageBaseProps = { page: string; role: Role; currentUser: string; currentUserEmail: string; data: DashboardData; projects: Project[]; search: string; setSearch: (value: string) => void; filter: string; setFilter: (value: string) => void; onCreate: (modal: RecordModalType | null, project?: Project, paymentRequest?: PaymentRequest) => void; onEditProject?: (project: Project) => void; onCreatePerson: (role: "Site Engineer" | "Client" | "Project Manager") => void; onAttendanceSubmit: (action: "check-in" | "check-out", date: string, proof: AttendanceProof) => Promise<void>; onAttendanceRegularize: (record: Attendance, capturedAt: string, reason: string) => Promise<void>; onAttendanceRequestReview: (requestId: string, decision: "Approved" | "Declined") => Promise<AttendanceRegularizationRequest>; onAttendanceLeaveReview: (requestId: string, decision: "Approved" | "Declined") => Promise<{ request: AttendanceLeaveRequest; record?: Attendance }>; onExpenseStatus: (expense: Expense, status: "Approved" | "Declined" | "Paid", receipt?: string, paymentMethod?: "Cash" | "Online") => Promise<boolean>; onExpenseEdit: (expense: Expense, changes: { project: string; description: string; amount: number; date?: string; attachments?: string[] }) => Promise<boolean>; onPaymentEdit: (payment: Payment, changes: { project: string; amount: number; method: "Cash" | "Online"; note: string; date: string; proofImage?: string }) => Promise<boolean>; onPaymentRequestEdit: (request: PaymentRequest, changes: { project: string; amount: number; dueDate: string; note: string }) => Promise<boolean>; onExpenseAllocationEdit: (allocation: ExpenseAllocation, changes: { assignee: string; assigneeRole: "Site Engineer" | "Project Manager"; project: string; amount: number; date: string; paymentMethod: "Cash" | "Online"; receipt?: string }) => Promise<boolean>; onMaterialAllocationEdit: (allocation: MaterialAllocation, changes: { material: string; project: string; quantity: number }) => Promise<boolean>; onMaterialRequestStatus: (request: MaterialRequest, status: "Approved" | "Declined", stockAction?: boolean | "record") => void; onMaterialRequestEdit: (request: MaterialRequest, changes: { material: string; project: string; quantity: string; note: string }) => Promise<boolean>; onMaterialUsageEdit: (log: DashboardData["materialUsageLogs"][number], changes: { quantity: number; note: string }) => Promise<boolean>; onVisitStatus: (visit: SiteVisit, action: SiteVisitAction, proof: SiteVisitProof) => Promise<void>; onVisitCheckIn: (project: string, site: string, createProject: boolean, proof: SiteVisitProof) => Promise<void>; onUpdatePerson: (person: Person, event: FormEvent<HTMLFormElement>) => Promise<boolean>; onRemovePerson: (person: Person) => void; onUnassignEngineerProject: (engineer: Person, project: Project) => Promise<void>; onUnassignClientProject: (client: Person, project: Project) => Promise<void>; onToast: (message: string) => void; onFeedback: (event: FormEvent<HTMLFormElement>) => Promise<void>; workRequestsRefresh: number };
export type FeaturePageProps = FeaturePageBaseProps & {
  onProgressEdit: (activity: Activity, changes: { description: string; stage: "Start" | "Progress" | "Completion"; completionSummary: string; progress?: number | ""; attachments?: string[] }) => Promise<Activity | null>;
  onProgressDelete: (activity: Activity) => Promise<boolean>;
};

function localDateKey(value?: string) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function formatAllocationTimestamp(allocation: ExpenseAllocation) {
  return allocation.createdAt
    ? new Date(allocation.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
    : allocation.assignedAt;
}

function progressPhotoDownloadName(item: Activity, photoIndex: number) {
  const project = item.project.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "project";
  const imageType = item.attachment?.match(/^data:image\/(jpeg|png|webp);/i)?.[1];
  const urlExtension = item.attachment?.split(/[?#]/, 1)[0].split(".").pop()?.toLowerCase();
  const extension = imageType === "jpeg" ? "jpg"
    : imageType ?? (urlExtension && ["jpg", "jpeg", "png", "webp"].includes(urlExtension) ? urlExtension : "jpg");
  return `${project}-progress-photo-${photoIndex + 1}.${extension}`;
}

function isAssignedToEngineer(project: Project, engineer: Person) {
  return getProjectEngineers(project).some((name) =>
    sameAssignmentName(name, engineer.name) || sameAssignmentName(name, engineer.email)
  );
}

function isAssignedToClient(project: Project, client: Person) {
  return sameAssignmentName(project.client, client.name) || sameAssignmentName(project.name, client.project);
}

export function FeaturePage({ page, role, currentUser, currentUserEmail, data, projects, search, setSearch, filter, setFilter, onCreate, onEditProject, onCreatePerson, onAttendanceSubmit, onAttendanceRegularize, onAttendanceRequestReview, onAttendanceLeaveReview, onExpenseStatus, onExpenseEdit, onPaymentEdit, onPaymentRequestEdit, onExpenseAllocationEdit, onMaterialAllocationEdit, onMaterialRequestEdit, onMaterialUsageEdit, onProgressEdit, onProgressDelete, onVisitStatus, onVisitCheckIn, onUpdatePerson, onRemovePerson, onUnassignEngineerProject, onUnassignClientProject, onToast, onFeedback, workRequestsRefresh }: FeaturePageProps) {
  const recordsPerPage = useResponsivePageSize(5, 10);
  const expenseMaterialPageSize = recordsPerPage;
  const materialRecordsPerPage = useResponsivePageSize(5, 10);
  const auditLogsPerPage = useResponsivePageSize(10, 20);
  const workProgressPageSize = useResponsivePageSize(5, 10);
  const [rating, setRating] = useState(5);
  const [expenseForApproval, setExpenseForApproval] = useState<Expense | null>(null);
  const [expenseApprovalBusy, setExpenseApprovalBusy] = useState(false);
  const [expenseApprovalMethod, setExpenseApprovalMethod] = useState<"Cash" | "Online">("Online");
  const [expenseForEdit, setExpenseForEdit] = useState<Expense | null>(null);
  const [expenseEditBusy, setExpenseEditBusy] = useState(false);
  const [progressForEdit, setProgressForEdit] = useState<Activity | null>(null);
  const [progressEditBusy, setProgressEditBusy] = useState(false);
  const [progressEditValue, setProgressEditValue] = useState("");
  const [progressForDeletion, setProgressForDeletion] = useState<Activity | null>(null);
  const [progressDeleteBusy, setProgressDeleteBusy] = useState(false);
  const [paymentForEdit, setPaymentForEdit] = useState<Payment | null>(null);
  const [paymentRequestForEdit, setPaymentRequestForEdit] = useState<PaymentRequest | null>(null);
  const [paymentEditBusy, setPaymentEditBusy] = useState(false);
  const [paymentEditMethod, setPaymentEditMethod] = useState<"Cash" | "Online">("Online");
  const [materialRequestForEdit, setMaterialRequestForEdit] = useState<MaterialRequest | null>(null);
  const [materialLogForEdit, setMaterialLogForEdit] = useState<DashboardData["materialUsageLogs"][number] | null>(null);
  const [materialEditBusy, setMaterialEditBusy] = useState(false);
  const [expenseAllocationForEdit, setExpenseAllocationForEdit] = useState<ExpenseAllocation | null>(null);
  const [materialAllocationForEdit, setMaterialAllocationForEdit] = useState<MaterialAllocation | null>(null);
  const [allocationEditBusy, setAllocationEditBusy] = useState(false);
  const [expenseAllocationEditMethod, setExpenseAllocationEditMethod] = useState<"Cash" | "Online">("Online");
  const [workProgressDate, setWorkProgressDate] = useState("");
  const [workProgressProject, setWorkProgressProject] = useState("All");
  const [workProgressMember, setWorkProgressMember] = useState("All");
  const [workProgressPageItems, setWorkProgressPageItems] = useState<Activity[]>([]);
  const [hasMoreWorkProgress, setHasMoreWorkProgress] = useState(true);
  const [loadingWorkProgress, setLoadingWorkProgress] = useState(false);
  const [workProgressLoadError, setWorkProgressLoadError] = useState("");
  const [timelineProject, setTimelineProject] = useState("All");
  const [selectedWorkProgress, setSelectedWorkProgress] = useState<Activity | null>(null);
  const [workProgressPhotoIndex, setWorkProgressPhotoIndex] = useState(0);
  const [selectedEngineerId, setSelectedEngineerId] = useState<string | null>(null);
  const [selectedProjectManagerId, setSelectedProjectManagerId] = useState<string | null>(null);
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [engineerPage, setEngineerPage] = useState(1);
  const [clientPage, setClientPage] = useState(1);
  const [allocationPage, setAllocationPage] = useState(1);
  const [expensePage, setExpensePage] = useState(1);
  const [fundRequestPage, setFundRequestPage] = useState(1);
  const [auditLogsPage, setAuditLogsPage] = useState(1);
  const [quotationPage, setQuotationPage] = useState(1);
  const [paymentPage, setPaymentPage] = useState(1);
  const [paymentProjectPage, setPaymentProjectPage] = useState(1);
  const [materialAssignmentPage, setMaterialAssignmentPage] = useState(1);
  const [materialLogPage, setMaterialLogPage] = useState(1);
  const [materialCategoryPage, setMaterialCategoryPage] = useState(1);
  const [materialPage, setMaterialPage] = useState(1);
  const [progressUpdateCount, setProgressUpdateCount] = useState(recordsPerPage);
  const [timelineCount, setTimelineCount] = useState(recordsPerPage);
  const [feedbackPage, setFeedbackPage] = useState(1);
  const [projectViewCount, setProjectViewCount] = useState(recordsPerPage);
  const [allocationAssigneeFilter, setAllocationAssigneeFilter] = useState("All");
  const [allocationDateFilter, setAllocationDateFilter] = useState("");
  const [expenseProjectFilter, setExpenseProjectFilter] = useState("All");
  const [expenseMemberFilter, setExpenseMemberFilter] = useState("All");
  const [expenseDateFilter, setExpenseDateFilter] = useState("");
  const [paymentProjectFilter, setPaymentProjectFilter] = useState("All");
  const [expandedSiteId, setExpandedSiteId] = useState<string | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [personPendingDeletion, setPersonPendingDeletion] = useState<Person | null>(null);
  const [personBeingEdited, setPersonBeingEdited] = useState<Person | null>(null);
  const [personUpdateBusy, setPersonUpdateBusy] = useState(false);
  const personUpdateInFlight = useRef(false);
  const workProgressSentinelRef = useRef<HTMLDivElement>(null);
  const projectViewLoadMoreRef = useRef<HTMLDivElement>(null);
  const progressUpdateSentinelRef = useRef<HTMLDivElement>(null);
  const timelineSentinelRef = useRef<HTMLDivElement>(null);
  const workProgressRequestRef = useRef<AbortController | null>(null);
  const workProgressRequestInFlightRef = useRef(false);
  const [feedbackSubmitting, setFeedbackSubmitting] = useState(false);
  const feedbackSubmissionInFlight = useRef(false);
  const [unassigningProjectId, setUnassigningProjectId] = useState<string | null>(null);
  const [projectPendingUnassignment, setProjectPendingUnassignment] = useState<Project | null>(null);
  const [materialProjectFilter, setMaterialProjectFilter] = useState("All");
  const [materialLogProjectFilter, setMaterialLogProjectFilter] = useState("All");
  const [materialActivityStatusFilter, setMaterialActivityStatusFilter] = useState("All");
  const submitExpenseApproval = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!expenseForApproval || expenseApprovalBusy) return;
    const form = new FormData(event.currentTarget);
    const file = form.get("receipt");
    const paymentMethod = form.get("paymentMethod") === "Cash" ? "Cash" : "Online";
    if (paymentMethod === "Online" && (!(file instanceof File) || file.size === 0)) {
      onToast("Choose a payment image before approving this request.");
      return;
    }
    setExpenseApprovalBusy(true);
    try {
      const receipt = file instanceof File && file.size > 0 ? await compressImageFile(file) : undefined;
      if (await onExpenseStatus(expenseForApproval, "Approved", receipt, paymentMethod)) setExpenseForApproval(null);
    } catch (error) {
      onToast(withRetryGuidance(error instanceof Error ? error.message : "Could not prepare the payment image."));
    } finally {
      setExpenseApprovalBusy(false);
    }
  };
  const submitExpenseEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!expenseForEdit || expenseEditBusy) return;
    const form = new FormData(event.currentTarget);
    const files = form.getAll("attachments").filter((file): file is File => file instanceof File && file.size > 0);
    if (files.length > 5 || files.some((file) => !file.type.startsWith("image/"))) {
      onToast("Choose up to five image attachments.");
      return;
    }
    setExpenseEditBusy(true);
    try {
      const attachments = files.length ? await Promise.all(files.map((file) => compressImageFile(file))) : undefined;
      const changes = {
        project: String(form.get("project") ?? ""),
        description: String(form.get("description") ?? "").trim(),
        amount: Number(form.get("amount")),
        ...(isLoggedExpense(expenseForEdit) ? { date: String(form.get("date") ?? "") } : {}),
        ...(attachments ? { attachments } : {})
      };
      if (await onExpenseEdit(expenseForEdit, changes)) setExpenseForEdit(null);
    } catch (error) {
      onToast(withRetryGuidance(error instanceof Error ? error.message : "Could not prepare the expense attachments."));
    } finally {
      setExpenseEditBusy(false);
    }
  };
  const submitProgressEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!progressForEdit || progressEditBusy) return;
    const form = new FormData(event.currentTarget);
    const files = form.getAll("attachments").filter((file): file is File => file instanceof File && file.size > 0);
    if (files.length > 5 || files.some((file) => !file.type.startsWith("image/"))) {
      onToast("Choose up to five image attachments.");
      return;
    }
    setProgressEditBusy(true);
    try {
      const attachments = files.length ? await Promise.all(files.map((file) => compressImageFile(file))) : undefined;
      const progressValue = String(form.get("progress") ?? "").trim();
      const selectedStage = form.get("stage");
      const updated = await onProgressEdit(progressForEdit, {
        description: String(form.get("description") ?? "").trim(),
        stage: selectedStage === "Start" || selectedStage === "Completion" ? selectedStage : "Progress",
        completionSummary: String(form.get("completionSummary") ?? "").trim(),
        progress: progressValue ? Number(progressValue) : "",
        ...(attachments ? { attachments } : {})
      });
      if (updated) {
        setWorkProgressPageItems((items) => items.map((item) => item.id === updated.id ? updated : item));
        setProgressForEdit(null);
      }
    } catch (error) {
      onToast(withRetryGuidance(error instanceof Error ? error.message : "Could not prepare the progress photos."));
    } finally {
      setProgressEditBusy(false);
    }
  };
  const confirmProgressDelete = async () => {
    if (!progressForDeletion || progressDeleteBusy) return;
    setProgressDeleteBusy(true);
    try {
      if (await onProgressDelete(progressForDeletion)) {
        setWorkProgressPageItems((items) => items.filter((item) => item.id !== progressForDeletion.id));
        setSelectedWorkProgress((item) => item?.id === progressForDeletion.id ? null : item);
        setProgressForDeletion(null);
      }
    } finally {
      setProgressDeleteBusy(false);
    }
  };
  const submitPaymentEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!paymentForEdit || paymentEditBusy) return;
    const form = new FormData(event.currentTarget);
    const file = form.get("proofImage");
    if (file instanceof File && file.size > 0 && !file.type.startsWith("image/")) {
      onToast("Choose an image for the payment proof.");
      return;
    }
    if (paymentEditMethod === "Online" && !paymentForEdit.proofImage &&
      (!(file instanceof File) || file.size === 0)) {
      onToast("Choose a payment proof image for online payments.");
      return;
    }
    setPaymentEditBusy(true);
    try {
      const proofImage = file instanceof File && file.size > 0 ? await compressImageFile(file) : undefined;
      const saved = await onPaymentEdit(paymentForEdit, {
        project: String(form.get("project") ?? ""),
        amount: Number(form.get("amount")),
        method: paymentEditMethod,
        note: String(form.get("note") ?? "").trim(),
        date: String(form.get("date") ?? ""),
        ...(proofImage ? { proofImage } : {})
      });
      if (saved) setPaymentForEdit(null);
    } catch (error) {
      onToast(withRetryGuidance(error instanceof Error ? error.message : "Could not prepare the payment proof."));
    } finally {
      setPaymentEditBusy(false);
    }
  };
  const submitPaymentRequestEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!paymentRequestForEdit || paymentEditBusy) return;
    const form = new FormData(event.currentTarget);
    setPaymentEditBusy(true);
    try {
      const saved = await onPaymentRequestEdit(paymentRequestForEdit, {
        project: String(form.get("project") ?? ""),
        amount: Number(form.get("amount")),
        dueDate: String(form.get("dueDate") ?? ""),
        note: String(form.get("note") ?? "").trim()
      });
      if (saved) setPaymentRequestForEdit(null);
    } finally {
      setPaymentEditBusy(false);
    }
  };
  const submitMaterialRequestEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!materialRequestForEdit || materialEditBusy) return;
    const form = new FormData(event.currentTarget);
    setMaterialEditBusy(true);
    try {
      const saved = await onMaterialRequestEdit(materialRequestForEdit, {
        material: String(form.get("material") ?? ""),
        project: String(form.get("project") ?? ""),
        quantity: String(form.get("quantity") ?? "").trim(),
        note: String(form.get("note") ?? "").trim()
      });
      if (saved) setMaterialRequestForEdit(null);
    } finally {
      setMaterialEditBusy(false);
    }
  };
  const submitMaterialLogEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!materialLogForEdit || materialEditBusy) return;
    const form = new FormData(event.currentTarget);
    setMaterialEditBusy(true);
    try {
      const saved = await onMaterialUsageEdit(materialLogForEdit, {
        quantity: Number(form.get("quantity")),
        note: String(form.get("note") ?? "").trim()
      });
      if (saved) setMaterialLogForEdit(null);
    } finally {
      setMaterialEditBusy(false);
    }
  };
  const submitExpenseAllocationEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!expenseAllocationForEdit || allocationEditBusy) return;
    const form = new FormData(event.currentTarget);
    const assignee = data.people.find((person) => person.id === String(form.get("assigneeId") ?? ""));
    if (!assignee || (assignee.role !== "Site Engineer" && assignee.role !== "Project Manager")) {
      onToast("Select a valid team member.");
      return;
    }
    const file = form.get("receipt");
    if (file instanceof File && file.size > 0 && !file.type.startsWith("image/")) {
      onToast("Choose an image for the payment receipt.");
      return;
    }
    setAllocationEditBusy(true);
    try {
      const receipt = file instanceof File && file.size > 0 ? await compressImageFile(file) : undefined;
      const saved = await onExpenseAllocationEdit(expenseAllocationForEdit, {
        assignee: assignee.name,
        assigneeRole: assignee.role,
        project: String(form.get("project") ?? ""),
        amount: Number(form.get("amount")),
        date: String(form.get("date") ?? ""),
        paymentMethod: form.get("paymentMethod") === "Online" ? "Online" : "Cash",
        ...(receipt ? { receipt } : {})
      });
      if (saved) setExpenseAllocationForEdit(null);
    } catch (error) {
      onToast(withRetryGuidance(error instanceof Error ? error.message : "Could not prepare the fund receipt."));
    } finally {
      setAllocationEditBusy(false);
    }
  };
  const submitMaterialAllocationEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!materialAllocationForEdit || allocationEditBusy) return;
    const form = new FormData(event.currentTarget);
    setAllocationEditBusy(true);
    try {
      const saved = await onMaterialAllocationEdit(materialAllocationForEdit, {
        material: String(form.get("material") ?? ""),
        project: String(form.get("project") ?? ""),
        quantity: Number(form.get("quantity"))
      });
      if (saved) setMaterialAllocationForEdit(null);
    } finally {
      setAllocationEditBusy(false);
    }
  };
  const submitClientFeedback = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (feedbackSubmissionInFlight.current) return;
    feedbackSubmissionInFlight.current = true;
    setFeedbackSubmitting(true);
    try {
      await onFeedback(event);
    } finally {
      feedbackSubmissionInFlight.current = false;
      setFeedbackSubmitting(false);
    }
  };
  const submitPersonUpdate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!personBeingEdited || personUpdateInFlight.current) return;
    personUpdateInFlight.current = true;
    setPersonUpdateBusy(true);
    try {
      const updated = await onUpdatePerson(personBeingEdited, event);
      if (updated) setPersonBeingEdited(null);
    } finally {
      personUpdateInFlight.current = false;
      setPersonUpdateBusy(false);
    }
  };
  const materialAssignmentRows = [
    ...data.materialAllocations
      .filter((item) => (role !== "Employee" || item.engineer === currentUser || item.shared === true) &&
        (materialProjectFilter === "All" || item.project === materialProjectFilter))
      .map((item) => ({
        id: item.id,
        allocation: item,
        canEdit: sameAssignmentName(item.assignedBy, currentUser),
        type: "Assigned",
        material: item.material,
        project: item.project,
        quantity: `${item.quantity} ${item.unit} assigned · ${item.remainingQuantity} ${item.unit} remaining`.trim(),
        submittedBy: item.assignedBy,
        date: item.assignedAt,
        status: "Assigned",
        note: "",
        request: undefined as MaterialRequest | undefined,
        canEditRequest: false
      })),
    ...data.materialRequests
      .filter((request) => (role !== "Employee" || request.requestedBy === currentUser) &&
        (materialProjectFilter === "All" || request.project === materialProjectFilter))
      .map((request) => ({
        id: request.id,
        type: "Requested",
        material: request.material,
        project: request.project,
        quantity: request.quantity,
        submittedBy: request.requestedBy,
        date: request.requestedAt,
        status: request.status,
        note: request.note,
        request,
        allocation: undefined as MaterialAllocation | undefined,
        canEdit: false,
        canEditRequest: request.status === "Pending review" &&
          sameAssignmentName(request.requestedBy, currentUser)
      }))
  ]
    .filter((item) => materialActivityStatusFilter === "All" || item.status === materialActivityStatusFilter)
    .sort((left, right) => Date.parse(right.date) - Date.parse(left.date));
  const visibleMaterialLogs = data.materialUsageLogs.filter((log) =>
    (role !== "Employee" || log.engineer === currentUser) &&
    (materialLogProjectFilter === "All" || log.project === materialLogProjectFilter)
  );
  const canEditMaterialLog = (log: DashboardData["materialUsageLogs"][number]) =>
    sameAssignmentName(log.loggedBy ?? log.engineer, currentUser) &&
    (data.materialAllocations.find((allocation) => allocation.id === log.allocationId)?.returnedQuantity ?? 0) === 0;
  const currentMaterialCategoryPage = Math.min(materialCategoryPage, Math.max(1, Math.ceil(data.materialCategories.length / materialRecordsPerPage)));
  const currentMaterialPage = Math.min(materialPage, Math.max(1, Math.ceil(data.materials.length / materialRecordsPerPage)));
  const currentMaterialAssignmentPage = Math.min(materialAssignmentPage, Math.max(1, Math.ceil(materialAssignmentRows.length / materialRecordsPerPage)));
  const currentMaterialLogPage = Math.min(materialLogPage, Math.max(1, Math.ceil(visibleMaterialLogs.length / materialRecordsPerPage)));
  const materialCategoryPageRecords = data.materialCategories.slice(
    (currentMaterialCategoryPage - 1) * materialRecordsPerPage,
    currentMaterialCategoryPage * materialRecordsPerPage
  );
  const materialPageRecords = data.materials.slice(
    (currentMaterialPage - 1) * materialRecordsPerPage,
    currentMaterialPage * materialRecordsPerPage
  );
  const materialAssignmentPageRecords = materialAssignmentRows.slice(
    (currentMaterialAssignmentPage - 1) * materialRecordsPerPage,
    currentMaterialAssignmentPage * materialRecordsPerPage
  );
  const materialLogPageRecords = visibleMaterialLogs.slice(
    (currentMaterialLogPage - 1) * materialRecordsPerPage,
    currentMaterialLogPage * materialRecordsPerPage
  );
  const [ownerAuditLogs, setOwnerAuditLogs] = useState<OwnerAuditLog[]>([]);
  const [auditLogsError, setAuditLogsError] = useState("");
  const [auditLogsLoading, setAuditLogsLoading] = useState(false);
  const currentAuditLogsPage = Math.min(auditLogsPage, Math.max(1, Math.ceil(ownerAuditLogs.length / auditLogsPerPage)));
  const visibleAuditLogs = ownerAuditLogs.slice(
    (currentAuditLogsPage - 1) * auditLogsPerPage,
    currentAuditLogsPage * auditLogsPerPage
  );
  const loadOwnerAuditLogs = async () => {
    if (role !== "Owner" || page !== "Logs") return;
    setAuditLogsLoading(true);
    try {
      const response = await apiFetch("/api/audit-logs");
      const records: unknown = await response.json();
      if (!response.ok || !Array.isArray(records)) {
        throw new Error((records as { error?: string }).error || `Audit log request failed (${response.status}).`);
      }
      setOwnerAuditLogs(records as OwnerAuditLog[]);
      setAuditLogsError("");
    } catch (error) {
      console.error("Unable to load owner audit logs:", error);
      setAuditLogsError(error instanceof Error ? error.message : "Could not load owner audit logs.");
    } finally {
      setAuditLogsLoading(false);
    }
  };
  useEffect(() => {
    void loadOwnerAuditLogs();
  }, [page, role]);
  const projectView = page === "Projects & Sites" || page === "My Projects" || page === "My Sites";
  const clientEmail = currentUserEmail.toLowerCase();
  const clientProjectName = data.people.find((person) => person.role === "Client" && person.email.toLowerCase() === clientEmail)?.project;
  const scopedProjects = role === "Owner"
    ? projects
    : role === "Employee"
      ? projects.filter((project) => getProjectEngineers(project).some((name) => sameAssignmentName(name, currentUser)))
      : role === "ProjectManager"
        ? projects
        : projects.filter((project) => clientProjectName && sameAssignmentName(project.name, clientProjectName));
  const projectViewItems = scopedProjects.slice(0, projectViewCount);
  const hasMoreProjectViewItems = projectViewCount < scopedProjects.length;
  useEffect(() => {
    setProjectViewCount(recordsPerPage);
  }, [page, recordsPerPage]);
  useEffect(() => {
    const sentinel = projectViewLoadMoreRef.current;
    if (!sentinel || !hasMoreProjectViewItems || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setProjectViewCount((count) => Math.min(count + recordsPerPage, scopedProjects.length));
      }
    }, { rootMargin: "200px" });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMoreProjectViewItems, recordsPerPage, scopedProjects.length]);
  const selectedProject = scopedProjects.find((project) => project.id === selectedProjectId);
  const visibleQuotes = role === "Client"
    ? data.quotes.filter((quote) => quote.clientEmail?.toLowerCase() === clientEmail)
    : data.quotes;
  const filteredQuotes = visibleQuotes.filter((item) => filter === "All" || item.status === filter);
  const currentQuotationPage = Math.min(quotationPage, Math.max(1, Math.ceil(filteredQuotes.length / recordsPerPage)));
  const quotationPageRecords = filteredQuotes.slice(
    (currentQuotationPage - 1) * recordsPerPage,
    currentQuotationPage * recordsPerPage
  );
  const quotationGroups = new Map<string, Quote[]>();
  for (const quote of quotationPageRecords) {
    const projectQuotes = quotationGroups.get(quote.project) ?? [];
    projectQuotes.push(quote);
    quotationGroups.set(quote.project, projectQuotes);
  }
  const selectedEngineer = data.people.find((person) => person.id === selectedEngineerId && person.role === "Site Engineer");
  const engineerProjects = selectedEngineer ? data.projects.filter((project) => isAssignedToEngineer(project, selectedEngineer)) : [];
  const selectedProjectManager = data.people.find((person) => person.id === selectedProjectManagerId && person.role === "Project Manager");
  const projectManagerProjects = selectedProjectManager ? data.projects : [];
  const selectedClient = data.people.find((person) => person.id === selectedClientId && person.role === "Client");
  const clientProjects = selectedClient ? data.projects.filter((project) => isAssignedToClient(project, selectedClient)) : [];
  const selectedTeamMember = selectedEngineer ?? selectedProjectManager ?? selectedClient;
  const selectedTeamProjects = selectedEngineer ? engineerProjects : selectedProjectManager ? projectManagerProjects : clientProjects;
  const visibleExpenses = role === "Client"
    ? data.expenses.filter((expense) => expense.status === "Approved" && expense.project && data.projects.some((project) => (project.client === currentUser || project.name === clientProjectName) && project.name === expense.project))
    : role === "Employee"
      ? data.expenses.filter((expense) => expense.submittedBy === currentUser)
      : data.expenses;
  const isPersonalProjectManagerAllocation = (allocation: ExpenseAllocation) =>
    role === "ProjectManager" && allocation.assigneeRole === "Project Manager" &&
    sameAssignmentName(allocation.engineer, currentUser);
  const visibleExpenseAllocations = role === "Employee"
    ? data.expenseAllocations.filter((allocation) => sameAssignmentName(allocation.engineer, currentUser) &&
      (allocation.assigneeRole ?? "Site Engineer") === "Site Engineer")
    : data.expenseAllocations;
  const teamFundSummaryMap = new Map<string, {
    name: string;
    role: "Site Engineer" | "Project Manager";
    assigned: number;
    spent: number;
    remaining: number;
  }>();
  for (const person of data.people) {
    if (person.role !== "Site Engineer" && person.role !== "Project Manager") continue;
    const key = `${person.role}:${person.name.toLowerCase()}`;
    if (!teamFundSummaryMap.has(key)) {
      teamFundSummaryMap.set(key, { name: person.name, role: person.role, assigned: 0, spent: 0, remaining: 0 });
    }
  }
  for (const allocation of visibleExpenseAllocations) {
    const allocationRole = allocation.assigneeRole ?? "Site Engineer";
    const key = `${allocationRole}:${allocation.engineer.toLowerCase()}`;
    const assignedAmount = Number.isFinite(allocation.amount) ? allocation.amount : 0;
    const spentAmount = Number.isFinite(allocation.spentAmount) ? allocation.spentAmount : 0;
    const remainingAmount = Number.isFinite(allocation.remainingAmount)
      ? allocation.remainingAmount
      : assignedAmount - spentAmount;
    const summary = teamFundSummaryMap.get(key) ?? {
      name: allocation.engineer,
      role: allocationRole,
      assigned: 0,
      spent: 0,
      remaining: 0
    };
    summary.assigned += assignedAmount;
    summary.spent += spentAmount;
    summary.remaining += remainingAmount;
    teamFundSummaryMap.set(key, summary);
  }
  for (const expense of visibleExpenses) {
    if (!isLoggedExpense(expense) || expense.allocationId) continue;
    const submitterRole = expense.submittedByRole ??
      data.people.find((person) => sameAssignmentName(person.name, expense.submittedBy))?.role;
    if (submitterRole !== "Site Engineer" && submitterRole !== "Project Manager") continue;
    const key = `${submitterRole}:${expense.submittedBy.toLowerCase()}`;
    const summary = teamFundSummaryMap.get(key) ?? {
      name: expense.submittedBy,
      role: submitterRole,
      assigned: 0,
      spent: 0,
      remaining: 0
    };
    summary.spent += expense.amount;
    summary.remaining -= expense.amount;
    teamFundSummaryMap.set(key, summary);
  }
  const teamFundSummaries = Array.from(teamFundSummaryMap.values())
    .sort((left, right) => left.name.localeCompare(right.name) || left.role.localeCompare(right.role));
  const personalExpenseAllocations = role === "ProjectManager"
    ? visibleExpenseAllocations.filter(isPersonalProjectManagerAllocation)
    : visibleExpenseAllocations;
  const projectPayments = data.payments.filter((payment) =>
    data.projects.some((project) => project.name === payment.project)
  );
  const filteredPayments = projectPayments.filter((payment) =>
    paymentProjectFilter === "All" || payment.project === paymentProjectFilter
  );
  const currentPaymentPage = Math.min(paymentPage, Math.max(1, Math.ceil(filteredPayments.length / recordsPerPage)));
  const paymentPageRecords = filteredPayments.slice(
    (currentPaymentPage - 1) * recordsPerPage,
    currentPaymentPage * recordsPerPage
  );
  const recordedPaymentTotal = filteredPayments.reduce((total, payment) => total + payment.amount, 0);
  const cashPaymentTotal = filteredPayments.filter((payment) => payment.method === "Cash")
    .reduce((total, payment) => total + payment.amount, 0);
  const onlinePaymentTotal = filteredPayments.filter((payment) => payment.method === "Online")
    .reduce((total, payment) => total + payment.amount, 0);
  const paymentReceivedByProject = data.projects
    .filter((project) => paymentProjectFilter === "All" || project.name === paymentProjectFilter)
    .map((project) => {
      const payments = projectPayments.filter((payment) => payment.project === project.name);
      return { project, payments, receivedAmount: payments.reduce((total, payment) => total + payment.amount, 0) };
    });
  const currentPaymentProjectPage = Math.min(
    paymentProjectPage,
    Math.max(1, Math.ceil(paymentReceivedByProject.length / recordsPerPage))
  );
  const paymentProjectPageRecords = paymentReceivedByProject.slice(
    (currentPaymentProjectPage - 1) * recordsPerPage,
    currentPaymentProjectPage * recordsPerPage
  );
  const allocationAssignees = Array.from(new Map(visibleExpenseAllocations.map((allocation) => [
    `${allocation.assigneeRole ?? "Site Engineer"}:${allocation.engineer}`,
    `${allocation.engineer} · ${allocation.assigneeRole ?? "Site Engineer"}`
  ])).entries()).sort((left, right) => left[1].localeCompare(right[1]));
  const expenseTeamMembers = Array.from(new Map(data.people
    .filter((person) => person.role === "Site Engineer" || person.role === "Project Manager")
    .map((person) => [person.name.toLowerCase(), person.name])).values())
    .sort((left, right) => left.localeCompare(right));
  const filteredExpenseAllocations = visibleExpenseAllocations.filter((allocation) => {
    if ((role === "Owner" || role === "ProjectManager") && allocationAssigneeFilter !== "All" &&
      `${allocation.assigneeRole ?? "Site Engineer"}:${allocation.engineer}` !== allocationAssigneeFilter) return false;
    if ((role === "Owner" || role === "ProjectManager") && allocationDateFilter && localDateKey(allocation.assignedAt) !== allocationDateFilter) return false;
    return true;
  });
  const totalAssignedFunds = personalExpenseAllocations.reduce((total, allocation) => total + allocation.amount, 0);
  const totalLoggedExpenses = visibleExpenses.filter((expense) => isLoggedExpense(expense) &&
    (role !== "ProjectManager" || sameAssignmentName(expense.submittedBy, currentUser))
  ).reduce((total, expense) => total + expense.amount, 0);
  const remainingFunds = totalAssignedFunds - totalLoggedExpenses;
  const fundRequests = visibleExpenses.filter((expense) => !isLoggedExpense(expense));
  const canReviewFundRequest = (expense: Expense) =>
    role === "Owner" || role === "ProjectManager" && !sameAssignmentName(expense.submittedBy, currentUser);
  const canEditExpense = (expense: Expense) => {
    const editable = isLoggedExpense(expense) || expense.entryType === "request" && expense.status === "Pending review";
    if (!editable) return false;
    return sameAssignmentName(expense.submittedBy, currentUser);
  };
  const canEditExpenseAllocation = (allocation: ExpenseAllocation) =>
    role === "Employee"
      ? sameAssignmentName(allocation.assignedBy, currentUser) && sameAssignmentName(allocation.engineer, currentUser)
      : role === "ProjectManager"
        ? sameAssignmentName(allocation.assignedBy, currentUser)
        : role === "Owner"
          ? sameAssignmentName(allocation.assignedBy, currentUser) || sameAssignmentName(allocation.assignedBy, "Owner")
          : false;
  const filteredExpenses = visibleExpenses.filter(isLoggedExpense).filter((item) => {
    if (expenseProjectFilter !== "All" && item.project !== expenseProjectFilter) return false;
    if ((role === "Owner" || role === "ProjectManager") && expenseMemberFilter !== "All" &&
      !sameAssignmentName(item.submittedBy, expenseMemberFilter)) return false;
    if (expenseDateFilter && localDateKey(item.date) !== expenseDateFilter) return false;
    return true;
  });
  const currentAllocationPage = Math.min(allocationPage, Math.max(1, Math.ceil(filteredExpenseAllocations.length / expenseMaterialPageSize)));
  const currentExpensePage = Math.min(expensePage, Math.max(1, Math.ceil(filteredExpenses.length / expenseMaterialPageSize)));
  const currentFundRequestPage = Math.min(fundRequestPage, Math.max(1, Math.ceil(fundRequests.length / expenseMaterialPageSize)));
  const allocationPageRecords = filteredExpenseAllocations.slice(
    (currentAllocationPage - 1) * expenseMaterialPageSize,
    currentAllocationPage * expenseMaterialPageSize
  );
  const expensePageRecords = filteredExpenses.slice(
    (currentExpensePage - 1) * expenseMaterialPageSize,
    currentExpensePage * expenseMaterialPageSize
  );
  const fundRequestPageRecords = fundRequests.slice(
    (currentFundRequestPage - 1) * expenseMaterialPageSize,
    currentFundRequestPage * expenseMaterialPageSize
  );
  useEffect(() => {
    setExpensePage(1);
  }, [expenseDateFilter, expenseMemberFilter, expenseProjectFilter, page]);
  useEffect(() => {
    setFundRequestPage(1);
  }, [page]);
  useEffect(() => {
    setAllocationPage(1);
  }, [allocationAssigneeFilter, allocationDateFilter, page]);
  useEffect(() => {
    setQuotationPage(1);
  }, [filter, page]);
  useEffect(() => {
    setPaymentPage(1);
    setPaymentProjectPage(1);
  }, [paymentProjectFilter, page]);
  useEffect(() => {
    setMaterialAssignmentPage(1);
  }, [materialProjectFilter, materialActivityStatusFilter, page]);
  useEffect(() => {
    setMaterialLogPage(1);
  }, [materialLogProjectFilter, page]);
  useEffect(() => {
    setMaterialCategoryPage(1);
    setMaterialPage(1);
  }, [page]);
  useEffect(() => {
    setProgressUpdateCount(recordsPerPage);
  }, [workProgressDate, workProgressMember, workProgressProject, page, recordsPerPage]);
  useEffect(() => {
    setTimelineCount(recordsPerPage);
  }, [timelineProject, page, recordsPerPage]);
  useEffect(() => {
    setFeedbackPage(1);
  }, [page]);
  const newestProgressUpdateId = data.activities.find((item) => item.kind === "progress")?.id ?? "";
  const loadWorkProgressPage = useCallback(async (offset: number, replace: boolean) => {
    if (workProgressRequestInFlightRef.current) return;
    const controller = new AbortController();
    workProgressRequestRef.current = controller;
    workProgressRequestInFlightRef.current = true;
    setLoadingWorkProgress(true);
    setWorkProgressLoadError("");

    try {
      const params = buildWorkProgressQuery({
        offset,
        limit: workProgressPageSize,
        project: workProgressProject,
        date: workProgressDate,
        member: workProgressMember,
        timezoneOffset: new Date().getTimezoneOffset()
      });
      const response = await apiFetch(`/api/progress?${params}`, { signal: controller.signal });
      if (!response.ok) throw new Error(`Work progress request failed (${response.status}).`);
      const result: unknown = await response.json();
      if (!Array.isArray(result)) throw new Error("Work progress request returned invalid data.");
      const records = result as Activity[];
      if (controller.signal.aborted) return;
      setWorkProgressPageItems((current) => replace ? records : [...current, ...records]);
      setHasMoreWorkProgress(records.length === workProgressPageSize);
    } catch (error) {
      if (!controller.signal.aborted) {
        console.error("Unable to load work progress page:", error);
        setWorkProgressLoadError(error instanceof Error ? error.message : "Work progress could not be loaded.");
      }
    } finally {
      if (workProgressRequestRef.current === controller) {
        workProgressRequestRef.current = null;
        workProgressRequestInFlightRef.current = false;
        setLoadingWorkProgress(false);
      }
    }
  }, [workProgressDate, workProgressMember, workProgressProject, workProgressPageSize]);
  useEffect(() => {
    if (page !== "Work Progress") return;
    workProgressRequestRef.current?.abort();
    workProgressRequestInFlightRef.current = false;
    setWorkProgressPageItems([]);
    setHasMoreWorkProgress(true);
    void loadWorkProgressPage(0, true);
    return () => {
      workProgressRequestRef.current?.abort();
      workProgressRequestInFlightRef.current = false;
    };
  }, [loadWorkProgressPage, newestProgressUpdateId, page]);
  useEffect(() => {
    const sentinel = workProgressSentinelRef.current;
    if (!sentinel || page !== "Work Progress" || loadingWorkProgress || !hasMoreWorkProgress ||
      workProgressLoadError || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        void loadWorkProgressPage(workProgressPageItems.length, false);
      }
    }, { rootMargin: "200px" });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMoreWorkProgress, loadWorkProgressPage, loadingWorkProgress, page, workProgressLoadError, workProgressPageItems.length]);
  const engineerUpdates = filterAssignedProgressUpdates(
    data.activities,
    new Set(scopedProjects.map((project) => project.name))
  ).filter((item) =>
    (workProgressProject === "All" || item.project === workProgressProject) &&
    (workProgressMember === "All" || sameAssignmentName(item.actor, workProgressMember)) &&
    (!workProgressDate || localDateKey(item.createdAt) === workProgressDate)
  );
  const progressUpdateViewItems = engineerUpdates.slice(0, progressUpdateCount);
  const hasMoreProgressUpdates = progressUpdateCount < engineerUpdates.length;
  useEffect(() => {
    const sentinel = progressUpdateSentinelRef.current;
    if (!sentinel || !hasMoreProgressUpdates || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setProgressUpdateCount((count) => Math.min(count + recordsPerPage, engineerUpdates.length));
      }
    }, { rootMargin: "200px" });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [engineerUpdates.length, hasMoreProgressUpdates, recordsPerPage]);
  const timelineItems = data.activities.filter((item) =>
    item.kind === "progress" &&
    scopedProjects.some((project) => project.name === item.project) &&
    (timelineProject === "All" || item.project === timelineProject)
  );
  const timelineViewItems = timelineItems.slice(0, timelineCount);
  const hasMoreTimelineItems = timelineCount < timelineItems.length;
  useEffect(() => {
    const sentinel = timelineSentinelRef.current;
    if (!sentinel || !hasMoreTimelineItems || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setTimelineCount((count) => Math.min(count + recordsPerPage, timelineItems.length));
      }
    }, { rootMargin: "200px" });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMoreTimelineItems, recordsPerPage, timelineItems.length]);
  const currentFeedbackPage = Math.min(feedbackPage, Math.max(1, Math.ceil(data.feedback.length / recordsPerPage)));
  const feedbackPageRecords = data.feedback.slice(
    (currentFeedbackPage - 1) * recordsPerPage,
    currentFeedbackPage * recordsPerPage
  );
  const selectedWorkProgressPhotos = selectedWorkProgress
    ? (selectedWorkProgress.attachments?.length
      ? selectedWorkProgress.attachments
      : selectedWorkProgress.attachment ? [selectedWorkProgress.attachment] : [])
      .map((attachment) => ({ ...selectedWorkProgress, attachment }))
    : [];
  const activeWorkProgressPhoto = selectedWorkProgressPhotos[workProgressPhotoIndex];
  const renderProgressRow = (item: Activity) => {
    const firstPhoto = item.attachments?.[0] || item.attachment;
    const uploadedTime = item.createdAt ? new Date(item.createdAt).toLocaleString() : item.time;
    const canEdit = role !== "Client" && (item.submittedByEmail
      ? item.submittedByEmail.toLowerCase() === currentUserEmail.toLowerCase()
      : sameAssignmentName(item.actor, currentUser));
    const itemProject = projects.find((project) => project.name === item.project);
    const projectIsCompleted = itemProject?.completionConfirmed === true;
    return <div className="progress-update-row client-work-progress-row" key={item.id}>
      <span className="update-date"><strong>{item.createdAt ? new Date(item.createdAt).getDate() : "—"}</strong><small>{item.createdAt ? new Date(item.createdAt).toLocaleDateString(undefined, { month: "short" }).toUpperCase() : ""}</small></span>
      <span className="update-body"><strong>{item.description || item.action}</strong><span className="client-work-progress-meta">{item.project} · {item.stage ?? "Progress"} · Uploaded by <strong>{item.actor}</strong> · <strong>{uploadedTime}</strong>{item.editedAt && <> · Edited {new Date(item.editedAt).toLocaleString()}</>}</span>{firstPhoto && <button className="client-work-progress-photo-button" type="button" aria-label={`Open progress photos for ${item.project}`} onClick={() => { setSelectedWorkProgress(item); setWorkProgressPhotoIndex(0); }}><img className="client-work-progress-thumbnail" src={firstPhoto} alt={`Progress photo for ${item.project}`} /></button>}</span>
      {canEdit && !projectIsCompleted && <button className="icon-button progress-update-edit" type="button" aria-label="Edit progress update" title="Edit progress update" onClick={() => {
        setProgressEditValue(String(item.progress ?? projects.find((project) => project.name === item.project)?.progress ?? ""));
        setProgressForEdit(item);
      }}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 16.5V20h3.5L18.8 8.7l-3.5-3.5L4 16.5Zm17.7-10.2a1 1 0 0 0 0-1.4l-2.6-2.6a1 1 0 0 0-1.4 0l-1.7 1.7 4 4 1.7-1.7Z" /></svg></button>}
      {canEdit && !projectIsCompleted && <button className="icon-button progress-update-delete" type="button" aria-label="Delete progress update" title="Delete progress update" onClick={() => setProgressForDeletion(item)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m3 0-.8 13H6.8L6 7m4 3v7m4-7v7" /></svg></button>}
    </div>;
  };

  useEffect(() => {
    if (!selectedWorkProgress) return;
    const previousOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    const closeOnKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelectedWorkProgress(null);
      if (event.key === "ArrowLeft" && selectedWorkProgressPhotos.length > 1) {
        setWorkProgressPhotoIndex((index) => (index - 1 + selectedWorkProgressPhotos.length) % selectedWorkProgressPhotos.length);
      }
      if (event.key === "ArrowRight" && selectedWorkProgressPhotos.length > 1) {
        setWorkProgressPhotoIndex((index) => (index + 1) % selectedWorkProgressPhotos.length);
      }
    };
    window.addEventListener("keydown", closeOnKey);
    return () => {
      document.documentElement.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnKey);
    };
  }, [selectedWorkProgressPhotos.length, selectedWorkProgress]);
  const renderPeople = (people: Person[], engineers = false) => {
    const currentPage = engineers ? engineerPage : clientPage;
    const setPage = engineers ? setEngineerPage : setClientPage;
    const pageCount = Math.max(1, Math.ceil(people.length / recordsPerPage));
    const page = Math.min(currentPage, pageCount);
    const visiblePeople = people.slice((page - 1) * recordsPerPage, page * recordsPerPage);
    return <>
      {people.length > 0
        ? <div className="data-table-wrap"><table className="data-table people-table">
          <thead><tr><th>Name</th><th>Email</th><th>Phone</th><th>{engineers ? "Assigned sites" : "Project"}</th><th>Actions</th></tr></thead>
          <tbody>{visiblePeople.map((person) => <tr key={person.id}>
            <td>{person.name}</td><td>{person.email}</td><td>{person.phone || "—"}</td>
            <td>{engineers ? data.projects.filter((project) => isAssignedToEngineer(project, person)).length : person.project}</td>
            <td><div className="person-card-actions"><button className="button button-outline person-details-button" type="button" onClick={() => {
              if (!engineers) setSelectedClientId(person.id);
              else if (person.role === "Project Manager") setSelectedProjectManagerId(person.id);
              else setSelectedEngineerId(person.id);
            }}>View details</button></div></td>
          </tr>)}</tbody>
        </table></div>
        : <p className="people-empty">No people in this section yet.</p>}
      <RecordPagination page={page} totalItems={people.length} pageSize={recordsPerPage} onPageChange={setPage} />
    </>;
  };

  const downloadWorkProgressPhoto = async (item: Activity, photoIndex: number) => {
    try {
      const response = await apiFetch(`/api/progress/${encodeURIComponent(item.id)}/photos/${photoIndex}/download`);
      if (!response.ok) throw new Error(`Progress photo download failed (${response.status}).`);
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = progressPhotoDownloadName(item, photoIndex);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (error) {
      console.error("Unable to download work progress photo:", error);
      onToast(withRetryGuidance(error instanceof Error ? error.message : "Could not download this progress photo."));
    }
  };
  return <div className={`feature-page ${page === "Expenses" ? "expenses-feature-page" : ""} ${page === "Payments" ? "payment-feature-page" : ""} ${page === "Site Visits" ? "site-visits-feature-page" : ""} ${(role === "Employee" || role === "ProjectManager") && page === "Expenses" ? "assigned-expenses-feature-page" : ""} ${role === "Employee" && page === "Materials" ? "engineer-materials-feature-page" : ""} ${role === "ProjectManager" && page === "Materials" ? "project-manager-materials-feature-page" : ""} ${role === "Employee" && page === "Progress Updates" ? "engineer-progress-updates-page" : ""}`}>
    {projectView && (selectedProject
      ? <ProjectDetails project={selectedProject} data={data} role={role} currentUser={currentUser} onBack={() => setSelectedProjectId(null)} onEdit={onEditProject} onCreate={onCreate} onToast={onToast} />
      : <section className="panel feature-panel"><div className={`list-toolbar ${role === "ProjectManager" ? "project-manager-projects-toolbar" : ""}`}><div className="search-box"><span>⌕</span><input aria-label="Search projects" placeholder="Search projects, sites, clients..." value={search} onChange={(event) => setSearch(event.target.value)} /></div>{(role === "Owner" || role === "ProjectManager") && <div className="toolbar-actions"><button className="button button-primary" onClick={() => onCreate("project")}>＋ New project</button></div>}</div><ProjectCards projects={projectViewItems} onOpen={(project) => setSelectedProjectId(project.id)} />{hasMoreProjectViewItems && (typeof IntersectionObserver === "undefined"
        ? <button className="button button-outline projects-load-fallback" type="button" onClick={() => setProjectViewCount((count) => Math.min(count + recordsPerPage, scopedProjects.length))}>Load {recordsPerPage} more projects</button>
        : <div ref={projectViewLoadMoreRef} className="projects-load-sentinel" role="status" aria-live="polite">Scroll to load more projects</div>)}</section>)}
    {page === "Quotations" && <section className={`panel feature-panel ${role === "Owner" || role === "ProjectManager" ? "quotation-management-page" : ""}`}><div className="list-toolbar"><div><span className="panel-kicker">PROJECT PROPOSALS</span><h2 className="list-title">{role === "Client" ? "Quotations for you" : "Quotations & add-on work"}</h2></div><div className="toolbar-actions"><select className="select-button" aria-label="Filter quotations" value={filter} onChange={(event) => setFilter(event.target.value)}><option>All</option><option>Available</option></select>{(role === "Owner" || role === "ProjectManager") && <button className="button button-primary" onClick={() => onCreate("quote")}>＋ New quotation</button>}</div></div>{role === "Client" ? <div className="quotation-project-list">{Array.from(quotationGroups, ([projectName, projectQuotes]) => {
      const filteredQuotes = projectQuotes.filter((quote) => filter === "All" || quote.status === filter);
      if (filteredQuotes.length === 0) return null;
      const projectTotal = projectQuotes.reduce((total, quote) => total + quote.amount, 0);
      return <section className="quotation-project-group" key={projectName}><header><div><span className="panel-kicker">PROJECT QUOTATIONS</span><h3>{projectName}</h3></div><div><small>COMBINED TOTAL</small><strong>{formatCurrency(projectTotal)}</strong></div></header><div className="quote-list">{filteredQuotes.map((quote) => <article className="quote-row" key={quote.id}><span className="quote-file-icon">▤</span><div className="quote-row-main"><strong>{quote.title}</strong><span>{quote.id} · {quote.date}</span></div><strong className="quote-row-amount">{formatCurrency(quote.amount)}</strong><StatusBadge status={quote.status} />{quote.attachment ? <QuotationPdfPreview attachment={quote.attachment} title={quote.title} /> : <button className="icon-button" onClick={() => onToast(`Opening ${quote.id} preview.`)} aria-label={`Open quotation ${quote.id}`}>↗</button>}</article>)}</div></section>;
    })}</div> : <div className="quote-list">{quotationPageRecords.map((quote) => <article className="quote-row" key={quote.id}><span className="quote-file-icon">▤</span><div className="quote-row-main"><strong>{quote.title}</strong><span>{quote.id} · {quote.project} · {quote.date}</span></div><div className="quote-row-client"><small>CLIENT</small><strong>{quote.client}</strong></div><strong className="quote-row-amount">{formatCurrency(quote.amount)}</strong><StatusBadge status={quote.status} />{quote.attachment ? <QuotationPdfPreview attachment={quote.attachment} title={quote.title} /> : <button className="icon-button" onClick={() => onToast(`Opening ${quote.id} preview.`)} aria-label={`Open quotation ${quote.id}`}>↗</button>}</article>)}</div>}<RecordPagination page={currentQuotationPage} totalItems={filteredQuotes.length} pageSize={recordsPerPage} onPageChange={setQuotationPage} /></section>}
    {page === "Payments" && <>
      <section className="payment-summary-grid" aria-label="Payment totals">
        <article className="payment-summary-stat"><span>Recorded total</span><strong>{formatCurrency(recordedPaymentTotal)}</strong><small>{filteredPayments.length} {filteredPayments.length === 1 ? "payment" : "payments"}</small></article>
        <article className="payment-summary-stat"><span>Cash payments</span><strong>{formatCurrency(cashPaymentTotal)}</strong><small>{filteredPayments.filter((payment) => payment.method === "Cash").length} records</small></article>
        <article className="payment-summary-stat"><span>Online payments</span><strong>{formatCurrency(onlinePaymentTotal)}</strong><small>{filteredPayments.filter((payment) => payment.method === "Online").length} records</small></article>
      </section>
      {paymentReceivedByProject.length > 0 && <>
        <section className="payment-progress-grid" aria-label="Payments received by project">
        {paymentProjectPageRecords.map(({ project, payments, receivedAmount }) => <article className="payment-progress-card" key={project.id}>
          <div><strong>{project.name}</strong><b>{formatCurrency(receivedAmount)}</b></div>
          <small>{payments.length} {payments.length === 1 ? "payment" : "payments"} received</small>
        </article>)}
        </section>
        <RecordPagination page={currentPaymentProjectPage} totalItems={paymentReceivedByProject.length} pageSize={recordsPerPage} onPageChange={setPaymentProjectPage} />
      </>}
      {data.paymentRequests?.some((request) => request.status === "Pending") && <section className="panel feature-panel" aria-label="Payment requests">
        <div className="list-toolbar"><div><span className="panel-kicker">{role === "Client" ? "AWAITING YOUR PAYMENT" : "OUTSTANDING REQUESTS"}</span><h2 className="list-title">{role === "Client" ? "Payment requests for you" : "Payment requests"}</h2></div></div>
        <div className="payment-history-list">{data.paymentRequests.filter((request) => request.status === "Pending").map((request) => <article className="payment-history-row" key={request.id}>
          <div className="payment-history-amount"><strong>{formatCurrency(request.amount)}</strong><span>{request.dueDate ? `Due ${request.dueDate}` : "Pending"}</span></div>
          <div className="payment-history-project"><strong>{request.project}</strong><span>{request.requestedAt.slice(0, 10)}{request.note ? ` · ${request.note}` : ""}{request.editedAt && <span className="expense-edited-badge">Edited</span>}</span></div>
          <div className="payment-history-recorder"><strong>{request.requestedBy}</strong><span>Sent by {request.requestedByRole === "Project Manager" ? "project manager" : "owner"}</span></div>
          {sameAssignmentName(request.requestedBy, currentUser) && <button className="icon-button material-edit-button" type="button" aria-label={`Edit payment request for ${request.project}`} title="Edit payment request" onClick={() => setPaymentRequestForEdit(request)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" /></svg></button>}
          {role === "Client" && <button className="button button-primary" type="button" onClick={() => onCreate("payment", data.projects.find((project) => project.name === request.project), request)}>Record payment</button>}
        </article>)}</div>
      </section>}
      <section className="panel feature-panel">
        <div className="list-toolbar">
          <div><span className="panel-kicker">{role === "Owner" ? "OWNER & CLIENT ACTIVITY" : role === "ProjectManager" ? "PROJECT PAYMENT ACTIVITY" : "YOUR PROJECT ACTIVITY"}</span><h2 className="list-title">{role === "Owner" ? "Payment history" : role === "ProjectManager" ? "Project payment history" : "My project payments"}</h2></div>
          <div className="toolbar-actions">
            <select className="select-button" aria-label="Filter payments by project" value={paymentProjectFilter} onChange={(event) => setPaymentProjectFilter(event.target.value)}>
              <option value="All">All projects</option>
              {data.projects.map((project) => <option key={project.id} value={project.name}>{project.name}</option>)}
            </select>
            {(role === "Owner" || role === "ProjectManager") && <button className="button button-outline" type="button" onClick={() => onCreate("payment-request")} disabled={scopedProjects.length === 0}>Send payment request</button>}
            <button className="button button-primary" type="button" onClick={() => onCreate("payment")} disabled={scopedProjects.length === 0}>＋ Add payment</button>
          </div>
        </div>
        {filteredPayments.length
          ? <div className="payment-history-list">{paymentPageRecords.map((payment: Payment) => <article className="payment-history-row" key={payment.id}>
            <div className="payment-history-amount"><strong>{formatCurrency(payment.amount)}</strong><span>{payment.method}</span></div>
            <div className="payment-history-project"><strong>{payment.project}</strong><span>{formatCalendarDate(payment.date)}{payment.note ? ` · ${payment.note}` : ""}{payment.editedAt && <span className="expense-edited-badge">Edited</span>}</span></div>
            <div className="payment-history-recorder"><strong>{payment.recordedBy}</strong><span>Recorded by {payment.recordedByRole.toLowerCase()}</span></div>
            <div className="payment-history-actions">
              {payment.proofImage && <ImageAttachments images={[payment.proofImage]} label={`Payment proof uploaded by ${payment.recordedBy}`} />}
              {sameAssignmentName(payment.recordedBy, currentUser) && <button className="icon-button material-edit-button" type="button" aria-label={`Edit payment for ${payment.project}`} title="Edit payment" onClick={() => { setPaymentEditMethod(payment.method); setPaymentForEdit(payment); }}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" /></svg></button>}
            </div>
          </article>)}</div>
          : <p className="project-details-empty">{data.projects.length ? "No payments match this project filter yet." : "No assigned projects are available for payment tracking."}</p>}
        <RecordPagination page={currentPaymentPage} totalItems={filteredPayments.length} pageSize={recordsPerPage} onPageChange={setPaymentPage} />
      </section>
    </>}
    {(role === "Employee" || role === "ProjectManager") && page === "Expenses" && <section className="financial-summary-card engineer-expense-summary" aria-label="Your expense summary">
      <div className="financial-summary-top">
        <div><span>Total funds</span><strong>{formatCurrency(totalAssignedFunds)}</strong></div>
        <div className="engineer-expense-summary-spent"><span>Spent (logged expenses)</span><strong>{formatCurrency(totalLoggedExpenses)}</strong></div>
        <div className={`financial-summary-profit ${remainingFunds > 0 ? "fund-balance-positive" : remainingFunds < 0 ? "fund-balance-negative" : "fund-balance-zero"}`}><span>Remaining funds</span><strong>{remainingFunds > 0 ? `+${formatCurrency(remainingFunds)}` : formatCurrency(remainingFunds)}</strong></div>
      </div>
    </section>}
    {role !== "Client" && page === "Expenses" && <>
      {(role === "Owner" || role === "ProjectManager") && <section className="panel feature-panel">
        <div className="list-toolbar"><div><span className="panel-kicker">TEAM FUND OVERVIEW</span><h2 className="list-title">Team member funds</h2></div></div>
        {teamFundSummaries.length ? <div className="team-fund-summary-list" role="table" aria-label="Team member fund balances">
          <div className="team-fund-summary-row team-fund-summary-heading" role="row">
            <span role="columnheader">Team member</span><span role="columnheader">Funds assigned</span>
            <span role="columnheader">Spent</span><span role="columnheader">Remaining</span>
          </div>
          {teamFundSummaries.map((summary) => <div className="team-fund-summary-row" role="row" key={`${summary.role}:${summary.name}`}>
            <strong role="cell">{summary.name}<small>{summary.role}</small></strong>
            <span role="cell">{formatCurrency(summary.assigned)}</span>
            <span role="cell">{formatCurrency(summary.spent)}</span>
            <strong
              className={`team-fund-remaining ${summary.remaining > 0 ? "team-fund-positive" : summary.remaining < 0 ? "team-fund-negative" : "team-fund-zero"}`}
              role="cell"
            >{summary.remaining > 0 ? `+${formatCurrency(summary.remaining)}` : formatCurrency(summary.remaining)}</strong>
          </div>)}
        </div> : <div className="inline-empty">No team members are available.</div>}
      </section>}
      <section className="panel feature-panel">
        <div className="list-toolbar"><div><span className="panel-kicker">ASSIGNED SPENDING</span><h2 className="list-title">{role === "Employee" ? "Your assigned funds" : "Team member fund allocations"}</h2></div>
          <div className="toolbar-actions">
            {(role === "Owner" || role === "ProjectManager") && <select className="select-button" aria-label="Filter fund allocations by team member" value={allocationAssigneeFilter} onChange={(event) => setAllocationAssigneeFilter(event.target.value)}>
              <option value="All">All team members</option>
              {allocationAssignees.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>}
            {(role === "Owner" || role === "ProjectManager") && <label className="work-progress-date-filter"><DateInput aria-label="Filter fund allocations by date" value={allocationDateFilter} onChange={(event) => setAllocationDateFilter(event.target.value)} onClear={() => setAllocationDateFilter("")} /></label>}
            {(role === "Owner" || role === "ProjectManager") && <button className="button button-outline" onClick={() => onCreate("expense-allocation")}>＋ Assign funds</button>}
            {role === "Employee" && <button className="button button-outline" onClick={() => onCreate("expense-allocation")}>＋ Add funds</button>}
          </div>
        </div>
        {(role === "Employee" || role === "ProjectManager") && <p className="feature-subtitle">Review your fund balance. You can log expenses without an allocation; this may put your remaining balance below zero.</p>}
        {filteredExpenseAllocations.length ? <div className="project-details-list">{allocationPageRecords.map((allocation) => <article key={allocation.id}>
          <div><strong>{role !== "Employee"
            ? `${allocation.engineer} · ${allocation.assigneeRole ?? "Site Engineer"} · ${formatAllocationTimestamp(allocation)}${allocation.project ? ` · ${allocation.project}` : ""}`
            : `Assigned ${formatAllocationTimestamp(allocation)}${allocation.project ? ` · ${allocation.project}` : ""}`}</strong><span>{formatCurrency(allocation.spentAmount)} spent · {formatCurrency(allocation.remainingAmount)} remaining</span></div>
          <div className="fund-allocation-controls"><strong>{formatCurrency(allocation.amount)}</strong>{allocation.editedAt && <span className="expense-edited-badge">Edited</span>}{allocation.receipt && <ImageAttachments images={[allocation.receipt]} label={`${allocation.engineer} fund allocation receipt`} />}{canEditExpenseAllocation(allocation) && <button className="icon-button material-edit-button" type="button" aria-label={`Edit fund assignment for ${allocation.engineer}`} title="Edit fund assignment" onClick={() => { setExpenseAllocationEditMethod(allocation.paymentMethod ?? "Cash"); setExpenseAllocationForEdit(allocation); }}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" /></svg></button>}</div>
        </article>)}</div> : <div className="inline-empty">{role === "Owner" || role === "ProjectManager" ? allocationDateFilter ? "No fund allocations match these filters." : allocationAssigneeFilter === "All" ? "No funds have been assigned to team members yet." : "No funds have been assigned to this team member yet." : "No funds have been assigned to you yet."}</div>}
        <RecordPagination page={currentAllocationPage} totalItems={filteredExpenseAllocations.length} pageSize={expenseMaterialPageSize} onPageChange={setAllocationPage} />
      </section>
      <section className="panel feature-panel">
        <div className="list-toolbar"><div><span className="panel-kicker">FUND REQUESTS</span><h2 className="list-title">{role === "Employee" ? "Your fund requests" : "Team member fund requests"}</h2></div>
          {(role === "Employee" || role === "ProjectManager") && <button className="button button-outline" onClick={() => onCreate("expense")}>＋ Request extra funds</button>}
        </div>
        <ExpenseRows expenses={fundRequestPageRecords} detailed onApprove={role === "Owner" || role === "ProjectManager" ? (expense) => { setExpenseApprovalMethod("Online"); setExpenseForApproval(expense); } : undefined} onDecline={role === "Owner" || role === "ProjectManager" ? (expense) => { void onExpenseStatus(expense, "Declined"); } : undefined} onEdit={setExpenseForEdit} canReview={canReviewFundRequest} canEdit={canEditExpense} />
        <RecordPagination page={currentFundRequestPage} totalItems={fundRequests.length} pageSize={expenseMaterialPageSize} onPageChange={setFundRequestPage} />
      </section>
      <section className="panel feature-panel">
        <div className="list-toolbar"><div><span className="panel-kicker">MONEY IN MOTION</span><h2 className="list-title">Expenses & receipts</h2></div>
          <div className="toolbar-actions">
            <select className="select-button" aria-label="Filter expenses by project" value={expenseProjectFilter} onChange={(event) => setExpenseProjectFilter(event.target.value)}><option value="All">All projects</option>{data.projects.map((project) => <option key={project.id} value={project.name}>{project.name}</option>)}</select>
            {(role === "Owner" || role === "ProjectManager") && <select className="select-button" aria-label="Filter expenses by team member" value={expenseMemberFilter} onChange={(event) => setExpenseMemberFilter(event.target.value)}>
              <option value="All">All team members</option>
              {expenseTeamMembers.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>}
            <label className="work-progress-date-filter"><DateInput aria-label="Filter expenses by date" value={expenseDateFilter} onChange={(event) => setExpenseDateFilter(event.currentTarget.value)} onClear={() => setExpenseDateFilter("")} /></label>
            {role === "Employee" && <button className="button button-primary" onClick={() => onCreate("expense-log")}>＋ Log expense</button>}
            {role === "ProjectManager" && <button className="button button-primary" onClick={() => onCreate("expense-log")}>＋ Log expense</button>}
            {role === "Owner" && <button className="button button-primary" onClick={() => onCreate("expense-log")}>＋ Log expense</button>}
          </div>
        </div>
        <ExpenseRows expenses={expensePageRecords} detailed onEdit={setExpenseForEdit} canEdit={canEditExpense} />
        <RecordPagination page={currentExpensePage} totalItems={filteredExpenses.length} pageSize={expenseMaterialPageSize} onPageChange={setExpensePage} />
      </section>
    </>}
    {page === "Progress Updates" && <section className="panel feature-panel"><div className="feature-intro"><div><span className="panel-kicker">FIELD REPORTING</span><h2>Progress updates</h2><p>Keep owners and clients up to date with work completed on site.</p></div><button className="button button-primary" onClick={() => onCreate("progress")}>＋ Submit daily update</button></div><div className="list-toolbar"><span className="panel-kicker">ASSIGNED SITE UPDATES</span><div className="toolbar-actions"><select className="select-button" aria-label="Filter progress updates by project" value={workProgressProject} onChange={(event) => { setWorkProgressProject(event.target.value); setSelectedWorkProgress(null); }}><option value="All">All projects</option>{scopedProjects.map((project) => <option key={project.id} value={project.name}>{project.name}</option>)}</select><div className="work-progress-date-filter"><DateInput aria-label="Filter progress updates by date" value={workProgressDate} onChange={(event) => { setWorkProgressDate(event.currentTarget.value); setSelectedWorkProgress(null); }} onClear={() => { setWorkProgressDate(""); setSelectedWorkProgress(null); }} /></div></div></div>{engineerUpdates.length > 0
      ? <div className="progress-update-list">{progressUpdateViewItems.map(renderProgressRow)}</div>
      : <div className="inline-empty">{workProgressDate ? "No work progress updates were shared on this date." : "No work progress updates have been shared yet."}</div>}
      {hasMoreProgressUpdates && (typeof IntersectionObserver === "undefined"
        ? <button className="button button-outline projects-load-fallback" type="button" onClick={() => setProgressUpdateCount((count) => Math.min(count + recordsPerPage, engineerUpdates.length))}>Load {recordsPerPage} more updates</button>
        : <div ref={progressUpdateSentinelRef} className="projects-load-sentinel" role="status" aria-live="polite">Scroll to load more updates</div>)}</section>}
    {page === "Materials" && <>
      {role === "ProjectManager" && <section className="panel feature-panel">
        <div className="list-toolbar"><div><span className="panel-kicker">MATERIAL CATEGORIES</span><h2 className="list-title">Company material categories</h2></div><div className="toolbar-actions">
          <button className="button button-outline" onClick={() => onCreate("material-category")}>＋ Add category</button>
        </div></div>
        {data.materialCategories.length ? <div className="data-table-wrap"><table className="data-table"><thead><tr><th>Category</th><th>Created by</th><th>Created</th></tr></thead><tbody>
          {materialCategoryPageRecords.map((category) => <tr key={category.id}><td>{category.name}</td><td>{category.createdBy || "—"}</td><td>{new Date(category.createdAt).toLocaleString()}</td></tr>)}
        </tbody></table></div> : <p className="people-empty">No material categories have been created yet.</p>}
        <RecordPagination page={currentMaterialCategoryPage} totalItems={data.materialCategories.length} pageSize={materialRecordsPerPage} onPageChange={setMaterialCategoryPage} />
      </section>}
      {role === "ProjectManager" && <section className="panel feature-panel">
        <div className="list-toolbar"><div><span className="panel-kicker">COMPANY MATERIALS</span><h2 className="list-title">Materials available to the company</h2></div><div className="toolbar-actions">
          <button className="button button-outline" onClick={() => onCreate("material")}>＋ Record materials</button>
        </div></div>
        {data.materials.length ? <div className="data-table-wrap"><table className="data-table"><thead><tr><th>Material</th><th>Category</th><th>Received</th><th>Used</th><th>In stock</th><th>Last updated</th></tr></thead><tbody>
          {materialPageRecords.map((material) => <tr key={material.id}><td>{material.material}</td><td>{material.category || "—"}</td><td>{material.received}</td><td>{material.used}</td><td>{material.stock}</td><td>{material.lastUpdated}</td></tr>)}
        </tbody></table></div> : <p className="people-empty">No company materials have been recorded yet.</p>}
        <RecordPagination page={currentMaterialPage} totalItems={data.materials.length} pageSize={materialRecordsPerPage} onPageChange={setMaterialPage} />
      </section>}
      <section className="panel feature-panel">
        <div className="list-toolbar"><div><span className="panel-kicker">ASSIGNED & REQUESTED MATERIALS</span><h2 className="list-title">Assigned and requested materials</h2></div><div className="toolbar-actions">
          <select className="select-button" aria-label="Filter assigned materials and requests by project" value={materialProjectFilter} onChange={(event) => setMaterialProjectFilter(event.target.value)}><option value="All">All projects</option>{scopedProjects.map((project) => <option key={project.id} value={project.name}>{project.name}</option>)}</select>
          <select className="select-button" aria-label="Filter assignments and requests by status" value={materialActivityStatusFilter} onChange={(event) => setMaterialActivityStatusFilter(event.target.value)}><option value="All">All statuses</option><option>Assigned</option><option>Pending review</option><option>Approved</option><option>Declined</option></select>
          {role === "ProjectManager" && <button className="button button-outline" onClick={() => onCreate("material-allocation")}>＋ Assign materials</button>}
          {role === "Employee" && <button className="button button-primary" onClick={() => onCreate("material-request")}>＋ Request material</button>}
        </div></div>
        {materialAssignmentRows.length ? <div className="data-table-wrap"><table className="data-table"><thead><tr><th>Type</th><th>Material</th><th>Project / site</th><th>Quantity / balance</th><th>Submitted by</th><th>Date</th><th>Status</th><th>Note</th><th>Actions</th></tr></thead><tbody>
          {materialAssignmentPageRecords.map((item) => <tr key={item.id}><td>{item.type}</td><td>{item.material}</td><td>{item.project}</td><td>{item.quantity}</td><td>{item.submittedBy}</td><td>{item.date}</td><td><StatusBadge status={item.status} />{(item.request?.editedAt || item.allocation?.editedAt) && <span className="expense-edited-badge">Edited</span>}</td><td>{item.note || "—"}</td><td>{item.canEdit && item.allocation && <button className="icon-button material-edit-button" type="button" aria-label={`Edit material assignment for ${item.material}`} title="Edit assignment" onClick={() => setMaterialAllocationForEdit(item.allocation!)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" /></svg></button>}{item.canEditRequest && item.request && <button className="icon-button material-edit-button" type="button" aria-label={`Edit material request for ${item.material}`} title="Edit request" onClick={() => setMaterialRequestForEdit(item.request!)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" /></svg></button>}</td></tr>)}
        </tbody></table></div> : <p className="people-empty">No assigned materials or requests match this filter.</p>}
        <RecordPagination page={currentMaterialAssignmentPage} totalItems={materialAssignmentRows.length} pageSize={materialRecordsPerPage} onPageChange={setMaterialAssignmentPage} />
      </section>
      <section className="panel feature-panel">
        <div className="list-toolbar"><div><span className="panel-kicker">MATERIAL LOGS</span><h2 className="list-title">Material usage logs</h2></div><div className="toolbar-actions">
          <select className="select-button" aria-label="Filter material logs by project" value={materialLogProjectFilter} onChange={(event) => setMaterialLogProjectFilter(event.target.value)}><option value="All">All projects</option>{scopedProjects.map((project) => <option key={project.id} value={project.name}>{project.name}</option>)}</select>
          {(role === "Employee" || role === "ProjectManager" || role === "Owner") && <button className="button button-primary" onClick={() => onCreate("material-log")}>＋ Log material use</button>}
        </div></div>
        {visibleMaterialLogs.length ? <div className="data-table-wrap"><table className="data-table"><thead><tr><th>Material</th><th>Project / site</th><th>Used</th><th>Engineer</th><th>Logged</th><th>Note</th><th>Actions</th></tr></thead><tbody>
          {materialLogPageRecords.map((log) => <tr key={log.id}><td>{log.material}</td><td>{log.project}</td><td>{log.quantity} {log.unit}</td><td>{log.engineer}</td><td>{log.loggedAt}</td><td>{log.note || "—"}{log.editedAt && <span className="expense-edited-badge">Edited</span>}</td><td>{canEditMaterialLog(log) && <button className="icon-button material-edit-button" type="button" aria-label={`Edit material usage for ${log.material}`} title="Edit log" onClick={() => setMaterialLogForEdit(log)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" /></svg></button>}</td></tr>)}
        </tbody></table></div> : <p className="people-empty">No material usage logs match this filter.</p>}
        <RecordPagination page={currentMaterialLogPage} totalItems={visibleMaterialLogs.length} pageSize={materialRecordsPerPage} onPageChange={setMaterialLogPage} />
      </section>
    </>}
    {page === "Attendance" && <AttendancePage data={data} role={role} currentUser={currentUser} onSubmit={onAttendanceSubmit} onRegularize={onAttendanceRegularize} onReviewRequest={onAttendanceRequestReview} onReviewLeaveRequest={onAttendanceLeaveReview} />}
    {page === "Site Visits" && <SiteVisitsPage visits={data.siteVisits} projects={projects} role={role} currentUser={currentUser} onAction={onVisitStatus} onCheckIn={onVisitCheckIn} />}
    {page === "Work Requests" && <WorkRequestsPage role={role} currentUser={currentUser} projects={data.projects} refreshKey={workRequestsRefresh} onToast={onToast} />}
    {page === "Reports" && <ReportsPage role={role} />}
    {page === "Settings" && <>
      <section className="panel palette-settings">
        <div className="panel-heading compact"><div><span className="panel-kicker">PERSONAL APPEARANCE</span><h2>Color palette</h2></div><span className="palette-scope-label">Saved per user</span></div>
        <p className="palette-settings-copy">Choose the colors for your account. Your selection is saved in this browser and does not change other users' palettes.</p>
        <PalettePicker onError={onToast} />
      </section>
    </>}
    {page === "Logs" && role === "Owner" && <section className="panel backup-history owner-audit-history">
      <div className="panel-heading compact"><div><span className="panel-kicker">OWNER ACTIVITY</span><h2>Audit log</h2></div><button className="button button-outline" disabled={auditLogsLoading} onClick={() => void loadOwnerAuditLogs()}>{auditLogsLoading ? "Refreshing…" : "Refresh"}</button></div>
      {auditLogsError
        ? <p className="palette-settings-copy" role="alert">{auditLogsError}</p>
        : ownerAuditLogs.length > 0
          ? <><div className="backup-list">{visibleAuditLogs.map((entry) => <article className="backup-row" key={entry.id}><span className="backup-file">↻</span><div><strong>{entry.action} {entry.resource}{entry.target ? ` · ${entry.target}` : ""}</strong><small>{entry.ownerName} ({entry.ownerEmail}) · {new Date(entry.createdAt).toLocaleString()}</small></div></article>)}</div><RecordPagination page={currentAuditLogsPage} totalItems={ownerAuditLogs.length} pageSize={auditLogsPerPage} onPageChange={setAuditLogsPage} /></>
          : <p className="palette-settings-copy">{auditLogsLoading ? "Loading owner activity…" : "No owner actions have been recorded yet."}</p>}
    </section>}
    {page === "People" && (role === "Owner" || role === "ProjectManager") && <section className="panel feature-panel">
      {selectedTeamMember ? <>
        <div className="list-toolbar engineer-details-header"><div><span className="panel-kicker">{selectedEngineer ? "SITE ENGINEER DETAILS" : selectedProjectManager ? "PROJECT MANAGER DETAILS" : "CLIENT DETAILS"}</span><h2 className="list-title">{selectedTeamMember.name}</h2></div><button className="button button-outline" onClick={() => { setSelectedEngineerId(null); setSelectedProjectManagerId(null); setSelectedClientId(null); }}>← Back to people</button></div>
        <div className="engineer-details-actions"><button className="button button-outline" onClick={() => setPersonBeingEdited(selectedTeamMember)}>Edit {selectedEngineer ? "engineer" : selectedProjectManager ? "project manager" : "client"}</button><button className="button button-danger" onClick={() => setPersonPendingDeletion(selectedTeamMember)}>Delete {selectedEngineer ? "engineer" : selectedProjectManager ? "project manager" : "client"}</button></div>
        <div className="engineer-profile-grid">
          <article><span>Full name</span><strong>{selectedTeamMember.name}</strong></article>
          <article><span>Email</span><strong>{selectedTeamMember.email}</strong></article>
          <article><span>Phone number</span><strong>{selectedTeamMember.phone || "Not provided"}</strong></article>
          <article><span>{selectedProjectManager ? "Workspace projects" : selectedEngineer ? "Assigned sites" : "Assigned projects"}</span><strong>{selectedTeamProjects.length}</strong></article>
        </div>
        {selectedTeamProjects.length > 0
          ? <div className="engineer-site-list">{selectedTeamProjects.map((project) => {
            const expanded = expandedSiteId === project.id;
            const siteMaterials = data.materials.filter((material) => material.project === project.name);
            return <article className={`engineer-site-card ${expanded ? "engineer-site-expanded" : ""}`} key={project.id}>
              <div className="engineer-site-row">
                <div><strong>{project.name}</strong><span>{project.site} · {project.status}</span></div>
                <div className="engineer-site-actions">
                  <button className="icon-button engineer-site-toggle" type="button" aria-label={`${expanded ? "Hide" : "Show"} details for ${project.name}`} aria-expanded={expanded} aria-controls={`site-details-${project.id}`} onClick={() => setExpandedSiteId(expanded ? null : project.id)}>{expanded ? "⌃" : "⌄"}</button>
                </div>
              </div>
              {expanded && <div className="engineer-site-details" id={`site-details-${project.id}`}>
                <div><span>Assigned engineers</span><strong>{getProjectEngineers(project).join(", ") || "Not assigned"}</strong></div>
                <div><span>Client</span><strong>{project.client}</strong></div>
                <div><span>Progress</span><strong>{project.progress}%</strong></div>
                <div><span>Status</span><strong>{project.status}</strong></div>
                {selectedEngineer && <div className="engineer-site-materials"><span>Materials</span>{siteMaterials.length > 0
                  ? <ul>{siteMaterials.map((material) => <li key={material.id}><strong>{material.material}</strong><span>Received {material.received} · Used {material.used} · In stock {material.stock}</span></li>)}</ul>
                  : <p>No materials recorded for this site.</p>}</div>}
                {!selectedProjectManager && <button className="button button-danger engineer-site-unassign" type="button" disabled={unassigningProjectId === project.id} onClick={() => setProjectPendingUnassignment(project)}>{unassigningProjectId === project.id ? "Unassigning…" : `Unassign ${selectedEngineer ? "site" : "project"}`}</button>}
              </div>}
            </article>;
          })}</div>
          : <p className="people-empty">No {selectedEngineer ? "sites are currently assigned to this engineer." : selectedProjectManager ? "projects are available in the workspace." : "projects are currently assigned to this client."}</p>}
      </> : <>
        <div className="list-toolbar"><div><span className="panel-kicker">YOUR TEAM</span><h2 className="list-title">People</h2></div></div>
        <section className="people-section"><div className="people-section-heading"><h3 className="people-section-title">Site Engineers &amp; Project Managers</h3>{(role === "Owner" || role === "ProjectManager") && <button className="button button-primary" type="button" onClick={() => onCreatePerson("Site Engineer")}>＋ Add team member</button>}</div>{renderPeople(data.people.filter((person) => person.role === "Site Engineer" || person.role === "Project Manager"), true)}</section>
        <section className="people-section"><div className="people-section-heading"><h3 className="people-section-title">Clients</h3>{(role === "Owner" || role === "ProjectManager") && <button className="button button-primary" type="button" onClick={() => onCreatePerson("Client")}>＋ Add client</button>}</div>{renderPeople(data.people.filter((person) => person.role === "Client"))}</section>
      </>}
    </section>}
    {page === "Work Progress" && (role === "Client" || role === "Owner" || role === "ProjectManager") && <section className="panel feature-panel">
      <div className="list-toolbar work-progress-toolbar"><div><span className="panel-kicker">{role === "Client" ? "FROM YOUR PROJECT TEAM" : "SITE TEAM UPDATES"}</span><h2 className="list-title">Work progress</h2><p className="feature-subtitle">{role === "Client" ? "Updates and photos shared by your project team." : "Review site updates and share work completed at your projects."}</p></div><div className="toolbar-actions work-progress-toolbar-actions"><div className="work-progress-filters"><select className="select-button" aria-label="Filter work progress by project" value={workProgressProject} onChange={(event) => { setWorkProgressProject(event.target.value); setSelectedWorkProgress(null); }}><option value="All">All projects</option>{scopedProjects.map((project) => <option key={project.id} value={project.name}>{project.name}</option>)}</select>{role !== "Client" && <select className="select-button" aria-label="Filter work progress by team member" value={workProgressMember} onChange={(event) => { setWorkProgressMember(event.target.value); setSelectedWorkProgress(null); }}><option value="All">All team members</option>{expenseTeamMembers.map((name) => <option key={name} value={name}>{name}</option>)}</select>}<div className="work-progress-date-filter"><DateInput aria-label="Filter work progress by date" value={workProgressDate} onChange={(event) => { setWorkProgressDate(event.currentTarget.value); setSelectedWorkProgress(null); }} onClear={() => { setWorkProgressDate(""); setSelectedWorkProgress(null); }} /></div></div>{role !== "Client" && <button className="button button-primary" type="button" onClick={() => onCreate("progress")}>＋ Submit work update</button>}</div></div>
      {workProgressPageItems.length > 0
        ? <div className="progress-update-list">{workProgressPageItems.map(renderProgressRow)}</div>
        : loadingWorkProgress
          ? <div className="inline-empty">Loading work progress…</div>
          : <div className="inline-empty">{workProgressProject !== "All" ? `No work progress updates were shared for ${workProgressProject}${workProgressDate ? " on this date" : ""}.` : workProgressDate ? "No work progress updates were shared on this date." : "No work progress updates have been shared yet."}</div>}
      {workProgressLoadError ? <div className="projects-load-error" role="alert">{workProgressLoadError} <button className="text-link" type="button" onClick={() => void loadWorkProgressPage(workProgressPageItems.length, workProgressPageItems.length === 0)}>Retry</button></div>
        : hasMoreWorkProgress && (typeof IntersectionObserver === "undefined"
          ? <button className="button button-outline projects-load-fallback" type="button" onClick={() => void loadWorkProgressPage(workProgressPageItems.length, false)} disabled={loadingWorkProgress}>{loadingWorkProgress ? "Loading…" : `Load ${workProgressPageSize} more updates`}</button>
          : <div ref={workProgressSentinelRef} className="projects-load-sentinel" role="status" aria-live="polite">{loadingWorkProgress ? "Loading work progress…" : "Scroll to load more updates"}</div>)}
    </section>}
    {(page === "Work Progress" || page === "Progress Updates") && selectedWorkProgress && <div className="client-progress-gallery-scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedWorkProgress(null); }}>
      <section className="client-progress-gallery" role="dialog" aria-modal="true" aria-label={`${activeWorkProgressPhoto?.project ?? selectedWorkProgress.project} progress photos`}>
        <header className="client-progress-gallery-header"><strong>{activeWorkProgressPhoto?.project ?? selectedWorkProgress.project} - Progress Photos</strong>{activeWorkProgressPhoto?.attachment && <button className="button button-outline" type="button" onClick={() => void downloadWorkProgressPhoto(activeWorkProgressPhoto, workProgressPhotoIndex)}>↓ Download</button>}<button type="button" aria-label="Close progress photos" onClick={() => setSelectedWorkProgress(null)}>×</button></header>
        <div className="client-progress-gallery-stage">
          {activeWorkProgressPhoto?.attachment
            ? <img src={activeWorkProgressPhoto.attachment} alt={`Progress update: ${activeWorkProgressPhoto.description || activeWorkProgressPhoto.project}`} />
            : <p>No photos are available for this progress update.</p>}
          {selectedWorkProgressPhotos.length > 1 && <>
            <button type="button" className="client-progress-gallery-arrow previous" aria-label="Previous progress photo" onClick={() => setWorkProgressPhotoIndex((index) => (index - 1 + selectedWorkProgressPhotos.length) % selectedWorkProgressPhotos.length)}>‹</button>
            <button type="button" className="client-progress-gallery-arrow next" aria-label="Next progress photo" onClick={() => setWorkProgressPhotoIndex((index) => (index + 1) % selectedWorkProgressPhotos.length)}>›</button>
          </>}
        </div>
        <div className="client-progress-gallery-caption">
          <span>{activeWorkProgressPhoto?.description || activeWorkProgressPhoto?.action || selectedWorkProgress.description || selectedWorkProgress.action}</span>
          <small>Uploaded by <strong>{selectedWorkProgress.actor}</strong> · <strong>{selectedWorkProgress.createdAt ? new Date(selectedWorkProgress.createdAt).toLocaleString() : selectedWorkProgress.time}</strong>{selectedWorkProgressPhotos.length ? ` · Image ${workProgressPhotoIndex + 1} of ${selectedWorkProgressPhotos.length}` : ` · ${selectedWorkProgress.project}`}</small>
        </div>
      </section>
    </div>}
    {page === "Timeline" && <section className="panel feature-panel"><div className="list-toolbar"><div><span className="panel-kicker">PROJECT ACTIVITY</span><h2 className="list-title">Project timeline & updates</h2></div><div className="toolbar-actions"><select className="select-button" aria-label="Filter project timeline by project" value={timelineProject} onChange={(event) => setTimelineProject(event.target.value)}><option value="All">All projects</option>{scopedProjects.map((project) => <option key={project.id} value={project.name}>{project.name}</option>)}</select><StatusBadge status="In progress" /></div></div><div className="timeline full-timeline">{timelineViewItems.map((item) => <div className="timeline-item timeline-done" key={item.id}><div className="timeline-marker">✓</div><div className="timeline-date">{item.createdAt ? new Date(item.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : item.time}</div><div className="timeline-content"><strong>{item.description || item.action}</strong><span>{item.project} · {item.actor}</span></div></div>)}</div>{hasMoreTimelineItems && (typeof IntersectionObserver === "undefined"
      ? <button className="button button-outline projects-load-fallback" type="button" onClick={() => setTimelineCount((count) => Math.min(count + recordsPerPage, timelineItems.length))}>Load {recordsPerPage} more updates</button>
      : <div ref={timelineSentinelRef} className="projects-load-sentinel" role="status" aria-live="polite">Scroll to load more updates</div>)}</section>}
    {page === "Feedback" && (role === "Owner" || role === "ProjectManager" || role === "Employee") && <section className="panel feature-panel"><div className="panel-heading compact"><div><span className="panel-kicker">CLIENT VOICE</span><h2>Project feedback & reviews</h2></div><span className="backup-count">{data.feedback.length} reviews</span></div><div className="quote-list">{feedbackPageRecords.map((item) => <article className="feedback-review" key={item.id}><span className="avatar">{initials(item.client)}</span><div><div className="review-title"><strong>{item.client}</strong><span className="aside-stars">{"★".repeat(item.rating)}</span></div><p>{item.comment}</p><small>{item.project} · {item.date}</small></div></article>)}</div><RecordPagination page={currentFeedbackPage} totalItems={data.feedback.length} pageSize={recordsPerPage} onPageChange={setFeedbackPage} /></section>}
    {page === "Feedback" && role === "Client" && <section className="panel feature-panel feedback-layout"><div><span className="panel-kicker">YOUR VOICE MATTERS</span><h2 className="list-title">Share your review</h2><p className="feature-subtitle">Your rating and comment will be saved for the project owner, then you’ll continue to Google to post it publicly.</p><form className="feedback-form" onSubmit={(event) => void submitClientFeedback(event)}><label>Project<select name="project" required defaultValue={scopedProjects[0]?.name}>{scopedProjects.map((item) => <option key={item.id} value={item.name}>{item.name}</option>)}</select></label><label>Your rating<div className="rating-stars" role="radiogroup" aria-label="Rate your experience">{[1, 2, 3, 4, 5].map((star) => <button type="button" key={star} aria-label={`${star} stars`} aria-checked={rating === star} role="radio" className={star <= rating ? "star-selected" : ""} disabled={feedbackSubmitting} onClick={() => setRating(star)}>★</button>)}</div><input type="hidden" name="rating" value={rating} /></label><label>Your review<textarea name="comment" required rows={4} maxLength={2000} placeholder="Share your experience with the project team..." /></label><button className="button button-primary" type="submit" disabled={feedbackSubmitting || !scopedProjects.length}>{feedbackSubmitting ? "Submitting…" : "Post review on Google ↗"}</button></form></div><aside className="feedback-aside"><span>★</span><p>Your review will be saved for the project owner before you continue to Google.</p><strong>Vanya BuildTrack</strong><small>BuildTrack and Google reviews</small></aside></section>}
    {personBeingEdited && <div className="modal-scrim" role="presentation" onMouseDown={(event) => { if (!personUpdateBusy && event.target === event.currentTarget) setPersonBeingEdited(null); }}>
      <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="edit-person-title">
        <div className="modal-heading"><div><span className="panel-kicker">YOUR TEAM</span><h2 id="edit-person-title">Edit {personBeingEdited.name}</h2></div><button className="icon-button modal-close" aria-label="Close dialog" disabled={personUpdateBusy} onClick={() => setPersonBeingEdited(null)}>×</button></div>
        <form onSubmit={(event) => void submitPersonUpdate(event)}>
          <label>Full name<input name="name" required defaultValue={personBeingEdited.name} /></label>
          <label>Email<input name="email" type="email" required defaultValue={personBeingEdited.email} /></label>
          <label>Phone number<div className="phone-input-prefix"><span>+91</span><input name="phone" type="tel" inputMode="numeric" pattern="[0-9]{10}" maxLength={10} autoComplete="tel" defaultValue={(personBeingEdited.phone ?? "").replace(/^\+91/, "")} placeholder="98765 43210" /></div></label>
          <div className="modal-actions"><button className="button button-outline" type="button" disabled={personUpdateBusy} onClick={() => setPersonBeingEdited(null)}>Cancel</button><button className="button button-primary" type="submit" disabled={personUpdateBusy}>{personUpdateBusy ? "Saving…" : "Save changes"}</button></div>
        </form>
      </section>
    </div>}
    {projectPendingUnassignment && <div className="modal-scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setProjectPendingUnassignment(null); }}>
      <section className="modal-card delete-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="unassign-confirm-title" aria-describedby="unassign-confirm-description">
        <div className="modal-heading"><div><span className="panel-kicker">CONFIRM SITE CHANGE</span><h2 id="unassign-confirm-title">Unassign {projectPendingUnassignment.name}?</h2></div><button className="icon-button modal-close" aria-label="Cancel unassign" onClick={() => setProjectPendingUnassignment(null)}>×</button></div>
        <p id="unassign-confirm-description">This {selectedEngineer ? "site" : "project"} will no longer be assigned to {selectedTeamMember?.name}.</p>
        <div className="modal-actions"><button className="button button-outline" onClick={() => setProjectPendingUnassignment(null)}>Cancel</button><button className="button button-danger" onClick={() => {
          const project = projectPendingUnassignment;
          setProjectPendingUnassignment(null);
          setUnassigningProjectId(project.id);
          const unassign = selectedClient
            ? onUnassignClientProject(selectedClient, project)
            : selectedEngineer ? onUnassignEngineerProject(selectedEngineer, project) : Promise.resolve();
          void unassign.finally(() => setUnassigningProjectId(null));
        }}>Unassign {selectedEngineer ? "site" : "project"}</button></div>
      </section>
    </div>}
    {personPendingDeletion && <div className="modal-scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setPersonPendingDeletion(null); }}>
      <section className="modal-card delete-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="delete-confirm-title" aria-describedby="delete-confirm-description">
        <div className="modal-heading"><div><span className="panel-kicker">CONFIRM DELETE</span><h2 id="delete-confirm-title">Remove {personPendingDeletion.name}?</h2></div><button className="icon-button modal-close" aria-label="Cancel delete" onClick={() => setPersonPendingDeletion(null)}>×</button></div>
        <p id="delete-confirm-description">{personPendingDeletion.role === "Site Engineer" ? "This will remove the engineer from your team list and revoke their sign-in access. This action cannot be undone." : personPendingDeletion.role === "Project Manager" ? "This will remove the project manager from your team list and revoke their sign-in access. This action cannot be undone." : "This will remove the client from your team list and revoke their sign-in access. This action cannot be undone."}</p>
        <div className="modal-actions"><button className="button button-outline" onClick={() => setPersonPendingDeletion(null)}>Cancel</button><button className="button button-danger" onClick={() => { const person = personPendingDeletion; setPersonPendingDeletion(null); if (selectedEngineerId === person.id) setSelectedEngineerId(null); if (selectedProjectManagerId === person.id) setSelectedProjectManagerId(null); if (selectedClientId === person.id) setSelectedClientId(null); onRemovePerson(person); }}>{personPendingDeletion.role === "Site Engineer" ? "Delete engineer" : personPendingDeletion.role === "Project Manager" ? "Delete project manager" : "Delete client"}</button></div>
      </section>
    </div>}
    {expenseAllocationForEdit && <div className="modal-scrim" role="presentation" onMouseDown={(event) => { if (!allocationEditBusy && event.target === event.currentTarget) setExpenseAllocationForEdit(null); }}>
      <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="fund-allocation-edit-title">
        <div className="modal-heading"><div><span className="panel-kicker">FUND ASSIGNMENT</span><h2 id="fund-allocation-edit-title">Edit assigned funds</h2></div><button className="icon-button modal-close" type="button" aria-label="Close dialog" disabled={allocationEditBusy} onClick={() => setExpenseAllocationForEdit(null)}>×</button></div>
        <p>{formatCurrency(expenseAllocationForEdit.spentAmount)} already spent · {formatCurrency(expenseAllocationForEdit.remainingAmount)} remaining</p>
        <form onSubmit={(event) => void submitExpenseAllocationEdit(event)}>
          <label>Assigned to<select name="assigneeId" required defaultValue={data.people.find((person) => person.name === expenseAllocationForEdit.engineer && person.role === (expenseAllocationForEdit.assigneeRole ?? "Site Engineer"))?.id ?? ""}>{data.people.filter((person) => person.role === "Site Engineer" || person.role === "Project Manager").map((person) => <option key={person.id} value={person.id}>{person.name} · {person.role}</option>)}</select></label>
          <label>Project / site<select name="project" defaultValue={expenseAllocationForEdit.project ?? ""}><option value="">No project</option>{projects.map((project) => <option key={project.id} value={project.name}>{project.name}</option>)}</select></label>
          <label>Assigned amount (INR)<input name="amount" type="number" min={Math.max(0.01, expenseAllocationForEdit.spentAmount)} step="0.01" defaultValue={expenseAllocationForEdit.amount} required /></label>
          <label>Assignment date<DateInput name="date" defaultValue={toDateInputValue(expenseAllocationForEdit.assignedAt)} max={toDateInputValue()} required /></label>
          <label>Payment method<select name="paymentMethod" value={expenseAllocationEditMethod} onChange={(event) => setExpenseAllocationEditMethod(event.currentTarget.value === "Online" ? "Online" : "Cash")} disabled={allocationEditBusy}><option value="Cash">Cash</option><option value="Online">Online</option></select></label>
          {expenseAllocationEditMethod === "Online" && expenseAllocationForEdit.receipt && <ImageAttachments images={[expenseAllocationForEdit.receipt]} label={`${expenseAllocationForEdit.engineer} fund assignment receipt`} />}
          {expenseAllocationEditMethod === "Online" && <label>Payment image{!expenseAllocationForEdit.receipt ? " (required)" : " (optional)"}<input name="receipt" type="file" accept="image/*" required={!expenseAllocationForEdit.receipt} disabled={allocationEditBusy} /><small>Leave empty to keep the current receipt.</small></label>}
          <div className="modal-actions"><button className="button button-outline" type="button" disabled={allocationEditBusy} onClick={() => setExpenseAllocationForEdit(null)}>Cancel</button><button className="button button-primary" type="submit" disabled={allocationEditBusy}>{allocationEditBusy ? "Saving…" : "Save changes"}</button></div>
        </form>
      </section>
    </div>}
    {materialAllocationForEdit && <div className="modal-scrim" role="presentation" onMouseDown={(event) => { if (!allocationEditBusy && event.target === event.currentTarget) setMaterialAllocationForEdit(null); }}>
      <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="material-allocation-edit-title">
        <div className="modal-heading"><div><span className="panel-kicker">MATERIAL ASSIGNMENT</span><h2 id="material-allocation-edit-title">Edit assigned material</h2></div><button className="icon-button modal-close" type="button" aria-label="Close dialog" disabled={allocationEditBusy} onClick={() => setMaterialAllocationForEdit(null)}>×</button></div>
        <p>{materialAllocationForEdit.usedQuantity} {materialAllocationForEdit.unit} used · {materialAllocationForEdit.returnedQuantity ?? 0} {materialAllocationForEdit.unit} returned</p>
        <form onSubmit={(event) => void submitMaterialAllocationEdit(event)}>
          <label>Material<select name="material" required disabled={allocationEditBusy || materialAllocationForEdit.usedQuantity > 0 || (materialAllocationForEdit.returnedQuantity ?? 0) > 0} defaultValue={materialAllocationForEdit.material}>
            {!data.materials.some((material) => material.material === materialAllocationForEdit.material) && <option value={materialAllocationForEdit.material}>{materialAllocationForEdit.material}</option>}
            {data.materials.map((material) => <option key={material.id} value={material.material}>{material.material} · {material.stock}</option>)}
          </select></label>
          <label>Project / site<select name="project" required disabled={allocationEditBusy || materialAllocationForEdit.usedQuantity > 0 || (materialAllocationForEdit.returnedQuantity ?? 0) > 0} defaultValue={materialAllocationForEdit.project}>{projects.map((project) => <option key={project.id} value={project.name}>{project.name}</option>)}</select></label>
          <label>Assigned quantity<input name="quantity" type="number" min={Math.max(0.001, materialAllocationForEdit.usedQuantity + (materialAllocationForEdit.returnedQuantity ?? 0))} step="0.001" defaultValue={materialAllocationForEdit.quantity} required /></label>
          <small>The unit follows the selected company material.</small>
          {(materialAllocationForEdit.usedQuantity > 0 || (materialAllocationForEdit.returnedQuantity ?? 0) > 0) && <small>Material and project are locked after usage or returns. Quantity changes update company stock and must cover used and returned amounts.</small>}
          <div className="modal-actions"><button className="button button-outline" type="button" disabled={allocationEditBusy} onClick={() => setMaterialAllocationForEdit(null)}>Cancel</button><button className="button button-primary" type="submit" disabled={allocationEditBusy}>{allocationEditBusy ? "Saving…" : "Save changes"}</button></div>
        </form>
      </section>
    </div>}
    {paymentForEdit && <div className="modal-scrim" role="presentation" onMouseDown={(event) => { if (!paymentEditBusy && event.target === event.currentTarget) setPaymentForEdit(null); }}>
      <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="payment-edit-title" key={paymentForEdit.id}>
        <div className="modal-heading"><div><span className="panel-kicker">RECORDED PAYMENT</span><h2 id="payment-edit-title">Edit payment</h2></div><button className="icon-button modal-close" type="button" aria-label="Close dialog" disabled={paymentEditBusy} onClick={() => setPaymentForEdit(null)}>×</button></div>
        <form onSubmit={(event) => void submitPaymentEdit(event)}>
          <label>Project / site<select name="project" required defaultValue={paymentForEdit.project}>{projects.map((project) => <option key={project.id} value={project.name}>{project.name}</option>)}</select></label>
          <label>Amount (INR)<input name="amount" type="number" min="0.01" step="0.01" defaultValue={paymentForEdit.amount} required /></label>
          <label>Payment date<DateInput name="date" defaultValue={toDateInputValue(paymentForEdit.date)} max={toDateInputValue()} required /></label>
          <label>Payment method<select name="method" value={paymentEditMethod} onChange={(event) => setPaymentEditMethod(event.currentTarget.value === "Online" ? "Online" : "Cash")} disabled={paymentEditBusy}><option value="Cash">Cash</option><option value="Online">Online</option></select></label>
          {paymentForEdit.proofImage && <ImageAttachments images={[paymentForEdit.proofImage]} label={`Payment proof uploaded by ${paymentForEdit.recordedBy}`} />}
          {paymentEditMethod === "Online" && <label>Payment proof{paymentForEdit.proofImage ? " (optional)" : " (required)"}<input name="proofImage" type="file" accept="image/*" required={!paymentForEdit.proofImage} disabled={paymentEditBusy} /><small>Leave empty to keep the current proof.</small></label>}
          <label>Note<textarea name="note" rows={3} maxLength={500} defaultValue={paymentForEdit.note ?? ""} /></label>
          <div className="modal-actions"><button className="button button-outline" type="button" disabled={paymentEditBusy} onClick={() => setPaymentForEdit(null)}>Cancel</button><button className="button button-primary" type="submit" disabled={paymentEditBusy}>{paymentEditBusy ? "Saving…" : "Save changes"}</button></div>
        </form>
      </section>
    </div>}
    {paymentRequestForEdit && <div className="modal-scrim" role="presentation" onMouseDown={(event) => { if (!paymentEditBusy && event.target === event.currentTarget) setPaymentRequestForEdit(null); }}>
      <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="payment-request-edit-title" key={paymentRequestForEdit.id}>
        <div className="modal-heading"><div><span className="panel-kicker">PENDING PAYMENT REQUEST</span><h2 id="payment-request-edit-title">Edit payment request</h2></div><button className="icon-button modal-close" type="button" aria-label="Close dialog" disabled={paymentEditBusy} onClick={() => setPaymentRequestForEdit(null)}>×</button></div>
        <form onSubmit={(event) => void submitPaymentRequestEdit(event)}>
          <label>Project / site<select name="project" required defaultValue={paymentRequestForEdit.project}>{projects.map((project) => <option key={project.id} value={project.name}>{project.name}</option>)}</select></label>
          <label>Amount (INR)<input name="amount" type="number" min="0.01" step="0.01" defaultValue={paymentRequestForEdit.amount} required /></label>
          <label>Due date<input name="dueDate" type="date" defaultValue={paymentRequestForEdit.dueDate ?? ""} /></label>
          <label>Note<textarea name="note" rows={3} maxLength={500} defaultValue={paymentRequestForEdit.note ?? ""} /></label>
          <div className="modal-actions"><button className="button button-outline" type="button" disabled={paymentEditBusy} onClick={() => setPaymentRequestForEdit(null)}>Cancel</button><button className="button button-primary" type="submit" disabled={paymentEditBusy}>{paymentEditBusy ? "Saving…" : "Save changes"}</button></div>
        </form>
      </section>
    </div>}
    {expenseForEdit && <div className="modal-scrim" role="presentation" onMouseDown={(event) => { if (!expenseEditBusy && event.target === event.currentTarget) setExpenseForEdit(null); }}>
      <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="expense-edit-title">
        <div className="modal-heading"><div><span className="panel-kicker">{isLoggedExpense(expenseForEdit) ? "LOGGED EXPENSE" : "EXTRA FUNDS REQUEST"}</span><h2 id="expense-edit-title">Edit expense</h2></div><button className="icon-button modal-close" type="button" aria-label="Close dialog" disabled={expenseEditBusy} onClick={() => setExpenseForEdit(null)}>×</button></div>
        <form onSubmit={(event) => void submitExpenseEdit(event)}>
          <label>Project<select name="project" required={isLoggedExpense(expenseForEdit)} defaultValue={expenseForEdit.project ?? ""}>
            {!isLoggedExpense(expenseForEdit) && <option value="">No project</option>}
            {projects.map((project) => <option key={project.id} value={project.name}>{project.name}</option>)}
          </select></label>
          <label>Expense description<input name="description" defaultValue={expenseForEdit.description} required /></label>
          <label>Amount (INR)<input name="amount" type="number" min="0.01" step="0.01" defaultValue={expenseForEdit.amount} required /></label>
          {isLoggedExpense(expenseForEdit) && <label>Expense date<DateInput name="date" defaultValue={toDateInputValue(expenseForEdit.date)} max={toDateInputValue()} required /></label>}
          {isLoggedExpense(expenseForEdit) && expenseForEdit.paymentMethod === "Online" && ((expenseForEdit.attachments?.length ?? 0) > 0 || expenseForEdit.attachment) && <div><small>Current receipt(s)</small><ImageAttachments images={expenseForEdit.attachments?.length ? expenseForEdit.attachments : [expenseForEdit.attachment!]} label={`${expenseForEdit.description} receipt`} /></div>}
          {isLoggedExpense(expenseForEdit) && expenseForEdit.paymentMethod === "Online" && <label>Replace receipt photos (optional)<input name="attachments" type="file" accept="image/*" multiple disabled={expenseEditBusy} /><small>Choose up to five new images. Leave empty to keep the current receipt(s).</small></label>}
          <div className="modal-actions"><button className="button button-outline" type="button" disabled={expenseEditBusy} onClick={() => setExpenseForEdit(null)}>Cancel</button><button className="button button-primary" type="submit" disabled={expenseEditBusy}>{expenseEditBusy ? "Saving…" : "Save changes"}</button></div>
        </form>
      </section>
    </div>}
    {progressForEdit && <div className="modal-scrim" role="presentation" onMouseDown={(event) => { if (!progressEditBusy && event.target === event.currentTarget) setProgressForEdit(null); }}>
      <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="progress-edit-title" key={progressForEdit.id}>
        <div className="modal-heading"><div><span className="panel-kicker">WORK PROGRESS</span><h2 id="progress-edit-title">Edit progress update</h2></div><button className="icon-button modal-close" type="button" aria-label="Close dialog" disabled={progressEditBusy} onClick={() => setProgressForEdit(null)}>×</button></div>
        <p>{progressForEdit.project} · Uploaded by {progressForEdit.actor}</p>
        {(progressForEdit.attachments?.length || progressForEdit.attachment) && <ImageAttachments images={progressForEdit.attachments?.length ? progressForEdit.attachments : [progressForEdit.attachment!]} label={`${progressForEdit.project} progress photos`} />}
        <form onSubmit={(event) => void submitProgressEdit(event)}>
          <label>What did you complete?<textarea name="description" rows={3} defaultValue={progressForEdit.description ?? ""} maxLength={2000} required /></label>
          <label>Progress stage<select name="stage" defaultValue={progressForEdit.stage ?? "Progress"}><option value="Start">Start</option><option value="Progress">Progress</option><option value="Completion">Completion</option></select></label>
          <label>Project completion percentage (optional)<input name="progress" type="number" min="0" max="100" step="1" value={progressEditValue} onChange={(event) => setProgressEditValue(event.currentTarget.value)} /></label>
          {progressEditValue !== "" && Number(progressEditValue) === 100 && <label>Completion summary (required at 100%)<textarea name="completionSummary" rows={3} defaultValue={progressForEdit.completionSummary ?? ""} maxLength={2000} required /></label>}
          <label>Replace progress photos (optional)<input name="attachments" type="file" accept="image/*" multiple disabled={progressEditBusy} /><small>Choose up to five new photos. Leave empty to keep the current photos.</small></label>
          <div className="modal-actions"><button className="button button-outline" type="button" disabled={progressEditBusy} onClick={() => setProgressForEdit(null)}>Cancel</button><button className="button button-primary" type="submit" disabled={progressEditBusy}>{progressEditBusy ? "Saving…" : "Save changes"}</button></div>
        </form>
      </section>
    </div>}
    {progressForDeletion && <div className="modal-scrim" role="presentation" onMouseDown={(event) => { if (!progressDeleteBusy && event.target === event.currentTarget) setProgressForDeletion(null); }}>
      <section className="modal-card delete-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="progress-delete-title" aria-describedby="progress-delete-description">
        <div className="modal-heading"><div><span className="panel-kicker">CONFIRM DELETE</span><h2 id="progress-delete-title">Delete this work progress update?</h2></div><button className="icon-button modal-close" type="button" aria-label="Cancel delete" disabled={progressDeleteBusy} onClick={() => setProgressForDeletion(null)}>×</button></div>
        <p id="progress-delete-description">This update and its photos will be removed from the project history. This action cannot be undone.</p>
        <div className="modal-actions"><button className="button button-outline" type="button" disabled={progressDeleteBusy} onClick={() => setProgressForDeletion(null)}>Cancel</button><button className="button button-danger" type="button" disabled={progressDeleteBusy} onClick={() => void confirmProgressDelete()}>{progressDeleteBusy ? "Deleting…" : "Delete update"}</button></div>
      </section>
    </div>}
    {materialRequestForEdit && <div className="modal-scrim" role="presentation" onMouseDown={(event) => { if (!materialEditBusy && event.target === event.currentTarget) setMaterialRequestForEdit(null); }}>
      <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="material-request-edit-title">
        <div className="modal-heading"><div><span className="panel-kicker">PENDING MATERIAL REQUEST</span><h2 id="material-request-edit-title">Edit request</h2></div><button className="icon-button modal-close" type="button" aria-label="Close dialog" disabled={materialEditBusy} onClick={() => setMaterialRequestForEdit(null)}>×</button></div>
        <form onSubmit={(event) => void submitMaterialRequestEdit(event)}>
          <label>Material<select name="material" required defaultValue={materialRequestForEdit.material}>{data.materialCategories.map((category) => <option key={category.id} value={category.name}>{category.name}</option>)}</select></label>
          <label>Project / site<select name="project" required defaultValue={materialRequestForEdit.project}>{projects.map((project) => <option key={project.id} value={project.name}>{project.name}</option>)}</select></label>
          <label>Requested quantity<input name="quantity" defaultValue={materialRequestForEdit.quantity} required /></label>
          <label>Note<textarea name="note" defaultValue={materialRequestForEdit.note ?? ""} rows={3} /></label>
          <div className="modal-actions"><button className="button button-outline" type="button" disabled={materialEditBusy} onClick={() => setMaterialRequestForEdit(null)}>Cancel</button><button className="button button-primary" type="submit" disabled={materialEditBusy}>{materialEditBusy ? "Saving…" : "Save changes"}</button></div>
        </form>
      </section>
    </div>}
    {materialLogForEdit && <div className="modal-scrim" role="presentation" onMouseDown={(event) => { if (!materialEditBusy && event.target === event.currentTarget) setMaterialLogForEdit(null); }}>
      <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="material-log-edit-title">
        <div className="modal-heading"><div><span className="panel-kicker">MATERIAL USAGE LOG</span><h2 id="material-log-edit-title">Edit usage</h2></div><button className="icon-button modal-close" type="button" aria-label="Close dialog" disabled={materialEditBusy} onClick={() => setMaterialLogForEdit(null)}>×</button></div>
        <p>{materialLogForEdit.material} · {materialLogForEdit.project}</p>
        <form onSubmit={(event) => void submitMaterialLogEdit(event)}>
          <label>Used quantity ({materialLogForEdit.unit})<input name="quantity" type="number" min="0.001" step="0.001" defaultValue={materialLogForEdit.quantity} required /></label>
          <label>Note<textarea name="note" defaultValue={materialLogForEdit.note ?? ""} rows={3} /></label>
          <div className="modal-actions"><button className="button button-outline" type="button" disabled={materialEditBusy} onClick={() => setMaterialLogForEdit(null)}>Cancel</button><button className="button button-primary" type="submit" disabled={materialEditBusy}>{materialEditBusy ? "Saving…" : "Save changes"}</button></div>
        </form>
      </section>
    </div>}
    {expenseForApproval && <div className="modal-scrim" role="presentation" onMouseDown={(event) => { if (!expenseApprovalBusy && event.target === event.currentTarget) setExpenseForApproval(null); }}>
      <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="expense-approval-title">
        <div className="modal-heading"><div><span className="panel-kicker">EXTRA FUNDS REQUEST</span><h2 id="expense-approval-title">Approve {formatCurrency(expenseForApproval.amount)}?</h2></div><button className="icon-button modal-close" type="button" aria-label="Close dialog" disabled={expenseApprovalBusy} onClick={() => setExpenseForApproval(null)}>×</button></div>
        <p>{expenseForApproval.project ? `${expenseForApproval.project} · ` : ""}{expenseForApproval.submittedBy}<br />{expenseForApproval.description}</p>
        <form onSubmit={(event) => void submitExpenseApproval(event)}>
          <label>Payment method<select name="paymentMethod" value={expenseApprovalMethod} onChange={(event) => setExpenseApprovalMethod(event.currentTarget.value === "Cash" ? "Cash" : "Online")} disabled={expenseApprovalBusy}><option value="Cash">Cash</option><option value="Online">Online</option></select></label>
          <label>Payment image{expenseApprovalMethod === "Online" ? " (required)" : " (optional)"}<input name="receipt" type="file" accept="image/*" required={expenseApprovalMethod === "Online"} disabled={expenseApprovalBusy} /><small>{expenseApprovalMethod === "Online" ? "Upload a screenshot or image of the online payment." : "Receipt image is optional for cash fund assignments."} These funds will be added to the requester’s assigned balance.</small></label>
          <div className="modal-actions"><button className="button button-outline" type="button" disabled={expenseApprovalBusy} onClick={() => setExpenseForApproval(null)}>Cancel</button><button className="button button-primary" type="submit" disabled={expenseApprovalBusy}>{expenseApprovalBusy ? "Uploading…" : "Approve and assign funds"}</button></div>
        </form>
      </section>
    </div>}
  </div>;
}

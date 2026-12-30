import { useEffect, useRef, useState, type FormEvent, type InputHTMLAttributes } from "react";
import type { Expense, ExpenseAllocation, Material, MaterialAllocation, MaterialCategory, PaymentRequest, Person, Project, RecordModalType, Role } from "./types";
import { captureCameraPhoto, formatCurrency, resolveProjectImageUrl, toDateInputValue } from "./utils";
import { getProjectEngineers } from "./project-assignments";

export function ProjectCards({ projects, onOpen }: { projects: Project[]; onOpen: (project: Project) => void }) {
  if (!projects.length) return <div className="inline-empty">No projects match this search. Try another name or status.</div>;
  return <div className="project-cards">{projects.map((project) => {
    const projectImageUrl = resolveProjectImageUrl(project.image);
    const coverUrl = projectImageUrl
      ? `linear-gradient(0deg, rgba(33,30,28,.78), transparent 72%), url("${projectImageUrl}")`
      : undefined;
    return <button className="portfolio-card" key={project.id} onClick={() => onOpen(project)}>
      <div className={`portfolio-image${coverUrl ? "" : " portfolio-image-placeholder"}`} style={coverUrl ? { backgroundImage: coverUrl } : undefined}>
        <span className="portfolio-id">{project.id}</span>
        <div className="portfolio-title"><h3>{project.name}</h3><span>⌖ {project.site}</span></div>
      </div>
      <div className="portfolio-details"><div className="portfolio-progress"><span>Progress</span><strong>{project.progress}%</strong></div><div className="progress-track"><i style={{ width: `${project.progress}%` }} /></div><div className="portfolio-foot"><span>Due <strong>{project.dueDate}</strong></span></div></div>
    </button>;
  })}</div>;
}

export function ImageAttachments({ images, label }: { images: string[]; label: string }) {
  const [imageIndex, setImageIndex] = useState(-1);
  useEffect(() => {
    if (imageIndex < 0) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setImageIndex(-1);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [imageIndex]);
  if (!images.length) return null;
  const selectedImage = images[imageIndex];
  return <>
    <div className="expense-attachments"><small>{images.length} {images.length === 1 ? "attachment" : "attachments"}</small><div className="expense-attachment-thumbnails">{images.map((image, index) => <button key={`${label}-attachment-${index}`} type="button" aria-label={`Open ${label} image ${index + 1} of ${images.length}`} onClick={() => setImageIndex(index)}><img src={image} alt={`${label} image ${index + 1}`} /></button>)}</div></div>
    {selectedImage && <div className="pdf-preview-scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setImageIndex(-1); }}>
      <section className="pdf-preview-dialog" role="dialog" aria-modal="true" aria-label={`${label} image preview`}>
        <header className="pdf-preview-header">
          <strong>{label}</strong>
          <div>
            <a className="button button-outline" href={selectedImage} download={`attachment-${imageIndex + 1}.jpg`}>Download</a>
            <button className="icon-button" type="button" aria-label="Close image preview" onClick={() => setImageIndex(-1)}>×</button>
          </div>
        </header>
        <div className="expense-receipt-image">
          <img src={selectedImage} alt={`${label} image ${imageIndex + 1}`} />
          {images.length > 1 && <div className="expense-receipt-navigation"><button type="button" aria-label="Previous image" onClick={() => setImageIndex((index) => (index - 1 + images.length) % images.length)}>‹</button><span>{imageIndex + 1} / {images.length}</span><button type="button" aria-label="Next image" onClick={() => setImageIndex((index) => (index + 1) % images.length)}>›</button></div>}
        </div>
      </section>
    </div>}
  </>;
}

export function ExpenseRows({ expenses, detailed = false, onApprove, onDecline, onEdit, canReview, canEdit }: { expenses: Expense[]; detailed?: boolean; onApprove?: (expense: Expense) => void; onDecline?: (expense: Expense) => void; onEdit?: (expense: Expense) => void; canReview?: (expense: Expense) => boolean; canEdit?: (expense: Expense) => boolean }) {
  if (!expenses.length) return <div className="inline-empty">No expenses to show yet.</div>;
  const formatExpenseTimestamp = (expense: Expense) => {
    const isLoggedExpense = expense.entryType === "log" || expense.status === "Logged";
    if (isLoggedExpense) {
      const dateParts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(expense.date);
      const expenseDate = dateParts
        ? new Date(Number(dateParts[1]), Number(dateParts[2]) - 1, Number(dateParts[3]))
        : undefined;
      const formattedDate = expenseDate && Number.isFinite(expenseDate.getTime())
        ? expenseDate.toLocaleDateString(undefined, { dateStyle: "medium" })
        : expense.date;
      const loggedAt = expense.createdAt ?? expense.updatedAt;
      const formattedTime = loggedAt
        ? new Date(loggedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
        : "";
      return formattedTime ? `${formattedDate}, ${formattedTime}` : formattedDate;
    }
    const timestamp = expense.createdAt ?? expense.updatedAt;
    return timestamp
      ? new Date(timestamp).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
      : expense.date;
  };
  const imagesForExpense = (expense: Expense) => expense.attachments?.length
    ? expense.attachments
    : expense.attachment ? [expense.attachment] : [];
  return <>
    <div className={`expense-list ${detailed ? "expense-list-detailed" : ""}`}>{expenses.map((expense) => {
      const needsReview = expense.entryType !== "log" && expense.status === "Pending review";
      const canShowEdit = detailed && onEdit && (!canEdit || canEdit(expense));
      const canShowReview = detailed && needsReview && onApprove && onDecline && (!canReview || canReview(expense));
      const attachments = imagesForExpense(expense);
      const timestamp = formatExpenseTimestamp(expense);
      return <div className="expense-row" key={expense.id}>
        <span className={`expense-icon ${expense.category === "Labour" ? "expense-labour" : ""}`}>{expense.category === "Materials" ? "◈" : expense.category === "Labour" ? "♙" : "▧"}</span>
        <div className="expense-main">
          <strong>{expense.description}</strong>
          <span>{expense.project ? `${expense.project} · ` : ""}{expense.submittedBy}</span>
          <time className="expense-mobile-time">{timestamp}</time>
          <ImageAttachments images={attachments} label={`${expense.description}${expense.project ? ` · ${expense.project}` : ""}`} />
          {expense.approvalReceipt && <ImageAttachments images={[expense.approvalReceipt]} label={`${expense.description} payment proof`} />}
        </div>
        <time className="expense-row-time">{timestamp}</time>
        <strong className="expense-amount">{formatCurrency(expense.amount)}</strong>
        <div className="expense-row-status">
          <StatusBadge status={expense.status} />
          {expense.editedAt && <span className="expense-edited-badge">Edited</span>}
        </div>
        {canShowReview && <div className="inline-actions expense-record-actions">
          <button onClick={() => onApprove?.(expense)}>Approve</button>
          <button onClick={() => onDecline?.(expense)}>Decline</button>
        </div>}
        {canShowEdit && <button
          className="icon-button expense-edit-icon"
          type="button"
          aria-label={`Edit expense ${expense.description}`}
          title="Edit expense"
          onClick={() => onEdit?.(expense)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" /></svg>
        </button>}
      </div>;
    })}</div>
  </>;
}

export function StatCard({ label, value, note, icon, trend, attention = false, dark = false }: { label: string; value: string; note: string; icon: string; trend: string; attention?: boolean; dark?: boolean }) {
  return <article className={`stat-card ${attention ? "stat-attention" : ""} ${dark ? "stat-card-dark" : ""}`}><div className="stat-card-head"><span className="stat-label">{label}</span><span className={`stat-icon ${attention ? "stat-icon-orange" : ""}`}>{icon}</span></div><strong className="stat-value">{value}</strong><span className="stat-note">{note}</span><div className={`stat-trend ${attention ? "trend-attention" : ""}`}><i />{trend}</div></article>;
}

export function StatusBadge({ status }: { status: string }) {
  const className = status.toLowerCase().replace(/[^a-z]+/g, "-").replace(/^-|-$/g, "");
  return <span className={`status-badge status-${className}`}>{status}</span>;
}

export function PasswordInput(props: InputHTMLAttributes<HTMLInputElement>) {
  const [visible, setVisible] = useState(false);
  return <span className="password-input-wrap">
    <input {...props} type={visible ? "text" : "password"} />
    <button
      className="password-visibility-toggle"
      type="button"
      aria-label={visible ? "Hide password" : "Show password"}
      aria-pressed={visible}
      onClick={() => setVisible((current) => !current)}
    >
      {visible
        ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M10.6 10.6a2 2 0 002.8 2.8M9.9 5.2A10.8 10.8 0 0112 5c5.2 0 8.6 5 9.5 7-.3.7-1.1 2-2.4 3.2M6.2 6.2C3.9 7.6 2.7 10 2.5 12c.5 1.1 1.7 3.2 4.4 4.5A10 10 0 0012 19c.9 0 1.8-.1 2.6-.4" /></svg>
        : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7z" /><circle cx="12" cy="12" r="3" /></svg>}
    </button>
  </span>;
}

export function DateInput({ value, defaultValue, onChange, onClear, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { onClear?: () => void }) {
  const [hasValue, setHasValue] = useState(Boolean(value ?? defaultValue));
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (value !== undefined) setHasValue(Boolean(value));
  }, [value]);
  return <span className="date-input-wrap">
    <input
      {...props}
      ref={inputRef}
      type="date"
      value={value}
      defaultValue={defaultValue}
      onChange={(event) => {
        setHasValue(Boolean(event.currentTarget.value));
        onChange?.(event);
      }}
    />
    {hasValue && onClear && <button
      className="date-input-clear"
      type="button"
      aria-label="Clear date"
      title="Clear date"
      onClick={() => {
        if (value === undefined && inputRef.current) inputRef.current.value = "";
        setHasValue(false);
        onClear?.();
      }}
    >Clear</button>}
  </span>;
}

function getAvailableMaterialQuantity(stock: string) {
  const quantity = stock.trim().match(/^(\d+(?:\.\d{1,3})?)/)?.[1];
  return quantity ? Number(quantity) : 0;
}

function SearchableSelect({ name, value, options, onChange, placeholder, disabled = false }: {
  name: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
  placeholder: string;
  disabled?: boolean;
}) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const selectedLabel = options.find((option) => option.value === value)?.label ?? "";
  const filteredOptions = options.filter((option) => option.label.toLowerCase().includes(search.trim().toLowerCase()));

  return <div className="material-category-searchable" onBlur={(event) => {
    if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <input
      type="search"
      role="combobox"
      aria-label={`Search ${name}`}
      aria-expanded={open}
      aria-autocomplete="list"
      value={open ? search : selectedLabel}
      onFocus={() => { setSearch(""); setOpen(true); }}
      onChange={(event) => { setSearch(event.currentTarget.value); setOpen(true); }}
      onKeyDown={(event) => {
        if (event.key === "Escape") setOpen(false);
        if (event.key === "Enter" && open && filteredOptions[0]) {
          event.preventDefault();
          onChange(filteredOptions[0].value);
          setOpen(false);
        }
      }}
      placeholder={placeholder}
      disabled={disabled}
      autoComplete="off"
    />
    {open && !disabled && <div className="material-category-options" role="listbox" aria-label={`${name} options`}>
      {filteredOptions.length
        ? filteredOptions.map((option) => <button
          type="button"
          role="option"
          aria-selected={value === option.value}
          className={value === option.value ? "selected" : ""}
          key={option.value}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => { onChange(option.value); setOpen(false); }}
        >{option.label}</button>)
        : <span className="material-category-no-match">No matching options</span>}
    </div>}
    <input type="hidden" name={name} value={value} />
  </div>;
}

export function RecordModal({ modal, role, currentUser, isSubmitting, initialPersonRole = "Site Engineer", initialProject, initialPaymentRequest, projects, projectsLoading, projectsLoadError, people, peopleLoading, peopleLoadError, materials, materialCategories, expenseAllocations, materialAllocations, onAddMaterialCategory, onClose, onSubmit }: { modal: RecordModalType; role: Role; currentUser: string; isSubmitting: boolean; initialPersonRole?: "Site Engineer" | "Client" | "Project Manager"; initialProject?: Project; initialPaymentRequest?: PaymentRequest; projects: Project[]; projectsLoading: boolean; projectsLoadError: string; people: Person[]; peopleLoading: boolean; peopleLoadError: string; materials: Material[]; materialCategories: MaterialCategory[]; expenseAllocations: ExpenseAllocation[]; materialAllocations: MaterialAllocation[]; onAddMaterialCategory: (name: string) => Promise<MaterialCategory>; onClose: () => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  const [personRole, setPersonRole] = useState<"Site Engineer" | "Client" | "Project Manager">(initialPersonRole);
  const [allocationRole, setAllocationRole] = useState<"Site Engineer" | "Project Manager">("Site Engineer");
  const [selectedAllocationAssignee, setSelectedAllocationAssignee] = useState("");
  const visitEngineers = people.filter((person) => person.role === "Site Engineer");
  const projectManagers = people.filter((person) => person.role === "Project Manager");
  const allocationAssignees = role === "Employee"
    ? visitEngineers.filter((person) => person.name.trim().toLowerCase() === currentUser.trim().toLowerCase())
    : allocationRole === "Project Manager" ? projectManagers : visitEngineers;
  const selectableAllocations = expenseAllocations.filter((allocation) =>
    role === "ProjectManager"
      ? allocation.assigneeRole === "Project Manager" &&
        allocation.engineer.trim().toLowerCase() === currentUser.trim().toLowerCase()
      : (allocation.assigneeRole ?? "Site Engineer") === "Site Engineer" &&
        allocation.engineer.trim().toLowerCase() === currentUser.trim().toLowerCase()
  );
  const [selectedAllocation, setSelectedAllocation] = useState(selectableAllocations[0]?.id ?? "");
  const selectableMaterialAllocations = materialAllocations.filter((allocation) => allocation.remainingQuantity > 0);
  const selectableMaterials = materials.filter((material) => getAvailableMaterialQuantity(material.stock) > 0);
  const defaultVisitEngineer = visitEngineers.find((person) => projects[0] && getProjectEngineers(projects[0]).some((name) => name.toLowerCase() === person.name.toLowerCase()))?.name ?? "";
  const [visitProject, setVisitProject] = useState(projects[0]?.name ?? "");
  const [visitEngineer, setVisitEngineer] = useState(defaultVisitEngineer);
  const [selectedProject, setSelectedProject] = useState(initialProject?.name ?? projects[0]?.name ?? "");
  const [selectedProjectEngineers, setSelectedProjectEngineers] = useState(initialProject ? getProjectEngineers(initialProject) : []);
  const [progressValue, setProgressValue] = useState<string | null>(null);
  const selectedProgressProject = projects.find((project) => project.name === selectedProject) ?? projects[0];
  const displayedProgressValue = progressValue ?? (selectedProgressProject ? String(selectedProgressProject.progress) : "");
  const [paymentMethod, setPaymentMethod] = useState<"Cash" | "Online">("Online");
  const [expensePaymentMethod, setExpensePaymentMethod] = useState<"Cash" | "Online">("Online");
  const [clientProject, setClientProject] = useState("");
  const [selectedMaterialAllocation, setSelectedMaterialAllocation] = useState(selectableMaterialAllocations[0]?.id ?? "");
  const [selectedStockMaterial, setSelectedStockMaterial] = useState(selectableMaterials[0]?.material ?? "");
  const [selectedStockCategory, setSelectedStockCategory] = useState(materialCategories[0]?.name ?? "");
  const [showStockCategoryForm, setShowStockCategoryForm] = useState(
    materialCategories.length === 0 && (role === "Owner" || role === "ProjectManager")
  );
  const [newStockCategory, setNewStockCategory] = useState("");
  const [stockCategoryError, setStockCategoryError] = useState("");
  const [creatingStockCategory, setCreatingStockCategory] = useState(false);
  const [selectedRequestCategory, setSelectedRequestCategory] = useState(materialCategories[0]?.name ?? "");
  const [showRequestCategoryForm, setShowRequestCategoryForm] = useState(materialCategories.length === 0);
  const [newRequestCategory, setNewRequestCategory] = useState("");
  const [requestCategoryError, setRequestCategoryError] = useState("");
  const [creatingRequestCategory, setCreatingRequestCategory] = useState(false);
  const [progressCameraOpen, setProgressCameraOpen] = useState(false);
  const [progressCameraReady, setProgressCameraReady] = useState(false);
  const [progressCameraStream, setProgressCameraStream] = useState<MediaStream | null>(null);
  const [progressCameraError, setProgressCameraError] = useState("");
  const [progressCameraFiles, setProgressCameraFiles] = useState<File[]>([]);
  const progressCameraVideoRef = useRef<HTMLVideoElement>(null);
  const progressCameraInputRef = useRef<HTMLInputElement>(null);
  const projectSelectorRequired = ["material-allocation", "material-request", "quote", "expense-log", "payment", "payment-request", "progress", "visit"].includes(modal);
  const projectSelectionUnavailable = projectSelectorRequired && (projectsLoading || projects.length === 0);
  const engineerSelectionUnavailable = modal === "project" && (peopleLoading || visitEngineers.length === 0) ||
    modal === "project" && selectedProjectEngineers.length === 0 ||
    modal === "expense-allocation" && (peopleLoading || allocationAssignees.length === 0);
  const allocationSelectionUnavailable = modal === "material-log" && selectableMaterialAllocations.length === 0 ||
    modal === "material-allocation" && selectableMaterials.length === 0 ||
    modal === "material-request" && materialCategories.length === 0;
  const projectOptionMessage = projectsLoading ? "Loading projects…" : projectsLoadError ? "Could not load projects" : "No projects available";
  useEffect(() => {
    setPersonRole(initialPersonRole);
  }, [initialPersonRole]);
  useEffect(() => {
    if (modal === "expense-allocation" || modal === "expense-log") setExpensePaymentMethod("Online");
  }, [modal]);
  useEffect(() => {
    if (modal === "project") {
      setSelectedProjectEngineers(initialProject ? getProjectEngineers(initialProject) : []);
    }
  }, [modal, initialProject?.id]);
  useEffect(() => {
    if (modal === "expense-allocation") {
      setAllocationRole("Site Engineer");
      setSelectedAllocationAssignee("");
    }
  }, [modal]);
  useEffect(() => {
    if (!allocationAssignees.some((person) => person.name === selectedAllocationAssignee)) {
      setSelectedAllocationAssignee(allocationAssignees[0]?.name ?? "");
    }
  }, [allocationAssignees, selectedAllocationAssignee]);
  useEffect(() => {
    if (!projects.some((project) => project.name === visitProject)) setVisitProject(projects[0]?.name ?? "");
  }, [projects, visitProject]);
  useEffect(() => {
    if (!selectableAllocations.some((allocation) => allocation.id === selectedAllocation)) {
      setSelectedAllocation(selectableAllocations[0]?.id ?? "");
    }
  }, [expenseAllocations, selectedAllocation]);
  useEffect(() => {
    if (!selectableMaterialAllocations.some((allocation) => allocation.id === selectedMaterialAllocation)) {
      setSelectedMaterialAllocation(selectableMaterialAllocations[0]?.id ?? "");
    }
  }, [selectableMaterialAllocations, selectedMaterialAllocation]);
  useEffect(() => {
    if (!selectableMaterials.some((material) => material.material === selectedStockMaterial)) {
      setSelectedStockMaterial(selectableMaterials[0]?.material ?? "");
    }
  }, [selectableMaterials, selectedStockMaterial]);
  useEffect(() => {
    if (!materialCategories.some((category) => category.name === selectedRequestCategory)) {
      setSelectedRequestCategory(materialCategories[0]?.name ?? "");
    }
  }, [materialCategories, selectedRequestCategory]);
  useEffect(() => {
    if (!materialCategories.some((category) => category.name === selectedStockCategory)) {
      setSelectedStockCategory(materialCategories[0]?.name ?? "");
    }
  }, [materialCategories, selectedStockCategory]);
  useEffect(() => {
    const video = progressCameraVideoRef.current;
    if (progressCameraOpen && progressCameraStream && video) {
      video.srcObject = progressCameraStream;
      void video.play().then(() => setProgressCameraReady(true)).catch(() => setProgressCameraError("Could not start the camera preview."));
    }
  }, [progressCameraOpen, progressCameraStream]);
  useEffect(() => () => {
    progressCameraStream?.getTracks().forEach((track) => track.stop());
  }, [progressCameraStream]);

  const openProgressCamera = async () => {
    setProgressCameraError("");
    setProgressCameraReady(false);
    if (!navigator.mediaDevices?.getUserMedia) {
      setProgressCameraError("Camera access is unavailable. Open this page over HTTPS and allow camera access.");
      return;
    }
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { exact: "environment" } },
          audio: false
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false
        });
      }
      setProgressCameraStream(stream);
      setProgressCameraOpen(true);
    } catch (error) {
      setProgressCameraError(error instanceof DOMException && error.name === "NotAllowedError"
        ? "Camera permission was denied. Allow camera access in your browser settings."
        : "Could not open the camera. Check that it is available and not used by another app.");
    }
  };

  const closeProgressCamera = () => {
    progressCameraStream?.getTracks().forEach((track) => track.stop());
    setProgressCameraStream(null);
    setProgressCameraOpen(false);
    setProgressCameraReady(false);
  };

  const takeProgressPhoto = async () => {
    const video = progressCameraVideoRef.current;
    if (!progressCameraReady || !video) {
      setProgressCameraError("Camera is not ready yet. Please wait a moment.");
      return;
    }
    if (progressCameraFiles.length >= 5) {
      setProgressCameraError("You can add up to 5 progress photos.");
      return;
    }
    try {
      const captured = await captureCameraPhoto(video, "progress");
      const nextFiles = [...progressCameraFiles, captured.file];
      setProgressCameraFiles(nextFiles);
      if (progressCameraInputRef.current) {
        const transfer = new DataTransfer();
        nextFiles.forEach((file) => transfer.items.add(file));
        progressCameraInputRef.current.files = transfer.files;
      }
      setProgressCameraError("");
    } catch (error) {
      setProgressCameraError(error instanceof Error ? error.message : "Could not take a photo.");
    }
  };
  const addRequestCategory = async () => {
    const name = newRequestCategory.trim();
    if (!name) {
      setRequestCategoryError("Enter a category name.");
      return;
    }
    setCreatingRequestCategory(true);
    setRequestCategoryError("");
    try {
      const category = await onAddMaterialCategory(name);
      setSelectedRequestCategory(category.name);
      setSelectedStockCategory(category.name);
      setNewRequestCategory("");
      setShowRequestCategoryForm(false);
    } catch (error) {
      setRequestCategoryError(error instanceof Error ? error.message : "Could not add the category.");
    } finally {
      setCreatingRequestCategory(false);
    }
  };
  const addStockCategory = async () => {
    const name = newStockCategory.trim();
    if (!name) {
      setStockCategoryError("Enter a category name.");
      return;
    }
    setCreatingStockCategory(true);
    setStockCategoryError("");
    try {
      const category = await onAddMaterialCategory(name);
      setSelectedStockCategory(category.name);
      setNewStockCategory("");
      setShowStockCategoryForm(false);
    } catch (error) {
      setStockCategoryError(error instanceof Error ? error.message : "Could not add the category.");
    } finally {
      setCreatingStockCategory(false);
    }
  };
  const title = modal === "project" ? (initialProject ? "Edit project" : "Create a project") : modal === "quote" ? "New quotation" : modal === "progress" ? "Daily progress update" : modal === "payment" ? "Record a project payment" : modal === "payment-request" ? "Send payment request" : modal === "expense" ? "Request extra funds" : modal === "expense-log" ? "Log an expense" : modal === "expense-allocation" ? role === "Employee" ? "Add funds to yourself" : "Assign project expense funds" : modal === "visit" ? "Schedule a site visit" : modal === "material" ? "Record company materials" : modal === "material-category" ? "Add material category" : modal === "material-allocation" ? "Assign materials to a site" : modal === "material-log" ? "Log material use" : modal === "material-request" ? "Request materials" : personRole === "Client" ? "Invite client" : "Add team member";
  const label = modal === "project" ? "Project name" : modal === "quote" ? "Quotation title" : modal === "progress" ? "What did you complete today?" : modal === "expense" || modal === "expense-log" ? "Expense description" : modal === "visit" ? "Visit purpose" : modal === "material-category" ? "Category name" : modal === "material" || modal === "material-request" ? "Material" : "Full name";
  return <div className="modal-scrim" role="presentation" onMouseDown={(event) => { if (!isSubmitting && event.target === event.currentTarget) onClose(); }}><section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div className="modal-heading"><div><span className="panel-kicker">BUILDTRACK WORKSPACE</span><h2 id="modal-title">{title}</h2></div><button className="icon-button modal-close" aria-label="Close dialog" disabled={isSubmitting} onClick={onClose}>×</button></div><form onSubmit={onSubmit}>
    {modal === "expense-log" && expensePaymentMethod === "Online" && <label>Receipt photos (1–5 required)<input name="attachments" type="file" accept="image/*" multiple required disabled={isSubmitting} /><small>Upload at least one receipt image and no more than five.</small></label>}
    {!["material", "material-allocation", "material-log", "material-request", "person", "expense-allocation", "expense", "expense-log", "payment", "payment-request"].includes(modal) && <label>{modal === "project" ? "Project Name" : label}<input name={modal === "quote" ? "title" : modal === "progress" || modal === "visit" ? "description" : "name"} defaultValue={modal === "project" ? initialProject?.name : undefined} required placeholder={modal === "project" ? "e.g. Lakeside Residence" : modal === "quote" ? "e.g. Add-on work — kitchen island" : modal === "progress" ? "Describe work completed at site..." : modal === "visit" ? "e.g. Foundation inspection" : "e.g. M25 concrete"}/></label>}
    {(modal === "material-allocation" || modal === "material-request" || modal === "quote" || modal === "expense-log" || modal === "payment" || modal === "payment-request" || modal === "progress" || modal === "visit") && <label>{modal === "material-allocation" || modal === "material-request" && role === "ProjectManager" ? "Site / project" : "Project"}<select name="project" required disabled={projectsLoading || projects.length === 0} value={modal === "visit" ? visitProject : selectedProject || projects[0]?.name || ""} onChange={(event) => {
      if (modal !== "visit") {
        setSelectedProject(event.currentTarget.value);
        if (modal === "progress") setProgressValue(null);
        return;
      }
      const selected = projects.find((project) => project.name === event.currentTarget.value);
      setVisitProject(event.currentTarget.value);
      setVisitEngineer(visitEngineers.find((person) => selected && getProjectEngineers(selected).some((name) => name.toLowerCase() === person.name.toLowerCase()))?.name ?? "");
    }}>{projects.length === 0 && <option value="" disabled>{projectOptionMessage}</option>}{projects.map((project) => <option key={project.id} value={project.name}>{project.name}</option>)}</select>{projectsLoadError && !projectsLoading && <small role="alert">{projectsLoadError}</small>}</label>}
    {modal === "progress" && <label>Site photo stage<select name="stage" defaultValue="Progress"><option value="Start">Project start</option><option value="Progress">Progress update</option><option value="Completion">Project completion</option></select></label>}
    {modal === "progress" && <><label>Overall project completion (%)<input name="progress" type="number" min="0" max="100" step="1" value={displayedProgressValue} onChange={(event) => setProgressValue(event.currentTarget.value)} /></label>{displayedProgressValue !== "" && Number(displayedProgressValue) === 100 && <label>Completion summary<textarea name="completionSummary" rows={4} required placeholder="Summarize the completed project work..." /></label>}</>}
    {modal === "project" && <>
      <label>Project location<input name="site" defaultValue={initialProject?.site} required placeholder="e.g. Whitefield, Bengaluru" /></label>
      <fieldset className="assignment-checkbox-group" disabled={peopleLoading || visitEngineers.length === 0}>
        <legend>Assign engineers</legend>
        {visitEngineers.map((person) => <label className="assignment-checkbox-option" key={person.id}>
          <input name="engineers" type="checkbox" value={person.name} checked={selectedProjectEngineers.includes(person.name)} onChange={(event) => {
            const checked = event.currentTarget.checked;
            setSelectedProjectEngineers((current) => checked
              ? [...current, person.name]
              : current.filter((name) => name !== person.name));
          }} />
          <span>{person.name}</span>
        </label>)}
        {visitEngineers.length === 0 && <small>{peopleLoading ? "Loading engineers…" : peopleLoadError || "Add a site engineer before creating a project."}</small>}
        <small>Select at least one engineer. {peopleLoadError && !peopleLoading ? peopleLoadError : ""}</small>
      </fieldset>
      <label>Cover image (optional)<input name="coverImage" type="file" accept="image/*" /></label>
    </>}
    {modal === "expense-allocation" && <>
      {role === "Employee"
        ? <><input type="hidden" name="assigneeRole" value="Site Engineer" /><input type="hidden" name="assignee" value={currentUser} /><label>Engineer<input value={currentUser} disabled /></label></>
        : <><label>Assignee role<select name="assigneeRole" value={allocationRole} onChange={(event) => {
        const nextRole = event.currentTarget.value === "Project Manager" ? "Project Manager" : "Site Engineer";
        setAllocationRole(nextRole);
        setSelectedAllocationAssignee("");
      }}><option value="Site Engineer">Site Engineer</option><option value="Project Manager">Project Manager</option></select></label>
      <label>{allocationRole === "Project Manager" ? "Project manager" : "Site engineer"}<select name="assignee" required disabled={peopleLoading || allocationAssignees.length === 0} value={selectedAllocationAssignee} onChange={(event) => {
        setSelectedAllocationAssignee(event.currentTarget.value);
      }}><option value="" disabled>{peopleLoading ? "Loading team members…" : peopleLoadError ? "Could not load team members" : "Select a team member"}</option>{allocationAssignees.map((person) => <option key={person.id} value={person.name}>{person.name}</option>)}</select>{peopleLoadError && !peopleLoading && <small role="alert">{peopleLoadError}</small>}</label></>}
      <label>Amount (INR)<input name="amount" type="number" min="0.01" step="0.01" required placeholder="0" /></label>
      <label>Assignment date<DateInput name="date" defaultValue={toDateInputValue()} max={toDateInputValue()} required /></label>
      <label>Payment method<select name="paymentMethod" value={expensePaymentMethod} onChange={(event) => setExpensePaymentMethod(event.currentTarget.value === "Online" ? "Online" : "Cash")}><option value="Cash">Cash</option><option value="Online">Online</option></select></label>
      {expensePaymentMethod === "Online" && <label>Fund allocation receipt (required)<input name="receipt" type="file" accept="image/*" required /><small>Upload a screenshot or image of the online payment.</small></label>}
    </>}
    {modal === "quote" && <label>Upload quotation<input name="quotationFile" type="file" accept="application/pdf,.pdf" /></label>}
    {modal === "expense-log" && <label>Expense date<DateInput name="date" defaultValue={toDateInputValue()} max={toDateInputValue()} required /></label>}
    {modal === "expense-log" && (role === "Employee" || role === "ProjectManager") && selectableAllocations.length === 0 && <small>No funds are assigned to you. You can still log this expense; your remaining balance will reflect it.</small>}
    {modal === "payment" && <label>Payment date<DateInput name="date" defaultValue={toDateInputValue()} max={toDateInputValue()} required /></label>}
    {modal === "person" && <><input type="hidden" name="role" value={personRole} />{personRole !== "Client" && <label>Role<select name="displayRole" value={personRole} onChange={(event) => setPersonRole(event.currentTarget.value as "Site Engineer" | "Project Manager")}><option value="Site Engineer">Site Engineer</option><option value="Project Manager">Project Manager</option></select></label>}<label>Full name<input name="name" required /></label><label>Email<input name="email" type="email" required /></label><label>Phone number<div className="phone-input-prefix"><span>+91</span><input name="phone" type="tel" inputMode="numeric" pattern="[0-9]{10}" maxLength={10} placeholder="98765 43210" required /></div></label><label>{personRole === "Client" ? "Client password" : "Temporary password"}<PasswordInput name="password" autoComplete="new-password" minLength={8} required /><small>At least 8 characters. Share it securely with the account holder.</small></label>{personRole === "Client" && <label>Assign project<select name="project" required disabled={projectsLoading || projects.length === 0} value={clientProject} onChange={(event) => setClientProject(event.currentTarget.value)}><option value="" disabled>{projects.length === 0 ? projectOptionMessage : "Select a project"}</option>{projects.map((project) => <option key={project.id} value={project.name}>{project.name}</option>)}</select>{projectsLoadError && !projectsLoading && <small role="alert">{projectsLoadError}</small>}</label>}</>}
    {modal === "material" && <><label>Category<SearchableSelect name="category" value={selectedStockCategory} options={materialCategories.map((category) => ({ value: category.name, label: category.name }))} onChange={setSelectedStockCategory} placeholder={materialCategories.length ? "Search material categories" : "Add a category first"} disabled={materialCategories.length === 0} />{materialCategories.length === 0 && <small>Add a material category before recording stock.</small>}</label>{(role === "Owner" || role === "ProjectManager") && <div className="material-request-category-create"><button className="button button-outline" type="button" onClick={() => { setShowStockCategoryForm((show) => !show); setStockCategoryError(""); }}>{showStockCategoryForm ? "Cancel adding category" : "＋ Add category"}</button>{showStockCategoryForm && <div className="material-request-category-form"><label>New category name<input value={newStockCategory} onChange={(event) => setNewStockCategory(event.currentTarget.value)} placeholder="e.g. Cement" /></label><button className="button button-outline" type="button" disabled={creatingStockCategory} onClick={() => void addStockCategory()}>{creatingStockCategory ? "Adding…" : "Save category"}</button>{stockCategoryError && <small role="alert">{stockCategoryError}</small>}</div>}</div>}<label>Quantity to add<input name="received" required placeholder="e.g. 12 bags or 2.5 m³" /></label></>}
    {modal === "material-allocation" && <><label>Material<select name="material" required disabled={selectableMaterials.length === 0} value={selectedStockMaterial} onChange={(event) => setSelectedStockMaterial(event.currentTarget.value)}><option value="" disabled>{selectableMaterials.length ? "Select company material" : "No company materials in stock"}</option>{selectableMaterials.map((material) => <option key={material.id} value={material.material}>{material.material} · {material.stock} available</option>)}</select>{selectableMaterials.length === 0 && <small>Record company materials before assigning them to a site.</small>}</label><label>Quantity<input name="quantity" type="number" min="0.001" step="0.001" max={getAvailableMaterialQuantity(selectableMaterials.find((material) => material.material === selectedStockMaterial)?.stock ?? "0") || undefined} required placeholder="e.g. 12" /></label></>}
    {modal === "material-request" && <><label>Material category<SearchableSelect name="material" value={selectedRequestCategory} options={materialCategories.map((category) => ({ value: category.name, label: category.name }))} onChange={setSelectedRequestCategory} placeholder={materialCategories.length ? "Search material categories" : "Add a category to continue"} disabled={materialCategories.length === 0} /></label><div className="material-request-category-create"><button className="button button-outline" type="button" onClick={() => { setShowRequestCategoryForm((show) => !show); setRequestCategoryError(""); }}>{showRequestCategoryForm ? "Cancel adding category" : "＋ Add category"}</button>{showRequestCategoryForm && <div className="material-request-category-form"><label>New category name<input value={newRequestCategory} onChange={(event) => setNewRequestCategory(event.currentTarget.value)} placeholder="e.g. Cement" /></label><button className="button button-outline" type="button" disabled={creatingRequestCategory} onClick={() => void addRequestCategory()}>{creatingRequestCategory ? "Adding…" : "Save category"}</button>{requestCategoryError && <small role="alert">{requestCategoryError}</small>}</div>}</div><label>Requested quantity<input name="quantity" required placeholder="e.g. 12 m³" /></label><label>Reason or site need<textarea name="note" rows={3} placeholder="Optional details for the owner" /></label></>}
    {modal === "material-log" && <><label>Assigned material<select name="allocationId" required value={selectedMaterialAllocation} onChange={(event) => setSelectedMaterialAllocation(event.currentTarget.value)}><option value="" disabled>{selectableMaterialAllocations.length ? "Select an assignment" : "No remaining materials assigned"}</option>{selectableMaterialAllocations.map((allocation) => <option key={allocation.id} value={allocation.id}>{allocation.material} · {allocation.project} · {allocation.remainingQuantity} {allocation.unit} remaining</option>)}</select>{selectableMaterialAllocations.length === 0 && <small>{role === "Employee" ? "Ask the owner to assign materials or request more." : "Assign materials to a site before logging usage."}</small>}</label><label>Quantity used<input name="quantity" type="number" min="0.001" step="0.001" max={selectableMaterialAllocations.find((item) => item.id === selectedMaterialAllocation)?.remainingQuantity} required placeholder="e.g. 2" /></label><label>Note<textarea name="note" rows={2} placeholder="Optional usage details" /></label></>}
    {(modal === "quote" || modal === "expense" || modal === "expense-log" || modal === "payment" || modal === "payment-request") && <label>Amount (INR){modal === "payment" && initialPaymentRequest && <input type="hidden" name="requestId" value={initialPaymentRequest.id} />}<input name="amount" type="number" min="0.01" step="0.01" required placeholder="0" value={modal === "payment" && initialPaymentRequest ? initialPaymentRequest.amount : undefined} readOnly={modal === "payment" && Boolean(initialPaymentRequest)} /></label>}
    {modal === "payment-request" && <><label>Due date (optional)<input name="dueDate" type="date" /></label><label>Message to client<textarea name="note" rows={3} maxLength={500} placeholder="e.g. Second instalment for structure work" /></label></>}
    {modal === "payment" && <><label>Payment method<select name="method" value={paymentMethod} onChange={(event) => setPaymentMethod(event.currentTarget.value === "Online" ? "Online" : "Cash")}><option value="Cash">Cash</option><option value="Online">Online</option></select></label>{paymentMethod === "Online" && <label>Payment proof image<input name="proofImage" type="file" accept="image/*" required /><small>Upload a screenshot or photo of the online payment confirmation.</small></label>}<label>Note (optional)<input name="note" maxLength={500} placeholder="e.g. First instalment" /></label></>}
    {modal === "expense-log" && (role === "Employee" || role === "ProjectManager") && <input type="hidden" name="allocationId" value={selectedAllocation} />}
    {modal === "expense-log" && <label>Payment method<select name="paymentMethod" value={expensePaymentMethod} onChange={(event) => setExpensePaymentMethod(event.currentTarget.value === "Online" ? "Online" : "Cash")}><option value="Cash">Cash</option><option value="Online">Online</option></select></label>}
    {modal === "visit" && <><label>Engineer<select name="engineer" required value={visitEngineer} onChange={(event) => setVisitEngineer(event.currentTarget.value)}>{visitEngineer && !visitEngineers.some((person) => person.name === visitEngineer) && <option value={visitEngineer}>{visitEngineer}</option>}{visitEngineers.map((person) => <option key={person.id} value={person.name}>{person.name}</option>)}</select></label><label>Visit date<DateInput name="date" required /></label></>}
    {modal === "progress" && <div className="progress-photo-options" role="group" aria-label="Progress photos, at least one required"><div className="progress-camera-option"><span>Take photos with camera</span><button className="button button-outline" type="button" disabled={isSubmitting} onClick={() => void openProgressCamera()}>Open camera</button>{progressCameraOpen && <div className="progress-camera-preview"><video ref={progressCameraVideoRef} muted playsInline /><div className="progress-camera-actions"><button className="button button-primary" type="button" disabled={!progressCameraReady || isSubmitting} onClick={() => void takeProgressPhoto()}>Take photo</button><button className="button button-outline" type="button" disabled={isSubmitting} onClick={closeProgressCamera}>Close camera</button></div>{progressCameraFiles.length > 0 && <small>{progressCameraFiles.length} photo(s) captured</small>}</div>}{progressCameraError && <small role="alert">{progressCameraError}</small>}<input ref={progressCameraInputRef} name="cameraAttachments" type="file" accept="image/*" multiple hidden disabled={isSubmitting} /></div><label>Upload photos (up to 5)<input name="attachments" type="file" accept="image/*" multiple disabled={isSubmitting} /></label><small>At least one photo is required; capture or upload up to five.</small></div>}
    {(modal === "expense" || modal === "expense-log") && <label>Expense description<input name="description" required placeholder="e.g. Concrete delivery · 8 m³" /></label>}
    <div className="modal-actions"><button className="button button-outline" type="button" disabled={isSubmitting} onClick={onClose}>Cancel</button><button className="button button-primary" type="submit" disabled={isSubmitting || projectSelectionUnavailable || engineerSelectionUnavailable || allocationSelectionUnavailable || modal === "material" && materialCategories.length === 0 || modal === "person" && personRole === "Client" && (projectsLoading || projects.length === 0)}>{isSubmitting ? modal === "progress" ? "Uploading photos…" : "Saving…" : modal === "progress" ? "Submit update" : modal === "payment" ? "Save payment" : modal === "payment-request" ? "Send request" : modal === "expense" ? "Request extra funds" : modal === "expense-log" ? "Log expense" : modal === "expense-allocation" ? role === "Employee" ? "Add funds" : "Assign funds" : modal === "material-request" ? "Send material request" : modal === "material-allocation" ? "Assign materials" : modal === "material-log" ? "Log material use" : modal === "material-category" ? "Add category" : modal === "visit" ? "Schedule visit" : modal === "quote" ? "Save quotation" : modal === "material" ? "Save material" : modal === "person" ? personRole === "Client" ? "Invite client" : "Add team member" : modal === "project" && initialProject ? "Save changes" : "Create project"}</button></div></form></section></div>;
}

export function BuildingIcon() {
  return <img className="building-icon-image" src="/buildtrack-logo-transparent.png" alt="Vanya logo" />;
}

export function ReportBrand() {
  return <div className="report-brand-lockup">
    <BuildingIcon />
    <span className="report-brand-divider" aria-hidden="true" />
    <span className="report-brand-copy"><strong>BuildTrack</strong><small>Construction workspace</small></span>
  </div>;
}

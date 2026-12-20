import { useEffect, useState, type FormEvent } from "react";
import type { DashboardData, MaterialAllocation, MaterialRequest, MaterialUsageLog, RecordModalType } from "../../common/types";
import { RecordPagination, useResponsivePageSize } from "../../common/pagination";
import { sameAssignmentName } from "../../common/project-assignments";

function getAvailableMaterialQuantity(stock: string) {
  const quantity = stock.trim().match(/^(\d+(?:\.\d{1,3})?)/)?.[1];
  return quantity ? Number(quantity) : 0;
}

type OwnerMaterialsProps = {
  data: DashboardData;
  currentUser?: string;
  canRequest?: boolean;
  onCreate: (modal: RecordModalType | null) => void;
  onMaterialRequestStatus: (request: MaterialRequest, status: "Approved" | "Declined", stockAction?: boolean | "record") => void;
  onMaterialAllocationEdit: (allocation: MaterialAllocation, changes: { material: string; project: string; quantity: number }) => Promise<boolean>;
  onMaterialRequestEdit: (request: MaterialRequest, changes: { material: string; project: string; quantity: string; note: string }) => Promise<boolean>;
  onMaterialUsageEdit: (log: MaterialUsageLog, changes: { quantity: number; note: string }) => Promise<boolean>;
  onRestoreSiteMaterials: (project: string, material: string, unit: string) => Promise<void>;
};

export function OwnerMaterialsComponent({ data, currentUser, canRequest = false, onCreate, onMaterialRequestStatus, onMaterialAllocationEdit, onMaterialRequestEdit, onMaterialUsageEdit, onRestoreSiteMaterials }: OwnerMaterialsProps) {
  const pageSize = useResponsivePageSize(5, 10);
  const [projectFilter, setProjectFilter] = useState("All");
  const [requestStatusFilter, setRequestStatusFilter] = useState("All");
  const [materialLogProjectFilter, setMaterialLogProjectFilter] = useState("All");
  const [balancePage, setBalancePage] = useState(1);
  const [categoryPage, setCategoryPage] = useState(1);
  const [inventoryPage, setInventoryPage] = useState(1);
  const [assignmentPage, setAssignmentPage] = useState(1);
  const [requestPage, setRequestPage] = useState(1);
  const [usagePage, setUsagePage] = useState(1);
  const [restoringBalance, setRestoringBalance] = useState<string | null>(null);
  const [allocationForEdit, setAllocationForEdit] = useState<MaterialAllocation | null>(null);
  const [requestForEdit, setRequestForEdit] = useState<MaterialRequest | null>(null);
  const [usageForEdit, setUsageForEdit] = useState<MaterialUsageLog | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const projects = data.projects.map((project) => project.name);
  const allocations = data.materialAllocations.filter((item) => projectFilter === "All" || item.project === projectFilter);
  const siteBalances = Array.from(allocations.reduce((balances, allocation) => {
    const key = JSON.stringify([allocation.project, allocation.material.toLowerCase(), allocation.unit.toLowerCase()]);
    const balance = balances.get(key) ?? {
      key,
      project: allocation.project,
      material: allocation.material,
      unit: allocation.unit,
      assignedQuantity: 0,
      usedQuantity: 0,
      returnedQuantity: 0,
      remainingQuantity: 0
    };
    balance.assignedQuantity += allocation.quantity;
    balance.usedQuantity += allocation.usedQuantity;
    balance.returnedQuantity += allocation.returnedQuantity ?? 0;
    balance.remainingQuantity += allocation.remainingQuantity;
    balances.set(key, balance);
    return balances;
  }, new Map<string, {
    key: string;
    project: string;
    material: string;
    unit: string;
    assignedQuantity: number;
    usedQuantity: number;
    returnedQuantity: number;
    remainingQuantity: number;
  }>()).values());
  const usageLogs = data.materialUsageLogs.filter((item) =>
    materialLogProjectFilter === "All" || item.project === materialLogProjectFilter
  );
  const materialRequests = data.materialRequests.filter((request) =>
    (requestStatusFilter === "All" || request.status === requestStatusFilter) &&
    (projectFilter === "All" || request.project === projectFilter)
  );
  const inventory = data.materials.filter((item) => getAvailableMaterialQuantity(item.stock) > 0);
  const hasAvailableMaterials = data.materialAllocations.some((item) => item.remainingQuantity > 0);
  const categoryPageItems = data.materialCategories.slice((categoryPage - 1) * pageSize, categoryPage * pageSize);
  const inventoryPageItems = inventory.slice((inventoryPage - 1) * pageSize, inventoryPage * pageSize);
  const balancePageItems = siteBalances.slice((balancePage - 1) * pageSize, balancePage * pageSize);
  const assignmentPageItems = allocations.slice((assignmentPage - 1) * pageSize, assignmentPage * pageSize);
  const requestPageItems = materialRequests.slice((requestPage - 1) * pageSize, requestPage * pageSize);
  const usagePageItems = usageLogs.slice((usagePage - 1) * pageSize, usagePage * pageSize);
  const restoreBalance = (balance: (typeof siteBalances)[number]) => {
    setRestoringBalance(balance.key);
    void onRestoreSiteMaterials(balance.project, balance.material, balance.unit).finally(() => setRestoringBalance(null));
  };
  const submitAllocationEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!allocationForEdit || editBusy) return;
    const form = new FormData(event.currentTarget);
    setEditBusy(true);
    try {
      if (await onMaterialAllocationEdit(allocationForEdit, {
        material: String(form.get("material") ?? ""),
        project: String(form.get("project") ?? ""),
        quantity: Number(form.get("quantity"))
      })) setAllocationForEdit(null);
    } finally {
      setEditBusy(false);
    }
  };
  const submitRequestEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!requestForEdit || editBusy) return;
    const form = new FormData(event.currentTarget);
    setEditBusy(true);
    try {
      if (await onMaterialRequestEdit(requestForEdit, {
        material: String(form.get("material") ?? ""),
        project: String(form.get("project") ?? ""),
        quantity: String(form.get("quantity") ?? "").trim(),
        note: String(form.get("note") ?? "").trim()
      })) setRequestForEdit(null);
    } finally {
      setEditBusy(false);
    }
  };
  const submitUsageEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!usageForEdit || editBusy) return;
    const form = new FormData(event.currentTarget);
    setEditBusy(true);
    try {
      if (await onMaterialUsageEdit(usageForEdit, {
        quantity: Number(form.get("quantity")),
        note: String(form.get("note") ?? "").trim()
      })) setUsageForEdit(null);
    } finally {
      setEditBusy(false);
    }
  };
  useEffect(() => {
    setBalancePage(1);
    setAssignmentPage(1);
    setRequestPage(1);
  }, [projectFilter]);
  useEffect(() => {
    setRequestPage(1);
  }, [requestStatusFilter]);
  useEffect(() => {
    setUsagePage(1);
  }, [materialLogProjectFilter]);
  useEffect(() => {
    setCategoryPage((page) => Math.min(page, Math.max(1, Math.ceil(data.materialCategories.length / pageSize))));
    setInventoryPage((page) => Math.min(page, Math.max(1, Math.ceil(inventory.length / pageSize))));
    setBalancePage((page) => Math.min(page, Math.max(1, Math.ceil(siteBalances.length / pageSize))));
    setAssignmentPage((page) => Math.min(page, Math.max(1, Math.ceil(allocations.length / pageSize))));
    setRequestPage((page) => Math.min(page, Math.max(1, Math.ceil(materialRequests.length / pageSize))));
    setUsagePage((page) => Math.min(page, Math.max(1, Math.ceil(usageLogs.length / pageSize))));
  }, [allocations.length, data.materialCategories.length, inventory.length, materialRequests.length, pageSize, siteBalances.length, usageLogs.length]);

  return <div className="feature-page owner-materials-page">
    <section className="panel feature-panel">
      <div className="list-toolbar"><div><span className="panel-kicker">MATERIAL CATEGORIES</span><h2 className="list-title">Company material categories</h2></div><div className="toolbar-actions">
        <button className="button button-outline" onClick={() => onCreate("material-category")}>＋ Add category</button>
      </div></div>
      {data.materialCategories.length ? <div className="data-table-wrap"><table className="data-table"><thead><tr><th>Category</th><th>Created by</th><th>Created</th></tr></thead><tbody>
        {categoryPageItems.map((category) => <tr key={category.id}><td>{category.name}</td><td>{category.createdBy || "—"}</td><td>{category.createdAt}</td></tr>)}
      </tbody></table></div> : <p className="people-empty">No material categories yet. Add a category before recording stock.</p>}
      <RecordPagination page={categoryPage} totalItems={data.materialCategories.length} pageSize={pageSize} onPageChange={setCategoryPage} />
    </section>
    <section className="panel feature-panel">
      <div className="list-toolbar"><div><span className="panel-kicker">COMPANY MATERIALS</span><h2 className="list-title">Materials available to the company</h2></div><div className="toolbar-actions">
        <button className="button button-outline" onClick={() => onCreate("material")}>＋ Record materials</button>
      </div></div>
      {inventory.length ? <div className="data-table-wrap"><table className="data-table"><thead><tr><th>Material</th><th>Category</th><th>In stock</th><th>Last updated</th></tr></thead><tbody>
        {inventoryPageItems.map((item) => <tr key={item.id}><td>{item.material}</td><td>{item.category || "—"}</td><td>{item.stock}</td><td>{item.lastUpdated}</td></tr>)}
      </tbody></table></div> : <p className="people-empty">No company materials are currently in stock.</p>}
      <RecordPagination page={inventoryPage} totalItems={inventory.length} pageSize={pageSize} onPageChange={setInventoryPage} />
    </section>

    <section className="panel feature-panel">
      <div className="list-toolbar"><div><span className="panel-kicker">SITE MATERIAL BALANCE</span><h2 className="list-title">Material at sites</h2></div></div>
      {siteBalances.length ? <>
        <div className="data-table-wrap"><table className="data-table"><thead><tr><th>Material</th><th>Project / site</th><th>Assigned in</th><th>Used out</th><th>Returned</th><th>Remaining</th><th>Inventory</th></tr></thead><tbody>
          {balancePageItems.map((balance) => <tr key={balance.key}><td>{balance.material}</td><td>{balance.project}</td><td>{balance.assignedQuantity} {balance.unit}</td><td>{balance.usedQuantity} {balance.unit}</td><td>{balance.returnedQuantity} {balance.unit}</td><td>{balance.remainingQuantity} {balance.unit}</td><td>{balance.remainingQuantity > 0 ? <button className="button button-outline" disabled={restoringBalance === balance.key} onClick={() => restoreBalance(balance)}>{restoringBalance === balance.key ? "Restoring…" : "Restore remaining"}</button> : "—"}</td></tr>)}
        </tbody></table></div>
        <RecordPagination page={balancePage} totalItems={siteBalances.length} pageSize={pageSize} onPageChange={setBalancePage} />
      </> : <p className="people-empty">No materials have been assigned to sites yet.</p>}
    </section>

    <section className="panel feature-panel">
      <div className="list-toolbar"><div><span className="panel-kicker">SITE ASSIGNMENTS & REQUESTS</span><h2 className="list-title">Assigned materials</h2></div><div className="toolbar-actions">
        <select className="select-button" aria-label="Filter assignments and requests by project" value={projectFilter} onChange={(event) => setProjectFilter(event.target.value)}><option value="All">All projects</option>{projects.map((project) => <option key={project} value={project}>{project}</option>)}</select>
        <select className="select-button" aria-label="Filter assignments and requests by status" value={requestStatusFilter} onChange={(event) => setRequestStatusFilter(event.target.value)}><option value="All">All request statuses</option><option>Pending review</option><option>Approved</option><option>Declined</option></select>
        <button className="button button-primary" onClick={() => onCreate("material-allocation")}>＋ Assign materials</button>
      </div></div>
      {allocations.length ? <div className="data-table-wrap"><table className="data-table"><thead><tr><th>Material</th><th>Project / site</th><th>Assigned</th><th>Assigned by</th><th>Actions</th></tr></thead><tbody>
        {assignmentPageItems.map((item) => <tr key={item.id}><td>{item.material}</td><td>{item.project}</td><td>{item.quantity} {item.unit}</td><td>{item.assignedBy}<small className="table-subtext">{item.assignedAt}</small></td><td>{item.editedAt && <span className="expense-edited-badge">Edited</span>}{sameAssignmentName(item.assignedBy, currentUser ?? "") && <button className="icon-button material-edit-button" type="button" aria-label={`Edit material assignment for ${item.material}`} title="Edit assignment" onClick={() => setAllocationForEdit(item)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" /></svg></button>}</td></tr>)}
      </tbody></table></div> : <p className="people-empty">No materials have been assigned to sites yet.</p>}
      <RecordPagination page={assignmentPage} totalItems={allocations.length} pageSize={pageSize} onPageChange={setAssignmentPage} />
      <div className="material-request-history"><div className="list-toolbar"><div><span className="panel-kicker">TEAM REQUESTS</span><h3 className="list-title">Requests for additional materials</h3></div>{canRequest && <div className="toolbar-actions"><button className="button button-outline" onClick={() => onCreate("material-request")}>＋ Request materials</button></div>}</div>
        {materialRequests.length ? <div className="data-table-wrap"><table className="data-table"><thead><tr><th>Material</th><th>Project / site</th><th>Quantity</th><th>Requested by</th><th>Requested</th><th>Status</th><th>Review</th><th>Actions</th></tr></thead><tbody>
          {requestPageItems.map((request) => {
            const canReviewRequest = !canRequest || request.requestedBy.toLowerCase() !== currentUser?.toLowerCase();
              const canEditRequest = request.status === "Pending review" &&
                sameAssignmentName(request.requestedBy, currentUser ?? "");
              return <tr key={request.id}><td>{request.material}{request.note && <small className="table-subtext">{request.note}</small>}</td><td>{request.project}</td><td>{request.quantity}</td><td>{request.requestedBy}</td><td>{request.requestedAt}</td><td><span className={`status-badge status-${request.status.toLowerCase().replace(/[^a-z]+/g, "-")}`}>{request.status}</span>{request.editedAt && <span className="expense-edited-badge">Edited</span>}</td><td>{request.status === "Pending review" ? canReviewRequest ? <div className="table-actions"><button className="button button-outline" onClick={() => onMaterialRequestStatus(request, "Approved")}>Approve & assign</button><button className="button button-outline" onClick={() => onMaterialRequestStatus(request, "Declined")}>Decline</button></div> : "Awaiting review" : request.status === "Approved" ? "Assigned to site" : request.reviewedBy ? `Reviewed by ${request.reviewedBy}` : "—"}</td><td>{canEditRequest && <button className="icon-button material-edit-button" type="button" aria-label={`Edit material request for ${request.material}`} title="Edit request" onClick={() => setRequestForEdit(request)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" /></svg></button>}</td></tr>;
          })}
        </tbody></table></div> : <p className="people-empty">No material requests match this filter.</p>}
        <RecordPagination page={requestPage} totalItems={materialRequests.length} pageSize={pageSize} onPageChange={setRequestPage} />
      </div>
    </section>

    <section className="panel feature-panel">
      <div className="list-toolbar"><div><span className="panel-kicker">MATERIAL LOGS</span><h2 className="list-title">Team material usage logs</h2></div><div className="toolbar-actions">
        <select className="select-button" aria-label="Filter material logs by project" value={materialLogProjectFilter} onChange={(event) => setMaterialLogProjectFilter(event.target.value)}><option value="All">All projects</option>{projects.map((project) => <option key={project} value={project}>{project}</option>)}</select>
        <button className="button button-primary" disabled={!hasAvailableMaterials} onClick={() => onCreate("material-log")}>＋ Log material</button>
      </div></div>
      {!hasAvailableMaterials && <p className="feature-subtitle">Assign available company materials to a project before logging material use.</p>}
      {usageLogs.length ? <div className="data-table-wrap"><table className="data-table"><thead><tr><th>Material</th><th>Project / site</th><th>Used</th><th>Logged by</th><th>Logged</th><th>Note</th><th>Actions</th></tr></thead><tbody>
        {usagePageItems.map((log) => {
          const allocation = data.materialAllocations.find((item) => item.id === log.allocationId);
          const canEditLog = sameAssignmentName(log.loggedBy ?? log.engineer, currentUser ?? "") &&
            (allocation?.returnedQuantity ?? 0) === 0;
          return <tr key={log.id}><td>{log.material}</td><td>{log.project}</td><td>{log.quantity} {log.unit}</td><td>{log.loggedBy || log.engineer}</td><td>{log.loggedAt}</td><td>{log.note || "—"}{log.editedAt && <span className="expense-edited-badge">Edited</span>}</td><td>{canEditLog && <button className="icon-button material-edit-button" type="button" aria-label={`Edit material usage for ${log.material}`} title="Edit log" onClick={() => setUsageForEdit(log)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" /></svg></button>}</td></tr>;
        })}
      </tbody></table></div> : <p className="people-empty">No material usage logs have been submitted yet.</p>}
      <RecordPagination page={usagePage} totalItems={usageLogs.length} pageSize={pageSize} onPageChange={setUsagePage} />
    </section>
    {allocationForEdit && <div className="modal-scrim" role="presentation" onMouseDown={(event) => { if (!editBusy && event.target === event.currentTarget) setAllocationForEdit(null); }}>
      <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="owner-material-allocation-edit-title" key={allocationForEdit.id}>
        <div className="modal-heading"><div><span className="panel-kicker">MATERIAL ASSIGNMENT</span><h2 id="owner-material-allocation-edit-title">Edit assigned material</h2></div><button className="icon-button modal-close" type="button" aria-label="Close dialog" disabled={editBusy} onClick={() => setAllocationForEdit(null)}>×</button></div>
        <p>{allocationForEdit.usedQuantity} {allocationForEdit.unit} used · {allocationForEdit.returnedQuantity ?? 0} {allocationForEdit.unit} returned</p>
        <form onSubmit={(event) => void submitAllocationEdit(event)}>
          <label>Material<select name="material" required disabled={editBusy || allocationForEdit.usedQuantity > 0 || (allocationForEdit.returnedQuantity ?? 0) > 0} defaultValue={allocationForEdit.material}>
            {!data.materials.some((material) => material.material === allocationForEdit.material) && <option value={allocationForEdit.material}>{allocationForEdit.material}</option>}
            {data.materials.map((material) => <option key={material.id} value={material.material}>{material.material} · {material.stock}</option>)}
          </select></label>
          <label>Project / site<select name="project" required disabled={editBusy || allocationForEdit.usedQuantity > 0 || (allocationForEdit.returnedQuantity ?? 0) > 0} defaultValue={allocationForEdit.project}>{projects.map((project) => <option key={project} value={project}>{project}</option>)}</select></label>
          <label>Assigned quantity<input name="quantity" type="number" min={Math.max(0.001, allocationForEdit.usedQuantity + (allocationForEdit.returnedQuantity ?? 0))} step="0.001" defaultValue={allocationForEdit.quantity} required /></label>
          <div className="modal-actions"><button className="button button-outline" type="button" disabled={editBusy} onClick={() => setAllocationForEdit(null)}>Cancel</button><button className="button button-primary" type="submit" disabled={editBusy}>{editBusy ? "Saving…" : "Save changes"}</button></div>
        </form>
      </section>
    </div>}
    {requestForEdit && <div className="modal-scrim" role="presentation" onMouseDown={(event) => { if (!editBusy && event.target === event.currentTarget) setRequestForEdit(null); }}>
      <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="owner-material-request-edit-title" key={requestForEdit.id}>
        <div className="modal-heading"><div><span className="panel-kicker">PENDING MATERIAL REQUEST</span><h2 id="owner-material-request-edit-title">Edit request</h2></div><button className="icon-button modal-close" type="button" aria-label="Close dialog" disabled={editBusy} onClick={() => setRequestForEdit(null)}>×</button></div>
        <form onSubmit={(event) => void submitRequestEdit(event)}>
          <label>Material<select name="material" required defaultValue={requestForEdit.material}>
            {!data.materialCategories.some((category) => category.name === requestForEdit.material) && <option value={requestForEdit.material}>{requestForEdit.material}</option>}
            {data.materialCategories.map((category) => <option key={category.id} value={category.name}>{category.name}</option>)}
          </select></label>
          <label>Project / site<select name="project" required defaultValue={requestForEdit.project}>{projects.map((project) => <option key={project} value={project}>{project}</option>)}</select></label>
          <label>Requested quantity<input name="quantity" required defaultValue={requestForEdit.quantity} /></label>
          <label>Note<textarea name="note" rows={3} defaultValue={requestForEdit.note ?? ""} /></label>
          <div className="modal-actions"><button className="button button-outline" type="button" disabled={editBusy} onClick={() => setRequestForEdit(null)}>Cancel</button><button className="button button-primary" type="submit" disabled={editBusy}>{editBusy ? "Saving…" : "Save changes"}</button></div>
        </form>
      </section>
    </div>}
    {usageForEdit && <div className="modal-scrim" role="presentation" onMouseDown={(event) => { if (!editBusy && event.target === event.currentTarget) setUsageForEdit(null); }}>
      <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="owner-material-usage-edit-title" key={usageForEdit.id}>
        <div className="modal-heading"><div><span className="panel-kicker">MATERIAL USAGE LOG</span><h2 id="owner-material-usage-edit-title">Edit usage</h2></div><button className="icon-button modal-close" type="button" aria-label="Close dialog" disabled={editBusy} onClick={() => setUsageForEdit(null)}>×</button></div>
        <p>{usageForEdit.material} · {usageForEdit.project}</p>
        <form onSubmit={(event) => void submitUsageEdit(event)}>
          <label>Used quantity ({usageForEdit.unit})<input name="quantity" type="number" min="0.001" step="0.001" defaultValue={usageForEdit.quantity} required /></label>
          <label>Note<textarea name="note" rows={3} defaultValue={usageForEdit.note ?? ""} /></label>
          <div className="modal-actions"><button className="button button-outline" type="button" disabled={editBusy} onClick={() => setUsageForEdit(null)}>Cancel</button><button className="button button-primary" type="submit" disabled={editBusy}>{editBusy ? "Saving…" : "Save changes"}</button></div>
        </form>
      </section>
    </div>}
  </div>;
}

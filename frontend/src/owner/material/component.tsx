import { useEffect, useState } from "react";
import type { DashboardData, MaterialRequest, RecordModalType } from "../../common/types";
import { RecordPagination, useResponsivePageSize } from "../../common/pagination";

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
  onRestoreSiteMaterials: (project: string, material: string, unit: string) => Promise<void>;
};

export function OwnerMaterialsComponent({ data, currentUser, canRequest = false, onCreate, onMaterialRequestStatus, onRestoreSiteMaterials }: OwnerMaterialsProps) {
  const balancePageSize = useResponsivePageSize(5, 10);
  const [projectFilter, setProjectFilter] = useState("All");
  const [requestStatusFilter, setRequestStatusFilter] = useState("All");
  const [materialLogProjectFilter, setMaterialLogProjectFilter] = useState("All");
  const [balancePage, setBalancePage] = useState(1);
  const [restoringBalance, setRestoringBalance] = useState<string | null>(null);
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
  const balancePageItems = siteBalances.slice((balancePage - 1) * balancePageSize, balancePage * balancePageSize);
  const restoreBalance = (balance: (typeof siteBalances)[number]) => {
    setRestoringBalance(balance.key);
    void onRestoreSiteMaterials(balance.project, balance.material, balance.unit).finally(() => setRestoringBalance(null));
  };
  useEffect(() => {
    setBalancePage(1);
  }, [projectFilter]);
  useEffect(() => {
    const totalPages = Math.max(1, Math.ceil(siteBalances.length / balancePageSize));
    setBalancePage((page) => Math.min(page, totalPages));
  }, [siteBalances.length, balancePageSize]);

  return <div className="feature-page owner-materials-page">
    <section className="panel feature-panel">
      <div className="list-toolbar"><div><span className="panel-kicker">MATERIAL CATEGORIES</span><h2 className="list-title">Company material categories</h2></div><div className="toolbar-actions">
        <button className="button button-outline" onClick={() => onCreate("material-category")}>＋ Add category</button>
      </div></div>
      {data.materialCategories.length ? <div className="data-table-wrap"><table className="data-table"><thead><tr><th>Category</th><th>Created by</th><th>Created</th></tr></thead><tbody>
        {data.materialCategories.map((category) => <tr key={category.id}><td>{category.name}</td><td>{category.createdBy || "—"}</td><td>{category.createdAt}</td></tr>)}
      </tbody></table></div> : <p className="people-empty">No material categories yet. Add a category before recording stock.</p>}
    </section>
    <section className="panel feature-panel">
      <div className="list-toolbar"><div><span className="panel-kicker">COMPANY MATERIALS</span><h2 className="list-title">Materials available to the company</h2></div><div className="toolbar-actions">
        <button className="button button-outline" onClick={() => onCreate("material")}>＋ Record materials</button>
      </div></div>
      {inventory.length ? <div className="data-table-wrap"><table className="data-table"><thead><tr><th>Material</th><th>Category</th><th>In stock</th><th>Last updated</th></tr></thead><tbody>
        {inventory.map((item) => <tr key={item.id}><td>{item.material}</td><td>{item.category || "—"}</td><td>{item.stock}</td><td>{item.lastUpdated}</td></tr>)}
      </tbody></table></div> : <p className="people-empty">No company materials are currently in stock.</p>}
    </section>

    <section className="panel feature-panel">
      <div className="list-toolbar"><div><span className="panel-kicker">SITE MATERIAL BALANCE</span><h2 className="list-title">Material at sites</h2></div></div>
      {siteBalances.length ? <>
        <div className="data-table-wrap"><table className="data-table"><thead><tr><th>Material</th><th>Project / site</th><th>Assigned in</th><th>Used out</th><th>Returned</th><th>Remaining</th><th>Inventory</th></tr></thead><tbody>
          {balancePageItems.map((balance) => <tr key={balance.key}><td>{balance.material}</td><td>{balance.project}</td><td>{balance.assignedQuantity} {balance.unit}</td><td>{balance.usedQuantity} {balance.unit}</td><td>{balance.returnedQuantity} {balance.unit}</td><td>{balance.remainingQuantity} {balance.unit}</td><td>{balance.remainingQuantity > 0 ? <button className="button button-outline" disabled={restoringBalance === balance.key} onClick={() => restoreBalance(balance)}>{restoringBalance === balance.key ? "Restoring…" : "Restore remaining"}</button> : "—"}</td></tr>)}
        </tbody></table></div>
        <RecordPagination page={balancePage} totalItems={siteBalances.length} pageSize={balancePageSize} onPageChange={setBalancePage} />
      </> : <p className="people-empty">No materials have been assigned to sites yet.</p>}
    </section>

    <section className="panel feature-panel">
      <div className="list-toolbar"><div><span className="panel-kicker">SITE ASSIGNMENTS & REQUESTS</span><h2 className="list-title">Assigned materials</h2></div><div className="toolbar-actions">
        <select className="select-button" aria-label="Filter assignments and requests by project" value={projectFilter} onChange={(event) => setProjectFilter(event.target.value)}><option value="All">All projects</option>{projects.map((project) => <option key={project} value={project}>{project}</option>)}</select>
        <select className="select-button" aria-label="Filter assignments and requests by status" value={requestStatusFilter} onChange={(event) => setRequestStatusFilter(event.target.value)}><option value="All">All request statuses</option><option>Pending review</option><option>Approved</option><option>Declined</option></select>
        <button className="button button-primary" onClick={() => onCreate("material-allocation")}>＋ Assign materials</button>
      </div></div>
      {allocations.length ? <div className="data-table-wrap"><table className="data-table"><thead><tr><th>Material</th><th>Project / site</th><th>Assigned</th><th>Assigned by</th></tr></thead><tbody>
        {allocations.map((item) => <tr key={item.id}><td>{item.material}</td><td>{item.project}</td><td>{item.quantity} {item.unit}</td><td>{item.assignedBy}<small className="table-subtext">{item.assignedAt}</small></td></tr>)}
      </tbody></table></div> : <p className="people-empty">No materials have been assigned to sites yet.</p>}
      <div className="material-request-history"><div className="list-toolbar"><div><span className="panel-kicker">TEAM REQUESTS</span><h3 className="list-title">Requests for additional materials</h3></div>{canRequest && <div className="toolbar-actions"><button className="button button-outline" onClick={() => onCreate("material-request")}>＋ Request materials</button></div>}</div>
        {materialRequests.length ? <div className="data-table-wrap"><table className="data-table"><thead><tr><th>Material</th><th>Project / site</th><th>Quantity</th><th>Requested by</th><th>Requested</th><th>Status</th><th>Review</th></tr></thead><tbody>
          {materialRequests.map((request) => {
            const canReviewRequest = !canRequest || request.requestedBy.toLowerCase() !== currentUser?.toLowerCase();
              return <tr key={request.id}><td>{request.material}{request.note && <small className="table-subtext">{request.note}</small>}</td><td>{request.project}</td><td>{request.quantity}</td><td>{request.requestedBy}</td><td>{request.requestedAt}</td><td><span className={`status-badge status-${request.status.toLowerCase().replace(/[^a-z]+/g, "-")}`}>{request.status}</span></td><td>{request.status === "Pending review" ? canReviewRequest ? <div className="table-actions"><button className="button button-outline" onClick={() => onMaterialRequestStatus(request, "Approved")}>Approve & assign</button><button className="button button-outline" onClick={() => onMaterialRequestStatus(request, "Declined")}>Decline</button></div> : "Awaiting review" : request.status === "Approved" ? "Assigned to site" : request.reviewedBy ? `Reviewed by ${request.reviewedBy}` : "—"}</td></tr>;
          })}
        </tbody></table></div> : <p className="people-empty">No material requests match this filter.</p>}
      </div>
    </section>

    <section className="panel feature-panel">
      <div className="list-toolbar"><div><span className="panel-kicker">MATERIAL LOGS</span><h2 className="list-title">Team material usage logs</h2></div><div className="toolbar-actions">
        <select className="select-button" aria-label="Filter material logs by project" value={materialLogProjectFilter} onChange={(event) => setMaterialLogProjectFilter(event.target.value)}><option value="All">All projects</option>{projects.map((project) => <option key={project} value={project}>{project}</option>)}</select>
        <button className="button button-primary" disabled={!hasAvailableMaterials} onClick={() => onCreate("material-log")}>＋ Log material</button>
      </div></div>
      {!hasAvailableMaterials && <p className="feature-subtitle">Assign available company materials to a project before logging material use.</p>}
      {usageLogs.length ? <div className="data-table-wrap"><table className="data-table"><thead><tr><th>Material</th><th>Project / site</th><th>Used</th><th>Logged by</th><th>Logged</th><th>Note</th></tr></thead><tbody>
        {usageLogs.map((log) => <tr key={log.id}><td>{log.material}</td><td>{log.project}</td><td>{log.quantity} {log.unit}</td><td>{log.loggedBy || log.engineer}</td><td>{log.loggedAt}</td><td>{log.note || "—"}</td></tr>)}
      </tbody></table></div> : <p className="people-empty">No material usage logs have been submitted yet.</p>}
    </section>
  </div>;
}

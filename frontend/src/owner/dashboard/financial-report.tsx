import { useEffect, useMemo, useState } from "react";
import type { DashboardData, Project } from "../../common/types";
import { formatCurrency, formatMonthLabel, isLoggedExpense, monthKeyForDate } from "../../common/utils";
import { apiFetch } from "../../common/api";
import { RecordPagination, useResponsivePageSize } from "../../common/pagination";

type ProjectFinancials = { project: Project; quotations: number; payments: number; revenue: number; expenses: number; expenditure: number; profit: number };
type ProjectFinancialTotals = Omit<ProjectFinancials, "project" | "profit">;
type ProjectFinancialPage = { page: number; pageSize: number; totalItems: number; totalPages: number };

export default function OwnerFinancialReport({ data, selectedMonth, onMonthChange, onBack }: { data: DashboardData; selectedMonth: string; onMonthChange: (month: string) => void; onBack: () => void }) {
  const projectsPerPage = useResponsivePageSize(5, 10);
  const [projectFilter, setProjectFilter] = useState("All");
  const [projectPage, setProjectPage] = useState(1);
  const [financialRows, setFinancialRows] = useState<ProjectFinancials[]>([]);
  const [financialPage, setFinancialPage] = useState<ProjectFinancialPage>({
    page: 1,
    pageSize: projectsPerPage,
    totalItems: 0,
    totalPages: 1
  });
  const [financialRowsLoading, setFinancialRowsLoading] = useState(true);
  const [financialRowsError, setFinancialRowsError] = useState("");
  const [financialRowsRetry, setFinancialRowsRetry] = useState(0);
  const monthLabel = selectedMonth ? formatMonthLabel(selectedMonth) : "All months";

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({
      month: selectedMonth,
      page: String(projectPage),
      pageSize: String(projectsPerPage)
    });
    if (projectFilter !== "All") params.set("project", projectFilter);

    setFinancialRowsLoading(true);
    setFinancialRowsError("");
    setFinancialRows([]);
    void apiFetch(`/api/reports/project-financials?${params.toString()}`, { signal: controller.signal })
      .then(async (response) => {
        const result = await response.json() as {
          records?: ProjectFinancials[];
          pagination?: ProjectFinancialPage;
          error?: string;
        };
        if (!response.ok) throw new Error(result.error || `Financial project request failed (${response.status}).`);
        if (!Array.isArray(result.records) || !result.pagination) {
          throw new Error("Financial project response did not include records and pagination details.");
        }
        setFinancialRows(result.records);
        setFinancialPage(result.pagination);
        if (result.pagination.page !== projectPage) setProjectPage(result.pagination.page);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setFinancialRowsError(error instanceof Error ? error.message : "Financial project data could not be loaded.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setFinancialRowsLoading(false);
      });

    return () => controller.abort();
  }, [selectedMonth, projectFilter, projectPage, financialRowsRetry, projectsPerPage]);

  const projectFinancials = useMemo(() => {
    const totals = new Map<string, ProjectFinancialTotals>();
    for (const project of data.projects) {
      totals.set(project.name, { quotations: 0, payments: 0, revenue: 0, expenses: 0, expenditure: 0 });
    }
    for (const quote of data.quotes) {
      if (selectedMonth && monthKeyForDate(quote.date) !== selectedMonth) continue;
      const total = totals.get(quote.project);
      if (total) total.quotations += 1;
    }
    for (const payment of data.payments) {
      if (selectedMonth && monthKeyForDate(payment.date) !== selectedMonth) continue;
      const total = totals.get(payment.project);
      if (total) {
        total.payments += 1;
        total.revenue += payment.amount;
      }
    }
    for (const expense of data.expenses) {
      if (!isLoggedExpense(expense) || (selectedMonth && monthKeyForDate(expense.date) !== selectedMonth)) continue;
      if (!expense.project) continue;
      const total = totals.get(expense.project);
      if (total) {
        total.expenses += 1;
        total.expenditure += expense.amount;
      }
    }
    return data.projects
      .filter((project) => projectFilter === "All" || project.name === projectFilter)
      .map((project) => {
        const total = totals.get(project.name);
        const revenue = total?.revenue ?? 0;
        const expenditure = total?.expenditure ?? 0;
        return {
          project,
          quotations: total?.quotations ?? 0,
          payments: total?.payments ?? 0,
          revenue,
          expenses: total?.expenses ?? 0,
          expenditure,
          profit: revenue - expenditure
        };
      });
  }, [data.projects, data.quotes, data.payments, data.expenses, selectedMonth, projectFilter]);
  const totalRevenue = projectFinancials.reduce((total, item) => total + item.revenue, 0);
  const totalExpenditure = projectFinancials.reduce((total, item) => total + item.expenditure, 0);
  const totalPayments = projectFinancials.reduce((total, item) => total + item.payments, 0);
  const totalExpenses = projectFinancials.reduce((total, item) => total + item.expenses, 0);
  const totalProfit = totalRevenue - totalExpenditure;
  const chartPageItems = projectFinancials.slice(
    (projectPage - 1) * projectsPerPage,
    projectPage * projectsPerPage
  );
  const chartMax = Math.max(0, ...chartPageItems.flatMap((item) => [item.revenue, item.expenditure])) / 1000;
  const chartAxisMax = chartMax > 0 ? Math.ceil(chartMax / 4) * 4 : 4;
  const chartAxisLabels = Array.from({ length: 5 }, (_, index) => Math.round(chartAxisMax * (4 - index) / 4));
  const maxAbsoluteProfit = Math.max(0, ...chartPageItems.map((item) => Math.abs(item.profit)));

  return <div className="financial-report">
    <section className="panel feature-panel financial-report-panel">
      <div className="list-toolbar">
        <div><span className="panel-kicker">PROJECT PERFORMANCE</span><h2 className="list-title">Revenue vs expenses by project</h2></div>
        <div className="toolbar-actions">
          <select className="select-button" aria-label="Filter financial report by project" value={projectFilter} onChange={(event) => { setProjectFilter(event.target.value); setProjectPage(1); }}>
            <option value="All">All projects</option>
            {data.projects.map((project) => <option key={project.id} value={project.name}>{project.name}</option>)}
          </select>
          <input className="select-button" type="month" aria-label="Filter financial report by month" value={selectedMonth} onChange={(event) => { onMonthChange(event.target.value); setProjectPage(1); }} />
          <button className="button button-outline" onClick={onBack}>← Dashboard</button>
        </div>
      </div>
      <section className="payment-summary-grid" aria-label={`Financial totals for ${monthLabel}`}>
        <article className="payment-summary-stat"><span>Revenue received</span><strong>{formatCurrency(totalRevenue)}</strong><small>{totalPayments} payments · {monthLabel}</small></article>
        <article className="payment-summary-stat"><span>Expenses logged</span><strong>{formatCurrency(totalExpenditure)}</strong><small>{totalExpenses} records · {monthLabel}</small></article>
        <article className="payment-summary-stat"><span>Profit / loss</span><strong className={totalProfit < 0 ? "financial-loss" : ""}>{formatCurrency(totalProfit)}</strong><small>Revenue less expenses</small></article>
      </section>
      {projectFinancials.length ? <div className="financial-report-charts">
        <section className="financial-report-chart-panel">
          <div className="financial-report-chart-heading"><div><h3>Payments received vs expenses</h3><p>{monthLabel} project totals · INR thousands</p></div><div className="chart-legend"><span><i className="legend-orange" /> Revenue</span><span><i className="legend-charcoal" /> Expenditure</span></div></div>
          <div className="financial-chart-scroll">
            <div className="chart financial-report-bar-chart" style={{ width: `${Math.max(chartPageItems.length * 100, 520)}px` }} role="img" aria-label={`Revenue and expenditure for ${chartPageItems.map((item) => item.project.name).join(", ")}`}>
              <div className="chart-y">{chartAxisLabels.map((label, index) => <span key={index}>{label}</span>)}</div>
              <div className="chart-plot"><div className="chart-gridlines"><i /><i /><i /><i /><i /></div><div className="bar-groups" style={{ gridTemplateColumns: `repeat(${chartPageItems.length}, minmax(0, 1fr))` }}>
                {chartPageItems.map((item) => <div className="bar-group" key={item.project.id}><div className="bars">
                  <span className="bar revenue-bar" style={{ height: `${item.revenue / 1000 / chartAxisMax * 100}%` }} data-tooltip={`Revenue · ${formatCurrency(item.revenue)}`} />
                  <span className="bar expense-bar" style={{ height: `${item.expenditure / 1000 / chartAxisMax * 100}%` }} data-tooltip={`Expenditure · ${formatCurrency(item.expenditure)}`} />
                </div><span className="bar-month" title={item.project.name}>{item.project.name}</span></div>)}
              </div></div>
            </div>
          </div>
          <RecordPagination page={projectPage} totalItems={projectFinancials.length} pageSize={projectsPerPage} onPageChange={setProjectPage} />
        </section>
        <section className="financial-report-chart-panel">
          <div className="financial-report-chart-heading"><div><h3>Profit by project</h3><p>Revenue less expenditure</p></div></div>
          {maxAbsoluteProfit > 0 ? <div className="financial-profit-chart">{chartPageItems.map((item) => <div className="financial-profit-row" key={item.project.id}>
            <span title={item.project.name}>{item.project.name}</span><div className="financial-profit-track"><i className={item.profit < 0 ? "financial-profit-negative" : ""} style={{ width: `${Math.abs(item.profit) / maxAbsoluteProfit * 100}%` }} /></div><strong className={item.profit < 0 ? "financial-loss" : ""}>{formatCurrency(item.profit)}</strong>
          </div>)}</div> : <div className="inline-empty financial-profit-empty">Profit data will appear when revenue or expenditure is recorded.</div>}
          <RecordPagination page={projectPage} totalItems={projectFinancials.length} pageSize={projectsPerPage} onPageChange={setProjectPage} />
        </section>
      </div> : null}
      {financialRowsError
        ? <div className="inline-empty financial-report-error" role="alert">{financialRowsError}<button className="text-link" type="button" onClick={() => setFinancialRowsRetry((retry) => retry + 1)}>Retry</button></div>
        : financialRowsLoading && !financialRows.length
          ? <div className="inline-empty" role="status">Loading project financials…</div>
          : financialPage.totalItems ? <>
        <div className="financial-report-table-wrap"><table className="financial-report-table">
        <thead><tr><th>Project</th><th>Quotations</th><th>Payments</th><th>Revenue received</th><th>Expenses</th><th>Expenditure</th><th>Profit / loss</th></tr></thead>
        <tbody>{financialRows.map(({ project, quotations, payments, revenue, expenses, expenditure, profit }) => <tr key={project.id}>
          <td><strong>{project.name}</strong><small>{project.site}</small></td>
          <td>{quotations}</td>
          <td>{payments}</td>
          <td>{formatCurrency(revenue)}</td>
          <td>{expenses}</td>
          <td>{formatCurrency(expenditure)}</td>
          <td className={profit < 0 ? "financial-loss" : ""}>{formatCurrency(profit)}</td>
        </tr>)}</tbody>
      </table></div>
        {financialPage.totalPages > 1 && <div className="financial-report-pagination">
          <span>Showing {(financialPage.page - 1) * financialPage.pageSize + 1}–{Math.min(financialPage.page * financialPage.pageSize, financialPage.totalItems)} of {financialPage.totalItems}</span>
          <div>
            <button className="button button-outline" type="button" disabled={financialPage.page <= 1 || financialRowsLoading} onClick={() => setProjectPage((page) => page - 1)}>Previous</button>
            <span>Page {financialPage.page} of {financialPage.totalPages}</span>
            <button className="button button-outline" type="button" disabled={financialPage.page >= financialPage.totalPages || financialRowsLoading} onClick={() => setProjectPage((page) => page + 1)}>Next</button>
          </div>
        </div>}
      </> : <div className="inline-empty">No project financial data is available yet.</div>}
    </section>
  </div>;
}

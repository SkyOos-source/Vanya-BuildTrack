import { failure, result } from "../shared";
import { projectFinancialsForPage, reportForMonth } from "./data";

function isValidMonth(month: string) {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  return Boolean(match && Number(match[2]) >= 1 && Number(match[2]) <= 12);
}

export function getReport(type: string, requestedMonth?: string, requestedPage?: number, requestedPageSize?: number, projectFilter?: string) {
  if (type === "project-financials") {
    const month = requestedMonth ?? "";
    if (month && !isValidMonth(month)) return failure(400, "Report month must be a valid YYYY-MM value.");
    const page = requestedPage ?? 1;
    if (!Number.isInteger(page) || page < 1) return failure(400, "Report page must be a positive integer.");
    const pageSize = requestedPageSize ?? 10;
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
      return failure(400, "Report page size must be an integer between 1 and 100.");
    }
    return result({
      generatedAt: new Date().toISOString(),
      type,
      month,
      ...projectFinancialsForPage(month, page, pageSize, projectFilter)
    });
  }

  const month = requestedMonth ?? new Date().toISOString().slice(0, 7);
  if (!isValidMonth(month)) return failure(400, "Report month must be a valid YYYY-MM value.");
  const report = reportForMonth(type, month);
  if (!report) return failure(404, "Report type not found.");
  return result({ generatedAt: new Date().toISOString(), type, month, ...report });
}

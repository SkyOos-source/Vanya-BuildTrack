import * as yup from "yup";
import { Attendance, AttendanceLeaveRequest, AttendanceRegularizationRequest, attendance, attendanceLeaveRequests, attendanceLeaves, attendanceRegularizationRequests, nextAttendanceLeaveId, nextId, people, readAttendanceProof, readText } from "../../data/store";
import { failure, result } from "../shared";
import { R2StorageError, uploadBase64Image } from "../../object-storage/r2";
import { commonRecordFields, optionalTextInput, validateWithYup } from "../../security/validation";

const attendanceBodySchema = yup.object({
  ...commonRecordFields,
  engineer: optionalTextInput,
  date: optionalTextInput,
  endDate: optionalTextInput,
  startDate: optionalTextInput,
  toDate: optionalTextInput,
  reason: optionalTextInput,
  attendanceId: optionalTextInput,
  capturedAt: optionalTextInput,
  title: optionalTextInput,
  decision: yup.mixed().test("decision", "Decision must be Approved or Declined.", (value) =>
    value === undefined || value === "Approved" || value === "Declined"
  ),
  regularizedBy: optionalTextInput,
  action: yup.mixed().test("attendance-action", "Attendance action is invalid.", (value) =>
    value === undefined || value === "check-in" || value === "check-out"
  ),
  proof: yup.mixed().test("attendance-proof", "Attendance proof must be an object.", (value) =>
    value === undefined || value !== null && typeof value === "object" && !Array.isArray(value) &&
    typeof (value as Record<string, unknown>).image === "string" &&
    typeof (value as Record<string, unknown>).capturedAt === "string" &&
    typeof (value as Record<string, unknown>).latitude === "number" &&
    typeof (value as Record<string, unknown>).longitude === "number" &&
    typeof (value as Record<string, unknown>).accuracy === "number" &&
    ((value as Record<string, unknown>).locationName === undefined || typeof (value as Record<string, unknown>).locationName === "string")
  )
}).required();

function validateAttendanceBody(body: unknown) {
  const validation = validateWithYup(attendanceBodySchema, body);
  return validation.error ? failure(400, validation.error) : undefined;
}

function dateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function attendanceWorkingDates(startDate: Date, endDate: Date) {
  const dates: string[] = [];
  const cursor = new Date(startDate);
  while (cursor <= endDate) {
    if (cursor.getUTCDay() !== 0) dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

function isAttendanceDayComplete(date: string, now = new Date()) {
  return date < dateKey(now);
}

function noCheckInStatus(date: string, now: Date) {
  const leave = attendanceLeaves.find((item) => item.date === date);
  if (new Date(`${date}T00:00:00`).getDay() === 0 || leave) return leave?.title ?? "Weekly Off";
  const today = dateKey(now);
  const endOfToday = new Date(`${today}T00:00:00`);
  endOfToday.setDate(endOfToday.getDate() + 1);
  return date < today || date === today && now >= endOfToday ? "Absent" : "Scheduled";
}

function ensureExpectedAttendanceForStaff(now = new Date()) {
  const today = dateKey(now);
  for (const person of people.filter((item) => item.role === "Site Engineer" || item.role === "Project Manager")) {
    const datedRecords = attendance.filter((record) => record.engineer === person.name && record.date && record.date <= today);
    const firstDate = datedRecords.reduce((earliest, record) => record.date! < earliest ? record.date! : earliest, today);
    const date = new Date(`${firstDate}T00:00:00`);
    while (dateKey(date) <= today) {
      const currentDate = dateKey(date);
      if (!attendance.some((record) => record.engineer === person.name && record.date === currentDate)) {
        const approvedLeave = attendanceLeaveRequests.some((request) =>
          request.engineer === person.name &&
          request.date <= currentDate &&
          (request.endDate ?? request.date) >= currentDate &&
          request.status === "Approved"
        );
        attendance.unshift({
          id: `AUTO-${person.id}-${currentDate}`,
          engineer: person.name,
          present: "—",
          shift: "Full day",
          status: approvedLeave ? "Off" : noCheckInStatus(currentDate, now),
          evidence: approvedLeave ? "Approved staff leave" : "No check-in recorded",
          date: currentDate
        });
      }
      date.setDate(date.getDate() + 1);
    }
  }
}

function hasMissedCheckOutDeadline(record: Attendance, now = Date.now()) {
  if (!record.checkIn || record.checkOut || record.checkoutRegularization) return false;
  const checkInTime = Date.parse(record.checkIn.capturedAt);
  return Number.isFinite(checkInTime) && now >= checkInTime + 24 * 60 * 60 * 1000;
}

function attendanceStatus(record: Attendance, now: Date) {
  if (record.checkOut || record.checkoutRegularization) return "Present";
  if (record.checkIn) return "Scheduled";
  if (record.status === "Off") return "Off";
  return record.date ? noCheckInStatus(record.date, now) : record.status;
}

export const listAttendance = () => {
  const now = new Date();
  ensureExpectedAttendanceForStaff(now);
  attendance.forEach((record) => { record.status = attendanceStatus(record, now); });
  return [...attendance].sort((left, right) => (right.date ?? "").localeCompare(left.date ?? ""));
};
export const listAttendanceLeaves = () => attendanceLeaves;
export const listAttendanceRegularizationRequests = (engineer?: string) => attendanceRegularizationRequests
  .filter((request) => !engineer || request.engineer === engineer);

function coalesceLegacyLeaveRequests() {
  const grouped = new Map<string, AttendanceLeaveRequest[]>();
  for (const request of attendanceLeaveRequests) {
    if (!request.endDate) continue;
    const key = JSON.stringify([
      request.engineer,
      request.reason,
      request.requestedAt,
      request.endDate,
      request.status,
      request.reviewedBy ?? "",
      request.reviewedAt ?? ""
    ]);
    const group = grouped.get(key) ?? [];
    group.push(request);
    grouped.set(key, group);
  }

  const replacements = new Map<AttendanceLeaveRequest, AttendanceLeaveRequest>();
  for (const group of grouped.values()) {
    if (group.length < 2) continue;
    const canonical = [...group].sort((left, right) => left.date.localeCompare(right.date))[0];
    for (const request of group) replacements.set(request, canonical);
  }
  if (!replacements.size) return;

  const normalized: AttendanceLeaveRequest[] = [];
  const included = new Set<AttendanceLeaveRequest>();
  for (const request of attendanceLeaveRequests) {
    const canonical = replacements.get(request) ?? request;
    if (included.has(canonical)) continue;
    included.add(canonical);
    normalized.push(canonical);
  }
  attendanceLeaveRequests.splice(0, attendanceLeaveRequests.length, ...normalized);
}

export const listAttendanceLeaveRequests = (engineer?: string) => {
  coalesceLegacyLeaveRequests();
  return attendanceLeaveRequests
    .filter((request) => !engineer || request.engineer === engineer)
    .sort((left, right) => right.requestedAt.localeCompare(left.requestedAt));
};

export function createAttendanceLeaveRequest(body: any) {
  coalesceLegacyLeaveRequests();
  const invalid = validateAttendanceBody(body);
  if (invalid) return invalid;
  const engineer = readText(body?.engineer);
  const date = readText(body?.date) || readText(body?.startDate);
  const endDate = readText(body?.endDate) || readText(body?.toDate) || date;
  const reason = readText(body?.reason);
  const parsedDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null;
  const parsedEndDate = endDate && /^\d{4}-\d{2}-\d{2}$/.test(endDate) ? new Date(`${endDate}T00:00:00Z`) : null;
  if (!engineer || !people.some((person) =>
    (person.role === "Site Engineer" || person.role === "Project Manager") && person.name === engineer
  ) ||
    !date || !endDate || !parsedDate || !parsedEndDate ||
    Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date ||
    Number.isNaN(parsedEndDate.getTime()) || parsedEndDate.toISOString().slice(0, 10) !== endDate ||
    !reason || reason.length > 500) {
    return failure(400, "A valid team member, leave date range, and reason of up to 500 characters are required.");
  }
  if (endDate < date) return failure(400, "The leave end date cannot be before the start date.");
  if (date < dateKey(new Date())) return failure(400, "Leave requests must be for today or a future date.");

  const dates = attendanceWorkingDates(parsedDate, parsedEndDate);
  if (!dates.length) return failure(400, "The selected range must include at least one working day.");

  for (const currentDate of dates) {
    if (attendanceLeaves.some((leave) => leave.date === currentDate) ||
      new Date(`${currentDate}T00:00:00`).getDay() === 0) {
      return failure(409, `${currentDate} is already a scheduled non-working day.`);
    }
    if (attendance.some((record) => record.engineer === engineer && record.date === currentDate && record.checkIn)) {
      return failure(409, `Leave cannot be requested for ${currentDate} because a check-in is already recorded.`);
    }
    if (attendanceLeaveRequests.some((request) =>
      request.engineer === engineer &&
      request.date <= currentDate &&
      (request.endDate ?? request.date) >= currentDate &&
      request.status !== "Declined"
    )) {
      return failure(409, `A leave request already exists for ${engineer} on ${currentDate}.`);
    }
  }

  const request: AttendanceLeaveRequest = {
    id: nextId("attendance-leave-request"),
    engineer,
    date,
    endDate,
    reason,
    requestedAt: new Date().toISOString(),
    status: "Pending review"
  };
  attendanceLeaveRequests.unshift(request);
  return result({ request }, 201);
}

export function reviewAttendanceLeaveRequest(id: string, body: any, reviewedBy: string) {
  coalesceLegacyLeaveRequests();
  const invalid = validateAttendanceBody(body);
  if (invalid) return invalid;
  const request = attendanceLeaveRequests.find((item) => item.id === id);
  if (!request) return failure(404, "Leave request was not found.");
  if (request.status !== "Pending review") return failure(409, "This leave request has already been reviewed.");
  const decision = body?.decision;
  if (decision !== "Approved" && decision !== "Declined") {
    return failure(400, "Choose an approval decision.");
  }
  let records: Attendance[] = [];
  if (decision === "Approved") {
    const requestDates = attendanceWorkingDates(
      new Date(`${request.date}T00:00:00Z`),
      new Date(`${request.endDate ?? request.date}T00:00:00Z`)
    );
    records = requestDates.map((date) => attendance.find((item) =>
      item.engineer === request.engineer && item.date === date
    )).filter((record): record is Attendance => Boolean(record));
    if (records.some((record) => record.checkIn)) {
      return failure(409, "This leave request cannot be approved because attendance has already been checked in.");
    }

    const person = people.find((item) =>
      (item.role === "Site Engineer" || item.role === "Project Manager") && item.name === request.engineer
    );
    records = requestDates.map((date) => {
      const record = attendance.find((item) => item.engineer === request.engineer && item.date === date);
      if (record) {
        record.status = "Off";
        record.evidence = "Approved staff leave";
        return record;
      }
      const newRecord: Attendance = {
        id: nextId("attendance"),
        engineer: request.engineer,
        present: "—",
        shift: "Full day",
        status: "Off",
        evidence: "Approved staff leave",
        date
      };
      if (person) newRecord.project = person.project;
      attendance.unshift(newRecord);
      return newRecord;
    });
  }
  request.status = decision;
  request.reviewedBy = reviewedBy;
  request.reviewedAt = new Date().toISOString();
  return result({ request, ...(records.length ? { records, record: records[0] } : {}) });
}

export function createAttendanceRegularizationRequest(body: any) {
  const invalid = validateAttendanceBody(body);
  if (invalid) return invalid;
  const attendanceId = readText(body?.attendanceId);
  const engineer = readText(body?.engineer);
  const capturedAt = readText(body?.capturedAt);
  const reason = readText(body?.reason);
  const record = attendance.find((item) => item.id === attendanceId && item.engineer === engineer);
  if (!attendanceId || !engineer || !capturedAt || !reason || !record) {
    return failure(400, "A valid attendance record, engineer, check-out time, and reason are required.");
  }
  if (!record.date || !record.checkIn || record.checkOut || record.checkoutRegularization) {
    return failure(409, "Only attendance with a check-in and no recorded check-out can be requested for regularization.");
  }
  if (!isAttendanceDayComplete(record.date)) {
    return failure(409, "Attendance can be regularized after the day is complete.");
  }
  if (attendanceRegularizationRequests.some((request) => request.attendanceId === record.id && request.status === "Pending review")) {
    return failure(409, "A regularization request for this attendance is already pending review.");
  }
  const checkInTime = Date.parse(record.checkIn.capturedAt);
  const checkOutTime = Date.parse(capturedAt);
  if (!Number.isFinite(checkOutTime) || !Number.isFinite(checkInTime) ||
    checkOutTime <= checkInTime || checkOutTime > checkInTime + 24 * 60 * 60 * 1000 || checkOutTime > Date.now()) {
    return failure(400, "Enter a past check-out time within 24 hours of check-in.");
  }
  const request: AttendanceRegularizationRequest = {
    id: nextId("attendance-regularization-request"),
    attendanceId: record.id,
    engineer,
    date: record.date,
    capturedAt: new Date(checkOutTime).toISOString(),
    reason,
    requestedAt: new Date().toISOString(),
    status: "Pending review"
  };
  attendanceRegularizationRequests.unshift(request);
  return result({ request }, 201);
}

export function reviewAttendanceRegularizationRequest(id: string, body: any, reviewedBy: string) {
  const invalid = validateAttendanceBody(body);
  if (invalid) return invalid;
  const request = attendanceRegularizationRequests.find((item) => item.id === id);
  if (!request) return failure(404, "Attendance regularization request was not found.");
  if (request.status !== "Pending review") return failure(409, "This request has already been reviewed.");
  const decision = body?.decision;
  if (decision !== "Approved" && decision !== "Declined") {
    return failure(400, "Choose an approval decision.");
  }
  let record: Attendance | undefined;
  if (decision === "Approved") {
    const regularization = regularizeAttendance(request.attendanceId, {
      capturedAt: request.capturedAt,
      reason: `Team member request: ${request.reason}`,
      regularizedBy: reviewedBy
    });
    if (regularization.status && regularization.status >= 400) return regularization;
    record = attendance.find((item) => item.id === request.attendanceId);
  }
  request.status = decision;
  request.reviewedBy = reviewedBy;
  request.reviewedAt = new Date().toISOString();
  return result({ request, ...(record ? { record } : {}) });
}

export function createAttendanceLeave(body: any) {
  const invalid = validateAttendanceBody(body);
  if (invalid) return invalid;
  const title = readText(body?.title);
  const date = readText(body?.date);
  const parsedDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null;
  if (!title || !date || !parsedDate || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) {
    return failure(400, "A leave name and valid calendar date are required.");
  }
  if (attendanceLeaves.some((leave) => leave.date === date)) {
    return failure(409, "A leave is already scheduled for this date.");
  }
  const leave = { id: nextAttendanceLeaveId(), title, date };
  attendanceLeaves.push(leave);
  attendanceLeaves.sort((left, right) => left.date.localeCompare(right.date));
  return result({ record: leave }, 201);
}

export function deleteAttendanceLeave(id: string) {
  const index = attendanceLeaves.findIndex((leave) => leave.id === id);
  if (index < 0) return failure(404, "Leave was not found.");
  const [record] = attendanceLeaves.splice(index, 1);
  return result({ record });
}

export function regularizeAttendance(id: string, body: any) {
  const invalid = validateAttendanceBody(body);
  if (invalid) return invalid;
  const record = attendance.find((item) => item.id === id);
  if (!record) return failure(404, "Attendance record was not found.");
  if (!record.checkIn || record.checkOut || record.checkoutRegularization) {
    return failure(409, "Only attendance with a check-in and no recorded check-out can be regularized.");
  }
  if (!record.date || !isAttendanceDayComplete(record.date)) {
    return failure(409, "Attendance can be regularized after the day is complete.");
  }
  const capturedAt = readText(body?.capturedAt);
  const reason = readText(body?.reason);
  const regularizedBy = readText(body?.regularizedBy);
  const checkInTime = Date.parse(record.checkIn.capturedAt);
  const checkOutTime = capturedAt ? Date.parse(capturedAt) : Number.NaN;
  if (!capturedAt || !Number.isFinite(checkOutTime) || !reason || !regularizedBy ||
    !Number.isFinite(checkInTime) || checkOutTime <= checkInTime ||
    checkOutTime > checkInTime + 24 * 60 * 60 * 1000) {
    return failure(400, "Enter a valid check-out time within 24 hours of check-in and provide the reason.");
  }
  record.checkoutRegularization = {
    capturedAt: new Date(checkOutTime).toISOString(),
    reason,
    regularizedBy,
    regularizedAt: new Date().toISOString()
  };
  record.status = "Present";
  record.evidence = "Check-in photo; check-out regularized";
  return result({ record });
}

export async function recordAttendance(body: any) {
  const invalid = validateAttendanceBody(body);
  if (invalid) return invalid;
  const engineer = readText(body?.engineer);
  const date = readText(body?.date);
  const action = body?.action;
  const proof = readAttendanceProof(body?.proof);
  if (!engineer || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    (action !== "check-in" && action !== "check-out") || !proof) {
    return failure(400, "Team member, date, action, photo, and location are required.");
  }
  let record = attendance.find((item) => item.engineer === engineer && item.date === date);
  if (action === "check-in" && record?.checkIn) return failure(409, "A check-in is already recorded for today.");
  if (action === "check-out" && (!record?.checkIn || record.checkOut || record.checkoutRegularization)) return failure(409, "Check in before recording a check-out.");
  if (action === "check-out" && record && hasMissedCheckOutDeadline(record)) {
    return failure(409, "The check-out deadline has passed. Submit a regularization request instead.");
  }
  let uploadedProof: typeof proof = proof;
  try {
    uploadedProof = { ...proof, image: await uploadBase64Image(proof.image, "attendance") };
  } catch (error) {
    return failure(error instanceof R2StorageError ? 503 : 500, error instanceof R2StorageError ? error.message : "Attendance photo could not be uploaded.");
  }
  if (!record) {
    record = {
      id: nextId("attendance"), engineer, present: "—", shift: "Full day", status: "Checked in",
      evidence: "Check-in photo", date
    } as Attendance;
    attendance.unshift(record);
  }
  if (action === "check-in") {
    record.checkIn = uploadedProof;
    record.status = "Checked in";
    record.evidence = "Check-in photo";
  } else {
    record.checkOut = uploadedProof;
    record.status = "Present";
    record.evidence = "Check-in and check-out photos";
  }
  return result({ record });
}

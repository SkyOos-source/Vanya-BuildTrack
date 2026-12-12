import { Body, Delete, Get, Patch, Path, Post, Query, Request, Route } from "tsoa";
import type { Request as ExpressRequest } from "express";
import { ApiController, failure } from "../shared";
import { authenticateBearerHeader } from "../auth/session";
import { attendance, people } from "../../data/store";
import { createAttendanceLeave, createAttendanceLeaveRequest, createAttendanceRegularizationRequest, deleteAttendanceLeave, listAttendance, listAttendanceLeaves, listAttendanceLeaveRequests, listAttendanceRegularizationRequests, recordAttendance, regularizeAttendance, reviewAttendanceLeaveRequest, reviewAttendanceRegularizationRequest } from "./service";

@Route("api/attendance")
export class AttendanceController extends ApiController {
  @Get()
  public list() { return listAttendance(); }

  @Get("leaves")
  public listLeaves() { return listAttendanceLeaves(); }

  @Get("leave-requests")
  public listLeaveRequests(@Query() engineer?: string) { return listAttendanceLeaveRequests(engineer); }

  @Post("leave-requests")
  public requestLeave(@Body() body: any): any { return this.respond(createAttendanceLeaveRequest(body)); }

  @Patch("leave-requests/{id}")
  public reviewLeaveRequest(@Request() request: ExpressRequest, @Path() id: string, @Body() body: any): any {
    const session = authenticateBearerHeader(request.get("authorization"), request.get("cookie"));
    if (!session) return this.respond(failure(401, "Sign-in is required to review leave requests."));
    if (session.role !== "owner" && session.role !== "project_manager") return this.respond(failure(403, "Owner or project manager access is required to review leave requests."));
    const leaveRequest = listAttendanceLeaveRequests().find((item) => item.id === id);
    if (session.role === "project_manager" && leaveRequest?.engineer.toLowerCase() === session.name.toLowerCase()) {
      return this.respond(failure(403, "You cannot review your own leave request."));
    }
    return this.respond(reviewAttendanceLeaveRequest(id, body, session.name));
  }

  @Get("regularization-requests")
  public listRegularizationRequests(@Query() engineer?: string) { return listAttendanceRegularizationRequests(engineer); }

  @Post("regularization-requests")
  public requestRegularization(@Body() body: any): any { return this.respond(createAttendanceRegularizationRequest(body)); }

  @Patch("regularization-requests/{id}")
  public reviewRegularizationRequest(@Request() request: ExpressRequest, @Path() id: string, @Body() body: any): any {
    const session = authenticateBearerHeader(request.get("authorization"), request.get("cookie"));
    if (!session) return this.respond(failure(401, "Sign-in is required to review attendance requests."));
    if (session.role !== "owner" && session.role !== "project_manager") return this.respond(failure(403, "Owner or project manager access is required to review attendance requests."));
    const regularizationRequest = listAttendanceRegularizationRequests().find((item) => item.id === id);
    if (session.role === "project_manager" && regularizationRequest?.engineer.toLowerCase() === session.name.toLowerCase()) {
      return this.respond(failure(403, "You cannot review your own attendance request."));
    }
    return this.respond(reviewAttendanceRegularizationRequest(id, body, session.name));
  }

  @Post("leaves")
  public createLeave(@Body() body: any): any { return this.respond(createAttendanceLeave(body)); }

  @Delete("leaves/{id}")
  public deleteLeave(@Path() id: string): any { return this.respond(deleteAttendanceLeave(id)); }

  @Patch("{id}/regularize")
  public regularize(@Request() request: ExpressRequest, @Path() id: string, @Body() body: any): any {
    const session = authenticateBearerHeader(request.get("authorization"), request.get("cookie"));
    if (!session) return this.respond(failure(401, "Sign-in is required to regularize attendance."));
    if (session.role !== "owner" && session.role !== "project_manager") {
      return this.respond(failure(403, "Owner or project manager access is required to regularize attendance."));
    }
    const record = attendance.find((item) => item.id === id);
    if (session.role === "project_manager") {
      if (record && !people.some((person) =>
        (person.role === "Site Engineer" || person.role === "Project Manager") &&
        person.name.toLowerCase() === record.engineer.toLowerCase()
      )) {
        return this.respond(failure(403, "You can only regularize engineer or project manager attendance."));
      }
      if (record?.engineer.toLowerCase() === session.name.toLowerCase()) {
        return this.respond(failure(403, "You cannot regularize your own attendance."));
      }
    }
    const regularizationBody = body && typeof body === "object" ? body : {};
    regularizationBody.regularizedBy = session.name;
    return this.respond(regularizeAttendance(id, regularizationBody));
  }

  @Post()
  public async record(@Body() body: any): Promise<any> { return this.respond(await recordAttendance(body)); }
}

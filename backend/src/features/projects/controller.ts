import { Body, Delete, Get, Patch, Path, Post, Query, Request, Res, Route, TsoaResponse } from "tsoa";
import type { Request as ExpressRequest } from "express";
import type { Project } from "../../data/store";
import { ApiController, failure } from "../shared";
import { authenticateBearerHeader } from "../auth/session";
import { cleanupProjectCompletionArchive, createProjectCompletionArchive, ProjectCompletionExportError } from "./completion-export";
import { createProject, deleteProject, listProjects, updateProject } from "./service";

@Route("api/projects")
export class ProjectsController extends ApiController {
  @Get()
  public list(
    @Query() offset?: number,
    @Query() limit?: number,
    @Query() search?: string,
    @Query() status?: string
  ): Project[] {
    if ((offset === undefined) !== (limit === undefined) ||
      offset !== undefined && (!Number.isInteger(offset) || offset < 0) ||
      limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 100)) {
      return this.respond(failure(400, "Provide a non-negative integer offset and a limit between 1 and 100."));
    }
    return listProjects({ offset, limit, search, status });
  }

  @Post()
  public async create(@Body() body: any): Promise<any> { return this.respond(await createProject(body)); }

  @Patch("{id}")
  public async update(@Path() id: string, @Body() body: any): Promise<any> { return this.respond(await updateProject(id, body)); }

  @Post("{id}/completion-export")
  public async exportCompletionPackage(
    @Request() request: ExpressRequest,
    @Path() id: string,
    @Res() responder: TsoaResponse<200 | 401 | 403 | 404 | 409 | 502, any>
  ): Promise<void> {
    const session = authenticateBearerHeader(request.get("authorization"), request.get("cookie"));
    if (!session) {
      responder(401, { error: "Sign-in is required to export a project." });
      return;
    }
    try {
      const { archive, exportId, filename } = await createProjectCompletionArchive(id, session);
      responder(200, archive, {
        "Cache-Control": "private, no-store",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Content-Type": "application/zip",
        "X-Completion-Export-Id": exportId
      });
    } catch (error) {
      if (!(error instanceof ProjectCompletionExportError)) throw error;
      responder(error.status, { error: error.message });
    }
  }

  @Post("{id}/completion-export/{exportId}/cleanup")
  public async cleanupCompletionPackage(
    @Request() request: ExpressRequest,
    @Path() id: string,
    @Path() exportId: string
  ): Promise<any> {
    const session = authenticateBearerHeader(request.get("authorization"), request.get("cookie"));
    if (!session) return this.respond(failure(401, "Sign-in is required to clean up project images."));
    try {
      return this.respond({ body: await cleanupProjectCompletionArchive(id, exportId, session) });
    } catch (error) {
      if (!(error instanceof ProjectCompletionExportError)) throw error;
      return this.respond(failure(error.status, error.message));
    }
  }

  @Delete("{id}")
  public delete(@Path() id: string): any { return this.respond(deleteProject(id)); }
}

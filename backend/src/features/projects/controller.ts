import { Body, Delete, Get, Patch, Path, Post, Query, Route } from "tsoa";
import type { Project } from "../../data/store";
import { ApiController, failure } from "../shared";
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

  @Delete("{id}")
  public delete(@Path() id: string): any { return this.respond(deleteProject(id)); }
}

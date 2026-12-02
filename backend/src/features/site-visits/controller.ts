import { Body, Get, Patch, Path, Post, Query, Route } from "tsoa";
import type { SiteVisit } from "../../data/store";
import { ApiController, failure } from "../shared";
import { createSiteVisit, listSiteVisits, updateSiteVisit } from "./service";

@Route("api/site-visits")
export class SiteVisitsController extends ApiController {
  @Get()
  public list(
    @Query() offset?: number,
    @Query() limit?: number,
    @Query() engineer?: string,
    @Query() project?: string,
    @Query() date?: string
  ): SiteVisit[] {
    if ((offset === undefined) !== (limit === undefined) ||
      offset !== undefined && (!Number.isInteger(offset) || offset < 0) ||
      limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 100)) {
      return this.respond(failure(400, "Provide a non-negative integer offset and a limit between 1 and 100."));
    }
    return listSiteVisits({ offset, limit, engineer, project, date });
  }

  @Post()
  public async create(@Body() body: any): Promise<any> { return this.respond(await createSiteVisit(body)); }

  @Patch("{id}")
  public async update(@Path() id: string, @Body() body: any): Promise<any> { return this.respond(await updateSiteVisit(id, body)); }
}

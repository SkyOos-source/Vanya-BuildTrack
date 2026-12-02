import { Body, Get, Post, Route } from "tsoa";
import { ApiController } from "../shared";
import { createQuotation, listQuotations } from "./service";

@Route("api/quotations")
export class QuotationsController extends ApiController {
  @Get()
  public list() { return listQuotations(); }

  @Post()
  public async create(@Body() body: any): Promise<any> { return this.respond(await createQuotation(body)); }
}

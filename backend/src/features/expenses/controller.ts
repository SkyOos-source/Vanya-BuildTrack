import { Body, Get, Patch, Path, Post, Route } from "tsoa";
import { ApiController } from "../shared";
import { createExpense, createExpenseAllocation, listExpenseAllocations, listExpenses, updateExpense } from "./service";

@Route("api/expenses")
export class ExpensesController extends ApiController {
  @Get()
  public list() { return listExpenses(); }

  @Get("allocations")
  public listAllocations() { return listExpenseAllocations(); }

  @Post("allocations")
  public async createAllocation(@Body() body: any): Promise<any> { return this.respond(await createExpenseAllocation(body)); }

  @Post()
  public async create(@Body() body: any): Promise<any> { return this.respond(await createExpense(body)); }

  @Patch("{id}")
  public async update(@Path() id: string, @Body() body: any): Promise<any> { return this.respond(await updateExpense(id, body)); }
}

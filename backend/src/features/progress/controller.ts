import { Body, Delete, Get, Patch, Path, Post, Query, Request, Res, Route, TsoaResponse } from "tsoa";
import type { Request as ExpressRequest } from "express";
import { Readable } from "node:stream";
import type { Activity } from "../../data/store";
import { ApiController, failure } from "../shared";
import { authenticateBearerHeader } from "../auth/session";
import { scopeApiResponse } from "../auth/access";
import { R2StorageError, downloadProgressPhoto } from "../../object-storage/r2";
import { activities } from "./data";
import { createProgress, deleteProgress, listProgress, updateProgress } from "./service";

@Route("api/progress")
export class ProgressController extends ApiController {
  @Get()
  public list(
    @Query() offset?: number,
    @Query() limit?: number,
    @Query() project?: string,
    @Query() member?: string,
    @Query() date?: string,
    @Query() timezoneOffset?: number
  ): Activity[] {
    if ((offset === undefined) !== (limit === undefined) ||
      offset !== undefined && (!Number.isInteger(offset) || offset < 0) ||
      limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 100) ||
      timezoneOffset !== undefined && (!Number.isInteger(timezoneOffset) || timezoneOffset < -840 || timezoneOffset > 840)) {
      return this.respond(failure(400, "Provide a non-negative integer offset, a limit between 1 and 100, and a valid timezone offset."));
    }
    return listProgress({ offset, limit, project, member, date, timezoneOffset });
  }

  @Get("{id}/photos/{photoIndex}/download")
  public async downloadPhoto(
    @Request() request: ExpressRequest,
    @Path() id: string,
    @Path() photoIndex: number,
    @Res() responder: TsoaResponse<200 | 401 | 404 | 502, any>
  ): Promise<void> {
    const session = authenticateBearerHeader(request.get("authorization"), request.get("cookie"));
    if (!session) {
      responder(401, { error: "Sign-in is required to download progress photos." });
      return;
    }

    const activity = activities.find((item) => item.id === id && item.kind === "progress");
    const visibleActivities = activity ? scopeApiResponse("/api/progress", [activity], session) : [];
    if (!activity || !Array.isArray(visibleActivities) ||
      !visibleActivities.some((item) => (item as { id?: unknown }).id === activity.id) ||
      session.role === "employee" && activity.actor.toLowerCase() !== session.name.toLowerCase()) {
      responder(404, { error: "Progress photo not found." });
      return;
    }

    const photos = activity.attachments?.length
      ? activity.attachments
      : activity.attachment ? [activity.attachment] : [];
    if (!Number.isInteger(photoIndex) || photoIndex < 0 || photoIndex >= photos.length) {
      responder(404, { error: "Progress photo not found." });
      return;
    }

    let photo: Awaited<ReturnType<typeof downloadProgressPhoto>>;
    try {
      photo = await downloadProgressPhoto(photos[photoIndex]);
    } catch (error) {
      if (!(error instanceof R2StorageError)) throw error;
      console.error("Unable to download progress photo:", error.message);
      responder(502, { error: "Progress photo could not be downloaded. Please try again." });
      return;
    }
    if (!photo) {
      responder(404, { error: "Progress photo not found." });
      return;
    }

    const projectSlug = activity.project.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "project";
    const extension = photo.contentType === "image/png" ? "png" : photo.contentType === "image/webp" ? "webp" : "jpg";
    responder(200, Readable.from([photo.bytes]), {
      "Cache-Control": "private, no-store",
      "Content-Disposition": `attachment; filename="${projectSlug}-progress-photo-${photoIndex + 1}.${extension}"`,
      "Content-Length": String(photo.bytes.length),
      "Content-Type": photo.contentType,
      "X-Content-Type-Options": "nosniff"
    });
  }

  @Post()
  public async create(@Body() body: any): Promise<any> { return this.respond(await createProgress(body)); }

  @Patch("{id}")
  public async update(@Path() id: string, @Request() request: ExpressRequest, @Body() body: unknown): Promise<any> {
    const session = authenticateBearerHeader(request.get("authorization"), request.get("cookie"));
    return this.respond(await updateProgress(id, body, session));
  }

  @Delete("{id}")
  public async delete(@Path() id: string, @Request() request: ExpressRequest): Promise<any> {
    const session = authenticateBearerHeader(request.get("authorization"), request.get("cookie"));
    return this.respond(await deleteProgress(id, session));
  }
}

import { Body, Get, Path, Post, Request, Res, Route, TsoaResponse } from "tsoa";
import type { Request as ExpressRequest } from "express";
import { Readable } from "node:stream";
import { ApiController } from "../shared";
import { authenticateBearerHeader } from "../auth/session";
import { scopeApiResponse } from "../auth/access";
import { R2StorageError, downloadProgressPhoto } from "../../object-storage/r2";
import { activities } from "./data";
import { createProgress, listProgress } from "./service";

@Route("api/progress")
export class ProgressController extends ApiController {
  @Get()
  public list() { return listProgress(); }

  @Get("{id}/photos/{photoIndex}/download")
  public async downloadPhoto(
    @Request() request: ExpressRequest,
    @Path() id: string,
    @Path() photoIndex: number,
    @Res() responder: TsoaResponse<200 | 401 | 404 | 502, any>
  ): Promise<void> {
    const session = authenticateBearerHeader(request.get("authorization"));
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
}

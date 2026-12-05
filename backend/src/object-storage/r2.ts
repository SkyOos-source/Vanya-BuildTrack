import { DeleteObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { randomUUID } from "node:crypto";

export class R2StorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "R2StorageError";
  }
}

const accountId = process.env.R2_ACCOUNT_ID?.trim();
const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
const bucketName = process.env.R2_BUCKET_NAME?.trim();
const publicBaseUrl = process.env.R2_PUBLIC_BASE_URL?.trim().replace(/\/+$/, "");
const MAX_IMAGE_UPLOAD_BYTES = 400 * 1024;
const MAX_LEGACY_IMAGE_BYTES = 500 * 1024;
const MAX_PROJECT_PDF_BYTES = 2_500_000;

export const r2Configured = Boolean(accountId && accessKeyId && secretAccessKey && bucketName && publicBaseUrl);

const client = r2Configured
  ? new S3Client({
      region: "auto",
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId: accessKeyId!, secretAccessKey: secretAccessKey! }
    })
  : null;

function parseDataUrl(value: string, maxBytes = MAX_IMAGE_UPLOAD_BYTES): { bytes: Buffer; contentType: string } | null {
  const match = /^data:(image\/jpeg|image\/png|image\/webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) return null;
  const bytes = Buffer.from(match[2], "base64");
  if (bytes.length < 3 || bytes.length > maxBytes) return null;
  return { bytes, contentType: match[1] };
}

function parsePdfDataUrl(value: string): { bytes: Buffer; contentType: "application/pdf" } | null {
  const match = /^data:application\/pdf;base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) return null;
  const bytes = Buffer.from(match[1], "base64");
  if (bytes.length < 5 || bytes.length > MAX_PROJECT_PDF_BYTES || bytes.subarray(0, 5).toString("ascii") !== "%PDF-") return null;
  return { bytes, contentType: "application/pdf" };
}

export async function uploadBase64Pdf(value: string, category: string): Promise<string> {
  if (!r2Configured || !client || !bucketName || !publicBaseUrl) {
    throw new R2StorageError("Cloudflare R2 file storage is not configured.");
  }
  const parsed = parsePdfDataUrl(value);
  if (!parsed) throw new R2StorageError("A valid PDF quotation is required.");

  const key = `${category.replace(/[^a-z0-9-]/gi, "-").replace(/-+/g, "-").toLowerCase()}/${randomUUID()}.pdf`;
  await client.send(new PutObjectCommand({
    Bucket: bucketName,
    Key: key,
    Body: parsed.bytes,
    ContentType: parsed.contentType,
    CacheControl: "public, max-age=3600"
  }));
  return `${publicBaseUrl}/${key.split("/").map(encodeURIComponent).join("/")}`;
}

export async function uploadBase64Image(value: string, category: string, maxBytes = MAX_IMAGE_UPLOAD_BYTES): Promise<string> {
  if (!r2Configured || !client || !bucketName || !publicBaseUrl) {
    throw new R2StorageError("Cloudflare R2 image storage is not configured.");
  }
  const parsed = parseDataUrl(value, maxBytes);
  if (!parsed) throw new R2StorageError("A valid image is required.");

  const extension = parsed.contentType === "image/png" ? "png" : parsed.contentType === "image/webp" ? "webp" : "jpg";
  const key = `${category.replace(/[^a-z0-9-]/gi, "-").replace(/-+/g, "-").toLowerCase()}/${randomUUID()}.${extension}`;
  await client.send(new PutObjectCommand({
    Bucket: bucketName,
    Key: key,
    Body: parsed.bytes,
    ContentType: parsed.contentType,
    CacheControl: "public, max-age=31536000, immutable"
  }));
  return `${publicBaseUrl}/${key.split("/").map(encodeURIComponent).join("/")}`;
}

export async function downloadProgressPhoto(source: string): Promise<{ bytes: Buffer; contentType: string } | undefined> {
  const legacyImage = parseDataUrl(source, MAX_LEGACY_IMAGE_BYTES);
  if (legacyImage) return legacyImage;
  if (!publicBaseUrl) return undefined;

  let photoUrl: URL;
  let baseUrl: URL;
  try {
    photoUrl = new URL(source);
    baseUrl = new URL(publicBaseUrl);
  } catch {
    return undefined;
  }
  const basePath = baseUrl.pathname.replace(/\/+$/, "");
  if (photoUrl.protocol !== "https:" || photoUrl.origin !== baseUrl.origin ||
    photoUrl.username || photoUrl.password || photoUrl.search || photoUrl.hash ||
    !photoUrl.pathname.startsWith(`${basePath}/progress-`)) {
    return undefined;
  }

  try {
    const response = await fetch(photoUrl, { redirect: "error", signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return undefined;
    const contentType = response.headers.get("content-type")?.split(";", 1)[0].toLowerCase();
    const contentLength = Number(response.headers.get("content-length"));
    if (!contentType || !["image/jpeg", "image/png", "image/webp"].includes(contentType) ||
      Number.isFinite(contentLength) && contentLength > 500 * 1024) {
      return undefined;
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > 500 * 1024) return undefined;
    return { bytes, contentType };
  } catch (error) {
    throw new R2StorageError(error instanceof Error ? error.message : "Progress photo download failed.");
  }
}

export async function downloadProjectImage(source: string): Promise<{ bytes: Buffer; contentType: string; isR2: boolean }> {
  const inlineImage = parseDataUrl(source, MAX_LEGACY_IMAGE_BYTES);
  if (inlineImage) {
    const validSignature = inlineImage.contentType === "image/jpeg"
      ? inlineImage.bytes.length >= 3 && inlineImage.bytes[0] === 0xff && inlineImage.bytes[1] === 0xd8 && inlineImage.bytes[2] === 0xff
      : inlineImage.contentType === "image/png"
        ? inlineImage.bytes.length >= 8 && inlineImage.bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
        : inlineImage.bytes.length >= 12 && inlineImage.bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
          inlineImage.bytes.subarray(8, 12).toString("ascii") === "WEBP";
    if (!validSignature) throw new R2StorageError("A legacy project image is invalid.");
    return { ...inlineImage, isR2: false };
  }
  if (!publicBaseUrl) throw new R2StorageError("R2 file storage is not configured.");

  let imageUrl: URL;
  let baseUrl: URL;
  try {
    imageUrl = new URL(source);
    baseUrl = new URL(publicBaseUrl);
  } catch {
    throw new R2StorageError("A project image has an unsupported URL.");
  }
  const basePath = baseUrl.pathname.replace(/\/+$/, "");
  if (imageUrl.protocol !== "https:" || imageUrl.origin !== baseUrl.origin ||
    imageUrl.username || imageUrl.password || imageUrl.search || imageUrl.hash ||
    !imageUrl.pathname.startsWith(`${basePath}/`)) {
    throw new R2StorageError("A project image is not stored in the configured R2 bucket.");
  }

  try {
    const response = await fetch(imageUrl, { redirect: "error", signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new R2StorageError(`A project image could not be downloaded (${response.status}).`);
    const contentType = response.headers.get("content-type")?.split(";", 1)[0].toLowerCase();
    const contentLengthHeader = response.headers.get("content-length");
    const contentLength = contentLengthHeader ? Number(contentLengthHeader) : undefined;
    if (!contentType || !["image/jpeg", "image/png", "image/webp"].includes(contentType) ||
      contentLength !== undefined && Number.isFinite(contentLength) && contentLength > 2_500_000) {
      throw new R2StorageError("A project image has an unsupported type or size.");
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    const validSignature = contentType === "image/jpeg"
      ? bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      : contentType === "image/png"
        ? bytes.length >= 8 && bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
        : bytes.length >= 12 && bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
          bytes.subarray(8, 12).toString("ascii") === "WEBP";
    if (!validSignature || bytes.length > 2_500_000) {
      throw new R2StorageError("A project image is invalid or exceeds the size limit.");
    }
    return { bytes, contentType, isR2: true };
  } catch (error) {
    if (error instanceof R2StorageError) throw error;
    throw new R2StorageError(error instanceof Error ? error.message : "Project image download failed.");
  }
}

export async function downloadProjectPdf(source: string): Promise<{ bytes: Buffer; contentType: "application/pdf"; isR2: boolean }> {
  const inlinePdf = parsePdfDataUrl(source);
  if (inlinePdf) return { ...inlinePdf, isR2: false };
  if (!publicBaseUrl) throw new R2StorageError("R2 file storage is not configured.");

  let fileUrl: URL;
  let baseUrl: URL;
  try {
    fileUrl = new URL(source);
    baseUrl = new URL(publicBaseUrl);
  } catch {
    throw new R2StorageError("A quotation PDF has an unsupported URL.");
  }
  const basePath = baseUrl.pathname.replace(/\/+$/, "");
  if (fileUrl.protocol !== "https:" || fileUrl.origin !== baseUrl.origin ||
    fileUrl.username || fileUrl.password || fileUrl.search || fileUrl.hash ||
    !fileUrl.pathname.startsWith(`${basePath}/`)) {
    throw new R2StorageError("A quotation PDF is not stored in the configured R2 bucket.");
  }

  try {
    const response = await fetch(fileUrl, { redirect: "error", signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new R2StorageError(`A quotation PDF could not be downloaded (${response.status}).`);
    const contentType = response.headers.get("content-type")?.split(";", 1)[0].toLowerCase();
    const contentLengthHeader = response.headers.get("content-length");
    const contentLength = contentLengthHeader ? Number(contentLengthHeader) : undefined;
    if (contentType !== "application/pdf" ||
      contentLength !== undefined && Number.isFinite(contentLength) && contentLength > MAX_PROJECT_PDF_BYTES) {
      throw new R2StorageError("A quotation PDF has an unsupported type or size.");
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length < 5 || bytes.length > MAX_PROJECT_PDF_BYTES || bytes.subarray(0, 5).toString("ascii") !== "%PDF-") {
      throw new R2StorageError("A quotation PDF is invalid or exceeds the size limit.");
    }
    return { bytes, contentType: "application/pdf", isR2: true };
  } catch (error) {
    if (error instanceof R2StorageError) throw error;
    throw new R2StorageError(error instanceof Error ? error.message : "Quotation PDF download failed.");
  }
}

export function isR2ProjectAssetUrl(source: string): boolean {
  if (!publicBaseUrl) return false;
  try {
    const imageUrl = new URL(source);
    const baseUrl = new URL(publicBaseUrl);
    const basePath = baseUrl.pathname.replace(/\/+$/, "");
    return imageUrl.protocol === "https:" && imageUrl.origin === baseUrl.origin &&
      !imageUrl.username && !imageUrl.password && !imageUrl.search && !imageUrl.hash &&
      imageUrl.pathname.startsWith(`${basePath}/`);
  } catch {
    return false;
  }
}

export async function deleteR2Image(url: string): Promise<void> {
  if (!publicBaseUrl || !url.startsWith(`${publicBaseUrl}/`)) return;
  if (!r2Configured || !client || !bucketName) {
    throw new R2StorageError("Cloudflare R2 deletion is not configured.");
  }
  const key = decodeURIComponent(url.slice(publicBaseUrl.length + 1));
  await client.send(new DeleteObjectCommand({ Bucket: bucketName, Key: key }));
}

export async function migrateLegacyBase64Images(value: unknown): Promise<boolean> {
  if (!r2Configured) return false;
  let changed = false;

  const migrate = async (input: unknown, category: string): Promise<unknown> => {
    if (typeof input === "string") {
      if (input.startsWith("data:image/")) {
        changed = true;
        return uploadBase64Image(input, category, MAX_LEGACY_IMAGE_BYTES);
      }
      if (input.startsWith("data:application/pdf;base64,")) {
        changed = true;
        return uploadBase64Pdf(input, category);
      }
      return input;
    }
    if (Array.isArray(input)) {
      for (let index = 0; index < input.length; index += 1) {
        input[index] = await migrate(input[index], category);
      }
      return input;
    }
    if (input && typeof input === "object") {
      for (const [key, nested] of Object.entries(input)) {
        (input as Record<string, unknown>)[key] = await migrate(nested, `${category}/${key}`);
      }
    }
    return input;
  };

  await migrate(value, "legacy");
  return changed;
}

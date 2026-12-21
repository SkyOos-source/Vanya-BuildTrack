import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { AccountRole } from "../../data/store";
import { prisma } from "../../prisma";

export type AuthenticatedSession = { name: string; email: string; role: AccountRole };

const accessTokenLifetimeMs = 60 * 60 * 1000;
const refreshTokenLifetimeMs = 30 * 24 * 60 * 60 * 1000;
const accessTokens = new Map<string, { user: AuthenticatedSession; expiresAt: number; csrfToken: string }>();

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function issueAccessToken(user: AuthenticatedSession) {
  const now = Date.now();
  for (const [token, session] of accessTokens) {
    if (session.expiresAt <= now) accessTokens.delete(token);
  }
  const accessToken = randomBytes(32).toString("base64url");
  const csrfToken = randomBytes(32).toString("base64url");
  accessTokens.set(accessToken, { user, expiresAt: now + accessTokenLifetimeMs, csrfToken });
  return { accessToken, csrfToken };
}

export async function createSession(user: AuthenticatedSession) {
  const refreshToken = randomBytes(48).toString("base64url");
  const expiresAt = new Date(Date.now() + refreshTokenLifetimeMs);
  await prisma.$executeRaw`
    INSERT INTO "RefreshToken" ("tokenHash", "userJson", "expiresAt")
    VALUES (${hashToken(refreshToken)}, ${JSON.stringify(user)}, ${expiresAt})
  `;
  const issued = issueAccessToken(user);
  return {
    accessToken: issued.accessToken,
    csrfToken: issued.csrfToken,
    refreshToken,
    expiresIn: accessTokenLifetimeMs / 1000
  };
}

export function parseCookies(cookieHeader?: string): Record<string, string> {
  const cookies: Record<string, string> = {};
  for (const part of (cookieHeader ?? "").split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (name) {
      try {
        cookies[name] = decodeURIComponent(value);
      } catch {
        continue;
      }
    }
  }
  return cookies;
}

export function authenticateBearerHeader(authorization?: string, cookieHeader?: string): AuthenticatedSession | undefined {
  const bearerToken = authorization?.match(/^Bearer ([A-Za-z0-9_-]+)$/)?.[1];
  const cookieToken = parseCookies(cookieHeader)["buildtrack_access"];
  const token = bearerToken ?? cookieToken;
  if (!token) return undefined;
  const session = accessTokens.get(token);
  if (!session) return undefined;
  if (session.expiresAt <= Date.now()) {
    accessTokens.delete(token);
    return undefined;
  }
  return session.user;
}

export async function updateAuthenticatedSession(
  authorization: string | undefined,
  cookieHeader: string | undefined,
  user: AuthenticatedSession
) {
  const bearerToken = authorization?.match(/^Bearer ([A-Za-z0-9_-]+)$/)?.[1];
  const cookies = parseCookies(cookieHeader);
  const accessToken = bearerToken ?? cookies["buildtrack_access"];
  if (accessToken) {
    const session = accessTokens.get(accessToken);
    if (session) session.user = user;
  }

  const refreshToken = cookies["buildtrack_refresh"];
  if (refreshToken && /^[A-Za-z0-9_-]{64}$/.test(refreshToken)) {
    const tokenHash = hashToken(refreshToken);
    await prisma.$executeRaw`
      UPDATE "RefreshToken"
      SET "userJson" = ${JSON.stringify(user)}
      WHERE "tokenHash" = ${tokenHash}
    `;
  }
}

export async function rotateRefreshToken(token: string) {
  if (!/^[A-Za-z0-9_-]{64}$/.test(token)) return undefined;
  const tokenHash = hashToken(token);
  const now = new Date();
  const rows = await prisma.$queryRaw<Array<{ userJson: string; expiresAt: Date }>>`
    SELECT "userJson", "expiresAt" FROM "RefreshToken" WHERE "tokenHash" = ${tokenHash}
  `;
  const stored = rows[0];
  if (!stored) return undefined;
  if (new Date(stored.expiresAt) <= now) {
    await prisma.$executeRaw`DELETE FROM "RefreshToken" WHERE "tokenHash" = ${tokenHash}`;
    return undefined;
  }

  let user: AuthenticatedSession;
  try {
    const parsed: unknown = JSON.parse(stored.userJson);
    if (!parsed || typeof parsed !== "object") return undefined;
    const value = parsed as Partial<AuthenticatedSession>;
    if (typeof value.name !== "string" || typeof value.email !== "string" ||
      (value.role !== "owner" && value.role !== "employee" && value.role !== "project_manager" && value.role !== "client")) return undefined;
    user = { name: value.name, email: value.email, role: value.role };
  } catch {
    return undefined;
  }

  const nextRefreshToken = randomBytes(48).toString("base64url");
  const rotated = await prisma.$transaction(async (transaction) => {
    const deleted = await transaction.$executeRaw`
      DELETE FROM "RefreshToken" WHERE "tokenHash" = ${tokenHash} AND "expiresAt" > ${now}
    `;
    if (deleted !== 1) return false;
    await transaction.$executeRaw`
      INSERT INTO "RefreshToken" ("tokenHash", "userJson", "expiresAt")
      VALUES (
        ${hashToken(nextRefreshToken)},
        ${JSON.stringify(user)},
        ${new Date(Date.now() + refreshTokenLifetimeMs)}
      )
    `;
    await transaction.$executeRaw`DELETE FROM "RefreshToken" WHERE "expiresAt" <= ${now}`;
    return true;
  });
  if (!rotated) return undefined;
  const issued = issueAccessToken(user);
  return {
    user,
    accessToken: issued.accessToken,
    csrfToken: issued.csrfToken,
    refreshToken: nextRefreshToken,
    expiresIn: accessTokenLifetimeMs / 1000
  };
}

export async function revokeTokens(authorization?: string, refreshToken?: string, cookieHeader?: string) {
  const accessToken = authorization?.match(/^Bearer ([A-Za-z0-9_-]+)$/)?.[1] ??
    parseCookies(cookieHeader)["buildtrack_access"];
  if (accessToken) accessTokens.delete(accessToken);
  if (refreshToken && /^[A-Za-z0-9_-]{64}$/.test(refreshToken)) {
    await prisma.$executeRaw`DELETE FROM "RefreshToken" WHERE "tokenHash" = ${hashToken(refreshToken)}`;
  }
}

export function validateCsrfToken(authorization?: string, cookieHeader?: string, suppliedToken?: string): boolean {
  const bearerToken = authorization?.match(/^Bearer ([A-Za-z0-9_-]+)$/)?.[1];
  const accessToken = bearerToken ?? parseCookies(cookieHeader)["buildtrack_access"];
  if (!accessToken || !suppliedToken) return false;
  const session = accessTokens.get(accessToken);
  if (!session || session.expiresAt <= Date.now()) return false;
  return session.csrfToken.length === suppliedToken.length &&
    timingSafeEqual(Buffer.from(session.csrfToken), Buffer.from(suppliedToken));
}

export function validateCsrfCookie(cookieHeader?: string, suppliedToken?: string): boolean {
  const csrfToken = parseCookies(cookieHeader)["buildtrack_csrf"];
  if (!csrfToken || !suppliedToken || csrfToken.length !== suppliedToken.length) return false;
  return timingSafeEqual(Buffer.from(csrfToken), Buffer.from(suppliedToken));
}

export function sessionCookieHeaders(accessToken: string, refreshToken: string, csrfToken: string): string[] {
  const secure = process.env.NODE_ENV === "production" || process.env.COOKIE_SECURE === "true" ? "; Secure" : "";
  return [
    `buildtrack_access=${encodeURIComponent(accessToken)}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${accessTokenLifetimeMs / 1000}${secure}`,
    `buildtrack_refresh=${encodeURIComponent(refreshToken)}; HttpOnly; Path=/api/auth; SameSite=Strict; Max-Age=${refreshTokenLifetimeMs / 1000}${secure}`,
    `buildtrack_csrf=${encodeURIComponent(csrfToken)}; Path=/; SameSite=Strict; Max-Age=${refreshTokenLifetimeMs / 1000}${secure}`
  ];
}

export function clearedSessionCookieHeaders(): string[] {
  const secure = process.env.NODE_ENV === "production" || process.env.COOKIE_SECURE === "true" ? "; Secure" : "";
  return [
    `buildtrack_access=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0${secure}`,
    `buildtrack_refresh=; HttpOnly; Path=/api/auth; SameSite=Strict; Max-Age=0${secure}`,
    `buildtrack_csrf=; Path=/; SameSite=Strict; Max-Age=0${secure}`
  ];
}

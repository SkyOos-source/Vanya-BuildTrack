import assert from "node:assert/strict";
import test from "node:test";
import { sessionCookieHeaders, validateCsrfCookie } from "../src/features/auth/session";

test("session cookies are HttpOnly and SameSite strict; CSRF requires a matching header token", () => {
  const cookies = sessionCookieHeaders("access", "refresh", "csrf");
  assert.equal(cookies.length, 3);
  assert.match(cookies[0], /HttpOnly/);
  assert.match(cookies[0], /SameSite=Strict/);
  assert.match(cookies[1], /HttpOnly/);
  assert.match(cookies[1], /Path=\/api\/auth/);
  assert.doesNotMatch(cookies[2], /HttpOnly/);
  assert.equal(validateCsrfCookie("buildtrack_csrf=csrf", "csrf"), true);
  assert.equal(validateCsrfCookie("buildtrack_csrf=csrf", "attacker-value"), false);
  assert.equal(validateCsrfCookie("buildtrack_csrf=csrf", undefined), false);
});

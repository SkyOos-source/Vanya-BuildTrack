import assert from "node:assert/strict";
import test from "node:test";
import { isAllowedOrigin } from "../src/security/origin";

test("CORS accepts the exact same origin behind a TLS-terminating proxy", () => {
  assert.equal(isAllowedOrigin("https://buildtrack.example.com", "buildtrack.example.com", "https", []), true);
  assert.equal(isAllowedOrigin("http://buildtrack.example.com", "buildtrack.example.com", "https", []), false);
});

test("CORS accepts configured external origins and rejects unconfigured origins", () => {
  const allowedOrigins = ["https://portal.example.com"];
  assert.equal(isAllowedOrigin("https://portal.example.com", "api.example.com", "https", allowedOrigins), true);
  assert.equal(isAllowedOrigin("https://attacker.example", "api.example.com", "https", allowedOrigins), false);
  assert.equal(isAllowedOrigin(undefined, "api.example.com", "https", allowedOrigins), true);
});

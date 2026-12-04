import assert from "node:assert/strict";
import test from "node:test";
import * as yup from "yup";
import { validatePathSegments, validateQueryInput, validateRequestInput, validateWithYup } from "../src/security/validation";
import { createFeedback } from "../src/features/feedback/service";
import { feedback } from "../src/features/feedback/data";

test("Yup rejects unknown and unsafe request fields", () => {
  const schema = yup.object({
    email: yup.string().email().required(),
    password: yup.string().min(8).required()
  }).required();

  assert.equal(validateWithYup(schema as never, {
    email: "owner@example.com",
    password: "valid password"
  }).error, undefined);
  assert.ok(validateWithYup(schema as never, {
    email: "owner@example.com",
    password: "short",
    role: "owner"
  }).error);
  assert.ok(validateRequestInput(JSON.parse("{\"safe\":true,\"__proto__\":{}}")));
});

test("global request validation rejects oversized and deeply nested payloads", () => {
  assert.equal(validateRequestInput({ safe: "text" }), undefined);
  assert.ok(validateRequestInput({ value: "x".repeat(3_500_001) }));
  let deep: unknown = "leaf";
  for (let index = 0; index < 34; index += 1) deep = { nested: deep };
  assert.ok(validateRequestInput(deep));
  assert.ok(validateRequestInput({ number: Number.POSITIVE_INFINITY }));
  assert.equal(validateQueryInput({ limit: "50", search: "Alpha" }), undefined);
  assert.ok(validateQueryInput({ limit: "-10" }));
  assert.ok(validateQueryInput({ month: "2026-13" }));
  assert.ok(validateQueryInput({ date: "2026-02-30" }));
  assert.ok(validateQueryInput({ nested: { filter: "value" } }));
  assert.equal(validatePathSegments(["api", "projects", "PRJ-1"]), true);
  assert.equal(validatePathSegments(["api", "projects", "bad\u0000id"]), false);
});

test("feature request schemas reject incorrectly typed fields before mutations", () => {
  const before = [...feedback];
  try {
    assert.equal(createFeedback({ project: { name: "Alpha" }, comment: "Good", rating: 5 }).status, 400);
    assert.deepEqual(feedback, before);
  } finally {
    feedback.splice(0, feedback.length, ...before);
  }
});

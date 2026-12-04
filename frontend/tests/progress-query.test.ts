import assert from "node:assert/strict";
import test from "node:test";
import { buildWorkProgressQuery } from "../src/common/progress-query";

test("work progress query omits an empty date filter", () => {
  const params = buildWorkProgressQuery({
    offset: 0,
    limit: 5,
    project: "All",
    date: "",
    timezoneOffset: -330
  });

  assert.equal(params.has("date"), false);
  assert.equal(params.toString(), "offset=0&limit=5&project=All&timezoneOffset=-330");
});

test("work progress query retains a selected date filter", () => {
  const params = buildWorkProgressQuery({
    offset: 5,
    limit: 5,
    project: "North Site",
    date: "2026-12-05",
    timezoneOffset: -330
  });

  assert.equal(params.get("date"), "2026-12-05");
});

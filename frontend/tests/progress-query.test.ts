import assert from "node:assert/strict";
import test from "node:test";
import { buildWorkProgressQuery, filterAssignedProgressUpdates } from "../src/common/progress-query";
import type { Activity } from "../src/common/types";

test("work progress query omits an empty date filter", () => {
  const params = buildWorkProgressQuery({
    offset: 0,
    limit: 5,
    project: "All",
    date: "",
    member: "All",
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
    member: "Engineer One",
    timezoneOffset: -330
  });

  assert.equal(params.get("date"), "2026-12-05");
  assert.equal(params.get("member"), "Engineer One");
});

test("assigned progress updates include submissions from every team member", () => {
  const activities: Activity[] = [
    { id: "own", actor: "Engineer One", action: "own update", project: "Assigned", time: "Today", kind: "progress" },
    { id: "team", actor: "Engineer Two", action: "team update", project: "Assigned", time: "Today", kind: "progress" },
    { id: "unassigned", actor: "Engineer Two", action: "other update", project: "Other", time: "Today", kind: "progress" },
    { id: "expense", actor: "Engineer Two", action: "expense", project: "Assigned", time: "Today", kind: "expense" }
  ];

  assert.deepEqual(
    filterAssignedProgressUpdates(activities, new Set(["Assigned"])).map((item) => item.id),
    ["own", "team"]
  );
});

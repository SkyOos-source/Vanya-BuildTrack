import assert from "node:assert/strict";
import test from "node:test";
import { activities, people, projects, restoreStoreSnapshot, siteVisits, snapshotStore, type Project } from "../src/data/store";
import { scopeApiResponse } from "../src/features/auth/access";
import { listProgress } from "../src/features/progress/service";
import { listSiteVisits } from "../src/features/site-visits/service";
import type { AuthenticatedSession } from "../src/features/auth/session";

function project(id: string, name: string, engineer: string): Project {
  return {
    id,
    name,
    site: `${name} site`,
    client: "Client",
    engineer,
    engineers: [engineer],
    status: "Active",
    progress: 0,
    budget: 0,
    spent: 0,
    dueDate: "31 Dec 2026",
    image: ""
  };
}

test("progress and site visit pages filter before applying offsets", () => {
  const original = snapshotStore();
  try {
    projects.splice(0, projects.length,
      project("assigned", "Assigned", "Engineer One"),
      project("unassigned", "Unassigned", "Engineer Two")
    );
    people.splice(0, people.length, {
      id: "engineer-one",
      name: "Engineer One",
      email: "engineer-one@example.com",
      role: "Site Engineer",
      project: "No assigned sites"
    });
    activities.splice(0, activities.length,
      { id: "progress-one", actor: "Engineer One", action: "first", project: "Assigned", time: "Today", kind: "progress", createdAt: "2026-12-01T18:00:00.000Z" },
      { id: "progress-hidden", actor: "Engineer Two", action: "hidden", project: "Unassigned", time: "Today", kind: "progress", createdAt: "2026-12-01T18:30:00.000Z" },
      { id: "progress-two", actor: "Engineer One", action: "second", project: "Assigned", time: "Today", kind: "progress", createdAt: "2026-12-01T19:00:00.000Z" }
    );
    siteVisits.splice(0, siteVisits.length,
      { id: "visit-one", project: "Assigned", site: "Assigned site", engineer: "Engineer One", date: "2026-12-01", status: "Completed" },
      { id: "visit-hidden", project: "Unassigned", site: "Unassigned site", engineer: "Engineer Two", date: "2026-12-01", status: "Completed" },
      { id: "visit-two", project: "Assigned", site: "Assigned site", engineer: "Engineer One", date: "2026-12-02", status: "Completed" }
    );

    assert.deepEqual(listProgress({ offset: 1, limit: 1, project: "Assigned" }).map((item) => item.id), ["progress-two"]);
    assert.deepEqual(listProgress({
      offset: 0,
      limit: 5,
      project: "Assigned",
      date: "2026-12-02",
      timezoneOffset: -330
    }).map((item) => item.id), ["progress-two"]);
    assert.deepEqual(listSiteVisits({ offset: 0, limit: 1, project: "Assigned" }).map((item) => item.id), ["visit-two"]);
    assert.deepEqual(listSiteVisits({ offset: 1, limit: 1, project: "Assigned" }).map((item) => item.id), ["visit-one"]);

    const session: AuthenticatedSession = {
      name: "Engineer One",
      email: "engineer-one@example.com",
      role: "employee"
    };
    assert.deepEqual(
      (scopeApiResponse("/api/progress", activities, session, { offset: "1", limit: "1" }) as { id: string }[]).map((item) => item.id),
      ["progress-two"]
    );
    assert.deepEqual(
      (scopeApiResponse("/api/site-visits", siteVisits, session, { offset: "1", limit: "1" }) as { id: string }[]).map((item) => item.id),
      ["visit-one"]
    );
  } finally {
    restoreStoreSnapshot(original);
  }
});

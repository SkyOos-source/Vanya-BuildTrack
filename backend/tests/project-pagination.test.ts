import assert from "node:assert/strict";
import test from "node:test";
import { people, projects, restoreStoreSnapshot, snapshotStore, type Project } from "../src/data/store";
import { scopeApiResponse } from "../src/features/auth/access";
import type { AuthenticatedSession } from "../src/features/auth/session";
import { listProjects } from "../src/features/projects/service";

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

test("project listing filters and returns requested pages without exposing unassigned projects", () => {
  const original = snapshotStore();
  try {
    projects.splice(0, projects.length,
      project("assigned-one", "North", "Engineer One"),
      project("assigned-two", "South", "Engineer One"),
      project("unassigned", "East", "Engineer Two")
    );
    people.splice(0, people.length, {
      id: "engineer-one",
      name: "Engineer One",
      email: "engineer-one@example.com",
      role: "Site Engineer",
      project: "No assigned sites"
    });

    assert.deepEqual(listProjects({ offset: 1, limit: 1, search: "site" }).map((item) => item.id), ["assigned-two"]);

    const session: AuthenticatedSession = {
      name: "Engineer One",
      email: "engineer-one@example.com",
      role: "employee"
    };
    const secondPage = scopeApiResponse("/api/projects", projects, session, {
      offset: "1",
      limit: "1",
      search: "site"
    }) as Project[];
    assert.deepEqual(secondPage.map((item) => item.id), ["assigned-two"]);
  } finally {
    restoreStoreSnapshot(original);
  }
});

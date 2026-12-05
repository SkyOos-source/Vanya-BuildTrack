import assert from "node:assert/strict";
import test from "node:test";
import { people, projects, restoreStoreSnapshot, snapshotStore } from "../src/data/store";
import { R2StorageError } from "../src/object-storage/r2";
import { createProject, updateProject } from "../src/features/projects/service";

test("project cover images are uploaded to R2 before saving project data", async () => {
  const original = snapshotStore();
  try {
    projects.splice(0, projects.length);
    people.splice(0, people.length, {
      id: "cover-engineer",
      name: "Cover Engineer",
      email: "cover-engineer@example.test",
      role: "Site Engineer",
      project: "No assigned sites"
    });

    const cover = "data:image/jpeg;base64,/9j/4AAQ";
    const created = await createProject({
      name: "Cover project",
      site: "Cover site",
      engineer: "Cover Engineer",
      image: cover
    }, async (_image, category) => `https://cdn.example.test/${category}/cover.jpg`);

    assert.equal(created.status, 201);
    const project = created.body.record;
    assert.equal(project.image, "https://cdn.example.test/projects/cover.jpg");

    const updated = await updateProject(project.id, { image: cover },
      async (_image, category) => `https://cdn.example.test/${category}/updated-cover.jpg`);

    assert.equal(updated.status, 200);
    assert.equal(project.image, "https://cdn.example.test/projects/updated-cover.jpg");
  } finally {
    restoreStoreSnapshot(original);
  }
});

test("project cover image upload failures do not save projects", async () => {
  const original = snapshotStore();
  try {
    projects.splice(0, projects.length);
    people.splice(0, people.length, {
      id: "cover-engineer",
      name: "Cover Engineer",
      email: "cover-engineer@example.test",
      role: "Site Engineer",
      project: "No assigned sites"
    });

    const created = await createProject({
      name: "Unavailable cover project",
      site: "Cover site",
      engineer: "Cover Engineer",
      image: "data:image/jpeg;base64,/9j/4AAQ"
    }, async () => {
      throw new R2StorageError("Cloudflare R2 image storage is not configured.");
    });

    assert.equal(created.status, 503);
    assert.equal(projects.length, 0);
  } finally {
    restoreStoreSnapshot(original);
  }
});

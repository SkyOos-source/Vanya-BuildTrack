import assert from "node:assert/strict";
import test from "node:test";
import { activities, projects, type Project } from "../src/data/store";
import { createProgress, listProgress } from "../src/features/progress/service";

test("100% progress updates require and retain a completion summary", async () => {
  const photo = "data:image/jpeg;base64,/9j/4AAQ";
  const project: Project = {
    id: "PRJ-COMPLETE-TEST",
    name: "Completion summary test",
    site: "Test site",
    client: "Test client",
    engineer: "Test engineer",
    status: "Active",
    progress: 10,
    budget: 0,
    spent: 0,
    dueDate: "",
    image: ""
  };
  const previousProjects = [...projects];
  const previousActivities = [...activities];

  try {
    projects.push(project);
    const body = { description: "Final work complete", project: project.name, progress: "100", attachment: photo };
    const missingPhoto = await createProgress({ description: "Final work complete", project: project.name, progress: "100" });
    assert.equal(missingPhoto.status, 400);
    const missingSummary = await createProgress(body, async () => "https://images.example.test/progress-photo.jpg");
    assert.equal(missingSummary.status, 400);
    assert.equal(project.progress, 10);

    const saved = await createProgress({ ...body, completionSummary: "All work is complete and inspected." },
      async () => "https://images.example.test/progress-photo.jpg");
    assert.equal(saved.status, 201);
    assert.equal((saved.body as { record: { completionSummary?: string } }).record.completionSummary, "All work is complete and inspected.");
    assert.equal(project.progress, 100);
    assert.equal(project.status, "Completed");
  } finally {
    projects.splice(0, projects.length, ...previousProjects);
    activities.splice(0, activities.length, ...previousActivities);
  }
});

test("the first progress update moves a planning project to in progress", async () => {
  const photo = "data:image/jpeg;base64,/9j/4AAQ";
  const project: Project = {
    id: "PRJ-PLANNING-TEST",
    name: "Planning transition test",
    site: "Test site",
    client: "Test client",
    engineer: "Test engineer",
    status: "Planning",
    progress: 0,
    budget: 0,
    spent: 0,
    dueDate: "",
    image: ""
  };
  const previousProjects = [...projects];
  const previousActivities = [...activities];

  try {
    projects.push(project);
    const saved = await createProgress({
      description: "Construction has started",
      project: project.name,
      stage: "Start",
      progress: "5",
      attachment: photo
    }, async () => "https://images.example.test/progress-photo.jpg");

    assert.equal(saved.status, 201);
    assert.equal(project.status, "In progress");
    assert.equal(project.progress, 5);
  } finally {
    projects.splice(0, projects.length, ...previousProjects);
    activities.splice(0, activities.length, ...previousActivities);
  }
});

test("progress updates retain the authenticated uploader name", async () => {
  const previousActivities = [...activities];

  try {
    const saved = await createProgress({
      description: "Foundation shuttering completed",
      project: "North Site",
      stage: "Progress",
      submittedBy: "Engineer One",
      attachment: "data:image/jpeg;base64,/9j/4AAQ"
    }, async () => "https://images.example.test/progress-photo.jpg");

    assert.equal(saved.status, 201);
    assert.equal((saved.body as { record: { actor: string } }).record.actor, "Engineer One");
  } finally {
    activities.splice(0, activities.length, ...previousActivities);
  }
});

test("work progress can be filtered by team member", () => {
  const previousActivities = [...activities];

  try {
    activities.unshift(
      { id: "MEMBER-1", actor: "Engineer One", action: "submitted a progress update", project: "North Site", time: "Just now", kind: "progress" },
      { id: "MEMBER-2", actor: "Engineer Two", action: "submitted a progress update", project: "North Site", time: "Just now", kind: "progress" }
    );

    assert.deepEqual(
      listProgress({ member: "Engineer One" }).map((item) => item.id),
      ["MEMBER-1"]
    );
  } finally {
    activities.splice(0, activities.length, ...previousActivities);
  }
});

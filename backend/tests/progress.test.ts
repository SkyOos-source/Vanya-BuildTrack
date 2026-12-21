import assert from "node:assert/strict";
import test from "node:test";
import { activities, people, projects, type Activity, type Project } from "../src/data/store";
import type { Request } from "express";
import { authorizeApiRequest } from "../src/features/auth/access";
import type { AuthenticatedSession } from "../src/features/auth/session";
import { createProgress, listProgress, updateProgress } from "../src/features/progress/service";

function request(method: string, path: string, body: Record<string, unknown> = {}) {
  return { method, path, body, query: {} } as unknown as Request;
}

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

test("the uploader can edit their own progress update on a completed project", async () => {
  const project: Project = {
    id: "PRJ-COMPLETED-EDIT",
    name: "Completed project edit test",
    site: "Test site",
    client: "Test client",
    engineer: "Test engineer",
    status: "Completed",
    progress: 100,
    budget: 0,
    spent: 0,
    dueDate: "",
    image: ""
  };
  const activity: Activity = {
    id: "PROGRESS-COMPLETED-EDIT",
    actor: "Engineer One",
    submittedByEmail: "engineer@example.com",
    action: "submitted a progress update: Original description",
    description: "Original description",
    project: project.name,
    time: "Just now",
    kind: "progress",
    stage: "Progress",
    attachment: "https://images.example.test/original.jpg"
  };
  const previousProjects = [...projects];
  const previousActivities = [...activities];
  const uploader: AuthenticatedSession = { name: "Engineer One", email: "engineer@example.com", role: "employee" };
  const otherUser: AuthenticatedSession = { name: "Engineer Two", email: "other@example.com", role: "employee" };

  try {
    projects.push(project);
    activities.unshift(activity);
    const denied = await updateProgress(activity.id, { description: "Not yours" }, otherUser);
    assert.equal(denied.status, 403);
    assert.equal(activity.description, "Original description");

    const updated = await updateProgress(activity.id, {
      description: "Corrected work description",
      stage: "Completion",
      completionSummary: "Final inspection completed."
    }, uploader, async () => "https://images.example.test/photo.jpg", async () => {});
    assert.equal(updated.status, 200);
    assert.equal(activity.description, "Corrected work description");
    assert.equal(activity.stage, "Completion");
    assert.equal(activity.attachment, "https://images.example.test/original.jpg");
    assert.equal(project.status, "Completed");
    assert.equal(project.progress, 100);
  } finally {
    projects.splice(0, projects.length, ...previousProjects);
    activities.splice(0, activities.length, ...previousActivities);
  }
});

test("progress edit authorization is limited to the uploader", () => {
  const project: Project = {
    id: "PRJ-PROGRESS-AUTH",
    name: "Progress authorization test",
    site: "Test site",
    client: "Test client",
    engineer: "Engineer One",
    status: "Completed",
    progress: 100,
    budget: 0,
    spent: 0,
    dueDate: "",
    image: ""
  };
  const activity: Activity = {
    id: "PROGRESS-AUTH-TEST",
    actor: "Engineer One",
    submittedByEmail: "engineer@example.com",
    action: "submitted a progress update",
    project: project.name,
    time: "Just now",
    kind: "progress"
  };
  const previousProjects = [...projects];
  const previousActivities = [...activities];
  const previousPeople = [...people];
  const uploader: AuthenticatedSession = { name: "Engineer One", email: "engineer@example.com", role: "employee" };
  const otherUser: AuthenticatedSession = { name: "Engineer Two", email: "other@example.com", role: "employee" };

  try {
    projects.push(project);
    activities.unshift(activity);
    people.push(
      { id: "progress-uploader", name: uploader.name, email: uploader.email, role: "Site Engineer", project: project.name },
      { id: "progress-other", name: otherUser.name, email: otherUser.email, role: "Site Engineer", project: project.name }
    );
    assert.equal(authorizeApiRequest(request("PATCH", `/api/progress/${activity.id}`, { description: "Updated" }), uploader).allowed, true);
    assert.equal(authorizeApiRequest(request("PATCH", `/api/progress/${activity.id}`, { description: "Updated" }), otherUser).allowed, false);
  } finally {
    projects.splice(0, projects.length, ...previousProjects);
    activities.splice(0, activities.length, ...previousActivities);
    people.splice(0, people.length, ...previousPeople);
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

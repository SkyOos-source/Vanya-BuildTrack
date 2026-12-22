import assert from "node:assert/strict";
import test from "node:test";
import { activities, people, projects, type Activity, type Project } from "../src/data/store";
import type { Request } from "express";
import { authorizeApiRequest } from "../src/features/auth/access";
import type { AuthenticatedSession } from "../src/features/auth/session";
import { createProgress, deleteProgress, listProgress, updateProgress } from "../src/features/progress/service";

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
    assert.equal(project.status, "Active");
    assert.equal(project.completionConfirmed, undefined);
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

test("new work updates inherit the current site percentage when none is entered", async () => {
  const project: Project = {
    id: "PRJ-PROGRESS-INHERIT",
    name: "Progress inheritance test",
    site: "Test site",
    client: "Test client",
    engineer: "Test engineer",
    status: "In progress",
    progress: 35,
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
      description: "Wall framing continued",
      project: project.name,
      attachment: "data:image/jpeg;base64,/9j/4AAQ"
    }, async () => "https://images.example.test/progress-photo.jpg");

    assert.equal(saved.status, 201);
    assert.equal((saved.body as { record: { progress?: number } }).record.progress, 35);
    assert.equal(project.progress, 35);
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

test("the uploader can edit progress at 100% until the project is explicitly completed", async () => {
  const project: Project = {
    id: "PRJ-COMPLETED-EDIT",
    name: "Completed project edit test",
    site: "Test site",
    client: "Test client",
    engineer: "Test engineer",
    status: "In progress",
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
    progress: 100,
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
      completionSummary: "Final inspection completed.",
      progress: 95
    }, uploader, async () => "https://images.example.test/photo.jpg", async () => {});
    assert.equal(updated.status, 200);
    assert.equal(activity.description, "Corrected work description");
    assert.equal(activity.stage, "Completion");
    assert.equal(activity.attachment, "https://images.example.test/original.jpg");
    assert.equal(project.status, "In progress");
    assert.equal(project.progress, 95);

    project.status = "Completed";
    project.completionConfirmed = true;
    const completedProjectEdit = await updateProgress(activity.id, { description: "Must remain locked" }, uploader);
    assert.equal(completedProjectEdit.status, 409);
    assert.equal(activity.description, "Corrected work description");
  } finally {
    projects.splice(0, projects.length, ...previousProjects);
    activities.splice(0, activities.length, ...previousActivities);
  }
});

test("only the uploader can delete progress updates, and completed project updates are protected", async () => {
  const project: Project = {
    id: "PRJ-PROGRESS-DELETE",
    name: "Progress delete test",
    site: "Test site",
    client: "Test client",
    engineer: "Engineer One",
    status: "In progress",
    progress: 50,
    budget: 0,
    spent: 0,
    dueDate: "",
    image: ""
  };
  const activity: Activity = {
    id: "PROGRESS-DELETE-TEST",
    actor: "Engineer One",
    submittedByEmail: "engineer@example.com",
    action: "submitted a progress update",
    project: project.name,
    time: "Just now",
    kind: "progress"
  };
  const previousProjects = [...projects];
  const previousActivities = [...activities];
  const uploader: AuthenticatedSession = { name: "Engineer One", email: "engineer@example.com", role: "employee" };
  const otherUser: AuthenticatedSession = { name: "Engineer Two", email: "other@example.com", role: "employee" };

  try {
    projects.push(project);
    activities.push(activity);
    const denied = await deleteProgress(activity.id, otherUser, async () => {});
    assert.equal(denied.status, 403);
    assert.equal(activities.some((item) => item.id === activity.id), true);

    project.status = "Completed";
    project.completionConfirmed = true;
    project.progress = 50;
    const completedByStatus = await deleteProgress(activity.id, uploader, async () => {});
    assert.equal(completedByStatus.status, 409);

    project.status = "In progress";
    project.progress = 100;
    const blocked = await deleteProgress(activity.id, uploader, async () => {});
    assert.equal(blocked.status, 409);
    assert.equal(activities.some((item) => item.id === activity.id), true);

    project.status = "In progress";
    project.completionConfirmed = false;
    project.progress = 100;
    const deleted = await deleteProgress(activity.id, uploader, async () => {});
    assert.equal(deleted.status, 200);
    assert.equal(activities.some((item) => item.id === activity.id), false);
  } finally {
    projects.splice(0, projects.length, ...previousProjects);
    activities.splice(0, activities.length, ...previousActivities);
  }
});

test("deleting the latest update restores the site's last remaining percentage", async () => {
  const project: Project = {
    id: "PRJ-PROGRESS-ROLLBACK",
    name: "Progress rollback test",
    site: "Test site",
    client: "Test client",
    engineer: "Engineer One",
    status: "In progress",
    progress: 100,
    budget: 0,
    spent: 0,
    dueDate: "",
    image: ""
  };
  const olderUpdate: Activity = {
    id: "PROGRESS-ROLLBACK-OLDER",
    actor: "Engineer One",
    submittedByEmail: "engineer@example.com",
    action: "submitted a progress update",
    description: "Initial work",
    project: project.name,
    time: "Earlier",
    createdAt: "2026-12-20T10:00:00.000Z",
    kind: "progress",
    progress: 1
  };
  const middleUpdate: Activity = {
    id: "PROGRESS-ROLLBACK-MIDDLE",
    actor: "Engineer One",
    submittedByEmail: "engineer@example.com",
    action: "submitted a progress update",
    description: "Middle work",
    project: project.name,
    time: "Later",
    createdAt: "2026-12-20T14:00:00.000Z",
    kind: "progress",
    progress: 50
  };
  const latestUpdate: Activity = {
    id: "PROGRESS-ROLLBACK-LATEST",
    actor: "Engineer One",
    submittedByEmail: "engineer@example.com",
    action: "submitted a progress update",
    description: "Recent work",
    project: project.name,
    time: "Just now",
    createdAt: "2026-12-21T10:00:00.000Z",
    kind: "progress",
    progress: 100
  };
  const previousProjects = [...projects];
  const previousActivities = [...activities];
  const uploader: AuthenticatedSession = { name: "Engineer One", email: "engineer@example.com", role: "employee" };

  try {
    projects.push(project);
    activities.unshift(olderUpdate, latestUpdate, middleUpdate);
    const deletedLatest = await deleteProgress(latestUpdate.id, uploader, async () => {});
    assert.equal(deletedLatest.status, 200);
    assert.equal((deletedLatest.body as { projectProgress: { progress: number } }).projectProgress.progress, 50);
    assert.equal(project.progress, 50);

    const deletedMiddle = await deleteProgress(middleUpdate.id, uploader, async () => {});
    assert.equal(deletedMiddle.status, 200);
    assert.equal(project.progress, 1);

    const deletedLast = await deleteProgress(olderUpdate.id, uploader, async () => {});
    assert.equal(deletedLast.status, 200);
    assert.equal(project.progress, 0);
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
    assert.equal(authorizeApiRequest(request("DELETE", `/api/progress/${activity.id}`), uploader).allowed, true);
    assert.equal(authorizeApiRequest(request("DELETE", `/api/progress/${activity.id}`), otherUser).allowed, false);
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

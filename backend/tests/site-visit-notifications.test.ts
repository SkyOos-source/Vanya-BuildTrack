import assert from "node:assert/strict";
import test from "node:test";
import { people, type SiteVisit } from "../src/data/store";
import { siteVisitPushNotification } from "../src/push";

test("site visit pushes notify owners and managers but exclude the acting manager", () => {
  const previousPeople = [...people];
  const visit: SiteVisit = {
    id: "visit-notification-test",
    project: "North Site",
    site: "North Entrance",
    engineer: "Engineer One",
    date: "2026-12-30",
    status: "Scheduled"
  };

  try {
    people.splice(0, people.length,
      {
        id: "manager-1",
        name: "Manager One",
        email: "manager@example.com",
        role: "Project Manager"
      },
      {
        id: "manager-2",
        name: "Manager Two",
        email: "manager.two@example.com",
        role: "Project Manager"
      }
    );

    const scheduled = siteVisitPushNotification(visit, "scheduled");
    assert.equal(scheduled.title, "New site visit scheduled");
    assert.equal(scheduled.targets.some((target) => target.role === "owner"), true);
    assert.equal(scheduled.targets.some((target) => target.role === "project_manager"), true);
    assert.equal(scheduled.targets.some((target) => target.role === "employee" && target.userName === visit.engineer), true);

    const checkIn = siteVisitPushNotification(visit, "check-in");
    assert.equal(checkIn.title, "Site visit check-in");
    assert.equal(checkIn.body, "Engineer One checked in at North Entrance for North Site.");
    assert.equal(checkIn.targets.some((target) => target.role === "owner"), true);
    assert.equal(checkIn.targets.some((target) => target.role === "project_manager"), true);
    assert.equal(checkIn.targets.some((target) => target.role === "employee"), false);

    const checkOut = siteVisitPushNotification(visit, "check-out");
    assert.equal(checkOut.title, "Site visit completed");
    assert.equal(checkOut.body, "Engineer One completed a site visit at North Entrance for North Site.");
    assert.equal(checkOut.targets.some((target) => target.role === "owner"), true);
    assert.equal(checkOut.targets.some((target) => target.role === "project_manager"), true);

    const managerVisit = { ...visit, engineer: "Manager One" };
    const managerCheckIn = siteVisitPushNotification(managerVisit, "check-in");
    assert.equal(managerCheckIn.targets.some((target) => target.role === "owner"), true);
    assert.equal(managerCheckIn.targets.some((target) => target.role === "project_manager" && target.userName === "Manager One"), false);
    assert.equal(managerCheckIn.targets.some((target) => target.role === "project_manager" && target.userName === "Manager Two"), true);
    const managerCheckOut = siteVisitPushNotification(managerVisit, "check-out");
    assert.equal(managerCheckOut.targets.some((target) => target.role === "project_manager" && target.userName === "Manager One"), false);
  } finally {
    people.splice(0, people.length, ...previousPeople);
  }
});

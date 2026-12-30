import assert from "node:assert/strict";
import test from "node:test";
import { people } from "../src/data/store";
import { attendancePushNotification } from "../src/push";

test("attendance pushes notify owners and managers but exclude the attending manager", () => {
  const previousPeople = [...people];
  try {
    people.splice(0, people.length,
      { id: "manager-1", name: "Manager One", email: "manager.one@example.com", role: "Project Manager" },
      { id: "manager-2", name: "Manager Two", email: "manager.two@example.com", role: "Project Manager" },
      { id: "engineer-1", name: "Engineer One", email: "engineer@example.com", role: "Site Engineer" }
    );

    const message = attendancePushNotification("Engineer One", "check-in");

    assert.equal(message.title, "Attendance check-in recorded");
    assert.equal(message.body, "Engineer One recorded a check-in.");
    assert.deepEqual(message.targets, [
      { role: "owner", url: "/admin/attendance" },
      {
        role: "project_manager",
        userName: "Manager One",
        userEmail: "manager.one@example.com",
        url: "/project_manager/attendance"
      },
      {
        role: "project_manager",
        userName: "Manager Two",
        userEmail: "manager.two@example.com",
        url: "/project_manager/attendance"
      }
    ]);

    const managerCheckIn = attendancePushNotification("Manager One", "check-in");
    assert.deepEqual(managerCheckIn.targets, [
      { role: "owner", url: "/admin/attendance" },
      {
        role: "project_manager",
        userName: "Manager Two",
        userEmail: "manager.two@example.com",
        url: "/project_manager/attendance"
      }
    ]);

    const checkOutMessage = attendancePushNotification("Engineer One", "check-out");
    assert.equal(checkOutMessage.title, "Attendance check-out recorded");
    assert.equal(checkOutMessage.targets.some((target) => target.role === "owner"), true);
    assert.equal(checkOutMessage.targets.filter((target) => target.role === "project_manager").length, 2);
    assert.equal(checkOutMessage.body, "Engineer One recorded a check-out.");
  } finally {
    people.splice(0, people.length, ...previousPeople);
  }
});

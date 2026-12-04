import assert from "node:assert/strict";
import { randomBytes, scryptSync } from "node:crypto";
import test from "node:test";
import { createEmployeeCredential, employeeCredentials, verifyEmployeeCredential } from "../src/data/store";

test("new passwords use bcrypt and legacy scrypt hashes upgrade after valid verification", () => {
  const originalCredentials = [...employeeCredentials];
  try {
    createEmployeeCredential("bcrypt-test@example.com", "valid-pass-123");
    const newCredential = employeeCredentials.find((item) => item.email === "bcrypt-test@example.com");
    assert.ok(newCredential?.passwordHash.startsWith("$2"));
    assert.equal(verifyEmployeeCredential("bcrypt-test@example.com", "wrong-password"), false);
    assert.equal(verifyEmployeeCredential("bcrypt-test@example.com", "valid-pass-123"), true);

    const salt = randomBytes(16).toString("hex");
    employeeCredentials.push({
      email: "legacy-test@example.com",
      salt,
      passwordHash: scryptSync("legacy-password", salt, 64).toString("hex")
    });
    assert.equal(verifyEmployeeCredential("legacy-test@example.com", "legacy-password"), true);
    const upgradedCredential = employeeCredentials.find((item) => item.email === "legacy-test@example.com");
    assert.ok(upgradedCredential?.passwordHash.startsWith("$2"));
    assert.equal(upgradedCredential?.salt, "");
  } finally {
    employeeCredentials.splice(0, employeeCredentials.length, ...originalCredentials);
  }
});

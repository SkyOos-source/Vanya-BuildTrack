import assert from "node:assert/strict";
import test from "node:test";
import bcrypt from "bcryptjs";
import {
  createClientCredential,
  createEmployeeCredential,
  ownerAccounts,
  people,
  restoreStoreSnapshot,
  snapshotStore
} from "../src/data/store";
import { login } from "../src/features/auth/service";

const password = "SecurePass123!";
const lockoutDurationMs = 24 * 60 * 60 * 1000;
const accounts = [
  { email: "quota-owner@example.test", name: "Quota Owner", role: "owner" as const },
  { email: "quota-engineer@example.test", name: "Quota Engineer", role: "employee" as const },
  { email: "quota-manager@example.test", name: "Quota Manager", role: "project_manager" as const },
  { email: "quota-client@example.test", name: "Quota Client", role: "client" as const }
];

function installTestAccounts() {
  ownerAccounts.splice(0, ownerAccounts.length, {
    email: accounts[0].email,
    name: accounts[0].name,
    salt: "",
    passwordHash: bcrypt.hashSync(password, 4)
  });
  people.splice(0, people.length,
    { id: "quota-engineer", email: accounts[1].email, name: accounts[1].name, role: "Site Engineer", project: "No assigned sites" },
    { id: "quota-manager", email: accounts[2].email, name: accounts[2].name, role: "Project Manager", project: "No assigned sites" },
    { id: "quota-client", email: accounts[3].email, name: accounts[3].name, role: "Client", project: "No assigned sites" }
  );
  createEmployeeCredential(accounts[1].email, password);
  createEmployeeCredential(accounts[2].email, password);
  createClientCredential(accounts[3].email, password);
}

function createLoginTestDependencies() {
  const loginCounts = new Map<string, number>();
  const failures = new Map<string, { count: number; windowStartedAt: number; lockedUntil?: number }>();
  let now = Date.now();
  return {
    loginCounts,
    failures,
    setNow(value: number) { now = value; },
    getNow() { return now; },
    dependencies: {
      saveStore: async () => {},
      consumeDailyLoginQuota: async (email: string) => {
        const normalizedEmail = email.toLowerCase();
        const currentCount = loginCounts.get(normalizedEmail) ?? 0;
        if (currentCount >= 5) return false;
        loginCounts.set(normalizedEmail, currentCount + 1);
        return true;
      },
      getLoginLockoutUntil: async (email: string) => {
        const lockedUntil = failures.get(email.toLowerCase())?.lockedUntil;
        return lockedUntil && lockedUntil > now ? lockedUntil : undefined;
      },
      recordFailedLoginAttempt: async (email: string) => {
        const normalizedEmail = email.toLowerCase();
        const current = failures.get(normalizedEmail);
        if (current?.lockedUntil && current.lockedUntil > now) return current.lockedUntil;
        const expired = !current || current.lockedUntil !== undefined ||
          current.windowStartedAt <= now - lockoutDurationMs;
        const count = expired ? 1 : current.count + 1;
        const lockedUntil = count >= 5 ? now + lockoutDurationMs : undefined;
        failures.set(normalizedEmail, { count, windowStartedAt: expired ? now : current.windowStartedAt, lockedUntil });
        return lockedUntil;
      },
      clearLoginAttemptLockout: async (email: string) => { failures.delete(email.toLowerCase()); },
      createSession: async () => ({
        accessToken: "test-access-token",
        csrfToken: "test-csrf-token",
        refreshToken: "test-refresh-token",
        expiresIn: 3600
      })
    }
  };
}

test("daily login limit counts five successful sign-ins per email for every account role", async () => {
  const original = snapshotStore();
  const previousMfaSetting = process.env.MFA_ENABLED;
  const testDependencies = createLoginTestDependencies();

  try {
    process.env.MFA_ENABLED = "false";
    installTestAccounts();

    for (const account of accounts) {
      const invalid = await login({ email: account.email, password: "WrongPass123!" }, testDependencies.dependencies);
      assert.equal(invalid.status, 401);
      assert.equal(testDependencies.loginCounts.has(account.email), false, "failed passwords must not consume the successful-login quota");

      for (let count = 0; count < 5; count += 1) {
        const successful = await login({ email: account.email, password }, testDependencies.dependencies);
        assert.equal(successful.status, 200);
        assert.equal(successful.body.user.role, account.role);
      }

      const blocked = await login({ email: account.email, password }, testDependencies.dependencies);
      assert.equal(blocked.status, 429);
    }
  } finally {
    restoreStoreSnapshot(original);
    if (previousMfaSetting === undefined) delete process.env.MFA_ENABLED;
    else process.env.MFA_ENABLED = previousMfaSetting;
  }
});

test("five incorrect passwords lock a known email for 24 hours", async () => {
  const original = snapshotStore();
  const previousMfaSetting = process.env.MFA_ENABLED;
  const testDependencies = createLoginTestDependencies();
  const account = accounts[3];

  try {
    process.env.MFA_ENABLED = "false";
    installTestAccounts();

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const failed = await login(
        { email: account.email, password: "WrongPass123!" },
        testDependencies.dependencies
      );
      assert.equal(failed.status, attempt === 5 ? 429 : 401);
    }

    const lockedUntil = testDependencies.failures.get(account.email)?.lockedUntil;
    assert.ok(lockedUntil);
    assert.equal(lockedUntil - testDependencies.getNow(), lockoutDurationMs);
    const blockedCorrectPassword = await login({ email: account.email, password }, testDependencies.dependencies);
    assert.equal(blockedCorrectPassword.status, 429);
    assert.equal(testDependencies.loginCounts.get(account.email), undefined);

    testDependencies.setNow(lockedUntil - 1);
    assert.equal((await login({ email: account.email, password }, testDependencies.dependencies)).status, 429);
    testDependencies.setNow(lockedUntil);
    assert.equal((await login({ email: account.email, password }, testDependencies.dependencies)).status, 200);
  } finally {
    restoreStoreSnapshot(original);
    if (previousMfaSetting === undefined) delete process.env.MFA_ENABLED;
    else process.env.MFA_ENABLED = previousMfaSetting;
  }
});

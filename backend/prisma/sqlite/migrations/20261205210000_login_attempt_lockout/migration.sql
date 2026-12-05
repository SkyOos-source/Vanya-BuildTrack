CREATE TABLE "LoginAttemptLockout" (
    "email" TEXT NOT NULL PRIMARY KEY,
    "failedAttempts" INTEGER NOT NULL,
    "windowStartedAt" REAL NOT NULL,
    "lockedUntil" REAL
);

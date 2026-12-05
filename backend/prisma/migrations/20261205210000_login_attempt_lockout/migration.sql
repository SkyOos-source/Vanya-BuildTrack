CREATE TABLE "LoginAttemptLockout" (
    "email" TEXT NOT NULL,
    "failedAttempts" INTEGER NOT NULL,
    "windowStartedAt" DOUBLE PRECISION NOT NULL,
    "lockedUntil" DOUBLE PRECISION,
    CONSTRAINT "LoginAttemptLockout_pkey" PRIMARY KEY ("email")
);

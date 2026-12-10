CREATE TABLE "LoginAttemptLimit" (
    "key" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL,
    "resetAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "LoginAttemptLimit_pkey" PRIMARY KEY ("key")
);
CREATE INDEX "LoginAttemptLimit_resetAt_idx" ON "LoginAttemptLimit"("resetAt");

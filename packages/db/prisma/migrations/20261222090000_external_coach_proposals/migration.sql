CREATE TABLE "external_coach_proposals" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "athleteId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "planVersion" INTEGER NOT NULL,
    "planRevision" INTEGER NOT NULL,
    "expectedRevision" INTEGER NOT NULL,
    "operation" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "changes" JSONB NOT NULL,
    "beforeValues" JSONB NOT NULL,
    "afterValues" JSONB NOT NULL,
    "warnings" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "reviewedAt" TIMESTAMPTZ(3),
    "reviewedByUserId" TEXT,
    "amendmentRevision" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "external_coach_proposals_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "external_coach_proposals_userId_athleteId_fkey" FOREIGN KEY ("userId", "athleteId") REFERENCES "athlete_access" ("userId", "athleteId") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "external_coach_proposals_athleteId_planId_fkey" FOREIGN KEY ("athleteId", "planId") REFERENCES "training_plan_projections" ("athleteId", "planId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "external_coach_proposals_userId_athleteId_idempotencyKey_key" ON "external_coach_proposals"("userId", "athleteId", "idempotencyKey");
CREATE INDEX "external_coach_proposals_userId_athleteId_status_expiresAt_idx" ON "external_coach_proposals"("userId", "athleteId", "status", "expiresAt");

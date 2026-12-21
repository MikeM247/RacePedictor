CREATE TABLE "race_registrations" (
  "userId" TEXT NOT NULL,
  "athleteId" TEXT NOT NULL,
  "planId" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "registered" BOOLEAN NOT NULL DEFAULT false,
  "url" TEXT,
  "opensOn" TEXT,
  "remind" BOOLEAN NOT NULL DEFAULT false,
  "revision" INTEGER NOT NULL DEFAULT 1 CHECK ("revision" > 0),
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "race_registrations_pkey" PRIMARY KEY ("userId", "athleteId", "planId", "sessionId"),
  CONSTRAINT "race_registrations_userId_athleteId_fkey" FOREIGN KEY ("userId","athleteId")
    REFERENCES "athlete_access"("userId","athleteId") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "race_registrations_athleteId_planId_fkey" FOREIGN KEY ("athleteId","planId")
    REFERENCES "training_plan_projections"("athleteId","planId") ON DELETE CASCADE ON UPDATE CASCADE,
  CHECK (NOT "remind" OR ("opensOn" IS NOT NULL AND NOT "registered"))
);
CREATE INDEX "race_registrations_athleteId_planId_idx" ON "race_registrations"("athleteId","planId");

-- An explicit association, independent of the prescribed and effective workouts.
CREATE TABLE "run_session_matches" (
  "id" TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "athleteId" TEXT NOT NULL,
  "activityId" TEXT NOT NULL,
  "planId" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("userId","athleteId") REFERENCES "athlete_access" ("userId","athleteId") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("activityId","athleteId") REFERENCES "Activity" ("id","athleteId") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("athleteId","planId") REFERENCES "training_plan_projections" ("athleteId","planId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "run_session_matches_activityId_athleteId_key" ON "run_session_matches" ("activityId","athleteId");
CREATE UNIQUE INDEX "run_session_matches_athleteId_planId_sessionId_key" ON "run_session_matches" ("athleteId","planId","sessionId");

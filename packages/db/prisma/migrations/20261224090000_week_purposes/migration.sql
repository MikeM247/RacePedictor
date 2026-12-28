CREATE TABLE "week_purposes" (
  "athleteId" TEXT NOT NULL,
  "planId" TEXT NOT NULL,
  "planVersion" INTEGER NOT NULL,
  "monday" TEXT NOT NULL,
  "revision" INTEGER NOT NULL,
  "purpose" VARCHAR(120),
  "userId" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("athleteId","planId","planVersion","monday","revision"),
  FOREIGN KEY ("athleteId","planId") REFERENCES "training_plan_projections" ("athleteId","planId") ON DELETE CASCADE ON UPDATE CASCADE
);

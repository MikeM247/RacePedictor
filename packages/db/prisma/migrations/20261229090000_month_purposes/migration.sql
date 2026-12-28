CREATE TABLE "month_purposes" (
  "athleteId" TEXT NOT NULL,
  "planId" TEXT NOT NULL,
  "planVersion" INTEGER NOT NULL,
  "month" TEXT NOT NULL CHECK ("month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  "revision" INTEGER NOT NULL,
  "purpose" VARCHAR(120),
  "userId" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("athleteId","planId","planVersion","month","revision"),
  FOREIGN KEY ("athleteId","planId") REFERENCES "training_plan_projections" ("athleteId","planId") ON DELETE CASCADE ON UPDATE CASCADE
);

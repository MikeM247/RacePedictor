-- Start with an empty inbox. Only the first insert of a canonical run qualifies,
-- even when the run date or provider-created timestamp predates deployment.
BEGIN;
CREATE TABLE "pending_run_check_ins" (
  "userId" TEXT NOT NULL,
  "athleteId" TEXT NOT NULL,
  "activityId" TEXT NOT NULL,
  PRIMARY KEY ("userId", "athleteId", "activityId"),
  FOREIGN KEY ("userId", "athleteId") REFERENCES "athlete_access" ("userId", "athleteId") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("activityId", "athleteId") REFERENCES "Activity" ("id", "athleteId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "pending_run_check_ins_activityId_athleteId_idx" ON "pending_run_check_ins" ("activityId", "athleteId");

CREATE FUNCTION queue_run_check_in() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "pending_run_check_ins" ("userId", "athleteId", "activityId")
  SELECT "userId", "athleteId", NEW.id FROM "athlete_access"
  WHERE "athleteId" = NEW."athleteId" AND role = 'owner';
  RETURN NEW;
END;
$$;
CREATE TRIGGER queue_run_check_in AFTER INSERT ON "Activity"
FOR EACH ROW WHEN (NEW."deletedAt" IS NULL AND NEW.sport IN ('run','trail_run','treadmill_run'))
EXECUTE FUNCTION queue_run_check_in();
COMMIT;

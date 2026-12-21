-- Existing registration rows already describe races. Keep the original session key.
ALTER TABLE "race_registrations"
  ADD COLUMN "organised" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "raceName" VARCHAR(120),
  ADD COLUMN "paid" BOOLEAN NOT NULL DEFAULT false;

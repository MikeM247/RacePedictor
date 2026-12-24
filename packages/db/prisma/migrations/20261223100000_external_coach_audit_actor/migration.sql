ALTER TABLE "calendar_session_amendments"
  DROP CONSTRAINT "calendar_session_amendments_actor_kind_check";

ALTER TABLE "calendar_session_amendments"
  ADD CONSTRAINT "calendar_session_amendments_actor_kind_check"
  CHECK ("actorKind" IN ('user', 'external-coach'));

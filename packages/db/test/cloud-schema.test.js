import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

const schemaUrl = new URL("../prisma/schema.prisma", import.meta.url);
const migrationsUrl = new URL("../prisma/migrations/", import.meta.url);

const schema = await readFile(schemaUrl, "utf8");

function modelBlock(name) {
  const match = schema.match(new RegExp(`model ${name} \\{([\\s\\S]*?)\\n\\}`));
  assert.ok(match, `Expected Prisma model ${name}`);
  return match[1];
}

async function cloudMigration() {
  const entries = await readdir(migrationsUrl, { withFileTypes: true });
  const migration = entries.find(
    (entry) => entry.isDirectory() && entry.name.endsWith("_cloud_athlete_scoped_sync"),
  );
  assert.ok(migration, "Expected the cloud athlete-scoped sync migration");
  return readFile(new URL(`${migration.name}/migration.sql`, migrationsUrl), "utf8");
}

test("cloud persistence models are present and athlete scoped", () => {
  const requiredModels = [
    "User",
    "Athlete",
    "AthleteAccess",
    "ProviderConnection",
    "ProviderOAuthAttempt",
    "ProviderWebhookEvent",
    "IngestionJob",
    "RawObject",
    "ActivitySourceReference",
    "ActivityRevision",
    "SyncChange",
    "PairedDevice",
    "SecondBrainSnapshot",
    "CoachConversation",
    "CoachTurn",
    "CoachMessage",
    "CoachUsageBucket",
    "CoachProgressiveDictationSession",
  ];

  for (const model of requiredModels) modelBlock(model);

  for (const model of requiredModels.slice(2)) {
    assert.match(modelBlock(model), /\bathleteId\s+String\b/, `${model} must be athlete scoped`);
  }
});

test("progressive dictation persists only session and attempt metadata", async () => {
  const session = modelBlock("CoachProgressiveDictationSession");
  const attempt = modelBlock("CoachVoiceAttempt");
  for (const field of ["athleteId", "conversationId", "generation", "sequence", "topic", "contextFingerprint", "state", "expiresAt", "leaseExpiresAt", "admissionMonthStart", "reservedMicroUsd", "chargedMicroUsd", "capturedSeconds", "admittedChunks"]) {
    assert.match(session, new RegExp(`\\b${field}\\b`));
  }
  assert.match(attempt, /\bsessionId\s+String\?/u);
  assert.match(attempt, /\bchunkIndex\s+Int\?/u);
  assert.match(attempt, /\bretryOrdinal\s+Int\?/u);
  assert.doesNotMatch(session, /^\s*(audio|transcript|words|payload)\s+/imu);

  const directories = (await readdir(migrationsUrl, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  const migration = await readFile(new URL(`${directories.find(name => name.endsWith("_progressive_dictation_sessions"))}/migration.sql`, migrationsUrl), "utf8");
  assert.match(migration, /coach_progressive_dictation_sessions/iu);
  assert.match(migration, /chunk_minute/iu);
  assert.match(migration, /coach_voice_attempts_progressive_binding_check/iu);
  assert.doesNotMatch(migration, /"(audio|transcript|words|payload)"\s+(BYTEA|JSONB|TEXT)/iu);
});

test("tenant identity participates in entity relations and idempotency keys", () => {
  assert.match(modelBlock("Activity"), /@@unique\(\[id, athleteId\]\)/);
  assert.match(modelBlock("Import"), /@@unique\(\[athleteId, idempotencyKey\]\)/);
  assert.match(
    modelBlock("ActivitySourceReference"),
    /@relation\(fields: \[activityId, athleteId\], references: \[id, athleteId\]/,
  );
  assert.match(
    modelBlock("ActivityRevision"),
    /@relation\(fields: \[activityId, athleteId\], references: \[id, athleteId\]/,
  );
  assert.match(
    modelBlock("SecondBrainSnapshot"),
    /@relation\(fields: \[pairedDeviceId, athleteId\], references: \[id, athleteId\]/,
  );

  assert.match(modelBlock("AthleteAccess"), /@@unique\(\[userId, athleteId\]\)/);
  assert.match(modelBlock("ProviderConnection"), /@@unique\(\[athleteId, provider\]\)/);
  assert.match(
    modelBlock("ProviderWebhookEvent"),
    /@@unique\(\[athleteId, provider, providerEventKey\]\)/,
  );
  assert.match(modelBlock("IngestionJob"), /@@unique\(\[athleteId, idempotencyKey\]\)/);
  assert.match(modelBlock("IngestionJob"), /\bkind\s+IngestionJobKind\b/u);
  assert.match(modelBlock("IngestionJob"), /\bpayload\s+Json\?/u);
  assert.match(modelBlock("IngestionJob"), /\blockedBy\s+String\?/u);
  assert.match(modelBlock("IngestionJob"), /\bleaseToken\s+String\?/u);
  assert.match(modelBlock("IngestionJob"), /@@index\(\[status, lockedAt\]\)/u);
  assert.match(
    modelBlock("ActivitySourceReference"),
    /@@unique\(\[athleteId, sourceType, sourceObjectId\]\)/,
  );
  assert.match(
    modelBlock("ActivityRevision"),
    /@@unique\(\[athleteId, activityId, revisionNumber\]\)/,
  );
});

test("provider credentials use an authenticated encrypted envelope", () => {
  const connection = modelBlock("ProviderConnection");

  for (const field of [
    "credentialCiphertext",
    "credentialIv",
    "credentialAuthTag",
    "credentialKeyVersion",
  ]) {
    assert.match(connection, new RegExp(`\\b${field}\\s+String\\b`), `Missing ${field}`);
  }

  assert.doesNotMatch(
    connection,
    /^\s*(accessToken|refreshToken|token|password|clientSecret)\s+/m,
    "Provider credentials must never have a plaintext-shaped field",
  );
});

test("OAuth attempts retain only an actor-bound single-use state digest", () => {
  const attempt = modelBlock("ProviderOAuthAttempt");
  assert.match(attempt, /\bathleteId\s+String\b/u);
  assert.match(attempt, /\buserId\s+String\b/u);
  assert.match(attempt, /\bstateHash\s+String\b/u);
  assert.match(attempt, /\bexpiresAt\s+DateTime\b/u);
  assert.match(attempt, /\bconsumedAt\s+DateTime\?/u);
  assert.match(attempt, /@@unique\(\[provider, stateHash\]\)/u);
  assert.doesNotMatch(attempt, /^\s*(state|authorizationCode|accessToken|refreshToken)\s+/mu);
});

test("cloud tables contain pointers and selected structures, not raw provider bodies", () => {
  const cloudModels = [
    "ProviderConnection",
    "ProviderOAuthAttempt",
    "ProviderWebhookEvent",
    "IngestionJob",
    "RawObject",
    "ActivitySourceReference",
    "ActivityRevision",
    "SyncChange",
    "PairedDevice",
    "SecondBrainSnapshot",
  ];
  const prohibited = /^\s*(rawBody|bodyJson|payloadJson|providerPayload|rawPayload|accessToken|refreshToken)\s+/m;

  for (const model of cloudModels) {
    assert.doesNotMatch(modelBlock(model), prohibited, `${model} must not persist raw provider data`);
  }

  const rawObject = modelBlock("RawObject");
  assert.match(rawObject, /\bstorageKey\s+String\b/);
  assert.match(rawObject, /\bchecksumSha256\s+String\b/);
  assert.doesNotMatch(rawObject, /\bcontents?\s+(String|Json|Bytes)\b/);

  const secondBrain = modelBlock("SecondBrainSnapshot");
  assert.match(secondBrain, /\bselectedFields\s+Json\b/);
  assert.match(secondBrain, /\bcontext\s+Json\b/);
  assert.match(secondBrain, /\bpublishedAt\s+DateTime\b/);
  assert.match(secondBrain, /@@index\(\[athleteId, contentHash\]\)/);
  assert.doesNotMatch(secondBrain, /@@unique\(\[athleteId, contentHash\]\)/);
  assert.doesNotMatch(secondBrain, /\b(vault|markdown|fileContents)\s+/);

  const syncChange = modelBlock("SyncChange");
  assert.match(syncChange, /@@unique\(\[athleteId, cursor\]\)/);
  assert.doesNotMatch(syncChange, /cursor\s+BigInt\s+@unique/);
});

test("forward migration preserves existing rows before adding tenant foreign keys", async () => {
  const migration = await cloudMigration();
  const seedPosition = migration.indexOf('INSERT INTO "athletes"');
  const tenantConstraintPosition = migration.indexOf(
    'ADD CONSTRAINT "Activity_athleteId_fkey"',
  );

  assert.ok(seedPosition >= 0, "Migration must backfill athletes from existing rows");
  assert.ok(
    tenantConstraintPosition > seedPosition,
    "Athlete rows must be backfilled before tenant foreign keys are enabled",
  );
  assert.match(migration, /ALTER TYPE "SourceType" ADD VALUE IF NOT EXISTS 'strava'/);
  assert.doesNotMatch(migration, /\bDROP\s+(TABLE|COLUMN)\b/i);
  assert.doesNotMatch(
    migration,
    /"(accessToken|refreshToken|rawBody|payloadJson|providerPayload)"/,
  );
});

test("future session amendments use tenant-scoped append-only projections", async () => {
  const session = modelBlock("CalendarSessionProjection");
  const amendment = modelBlock("CalendarSessionAmendment");
  assert.match(session, /@@unique\(\[athleteId, planId, sessionId\]\)/u);
  assert.match(session, /\bprescribedSession\s+Json\b/u);
  assert.match(session, /\beffectiveSession\s+Json\b/u);
  assert.match(amendment, /@@unique\(\[athleteId, planId, sessionId, revision\]\)/u);
  assert.match(amendment, /@@unique\(\[athleteId, idempotencyKey\]\)/u);
  assert.match(amendment, /\breason\s+String\b/u);
  assert.match(amendment, /\bbeforeValues\s+Json\b/u);
  assert.match(amendment, /\bafterValues\s+Json\b/u);

  const migration = await readFile(new URL("20260813120000_future_session_amendments/migration.sql", migrationsUrl), "utf8");
  assert.match(migration, /jsonb_array_elements/u, "existing approved plan workouts must be backfilled");
  assert.match(migration, /ON CONFLICT \("athleteId", "planId", "sessionId"\) DO NOTHING/u);
  assert.doesNotMatch(migration, /\bDROP\s+(TABLE|COLUMN)\b/iu);
});

test("coach conversations are athlete scoped and exclude provider credentials and sync publication", () => {
  for (const model of ["CoachConversation", "CoachTurn", "CoachMessage", "CoachUsageBucket"]) {
    assert.match(modelBlock(model), /\bathleteId\s+String\b/u, `${model} must be athlete scoped`);
    assert.doesNotMatch(modelBlock(model), /^\s*(accessToken|refreshToken|rawBody|vaultPath|markdown)\s+/imu);
  }
  assert.match(modelBlock("CoachConversation"), /@relation\(fields: \[athleteId\], references: \[id\]/u);
  assert.match(modelBlock("CoachConversation"), /\bathleteId\s+String\s+@unique/u);
  assert.match(modelBlock("CoachTurn"), /@@unique\(\[conversationId, generation, clientTurnId\]\)/u);
  assert.match(modelBlock("CoachMessage"), /@@unique\(\[conversationId, generation, sequence\]\)/u);
  assert.match(modelBlock("CoachMessage"), /@relation\(fields: \[turnId, athleteId, conversationId, generation\]/u);
  assert.match(modelBlock("CoachUsageBucket"), /@@unique\(\[athleteId, windowKind, windowStart\]\)/u);
  assert.doesNotMatch(modelBlock("CoachConversation"), /SyncChange|SecondBrainSnapshot/u);
  assert.doesNotMatch(modelBlock("CoachMessage"), /SyncChange|SecondBrainSnapshot/u);
});

import assert from "node:assert/strict";
import test from "node:test";
import { createServerAuth } from "../lib/server/auth.ts";
import { getServerAuth } from "../lib/server/composition.ts";
import { readCloudEnvironment } from "../lib/server/cloud-environment.ts";
import { createOwnerActorResolver } from "../lib/server/github-owner-auth.ts";
import {
  githubSubjectFromAccount,
  googleOwnerIssuer,
  isConfiguredOwnerAccount,
  projectOwnerSession,
  readGoogleOwnerConfiguration,
  readOwnerAuthConfiguration,
  updateOwnerAuthToken,
} from "../lib/server/github-owner-configuration.ts";

const configuredEnvironment = {
  AUTH_SECRET: "test-auth-secret",
  AUTH_GITHUB_ID: "test-client-id",
  AUTH_GITHUB_SECRET: "test-client-secret",
  RACEPREDICTOR_OWNER_AUTH_SUBJECT: "github:59341274",
};

const googleEnvironment = {
  ...configuredEnvironment,
  AUTH_GOOGLE_ID: "fixture-client",
  AUTH_GOOGLE_SECRET: "fixture-secret",
  RACEPREDICTOR_OWNER_GOOGLE_SUBJECT: "fixture-google-owner",
};
const googleProfile = { iss: googleOwnerIssuer, sub: googleEnvironment.RACEPREDICTOR_OWNER_GOOGLE_SUBJECT };
const googleAccount = { provider: "google", type: "oidc", providerAccountId: googleProfile.sub };

test("GitHub owner configuration requires every server secret and one stable numeric subject", () => {
  assert.deepEqual(readOwnerAuthConfiguration(configuredEnvironment), { authSubject: "github:59341274" });
  assert.equal(readOwnerAuthConfiguration({ ...configuredEnvironment, AUTH_SECRET: "" }), null);
  assert.equal(readOwnerAuthConfiguration({ ...configuredEnvironment, RACEPREDICTOR_OWNER_AUTH_SUBJECT: "github:attacker" }), null);
});

test("only the configured GitHub account survives sign-in, token, and session projection", () => {
  const ownerAccount = { provider: "github", providerAccountId: "59341274" };
  const otherAccount = { provider: "github", providerAccountId: "999" };
  assert.equal(githubSubjectFromAccount(ownerAccount), "github:59341274");
  assert.equal(githubSubjectFromAccount({ provider: "google", providerAccountId: "59341274" }), null);
  assert.equal(isConfiguredOwnerAccount(ownerAccount, undefined, configuredEnvironment), true);
  assert.equal(isConfiguredOwnerAccount(otherAccount, undefined, configuredEnvironment), false);

  const ownerToken = updateOwnerAuthToken({}, ownerAccount, undefined, configuredEnvironment);
  assert.deepEqual(ownerToken, { authSubject: "github:59341274" });
  assert.deepEqual(updateOwnerAuthToken(ownerToken, null, undefined, {
    ...configuredEnvironment,
    RACEPREDICTOR_OWNER_AUTH_SUBJECT: "github:999",
  }), {});

  const session = projectOwnerSession({ user: { name: "Owner" } }, { authSubject: "github:59341274" }, configuredEnvironment);
  assert.equal((session.user as { id?: string }).id, "github:59341274");
  const rejectedSession = projectOwnerSession({ user: {} }, { authSubject: "github:999" }, configuredEnvironment);
  assert.equal((rejectedSession.user as { id?: string }).id, "");
});

test("Google requires complete configuration and verified OIDC claims for the exact pinned subject", () => {
  assert.equal(isConfiguredOwnerAccount(googleAccount, googleProfile, googleEnvironment), true);
  for (const environment of [
    configuredEnvironment,
    { ...googleEnvironment, AUTH_GOOGLE_ID: "" },
    { ...googleEnvironment, AUTH_GOOGLE_SECRET: "" },
    { ...googleEnvironment, RACEPREDICTOR_OWNER_GOOGLE_SUBJECT: "" },
    { ...googleEnvironment, RACEPREDICTOR_OWNER_GOOGLE_SUBJECT: ` ${googleProfile.sub}` },
  ]) {
    assert.equal(readGoogleOwnerConfiguration(environment), null);
    assert.equal(isConfiguredOwnerAccount(googleAccount, googleProfile, environment), false);
    assert.equal(isConfiguredOwnerAccount({ provider: "github", providerAccountId: "59341274" }, undefined, environment), true);
  }

  const unrelated = { ...googleProfile, sub: "unrelated-google-account", email_verified: true };
  assert.equal(isConfiguredOwnerAccount({ ...googleAccount, providerAccountId: unrelated.sub }, unrelated, googleEnvironment), false);
  assert.equal(isConfiguredOwnerAccount(googleAccount, unrelated, googleEnvironment), false);
  assert.equal(isConfiguredOwnerAccount({ ...googleAccount, type: "oauth" }, googleProfile, googleEnvironment), false);
  assert.equal(isConfiguredOwnerAccount(googleAccount, { ...googleProfile, iss: "https://issuer.example" }, googleEnvironment), false);
  assert.equal(isConfiguredOwnerAccount(googleAccount, undefined, googleEnvironment), false);
});

test("Google owner JWTs retain provenance and are refused when the binding changes", async () => {
  const token = updateOwnerAuthToken({ authSubject: undefined as string | undefined }, googleAccount, googleProfile, googleEnvironment);
  assert.match(token.authSubject ?? "", /^google:/u);
  assert.deepEqual(updateOwnerAuthToken({ ...token }, null, undefined, googleEnvironment), token);
  const legacy = { authSubject: configuredEnvironment.RACEPREDICTOR_OWNER_AUTH_SUBJECT };
  let environment = googleEnvironment;
  let lookupCount = 0;
  const resolver = createOwnerActorResolver({
    identities: {
      async findByAuthSubject(subject) {
        lookupCount += 1;
        assert.equal(subject, legacy.authSubject);
        return { userId: "existing-user", permittedAthleteIds: ["existing-athlete"] };
      },
    },
    readSession: async () => projectOwnerSession({ user: { id: "" } }, token, environment),
    readConfiguration: () => readOwnerAuthConfiguration(environment),
  });
  const request = new Request("https://racepredictor.example/dashboard");
  const actor = await resolver(request);
  assert.equal(actor?.userId, "existing-user");
  assert.equal(actor?.activeAthleteId, "existing-athlete");

  for (const revoked of [
    { ...googleEnvironment, AUTH_GOOGLE_SECRET: "" },
    { ...googleEnvironment, RACEPREDICTOR_OWNER_GOOGLE_SUBJECT: "different-google-owner" },
    { ...googleEnvironment, RACEPREDICTOR_OWNER_AUTH_SUBJECT: "github:999" },
  ]) {
    environment = revoked;
    assert.equal(await resolver(request), null);
    assert.equal(updateOwnerAuthToken({ ...token }, null, undefined, revoked).authSubject, undefined);
  }
  assert.equal(lookupCount, 1);
  assert.deepEqual(updateOwnerAuthToken({ ...legacy }, null, undefined, googleEnvironment), legacy);
  assert.equal(projectOwnerSession({ user: { id: "" } }, legacy, configuredEnvironment).user.id, legacy.authSubject);
  assert.equal(updateOwnerAuthToken({ ...legacy }, googleAccount, undefined, googleEnvironment).authSubject, undefined);
});

test("owner sessions resolve through persisted athlete access and carry every permitted scope", async () => {
  let lookupCount = 0;
  const resolver = createOwnerActorResolver({
    identities: {
      async findByAuthSubject(authSubject) {
        lookupCount += 1;
        assert.equal(authSubject, "github:59341274");
        return { userId: "user_owner", permittedAthleteIds: ["athlete_001", "athlete_002"] };
      },
    },
    readSession: async () => ({ user: { id: "github:59341274" } }),
    readConfiguration: () => ({ authSubject: "github:59341274" }),
    requestId: () => "request_owner_auth",
  });

  const actor = await resolver(new Request("https://racepredicitor.example/dashboard"));
  assert.deepEqual(actor, {
    userId: "user_owner",
    permittedAthleteIds: ["athlete_001", "athlete_002"],
    activeAthleteId: "athlete_001",
    requestId: "request_owner_auth",
    credentialKind: "session",
  });
  assert.equal(lookupCount, 1);
});

test("wrong or unprovisioned sessions fail closed without revealing athlete existence", async () => {
  let lookupCount = 0;
  const wrongSessionResolver = createOwnerActorResolver({
    identities: { findByAuthSubject: async () => { lookupCount += 1; return null; } },
    readSession: async () => ({ user: { id: "github:999" } }),
    readConfiguration: () => ({ authSubject: "github:59341274" }),
  });
  assert.equal(await wrongSessionResolver(new Request("https://racepredictor.example/dashboard")), null);
  assert.equal(lookupCount, 0);

  const missingAccessResolver = createOwnerActorResolver({
    identities: { findByAuthSubject: async () => null },
    readSession: async () => ({ user: { id: "github:59341274" } }),
    readConfiguration: () => ({ authSubject: "github:59341274" }),
  });
  assert.equal(await missingAccessResolver(new Request("https://racepredictor.example/dashboard")), null);
});

test("online-fixture browser auth is explicit and cannot synthesize a production actor", async () => {
  const names = ["NODE_ENV", "RACEPREDICTOR_CLOUD_MODE", "RACEPREDICTOR_DATA_SOURCE", "RACEPREDICTOR_E2E_OWNER_AUTH_ENABLED", "RACEPREDICTOR_OWNER_AUTH_CONFIGURED", "RACEPREDICTOR_OWNER_AUTH_SUBJECT"] as const;
  const previous = new Map(names.map((name) => [name, process.env[name]]));
  try {
    Reflect.set(process.env, "NODE_ENV", "test");
    delete process.env.RACEPREDICTOR_OWNER_AUTH_CONFIGURED;
    delete process.env.RACEPREDICTOR_OWNER_AUTH_SUBJECT;
    process.env.RACEPREDICTOR_CLOUD_MODE = "enabled";
    process.env.RACEPREDICTOR_DATA_SOURCE = "online-fixture";
    process.env.RACEPREDICTOR_E2E_OWNER_AUTH_ENABLED = "true";
    const testSession = await getServerAuth().getSessionStatus(new Request("http://localhost/api/v1/auth/session"));
    assert.equal(testSession.authenticated, true);
    assert.equal(testSession.actor?.credentialKind, "session");
    assert.equal(testSession.actor?.activeAthleteId, "racepredictor-e2e-athlete");

    Reflect.set(process.env, "NODE_ENV", "production");
    const productionSession = await getServerAuth().getSessionStatus(new Request("http://localhost/api/v1/auth/session"));
    assert.deepEqual(productionSession, { authenticated: false, actor: null, reason: "authentication_not_configured" });
  } finally {
    for (const name of names) {
      const value = previous.get(name);
      if (value === undefined) delete process.env[name];
      else Reflect.set(process.env, name, value);
    }
  }
});

test("production accepts only the real resolver while still rejecting a synthetic actor", async () => {
  const productionActor = {
    userId: "user_owner",
    permittedAthleteIds: ["athlete_001"],
    activeAthleteId: "athlete_001",
    requestId: "request_owner_auth",
    credentialKind: "session" as const,
  };
  const auth = createServerAuth({
    environment: readCloudEnvironment({ NODE_ENV: "production", RACEPREDICTOR_OWNER_AUTH_CONFIGURED: "true" }),
    productionActorResolver: async () => productionActor,
    syntheticActorResolver: async () => ({ ...productionActor, userId: "synthetic" }),
  });
  assert.deepEqual(await auth.requireActor(new Request("https://racepredictor.example/dashboard")), productionActor);
});

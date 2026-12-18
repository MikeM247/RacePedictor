import { assertServerRuntime } from "./server-runtime.ts";

assertServerRuntime("github-owner-configuration");

export type OwnerAuthEnvironmentSource = Readonly<Record<string, string | undefined>>;
export type OwnerAuthConfiguration = Readonly<{ authSubject: string }>;

export const googleOwnerIssuer = "https://accounts.google.com";
const githubSubjectPattern = /^github:[1-9][0-9]{0,19}$/u;
const oidcSubjectPattern = /^[\x21-\x7e]{1,255}$/u;

type OwnerAccount = {
  provider?: string | null;
  providerAccountId?: string | null;
  type?: string;
} | null | undefined;
type OwnerProfile = { iss?: unknown; sub?: unknown } | undefined;

export function readOwnerAuthConfiguration(
  source: OwnerAuthEnvironmentSource = process.env,
): OwnerAuthConfiguration | null {
  const required = [source.AUTH_SECRET, source.AUTH_GITHUB_ID, source.AUTH_GITHUB_SECRET];
  const authSubject = source.RACEPREDICTOR_OWNER_AUTH_SUBJECT?.trim();
  if (required.some((value) => !value?.trim()) || !authSubject) return null;
  if (!githubSubjectPattern.test(authSubject)) return null;
  return Object.freeze({ authSubject });
}

export function readGoogleOwnerConfiguration(source: OwnerAuthEnvironmentSource = process.env) {
  const owner = readOwnerAuthConfiguration(source);
  const clientId = source.AUTH_GOOGLE_ID?.trim();
  const clientSecret = source.AUTH_GOOGLE_SECRET?.trim();
  const subject = source.RACEPREDICTOR_OWNER_GOOGLE_SUBJECT;
  if (!owner || !clientId || !clientSecret || !subject || !oidcSubjectPattern.test(subject)) return null;

  // Keep Google JWTs distinct from legacy GitHub JWTs, including on a code rollback.
  // Bind them to both the current Google subject and the existing owner lookup key.
  return { clientId, clientSecret, subject, credential: `google:${subject}:${owner.authSubject}` };
}

export function githubSubjectFromAccount(account: OwnerAccount): string | null {
  if (account?.provider !== "github" || !/^[1-9][0-9]{0,19}$/u.test(account.providerAccountId ?? "")) {
    return null;
  }
  return `github:${account.providerAccountId}`;
}

function ownerCredentialFromAccount(
  account: OwnerAccount,
  profile: OwnerProfile,
  source: OwnerAuthEnvironmentSource = process.env,
): string | null {
  if (account?.provider === "google") {
    const google = readGoogleOwnerConfiguration(source);
    // Auth.js supplies ID token claims after handling the Google OIDC callback.
    if (google && account.type === "oidc" && profile?.iss === googleOwnerIssuer
      && profile.sub === google.subject && account.providerAccountId === google.subject) {
      return google.credential;
    }
    return null;
  }

  const githubSubject = githubSubjectFromAccount(account);
  return githubSubject === readOwnerAuthConfiguration(source)?.authSubject ? githubSubject : null;
}

export function isConfiguredOwnerAccount(
  account: OwnerAccount,
  profile: OwnerProfile,
  source: OwnerAuthEnvironmentSource = process.env,
) {
  return ownerCredentialFromAccount(account, profile, source) !== null;
}

function ownerSubjectFromCredential(credential: string | undefined, source: OwnerAuthEnvironmentSource) {
  const owner = readOwnerAuthConfiguration(source);
  if (!credential || !owner) return undefined;
  if (credential === owner.authSubject || credential === readGoogleOwnerConfiguration(source)?.credential) {
    return owner.authSubject;
  }
  return undefined;
}

export function updateOwnerAuthToken<T extends { authSubject?: string }>(
  token: T,
  account: OwnerAccount,
  profile: OwnerProfile,
  source: OwnerAuthEnvironmentSource = process.env,
): T {
  const credential = account ? ownerCredentialFromAccount(account, profile, source) : token.authSubject;
  if (credential && ownerSubjectFromCredential(credential, source)) token.authSubject = credential;
  else delete token.authSubject;
  return token;
}

export function projectOwnerSession<T extends { user?: unknown }>(
  session: T,
  token: Readonly<{ authSubject?: string }>,
  source: OwnerAuthEnvironmentSource = process.env,
): T {
  const user = session.user as { id?: string } | null | undefined;
  if (user) {
    user.id = ownerSubjectFromCredential(token.authSubject, source) ?? "";
  }
  return session;
}

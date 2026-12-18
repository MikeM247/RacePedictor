import NextAuth, { type NextAuthConfig } from "next-auth";
import GitHub from "next-auth/providers/github";
import Google from "next-auth/providers/google";
import {
  googleOwnerIssuer,
  isConfiguredOwnerAccount,
  projectOwnerSession,
  readGoogleOwnerConfiguration,
  updateOwnerAuthToken,
} from "./lib/server/github-owner-configuration.ts";

export const { handlers, auth, signIn, signOut } = NextAuth(() => {
  const google = readGoogleOwnerConfiguration();
  const providers: NextAuthConfig["providers"] = [GitHub({ authorization: { params: { scope: "read:user" } } })];
  if (google) {
    providers.push(Google({
      clientId: google.clientId,
      clientSecret: google.clientSecret,
      issuer: googleOwnerIssuer,
      checks: ["pkce", "state", "nonce"],
      authorization: { params: { scope: "openid" } },
    }));
  }

  return {
    providers,
    session: { strategy: "jwt", maxAge: 7 * 24 * 60 * 60 },
    pages: { signIn: "/login" },
    callbacks: {
      signIn({ account, profile }) {
        return isConfiguredOwnerAccount(account, profile);
      },
      jwt({ token, account, profile }) {
        return updateOwnerAuthToken(token, account, profile);
      },
      session({ session, token }) {
        return projectOwnerSession(session, token);
      },
    },
  };
});

import { betterAuth, type BetterAuthOptions } from "better-auth";
import { enqueueMail } from "../operations/mail.ts";
import { accountPath, maximumPasswordLength, minimumPasswordLength } from "./policy.ts";

export const authBasePath = "/api/auth";

export type AuthMailMessage = {
  eventKey: string;
  to: string;
  template: "verify-email" | "reset-password";
  data: { url: string };
};

export type AuthExecutionContext = Pick<ExecutionContext, "waitUntil">;

export type AuthMailTransport = (
  env: Env,
  ctx: AuthExecutionContext,
  message: AuthMailMessage,
) => Promise<void>;

type SendMail = (template: AuthMailMessage["template"], email: string, url: string) => Promise<void>;

function authOptions(env: Env, sendMail?: SendMail) {
  const origin = new URL(env.APP_ORIGIN).origin;

  return {
    appName: "ElFrontend Talento",
    database: env.DB,
    baseURL: origin,
    basePath: authBasePath,
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: [origin],
    telemetry: { enabled: false },
    logger: { disabled: true },
    advanced: {
      disableOriginCheck: false,
      database: { generateId: "uuid" },
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
    },
    rateLimit: { enabled: true, storage: "database" },
    user: {
      additionalFields: {
        status: { type: "string", defaultValue: "active", required: true, input: false },
      },
    },
    session: { cookieCache: { enabled: false } },
    account: { encryptOAuthTokens: true },
    verification: { storeIdentifier: "hashed" },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: minimumPasswordLength,
      maxPasswordLength: maximumPasswordLength,
      revokeSessionsOnPasswordReset: true,
      ...(sendMail && {
        sendResetPassword: ({ user, url }: { user: { email: string }; url: string }) =>
          sendMail("reset-password", user.email, url),
      }),
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      ...(sendMail && {
        sendVerificationEmail: ({ user, url }: { user: { email: string }; url: string }) =>
          sendMail("verify-email", user.email, url),
      }),
    },
    socialProviders: {
      google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET },
    },
    onAPIError: { errorURL: `${origin}${accountPath}?aviso=google` },
  } satisfies BetterAuthOptions;
}

export function isTrustedAuthOrigin(env: Env, request: Request): boolean {
  return request.headers.get("Origin") === new URL(env.APP_ORIGIN).origin;
}

export function createAuth(env: Env, ctx: AuthExecutionContext, sendMail: AuthMailTransport = enqueueMail) {
  return betterAuth(authOptions(env, (template, to, url) => sendMail(env, ctx, {
    eventKey: `${template}:${crypto.randomUUID()}`,
    to,
    template,
    data: { url },
  })));
}

export function readAuthSession(env: Env, headers: Headers) {
  return betterAuth(authOptions(env)).api.getSession({
    headers,
    query: { disableCookieCache: true, disableRefresh: true },
  });
}

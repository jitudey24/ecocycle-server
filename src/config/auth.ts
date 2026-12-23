import { betterAuth } from 'better-auth';
import { APIError } from 'better-auth/api';
import { mongodbAdapter } from 'better-auth/adapters/mongodb';
import { admin } from 'better-auth/plugins';
import { getDB, getMongoClient } from './db.js';
import { env } from './env.js';
import { ac, roles } from './permissions.js';

export const USER_ROLES = ['customer', 'operator', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

/**
 * Production frontend origin(s) that must always be allowed by CORS and
 * trusted by Better Auth, even when CLIENT_URL is missing or misconfigured
 * in the deployment environment (root cause of the production
 * "No 'Access-Control-Allow-Origin' header" error on /api/auth/sign-in/social).
 * These are public, non-secret URLs — never credentials.
 */
const KNOWN_CLIENT_ORIGINS: readonly string[] = [
  'https://ecocycle-client-two.vercel.app',
];

export const getTrustedOrigins = (): string[] => {
  const clientOrigins = env.CLIENT_URL.split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  return Array.from(
    new Set([
      ...clientOrigins,
      ...KNOWN_CLIENT_ORIGINS,
      ...(env.BETTER_AUTH_URL ? [env.BETTER_AUTH_URL] : []),
    ])
  );
};

/**
 * Detects a social (OAuth) sign-up so the create-user hook can skip the
 * phone requirement: Google and friends never return a phone number.
 *
 * Better Auth runs the hook with the currently executing endpoint context:
 * - `POST /sign-in/social` (id-token / native branch)
 * - `GET  /callback/:id` (the browser redirect back from the provider)
 */
type AuthHookContext = {
  path?: unknown;
  body?: unknown;
} | null;

const isSocialAuthContext = (context: AuthHookContext): boolean => {
  if (!context) {
    return false;
  }

  const path = typeof context.path === 'string' ? context.path : '';
  if (path === '/sign-in/social' || path.startsWith('/callback/')) {
    return true;
  }

  const body = context.body as { provider?: unknown } | undefined | null;
  return Boolean(body && typeof body.provider === 'string');
};

const createAuthInstance = () => {
  const db = getDB();
  const client = getMongoClient();
  const isHttps =
    env.NODE_ENV === 'production' ||
    env.BETTER_AUTH_URL.startsWith('https://');

  return betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    basePath: '/api/auth',
    trustedOrigins: getTrustedOrigins(),
    database: mongodbAdapter(db, { client }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
    },

    // Social sign-in / sign-up (Google). Without this block Better Auth has no
    // `google` provider and POST /api/auth/sign-in/social answers 404
    // "Provider not found".
    socialProviders: {
      google: {
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
        // Default scopes (email, profile, openid) are enough: Google returns
        // email_verified, which Better Auth maps to user.emailVerified.
      },
    },

    session: {
      // 7 days session lifetime, refreshed daily on active requests
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
    },
    user: {
      additionalFields: {
        phone: {
          type: 'string',
          // NOT required here: Better Auth validates `required` fields while
          // parsing the incoming user data, before any database hook runs, and
          // Google profiles carry no phone number - that would break every
          // Google sign-up with 400 "phone is required". Email/password
          // sign-ups still require a phone: see the database hook below.
          required: false,
          input: true,
        },
      },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user, context) => {
            const trimmedName =
              typeof user.name === 'string' ? user.name.trim() : '';
            if (trimmedName.length < 2 || trimmedName.length > 80) {
              throw new APIError('BAD_REQUEST', {
                message: 'Full name must be between 2 and 80 characters.',
              });
            }

            const rawPhone = (user as { phone?: unknown }).phone;
            const trimmedPhone =
              typeof rawPhone === 'string' ? rawPhone.trim() : '';

            // Social providers (Google, ...) never send a phone number, so the
            // phone requirement only applies to email/password and admin
            // sign-ups, which keep the previous validation unchanged.
            const isSocialSignUp = isSocialAuthContext(context);
            const digits = trimmedPhone.replace(/\D/g, '').length;
            if (
              !isSocialSignUp &&
              (!/^[0-9+\-\s()]{6,20}$/.test(trimmedPhone) ||
                digits < 7 ||
                digits > 15)
            ) {
              throw new APIError('BAD_REQUEST', {
                message: 'Please enter a valid phone number (7–15 digits).',
              });
            }

            return {
              data: {
                ...user,
                name: trimmedName,
                phone: trimmedPhone,
              },
            };
          },
        },
      },
    },
    plugins: [
      admin({
        ac,
        roles,
        // Public sign-ups always receive the customer role.
        // The admin plugin keeps `role` server-owned (input: false).
        defaultRole: 'customer',
        adminRoles: ['admin'],
      }),
    ],
    advanced: {
      useSecureCookies: isHttps,
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: isHttps ? 'none' : 'lax',
        secure: isHttps,
      },
      ipAddress: {
        // Per-IP rate limiting: Vercel injects a sanitized single-value
        // client IP (x-vercel-forwarded-for / x-real-ip); walk those before
        // the standard forwarded header so a multi-hop x-forwarded-for chain
        // cannot fall back to one shared rate-limit bucket for all users.
        ipAddressHeaders: [
          'x-vercel-forwarded-for',
          'x-real-ip',
          'x-forwarded-for',
        ],
      },
    },
  });
};

type AuthInstance = ReturnType<typeof createAuthInstance>;

let authInstance: AuthInstance | null = null;

export const initAuth = (): AuthInstance => {
  if (!authInstance) {
    authInstance = createAuthInstance();
  }
  return authInstance;
};

export const getAuth = (): AuthInstance => {
  if (!authInstance) {
    throw new Error('Auth not initialized. Call initAuth() after connectDB().');
  }
  return authInstance;
};

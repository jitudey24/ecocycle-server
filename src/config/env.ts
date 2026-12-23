import dotenv from 'dotenv';

dotenv.config();

interface EnvConfig {
  PORT: number;
  NODE_ENV: string;
  MONGODB_URI: string;
  DB_NAME: string;
  CLIENT_URL: string;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  ADMIN_SETUP_TOKEN: string;
  IMGBB_API_KEY: string;
  STRIPE_SECRET_KEY: string;
  STRIPE_PUBLISHABLE_KEY: string;
  STRIPE_WEBHOOK_SECRET: string;
  STRIPE_CURRENCY: string;
  GEMINI_API_KEY: string;
}

const getEnvVar = (key: string, defaultValue?: string): string => {
  const value = process.env[key] ?? defaultValue;
  if (value === undefined || value.trim() === '') {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
};

export const env: EnvConfig = {
  PORT: Number(process.env.PORT ?? 5000),
  // Vercel does not set NODE_ENV for serverless functions at runtime; default
  // to production there so error responses never expose stack traces and
  // secure cookie flags stay enabled. Local development is unchanged.
  NODE_ENV:
    process.env.NODE_ENV ?? (process.env.VERCEL ? 'production' : 'development'),
  MONGODB_URI: getEnvVar('MONGODB_URI'),
  DB_NAME: process.env.DB_NAME ?? 'smart_garbage_management',
  CLIENT_URL: (process.env.CLIENT_URL ?? 'http://localhost:3000')
    .trim()
    .replace(/\/+$/, ''),
  BETTER_AUTH_SECRET: getEnvVar('BETTER_AUTH_SECRET'),
  BETTER_AUTH_URL: (process.env.BETTER_AUTH_URL ?? 'http://localhost:5000')
    .trim()
    .replace(/\/+$/, ''),
  // Google OAuth (Better Auth socialProviders.google) - required so the
  // /api/auth/sign-in/social endpoint always has a registered provider.
  GOOGLE_CLIENT_ID: getEnvVar('GOOGLE_CLIENT_ID'),
  GOOGLE_CLIENT_SECRET: getEnvVar('GOOGLE_CLIENT_SECRET'),
  ADMIN_SETUP_TOKEN: getEnvVar('ADMIN_SETUP_TOKEN'),
  IMGBB_API_KEY: getEnvVar('IMGBB_API_KEY'),
  STRIPE_SECRET_KEY: getEnvVar('STRIPE_SECRET_KEY'),
  STRIPE_PUBLISHABLE_KEY: process.env.STRIPE_PUBLISHABLE_KEY ?? '',
  STRIPE_WEBHOOK_SECRET: getEnvVar('STRIPE_WEBHOOK_SECRET'),
  STRIPE_CURRENCY: (process.env.STRIPE_CURRENCY ?? 'usd').trim().toLowerCase(),
  GEMINI_API_KEY: (process.env.GEMINI_API_KEY ?? '').trim(),
};

import { toNodeHandler } from 'better-auth/node';
import cors from 'cors';
import express, { NextFunction, Request, Response } from 'express';
import { getAuth, getTrustedOrigins, initAuth } from './config/auth.js';
import { closeDB, connectDB } from './config/db.js';
import { env } from './config/env.js';
import { ensureDatabaseIndexes } from './config/indexes.js';
import { errorHandler } from './middlewares/error.middleware.js';
import { notFoundHandler } from './middlewares/not-found.middleware.js';
import { stripeWebhookHandler } from './modules/payments/payment.controller.js';
import apiRoutes from './routes/index.js';
import { ApiError } from './utils/ApiError.js';

const app = express();
app.set('trust proxy', 1);

let initPromise: Promise<void> | null = null;

const ensureAppInitialized = async (): Promise<void> => {
  if (!initPromise) {
    initPromise = (async () => {
      await connectDB();
      await ensureDatabaseIndexes();
      initAuth();
    })().catch((error) => {
      initPromise = null;
      throw error;
    });
  }
  await initPromise;
};

/**
 * Exact-match check against the trusted-origin allowlist built by
 * getTrustedOrigins() (CLIENT_URL + known production origins +
 * BETTER_AUTH_URL). Evaluated per request so the allowlist always reflects
 * the current configuration; trailing slashes are normalized so both
 * `https://app.example` and `https://app.example/` match. Never a wildcard.
 */
const isTrustedOrigin = (origin: string): boolean => {
  const normalized = origin.trim().replace(/\/+$/, '');
  return new Set(getTrustedOrigins()).has(normalized);
};

if (process.env.VERCEL && !env.CLIENT_URL.startsWith('https://')) {
  console.warn(
    '[Env] CLIENT_URL is not set to the production frontend origin. CORS and ' +
      'Better Auth trustedOrigins stay correct via KNOWN_CLIENT_ORIGINS, but ' +
      'Stripe checkout redirect URLs will point at localhost — set CLIENT_URL ' +
      'in the deployment environment.'
  );
}

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) {
        callback(null, true);
        return;
      }
      // Exact match against the trusted-origin allowlist. Untrusted origins
      // are denied WITHOUT CORS headers (callback(null, false)) instead of
      // throwing, which previously produced a 500 that leaked the stack
      // trace and still left the browser with the same missing-header error.
      callback(null, isTrustedOrigin(origin));
    },
    credentials: true,
    methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
    // Cache preflight results for 24h so browsers stop re-sending OPTIONS.
    maxAge: 86400,
  })
);

// CSRF guard for the cookie-authenticated /api/v1 routes. Better Auth
// session cookies are SameSite=None (required for the cross-origin
// frontend), so browsers attach them to cross-site "simple" requests that
// never trigger an OPTIONS preflight. Unsafe methods from an untrusted
// Origin are therefore rejected before any handler runs — the same
// trustedOrigins rule Better Auth already enforces on its own routes.
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
app.use((req, _res, next) => {
  const origin = req.headers.origin;
  if (origin && !SAFE_METHODS.has(req.method) && !isTrustedOrigin(origin)) {
    next(new ApiError(403, `Origin ${origin} is not allowed.`));
    return;
  }
  next();
});

app.get('/', (_req, res) => {
  res.status(200).json({
    success: true,
    message: 'Smart Garbage Management API is running!',
  });
});

app.use(async (_req: Request, _res: Response, next: NextFunction) => {
  try {
    await ensureAppInitialized();
    next();
  } catch (error) {
    next(error);
  }
});

// Mount Better Auth before body parsers (required by Better Auth).
// The handler's promise must never be silently dropped: if Better Auth
// throws an unexpected error (DB hiccup, malformed cookie, ...), the old
// `void` discarded the rejection and the request was never answered — the
// browser waited forever on /api/auth/* (e.g. get-session or the OAuth
// callback), which shows up as a frontend spinner that never finishes.
// Answer with a plain 500 instead so every auth call settles.
app.all('/api/auth/*splat', (req, res) => {
  void toNodeHandler(getAuth())(req, res).catch((error: unknown) => {
    console.error('[Auth] Better Auth handler failed:', error);
    if (res.headersSent || res.writableEnded) {
      return;
    }
    res.statusCode = 500;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.end(
      JSON.stringify({
        success: false,
        message: 'Authentication request failed. Please try again.',
      })
    );
  });
});

// Stripe webhook requires the raw unparsed request Buffer to verify Stripe-Signature.
app.post(
  '/api/v1/payments/webhook',
  express.raw({ type: 'application/json' }),
  stripeWebhookHandler
);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use('/api/v1', apiRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

const startServer = async (): Promise<void> => {
  try {
    await ensureAppInitialized();

    const server = app.listen(env.PORT, () => {
      console.log(
        `EcoCycle API server running on http://localhost:${env.PORT} (${env.NODE_ENV})`
      );
    });

    const shutdown = async (signal: string): Promise<void> => {
      console.log(`Received ${signal}. Shutting down gracefully...`);
      server.close(async () => {
        await closeDB();
        process.exit(0);
      });
    };

    process.on('SIGINT', () => void shutdown('SIGINT'));
    process.on('SIGTERM', () => void shutdown('SIGTERM'));
  } catch (error) {
    console.error('Failed to start EcoCycle API server:', error);
    process.exit(1);
  }
};

if (!process.env.VERCEL) {
  void startServer();
}

export default app;

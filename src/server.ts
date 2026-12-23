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

app.get('/', (_req, res) => {
  res.status(200).json({
    success: true,
    message: 'Smart Garbage Management API is running!',
  });
});

const allowedOrigins = new Set(getTrustedOrigins());

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) {
        callback(null, true);
        return;
      }
      const normalized = origin.trim().replace(/\/+$/, '');
      if (allowedOrigins.has(normalized)) {
        callback(null, true);
        return;
      }
      callback(new Error(`Origin ${origin} is not allowed by CORS.`));
    },
    credentials: true,
    methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
  })
);

app.use(async (_req: Request, _res: Response, next: NextFunction) => {
  try {
    await ensureAppInitialized();
    next();
  } catch (error) {
    next(error);
  }
});

// Mount Better Auth before body parsers (required by Better Auth).
app.all('/api/auth/*splat', (req, res) => {
  void toNodeHandler(getAuth())(req, res);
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

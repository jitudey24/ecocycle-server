import { timingSafeEqual } from 'node:crypto';
import { NextFunction, Request, Response, Router } from 'express';
import { getAuth } from '../config/auth.js';
import { getDB } from '../config/db.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { toApiError } from '../utils/authError.js';

const router = Router();

const isValidSetupToken = (token: unknown): boolean => {
  if (typeof token !== 'string') {
    return false;
  }
  const provided = Buffer.from(token);
  const expected = Buffer.from(env.ADMIN_SETUP_TOKEN);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
};

/**
 * One-time initial admin setup.
 * Requires the secret setup token and only works while no admin exists.
 */
router.post(
  '/setup-admin',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!isValidSetupToken(req.header('x-admin-setup-token'))) {
        throw new ApiError(401, 'Invalid admin setup token.');
      }

      const existingAdmin = await getDB()
        .collection('user')
        .findOne({ role: 'admin' });

      if (existingAdmin) {
        throw new ApiError(409, 'Admin setup has already been completed.');
      }

      const { name, email, password, phone } = req.body as Record<string, unknown>;
      if (
        typeof name !== 'string' ||
        !name.trim() ||
        typeof email !== 'string' ||
        !email.trim() ||
        typeof password !== 'string' ||
        !password ||
        typeof phone !== 'string' ||
        !phone.trim()
      ) {
        throw new ApiError(400, 'Name, email, password, and phone are required.');
      }

      const result = await getAuth().api.createUser({
        body: {
          name: name.trim(),
          email: email.trim().toLowerCase(),
          password,
          role: 'admin',
          data: { phone: phone.trim() },
        },
      });

      res.status(201).json({
        success: true,
        message: 'Initial admin account created.',
        data: {
          user: {
            id: result.user.id,
            name: result.user.name,
            email: result.user.email,
            role: result.user.role,
          },
        },
      });
    } catch (error) {
      next(toApiError(error, 'Unable to set up the initial admin.'));
    }
  }
);

export default router;

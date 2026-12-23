import { NextFunction, Request, Response } from 'express';
import { UserRole } from '../config/auth.js';
import { ApiError } from '../utils/ApiError.js';
import { AuthenticatedRequest } from './auth.middleware.js';

export const requireRole = (...roles: UserRole[]) => {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const user = (req as Partial<AuthenticatedRequest>).user;

    if (!user) {
      next(new ApiError(401, 'Authentication required.'));
      return;
    }

    if (!roles.includes(user.role)) {
      next(new ApiError(403, 'You do not have permission to perform this action.'));
      return;
    }

    next();
  };
};

import { NextFunction, Request, Response } from 'express';
import { AuthenticatedRequest } from '../../middlewares/auth.middleware.js';
import { ApiError } from '../../utils/ApiError.js';
import { ApiResponse } from '../../utils/ApiResponse.js';
import {
  getUnreadNotificationCount,
  listUserNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from './notification.service.js';

const parsePositiveInt = (
  raw: unknown,
  fallback: number,
  field: string
): number => {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new ApiError(400, `Query parameter "${field}" must be a positive integer.`);
  }
  return parsed;
};

export const listMyNotificationsHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { user } = req as AuthenticatedRequest;
    const page = parsePositiveInt(req.query.page, 1, 'page');
    const limit = Math.min(50, parsePositiveInt(req.query.limit, 10, 'limit'));
    const unreadOnly = req.query.unreadOnly === 'true';

    const result = await listUserNotifications(user.id, {
      page,
      limit,
      unreadOnly,
    });

    res
      .status(200)
      .json(
        new ApiResponse(200, result, 'Notifications retrieved successfully.')
      );
  } catch (error) {
    next(error);
  }
};

export const getUnreadNotificationCountHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { user } = req as AuthenticatedRequest;
    const unreadCount = await getUnreadNotificationCount(user.id);

    res
      .status(200)
      .json(
        new ApiResponse(
          200,
          { unreadCount },
          'Unread notification count retrieved successfully.'
        )
      );
  } catch (error) {
    next(error);
  }
};

export const markNotificationReadHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { user } = req as AuthenticatedRequest;
    const notification = await markNotificationRead(
      user.id,
      String(req.params.id)
    );

    res
      .status(200)
      .json(
        new ApiResponse(200, { notification }, 'Notification marked as read.')
      );
  } catch (error) {
    next(error);
  }
};

export const markAllNotificationsReadHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { user } = req as AuthenticatedRequest;
    const result = await markAllNotificationsRead(user.id);

    res
      .status(200)
      .json(
        new ApiResponse(200, result, 'All notifications marked as read.')
      );
  } catch (error) {
    next(error);
  }
};

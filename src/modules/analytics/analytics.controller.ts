import { NextFunction, Request, Response } from 'express';
import { AuthenticatedRequest } from '../../middlewares/auth.middleware.js';
import { ApiResponse } from '../../utils/ApiResponse.js';
import {
  getAdminDashboardAnalytics,
  getCustomerDashboardAnalytics,
  getOperatorDashboardAnalytics,
} from './analytics.service.js';

export const getAdminAnalyticsHandler = async (
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const analytics = await getAdminDashboardAnalytics();
    res
      .status(200)
      .json(
        new ApiResponse(
          200,
          analytics,
          'Admin analytics retrieved successfully.'
        )
      );
  } catch (error) {
    next(error);
  }
};

export const getOperatorAnalyticsHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { user } = req as AuthenticatedRequest;
    const analytics = await getOperatorDashboardAnalytics(user.id);
    res
      .status(200)
      .json(
        new ApiResponse(
          200,
          analytics,
          'Operator analytics retrieved successfully.'
        )
      );
  } catch (error) {
    next(error);
  }
};

export const getCustomerAnalyticsHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { user } = req as AuthenticatedRequest;
    const analytics = await getCustomerDashboardAnalytics(user.id);
    res
      .status(200)
      .json(
        new ApiResponse(
          200,
          analytics,
          'Customer analytics retrieved successfully.'
        )
      );
  } catch (error) {
    next(error);
  }
};

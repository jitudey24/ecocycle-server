import { NextFunction, Request, Response } from 'express';
import { AuthenticatedRequest } from '../../middlewares/auth.middleware.js';
import { ApiResponse } from '../../utils/ApiResponse.js';
import * as recyclingService from './recycling.service.js';
import {
  validateOperatorRecyclingQuery,
  validateProcessCategoryRecyclingBody,
} from './recycling.validation.js';

export const listActiveRecyclingCentersHandler = async (
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const centers = await recyclingService.listActiveRecyclingCenters();
    res
      .status(200)
      .json(
        new ApiResponse(
          200,
          { centers },
          'Active recycling centers retrieved successfully.'
        )
      );
  } catch (error) {
    next(error);
  }
};

export const listOperatorRecyclingRequestsHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { user } = req as AuthenticatedRequest;
    const query = validateOperatorRecyclingQuery(
      (req.query ?? {}) as Record<string, unknown>
    );
    const result = await recyclingService.listOperatorRecyclingRequests(
      user.id,
      query
    );

    res
      .status(200)
      .json(
        new ApiResponse(
          200,
          result,
          'Paid recycling requests retrieved successfully.'
        )
      );
  } catch (error) {
    next(error);
  }
};

export const getOperatorRecyclingDetailHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { user } = req as AuthenticatedRequest;
    const detail = await recyclingService.getOperatorRecyclingDetail(
      user.id,
      String(req.params.requestId)
    );

    res
      .status(200)
      .json(
        new ApiResponse(
          200,
          detail,
          'Recycling details retrieved successfully.'
        )
      );
  } catch (error) {
    next(error);
  }
};

export const processOperatorCategoryRecyclingHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { user } = req as AuthenticatedRequest;
    const input = validateProcessCategoryRecyclingBody(
      (req.body ?? {}) as Record<string, unknown>
    );
    const detail = await recyclingService.processOperatorCategoryRecycling(
      user,
      String(req.params.requestId),
      String(req.params.categoryId),
      input
    );

    res
      .status(200)
      .json(
        new ApiResponse(
          200,
          detail,
          'Category recycling record saved successfully.'
        )
      );
  } catch (error) {
    next(error);
  }
};

export const completeOperatorRecyclingRequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { user } = req as AuthenticatedRequest;
    const detail = await recyclingService.completeOperatorRecyclingRequest(
      user,
      String(req.params.requestId)
    );

    res
      .status(200)
      .json(
        new ApiResponse(
          200,
          detail,
          'Collection request marked as COMPLETED.'
        )
      );
  } catch (error) {
    next(error);
  }
};

export const listAdminRecyclingRecordsHandler = async (
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const records = await recyclingService.listAdminRecyclingRecords();
    res
      .status(200)
      .json(
        new ApiResponse(
          200,
          { records },
          'Recycling records retrieved successfully.'
        )
      );
  } catch (error) {
    next(error);
  }
};

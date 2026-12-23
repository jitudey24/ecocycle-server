import { NextFunction, Request, Response } from 'express';
import { ApiResponse } from '../../utils/ApiResponse.js';
import * as recyclingCenterService from './recycling-center.service.js';
import {
  validateAdminRecyclingCentersQuery,
  validateCreateRecyclingCenter,
  validateRecyclingCenterStatus,
  validateUpdateRecyclingCenter,
} from './recycling-center.validation.js';

export const listAdminRecyclingCentersHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const query = validateAdminRecyclingCentersQuery(
      (req.query ?? {}) as Record<string, unknown>
    );
    const result =
      await recyclingCenterService.listAdminRecyclingCenters(query);

    res
      .status(200)
      .json(
        new ApiResponse(
          200,
          result,
          'Recycling centers retrieved successfully.'
        )
      );
  } catch (error) {
    next(error);
  }
};

export const listActiveRecyclingCentersHandler = async (
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const centers = await recyclingCenterService.listActiveRecyclingCenters();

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

export const getRecyclingCenterByIdHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const center = await recyclingCenterService.getRecyclingCenterById(
      String(req.params.id)
    );

    res
      .status(200)
      .json(
        new ApiResponse(
          200,
          { center },
          'Recycling center details retrieved successfully.'
        )
      );
  } catch (error) {
    next(error);
  }
};

export const createRecyclingCenterHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const input = validateCreateRecyclingCenter(
      (req.body ?? {}) as Record<string, unknown>
    );
    const center = await recyclingCenterService.createRecyclingCenter(input);

    res
      .status(201)
      .json(
        new ApiResponse(
          201,
          { center },
          'Recycling center created successfully.'
        )
      );
  } catch (error) {
    next(error);
  }
};

export const updateRecyclingCenterHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const input = validateUpdateRecyclingCenter(
      (req.body ?? {}) as Record<string, unknown>
    );
    const center = await recyclingCenterService.updateRecyclingCenter(
      String(req.params.id),
      input
    );

    res
      .status(200)
      .json(
        new ApiResponse(
          200,
          { center },
          'Recycling center updated successfully.'
        )
      );
  } catch (error) {
    next(error);
  }
};

export const updateRecyclingCenterStatusHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const status = validateRecyclingCenterStatus(
      (req.body ?? {}) as Record<string, unknown>
    );
    const center = await recyclingCenterService.updateRecyclingCenterStatus(
      String(req.params.id),
      status
    );

    res
      .status(200)
      .json(
        new ApiResponse(
          200,
          { center },
          `Recycling center ${
            status === 'active' ? 'activated' : 'deactivated'
          } successfully.`
        )
      );
  } catch (error) {
    next(error);
  }
};

export const deleteRecyclingCenterHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const result = await recyclingCenterService.deleteRecyclingCenter(
      String(req.params.id)
    );

    res
      .status(200)
      .json(
        new ApiResponse(
          200,
          result,
          'Recycling center permanently deleted successfully.'
        )
      );
  } catch (error) {
    next(error);
  }
};

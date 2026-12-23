import { NextFunction, Request, Response } from 'express';
import { ApiResponse } from '../../utils/ApiResponse.js';
import * as areaService from './area.service.js';
import {
  validateAdminAreasQuery,
  validateAreaStatus,
  validateCreateArea,
  validateUpdateArea,
} from './area.validation.js';

export const listAdminAreasHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const query = validateAdminAreasQuery(
      (req.query ?? {}) as Record<string, unknown>
    );
    const result = await areaService.listAdminAreas(query);

    res
      .status(200)
      .json(
        new ApiResponse(200, result, 'Service areas retrieved successfully.')
      );
  } catch (error) {
    next(error);
  }
};

export const listActiveAreasHandler = async (
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const areas = await areaService.listActiveAreas();

    res
      .status(200)
      .json(
        new ApiResponse(
          200,
          { areas },
          'Active service areas retrieved successfully.'
        )
      );
  } catch (error) {
    next(error);
  }
};

export const getAreaByIdHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const area = await areaService.getAreaById(String(req.params.id));

    res
      .status(200)
      .json(
        new ApiResponse(200, { area }, 'Service area retrieved successfully.')
      );
  } catch (error) {
    next(error);
  }
};

export const createAreaHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const input = validateCreateArea(
      (req.body ?? {}) as Record<string, unknown>
    );
    const area = await areaService.createArea(input);

    res
      .status(201)
      .json(new ApiResponse(201, { area }, 'Service area created successfully.'));
  } catch (error) {
    next(error);
  }
};

export const updateAreaHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const input = validateUpdateArea(
      (req.body ?? {}) as Record<string, unknown>
    );
    const area = await areaService.updateArea(String(req.params.id), input);

    res
      .status(200)
      .json(new ApiResponse(200, { area }, 'Service area updated successfully.'));
  } catch (error) {
    next(error);
  }
};

export const updateAreaStatusHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const status = validateAreaStatus(
      (req.body ?? {}) as Record<string, unknown>
    );
    const area = await areaService.updateAreaStatus(
      String(req.params.id),
      status
    );

    res
      .status(200)
      .json(
        new ApiResponse(
          200,
          { area },
          `Service area ${status === 'active' ? 'activated' : 'deactivated'}.`
        )
      );
  } catch (error) {
    next(error);
  }
};

export const deleteAreaHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const result = await areaService.deleteArea(String(req.params.id));

    res
      .status(200)
      .json(
        new ApiResponse(200, result, 'Service area permanently deleted.')
      );
  } catch (error) {
    next(error);
  }
};

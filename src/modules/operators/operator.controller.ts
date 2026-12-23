import { NextFunction, Request, Response } from 'express';
import { ApiResponse } from '../../utils/ApiResponse.js';
import * as operatorService from './operator.service.js';
import {
  validateAdminOperatorsQuery,
  validateCreateOperator,
  validateOperatorStatus,
  validateUpdateOperator,
} from './operator.validation.js';

export const listOperatorsHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const query = validateAdminOperatorsQuery(
      (req.query ?? {}) as Record<string, unknown>
    );
    const result = await operatorService.listOperators(query);

    res
      .status(200)
      .json(
        new ApiResponse(200, result, 'Operators retrieved successfully.')
      );
  } catch (error) {
    next(error);
  }
};

export const listOperatorOptionsHandler = async (
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const operators = await operatorService.listActiveOperatorOptions();

    res
      .status(200)
      .json(
        new ApiResponse(
          200,
          { operators },
          'Active operator options retrieved successfully.'
        )
      );
  } catch (error) {
    next(error);
  }
};

export const getOperatorByIdHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const operator = await operatorService.getOperatorById(
      String(req.params.id)
    );

    res
      .status(200)
      .json(
        new ApiResponse(200, { operator }, 'Operator details retrieved.')
      );
  } catch (error) {
    next(error);
  }
};

export const createOperatorHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const input = validateCreateOperator(
      (req.body ?? {}) as Record<string, unknown>
    );
    const operator = await operatorService.createOperator(input, req.headers);

    res
      .status(201)
      .json(
        new ApiResponse(201, { operator }, 'Operator account created.')
      );
  } catch (error) {
    next(error);
  }
};

export const updateOperatorHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const input = validateUpdateOperator(
      (req.body ?? {}) as Record<string, unknown>
    );
    const operator = await operatorService.updateOperator(
      String(req.params.id),
      input
    );

    res
      .status(200)
      .json(
        new ApiResponse(200, { operator }, 'Operator account updated.')
      );
  } catch (error) {
    next(error);
  }
};

export const updateOperatorStatusHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const status = validateOperatorStatus(
      (req.body ?? {}) as Record<string, unknown>
    );
    const operator = await operatorService.updateOperatorStatus(
      String(req.params.id),
      status,
      req.headers
    );

    res
      .status(200)
      .json(
        new ApiResponse(
          200,
          { operator },
          `Operator account ${status === 'active' ? 'activated' : 'deactivated'}.`
        )
      );
  } catch (error) {
    next(error);
  }
};

export const deleteOperatorHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const result = await operatorService.deleteOperator(
      String(req.params.id),
      req.headers
    );

    res
      .status(200)
      .json(
        new ApiResponse(200, result, 'Operator account permanently deleted.')
      );
  } catch (error) {
    next(error);
  }
};

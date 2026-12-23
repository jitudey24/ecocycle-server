import { NextFunction, Request, Response } from 'express';
import { AuthenticatedRequest } from '../../middlewares/auth.middleware.js';
import { ApiResponse } from '../../utils/ApiResponse.js';
import { getMyProfile, updateMyProfile } from './user.service.js';
import { validateUpdateProfile } from './user.validation.js';

export const getMyProfileHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const authReq = req as AuthenticatedRequest;
    const profile = await getMyProfile(authReq.user.id);
    res
      .status(200)
      .json(new ApiResponse(200, { profile }, 'Profile retrieved successfully.'));
  } catch (error) {
    next(error);
  }
};

export const updateMyProfileHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const authReq = req as AuthenticatedRequest;
    const validatedInput = validateUpdateProfile(req.body, authReq.user.role);
    const profile = await updateMyProfile(
      authReq.user.id,
      authReq.user.role,
      validatedInput
    );

    res
      .status(200)
      .json(new ApiResponse(200, { profile }, 'Profile updated successfully.'));
  } catch (error) {
    next(error);
  }
};

import { NextFunction, Request, Response, Router } from 'express';
import { requireAuth } from '../middlewares/auth.middleware.js';
import { requireRole } from '../middlewares/role.middleware.js';
import { uploadCategoryImage } from '../middlewares/upload.middleware.js';
import { adminAnalyticsRoutes } from '../modules/analytics/analytics.route.js';
import { areaAdminRoutes } from '../modules/areas/area.route.js';
import { categoryAdminRoutes } from '../modules/categories/category.route.js';
import { operatorAdminRoutes } from '../modules/operators/operator.route.js';
import { paymentAdminRoutes } from '../modules/payments/payment.route.js';
import { pickupRequestAdminRoutes } from '../modules/pickup-requests/pickup-request.route.js';
import { recyclingCenterAdminRoutes } from '../modules/recycling-centers/recycling-center.route.js';
import { recyclingAdminRoutes } from '../modules/recycling/recycling.route.js';
import { ApiError } from '../utils/ApiError.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { uploadImageToImgBB } from '../utils/imgbb.js';

const router = Router();

router.post(
  '/uploads/image',
  requireAuth,
  requireRole('admin'),
  uploadCategoryImage,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.file) {
        throw new ApiError(400, 'Please select an image file to upload.');
      }

      const imageUrl = await uploadImageToImgBB(
        req.file.buffer,
        req.file.originalname,
        req.file.mimetype
      );

      res
        .status(201)
        .json(
          new ApiResponse(201, { imageUrl }, 'Image uploaded successfully.')
        );
    } catch (error) {
      next(error);
    }
  }
);

router.use('/analytics', requireAuth, requireRole('admin'), adminAnalyticsRoutes);
router.use('/areas', requireAuth, requireRole('admin'), areaAdminRoutes);
router.use('/categories', requireAuth, requireRole('admin'), categoryAdminRoutes);
router.use('/operators', requireAuth, requireRole('admin'), operatorAdminRoutes);
router.use('/payments', requireAuth, requireRole('admin'), paymentAdminRoutes);
router.use('/requests', requireAuth, requireRole('admin'), pickupRequestAdminRoutes);
router.use('/recycling', requireAuth, requireRole('admin'), recyclingAdminRoutes);
router.use(
  '/recycling-centers',
  requireAuth,
  requireRole('admin'),
  recyclingCenterAdminRoutes
);

export default router;

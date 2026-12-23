import { NextFunction, Request, Response, Router } from 'express';
import { getDB } from '../config/db.js';
import { requireAuth } from '../middlewares/auth.middleware.js';
import { requireRole } from '../middlewares/role.middleware.js';
import { uploadCategoryImage } from '../middlewares/upload.middleware.js';
import {
  customerAnalyticsRoutes,
  operatorAnalyticsRoutes,
} from '../modules/analytics/analytics.route.js';
import { areaPublicRoutes } from '../modules/areas/area.route.js';
import { categoryPublicRoutes } from '../modules/categories/category.route.js';
import { recyclingCenterActiveRoutes } from '../modules/recycling-centers/recycling-center.route.js';
import { notificationRoutes } from '../modules/notifications/notification.route.js';
import { paymentCustomerRoutes } from '../modules/payments/payment.route.js';
import {
  pickupRequestCustomerRoutes,
  pickupRequestOperatorRoutes,
} from '../modules/pickup-requests/pickup-request.route.js';
import { recyclingOperatorRoutes } from '../modules/recycling/recycling.route.js';
import { aiRoutes } from '../modules/ai/ai.route.js';
import { userProfileRoutes } from '../modules/users/user.route.js';
import { ApiError } from '../utils/ApiError.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { uploadImageToImgBB } from '../utils/imgbb.js';
import adminRoutes from './admin.routes.js';
import authRoutes from './auth.routes.js';

const router = Router();

router.use('/auth', authRoutes);
router.use('/admin', adminRoutes);
router.use('/areas', areaPublicRoutes);
router.use('/categories', categoryPublicRoutes);
router.use('/recycling-centers', requireAuth, recyclingCenterActiveRoutes);
router.post(
  '/uploads/image',
  requireAuth,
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
        .json(new ApiResponse(201, { imageUrl }, 'Image uploaded successfully.'));
    } catch (error) {
      next(error);
    }
  }
);
router.use(
  '/profile',
  requireAuth,
  requireRole('customer', 'operator', 'admin'),
  userProfileRoutes
);
router.use(
  '/notifications',
  requireAuth,
  notificationRoutes
);
router.use(
  '/pickup-requests',
  requireAuth,
  requireRole('customer'),
  pickupRequestCustomerRoutes
);
router.use(
  '/operator/requests',
  requireAuth,
  requireRole('operator'),
  pickupRequestOperatorRoutes
);
router.use(
  '/operator/recycling',
  requireAuth,
  requireRole('operator'),
  recyclingOperatorRoutes
);
router.use(
  '/operator/analytics',
  requireAuth,
  requireRole('operator'),
  operatorAnalyticsRoutes
);
router.use(
  '/customer/analytics',
  requireAuth,
  requireRole('customer'),
  customerAnalyticsRoutes
);
router.use(
  '/payments',
  requireAuth,
  requireRole('customer'),
  paymentCustomerRoutes
);
router.use(
  '/ai',
  requireAuth,
  requireRole('customer', 'operator', 'admin'),
  aiRoutes
);

router.get('/', (_req: Request, res: Response) => {
  res.status(200).json({
    success: true,
    message: 'Welcome to EcoCycle API v1',
    endpoints: {
      health: '/api/v1/health',
    },
  });
});

router.get('/health', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const db = getDB();
    await db.command({ ping: 1 });

    res.status(200).json({
      success: true,
      message: 'EcoCycle API is healthy',
      database: 'connected',
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    next(error);
  }
});

export default router;

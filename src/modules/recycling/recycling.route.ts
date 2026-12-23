import { Router } from 'express';
import {
  completeOperatorRecyclingRequestHandler,
  getOperatorRecyclingDetailHandler,
  listActiveRecyclingCentersHandler,
  listAdminRecyclingRecordsHandler,
  listOperatorRecyclingRequestsHandler,
  processOperatorCategoryRecyclingHandler,
} from './recycling.controller.js';

/**
 * Operator waste sorting & recycling routes.
 * Mounted at /api/v1/operator/recycling behind requireAuth + requireRole('operator').
 */
export const recyclingOperatorRoutes = Router();
recyclingOperatorRoutes.get('/', listOperatorRecyclingRequestsHandler);
recyclingOperatorRoutes.get('/centers', listActiveRecyclingCentersHandler);
recyclingOperatorRoutes.get('/:requestId', getOperatorRecyclingDetailHandler);
recyclingOperatorRoutes.post(
  '/:requestId/categories/:categoryId',
  processOperatorCategoryRecyclingHandler
);
recyclingOperatorRoutes.patch(
  '/:requestId/complete',
  completeOperatorRecyclingRequestHandler
);

/**
 * Admin read routes for recycling oversight.
 * Mounted at /api/v1/admin/recycling behind requireAuth + requireRole('admin').
 */
export const recyclingAdminRoutes = Router();
recyclingAdminRoutes.get('/', listAdminRecyclingRecordsHandler);

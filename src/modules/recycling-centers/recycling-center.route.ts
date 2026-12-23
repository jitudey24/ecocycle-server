import { Router } from 'express';
import {
  createRecyclingCenterHandler,
  deleteRecyclingCenterHandler,
  getRecyclingCenterByIdHandler,
  listActiveRecyclingCentersHandler,
  listAdminRecyclingCentersHandler,
  updateRecyclingCenterHandler,
  updateRecyclingCenterStatusHandler,
} from './recycling-center.controller.js';

/**
 * Authenticated / operator-facing recycling center routes.
 * Always returns ONLY active recycling centers.
 */
export const recyclingCenterActiveRoutes = Router();
recyclingCenterActiveRoutes.get('/', listActiveRecyclingCentersHandler);

/**
 * Admin-only recycling center management routes.
 * Mounted behind requireAuth + requireRole('admin') in admin.routes.ts.
 */
export const recyclingCenterAdminRoutes = Router();
recyclingCenterAdminRoutes.get('/', listAdminRecyclingCentersHandler);
recyclingCenterAdminRoutes.get('/:id', getRecyclingCenterByIdHandler);
recyclingCenterAdminRoutes.post('/', createRecyclingCenterHandler);
recyclingCenterAdminRoutes.patch('/:id', updateRecyclingCenterHandler);
recyclingCenterAdminRoutes.patch('/:id/status', updateRecyclingCenterStatusHandler);
recyclingCenterAdminRoutes.delete('/:id', deleteRecyclingCenterHandler);

import { Router } from 'express';
import {
  createAreaHandler,
  deleteAreaHandler,
  getAreaByIdHandler,
  listActiveAreasHandler,
  listAdminAreasHandler,
  updateAreaHandler,
  updateAreaStatusHandler,
} from './area.controller.js';

/**
 * Public / customer-facing service area routes.
 * Always returns ONLY active areas.
 */
export const areaPublicRoutes = Router();
areaPublicRoutes.get('/', listActiveAreasHandler);

/**
 * Admin-only service area management routes.
 * Mounted behind requireAuth + requireRole('admin') in admin.routes.ts.
 */
export const areaAdminRoutes = Router();
areaAdminRoutes.get('/', listAdminAreasHandler);
areaAdminRoutes.get('/:id', getAreaByIdHandler);
areaAdminRoutes.post('/', createAreaHandler);
areaAdminRoutes.patch('/:id', updateAreaHandler);
areaAdminRoutes.patch('/:id/status', updateAreaStatusHandler);
areaAdminRoutes.delete('/:id', deleteAreaHandler);

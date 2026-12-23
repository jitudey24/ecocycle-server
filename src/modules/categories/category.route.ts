import { Router } from 'express';
import { uploadCategoryImage } from '../../middlewares/upload.middleware.js';
import {
  createCategoryHandler,
  deleteCategoryHandler,
  getActiveCategoriesHandler,
  getAdminCategoriesHandler,
  getCategoryByIdHandler,
  updateCategoryHandler,
} from './category.controller.js';

/**
 * Customer / public-facing category routes.
 * Always returns ONLY active categories.
 */
export const categoryPublicRoutes = Router();
categoryPublicRoutes.get('/', getActiveCategoriesHandler);

/**
 * Admin-only category management routes.
 * Mounted behind requireAuth + requireRole('admin') in admin.routes.ts.
 */
export const categoryAdminRoutes = Router();
categoryAdminRoutes.get('/', getAdminCategoriesHandler);
categoryAdminRoutes.get('/:id', getCategoryByIdHandler);
categoryAdminRoutes.post('/', uploadCategoryImage, createCategoryHandler);
categoryAdminRoutes.patch('/:id', uploadCategoryImage, updateCategoryHandler);
categoryAdminRoutes.delete('/:id', deleteCategoryHandler);

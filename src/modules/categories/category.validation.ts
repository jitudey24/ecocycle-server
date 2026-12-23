import { ApiError } from '../../utils/ApiError.js';
import {
  parsePageAndEnforcedLimit,
  parseSearchParam,
  parseSortBy,
  parseSortOrder,
} from '../../utils/pagination.js';
import { CategoryStatus } from './category.model.js';

export interface CreateCategoryInput {
  name: string;
  description: string;
  pricePerKg: number;
  status: CategoryStatus;
  imageUrl?: string;
}

export interface UpdateCategoryInput {
  name?: string;
  description?: string;
  pricePerKg?: number;
  status?: CategoryStatus;
  imageUrl?: string;
}

const parseStatus = (value: unknown, fallback?: CategoryStatus): CategoryStatus => {
  if (value === undefined || value === null || value === '') {
    if (fallback) return fallback;
    return 'active';
  }
  if (value === 'active' || value === 'inactive') {
    return value;
  }
  throw new ApiError(400, 'Status must be either "active" or "inactive".');
};

const parsePricePerKg = (value: unknown): number => {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num) || num <= 0) {
    throw new ApiError(400, 'Price per kg must be a positive number.');
  }
  return Math.round(num * 100) / 100;
};

const parseOptionalImageUrl = (value: unknown): string | undefined => {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') {
    throw new ApiError(400, 'Image URL must be a valid text URL.');
  }
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > 500) {
    throw new ApiError(400, 'Image URL must not exceed 500 characters.');
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Invalid protocol');
    }
    return trimmed;
  } catch {
    throw new ApiError(400, 'Image URL must be a valid HTTP or HTTPS URL.');
  }
};

export const validateCreateCategory = (
  body: Record<string, unknown>
): CreateCategoryInput => {
  const rawName = body.name;
  const rawDescription = body.description;

  if (typeof rawName !== 'string' || !rawName.trim()) {
    throw new ApiError(400, 'Category name is required.');
  }

  if (typeof rawDescription !== 'string' || !rawDescription.trim()) {
    throw new ApiError(400, 'Category description is required.');
  }

  const name = rawName.trim();
  const description = rawDescription.trim();

  if (name.length < 2 || name.length > 80) {
    throw new ApiError(400, 'Category name must be between 2 and 80 characters.');
  }

  if (description.length < 5 || description.length > 500) {
    throw new ApiError(
      400,
      'Category description must be between 5 and 500 characters.'
    );
  }

  const pricePerKg = parsePricePerKg(body.pricePerKg);
  const status = parseStatus(body.status, 'active');
  const imageUrl = parseOptionalImageUrl(body.imageUrl);

  return {
    name,
    description,
    pricePerKg,
    status,
    ...(imageUrl ? { imageUrl } : {}),
  };
};

export const validateUpdateCategory = (
  body: Record<string, unknown>
): UpdateCategoryInput => {
  const updates: UpdateCategoryInput = {};

  if (body.name !== undefined) {
    if (typeof body.name !== 'string' || !body.name.trim()) {
      throw new ApiError(400, 'Category name cannot be empty.');
    }
    const name = body.name.trim();
    if (name.length < 2 || name.length > 80) {
      throw new ApiError(
        400,
        'Category name must be between 2 and 80 characters.'
      );
    }
    updates.name = name;
  }

  if (body.description !== undefined) {
    if (typeof body.description !== 'string' || !body.description.trim()) {
      throw new ApiError(400, 'Category description cannot be empty.');
    }
    const description = body.description.trim();
    if (description.length < 5 || description.length > 500) {
      throw new ApiError(
        400,
        'Category description must be between 5 and 500 characters.'
      );
    }
    updates.description = description;
  }

  if (body.pricePerKg !== undefined) {
    updates.pricePerKg = parsePricePerKg(body.pricePerKg);
  }

  if (body.status !== undefined) {
    updates.status = parseStatus(body.status);
  }

  const parsedImageUrl = parseOptionalImageUrl(body.imageUrl);
  if (parsedImageUrl) {
    updates.imageUrl = parsedImageUrl;
  }

  return updates;
};

export const ALLOWED_CATEGORY_SORT_FIELDS = [
  'createdAt',
  'name',
  'pricePerKg',
] as const;

export type CategorySortField = (typeof ALLOWED_CATEGORY_SORT_FIELDS)[number];

export interface AdminCategoriesQueryInput {
  search?: string;
  status: 'all' | CategoryStatus;
  page: number;
  limit: number;
  sortBy: CategorySortField;
  sortOrder: 'asc' | 'desc';
}

export const validateAdminCategoriesQuery = (
  query: Record<string, unknown>
): AdminCategoriesQueryInput => {
  const search = parseSearchParam(query.search);

  let status: 'all' | CategoryStatus = 'all';
  if (
    query.status !== undefined &&
    query.status !== '' &&
    query.status !== 'all'
  ) {
    if (query.status === 'active' || query.status === 'inactive') {
      status = query.status;
    } else {
      throw new ApiError(400, 'Invalid status filter.');
    }
  }

  const { page, limit } = parsePageAndEnforcedLimit(query);
  const sortBy = parseSortBy(
    query.sortBy,
    ALLOWED_CATEGORY_SORT_FIELDS,
    'createdAt'
  );
  const sortOrder = parseSortOrder(query.sortOrder, 'desc');

  return {
    ...(search ? { search } : {}),
    status,
    page,
    limit,
    sortBy,
    sortOrder,
  };
};

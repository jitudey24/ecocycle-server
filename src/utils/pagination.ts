import { ApiError } from './ApiError.js';

export const FIXED_PAGE_LIMIT = 10;

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export const escapeRegex = (value: string): string => {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
};

export const parseSearchParam = (rawSearch: unknown): string | undefined => {
  if (rawSearch === undefined || rawSearch === null) {
    return undefined;
  }
  if (typeof rawSearch !== 'string') {
    throw new ApiError(400, 'Search query must be a string.');
  }
  const trimmed = rawSearch.trim();
  return trimmed ? trimmed.slice(0, 120) : undefined;
};

export const parsePageAndEnforcedLimit = (
  query: Record<string, unknown>
): { page: number; limit: number } => {
  const rawPage =
    query.page !== undefined && query.page !== '' ? Number(query.page) : 1;
  if (!Number.isInteger(rawPage) || rawPage < 1) {
    throw new ApiError(400, 'Page must be a positive integer.');
  }

  if (query.limit !== undefined && query.limit !== '') {
    const rawLimit = Number(query.limit);
    if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 100) {
      throw new ApiError(400, 'Limit must be an integer between 1 and 100.');
    }
  }

  return {
    page: rawPage,
    limit: FIXED_PAGE_LIMIT,
  };
};

export const parseSortOrder = (
  rawOrder: unknown,
  defaultOrder: 'asc' | 'desc' = 'desc'
): 'asc' | 'desc' => {
  if (rawOrder === undefined || rawOrder === '') {
    return defaultOrder;
  }
  if (rawOrder === 'asc' || rawOrder === 'desc') {
    return rawOrder;
  }
  throw new ApiError(400, 'sortOrder must be either "asc" or "desc".');
};

export const parseSortBy = <T extends readonly string[]>(
  rawSortBy: unknown,
  allowedFields: T,
  defaultField: T[number]
): T[number] => {
  if (rawSortBy === undefined || rawSortBy === '') {
    return defaultField;
  }
  if (typeof rawSortBy === 'string' && allowedFields.includes(rawSortBy)) {
    return rawSortBy as T[number];
  }
  throw new ApiError(400, 'Invalid sortBy field.');
};

export const parseDateRange = (
  rawStartDate: unknown,
  rawEndDate: unknown,
  label = 'Date'
): { startDate?: string; endDate?: string } => {
  let startDate: string | undefined;
  let endDate: string | undefined;

  if (rawStartDate !== undefined && rawStartDate !== '') {
    if (typeof rawStartDate !== 'string' || !DATE_REGEX.test(rawStartDate.trim())) {
      throw new ApiError(400, `${label} start date must be in YYYY-MM-DD format.`);
    }
    startDate = rawStartDate.trim();
  }

  if (rawEndDate !== undefined && rawEndDate !== '') {
    if (typeof rawEndDate !== 'string' || !DATE_REGEX.test(rawEndDate.trim())) {
      throw new ApiError(400, `${label} end date must be in YYYY-MM-DD format.`);
    }
    endDate = rawEndDate.trim();
  }

  if (startDate && endDate && startDate > endDate) {
    throw new ApiError(
      400,
      `${label} start date cannot be later than end date.`
    );
  }

  return {
    ...(startDate ? { startDate } : {}),
    ...(endDate ? { endDate } : {}),
  };
};

export const buildPaginationMeta = (
  total: number,
  requestedPage: number,
  limit = FIXED_PAGE_LIMIT
): {
  pagination: PaginationMeta;
  skip: number;
  limit: number;
} => {
  const safeTotal = Math.max(0, total);
  const totalPages = Math.max(1, Math.ceil(safeTotal / limit));
  const effectivePage = Math.min(Math.max(1, requestedPage), totalPages);
  const skip = (effectivePage - 1) * limit;

  return {
    pagination: {
      page: effectivePage,
      limit,
      total: safeTotal,
      totalPages,
    },
    skip,
    limit,
  };
};

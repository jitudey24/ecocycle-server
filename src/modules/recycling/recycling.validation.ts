import { ApiError } from '../../utils/ApiError.js';
import {
  parseDateRange,
  parsePageAndEnforcedLimit,
  parseSearchParam,
  parseSortBy,
  parseSortOrder,
} from '../../utils/pagination.js';

export interface ProcessCategoryRecyclingInput {
  recycledWeightKg: number;
  nonRecycledWeightKg?: number;
  recyclingCenterId?: string;
  notes?: string;
}

export const ALLOWED_RECYCLING_SORT_FIELDS = [
  'collectionDate',
  'createdAt',
  'updatedAt',
] as const;

export type OperatorRecyclingSortField =
  (typeof ALLOWED_RECYCLING_SORT_FIELDS)[number];

export interface OperatorRecyclingQueryInput {
  search?: string;
  status?: 'PAID' | 'COMPLETED' | 'all';
  startDate?: string;
  endDate?: string;
  page: number;
  limit: number;
  sortBy: OperatorRecyclingSortField;
  sortOrder: 'asc' | 'desc';
}

const WEIGHT_EPSILON = 1e-6;

export const cleanWeight = (value: number): number => {
  return Math.round((value + Number.EPSILON) * 1e6) / 1e6;
};

export const weightsMatchActual = (
  recycledWeightKg: number,
  nonRecycledWeightKg: number,
  actualCollectedWeightKg: number
): boolean => {
  return (
    Math.abs(
      recycledWeightKg + nonRecycledWeightKg - actualCollectedWeightKg
    ) <= WEIGHT_EPSILON
  );
};

const parseNonNegativeWeight = (raw: unknown, label: string): number => {
  if (raw === undefined || raw === null || raw === '') {
    throw new ApiError(400, `${label} is required.`);
  }

  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) {
    throw new ApiError(400, `${label} must be a valid non-negative number.`);
  }

  return cleanWeight(num);
};

export const validateProcessCategoryRecyclingBody = (
  body: Record<string, unknown>
): ProcessCategoryRecyclingInput => {
  const recycledWeightKg = parseNonNegativeWeight(
    body.recycledWeightKg,
    'Recyclable weight (kg)'
  );

  let nonRecycledWeightKg: number | undefined;
  if (
    body.nonRecycledWeightKg !== undefined &&
    body.nonRecycledWeightKg !== null &&
    body.nonRecycledWeightKg !== ''
  ) {
    nonRecycledWeightKg = parseNonNegativeWeight(
      body.nonRecycledWeightKg,
      'Non-recyclable weight (kg)'
    );
  }

  const recyclingCenterId =
    typeof body.recyclingCenterId === 'string' && body.recyclingCenterId.trim()
      ? body.recyclingCenterId.trim()
      : undefined;

  const notes =
    typeof body.notes === 'string' && body.notes.trim()
      ? body.notes.trim().slice(0, 500)
      : undefined;

  return {
    recycledWeightKg,
    ...(nonRecycledWeightKg !== undefined ? { nonRecycledWeightKg } : {}),
    ...(recyclingCenterId ? { recyclingCenterId } : {}),
    ...(notes ? { notes } : {}),
  };
};

export const validateOperatorRecyclingQuery = (
  query: Record<string, unknown>
): OperatorRecyclingQueryInput => {
  const search = parseSearchParam(query.search);

  let status: 'PAID' | 'COMPLETED' | 'all' | undefined;
  if (query.status !== undefined && query.status !== '') {
    if (
      query.status !== 'PAID' &&
      query.status !== 'COMPLETED' &&
      query.status !== 'all'
    ) {
      throw new ApiError(
        400,
        'Invalid status filter. Allowed values: PAID, COMPLETED, all.'
      );
    }
    status = query.status;
  }

  const { startDate, endDate } = parseDateRange(
    query.startDate,
    query.endDate,
    'Collection'
  );

  const { page, limit } = parsePageAndEnforcedLimit(query);
  const sortBy = parseSortBy(
    query.sortBy,
    ALLOWED_RECYCLING_SORT_FIELDS,
    'collectionDate'
  );
  const sortOrder = parseSortOrder(query.sortOrder, 'desc');

  return {
    ...(search ? { search } : {}),
    ...(status ? { status } : {}),
    ...(startDate ? { startDate } : {}),
    ...(endDate ? { endDate } : {}),
    page,
    limit,
    sortBy,
    sortOrder,
  };
};

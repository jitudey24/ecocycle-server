import { ApiError } from '../../utils/ApiError.js';
import {
  parsePageAndEnforcedLimit,
  parseSearchParam,
  parseSortBy,
  parseSortOrder,
} from '../../utils/pagination.js';
import { RecyclingCenterStatus } from './recycling-center.model.js';

export interface CreateRecyclingCenterInput {
  name: string;
  address: string;
  city: string;
  contactPerson?: string;
  phone?: string;
  description?: string;
  status: RecyclingCenterStatus;
}

export interface UpdateRecyclingCenterInput {
  name?: string;
  address?: string;
  city?: string;
  contactPerson?: string;
  phone?: string;
  description?: string;
  status?: RecyclingCenterStatus;
}

export const ALLOWED_CENTER_SORT_FIELDS = [
  'createdAt',
  'name',
  'city',
  'status',
] as const;

export type RecyclingCenterSortField =
  (typeof ALLOWED_CENTER_SORT_FIELDS)[number];

export interface AdminRecyclingCentersQueryInput {
  search?: string;
  status: 'all' | RecyclingCenterStatus;
  page: number;
  limit: number;
  sortBy: RecyclingCenterSortField;
  sortOrder: 'asc' | 'desc';
}

const parseStatus = (
  value: unknown,
  fallback?: RecyclingCenterStatus
): RecyclingCenterStatus => {
  if (value === undefined || value === null || value === '') {
    return fallback ?? 'active';
  }
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'active' || normalized === 'inactive') {
      return normalized;
    }
  }
  throw new ApiError(400, 'Status must be either ACTIVE or INACTIVE.');
};

const parseOptionalText = (
  value: unknown,
  label: string,
  minLen: number,
  maxLen: number
): string | undefined => {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') {
    throw new ApiError(400, `${label} must be a valid string.`);
  }
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.length < minLen || trimmed.length > maxLen) {
    throw new ApiError(
      400,
      `${label} must be between ${minLen} and ${maxLen} characters.`
    );
  }
  return trimmed;
};

export const validateCreateRecyclingCenter = (
  body: Record<string, unknown>
): CreateRecyclingCenterInput => {
  const { name, address, city, contactPerson, phone, description, status } =
    body;

  if (
    typeof name !== 'string' ||
    name.trim().length < 2 ||
    name.trim().length > 100
  ) {
    throw new ApiError(
      400,
      'Center name must be between 2 and 100 characters.'
    );
  }

  if (
    typeof address !== 'string' ||
    address.trim().length < 3 ||
    address.trim().length > 200
  ) {
    throw new ApiError(400, 'Address must be between 3 and 200 characters.');
  }

  if (
    typeof city !== 'string' ||
    city.trim().length < 2 ||
    city.trim().length > 80
  ) {
    throw new ApiError(
      400,
      'City / Area must be between 2 and 80 characters.'
    );
  }

  const parsedContact = parseOptionalText(
    contactPerson,
    'Contact person',
    2,
    80
  );
  const parsedPhone = parseOptionalText(phone, 'Phone number', 5, 30);
  const parsedDescription = parseOptionalText(
    description,
    'Description',
    3,
    500
  );

  return {
    name: name.trim(),
    address: address.trim(),
    city: city.trim(),
    ...(parsedContact ? { contactPerson: parsedContact } : {}),
    ...(parsedPhone ? { phone: parsedPhone } : {}),
    ...(parsedDescription ? { description: parsedDescription } : {}),
    status: parseStatus(status, 'active'),
  };
};

export const validateUpdateRecyclingCenter = (
  body: Record<string, unknown>
): UpdateRecyclingCenterInput => {
  const updates: UpdateRecyclingCenterInput = {};

  if (body.name !== undefined) {
    if (
      typeof body.name !== 'string' ||
      body.name.trim().length < 2 ||
      body.name.trim().length > 100
    ) {
      throw new ApiError(
        400,
        'Center name must be between 2 and 100 characters.'
      );
    }
    updates.name = body.name.trim();
  }

  if (body.address !== undefined) {
    if (
      typeof body.address !== 'string' ||
      body.address.trim().length < 3 ||
      body.address.trim().length > 200
    ) {
      throw new ApiError(400, 'Address must be between 3 and 200 characters.');
    }
    updates.address = body.address.trim();
  }

  if (body.city !== undefined) {
    if (
      typeof body.city !== 'string' ||
      body.city.trim().length < 2 ||
      body.city.trim().length > 80
    ) {
      throw new ApiError(
        400,
        'City / Area must be between 2 and 80 characters.'
      );
    }
    updates.city = body.city.trim();
  }

  if (body.contactPerson !== undefined) {
    updates.contactPerson = parseOptionalText(
      body.contactPerson,
      'Contact person',
      2,
      80
    );
  }

  if (body.phone !== undefined) {
    updates.phone = parseOptionalText(body.phone, 'Phone number', 5, 30);
  }

  if (body.description !== undefined) {
    updates.description = parseOptionalText(
      body.description,
      'Description',
      3,
      500
    );
  }

  if (body.status !== undefined) {
    updates.status = parseStatus(body.status);
  }

  if (Object.keys(updates).length === 0) {
    throw new ApiError(400, 'At least one field is required to update.');
  }

  return updates;
};

export const validateRecyclingCenterStatus = (
  body: Record<string, unknown>
): RecyclingCenterStatus => {
  if (typeof body.status === 'string') {
    const normalized = body.status.trim().toLowerCase();
    if (normalized === 'active' || normalized === 'inactive') {
      return normalized;
    }
  }
  throw new ApiError(400, 'Status must be either ACTIVE or INACTIVE.');
};

export const validateAdminRecyclingCentersQuery = (
  query: Record<string, unknown>
): AdminRecyclingCentersQueryInput => {
  const search = parseSearchParam(query.search);

  let status: 'all' | RecyclingCenterStatus = 'all';
  if (
    query.status !== undefined &&
    query.status !== '' &&
    query.status !== 'all'
  ) {
    if (typeof query.status === 'string') {
      const normalized = query.status.trim().toLowerCase();
      if (normalized === 'active' || normalized === 'inactive') {
        status = normalized;
      } else {
        throw new ApiError(400, 'Invalid status filter.');
      }
    } else {
      throw new ApiError(400, 'Invalid status filter.');
    }
  }

  const { page, limit } = parsePageAndEnforcedLimit(query);
  const sortBy = parseSortBy(
    query.sortBy,
    ALLOWED_CENTER_SORT_FIELDS,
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

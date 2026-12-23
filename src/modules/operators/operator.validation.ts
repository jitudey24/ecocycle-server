import { ApiError } from '../../utils/ApiError.js';
import {
  parsePageAndEnforcedLimit,
  parseSearchParam,
  parseSortBy,
  parseSortOrder,
} from '../../utils/pagination.js';
import { OperatorAccountStatus } from './operator.model.js';

export interface CreateOperatorInput {
  name: string;
  email: string;
  phone: string;
  password: string;
}

export interface UpdateOperatorInput {
  name?: string;
  email?: string;
  phone?: string;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_REGEX = /^[0-9+\-\s()]{6,20}$/;

export const validateCreateOperator = (
  body: Record<string, unknown>
): CreateOperatorInput => {
  const { name, email, phone, password } = body;

  if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 80) {
    throw new ApiError(400, 'Full name must be between 2 and 80 characters.');
  }

  if (typeof email !== 'string' || !EMAIL_REGEX.test(email.trim())) {
    throw new ApiError(400, 'Please enter a valid email address.');
  }

  if (typeof phone !== 'string' || !PHONE_REGEX.test(phone.trim())) {
    throw new ApiError(400, 'Please enter a valid phone number (6–20 digits).');
  }

  if (typeof password !== 'string' || password.length < 8) {
    throw new ApiError(400, 'Temporary password must be at least 8 characters.');
  }

  return {
    name: name.trim(),
    email: email.trim().toLowerCase(),
    phone: phone.trim(),
    password,
  };
};

export const validateUpdateOperator = (
  body: Record<string, unknown>
): UpdateOperatorInput => {
  const updates: UpdateOperatorInput = {};

  if (body.name !== undefined) {
    if (
      typeof body.name !== 'string' ||
      body.name.trim().length < 2 ||
      body.name.trim().length > 80
    ) {
      throw new ApiError(400, 'Full name must be between 2 and 80 characters.');
    }
    updates.name = body.name.trim();
  }

  if (body.phone !== undefined) {
    if (typeof body.phone !== 'string' || !PHONE_REGEX.test(body.phone.trim())) {
      throw new ApiError(400, 'Please enter a valid phone number (6–20 digits).');
    }
    updates.phone = body.phone.trim();
  }

  if (body.email !== undefined) {
    if (typeof body.email !== 'string' || !EMAIL_REGEX.test(body.email.trim())) {
      throw new ApiError(400, 'Please enter a valid email address.');
    }
    updates.email = body.email.trim().toLowerCase();
  }

  if (
    updates.name === undefined &&
    updates.phone === undefined &&
    updates.email === undefined
  ) {
    throw new ApiError(400, 'At least one field is required to update.');
  }

  return updates;
};

export const validateOperatorStatus = (
  body: Record<string, unknown>
): OperatorAccountStatus => {
  if (body.status === 'active' || body.status === 'inactive') {
    return body.status;
  }
  throw new ApiError(400, 'Status must be either "active" or "inactive".');
};

export const ALLOWED_OPERATOR_LIST_SORT_FIELDS = [
  'createdAt',
  'name',
] as const;

export type OperatorListSortField =
  (typeof ALLOWED_OPERATOR_LIST_SORT_FIELDS)[number];

export interface AdminOperatorsQueryInput {
  search?: string;
  status: 'all' | OperatorAccountStatus;
  serviceArea?: string;
  page: number;
  limit: number;
  sortBy: OperatorListSortField;
  sortOrder: 'asc' | 'desc';
}

export const validateAdminOperatorsQuery = (
  query: Record<string, unknown>
): AdminOperatorsQueryInput => {
  const search = parseSearchParam(query.search);

  let status: 'all' | OperatorAccountStatus = 'all';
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

  const serviceArea =
    typeof query.serviceArea === 'string' &&
    query.serviceArea.trim() &&
    query.serviceArea.trim() !== 'all'
      ? query.serviceArea.trim().slice(0, 120)
      : undefined;

  const { page, limit } = parsePageAndEnforcedLimit(query);
  const sortBy = parseSortBy(
    query.sortBy,
    ALLOWED_OPERATOR_LIST_SORT_FIELDS,
    'createdAt'
  );
  const sortOrder = parseSortOrder(query.sortOrder, 'desc');

  return {
    ...(search ? { search } : {}),
    status,
    ...(serviceArea ? { serviceArea } : {}),
    page,
    limit,
    sortBy,
    sortOrder,
  };
};

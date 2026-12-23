import { ObjectId } from 'mongodb';
import {
  parsePageAndEnforcedLimit,
  parseSearchParam,
  parseSortBy,
  parseSortOrder,
} from '../../utils/pagination.js';
import { ApiError } from '../../utils/ApiError.js';
import {
  PAYMENT_STATUSES,
  PaymentStatus,
} from '../pickup-requests/pickup-request.model.js';

export interface CreateCheckoutSessionInput {
  requestId: string;
}

export interface ListPaymentsQueryInput {
  status?: PaymentStatus;
}

export const validateCreateCheckoutSessionBody = (
  body: Record<string, unknown>
): CreateCheckoutSessionInput => {
  const requestId =
    typeof body.requestId === 'string' ? body.requestId.trim() : '';

  if (!requestId || !ObjectId.isValid(requestId)) {
    throw new ApiError(400, 'A valid pickup request ID is required.');
  }

  return { requestId };
};

export const validateListPaymentsQuery = (
  query: Record<string, unknown>
): ListPaymentsQueryInput => {
  let status: PaymentStatus | undefined;

  if (
    query.status !== undefined &&
    query.status !== '' &&
    query.status !== 'all'
  ) {
    if (
      typeof query.status !== 'string' ||
      !PAYMENT_STATUSES.includes(query.status as PaymentStatus)
    ) {
      throw new ApiError(
        400,
        'Invalid payment status filter. Allowed values: UNPAID, PENDING, PAID, FAILED.'
      );
    }
    status = query.status as PaymentStatus;
  }

  return { ...(status ? { status } : {}) };
};

export const ALLOWED_ADMIN_PAYMENT_SORT_FIELDS = [
  'createdAt',
  'amount',
  'status',
  'paidAt',
] as const;

export type AdminPaymentSortField =
  (typeof ALLOWED_ADMIN_PAYMENT_SORT_FIELDS)[number];

export interface AdminPaymentsQueryInput {
  search?: string;
  status?: PaymentStatus;
  page: number;
  limit: number;
  sortBy: AdminPaymentSortField;
  sortOrder: 'asc' | 'desc';
}

export const validateAdminPaymentsQuery = (
  query: Record<string, unknown>
): AdminPaymentsQueryInput => {
  const search = parseSearchParam(query.search);

  let status: PaymentStatus | undefined;
  if (
    query.status !== undefined &&
    query.status !== '' &&
    query.status !== 'all'
  ) {
    if (
      typeof query.status !== 'string' ||
      !PAYMENT_STATUSES.includes(query.status as PaymentStatus)
    ) {
      throw new ApiError(
        400,
        'Invalid payment status filter. Allowed values: UNPAID, PENDING, PAID, FAILED.'
      );
    }
    status = query.status as PaymentStatus;
  }

  const { page, limit } = parsePageAndEnforcedLimit(query);
  const sortBy = parseSortBy(
    query.sortBy,
    ALLOWED_ADMIN_PAYMENT_SORT_FIELDS,
    'createdAt'
  );
  const sortOrder = parseSortOrder(query.sortOrder, 'desc');

  return {
    ...(search ? { search } : {}),
    ...(status ? { status } : {}),
    page,
    limit,
    sortBy,
    sortOrder,
  };
};

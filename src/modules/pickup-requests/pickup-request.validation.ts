import { ApiError } from '../../utils/ApiError.js';
import {
  parseDateRange,
  parsePageAndEnforcedLimit,
  parseSearchParam,
  parseSortBy,
  parseSortOrder,
} from '../../utils/pagination.js';
import {
  PAYMENT_STATUSES,
  PaymentStatus,
  PICKUP_REQUEST_STATUSES,
  PickupRequestStatus,
} from './pickup-request.model.js';

export interface CreatePickupRequestItemInput {
  categoryId: string;
  estimatedWeightKg: number;
  description?: string;
  wasteImageUrl?: string;
}

export interface CreatePickupRequestInput {
  items: CreatePickupRequestItemInput[];
  areaId: string;
  pickupAddress: string;
  preferredDate: string;
  timeSlot: string;
  instructions?: string;
}

export const ALLOWED_ADMIN_SORT_FIELDS = [
  'createdAt',
  'preferredDate',
  'totalEstimatedFee',
  'totalEstimatedWeightKg',
  'requestNumber',
  'status',
  'paymentStatus',
] as const;

export type AdminRequestSortField = (typeof ALLOWED_ADMIN_SORT_FIELDS)[number];

export interface AdminRequestQueryInput {
  search?: string;
  status?: PickupRequestStatus;
  paymentStatus?: PaymentStatus;
  operatorId?: string;
  areaId?: string;
  startDate?: string;
  endDate?: string;
  page: number;
  limit: number;
  sortBy: AdminRequestSortField;
  sortOrder: 'asc' | 'desc';
}

export const ALLOWED_TIME_SLOTS = [
  '08:00 AM - 11:00 AM',
  '11:00 AM - 02:00 PM',
  '02:00 PM - 05:00 PM',
  '05:00 PM - 08:00 PM',
] as const;

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export const validateCreatePickupRequest = (
  body: Record<string, unknown>
): CreatePickupRequestInput => {
  const rawItems = body.items;
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new ApiError(400, 'Please select at least one waste category.');
  }

  if (rawItems.length > 20) {
    throw new ApiError(400, 'You can include at most 20 categories per request.');
  }

  const seenCategoryIds = new Set<string>();
  const items: CreatePickupRequestItemInput[] = rawItems.map((entry, idx) => {
    if (!entry || typeof entry !== 'object') {
      throw new ApiError(400, `Invalid category item at position ${idx + 1}.`);
    }

    const item = entry as Record<string, unknown>;
    const categoryId =
      typeof item.categoryId === 'string' ? item.categoryId.trim() : '';
    if (!categoryId) {
      throw new ApiError(400, `Category ID is required for item ${idx + 1}.`);
    }

    if (seenCategoryIds.has(categoryId)) {
      throw new ApiError(400, 'Duplicate waste categories are not allowed.');
    }
    seenCategoryIds.add(categoryId);

    const weight = Number(item.estimatedWeightKg);
    if (!Number.isFinite(weight) || weight <= 0) {
      throw new ApiError(
        400,
        'Estimated weight (kg) must be greater than zero for every selected category.'
      );
    }

    const description =
      typeof item.description === 'string' && item.description.trim()
        ? item.description.trim().slice(0, 300)
        : undefined;

    const rawWasteImageUrl =
      typeof item.wasteImageUrl === 'string' && item.wasteImageUrl.trim()
        ? item.wasteImageUrl.trim()
        : undefined;

    let wasteImageUrl: string | undefined;
    if (rawWasteImageUrl) {
      if (rawWasteImageUrl.length > 500) {
        throw new ApiError(400, 'Waste image URL is too long.');
      }
      try {
        const parsedUrl = new URL(rawWasteImageUrl);
        if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
          throw new Error('Invalid protocol');
        }
        wasteImageUrl = rawWasteImageUrl;
      } catch {
        throw new ApiError(
          400,
          'Waste image URL must be a valid HTTP or HTTPS URL.'
        );
      }
    }

    return {
      categoryId,
      estimatedWeightKg: Math.round(weight * 100) / 100,
      ...(description ? { description } : {}),
      ...(wasteImageUrl ? { wasteImageUrl } : {}),
    };
  });

  const areaId = typeof body.areaId === 'string' ? body.areaId.trim() : '';
  if (!areaId) {
    throw new ApiError(400, 'Please select an active service area.');
  }

  const pickupAddress =
    typeof body.pickupAddress === 'string' ? body.pickupAddress.trim() : '';
  if (pickupAddress.length < 5 || pickupAddress.length > 250) {
    throw new ApiError(
      400,
      'Pickup address must be between 5 and 250 characters.'
    );
  }

  const preferredDate =
    typeof body.preferredDate === 'string' ? body.preferredDate.trim() : '';
  if (!DATE_REGEX.test(preferredDate)) {
    throw new ApiError(400, 'Preferred pickup date must be in YYYY-MM-DD format.');
  }

  const todayStr = new Date().toISOString().slice(0, 10);
  if (preferredDate < todayStr) {
    throw new ApiError(400, 'Preferred pickup date cannot be in the past.');
  }

  const timeSlot = typeof body.timeSlot === 'string' ? body.timeSlot.trim() : '';
  if (
    !timeSlot ||
    !ALLOWED_TIME_SLOTS.includes(timeSlot as (typeof ALLOWED_TIME_SLOTS)[number])
  ) {
    throw new ApiError(400, 'Please select a valid pickup time slot.');
  }

  const instructions =
    typeof body.instructions === 'string' && body.instructions.trim()
      ? body.instructions.trim().slice(0, 500)
      : undefined;

  return {
    items,
    areaId,
    pickupAddress,
    preferredDate,
    timeSlot,
    ...(instructions ? { instructions } : {}),
  };
};

export const validateAdminRequestQuery = (
  query: Record<string, unknown>
): AdminRequestQueryInput => {
  const search = parseSearchParam(query.search);

  let status: PickupRequestStatus | undefined;
  if (query.status !== undefined && query.status !== '' && query.status !== 'all') {
    if (
      typeof query.status !== 'string' ||
      !PICKUP_REQUEST_STATUSES.includes(query.status as PickupRequestStatus)
    ) {
      throw new ApiError(400, 'Invalid request status filter.');
    }
    status = query.status as PickupRequestStatus;
  }

  let paymentStatus: PaymentStatus | undefined;
  if (
    query.paymentStatus !== undefined &&
    query.paymentStatus !== '' &&
    query.paymentStatus !== 'all'
  ) {
    if (
      typeof query.paymentStatus !== 'string' ||
      !PAYMENT_STATUSES.includes(query.paymentStatus as PaymentStatus)
    ) {
      throw new ApiError(400, 'Invalid payment status filter.');
    }
    paymentStatus = query.paymentStatus as PaymentStatus;
  }

  const operatorId =
    typeof query.operatorId === 'string' &&
    query.operatorId.trim() &&
    query.operatorId.trim() !== 'all'
      ? query.operatorId.trim()
      : undefined;

  const areaId =
    typeof query.areaId === 'string' &&
    query.areaId.trim() &&
    query.areaId.trim() !== 'all'
      ? query.areaId.trim()
      : undefined;

  const { startDate, endDate } = parseDateRange(
    query.startDate,
    query.endDate,
    'Pickup'
  );

  const { page, limit } = parsePageAndEnforcedLimit(query);
  const sortBy = parseSortBy(
    query.sortBy,
    ALLOWED_ADMIN_SORT_FIELDS,
    'createdAt'
  );
  const sortOrder = parseSortOrder(query.sortOrder, 'desc');

  return {
    ...(search ? { search } : {}),
    ...(status ? { status } : {}),
    ...(paymentStatus ? { paymentStatus } : {}),
    ...(operatorId ? { operatorId } : {}),
    ...(areaId ? { areaId } : {}),
    ...(startDate ? { startDate } : {}),
    ...(endDate ? { endDate } : {}),
    page,
    limit,
    sortBy,
    sortOrder,
  };
};

export const ALLOWED_OPERATOR_SORT_FIELDS = [
  'preferredDate',
  'createdAt',
  'totalEstimatedWeightKg',
  'requestNumber',
  'status',
] as const;

export type OperatorRequestSortField =
  (typeof ALLOWED_OPERATOR_SORT_FIELDS)[number];

export interface OperatorRequestQueryInput {
  search?: string;
  status?: PickupRequestStatus;
  paymentStatus?: PaymentStatus;
  startDate?: string;
  endDate?: string;
  page: number;
  limit: number;
  sortBy: OperatorRequestSortField;
  sortOrder: 'asc' | 'desc';
}

export const validateOperatorRequestQuery = (
  query: Record<string, unknown>
): OperatorRequestQueryInput => {
  const search = parseSearchParam(query.search);

  let status: PickupRequestStatus | undefined;
  if (
    query.status !== undefined &&
    query.status !== '' &&
    query.status !== 'all'
  ) {
    if (
      typeof query.status !== 'string' ||
      !PICKUP_REQUEST_STATUSES.includes(query.status as PickupRequestStatus)
    ) {
      throw new ApiError(400, 'Invalid request status filter.');
    }
    status = query.status as PickupRequestStatus;
  }

  let paymentStatus: PaymentStatus | undefined;
  if (
    query.paymentStatus !== undefined &&
    query.paymentStatus !== '' &&
    query.paymentStatus !== 'all'
  ) {
    if (
      typeof query.paymentStatus !== 'string' ||
      !PAYMENT_STATUSES.includes(query.paymentStatus as PaymentStatus)
    ) {
      throw new ApiError(400, 'Invalid payment status filter.');
    }
    paymentStatus = query.paymentStatus as PaymentStatus;
  }

  const { startDate, endDate } = parseDateRange(
    query.startDate,
    query.endDate,
    'Pickup'
  );

  const { page, limit } = parsePageAndEnforcedLimit(query);
  const sortBy = parseSortBy(
    query.sortBy,
    ALLOWED_OPERATOR_SORT_FIELDS,
    'preferredDate'
  );
  const sortOrder = parseSortOrder(query.sortOrder, 'asc');

  return {
    ...(search ? { search } : {}),
    ...(status ? { status } : {}),
    ...(paymentStatus ? { paymentStatus } : {}),
    ...(startDate ? { startDate } : {}),
    ...(endDate ? { endDate } : {}),
    page,
    limit,
    sortBy,
    sortOrder,
  };
};

export interface SchedulePickupInput {
  confirmedDate: string;
  confirmedTimeSlot: string;
}

export interface RecordCollectionItemInput {
  categoryId: string;
  actualWeightKg: number;
}

export interface RecordCollectionInput {
  items: RecordCollectionItemInput[];
  collectionDate: string;
  notes?: string;
  proofImageUrl?: string;
}

export const validateSchedulePickupBody = (
  body: Record<string, unknown>
): SchedulePickupInput => {
  const confirmedDate =
    typeof body.confirmedDate === 'string' ? body.confirmedDate.trim() : '';
  if (!DATE_REGEX.test(confirmedDate)) {
    throw new ApiError(
      400,
      'Confirmed pickup date must be in YYYY-MM-DD format.'
    );
  }

  const todayStr = new Date().toISOString().slice(0, 10);
  if (confirmedDate < todayStr) {
    throw new ApiError(400, 'Confirmed pickup date cannot be in the past.');
  }

  const confirmedTimeSlot =
    typeof body.confirmedTimeSlot === 'string'
      ? body.confirmedTimeSlot.trim()
      : '';
  if (confirmedTimeSlot.length < 3 || confirmedTimeSlot.length > 60) {
    throw new ApiError(400, 'Please select a valid pickup time slot.');
  }

  return {
    confirmedDate,
    confirmedTimeSlot,
  };
};

export const validateRecordCollectionBody = (
  body: Record<string, unknown>
): RecordCollectionInput => {
  let rawItems: unknown = body.items;
  if (typeof rawItems === 'string') {
    try {
      rawItems = JSON.parse(rawItems);
    } catch {
      throw new ApiError(400, 'Invalid items format.');
    }
  }

  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new ApiError(
      400,
      'Actual collected weight must be provided for each waste category.'
    );
  }

  const seenCategoryIds = new Set<string>();
  const items: RecordCollectionItemInput[] = rawItems.map((entry, idx) => {
    if (!entry || typeof entry !== 'object') {
      throw new ApiError(400, `Invalid item entry at position ${idx + 1}.`);
    }

    const item = entry as Record<string, unknown>;
    const categoryId =
      typeof item.categoryId === 'string' ? item.categoryId.trim() : '';
    if (!categoryId) {
      throw new ApiError(400, `Category ID is required for item ${idx + 1}.`);
    }

    if (seenCategoryIds.has(categoryId)) {
      throw new ApiError(400, 'Duplicate category entries are not allowed.');
    }
    seenCategoryIds.add(categoryId);

    const rawWeight = item.actualWeightKg;
    if (rawWeight === '' || rawWeight === null || rawWeight === undefined) {
      throw new ApiError(
        400,
        'Actual collected weight (kg) is required for every selected category.'
      );
    }

    const weight = Number(rawWeight);
    if (!Number.isFinite(weight) || weight < 0) {
      throw new ApiError(
        400,
        'Actual collected weight must be a valid non-negative number.'
      );
    }

    return {
      categoryId,
      actualWeightKg: Math.round(weight * 100) / 100,
    };
  });

  const collectionDate =
    typeof body.collectionDate === 'string' ? body.collectionDate.trim() : '';
  if (!DATE_REGEX.test(collectionDate)) {
    throw new ApiError(400, 'Collection date must be in YYYY-MM-DD format.');
  }

  const notes =
    typeof body.notes === 'string' && body.notes.trim()
      ? body.notes.trim().slice(0, 500)
      : undefined;

  const proofImageUrl =
    typeof body.proofImageUrl === 'string' && body.proofImageUrl.trim()
      ? body.proofImageUrl.trim()
      : undefined;

  return {
    items,
    collectionDate,
    ...(notes ? { notes } : {}),
    ...(proofImageUrl ? { proofImageUrl } : {}),
  };
};

export const validateAssignOperatorBody = (
  body: Record<string, unknown>
): string => {
  const operatorId =
    typeof body.operatorId === 'string' ? body.operatorId.trim() : '';
  if (!operatorId) {
    throw new ApiError(400, 'Please select an active operator.');
  }
  return operatorId;
};

export const validateRejectRequestBody = (
  body: Record<string, unknown>
): string => {
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (reason.length < 3 || reason.length > 500) {
    throw new ApiError(
      400,
      'Rejection reason is required (3 to 500 characters).'
    );
  }
  return reason;
};

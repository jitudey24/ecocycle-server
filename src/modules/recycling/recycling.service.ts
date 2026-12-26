import { Filter, ObjectId } from 'mongodb';
import { AuthUser } from '../../middlewares/auth.middleware.js';
import { ApiError } from '../../utils/ApiError.js';
import {
  buildPaginationMeta,
  escapeRegex as escapeRegexUtil,
  PaginationMeta,
} from '../../utils/pagination.js';
import { notifySafely } from '../notifications/notification.service.js';
import { getPaymentsCollection } from '../payments/payment.model.js';
import {
  getPickupRequestsCollection,
  PickupRequestDocument,
  PickupRequestDTO,
  PickupRequestStatus,
  PickupRequestTimelineEntry,
  toPickupRequestDTO,
} from '../pickup-requests/pickup-request.model.js';
import {
  getRecyclingCentersCollection,
  getRecyclingRecordsCollection,
  RecyclingCenterDTO,
  RecyclingRecordDTO,
  toRecyclingCenterDTO,
  toRecyclingRecordDTO,
} from './recycling.model.js';
import {
  cleanWeight,
  OperatorRecyclingQueryInput,
  ProcessCategoryRecyclingInput,
  weightsMatchActual,
} from './recycling.validation.js';

const ELIGIBLE_RECYCLING_STATUSES = ['PAID', 'COMPLETED'] as const;

/**
 * Pickup statuses from which an assigned operator may mark a request COMPLETED.
 *
 * The Stripe webhook mirrors a verified payment onto the pickup status
 * (paymentStatus PAID + status PAID), so PAID is the only eligible collection
 * status at completion time — the request has been collected, the final fee
 * confirmed and the payment verified. Every other status (REQUESTED,
 * APPROVED, ASSIGNED, SCHEDULED, COLLECTED, AWAITING_PAYMENT, RECYCLING,
 * CANCELLED, REJECTED) is rejected with a meaningful 400, while COMPLETED is
 * rejected up-front as a duplicate completion.
 */
const COMPLETION_ELIGIBLE_STATUSES: PickupRequestStatus[] = ['PAID'];

let indexesEnsured = false;

const ensureRecyclingIndexes = async (): Promise<void> => {
  if (indexesEnsured) return;
  const recordsCol = getRecyclingRecordsCollection();
  await Promise.all([
    recordsCol.createIndex(
      { requestId: 1, categoryId: 1 },
      { unique: true, name: 'uniq_request_category' }
    ),
    recordsCol.createIndex({ operatorId: 1 }, { name: 'idx_operator_id' }),
    recordsCol.createIndex({ status: 1 }, { name: 'idx_status' }),
  ]);
  indexesEnsured = true;
};

const parseObjectId = (id: string, label = 'ID'): ObjectId => {
  if (!ObjectId.isValid(id)) {
    throw new ApiError(400, `Invalid ${label}.`);
  }
  return new ObjectId(id);
};

const roundWeight = (value: number): number => {
  return Math.round((value + Number.EPSILON) * 100) / 100;
};

const escapeRegex = (value: string): string => {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
};

const buildOperatorOwnershipFilter = (
  operatorId: string
): Filter<PickupRequestDocument> => {
  const candidates: Array<string | ObjectId> = [operatorId];
  if (ObjectId.isValid(operatorId)) {
    candidates.push(new ObjectId(operatorId));
  }

  return {
    $or: [
      { operatorId: { $in: candidates as string[] } },
      { 'assignedOperator.id': operatorId },
    ],
  };
};

const verifyOperatorOwnership = (
  doc: PickupRequestDocument,
  operatorId: string
): void => {
  const assignedId = doc.operatorId
    ? String(doc.operatorId)
    : doc.assignedOperator?.id;

  if (!assignedId || assignedId !== operatorId) {
    throw new ApiError(
      403,
      'You do not have permission to manage recycling for this collection request.'
    );
  }
};

const verifyPaidForRecycling = async (
  doc: PickupRequestDocument & { _id: ObjectId }
): Promise<void> => {
  if (doc.paymentStatus !== 'PAID') {
    throw new ApiError(
      400,
      'Waste recycling is only available after successful payment verification.'
    );
  }

  if (doc.status !== 'PAID' && doc.status !== 'COMPLETED') {
    throw new ApiError(
      400,
      `Request status "${doc.status}" is not eligible for recycling. Payment must be verified first.`
    );
  }

  const paymentsCol = getPaymentsCollection();
  const verifiedPayment = await paymentsCol.findOne({
    requestId: doc._id.toHexString(),
    status: 'PAID',
    verified: true,
  });

  if (!verifiedPayment) {
    throw new ApiError(
      400,
      'Verified Stripe payment record not found. Waste recycling requires a verified payment.'
    );
  }
};

const validateAndBuildRecyclingItems = (
  doc: PickupRequestDocument & { _id: ObjectId },
  recordsMap: Map<string, RecyclingRecordDTO>
): RecyclingRecordDTO[] => {
  const requestId = doc._id.toHexString();

  return (doc.items ?? []).map((item) => {
    const existingRecord = recordsMap.get(item.categoryId);
    if (existingRecord) {
      return existingRecord;
    }

    const actualCollectedWeightKg = roundWeight(
      Number(item.actualWeightKg ?? 0)
    );

    return {
      requestId,
      requestNumber: doc.requestNumber,
      categoryId: item.categoryId,
      categoryName: item.categoryName,
      ...(item.categoryImage ? { categoryImage: item.categoryImage } : {}),
      actualCollectedWeightKg,
      status: 'PENDING',
    };
  });
};

export const getRecyclingRecordsForRequest = async (
  doc: PickupRequestDocument & { _id: ObjectId }
): Promise<RecyclingRecordDTO[]> => {
  const requestId = doc._id.toHexString();
  const recordsCol = getRecyclingRecordsCollection();
  const docs = await recordsCol.find({ requestId }).toArray();

  const imageMap = new Map(
    (doc.items ?? []).map((item) => [item.categoryId, item.categoryImage])
  );
  const recordMap = new Map<string, RecyclingRecordDTO>();
  for (const r of docs) {
    recordMap.set(
      r.categoryId,
      toRecyclingRecordDTO(r, imageMap.get(r.categoryId))
    );
  }

  return validateAndBuildRecyclingItems(doc, recordMap);
};

export interface OperatorRecyclingDetail {
  request: PickupRequestDTO;
  recyclingRecords: RecyclingRecordDTO[];
  summary: {
    totalCategories: number;
    processedCategories: number;
    pendingCategories: number;
    allProcessed: boolean;
  };
}

const buildRecyclingDetail = async (
  doc: PickupRequestDocument & { _id: ObjectId }
): Promise<OperatorRecyclingDetail> => {
  const recyclingRecords = await getRecyclingRecordsForRequest(doc);
  const processedCategories = recyclingRecords.filter(
    (r) => r.status === 'PROCESSED'
  ).length;
  const totalCategories = recyclingRecords.length;
  const pendingCategories = totalCategories - processedCategories;

  return {
    request: toPickupRequestDTO(doc, recyclingRecords),
    recyclingRecords,
    summary: {
      totalCategories,
      processedCategories,
      pendingCategories,
      allProcessed: totalCategories > 0 && pendingCategories === 0,
    },
  };
};

export const listActiveRecyclingCenters = async (): Promise<
  RecyclingCenterDTO[]
> => {
  const centersCol = getRecyclingCentersCollection();
  const docs = await centersCol
    .find({
      status: {
        $in: ['active', 'ACTIVE'] as unknown as ('active' | 'inactive')[],
      },
    })
    .sort({ name: 1 })
    .toArray();

  return docs.map((doc) => toRecyclingCenterDTO(doc));
};

export const listOperatorRecyclingRequests = async (
  operatorId: string,
  filters: OperatorRecyclingQueryInput
): Promise<{
  requests: OperatorRecyclingDetail[];
  pagination: PaginationMeta;
}> => {
  const requestsCol = getPickupRequestsCollection();
  const statusCondition =
    filters.status === 'all'
      ? { $in: [...ELIGIBLE_RECYCLING_STATUSES] }
      : filters.status ?? 'PAID';

  const andConditions: Filter<PickupRequestDocument>[] = [
    buildOperatorOwnershipFilter(operatorId),
    { paymentStatus: 'PAID' },
    { status: statusCondition },
  ];

  if (filters.startDate || filters.endDate) {
    const dateFilter: Record<string, string> = {};
    if (filters.startDate) dateFilter.$gte = filters.startDate;
    if (filters.endDate) dateFilter.$lte = filters.endDate;
    andConditions.push({
      'collection.collectionDate': dateFilter,
    } as Filter<PickupRequestDocument>);
  }

  if (filters.search) {
    const pattern = escapeRegexUtil(filters.search);
    const searchOr: Filter<PickupRequestDocument>[] = [
      { requestNumber: { $regex: pattern, $options: 'i' } },
      { 'customer.name': { $regex: pattern, $options: 'i' } },
      { pickupAddress: { $regex: pattern, $options: 'i' } },
      { 'areaSnapshot.areaName': { $regex: pattern, $options: 'i' } },
      { 'areaSnapshot.city': { $regex: pattern, $options: 'i' } },
    ];
    if (ObjectId.isValid(filters.search)) {
      searchOr.push({ _id: new ObjectId(filters.search) });
    }
    andConditions.push({ $or: searchOr });
  }

  const candidateDocs = await requestsCol
    .find({ $and: andConditions }, { projection: { _id: 1 } })
    .toArray();

  if (candidateDocs.length === 0) {
    return {
      requests: [],
      pagination: buildPaginationMeta(0, filters.page, filters.limit).pagination,
    };
  }

  const candidateIds = candidateDocs.map((d) => d._id.toHexString());
  const paymentsCol = getPaymentsCollection();
  const verifiedRequestIds = await paymentsCol.distinct('requestId', {
    requestId: { $in: candidateIds },
    status: 'PAID',
    verified: true,
  });

  const verifiedObjectIds = verifiedRequestIds
    .filter((id): id is string => typeof id === 'string' && ObjectId.isValid(id))
    .map((id) => new ObjectId(id));

  const total = verifiedObjectIds.length;
  const { pagination, skip, limit } = buildPaginationMeta(
    total,
    filters.page,
    filters.limit
  );

  if (total === 0) {
    return { requests: [], pagination };
  }

  const sortField =
    filters.sortBy === 'collectionDate'
      ? 'collection.collectionDate'
      : filters.sortBy;
  const sortDirection = filters.sortOrder === 'asc' ? 1 : -1;

  const verifiedDocs = await requestsCol
    .find({ _id: { $in: verifiedObjectIds } })
    .sort({ [sortField]: sortDirection, updatedAt: -1, _id: -1 })
    .skip(skip)
    .limit(limit)
    .toArray();

  const requestIds = verifiedDocs.map((d) => d._id.toHexString());
  const recordsCol = getRecyclingRecordsCollection();
  const allRecordDocs = await recordsCol
    .find({ requestId: { $in: requestIds } })
    .toArray();

  const recordsByReqId = new Map<string, Map<string, RecyclingRecordDTO>>();
  const docItemsMap = new Map(
    verifiedDocs.map((d) => [
      d._id.toHexString(),
      new Map((d.items ?? []).map((i) => [i.categoryId, i.categoryImage])),
    ])
  );

  for (const r of allRecordDocs) {
    if (!recordsByReqId.has(r.requestId)) {
      recordsByReqId.set(r.requestId, new Map());
    }
    const img = docItemsMap.get(r.requestId)?.get(r.categoryId);
    recordsByReqId
      .get(r.requestId)!
      .set(r.categoryId, toRecyclingRecordDTO(r, img));
  }

  const requests = verifiedDocs.map((doc) => {
    const reqId = doc._id.toHexString();
    const recordMap = recordsByReqId.get(reqId) ?? new Map();
    const recyclingRecords = validateAndBuildRecyclingItems(doc, recordMap);
    const processedCategories = recyclingRecords.filter(
      (r) => r.status === 'PROCESSED'
    ).length;
    const totalCategories = recyclingRecords.length;
    const pendingCategories = totalCategories - processedCategories;

    return {
      request: toPickupRequestDTO(doc, recyclingRecords),
      recyclingRecords,
      summary: {
        totalCategories,
        processedCategories,
        pendingCategories,
        allProcessed: totalCategories > 0 && pendingCategories === 0,
      },
    };
  });

  return {
    requests,
    pagination,
  };
};

export const getOperatorRecyclingDetail = async (
  operatorId: string,
  requestId: string
): Promise<OperatorRecyclingDetail> => {
  const objectId = parseObjectId(requestId, 'pickup request ID');
  const requestsCol = getPickupRequestsCollection();

  const doc = await requestsCol.findOne({ _id: objectId });
  if (!doc) {
    throw new ApiError(404, 'Pickup request not found.');
  }

  verifyOperatorOwnership(doc, operatorId);
  await verifyPaidForRecycling(doc);

  return buildRecyclingDetail(doc);
};

export const processOperatorCategoryRecycling = async (
  operatorUser: AuthUser,
  requestId: string,
  categoryId: string,
  input: ProcessCategoryRecyclingInput
): Promise<OperatorRecyclingDetail> => {
  await ensureRecyclingIndexes();

  const objectId = parseObjectId(requestId, 'pickup request ID');
  const requestsCol = getPickupRequestsCollection();
  const recordsCol = getRecyclingRecordsCollection();

  const existing = await requestsCol.findOne({ _id: objectId });
  if (!existing) {
    throw new ApiError(404, 'Pickup request not found.');
  }

  verifyOperatorOwnership(existing, operatorUser.id);
  await verifyPaidForRecycling(existing);

  if (existing.status === 'COMPLETED') {
    throw new ApiError(
      400,
      'This collection request is already completed and recycling records are locked.'
    );
  }

  if (existing.status !== 'PAID') {
    throw new ApiError(
      400,
      `Waste recycling can only be recorded when request status is PAID (current: "${existing.status}").`
    );
  }

  const targetItem = (existing.items ?? []).find(
    (item) => item.categoryId === categoryId
  );
  if (!targetItem) {
    throw new ApiError(
      404,
      'Selected waste category does not belong to this pickup request.'
    );
  }

  if (
    targetItem.actualWeightKg === undefined ||
    targetItem.actualWeightKg === null ||
    typeof targetItem.actualWeightKg !== 'number' ||
    !Number.isFinite(targetItem.actualWeightKg) ||
    targetItem.actualWeightKg < 0
  ) {
    throw new ApiError(
      400,
      `Actual collected weight is missing or invalid for category "${targetItem.categoryName}".`
    );
  }

  const actualCollectedWeightKg = cleanWeight(Number(targetItem.actualWeightKg));
  const recycledWeightKg = cleanWeight(Number(input.recycledWeightKg));

  if (!Number.isFinite(recycledWeightKg) || recycledWeightKg < 0) {
    throw new ApiError(
      400,
      'Recyclable weight (kg) must be a valid non-negative number.'
    );
  }

  if (recycledWeightKg > actualCollectedWeightKg) {
    throw new ApiError(
      400,
      `Recyclable weight (${recycledWeightKg} kg) cannot exceed the actual collected weight (${actualCollectedWeightKg} kg).`
    );
  }

  const computedNonRecycledWeightKg = cleanWeight(
    actualCollectedWeightKg - recycledWeightKg
  );

  if (input.nonRecycledWeightKg !== undefined) {
    const providedNonRecycled = cleanWeight(Number(input.nonRecycledWeightKg));
    if (!Number.isFinite(providedNonRecycled) || providedNonRecycled < 0) {
      throw new ApiError(
        400,
        'Non-recyclable weight (kg) must be a valid non-negative number.'
      );
    }

    if (
      !weightsMatchActual(
        recycledWeightKg,
        providedNonRecycled,
        actualCollectedWeightKg
      )
    ) {
      throw new ApiError(
        400,
        `Recyclable weight (${recycledWeightKg} kg) + Non-recyclable weight (${providedNonRecycled} kg) must equal the actual collected weight (${actualCollectedWeightKg} kg).`
      );
    }
  }

  const nonRecycledWeightKg = computedNonRecycledWeightKg;

  const reqIdStr = objectId.toHexString();
  const existingRecord = await recordsCol.findOne({
    requestId: reqIdStr,
    categoryId,
  });

  if (existingRecord?.status === 'PROCESSED') {
    throw new ApiError(
      400,
      `Recycling for category "${targetItem.categoryName}" has already been processed.`
    );
  }

  let recyclingCenterId: string | undefined;
  let recyclingCenterName: string | undefined;

  if (input.recyclingCenterId) {
    const centerObjId = parseObjectId(
      input.recyclingCenterId,
      'recycling center ID'
    );
    const centersCol = getRecyclingCentersCollection();
    const center = await centersCol.findOne({ _id: centerObjId });
    if (!center) {
      throw new ApiError(404, 'Selected recycling center was not found.');
    }
    if (String(center.status).toLowerCase() !== 'active') {
      throw new ApiError(
        400,
        `Recycling center "${center.name}" is inactive and cannot be selected.`
      );
    }
    recyclingCenterId = center._id.toHexString();
    recyclingCenterName = center.name;
  }

  const now = new Date();
  const nowIso = now.toISOString();

  // Atomic conditional upsert prevents duplicate processing of the same category
  try {
    const savedDoc = await recordsCol.findOneAndUpdate(
      {
        requestId: reqIdStr,
        categoryId,
        status: { $ne: 'PROCESSED' },
      },
      {
        $set: {
          requestId: reqIdStr,
          requestNumber: existing.requestNumber,
          categoryId,
          categoryName: targetItem.categoryName,
          actualCollectedWeightKg,
          recycledWeightKg,
          nonRecycledWeightKg,
          ...(recyclingCenterId ? { recyclingCenterId } : {}),
          ...(recyclingCenterName ? { recyclingCenterName } : {}),
          ...(input.notes ? { notes: input.notes } : {}),
          status: 'PROCESSED',
          operatorId: operatorUser.id,
          processedByName: operatorUser.name,
          processedAt: nowIso,
          updatedAt: now,
        },
        $setOnInsert: {
          createdAt: now,
        },
      },
      { upsert: true, returnDocument: 'after' }
    );

    if (!savedDoc) {
      throw new ApiError(
        409,
        `Recycling for category "${targetItem.categoryName}" has already been processed.`
      );
    }
  } catch (error: unknown) {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      (error as { code?: number }).code === 11000
    ) {
      throw new ApiError(
        409,
        `Recycling for category "${targetItem.categoryName}" has already been processed.`
      );
    }
    throw error;
  }

  // Keep request status as PAID while categories are being processed until Operator explicitly marks COMPLETED
  await requestsCol.updateOne(
    { _id: objectId },
    { $set: { updatedAt: now } }
  );

  const updatedReq = await requestsCol.findOne({ _id: objectId });
  if (!updatedReq) {
    throw new ApiError(404, 'Pickup request not found.');
  }

  return buildRecyclingDetail(updatedReq);
};

export const completeOperatorRecyclingRequest = async (
  operatorUser: AuthUser,
  requestId: string
): Promise<OperatorRecyclingDetail> => {
  const objectId = parseObjectId(requestId, 'pickup request ID');
  const requestsCol = getPickupRequestsCollection();
  const recordsCol = getRecyclingRecordsCollection();

  const existing = await requestsCol.findOne({ _id: objectId });
  if (!existing) {
    throw new ApiError(404, 'Pickup request not found.');
  }

  verifyOperatorOwnership(existing, operatorUser.id);

  // Payment gate first: completion is only ever allowed once the customer has
  // actually paid (paymentStatus PAID + Stripe-verified payment record below).
  if (existing.paymentStatus !== 'PAID') {
    throw new ApiError(
      400,
      `Only paid collection requests can be marked as completed. Current payment status is "${existing.paymentStatus}".`
    );
  }

  await verifyPaidForRecycling(existing);

  if (existing.status === 'COMPLETED') {
    throw new ApiError(
      400,
      'This collection request has already been marked as completed.'
    );
  }

  if (!COMPLETION_ELIGIBLE_STATUSES.includes(existing.status)) {
    throw new ApiError(
      400,
      `Cannot complete request with status "${existing.status}". Only requests with status ${COMPLETION_ELIGIBLE_STATUSES.join(' or ')} can be marked as completed.`
    );
  }

  const items = existing.items ?? [];
  if (items.length === 0) {
    throw new ApiError(
      400,
      'Cannot complete a collection request with no waste categories.'
    );
  }

  const reqIdStr = objectId.toHexString();
  const recordDocs = await recordsCol.find({ requestId: reqIdStr }).toArray();
  const recordMap = new Map(recordDocs.map((r) => [r.categoryId, r]));

  const unprocessedCategories: string[] = [];

  for (const item of items) {
    const rec = recordMap.get(item.categoryId);
    if (!rec || rec.status !== 'PROCESSED') {
      unprocessedCategories.push(item.categoryName);
      continue;
    }

    const actualWeight = Number(item.actualWeightKg ?? -1);
    const recycled = Number(rec.recycledWeightKg ?? -1);
    const nonRecycled = Number(rec.nonRecycledWeightKg ?? -1);

    if (
      actualWeight < 0 ||
      recycled < 0 ||
      nonRecycled < 0 ||
      !weightsMatchActual(recycled, nonRecycled, actualWeight)
    ) {
      throw new ApiError(
        400,
        `Invalid weight calculation found for category "${item.categoryName}".`
      );
    }
  }

  if (unprocessedCategories.length > 0) {
    throw new ApiError(
      400,
      `Cannot complete request. Pending categories still require recycling processing: ${unprocessedCategories.join(', ')}.`
    );
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const timelineEntry: PickupRequestTimelineEntry = {
    action: 'COMPLETED',
    actorId: operatorUser.id,
    actorName: operatorUser.name,
    actorRole: 'operator',
    note: 'All waste categories processed and request marked as COMPLETED.',
    timestamp: nowIso,
  };

  // Atomic conditional update prevents concurrent duplicate completions
  const completedDoc = await requestsCol.findOneAndUpdate(
    {
      _id: objectId,
      paymentStatus: 'PAID',
      status: { $in: COMPLETION_ELIGIBLE_STATUSES },
    },
    {
      $set: {
        status: 'COMPLETED',
        completedAt: nowIso,
        completedBy: {
          id: operatorUser.id,
          name: operatorUser.name,
          email: operatorUser.email,
        },
        updatedAt: now,
      },
      $push: {
        timeline: timelineEntry,
      },
    },
    { returnDocument: 'after' }
  );

  if (!completedDoc) {
    throw new ApiError(
      409,
      'This collection request has already been completed or is no longer eligible.'
    );
  }

  await notifySafely({
    userId: existing.customerId,
    recipientRole: 'customer',
    type: 'RECYCLING_COMPLETED',
    title: 'Waste Recycling Completed',
    message: `Your collection request ${existing.requestNumber} has completed waste sorting and recycling processing.`,
    relatedRequestId: reqIdStr,
    requestNumber: existing.requestNumber,
    eventKey: `RECYCLING_COMPLETED:${reqIdStr}:${existing.customerId}`,
  });

  return buildRecyclingDetail(completedDoc);
};

export const listAdminRecyclingRecords = async (): Promise<
  OperatorRecyclingDetail[]
> => {
  const requestsCol = getPickupRequestsCollection();
  const docs = await requestsCol
    .find({
      paymentStatus: 'PAID',
      status: { $in: [...ELIGIBLE_RECYCLING_STATUSES] },
    })
    .sort({ updatedAt: -1 })
    .toArray();

  return Promise.all(docs.map((doc) => buildRecyclingDetail(doc)));
};

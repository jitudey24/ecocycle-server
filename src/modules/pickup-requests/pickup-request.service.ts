import crypto from 'node:crypto';
import { Filter, ObjectId } from 'mongodb';
import { getDB } from '../../config/db.js';
import { AuthUser } from '../../middlewares/auth.middleware.js';
import { ApiError } from '../../utils/ApiError.js';
import {
  buildPaginationMeta,
  escapeRegex as escapeRegexUtil,
} from '../../utils/pagination.js';
import { requireActiveAreaSnapshot } from '../areas/area.service.js';
import { getCategoriesCollection } from '../categories/category.model.js';
import { getPaymentsCollection } from '../payments/payment.model.js';
import {
  notifyManySafely,
  notifySafely,
  type CreateNotificationInput,
} from '../notifications/notification.service.js';
import { getUsersCollection } from '../operators/operator.model.js';
import { getRecyclingRecordsForRequest } from '../recycling/recycling.service.js';
import {
  AssignedOperatorSnapshot,
  FinalFeeBreakdownItem,
  FinalFeeSnapshot,
  getPickupRequestsCollection,
  PaymentStatus,
  PickupRequestDocument,
  PickupRequestDTO,
  PickupRequestItemSnapshot,
  PickupRequestStatus,
  PickupRequestTimelineEntry,
  toPickupRequestDTO,
} from './pickup-request.model.js';
import {
  AdminRequestQueryInput,
  CreatePickupRequestInput,
  OperatorRequestQueryInput,
  RecordCollectionInput,
  SchedulePickupInput,
} from './pickup-request.validation.js';

const COLLECTION_STARTED_STATUSES: PickupRequestStatus[] = [
  'COLLECTED',
  'AWAITING_PAYMENT',
  'PAID',
  'RECYCLING',
  'COMPLETED',
];

const roundUsd = (value: number): number => {
  return Math.round((value + Number.EPSILON) * 100) / 100;
};

const roundWeight = (value: number): number => {
  return Math.round((value + Number.EPSILON) * 100) / 100;
};

const parseObjectId = (id: string, label = 'ID'): ObjectId => {
  if (!ObjectId.isValid(id)) {
    throw new ApiError(400, `Invalid ${label}.`);
  }
  return new ObjectId(id);
};

const generateRequestNumber = (): string => {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const randomPart = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `ECO-${datePart}-${randomPart}`;
};

const escapeRegex = (value: string): string => {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
};

const findActiveOperator = async (
  operatorId: string
): Promise<AssignedOperatorSnapshot> => {
  const usersCol = getUsersCollection();
  const idFilter = ObjectId.isValid(operatorId)
    ? { $in: [new ObjectId(operatorId), operatorId] }
    : operatorId;

  const doc = await usersCol.findOne({ _id: idFilter });
  if (!doc) {
    throw new ApiError(404, 'Selected operator account was not found.');
  }

  if (doc.role !== 'operator') {
    throw new ApiError(400, 'Selected user does not have the operator role.');
  }

  if (doc.banned) {
    throw new ApiError(
      400,
      `Operator "${doc.name}" is currently inactive and cannot be assigned.`
    );
  }

  return {
    id: typeof doc._id === 'string' ? doc._id : doc._id.toHexString(),
    name: doc.name,
    email: doc.email,
    ...(doc.phone ? { phone: doc.phone } : {}),
  };
};

export const createPickupRequest = async (
  customerUser: AuthUser,
  input: CreatePickupRequestInput
): Promise<PickupRequestDTO> => {
  const categoryIds = input.items.map((item) =>
    parseObjectId(item.categoryId, 'category ID')
  );

  const categoriesCol = getCategoriesCollection();
  const categoryDocs = await categoriesCol
    .find({ _id: { $in: categoryIds } })
    .toArray();

  const categoryMap = new Map(
    categoryDocs.map((doc) => [doc._id.toHexString(), doc])
  );

  const itemSnapshots: PickupRequestItemSnapshot[] = [];
  let totalEstimatedWeightKg = 0;
  let totalEstimatedFee = 0;

  for (const item of input.items) {
    const categoryDoc = categoryMap.get(item.categoryId) as
      | ((typeof categoryDocs)[number] & { image?: string })
      | undefined;

    if (!categoryDoc) {
      throw new ApiError(404, 'One or more selected categories were not found.');
    }

    if (categoryDoc.status !== 'active') {
      throw new ApiError(
        400,
        `Category "${categoryDoc.name}" is currently inactive and cannot be selected.`
      );
    }

    const pricePerKg = Number(categoryDoc.pricePerKg ?? 0);
    if (!Number.isFinite(pricePerKg) || pricePerKg <= 0) {
      throw new ApiError(
        400,
        `Category "${categoryDoc.name}" does not have a valid unit price.`
      );
    }

    const estimatedFee =
      Math.round(item.estimatedWeightKg * pricePerKg * 100) / 100;

    totalEstimatedWeightKg += item.estimatedWeightKg;
    totalEstimatedFee += estimatedFee;

    itemSnapshots.push({
      categoryId: categoryDoc._id.toHexString(),
      categoryName: categoryDoc.name,
      categoryImage: categoryDoc.imageUrl || categoryDoc.image || '',
      estimatedWeightKg: item.estimatedWeightKg,
      pricePerKg,
      estimatedFee,
      ...(item.description ? { description: item.description } : {}),
      ...(item.wasteImageUrl ? { wasteImageUrl: item.wasteImageUrl } : {}),
    });
  }

  const areaSnapshot = await requireActiveAreaSnapshot(input.areaId);

  const requestsCol = getPickupRequestsCollection();
  const now = new Date();

  const initialTimeline: PickupRequestTimelineEntry[] = [
    {
      action: 'REQUESTED',
      actorId: customerUser.id,
      actorName: customerUser.name,
      actorRole: 'customer',
      note: 'Pickup request submitted by customer.',
      timestamp: now.toISOString(),
    },
  ];

  const doc: PickupRequestDocument = {
    requestNumber: generateRequestNumber(),
    customerId: customerUser.id,
    customer: {
      id: customerUser.id,
      name: customerUser.name,
      email: customerUser.email,
      ...(customerUser.phone ? { phone: customerUser.phone } : {}),
    },
    items: itemSnapshots,
    totalEstimatedWeightKg: Math.round(totalEstimatedWeightKg * 100) / 100,
    totalEstimatedFee: Math.round(totalEstimatedFee * 100) / 100,
    areaSnapshot,
    pickupAddress: input.pickupAddress,
    preferredDate: input.preferredDate,
    timeSlot: input.timeSlot,
    ...(input.instructions ? { instructions: input.instructions } : {}),
    status: 'REQUESTED',
    paymentStatus: 'UNPAID',
    timeline: initialTimeline,
    createdAt: now,
    updatedAt: now,
  };

  const result = await requestsCol.insertOne(doc);
  const createdIdStr = result.insertedId.toHexString();

  try {
    const adminDocs = await getUsersCollection()
      .find({ role: 'admin', banned: { $ne: true } })
      .toArray();

    if (adminDocs.length > 0) {
      const adminNotifications: CreateNotificationInput[] = adminDocs.map(
        (adminDoc) => {
          const adminId =
            typeof adminDoc._id === 'string'
              ? adminDoc._id
              : adminDoc._id.toHexString();

          return {
            userId: adminId,
            recipientRole: 'admin',
            type: 'NEW_REQUEST',
            title: 'New Collection Request',
            message: `${customerUser.name} submitted collection request ${doc.requestNumber} in ${areaSnapshot.areaName}.`,
            relatedRequestId: createdIdStr,
            requestNumber: doc.requestNumber,
            eventKey: `NEW_REQUEST:${createdIdStr}:${adminId}`,
          };
        }
      );
      await notifyManySafely(adminNotifications);
    }
  } catch (error) {
    console.error('[Notifications] Failed to notify admins for NEW_REQUEST:', error);
  }

  return toPickupRequestDTO({ ...doc, _id: result.insertedId });
};

export const listCustomerPickupRequests = async (
  customerId: string
): Promise<PickupRequestDTO[]> => {
  const requestsCol = getPickupRequestsCollection();
  const docs = await requestsCol
    .find({ customerId })
    .sort({ createdAt: -1 })
    .toArray();

  return docs.map((doc) => toPickupRequestDTO(doc));
};

export const getCustomerPickupRequestById = async (
  customerId: string,
  requestId: string
): Promise<PickupRequestDTO> => {
  const objectId = parseObjectId(requestId, 'pickup request ID');
  const requestsCol = getPickupRequestsCollection();

  const doc = await requestsCol.findOne({ _id: objectId });
  if (!doc) {
    throw new ApiError(404, 'Pickup request not found.');
  }

  if (doc.customerId !== customerId) {
    throw new ApiError(403, 'You do not have permission to view this request.');
  }

  const recyclingRecords =
    doc.paymentStatus === 'PAID'
      ? await getRecyclingRecordsForRequest(doc)
      : undefined;

  return toPickupRequestDTO(doc, recyclingRecords);
};

export const listAdminPickupRequests = async (
  filters: AdminRequestQueryInput
): Promise<{
  requests: PickupRequestDTO[];
  pagination: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}> => {
  const requestsCol = getPickupRequestsCollection();
  const andConditions: Filter<PickupRequestDocument>[] = [];

  if (filters.status) {
    andConditions.push({ status: filters.status });
  }

  if (filters.paymentStatus) {
    andConditions.push({ paymentStatus: filters.paymentStatus });
  }

  if (filters.operatorId) {
    if (filters.operatorId === 'unassigned') {
      andConditions.push({
        $or: [
          { operatorId: { $exists: false } },
          { operatorId: '' },
          { operatorId: null as unknown as string },
        ],
      });
    } else {
      const opCandidates: Array<string | ObjectId> = [filters.operatorId];
      if (ObjectId.isValid(filters.operatorId)) {
        opCandidates.push(new ObjectId(filters.operatorId));
      }
      andConditions.push({
        $or: [
          { operatorId: { $in: opCandidates as string[] } },
          { 'assignedOperator.id': filters.operatorId },
        ],
      });
    }
  }

  if (filters.areaId) {
    const areaCandidates: Array<string | ObjectId> = [filters.areaId];
    if (ObjectId.isValid(filters.areaId)) {
      areaCandidates.push(new ObjectId(filters.areaId));
    }
    andConditions.push({
      $or: [
        { 'areaSnapshot.areaId': filters.areaId },
        { areaId: { $in: areaCandidates } } as Filter<PickupRequestDocument>,
      ],
    });
  }

  if (filters.startDate || filters.endDate) {
    const dateFilter: Record<string, string> = {};
    if (filters.startDate) dateFilter.$gte = filters.startDate;
    if (filters.endDate) dateFilter.$lte = filters.endDate;
    andConditions.push({ preferredDate: dateFilter });
  }

  if (filters.search) {
    const pattern = escapeRegexUtil(filters.search);
    const searchOr: Filter<PickupRequestDocument>[] = [
      { requestNumber: { $regex: pattern, $options: 'i' } },
      { 'customer.name': { $regex: pattern, $options: 'i' } },
      { 'customer.email': { $regex: pattern, $options: 'i' } },
      { 'customer.phone': { $regex: pattern, $options: 'i' } },
      { pickupAddress: { $regex: pattern, $options: 'i' } },
      { 'areaSnapshot.areaName': { $regex: pattern, $options: 'i' } },
      { 'areaSnapshot.city': { $regex: pattern, $options: 'i' } },
      { 'assignedOperator.name': { $regex: pattern, $options: 'i' } },
      { status: { $regex: pattern, $options: 'i' } },
    ];
    if (ObjectId.isValid(filters.search)) {
      searchOr.push({ _id: new ObjectId(filters.search) });
    }
    andConditions.push({ $or: searchOr });
  }

  const query: Filter<PickupRequestDocument> =
    andConditions.length > 0 ? { $and: andConditions } : {};

  const total = await requestsCol.countDocuments(query);
  const { pagination, skip, limit } = buildPaginationMeta(
    total,
    filters.page,
    filters.limit
  );

  const sortDirection = filters.sortOrder === 'asc' ? 1 : -1;
  const docs = await requestsCol
    .find(query)
    .sort({ [filters.sortBy]: sortDirection, _id: -1 })
    .skip(skip)
    .limit(limit)
    .toArray();

  return {
    requests: docs.map((doc) => toPickupRequestDTO(doc)),
    pagination,
  };
};

export const getAdminPickupRequestById = async (
  requestId: string
): Promise<PickupRequestDTO> => {
  const objectId = parseObjectId(requestId, 'pickup request ID');
  const requestsCol = getPickupRequestsCollection();
  const doc = await requestsCol.findOne({ _id: objectId });

  if (!doc) {
    throw new ApiError(404, 'Pickup request not found.');
  }

  const recyclingRecords =
    doc.paymentStatus === 'PAID'
      ? await getRecyclingRecordsForRequest(doc)
      : undefined;

  return toPickupRequestDTO(doc, recyclingRecords);
};

export const approveAdminPickupRequest = async (
  requestId: string,
  operatorId: string,
  adminUser: AuthUser
): Promise<PickupRequestDTO> => {
  const objectId = parseObjectId(requestId, 'pickup request ID');
  const requestsCol = getPickupRequestsCollection();

  const existing = await requestsCol.findOne({ _id: objectId });
  if (!existing) {
    throw new ApiError(404, 'Pickup request not found.');
  }

  if (existing.status === 'REJECTED') {
    throw new ApiError(400, 'Cannot approve a rejected collection request.');
  }

  if (existing.status !== 'REQUESTED') {
    throw new ApiError(
      400,
      `Cannot approve a request with status "${existing.status}". Only REQUESTED requests can be approved.`
    );
  }

  const operator = await findActiveOperator(operatorId);
  const now = new Date();
  const timelineEntry: PickupRequestTimelineEntry = {
    action: 'APPROVED',
    actorId: adminUser.id,
    actorName: adminUser.name,
    actorRole: 'admin',
    note: `Approved and assigned to operator ${operator.name}.`,
    timestamp: now.toISOString(),
  };

  await requestsCol.updateOne(
    { _id: objectId },
    {
      $set: {
        status: 'APPROVED',
        operatorId: operator.id,
        assignedOperator: operator,
        approvedBy: {
          id: adminUser.id,
          name: adminUser.name,
          email: adminUser.email,
          at: now.toISOString(),
        },
        updatedAt: now,
      },
      $push: {
        timeline: timelineEntry,
      },
    }
  );

  const reqIdStr = objectId.toHexString();
  await notifyManySafely([
    {
      userId: existing.customerId,
      recipientRole: 'customer',
      type: 'REQUEST_APPROVED',
      title: 'Pickup Request Approved',
      message: `Your request ${existing.requestNumber} was approved and assigned to ${operator.name}.`,
      relatedRequestId: reqIdStr,
      requestNumber: existing.requestNumber,
      eventKey: `REQUEST_APPROVED:${reqIdStr}:${existing.customerId}`,
    },
    {
      userId: operator.id,
      recipientRole: 'operator',
      type: 'REQUEST_ASSIGNED',
      title: 'New Pickup Assigned',
      message: `You have been assigned collection request ${existing.requestNumber} in ${existing.areaSnapshot.areaName}.`,
      relatedRequestId: reqIdStr,
      requestNumber: existing.requestNumber,
      eventKey: `REQUEST_ASSIGNED:${reqIdStr}:${operator.id}`,
    },
  ]);

  const updated = await requestsCol.findOne({ _id: objectId });
  if (!updated) {
    throw new ApiError(404, 'Pickup request not found.');
  }

  return toPickupRequestDTO(updated);
};

export const rejectAdminPickupRequest = async (
  requestId: string,
  reason: string,
  adminUser: AuthUser
): Promise<PickupRequestDTO> => {
  const objectId = parseObjectId(requestId, 'pickup request ID');
  const requestsCol = getPickupRequestsCollection();

  const existing = await requestsCol.findOne({ _id: objectId });
  if (!existing) {
    throw new ApiError(404, 'Pickup request not found.');
  }

  if (existing.status === 'REJECTED') {
    throw new ApiError(400, 'This collection request has already been rejected.');
  }

  if (
    COLLECTION_STARTED_STATUSES.includes(existing.status) ||
    existing.status === 'CANCELLED'
  ) {
    throw new ApiError(
      400,
      `Cannot reject a request after collection has reached "${existing.status}".`
    );
  }

  const now = new Date();
  const timelineEntry: PickupRequestTimelineEntry = {
    action: 'REJECTED',
    actorId: adminUser.id,
    actorName: adminUser.name,
    actorRole: 'admin',
    note: reason,
    timestamp: now.toISOString(),
  };

  await requestsCol.updateOne(
    { _id: objectId },
    {
      $set: {
        status: 'REJECTED',
        rejectionReason: reason,
        rejectedBy: {
          id: adminUser.id,
          name: adminUser.name,
          email: adminUser.email,
          at: now.toISOString(),
        },
        updatedAt: now,
      },
      $push: {
        timeline: timelineEntry,
      },
    }
  );

  await notifySafely({
    userId: existing.customerId,
    recipientRole: 'customer',
    type: 'REQUEST_REJECTED',
    title: 'Pickup Request Rejected',
    message: `Your request ${existing.requestNumber} was rejected: ${reason}`,
    relatedRequestId: objectId.toHexString(),
    requestNumber: existing.requestNumber,
    eventKey: `REQUEST_REJECTED:${objectId.toHexString()}:${existing.customerId}`,
  });

  const updated = await requestsCol.findOne({ _id: objectId });
  if (!updated) {
    throw new ApiError(404, 'Pickup request not found.');
  }

  return toPickupRequestDTO(updated);
};

export const reassignAdminPickupRequest = async (
  requestId: string,
  operatorId: string,
  adminUser: AuthUser
): Promise<PickupRequestDTO> => {
  const objectId = parseObjectId(requestId, 'pickup request ID');
  const requestsCol = getPickupRequestsCollection();

  const existing = await requestsCol.findOne({ _id: objectId });
  if (!existing) {
    throw new ApiError(404, 'Pickup request not found.');
  }

  if (
    !['APPROVED', 'ASSIGNED', 'SCHEDULED'].includes(existing.status)
  ) {
    throw new ApiError(
      400,
      `Cannot reassign operator when request status is "${existing.status}".`
    );
  }

  const newOperator = await findActiveOperator(operatorId);
  const previousOperator = existing.assignedOperator;

  if (existing.operatorId === newOperator.id) {
    throw new ApiError(
      400,
      `Operator "${newOperator.name}" is already assigned to this request.`
    );
  }

  const now = new Date();
  const timelineEntry: PickupRequestTimelineEntry = {
    action: 'REASSIGNED',
    actorId: adminUser.id,
    actorName: adminUser.name,
    actorRole: 'admin',
    note: previousOperator
      ? `Reassigned from ${previousOperator.name} to ${newOperator.name}.`
      : `Assigned to ${newOperator.name}.`,
    timestamp: now.toISOString(),
  };

  await requestsCol.updateOne(
    { _id: objectId },
    {
      $set: {
        operatorId: newOperator.id,
        assignedOperator: newOperator,
        updatedAt: now,
      },
      $push: {
        timeline: timelineEntry,
      },
    }
  );

  const reqIdStr = objectId.toHexString();
  await notifySafely({
    userId: newOperator.id,
    recipientRole: 'operator',
    type: 'REQUEST_REASSIGNED',
    title: 'Pickup Request Assigned',
    message: `You have been assigned collection request ${existing.requestNumber} in ${existing.areaSnapshot.areaName}.`,
    relatedRequestId: reqIdStr,
    requestNumber: existing.requestNumber,
    eventKey: `REQUEST_REASSIGNED:${reqIdStr}:${newOperator.id}:${now.toISOString()}`,
  });

  const updated = await requestsCol.findOne({ _id: objectId });
  if (!updated) {
    throw new ApiError(404, 'Pickup request not found.');
  }

  return toPickupRequestDTO(updated);
};

export const deleteAdminPickupRequest = async (
  requestId: string
): Promise<{ deletedId: string }> => {
  const objectId = parseObjectId(requestId, 'pickup request ID');
  const requestsCol = getPickupRequestsCollection();

  const existing = await requestsCol.findOne({ _id: objectId });
  if (!existing) {
    throw new ApiError(404, 'Pickup request not found.');
  }

  if (
    COLLECTION_STARTED_STATUSES.includes(existing.status) ||
    existing.paymentStatus === 'PAID'
  ) {
    throw new ApiError(
      409,
      'Cannot delete a request that has already been collected, completed, or paid.'
    );
  }

  const db = getDB();
  const idStr = objectId.toHexString();
  const relatedFilter = {
    $or: [
      { pickupRequestId: idStr },
      { pickupRequestId: objectId },
      { requestId: idStr },
      { requestId: objectId },
    ],
  };

  const [recyclingCount, paymentCount] = await Promise.all([
    db.collection('recycling_records').countDocuments(relatedFilter),
    db.collection('payments').countDocuments(relatedFilter),
  ]);

  if (recyclingCount > 0 || paymentCount > 0) {
    throw new ApiError(
      409,
      'Cannot delete this request because associated collection or payment records exist.'
    );
  }

  await requestsCol.deleteOne({ _id: objectId });
  return { deletedId: idStr };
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

export const listOperatorPickupRequests = async (
  operatorId: string,
  filters: OperatorRequestQueryInput
): Promise<{
  requests: PickupRequestDTO[];
  pagination: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}> => {
  const requestsCol = getPickupRequestsCollection();
  const andConditions: Filter<PickupRequestDocument>[] = [
    buildOperatorOwnershipFilter(operatorId),
  ];

  if (filters.status) {
    andConditions.push({ status: filters.status });
  }

  if (filters.paymentStatus) {
    andConditions.push({ paymentStatus: filters.paymentStatus });
  }

  if (filters.startDate || filters.endDate) {
    const dateFilter: Record<string, string> = {};
    if (filters.startDate) dateFilter.$gte = filters.startDate;
    if (filters.endDate) dateFilter.$lte = filters.endDate;
    andConditions.push({ preferredDate: dateFilter });
  }

  if (filters.search) {
    const pattern = escapeRegexUtil(filters.search);
    const searchOr: Filter<PickupRequestDocument>[] = [
      { requestNumber: { $regex: pattern, $options: 'i' } },
      { 'customer.name': { $regex: pattern, $options: 'i' } },
      { 'customer.phone': { $regex: pattern, $options: 'i' } },
      { pickupAddress: { $regex: pattern, $options: 'i' } },
      { 'areaSnapshot.areaName': { $regex: pattern, $options: 'i' } },
      { 'areaSnapshot.city': { $regex: pattern, $options: 'i' } },
    ];
    if (ObjectId.isValid(filters.search)) {
      searchOr.push({ _id: new ObjectId(filters.search) });
    }
    andConditions.push({ $or: searchOr });
  }

  const query: Filter<PickupRequestDocument> =
    andConditions.length === 1 ? andConditions[0] : { $and: andConditions };

  const total = await requestsCol.countDocuments(query);
  const { pagination, skip, limit } = buildPaginationMeta(
    total,
    filters.page,
    filters.limit
  );

  const sortDirection = filters.sortOrder === 'asc' ? 1 : -1;
  const docs = await requestsCol
    .find(query)
    .sort({ [filters.sortBy]: sortDirection, _id: -1 })
    .skip(skip)
    .limit(limit)
    .toArray();

  return {
    requests: docs.map((doc) => toPickupRequestDTO(doc)),
    pagination,
  };
};

export const getOperatorPickupRequestById = async (
  operatorId: string,
  requestId: string
): Promise<PickupRequestDTO> => {
  const objectId = parseObjectId(requestId, 'pickup request ID');
  const requestsCol = getPickupRequestsCollection();

  const doc = await requestsCol.findOne({ _id: objectId });
  if (!doc) {
    throw new ApiError(404, 'Pickup request not found.');
  }

  const assignedId = doc.operatorId
    ? String(doc.operatorId)
    : doc.assignedOperator?.id;
  if (!assignedId || assignedId !== operatorId) {
    throw new ApiError(
      403,
      'You do not have permission to view this collection request.'
    );
  }

  const recyclingRecords =
    doc.paymentStatus === 'PAID'
      ? await getRecyclingRecordsForRequest(doc)
      : undefined;

  return toPickupRequestDTO(doc, recyclingRecords);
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
      'You do not have permission to manage this collection request.'
    );
  }
};

export const scheduleOperatorPickupRequest = async (
  operatorUser: AuthUser,
  requestId: string,
  input: SchedulePickupInput
): Promise<PickupRequestDTO> => {
  const objectId = parseObjectId(requestId, 'pickup request ID');
  const requestsCol = getPickupRequestsCollection();

  const existing = await requestsCol.findOne({ _id: objectId });
  if (!existing) {
    throw new ApiError(404, 'Pickup request not found.');
  }

  verifyOperatorOwnership(existing, operatorUser.id);

  if (existing.status === 'SCHEDULED') {
    throw new ApiError(400, 'This pickup request has already been scheduled.');
  }

  if (existing.status !== 'APPROVED' && existing.status !== 'ASSIGNED') {
    throw new ApiError(
      400,
      `Cannot schedule a request with status "${existing.status}". Only approved or assigned requests can be scheduled.`
    );
  }

  const now = new Date();
  const timelineEntry: PickupRequestTimelineEntry = {
    action: 'SCHEDULED',
    actorId: operatorUser.id,
    actorName: operatorUser.name,
    actorRole: 'operator',
    note: `Pickup confirmed for ${input.confirmedDate} (${input.confirmedTimeSlot}).`,
    timestamp: now.toISOString(),
  };

  await requestsCol.updateOne(
    { _id: objectId },
    {
      $set: {
        status: 'SCHEDULED',
        confirmedDate: input.confirmedDate,
        confirmedTimeSlot: input.confirmedTimeSlot,
        scheduledAt: now.toISOString(),
        scheduledBy: {
          id: operatorUser.id,
          name: operatorUser.name,
          email: operatorUser.email,
        },
        updatedAt: now,
      },
      $push: {
        timeline: timelineEntry,
      },
    }
  );

  await notifySafely({
    userId: existing.customerId,
    recipientRole: 'customer',
    type: 'PICKUP_SCHEDULED',
    title: 'Pickup Schedule Confirmed',
    message: `Your pickup request ${existing.requestNumber} is scheduled for ${input.confirmedDate} (${input.confirmedTimeSlot}).`,
    relatedRequestId: objectId.toHexString(),
    requestNumber: existing.requestNumber,
    eventKey: `PICKUP_SCHEDULED:${objectId.toHexString()}:${existing.customerId}`,
  });

  const updated = await requestsCol.findOne({ _id: objectId });
  if (!updated) {
    throw new ApiError(404, 'Pickup request not found.');
  }

  return toPickupRequestDTO(updated);
};

export const recordOperatorWasteCollection = async (
  operatorUser: AuthUser,
  requestId: string,
  input: RecordCollectionInput,
  uploadedProofImageUrl?: string
): Promise<PickupRequestDTO> => {
  const objectId = parseObjectId(requestId, 'pickup request ID');
  const requestsCol = getPickupRequestsCollection();

  const existing = await requestsCol.findOne({ _id: objectId });
  if (!existing) {
    throw new ApiError(404, 'Pickup request not found.');
  }

  verifyOperatorOwnership(existing, operatorUser.id);

  if (
    existing.status === 'COLLECTED' ||
    existing.status === 'AWAITING_PAYMENT' ||
    existing.status === 'PAID' ||
    existing.status === 'RECYCLING' ||
    existing.status === 'COMPLETED'
  ) {
    throw new ApiError(
      400,
      'Waste collection has already been recorded for this request.'
    );
  }

  if (existing.status !== 'SCHEDULED') {
    throw new ApiError(
      400,
      `Cannot record waste collection when status is "${existing.status}". Please confirm the pickup schedule first.`
    );
  }

  const existingItems = existing.items ?? [];
  const existingCategoryIds = new Set(existingItems.map((i) => i.categoryId));
  const inputByCategoryId = new Map(
    input.items.map((item) => [item.categoryId, item.actualWeightKg])
  );

  for (const inputItem of input.items) {
    if (!existingCategoryIds.has(inputItem.categoryId)) {
      throw new ApiError(
        400,
        `Category ID "${inputItem.categoryId}" does not belong to this pickup request.`
      );
    }
  }

  for (const existingItem of existingItems) {
    if (!inputByCategoryId.has(existingItem.categoryId)) {
      throw new ApiError(
        400,
        `Actual collected weight is required for category "${existingItem.categoryName}".`
      );
    }
  }

  let totalActualWeightKg = 0;
  let totalActualFee = 0;

  const updatedItems: PickupRequestItemSnapshot[] = existingItems.map(
    (item) => {
      const actualWeightKg = inputByCategoryId.get(item.categoryId) ?? 0;
      const actualFee =
        Math.round(actualWeightKg * Number(item.pricePerKg) * 100) / 100;

      totalActualWeightKg += actualWeightKg;
      totalActualFee += actualFee;

      return {
        ...item,
        actualWeightKg,
        actualFee,
      };
    }
  );

  totalActualWeightKg = Math.round(totalActualWeightKg * 100) / 100;
  totalActualFee = Math.round(totalActualFee * 100) / 100;

  const proofImageUrl = uploadedProofImageUrl ?? input.proofImageUrl;
  const now = new Date();
  const timelineEntry: PickupRequestTimelineEntry = {
    action: 'COLLECTED',
    actorId: operatorUser.id,
    actorName: operatorUser.name,
    actorRole: 'operator',
    note: `Collected ${totalActualWeightKg} kg on ${input.collectionDate}.`,
    timestamp: now.toISOString(),
  };

  await requestsCol.updateOne(
    { _id: objectId },
    {
      $set: {
        status: 'COLLECTED',
        items: updatedItems,
        actualWeightKg: totalActualWeightKg,
        collection: {
          collectionDate: input.collectionDate,
          collectedAt: now.toISOString(),
          collectedBy: {
            id: operatorUser.id,
            name: operatorUser.name,
            email: operatorUser.email,
          },
          totalActualWeightKg,
          totalActualFee,
          ...(proofImageUrl ? { proofImageUrl } : {}),
          ...(input.notes ? { notes: input.notes } : {}),
        },
        updatedAt: now,
      },
      $push: {
        timeline: timelineEntry,
      },
    }
  );

  await notifySafely({
    userId: existing.customerId,
    recipientRole: 'customer',
    type: 'WASTE_COLLECTED',
    title: 'Waste Collected',
    message: `Your waste for request ${existing.requestNumber} (${totalActualWeightKg} kg) has been collected on ${input.collectionDate}.`,
    relatedRequestId: objectId.toHexString(),
    requestNumber: existing.requestNumber,
    eventKey: `WASTE_COLLECTED:${objectId.toHexString()}:${existing.customerId}`,
  });

  const updated = await requestsCol.findOne({ _id: objectId });
  if (!updated) {
    throw new ApiError(404, 'Pickup request not found.');
  }

  return toPickupRequestDTO(updated);
};

export interface CalculatedFinalFeePreview {
  requestId: string;
  requestNumber: string;
  status: PickupRequestStatus;
  paymentStatus: PaymentStatus;
  currency: 'USD';
  totalActualWeightKg: number;
  finalFee: number;
  breakdown: FinalFeeBreakdownItem[];
  calculatedAt: string;
  isConfirmed: boolean;
  confirmedAt?: string;
  confirmedBy?: {
    id: string;
    name: string;
    email: string;
  };
}

const calculateFinalFeeFromRequest = (
  doc: PickupRequestDocument
): {
  breakdown: FinalFeeBreakdownItem[];
  totalActualWeightKg: number;
  finalFee: number;
} => {
  if (!Array.isArray(doc.items) || doc.items.length === 0) {
    throw new ApiError(
      400,
      'Cannot calculate final fee because the pickup request has no category items.'
    );
  }

  let totalActualWeightKg = 0;
  let finalFee = 0;

  const breakdown: FinalFeeBreakdownItem[] = doc.items.map((item) => {
    const rawWeight = item.actualWeightKg;
    if (
      rawWeight === undefined ||
      rawWeight === null ||
      typeof rawWeight !== 'number' ||
      !Number.isFinite(rawWeight) ||
      rawWeight < 0
    ) {
      throw new ApiError(
        400,
        `Actual collected weight is missing or invalid for category "${item.categoryName}".`
      );
    }

    const rawPrice = item.pricePerKg;
    if (
      rawPrice === undefined ||
      rawPrice === null ||
      typeof rawPrice !== 'number' ||
      !Number.isFinite(rawPrice) ||
      rawPrice < 0
    ) {
      throw new ApiError(
        400,
        `Saved unit price is missing or invalid for category "${item.categoryName}".`
      );
    }

    const actualWeightKg = roundWeight(rawWeight);
    const pricePerKg = roundUsd(rawPrice);
    const subtotal = roundUsd(actualWeightKg * pricePerKg);

    totalActualWeightKg += actualWeightKg;
    finalFee = roundUsd(finalFee + subtotal);

    return {
      categoryId: item.categoryId,
      categoryName: item.categoryName,
      ...(item.categoryImage ? { categoryImage: item.categoryImage } : {}),
      actualWeightKg,
      pricePerKg,
      subtotal,
    };
  });

  return {
    breakdown,
    totalActualWeightKg: roundWeight(totalActualWeightKg),
    finalFee: roundUsd(finalFee),
  };
};

export const getOperatorFinalFeeBreakdown = async (
  operatorId: string,
  requestId: string
): Promise<CalculatedFinalFeePreview> => {
  const objectId = parseObjectId(requestId, 'pickup request ID');
  const requestsCol = getPickupRequestsCollection();

  const existing = await requestsCol.findOne({ _id: objectId });
  if (!existing) {
    throw new ApiError(404, 'Pickup request not found.');
  }

  verifyOperatorOwnership(existing, operatorId);

  if (existing.finalFeeDetails) {
    return {
      requestId: objectId.toHexString(),
      requestNumber: existing.requestNumber,
      status: existing.status,
      paymentStatus: existing.paymentStatus,
      currency: 'USD',
      totalActualWeightKg: existing.finalFeeDetails.totalActualWeightKg,
      finalFee: existing.finalFeeDetails.finalFee,
      breakdown: existing.finalFeeDetails.breakdown,
      calculatedAt: existing.finalFeeDetails.calculatedAt,
      isConfirmed: true,
      confirmedAt: existing.finalFeeDetails.confirmedAt,
      confirmedBy: existing.finalFeeDetails.confirmedBy,
    };
  }

  if (existing.status !== 'COLLECTED') {
    throw new ApiError(
      400,
      `Final fee can only be calculated after waste collection is recorded. Current status is "${existing.status}".`
    );
  }

  if (!existing.collection) {
    throw new ApiError(
      400,
      'Collection record is incomplete. Please record actual collected waste weights first.'
    );
  }

  const calculated = calculateFinalFeeFromRequest(existing);

  return {
    requestId: objectId.toHexString(),
    requestNumber: existing.requestNumber,
    status: existing.status,
    paymentStatus: existing.paymentStatus,
    currency: 'USD',
    totalActualWeightKg: calculated.totalActualWeightKg,
    finalFee: calculated.finalFee,
    breakdown: calculated.breakdown,
    calculatedAt: new Date().toISOString(),
    isConfirmed: false,
  };
};

export const confirmOperatorFinalFee = async (
  operatorUser: AuthUser,
  requestId: string
): Promise<PickupRequestDTO> => {
  const objectId = parseObjectId(requestId, 'pickup request ID');
  const requestsCol = getPickupRequestsCollection();

  const existing = await requestsCol.findOne({ _id: objectId });
  if (!existing) {
    throw new ApiError(404, 'Pickup request not found.');
  }

  verifyOperatorOwnership(existing, operatorUser.id);

  if (
    existing.status === 'AWAITING_PAYMENT' ||
    existing.status === 'COMPLETED' ||
    existing.finalFeeDetails
  ) {
    throw new ApiError(
      400,
      'Final collection fee has already been confirmed for this request.'
    );
  }

  if (existing.status !== 'COLLECTED') {
    throw new ApiError(
      400,
      `Cannot confirm final fee when request status is "${existing.status}". Waste collection must be recorded first.`
    );
  }

  if (!existing.collection) {
    throw new ApiError(
      400,
      'Cannot confirm final fee because actual collection data is incomplete.'
    );
  }

  const calculated = calculateFinalFeeFromRequest(existing);
  const subtotalByCategoryId = new Map(
    calculated.breakdown.map((entry) => [entry.categoryId, entry.subtotal])
  );

  // Preserve original estimatedWeightKg, pricePerKg, and estimatedFee snapshots
  const updatedItems: PickupRequestItemSnapshot[] = existing.items.map(
    (item) => ({
      ...item,
      actualFee: subtotalByCategoryId.get(item.categoryId) ?? 0,
    })
  );

  const now = new Date();
  const nowIso = now.toISOString();
  const finalFeeDetails: FinalFeeSnapshot = {
    finalFee: calculated.finalFee,
    currency: 'USD',
    totalActualWeightKg: calculated.totalActualWeightKg,
    breakdown: calculated.breakdown,
    calculatedAt: nowIso,
    confirmedAt: nowIso,
    confirmedBy: {
      id: operatorUser.id,
      name: operatorUser.name,
      email: operatorUser.email,
    },
  };

  const timelineEntry: PickupRequestTimelineEntry = {
    action: 'AWAITING_PAYMENT',
    actorId: operatorUser.id,
    actorName: operatorUser.name,
    actorRole: 'operator',
    note: `Final collection fee confirmed at $${calculated.finalFee.toFixed(2)} USD (${calculated.totalActualWeightKg} kg).`,
    timestamp: nowIso,
  };

  // Conditional atomic update prevents concurrent or duplicate confirmation
  const updatedDoc = await requestsCol.findOneAndUpdate(
    {
      _id: objectId,
      status: 'COLLECTED',
      finalFeeDetails: { $exists: false },
    },
    {
      $set: {
        status: 'AWAITING_PAYMENT',
        items: updatedItems,
        actualWeightKg: calculated.totalActualWeightKg,
        'collection.totalActualWeightKg': calculated.totalActualWeightKg,
        'collection.totalActualFee': calculated.finalFee,
        finalFee: calculated.finalFee,
        feeCurrency: 'USD',
        finalFeeCalculatedAt: nowIso,
        finalFeeDetails,
        updatedAt: now,
      },
      $push: {
        timeline: timelineEntry,
      },
    },
    { returnDocument: 'after' }
  );

  if (!updatedDoc) {
    throw new ApiError(
      409,
      'Final collection fee has already been confirmed for this request.'
    );
  }

  await notifySafely({
    userId: existing.customerId,
    recipientRole: 'customer',
    type: 'REQUEST_FINAL_FEE_CONFIRMED',
    title: 'Final Collection Fee Ready',
    message: `Final collection fee of $${calculated.finalFee.toFixed(2)} USD has been confirmed for request ${existing.requestNumber}.`,
    relatedRequestId: objectId.toHexString(),
    requestNumber: existing.requestNumber,
    eventKey: `REQUEST_FINAL_FEE_CONFIRMED:${objectId.toHexString()}:${existing.customerId}`,
  });

  return toPickupRequestDTO(updatedDoc);
};

/**
 * Operator "Mark as Completed" action for an assigned pickup request.
 *
 * Collection completion and recycling processing are separate workflows.
 * A request can be marked COMPLETED after its Stripe payment is verified;
 * pending recycling records remain available in the recycling workflow.
 */
export const completeOperatorPickupRequest = async (
  operatorUser: AuthUser,
  requestId: string
): Promise<PickupRequestDTO> => {
  const objectId = parseObjectId(requestId, 'pickup request ID');
  const requestsCol = getPickupRequestsCollection();
  const existing = await requestsCol.findOne({ _id: objectId });

  if (!existing) {
    throw new ApiError(404, 'Pickup request not found.');
  }

  verifyOperatorOwnership(existing, operatorUser.id);

  if (existing.status === 'COMPLETED') {
    throw new ApiError(
      409,
      'This collection request has already been marked as completed.'
    );
  }

  if (existing.paymentStatus !== 'PAID' || existing.status !== 'PAID') {
    throw new ApiError(
      400,
      'Only collection requests with a verified PAID status can be marked as completed.'
    );
  }

  // Never trust the request's paymentStatus alone. Confirm the successful
  // Stripe webhook created a verified local payment record for this request.
  const verifiedPayment = await getPaymentsCollection().findOne({
    requestId: objectId.toHexString(),
    status: 'PAID',
    verified: true,
  });

  if (!verifiedPayment) {
    throw new ApiError(
      400,
      'Verified Stripe payment record not found. Completion requires a verified payment.'
    );
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const timelineEntry: PickupRequestTimelineEntry = {
    action: 'COMPLETED',
    actorId: operatorUser.id,
    actorName: operatorUser.name,
    actorRole: 'operator',
    note: 'Waste collection marked as completed after verified customer payment. Recycling processing is tracked separately.',
    timestamp: nowIso,
  };

  const operatorIds: Array<string | ObjectId> = [operatorUser.id];
  if (ObjectId.isValid(operatorUser.id)) {
    operatorIds.push(new ObjectId(operatorUser.id));
  }

  // Re-check assignment and status in the atomic update to prevent a
  // reassignment or duplicate completion race between read and write.
  const completedDoc = await requestsCol.findOneAndUpdate(
    {
      _id: objectId,
      paymentStatus: 'PAID',
      status: 'PAID',
      $or: [
        { operatorId: { $in: operatorIds } },
        { 'assignedOperator.id': operatorUser.id },
      ],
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
      $push: { timeline: timelineEntry },
    },
    { returnDocument: 'after' }
  );

  if (!completedDoc) {
    throw new ApiError(
      409,
      'This collection request was reassigned, already completed, or is no longer eligible.'
    );
  }

  await notifySafely({
    userId: existing.customerId,
    recipientRole: 'customer',
    type: 'REQUEST_COMPLETED',
    title: 'Waste Collection Completed',
    message: `Your waste collection request ${existing.requestNumber} has been marked as completed. Recycling processing is tracked separately.`,
    relatedRequestId: objectId.toHexString(),
    requestNumber: existing.requestNumber,
    eventKey: `REQUEST_COMPLETED:${objectId.toHexString()}:${existing.customerId}`,
  });

  return toPickupRequestDTO(completedDoc);
};

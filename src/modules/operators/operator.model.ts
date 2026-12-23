import { Collection, ObjectId } from 'mongodb';
import { getDB } from '../../config/db.js';

export type OperatorAccountStatus = 'active' | 'inactive';

export interface UserDocument {
  _id: ObjectId | string;
  name: string;
  email: string;
  phone?: string | null;
  serviceZone?: string | null;
  role?: string;
  banned?: boolean | null;
  banReason?: string | null;
  createdAt?: Date | string;
  updatedAt?: Date | string;
}

export interface OperatorStats {
  assignedRequests: number;
  completedCollections: number;
  pendingCollections: number;
}

export interface OperatorDTO {
  id: string;
  name: string;
  email: string;
  phone: string;
  serviceArea: string;
  status: OperatorAccountStatus;
  assignedRequests: number;
  completedCollections: number;
  pendingCollections: number;
  joinedAt: string;
}

export interface OperatorAssignedRequestDTO {
  id: string;
  status: string;
  categoryName: string;
  areaName: string;
  scheduledDate: string;
  createdAt: string;
}

export interface OperatorDetailDTO extends OperatorDTO {
  requests: OperatorAssignedRequestDTO[];
}

export const USERS_COLLECTION = 'user';
export const PICKUP_REQUESTS_COLLECTION = 'pickup_requests';

export const getUsersCollection = (): Collection<UserDocument> => {
  return getDB().collection<UserDocument>(USERS_COLLECTION);
};

export const getPickupRequestsCollection = () => {
  return getDB().collection<Record<string, unknown>>(PICKUP_REQUESTS_COLLECTION);
};

const toIsoString = (value: unknown): string => {
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }
  return new Date().toISOString();
};

export const toOperatorDTO = (
  doc: UserDocument,
  stats: OperatorStats
): OperatorDTO => ({
  id: typeof doc._id === 'string' ? doc._id : doc._id.toHexString(),
  name: doc.name ?? '',
  email: doc.email ?? '',
  phone: doc.phone ?? '',
  serviceArea: doc.serviceZone ?? '',
  status: doc.banned ? 'inactive' : 'active',
  assignedRequests: stats.assignedRequests,
  completedCollections: stats.completedCollections,
  pendingCollections: stats.pendingCollections,
  joinedAt: toIsoString(doc.createdAt),
});

import { Collection, ObjectId } from 'mongodb';
import { getDB } from '../../config/db.js';

export type RecyclingCenterStatus = 'active' | 'inactive';

export interface RecyclingCenterDocument {
  _id?: ObjectId;
  name: string;
  address: string;
  city: string;
  contactPerson?: string;
  phone?: string;
  description?: string;
  status: RecyclingCenterStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface RecyclingCenterDTO {
  id: string;
  name: string;
  address: string;
  city: string;
  contactPerson?: string;
  phone?: string;
  description?: string;
  status: RecyclingCenterStatus;
  usageCount: number;
  isUsed: boolean;
  createdAt: string;
  updatedAt: string;
}

export const RECYCLING_CENTERS_COLLECTION = 'recycling_centers';

export const getRecyclingCentersCollection =
  (): Collection<RecyclingCenterDocument> => {
    return getDB().collection<RecyclingCenterDocument>(
      RECYCLING_CENTERS_COLLECTION
    );
  };

const toIsoString = (value: unknown): string => {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return new Date().toISOString();
};

export const toRecyclingCenterDTO = (
  doc: RecyclingCenterDocument & { _id: ObjectId },
  usageCount = 0
): RecyclingCenterDTO => ({
  id: doc._id.toHexString(),
  name: doc.name,
  address: doc.address ?? '',
  city: doc.city ?? '',
  ...(doc.contactPerson ? { contactPerson: doc.contactPerson } : {}),
  ...(doc.phone ? { phone: doc.phone } : {}),
  ...(doc.description ? { description: doc.description } : {}),
  status: doc.status === 'inactive' ? 'inactive' : 'active',
  usageCount,
  isUsed: usageCount > 0,
  createdAt: toIsoString(doc.createdAt),
  updatedAt: toIsoString(doc.updatedAt),
});

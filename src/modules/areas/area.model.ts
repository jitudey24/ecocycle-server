import { Collection, ObjectId } from 'mongodb';
import { getDB } from '../../config/db.js';

export type AreaStatus = 'active' | 'inactive';

export interface AreaDocument {
  _id?: ObjectId;
  name: string;
  code?: string;
  city: string;
  description: string;
  status: AreaStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface AreaDTO {
  id: string;
  name: string;
  code?: string;
  city: string;
  description: string;
  status: AreaStatus;
  usageCount: number;
  isUsed: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * Immutable snapshot stored inside pickup requests so historical records
 * keep their original area name and city even if the area is edited or deactivated.
 */
export interface AreaSnapshot {
  areaId: string;
  areaName: string;
  city: string;
  description: string;
}

export const AREAS_COLLECTION = 'areas';
export const PICKUP_REQUESTS_COLLECTION = 'pickup_requests';

export const getAreasCollection = (): Collection<AreaDocument> => {
  return getDB().collection<AreaDocument>(AREAS_COLLECTION);
};

export const getPickupRequestsCollection = () => {
  return getDB().collection<Record<string, unknown>>(PICKUP_REQUESTS_COLLECTION);
};

export const toAreaSnapshot = (
  area: Pick<AreaDTO, 'id' | 'name' | 'city' | 'description'>
): AreaSnapshot => ({
  areaId: area.id,
  areaName: area.name,
  city: area.city,
  description: area.description,
});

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

export const toAreaDTO = (
  doc: AreaDocument & { _id: ObjectId },
  usageCount = 0
): AreaDTO => ({
  id: doc._id.toHexString(),
  name: doc.name,
  ...(doc.code ? { code: doc.code } : {}),
  city: doc.city,
  description: doc.description,
  status: doc.status === 'inactive' ? 'inactive' : 'active',
  usageCount,
  isUsed: usageCount > 0,
  createdAt: toIsoString(doc.createdAt),
  updatedAt: toIsoString(doc.updatedAt),
});

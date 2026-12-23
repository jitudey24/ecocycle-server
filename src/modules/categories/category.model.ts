import { Collection, ObjectId } from 'mongodb';
import { getDB } from '../../config/db.js';

export type CategoryStatus = 'active' | 'inactive';

export interface CategoryDocument {
  _id?: ObjectId;
  name: string;
  description: string;
  imageUrl: string;
  pricePerKg: number;
  status: CategoryStatus;
  examples?: string[];
  createdAt: Date;
  updatedAt: Date;
}

export interface CategoryDTO {
  id: string;
  name: string;
  description: string;
  imageUrl: string;
  pricePerKg: number;
  status: CategoryStatus;
  examples?: string[];
  usageCount: number;
  isUsed: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * Immutable snapshot stored inside collection requests when created,
 * ensuring category edits or deactivations never alter historical requests.
 */
export interface CategorySnapshot {
  categoryId: string;
  categoryName: string;
  pricePerKg: number;
}

export const CATEGORIES_COLLECTION = 'categories';
export const PICKUP_REQUESTS_COLLECTION = 'pickup_requests';

export const getCategoriesCollection = (): Collection<CategoryDocument> => {
  return getDB().collection<CategoryDocument>(CATEGORIES_COLLECTION);
};

export const getPickupRequestsCollection = () => {
  return getDB().collection<Record<string, unknown>>(PICKUP_REQUESTS_COLLECTION);
};

export const toCategorySnapshot = (
  category: Pick<CategoryDTO, 'id' | 'name' | 'pricePerKg'>
): CategorySnapshot => ({
  categoryId: category.id,
  categoryName: category.name,
  pricePerKg: category.pricePerKg,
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

export const toCategoryDTO = (
  doc: CategoryDocument & { _id: ObjectId },
  usageCount = 0
): CategoryDTO => {
  const legacyDoc = doc as CategoryDocument & {
    image?: string;
    acceptedWaste?: string[];
  };
  const rawExamples = doc.examples ?? legacyDoc.acceptedWaste;
  const examples = Array.isArray(rawExamples)
    ? rawExamples.filter(
        (item): item is string => typeof item === 'string' && item.trim().length > 0
      )
    : undefined;

  return {
    id: doc._id.toHexString(),
    name: doc.name,
    description: doc.description,
    imageUrl: doc.imageUrl || legacyDoc.image || '',
    pricePerKg: Number(doc.pricePerKg ?? 0),
    status: doc.status === 'inactive' ? 'inactive' : 'active',
    ...(examples && examples.length > 0 ? { examples } : {}),
    usageCount,
    isUsed: usageCount > 0,
    createdAt: toIsoString(doc.createdAt),
    updatedAt: toIsoString(doc.updatedAt),
  };
};

import { Collection, ObjectId } from 'mongodb';
import { getDB } from '../../config/db.js';
export {
  getRecyclingCentersCollection,
  RECYCLING_CENTERS_COLLECTION,
  toRecyclingCenterDTO,
  type RecyclingCenterDocument,
  type RecyclingCenterDTO,
} from '../recycling-centers/recycling-center.model.js';

export const RECYCLING_PROCESSING_STATUSES = ['PENDING', 'PROCESSED'] as const;
export type RecyclingProcessingStatus =
  (typeof RECYCLING_PROCESSING_STATUSES)[number];

export const RECYCLING_RECORDS_COLLECTION = 'recycling_records';

export interface RecyclingRecordDocument {
  _id?: ObjectId;
  requestId: string;
  requestNumber: string;
  categoryId: string;
  categoryName: string;
  actualCollectedWeightKg: number;
  recycledWeightKg: number;
  nonRecycledWeightKg: number;
  recyclingCenterId?: string;
  recyclingCenterName?: string;
  notes?: string;
  status: RecyclingProcessingStatus;
  operatorId: string;
  processedByName?: string;
  processedAt: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface RecyclingRecordDTO {
  id?: string;
  requestId: string;
  requestNumber: string;
  categoryId: string;
  categoryName: string;
  categoryImage?: string;
  actualCollectedWeightKg: number;
  recycledWeightKg?: number;
  nonRecycledWeightKg?: number;
  recyclingCenterId?: string;
  recyclingCenterName?: string;
  notes?: string;
  status: RecyclingProcessingStatus;
  operatorId?: string;
  processedByName?: string;
  processedAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export const getRecyclingRecordsCollection =
  (): Collection<RecyclingRecordDocument> => {
    return getDB().collection<RecyclingRecordDocument>(
      RECYCLING_RECORDS_COLLECTION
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

export const toRecyclingRecordDTO = (
  doc: RecyclingRecordDocument & { _id: ObjectId },
  categoryImage?: string
): RecyclingRecordDTO => ({
  id: doc._id.toHexString(),
  requestId: doc.requestId,
  requestNumber: doc.requestNumber,
  categoryId: doc.categoryId,
  categoryName: doc.categoryName,
  ...(categoryImage ? { categoryImage } : {}),
  actualCollectedWeightKg: Number(doc.actualCollectedWeightKg ?? 0),
  recycledWeightKg: Number(doc.recycledWeightKg ?? 0),
  nonRecycledWeightKg: Number(doc.nonRecycledWeightKg ?? 0),
  ...(doc.recyclingCenterId
    ? { recyclingCenterId: doc.recyclingCenterId }
    : {}),
  ...(doc.recyclingCenterName
    ? { recyclingCenterName: doc.recyclingCenterName }
    : {}),
  ...(doc.notes ? { notes: doc.notes } : {}),
  status: doc.status === 'PROCESSED' ? 'PROCESSED' : 'PENDING',
  operatorId: doc.operatorId,
  ...(doc.processedByName ? { processedByName: doc.processedByName } : {}),
  processedAt: doc.processedAt,
  createdAt: toIsoString(doc.createdAt),
  updatedAt: toIsoString(doc.updatedAt),
});

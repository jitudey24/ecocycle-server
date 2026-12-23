import { Collection, ObjectId } from 'mongodb';
import { getDB } from '../../config/db.js';
import { AreaSnapshot } from '../areas/area.model.js';
import type { RecyclingRecordDTO } from '../recycling/recycling.model.js';

export const PICKUP_REQUEST_STATUSES = [
  'REQUESTED',
  'APPROVED',
  'REJECTED',
  'ASSIGNED',
  'SCHEDULED',
  'COLLECTED',
  'AWAITING_PAYMENT',
  'PAID',
  'RECYCLING',
  'COMPLETED',
  'CANCELLED',
] as const;

export type PickupRequestStatus = (typeof PICKUP_REQUEST_STATUSES)[number];

export const PAYMENT_STATUSES = ['UNPAID', 'PENDING', 'PAID', 'FAILED'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export interface PickupRequestItemSnapshot {
  categoryId: string;
  categoryName: string;
  categoryImage: string;
  estimatedWeightKg: number;
  pricePerKg: number;
  estimatedFee: number;
  actualWeightKg?: number;
  actualFee?: number;
  description?: string;
  wasteImageUrl?: string;
}

export interface CollectionRecordSnapshot {
  collectionDate: string;
  collectedAt: string;
  collectedBy: {
    id: string;
    name: string;
    email: string;
  };
  totalActualWeightKg: number;
  totalActualFee: number;
  proofImageUrl?: string;
  notes?: string;
}

export interface FinalFeeBreakdownItem {
  categoryId: string;
  categoryName: string;
  categoryImage?: string;
  actualWeightKg: number;
  pricePerKg: number;
  subtotal: number;
}

export interface FinalFeeSnapshot {
  finalFee: number;
  currency: 'USD';
  totalActualWeightKg: number;
  breakdown: FinalFeeBreakdownItem[];
  calculatedAt: string;
  confirmedAt: string;
  confirmedBy: {
    id: string;
    name: string;
    email: string;
  };
}

export interface CustomerSnapshot {
  id: string;
  name: string;
  email: string;
  phone?: string | null;
}

export interface AssignedOperatorSnapshot {
  id: string;
  name: string;
  email: string;
  phone?: string | null;
}

export interface AdminActionSnapshot {
  id: string;
  name: string;
  email: string;
  at: string;
}

export interface CompletedBySnapshot {
  id: string;
  name: string;
  email: string;
}

export interface PickupRequestTimelineEntry {
  action: string;
  actorId: string;
  actorName: string;
  actorRole: string;
  note?: string;
  timestamp: string;
}

export interface PickupRequestDocument {
  _id?: ObjectId;
  requestNumber: string;
  customerId: string;
  customer: CustomerSnapshot;
  items: PickupRequestItemSnapshot[];
  totalEstimatedWeightKg: number;
  totalEstimatedFee: number;
  areaSnapshot: AreaSnapshot;
  pickupAddress: string;
  preferredDate: string;
  timeSlot: string;
  instructions?: string;
  status: PickupRequestStatus;
  paymentStatus: PaymentStatus;
  operatorId?: string;
  assignedOperator?: AssignedOperatorSnapshot;
  approvedBy?: AdminActionSnapshot;
  rejectedBy?: AdminActionSnapshot;
  rejectionReason?: string;
  confirmedDate?: string;
  confirmedTimeSlot?: string;
  scheduledAt?: string;
  scheduledBy?: {
    id: string;
    name: string;
    email: string;
  };
  actualWeightKg?: number;
  collection?: CollectionRecordSnapshot;
  finalFee?: number;
  feeCurrency?: 'USD';
  finalFeeCalculatedAt?: string;
  finalFeeDetails?: FinalFeeSnapshot;
  paidAt?: string;
  completedAt?: string;
  completedBy?: CompletedBySnapshot;
  timeline?: PickupRequestTimelineEntry[];
  createdAt: Date;
  updatedAt: Date;
}

export interface PickupRequestDTO {
  id: string;
  requestNumber: string;
  customerId: string;
  customer: CustomerSnapshot;
  items: PickupRequestItemSnapshot[];
  totalEstimatedWeightKg: number;
  totalEstimatedFee: number;
  areaSnapshot: AreaSnapshot;
  pickupAddress: string;
  preferredDate: string;
  timeSlot: string;
  instructions?: string;
  status: PickupRequestStatus;
  paymentStatus: PaymentStatus;
  operatorId?: string;
  assignedOperator?: AssignedOperatorSnapshot;
  approvedBy?: AdminActionSnapshot;
  rejectedBy?: AdminActionSnapshot;
  rejectionReason?: string;
  confirmedDate?: string;
  confirmedTimeSlot?: string;
  scheduledAt?: string;
  scheduledBy?: {
    id: string;
    name: string;
    email: string;
  };
  actualWeightKg?: number;
  collection?: CollectionRecordSnapshot;
  finalFee?: number;
  feeCurrency?: 'USD';
  finalFeeCalculatedAt?: string;
  finalFeeDetails?: FinalFeeSnapshot;
  paidAt?: string;
  completedAt?: string;
  completedBy?: CompletedBySnapshot;
  recyclingRecords?: RecyclingRecordDTO[];
  timeline: PickupRequestTimelineEntry[];
  createdAt: string;
  updatedAt: string;
}

export const PICKUP_REQUESTS_COLLECTION = 'pickup_requests';

export const getPickupRequestsCollection = (): Collection<PickupRequestDocument> => {
  return getDB().collection<PickupRequestDocument>(PICKUP_REQUESTS_COLLECTION);
};

const toIsoString = (value: unknown): string => {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return new Date().toISOString();
};

export const toPickupRequestDTO = (
  doc: PickupRequestDocument & { _id: ObjectId },
  recyclingRecords?: RecyclingRecordDTO[]
): PickupRequestDTO => ({
  id: doc._id.toHexString(),
  requestNumber: doc.requestNumber,
  customerId: doc.customerId,
  customer: doc.customer,
  items: doc.items ?? [],
  totalEstimatedWeightKg: Number(doc.totalEstimatedWeightKg ?? 0),
  totalEstimatedFee: Number(doc.totalEstimatedFee ?? 0),
  areaSnapshot: doc.areaSnapshot,
  pickupAddress: doc.pickupAddress,
  preferredDate: doc.preferredDate,
  timeSlot: doc.timeSlot,
  ...(doc.instructions ? { instructions: doc.instructions } : {}),
  status: doc.status ?? 'REQUESTED',
  paymentStatus: doc.paymentStatus ?? 'UNPAID',
  ...(doc.operatorId ? { operatorId: doc.operatorId } : {}),
  ...(doc.assignedOperator ? { assignedOperator: doc.assignedOperator } : {}),
  ...(doc.approvedBy ? { approvedBy: doc.approvedBy } : {}),
  ...(doc.rejectedBy ? { rejectedBy: doc.rejectedBy } : {}),
  ...(doc.rejectionReason ? { rejectionReason: doc.rejectionReason } : {}),
  ...(doc.confirmedDate ? { confirmedDate: doc.confirmedDate } : {}),
  ...(doc.confirmedTimeSlot ? { confirmedTimeSlot: doc.confirmedTimeSlot } : {}),
  ...(doc.scheduledAt ? { scheduledAt: doc.scheduledAt } : {}),
  ...(doc.scheduledBy ? { scheduledBy: doc.scheduledBy } : {}),
  ...(doc.actualWeightKg !== undefined ? { actualWeightKg: doc.actualWeightKg } : {}),
  ...(doc.collection ? { collection: doc.collection } : {}),
  ...(doc.finalFee !== undefined ? { finalFee: doc.finalFee } : {}),
  ...(doc.feeCurrency ? { feeCurrency: doc.feeCurrency } : {}),
  ...(doc.finalFeeCalculatedAt
    ? { finalFeeCalculatedAt: doc.finalFeeCalculatedAt }
    : {}),
  ...(doc.finalFeeDetails ? { finalFeeDetails: doc.finalFeeDetails } : {}),
  ...(doc.paidAt ? { paidAt: doc.paidAt } : {}),
  ...(doc.completedAt ? { completedAt: doc.completedAt } : {}),
  ...(doc.completedBy ? { completedBy: doc.completedBy } : {}),
  ...(recyclingRecords ? { recyclingRecords } : {}),
  timeline: Array.isArray(doc.timeline) ? doc.timeline : [],
  createdAt: toIsoString(doc.createdAt),
  updatedAt: toIsoString(doc.updatedAt),
});

import { Collection, ObjectId } from 'mongodb';
import { getDB } from '../../config/db.js';
import { PaymentStatus } from '../pickup-requests/pickup-request.model.js';

export const PAYMENTS_COLLECTION = 'payments';

export interface PaymentCustomerSnapshot {
  id: string;
  name: string;
  email: string;
}

export interface PaymentDocument {
  _id?: ObjectId;
  requestId: string;
  requestNumber: string;
  customerId: string;
  customer: PaymentCustomerSnapshot;
  amount: number;
  amountInMinorUnits: number;
  currency: string;
  status: PaymentStatus;
  paymentMethod: string;
  stripeCheckoutSessionId: string;
  stripePaymentIntentId?: string;
  transactionId?: string;
  verified: boolean;
  failureReason?: string;
  stripeEventIds?: string[];
  paidAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface PaymentDTO {
  id: string;
  requestId: string;
  requestNumber: string;
  customerId: string;
  customer: PaymentCustomerSnapshot;
  amount: number;
  amountInMinorUnits: number;
  currency: string;
  status: PaymentStatus;
  paymentMethod: string;
  stripeCheckoutSessionId: string;
  stripePaymentIntentId?: string;
  transactionId?: string;
  verified: boolean;
  failureReason?: string;
  paidAt?: string;
  createdAt: string;
  updatedAt: string;
}

export const getPaymentsCollection = (): Collection<PaymentDocument> => {
  return getDB().collection<PaymentDocument>(PAYMENTS_COLLECTION);
};

const toIsoString = (value: unknown): string => {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return new Date().toISOString();
};

export const toPaymentDTO = (
  doc: PaymentDocument & { _id: ObjectId }
): PaymentDTO => ({
  id: doc._id.toHexString(),
  requestId: doc.requestId,
  requestNumber: doc.requestNumber,
  customerId: doc.customerId,
  customer: doc.customer,
  amount: Number(doc.amount ?? 0),
  amountInMinorUnits: Number(doc.amountInMinorUnits ?? 0),
  currency: String(doc.currency ?? 'usd').toLowerCase(),
  status: doc.status ?? 'PENDING',
  paymentMethod: doc.paymentMethod ?? 'card',
  stripeCheckoutSessionId: doc.stripeCheckoutSessionId,
  ...(doc.stripePaymentIntentId
    ? { stripePaymentIntentId: doc.stripePaymentIntentId }
    : {}),
  ...(doc.transactionId ? { transactionId: doc.transactionId } : {}),
  verified: Boolean(doc.verified),
  ...(doc.failureReason ? { failureReason: doc.failureReason } : {}),
  ...(doc.paidAt ? { paidAt: toIsoString(doc.paidAt) } : {}),
  createdAt: toIsoString(doc.createdAt),
  updatedAt: toIsoString(doc.updatedAt),
});

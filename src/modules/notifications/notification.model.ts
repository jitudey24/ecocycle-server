import { Collection, ObjectId } from 'mongodb';
import { UserRole } from '../../config/auth.js';
import { getDB } from '../../config/db.js';

export type NotificationType =
  | 'NEW_REQUEST'
  | 'REQUEST_APPROVED'
  | 'REQUEST_ASSIGNED'
  | 'REQUEST_REJECTED'
  | 'REQUEST_REASSIGNED'
  | 'PICKUP_SCHEDULED'
  | 'WASTE_COLLECTED'
  | 'PAYMENT_COMPLETED'
  | 'RECYCLING_COMPLETED'
  | 'REQUEST_SCHEDULED'
  | 'REQUEST_COLLECTED'
  | 'REQUEST_FINAL_FEE_CONFIRMED'
  | 'REQUEST_COMPLETED'
  | 'PAYMENT_SUCCEEDED';

export interface NotificationDocument {
  _id?: ObjectId;
  userId: string;
  recipientRole: UserRole;
  type: NotificationType;
  title: string;
  message: string;
  relatedRequestId: string | null;
  requestNumber: string | null;
  eventKey: string;
  isRead: boolean;
  createdAt: Date;
  readAt?: Date;
}

export interface NotificationDTO {
  id: string;
  userId: string;
  recipientRole: UserRole;
  type: NotificationType;
  title: string;
  message: string;
  relatedRequestId: string | null;
  requestNumber: string | null;
  eventKey: string;
  isRead: boolean;
  createdAt: string;
  readAt?: string;
}

export const NOTIFICATIONS_COLLECTION = 'notifications';

export const getNotificationsCollection = (): Collection<NotificationDocument> => {
  return getDB().collection<NotificationDocument>(NOTIFICATIONS_COLLECTION);
};

const toIsoString = (value: Date | string | undefined): string => {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return new Date().toISOString();
};

export const toNotificationDTO = (
  doc: NotificationDocument & { _id: ObjectId }
): NotificationDTO => ({
  id: doc._id.toHexString(),
  userId: doc.userId,
  recipientRole: doc.recipientRole,
  type: doc.type,
  title: doc.title,
  message: doc.message,
  relatedRequestId: doc.relatedRequestId ?? null,
  requestNumber: doc.requestNumber ?? null,
  eventKey: doc.eventKey ?? '',
  isRead: Boolean(doc.isRead),
  createdAt: toIsoString(doc.createdAt),
  ...(doc.readAt ? { readAt: toIsoString(doc.readAt) } : {}),
});

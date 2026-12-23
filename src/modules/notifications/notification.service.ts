import { ObjectId } from 'mongodb';
import { UserRole } from '../../config/auth.js';
import { ApiError } from '../../utils/ApiError.js';
import {
  getNotificationsCollection,
  NotificationDocument,
  NotificationDTO,
  NotificationType,
  toNotificationDTO,
} from './notification.model.js';

export interface CreateNotificationInput {
  userId: string;
  recipientRole: UserRole;
  type: NotificationType;
  title: string;
  message: string;
  relatedRequestId?: string | null;
  requestNumber?: string | null;
  eventKey: string;
}

export interface ListNotificationsQuery {
  page?: number;
  limit?: number;
  unreadOnly?: boolean;
}

export interface PaginatedNotificationsResult {
  notifications: NotificationDTO[];
  unreadCount: number;
  pagination: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

let ensureIndexesPromise: Promise<void> | null = null;

export const ensureNotificationIndexes = async (): Promise<void> => {
  if (!ensureIndexesPromise) {
    ensureIndexesPromise = (async () => {
      const col = getNotificationsCollection();
      await Promise.all([
        col.createIndex(
          { userId: 1, createdAt: -1 },
          { name: 'idx_notifications_user_created' }
        ),
        col.createIndex(
          { userId: 1, isRead: 1, createdAt: -1 },
          { name: 'idx_notifications_user_read_created' }
        ),
        col.createIndex(
          { eventKey: 1 },
          {
            name: 'idx_notifications_event_key_unique',
            unique: true,
            partialFilterExpression: { eventKey: { $type: 'string' } },
          }
        ),
      ]);
    })().catch((error) => {
      ensureIndexesPromise = null;
      throw error;
    });
  }

  return ensureIndexesPromise;
};

const isDuplicateKeyError = (error: unknown): boolean => {
  return Boolean(
    error &&
      typeof error === 'object' &&
      'code' in error &&
      (error as { code?: number }).code === 11000
  );
};

export const createNotification = async (
  input: CreateNotificationInput
): Promise<NotificationDTO | null> => {
  await ensureNotificationIndexes();
  const col = getNotificationsCollection();
  const now = new Date();

  const doc: NotificationDocument = {
    userId: input.userId,
    recipientRole: input.recipientRole,
    type: input.type,
    title: input.title,
    message: input.message,
    relatedRequestId: input.relatedRequestId ?? null,
    requestNumber: input.requestNumber ?? null,
    eventKey: input.eventKey,
    isRead: false,
    createdAt: now,
  };

  try {
    const result = await col.findOneAndUpdate(
      { eventKey: input.eventKey },
      { $setOnInsert: doc },
      { upsert: true, returnDocument: 'after' }
    );

    return result ? toNotificationDTO(result) : null;
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      const existing = await col.findOne({ eventKey: input.eventKey });
      return existing ? toNotificationDTO(existing) : null;
    }
    throw error;
  }
};

export const createManyNotifications = async (
  inputs: CreateNotificationInput[]
): Promise<void> => {
  if (inputs.length === 0) return;

  for (const input of inputs) {
    await createNotification(input);
  }
};

/**
 * Non-throwing wrapper used after a business operation succeeds so a
 * notification write error never rolls back or fails the main workflow.
 */
export const notifySafely = async (
  input: CreateNotificationInput
): Promise<void> => {
  try {
    await createNotification(input);
  } catch (error) {
    console.error(
      `[Notifications] Failed to persist notification (${input.type}, eventKey=${input.eventKey}):`,
      error
    );
  }
};

export const notifyManySafely = async (
  inputs: CreateNotificationInput[]
): Promise<void> => {
  if (inputs.length === 0) return;

  for (const input of inputs) {
    await notifySafely(input);
  }
};

export const listUserNotifications = async (
  userId: string,
  query: ListNotificationsQuery = {}
): Promise<PaginatedNotificationsResult> => {
  await ensureNotificationIndexes();
  const col = getNotificationsCollection();

  const page = Math.max(1, Math.floor(query.page ?? 1));
  const limit = Math.min(50, Math.max(1, Math.floor(query.limit ?? 10)));
  const skip = (page - 1) * limit;

  const filter = {
    userId,
    ...(query.unreadOnly ? { isRead: false } : {}),
  };

  const [docs, total, unreadCount] = await Promise.all([
    col
      .find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .toArray(),
    col.countDocuments(filter),
    col.countDocuments({ userId, isRead: false }),
  ]);

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return {
    notifications: docs.map(toNotificationDTO),
    unreadCount,
    pagination: {
      total,
      page,
      limit,
      totalPages,
    },
  };
};

export const getUnreadNotificationCount = async (
  userId: string
): Promise<number> => {
  await ensureNotificationIndexes();
  const col = getNotificationsCollection();
  return col.countDocuments({ userId, isRead: false });
};

export const markNotificationRead = async (
  userId: string,
  notificationId: string
): Promise<NotificationDTO> => {
  if (!ObjectId.isValid(notificationId)) {
    throw new ApiError(400, 'Invalid notification ID.');
  }

  await ensureNotificationIndexes();
  const col = getNotificationsCollection();
  const objectId = new ObjectId(notificationId);

  const updated = await col.findOneAndUpdate(
    { _id: objectId, userId },
    {
      $set: {
        isRead: true,
        readAt: new Date(),
      },
    },
    { returnDocument: 'after' }
  );

  if (!updated) {
    throw new ApiError(404, 'Notification not found.');
  }

  return toNotificationDTO(updated);
};

export const markAllNotificationsRead = async (
  userId: string
): Promise<{ modifiedCount: number; unreadCount: number }> => {
  await ensureNotificationIndexes();
  const col = getNotificationsCollection();

  const result = await col.updateMany(
    { userId, isRead: false },
    {
      $set: {
        isRead: true,
        readAt: new Date(),
      },
    }
  );

  return {
    modifiedCount: result.modifiedCount,
    unreadCount: 0,
  };
};

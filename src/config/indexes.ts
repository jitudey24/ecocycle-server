import { getDB } from './db.js';
import { ensurePaymentIndexes } from '../modules/payments/payment.service.js';

/**
 * Ensures indexes aligned with Admin and Operator search, filter, sort,
 * and pagination queries across core MongoDB collections.
 */
export const ensureDatabaseIndexes = async (): Promise<void> => {
  const db = getDB();

  const pickupRequests = db.collection('pickup_requests');
  const users = db.collection('user');
  const categories = db.collection('categories');
  const areas = db.collection('areas');
  const recyclingCenters = db.collection('recycling_centers');

  await Promise.all([
    // Pickup Requests (Admin & Operator search, filters, sorting, pagination)
    pickupRequests.createIndex({ createdAt: -1 }, { name: 'idx_req_created_at' }),
    pickupRequests.createIndex(
      { status: 1, createdAt: -1 },
      { name: 'idx_req_status_created' }
    ),
    pickupRequests.createIndex(
      { operatorId: 1, status: 1, preferredDate: 1 },
      { name: 'idx_req_operator_status_date' }
    ),
    pickupRequests.createIndex(
      { 'areaSnapshot.areaId': 1, status: 1 },
      { name: 'idx_req_area_status' }
    ),
    pickupRequests.createIndex(
      { preferredDate: 1 },
      { name: 'idx_req_preferred_date' }
    ),
    pickupRequests.createIndex(
      { requestNumber: 1 },
      { name: 'idx_req_number' }
    ),
    pickupRequests.createIndex(
      { 'collection.collectionDate': -1 },
      { name: 'idx_req_collection_date' }
    ),

    // Users / Operators directory queries
    users.createIndex(
      { role: 1, banned: 1, createdAt: -1 },
      { name: 'idx_user_role_banned_created' }
    ),
    users.createIndex(
      { role: 1, serviceZone: 1 },
      { name: 'idx_user_role_service_zone' }
    ),

    // Waste Categories
    categories.createIndex(
      { status: 1, createdAt: -1 },
      { name: 'idx_cat_status_created' }
    ),
    categories.createIndex({ name: 1 }, { name: 'idx_cat_name' }),
    categories.createIndex({ pricePerKg: 1 }, { name: 'idx_cat_price' }),

    // Service Areas
    areas.createIndex(
      { status: 1, createdAt: -1 },
      { name: 'idx_area_status_created' }
    ),
    areas.createIndex({ name: 1 }, { name: 'idx_area_name' }),

    // Recycling Centers
    recyclingCenters.createIndex(
      { status: 1, createdAt: -1 },
      { name: 'idx_center_status_created' }
    ),
    recyclingCenters.createIndex({ name: 1 }, { name: 'idx_center_name' }),
  ]);

  // Payment uniqueness guards (unique Stripe session / one PAID payment per
  // request / unique transaction ID). Defensive: never block startup if a
  // legacy duplicate row exists — the service also ensures these lazily.
  try {
    await ensurePaymentIndexes();
  } catch (error) {
    console.error('[Indexes] Failed to ensure payment indexes:', error);
  }
};

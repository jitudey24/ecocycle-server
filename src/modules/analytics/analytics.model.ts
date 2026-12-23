import { getDB } from '../../config/db.js';

export const USERS_COLLECTION = 'user';
export const CATEGORIES_COLLECTION = 'categories';
export const AREAS_COLLECTION = 'areas';
export const PICKUP_REQUESTS_COLLECTION = 'pickup_requests';
export const PAYMENTS_COLLECTION = 'payments';
export const RECYCLING_RECORDS_COLLECTION = 'recycling_records';
export const RECYCLING_CENTERS_COLLECTION = 'recycling_centers';

export const getUsersCol = () =>
  getDB().collection<Record<string, unknown>>(USERS_COLLECTION);

export const getPickupRequestsCol = () =>
  getDB().collection<Record<string, unknown>>(PICKUP_REQUESTS_COLLECTION);

export const getPaymentsCol = () =>
  getDB().collection<Record<string, unknown>>(PAYMENTS_COLLECTION);

export const getRecyclingRecordsCol = () =>
  getDB().collection<Record<string, unknown>>(RECYCLING_RECORDS_COLLECTION);

export interface WasteByCategoryItem {
  categoryName: string;
  totalWeightKg: number;
  requestCount: number;
}

export interface RecyclableBreakdownItem {
  name: 'Recycled' | 'Non-Recycled';
  weightKg: number;
}

export interface MonthlyCollectionItem {
  month: string;
  totalRequests: number;
  completedRequests: number;
  totalWeightKg: number;
}

export interface MonthlyRevenueItem {
  month: string;
  revenue: number;
  transactionCount: number;
}

export interface AreaCollectionItem {
  areaName: string;
  totalRequests: number;
  completedRequests: number;
  totalWeightKg: number;
}

export interface RecyclingCenterPerformanceItem {
  centerName: string;
  recycledWeightKg: number;
  nonRecycledWeightKg: number;
  batchCount: number;
  recoveryRate: number;
}

export interface StatusDistributionItem {
  status: string;
  count: number;
}

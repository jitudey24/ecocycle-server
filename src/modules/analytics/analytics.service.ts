import { ObjectId } from 'mongodb';
import {
  AreaCollectionItem,
  getPaymentsCol,
  getPickupRequestsCol,
  getRecyclingRecordsCol,
  getUsersCol,
  MonthlyCollectionItem,
  MonthlyRevenueItem,
  RecyclableBreakdownItem,
  RecyclingCenterPerformanceItem,
  StatusDistributionItem,
  WasteByCategoryItem,
} from './analytics.model.js';

const buildIdCandidates = (id: string): Array<string | ObjectId> => {
  const candidates: Array<string | ObjectId> = [id];
  if (ObjectId.isValid(id)) {
    candidates.push(new ObjectId(id));
  }
  return candidates;
};

const buildOperatorMatch = (operatorId?: string): Record<string, unknown> => {
  if (!operatorId) return {};
  const candidates = buildIdCandidates(operatorId);
  return {
    $or: [
      { operatorId: { $in: candidates } },
      { assignedOperatorId: { $in: candidates } },
    ],
  };
};

/**
 * 1. Total collected waste by category.
 * Pipeline:
 *  - $match: filters to collected/completed requests (and optional operator scope)
 *  - $addFields: normalizes category name from snapshot or direct field, and weight in kg
 *  - $group: sums weight and counts requests per category
 *  - $project: shapes final output with rounded weight
 *  - $sort: orders categories by highest collected weight
 */
export const getWasteByCategoryAggregation = async (
  operatorId?: string
): Promise<WasteByCategoryItem[]> => {
  const col = getPickupRequestsCol();

  return col
    .aggregate<WasteByCategoryItem>([
      {
        $match: {
          status: {
            $in: [
              'collected',
              'completed',
              'COLLECTED',
              'AWAITING_PAYMENT',
              'PAID',
              'RECYCLING',
              'COMPLETED',
            ],
          },
          ...buildOperatorMatch(operatorId),
        },
      },
      {
        $unwind: {
          path: '$items',
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $addFields: {
          resolvedCategoryName: {
            $ifNull: [
              '$items.categoryName',
              {
                $ifNull: [
                  '$categorySnapshot.categoryName',
                  { $ifNull: ['$categoryName', 'Uncategorized'] },
                ],
              },
            ],
          },
          resolvedWeightKg: {
            $toDouble: {
              $ifNull: [
                '$items.actualWeightKg',
                {
                  $ifNull: [
                    '$items.estimatedWeightKg',
                    {
                      $ifNull: [
                        '$actualWeightKg',
                        {
                          $ifNull: [
                            '$collectedWeightKg',
                            { $ifNull: ['$estimatedWeightKg', 0] },
                          ],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          },
        },
      },
      {
        $group: {
          _id: '$resolvedCategoryName',
          totalWeightKg: { $sum: '$resolvedWeightKg' },
          requestCount: { $sum: 1 },
        },
      },
      {
        $project: {
          _id: 0,
          categoryName: '$_id',
          totalWeightKg: { $round: ['$totalWeightKg', 2] },
          requestCount: 1,
        },
      },
      { $sort: { totalWeightKg: -1 } },
    ])
    .toArray();
};

/**
 * 2. Total recyclable and non-recyclable waste.
 * Pipeline:
 *  - $match: optional operator scope on recycling_records
 *  - $group: sums recycledWeightKg and nonRecycledWeightKg across all records
 *  - $project: rounds both totals to 2 decimal places
 */
export const getRecyclableVsNonRecyclableAggregation = async (
  operatorId?: string
): Promise<{
  totalRecycledKg: number;
  totalNonRecycledKg: number;
  breakdown: RecyclableBreakdownItem[];
}> => {
  const col = getRecyclingRecordsCol();
  const matchStage = operatorId
    ? [{ $match: buildOperatorMatch(operatorId) }]
    : [];

  const [result] = await col
    .aggregate<{ totalRecycledKg: number; totalNonRecycledKg: number }>([
      ...matchStage,
      {
        $group: {
          _id: null,
          totalRecycledKg: {
            $sum: { $toDouble: { $ifNull: ['$recycledWeightKg', 0] } },
          },
          totalNonRecycledKg: {
            $sum: { $toDouble: { $ifNull: ['$nonRecycledWeightKg', 0] } },
          },
        },
      },
      {
        $project: {
          _id: 0,
          totalRecycledKg: { $round: ['$totalRecycledKg', 2] },
          totalNonRecycledKg: { $round: ['$totalNonRecycledKg', 2] },
        },
      },
    ])
    .toArray();

  const totalRecycledKg = result?.totalRecycledKg ?? 0;
  const totalNonRecycledKg = result?.totalNonRecycledKg ?? 0;

  const breakdown: RecyclableBreakdownItem[] =
    totalRecycledKg === 0 && totalNonRecycledKg === 0
      ? []
      : [
          { name: 'Recycled', weightKg: totalRecycledKg },
          { name: 'Non-Recycled', weightKg: totalNonRecycledKg },
        ];

  return { totalRecycledKg, totalNonRecycledKg, breakdown };
};

/**
 * 3. Monthly waste collection statistics.
 * Pipeline:
 *  - $match: ensures createdAt exists (and optional operator scope)
 *  - $addFields: converts createdAt to Date and resolves weight in kg
 *  - $group: groups by year and month, counting total/completed requests and summing weight
 *  - $sort: orders chronologically by year and month
 *  - $project: formats month label as YYYY-MM
 */
export const getMonthlyCollectionStatsAggregation = async (
  operatorId?: string
): Promise<MonthlyCollectionItem[]> => {
  const col = getPickupRequestsCol();

  return col
    .aggregate<MonthlyCollectionItem>([
      {
        $match: {
          createdAt: { $exists: true, $ne: null },
          ...buildOperatorMatch(operatorId),
        },
      },
      {
        $addFields: {
          parsedDate: { $toDate: '$createdAt' },
          resolvedWeightKg: {
            $cond: [
              {
                $in: [
                  '$status',
                  [
                    'collected',
                    'completed',
                    'COLLECTED',
                    'AWAITING_PAYMENT',
                    'PAID',
                    'RECYCLING',
                    'COMPLETED',
                  ],
                ],
              },
              {
                $toDouble: {
                  $ifNull: [
                    '$actualWeightKg',
                    {
                      $ifNull: [
                        '$collectedWeightKg',
                        {
                          $ifNull: [
                            '$totalEstimatedWeightKg',
                            { $ifNull: ['$estimatedWeightKg', 0] },
                          ],
                        },
                      ],
                    },
                  ],
                },
              },
              0,
            ],
          },
        },
      },
      {
        $group: {
          _id: {
            year: { $year: '$parsedDate' },
            month: { $month: '$parsedDate' },
          },
          totalRequests: { $sum: 1 },
          completedRequests: {
            $sum: {
              $cond: [{ $in: ['$status', ['completed', 'COMPLETED']] }, 1, 0],
            },
          },
          totalWeightKg: { $sum: '$resolvedWeightKg' },
        },
      },
      { $sort: { '_id.year': 1, '_id.month': 1 } },
      {
        $project: {
          _id: 0,
          month: {
            $concat: [
              { $toString: '$_id.year' },
              '-',
              {
                $cond: [
                  { $lt: ['$_id.month', 10] },
                  { $concat: ['0', { $toString: '$_id.month' }] },
                  { $toString: '$_id.month' },
                ],
              },
            ],
          },
          totalRequests: 1,
          completedRequests: 1,
          totalWeightKg: { $round: ['$totalWeightKg', 2] },
        },
      },
    ])
    .toArray();
};

/**
 * 4. Monthly revenue.
 * Pipeline:
 *  - $match: filters to paid/completed/succeeded payments
 *  - $addFields: resolves payment date (paidAt fallback to createdAt)
 *  - $group: sums payment amount and counts transactions per year/month
 *  - $sort: orders chronologically by year and month
 *  - $project: formats month label as YYYY-MM and rounds revenue
 */
export const getMonthlyRevenueAggregation = async (): Promise<
  MonthlyRevenueItem[]
> => {
  const col = getPaymentsCol();

  return col
    .aggregate<MonthlyRevenueItem>([
      {
        $match: {
          status: { $in: ['PAID', 'paid', 'completed', 'succeeded'] },
          verified: { $ne: false },
        },
      },
      {
        $addFields: {
          parsedDate: {
            $toDate: { $ifNull: ['$paidAt', '$createdAt'] },
          },
          numericAmount: { $toDouble: { $ifNull: ['$amount', 0] } },
        },
      },
      {
        $group: {
          _id: {
            year: { $year: '$parsedDate' },
            month: { $month: '$parsedDate' },
          },
          revenue: { $sum: '$numericAmount' },
          transactionCount: { $sum: 1 },
        },
      },
      { $sort: { '_id.year': 1, '_id.month': 1 } },
      {
        $project: {
          _id: 0,
          month: {
            $concat: [
              { $toString: '$_id.year' },
              '-',
              {
                $cond: [
                  { $lt: ['$_id.month', 10] },
                  { $concat: ['0', { $toString: '$_id.month' }] },
                  { $toString: '$_id.month' },
                ],
              },
            ],
          },
          revenue: { $round: ['$revenue', 2] },
          transactionCount: 1,
        },
      },
    ])
    .toArray();
};

/**
 * 5. Area-wise collection statistics.
 * Pipeline:
 *  - $addFields: resolves area name from areaSnapshot or areaName, and weight
 *  - $group: aggregates total requests, completed requests, and weight per area
 *  - $project: formats final area metrics
 *  - $sort: orders by highest total requests
 */
export const getAreaWiseStatsAggregation = async (): Promise<
  AreaCollectionItem[]
> => {
  const col = getPickupRequestsCol();

  return col
    .aggregate<AreaCollectionItem>([
      {
        $addFields: {
          resolvedAreaName: {
            $ifNull: [
              '$areaSnapshot.areaName',
              { $ifNull: ['$areaName', 'Unassigned Area'] },
            ],
          },
          resolvedWeightKg: {
            $toDouble: {
              $ifNull: [
                '$actualWeightKg',
                {
                  $ifNull: [
                    '$collectedWeightKg',
                    { $ifNull: ['$estimatedWeightKg', 0] },
                  ],
                },
              ],
            },
          },
        },
      },
      {
        $group: {
          _id: '$resolvedAreaName',
          totalRequests: { $sum: 1 },
          completedRequests: {
            $sum: {
              $cond: [{ $eq: ['$status', 'completed'] }, 1, 0],
            },
          },
          totalWeightKg: { $sum: '$resolvedWeightKg' },
        },
      },
      {
        $project: {
          _id: 0,
          areaName: '$_id',
          totalRequests: 1,
          completedRequests: 1,
          totalWeightKg: { $round: ['$totalWeightKg', 2] },
        },
      },
      { $sort: { totalRequests: -1 } },
    ])
    .toArray();
};

/**
 * 6. Recycling center performance.
 * Pipeline:
 *  - $addFields: converts recyclingCenterId to string for safe $lookup matching
 *  - $lookup: joins recycling_centers collection
 *  - $unwind: flattens matched center (preserving records without a center doc)
 *  - $group: aggregates recycled weight, non-recycled weight, and batch count per center
 *  - $project: calculates recoveryRate (%)
 *  - $sort: orders by highest recycledWeightKg
 */
export const getRecyclingCenterPerformanceAggregation = async (): Promise<
  RecyclingCenterPerformanceItem[]
> => {
  const col = getRecyclingRecordsCol();

  return col
    .aggregate<RecyclingCenterPerformanceItem>([
      {
        $addFields: {
          centerIdStr: { $toString: { $ifNull: ['$recyclingCenterId', ''] } },
        },
      },
      {
        $lookup: {
          from: 'recycling_centers',
          let: { cid: '$centerIdStr' },
          pipeline: [
            {
              $match: {
                $expr: { $eq: [{ $toString: '$_id' }, '$$cid'] },
              },
            },
          ],
          as: 'centerInfo',
        },
      },
      {
        $unwind: {
          path: '$centerInfo',
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $group: {
          _id: {
            $ifNull: [
              '$centerInfo.name',
              { $ifNull: ['$recyclingCenterName', 'Unassigned Center'] },
            ],
          },
          recycledWeightKg: {
            $sum: { $toDouble: { $ifNull: ['$recycledWeightKg', 0] } },
          },
          nonRecycledWeightKg: {
            $sum: { $toDouble: { $ifNull: ['$nonRecycledWeightKg', 0] } },
          },
          batchCount: { $sum: 1 },
        },
      },
      {
        $project: {
          _id: 0,
          centerName: '$_id',
          recycledWeightKg: { $round: ['$recycledWeightKg', 2] },
          nonRecycledWeightKg: { $round: ['$nonRecycledWeightKg', 2] },
          batchCount: 1,
          recoveryRate: {
            $let: {
              vars: {
                total: { $add: ['$recycledWeightKg', '$nonRecycledWeightKg'] },
              },
              in: {
                $cond: [
                  { $gt: ['$$total', 0] },
                  {
                    $round: [
                      {
                        $multiply: [
                          { $divide: ['$recycledWeightKg', '$$total'] },
                          100,
                        ],
                      },
                      1,
                    ],
                  },
                  0,
                ],
              },
            },
          },
        },
      },
      { $sort: { recycledWeightKg: -1 } },
    ])
    .toArray();
};

/**
 * 7. Collection request status distribution.
 * Pipeline:
 *  - $match: optional operator scope
 *  - $group: counts requests per status
 *  - $project: shapes { status, count }
 *  - $sort: orders by count descending
 */
export const getRequestStatusDistributionAggregation = async (
  operatorId?: string
): Promise<StatusDistributionItem[]> => {
  const col = getPickupRequestsCol();
  const matchStage = operatorId
    ? [{ $match: buildOperatorMatch(operatorId) }]
    : [];

  return col
    .aggregate<StatusDistributionItem>([
      ...matchStage,
      {
        $group: {
          _id: { $ifNull: ['$status', 'pending'] },
          count: { $sum: 1 },
        },
      },
      {
        $project: {
          _id: 0,
          status: '$_id',
          count: 1,
        },
      },
      { $sort: { count: -1 } },
    ])
    .toArray();
};

/**
 * Admin Dashboard Overview + All 7 Aggregations
 */
export const getAdminDashboardAnalytics = async () => {
  const usersCol = getUsersCol();
  const requestsCol = getPickupRequestsCol();
  const paymentsCol = getPaymentsCol();

  const [
    userCounts,
    requestSummaryRows,
    revenueSummaryRows,
    wasteByCategory,
    recyclableSummary,
    monthlyCollections,
    monthlyRevenue,
    areaStats,
    centerPerformance,
    statusDistribution,
  ] = await Promise.all([
    usersCol
      .aggregate<{ _id: string; count: number }>([
        { $group: { _id: '$role', count: { $sum: 1 } } },
      ])
      .toArray(),
    requestsCol
      .aggregate<{
        totalRequests: number;
        pendingRequests: number;
        scheduledPickups: number;
        completedRequests: number;
        totalWasteCollectedKg: number;
      }>([
        {
          $group: {
            _id: null,
            totalRequests: { $sum: 1 },
            pendingRequests: {
              $sum: {
                $cond: [{ $in: ['$status', ['pending', 'REQUESTED']] }, 1, 0],
              },
            },
            scheduledPickups: {
              $sum: {
                $cond: [
                  {
                    $in: [
                      '$status',
                      [
                        'assigned',
                        'scheduled',
                        'ASSIGNED',
                        'SCHEDULED',
                        'APPROVED',
                      ],
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            completedRequests: {
              $sum: {
                $cond: [{ $in: ['$status', ['completed', 'COMPLETED']] }, 1, 0],
              },
            },
            totalWasteCollectedKg: {
              $sum: {
                $cond: [
                  {
                    $in: [
                      '$status',
                      ['collected', 'completed', 'COLLECTED', 'AWAITING_PAYMENT', 'PAID', 'RECYCLING', 'COMPLETED'],
                    ],
                  },
                  {
                    $toDouble: {
                      $ifNull: [
                        '$actualWeightKg',
                        {
                          $ifNull: [
                            '$collectedWeightKg',
                            {
                              $ifNull: [
                                '$totalEstimatedWeightKg',
                                { $ifNull: ['$estimatedWeightKg', 0] },
                              ],
                            },
                          ],
                        },
                      ],
                    },
                  },
                  0,
                ],
              },
            },
          },
        },
        {
          $project: {
            _id: 0,
            totalRequests: 1,
            pendingRequests: 1,
            scheduledPickups: 1,
            completedRequests: 1,
            totalWasteCollectedKg: { $round: ['$totalWasteCollectedKg', 2] },
          },
        },
      ])
      .toArray(),
    paymentsCol
      .aggregate<{ totalRevenue: number }>([
        {
          $match: {
            status: { $in: ['PAID', 'paid', 'completed', 'succeeded'] },
            verified: { $ne: false },
          },
        },
        {
          $group: {
            _id: null,
            totalRevenue: {
              $sum: { $toDouble: { $ifNull: ['$amount', 0] } },
            },
          },
        },
        { $project: { _id: 0, totalRevenue: { $round: ['$totalRevenue', 2] } } },
      ])
      .toArray(),
    getWasteByCategoryAggregation(),
    getRecyclableVsNonRecyclableAggregation(),
    getMonthlyCollectionStatsAggregation(),
    getMonthlyRevenueAggregation(),
    getAreaWiseStatsAggregation(),
    getRecyclingCenterPerformanceAggregation(),
    getRequestStatusDistributionAggregation(),
  ]);

  const roleCounts = new Map(userCounts.map((r) => [r._id, r.count]));
  const reqSummary = requestSummaryRows[0] ?? {
    totalRequests: 0,
    pendingRequests: 0,
    scheduledPickups: 0,
    completedRequests: 0,
    totalWasteCollectedKg: 0,
  };

  return {
    cards: {
      totalCustomers: roleCounts.get('customer') ?? 0,
      totalOperators: roleCounts.get('operator') ?? 0,
      totalCollectionRequests: reqSummary.totalRequests,
      pendingRequests: reqSummary.pendingRequests,
      scheduledPickups: reqSummary.scheduledPickups,
      completedRequests: reqSummary.completedRequests,
      totalWasteCollectedKg: reqSummary.totalWasteCollectedKg,
      totalRecycledWasteKg: recyclableSummary.totalRecycledKg,
      totalRevenue: revenueSummaryRows[0]?.totalRevenue ?? 0,
    },
    charts: {
      monthlyCollectionRequests: monthlyCollections,
      monthlyRevenue,
      wasteCategoryDistribution: wasteByCategory,
      recycledVsNonRecycled: recyclableSummary.breakdown,
      statusDistribution,
      areaStats,
      recyclingCenterPerformance: centerPerformance,
    },
  };
};

export interface OperatorOverviewRequestItem {
  id: string;
  requestNumber: string;
  customerName: string;
  location: string;
  pickupAddress: string;
  scheduledDate: string;
  timeSlot: string;
  status: string;
  totalWeightKg: number;
  createdAt: string;
}

const formatOverviewRequest = (
  doc: Record<string, unknown>
): OperatorOverviewRequestItem => {
  const idRaw = doc._id;
  const id =
    idRaw instanceof ObjectId ? idRaw.toHexString() : String(idRaw ?? '');
  const customer =
    (doc.customer as Record<string, unknown> | undefined) ?? undefined;
  const areaSnapshot =
    (doc.areaSnapshot as Record<string, unknown> | undefined) ?? undefined;
  const areaName =
    typeof areaSnapshot?.areaName === 'string' ? areaSnapshot.areaName : '';
  const city = typeof areaSnapshot?.city === 'string' ? areaSnapshot.city : '';
  const pickupAddress =
    typeof doc.pickupAddress === 'string' ? doc.pickupAddress : '';
  const locationParts = [areaName, city].filter(Boolean);
  const location =
    locationParts.length > 0 ? locationParts.join(', ') : pickupAddress;

  const confirmedDate =
    typeof doc.confirmedDate === 'string' ? doc.confirmedDate : '';
  const preferredDate =
    typeof doc.preferredDate === 'string' ? doc.preferredDate : '';
  const confirmedTimeSlot =
    typeof doc.confirmedTimeSlot === 'string' ? doc.confirmedTimeSlot : '';
  const timeSlot = typeof doc.timeSlot === 'string' ? doc.timeSlot : '';

  const actualWeight = Number(doc.actualWeightKg ?? 0);
  const estimatedWeight = Number(doc.totalEstimatedWeightKg ?? 0);
  const createdAtRaw = doc.createdAt;
  const createdAt =
    createdAtRaw instanceof Date
      ? createdAtRaw.toISOString()
      : typeof createdAtRaw === 'string'
      ? createdAtRaw
      : new Date().toISOString();

  return {
    id,
    requestNumber:
      typeof doc.requestNumber === 'string' ? doc.requestNumber : id,
    customerName:
      typeof customer?.name === 'string' && customer.name.trim()
        ? customer.name
        : 'Customer',
    location: location || 'Not specified',
    pickupAddress,
    scheduledDate: confirmedDate || preferredDate,
    timeSlot: confirmedTimeSlot || timeSlot,
    status: typeof doc.status === 'string' ? doc.status : 'ASSIGNED',
    totalWeightKg:
      actualWeight > 0
        ? Math.round(actualWeight * 100) / 100
        : Math.round(estimatedWeight * 100) / 100,
    createdAt,
  };
};

/**
 * Operator Dashboard Overview (scoped strictly to operatorId)
 */
export const getOperatorDashboardAnalytics = async (operatorId: string) => {
  const requestsCol = getPickupRequestsCol();
  const operatorFilter = buildOperatorMatch(operatorId);

  const [
    summaryRows,
    awaitingRecyclingRows,
    statusDistribution,
    recentAssignedDocs,
    upcomingScheduledDocs,
    recentCompletedDocs,
    wasteByCategory,
    monthlyCollections,
  ] = await Promise.all([
    requestsCol
      .aggregate<{
        totalAssigned: number;
        pendingRequests: number;
        scheduledPickups: number;
        collectedRequests: number;
        completedRequests: number;
      }>([
        { $match: operatorFilter },
        {
          $group: {
            _id: null,
            totalAssigned: { $sum: 1 },
            pendingRequests: {
              $sum: {
                $cond: [
                  { $in: ['$status', ['assigned', 'ASSIGNED', 'APPROVED']] },
                  1,
                  0,
                ],
              },
            },
            scheduledPickups: {
              $sum: {
                $cond: [{ $in: ['$status', ['scheduled', 'SCHEDULED']] }, 1, 0],
              },
            },
            collectedRequests: {
              $sum: {
                $cond: [
                  {
                    $in: ['$status', ['collected', 'COLLECTED', 'AWAITING_PAYMENT']],
                  },
                  1,
                  0,
                ],
              },
            },
            completedRequests: {
              $sum: {
                $cond: [{ $in: ['$status', ['completed', 'COMPLETED']] }, 1, 0],
              },
            },
          },
        },
        { $project: { _id: 0 } },
      ])
      .toArray(),
    // Paid requests assigned to this operator that still have pending recycling processing
    requestsCol
      .aggregate<{ awaitingRecycling: number }>([
        {
          $match: {
            $and: [
              operatorFilter,
              { paymentStatus: 'PAID' },
              { status: { $in: ['PAID', 'RECYCLING'] } },
            ],
          },
        },
        {
          $addFields: {
            requestIdStr: { $toString: '$_id' },
            totalCategories: { $size: { $ifNull: ['$items', []] } },
          },
        },
        {
          $lookup: {
            from: 'recycling_records',
            let: { reqId: '$requestIdStr' },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $and: [
                      { $eq: ['$requestId', '$$reqId'] },
                      { $eq: ['$status', 'PROCESSED'] },
                    ],
                  },
                },
              },
            ],
            as: 'processedRecords',
          },
        },
        {
          $match: {
            $expr: {
              $or: [
                { $eq: ['$totalCategories', 0] },
                { $lt: [{ $size: '$processedRecords' }, '$totalCategories'] },
              ],
            },
          },
        },
        { $count: 'awaitingRecycling' },
      ])
      .toArray(),
    getRequestStatusDistributionAggregation(operatorId),
    requestsCol
      .find(operatorFilter)
      .sort({ createdAt: -1, _id: -1 })
      .limit(5)
      .toArray(),
    requestsCol
      .find({
        $and: [operatorFilter, { status: { $in: ['scheduled', 'SCHEDULED'] } }],
      })
      .sort({ confirmedDate: 1, preferredDate: 1, createdAt: 1 })
      .limit(5)
      .toArray(),
    requestsCol
      .find({
        $and: [operatorFilter, { status: { $in: ['completed', 'COMPLETED'] } }],
      })
      .sort({ completedAt: -1, updatedAt: -1, createdAt: -1 })
      .limit(5)
      .toArray(),
    getWasteByCategoryAggregation(operatorId),
    getMonthlyCollectionStatsAggregation(operatorId),
  ]);

  const baseSummary = summaryRows[0] ?? {
    totalAssigned: 0,
    pendingRequests: 0,
    scheduledPickups: 0,
    collectedRequests: 0,
    completedRequests: 0,
  };

  const awaitingRecycling = awaitingRecyclingRows[0]?.awaitingRecycling ?? 0;

  return {
    cards: {
      totalAssigned: baseSummary.totalAssigned,
      pendingRequests: baseSummary.pendingRequests,
      newAssigned: baseSummary.pendingRequests,
      scheduledPickups: baseSummary.scheduledPickups,
      collectedRequests: baseSummary.collectedRequests,
      awaitingRecycling,
      completedRequests: baseSummary.completedRequests,
    },
    charts: {
      collectionStatistics: monthlyCollections,
      wasteCategoryDistribution: wasteByCategory,
      collectedWasteWeight: monthlyCollections,
      statusDistribution,
    },
    lists: {
      recentAssigned: recentAssignedDocs.map(formatOverviewRequest),
      upcomingScheduled: upcomingScheduledDocs.map(formatOverviewRequest),
      recentCompleted: recentCompletedDocs.map(formatOverviewRequest),
    },
  };
};

/**
 * Customer Dashboard Overview (scoped strictly to customerId)
 */
export const getCustomerDashboardAnalytics = async (customerId: string) => {
  const requestsCol = getPickupRequestsCol();
  const paymentsCol = getPaymentsCol();
  const idCandidates = buildIdCandidates(customerId);
  const customerFilter = {
    $or: [
      { customerId: { $in: idCandidates } },
      { userId: { $in: idCandidates } },
    ],
  };

  const [summaryRows, paymentRows, recentRequests, statusDistribution] =
    await Promise.all([
    requestsCol
      .aggregate<{
        totalRequests: number;
        pendingRequests: number;
        scheduledPickups: number;
        completedCollections: number;
        totalWasteCollectedKg: number;
      }>([
        { $match: customerFilter },
        {
          $group: {
            _id: null,
            totalRequests: { $sum: 1 },
            pendingRequests: {
              $sum: {
                $cond: [{ $in: ['$status', ['pending', 'REQUESTED']] }, 1, 0],
              },
            },
            scheduledPickups: {
              $sum: {
                $cond: [
                  {
                    $in: [
                      '$status',
                      [
                        'assigned',
                        'scheduled',
                        'ASSIGNED',
                        'SCHEDULED',
                        'APPROVED',
                      ],
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            completedCollections: {
              $sum: {
                $cond: [{ $in: ['$status', ['completed', 'COMPLETED']] }, 1, 0],
              },
            },
            totalWasteCollectedKg: {
              $sum: {
                $cond: [
                  {
                    $in: [
                      '$status',
                      ['collected', 'completed', 'COLLECTED', 'AWAITING_PAYMENT', 'PAID', 'RECYCLING', 'COMPLETED'],
                    ],
                  },
                  {
                    $toDouble: {
                      $ifNull: [
                        '$actualWeightKg',
                        {
                          $ifNull: [
                            '$collectedWeightKg',
                            {
                              $ifNull: [
                                '$totalEstimatedWeightKg',
                                { $ifNull: ['$estimatedWeightKg', 0] },
                              ],
                            },
                          ],
                        },
                      ],
                    },
                  },
                  0,
                ],
              },
            },
          },
        },
        {
          $project: {
            _id: 0,
            totalRequests: 1,
            pendingRequests: 1,
            scheduledPickups: 1,
            completedCollections: 1,
            totalWasteCollectedKg: { $round: ['$totalWasteCollectedKg', 2] },
          },
        },
      ])
      .toArray(),
    paymentsCol
      .aggregate<{ totalAmountPaid: number }>([
        {
          $match: {
            ...customerFilter,
            status: { $in: ['PAID', 'paid', 'completed', 'succeeded'] },
            verified: { $ne: false },
          },
        },
        {
          $group: {
            _id: null,
            totalAmountPaid: {
              $sum: { $toDouble: { $ifNull: ['$amount', 0] } },
            },
          },
        },
        {
          $project: {
            _id: 0,
            totalAmountPaid: { $round: ['$totalAmountPaid', 2] },
          },
        },
      ])
      .toArray(),
    requestsCol
      .aggregate<{
        id: string;
        requestNumber: string;
        categoryName: string;
        location: string;
        scheduledDate: string;
        timeSlot: string;
        totalWeightKg: number;
        status: string;
        paymentStatus: string;
      }>([
        { $match: customerFilter },
        { $sort: { createdAt: -1 } },
        { $limit: 5 },
        {
          $project: {
            _id: 0,
            id: { $toString: '$_id' },
            requestNumber: {
              $ifNull: ['$requestNumber', { $toString: '$_id' }],
            },
            categoryName: {
              $ifNull: [
                { $arrayElemAt: ['$items.categoryName', 0] },
                {
                  $ifNull: [
                    '$categorySnapshot.categoryName',
                    { $ifNull: ['$categoryName', 'Waste Pickup'] },
                  ],
                },
              ],
            },
            location: {
              $ifNull: [
                '$areaSnapshot.areaName',
                { $ifNull: ['$pickupAddress', ''] },
              ],
            },
            scheduledDate: {
              $ifNull: [
                '$confirmedDate',
                {
                  $ifNull: [
                    '$preferredDate',
                    { $ifNull: ['$scheduledDate', { $ifNull: ['$pickupDate', ''] }] },
                  ],
                },
              ],
            },
            timeSlot: {
              $ifNull: ['$confirmedTimeSlot', { $ifNull: ['$timeSlot', ''] }],
            },
            totalWeightKg: {
              $round: [
                {
                  $toDouble: {
                    $ifNull: [
                      '$actualWeightKg',
                      {
                        $ifNull: [
                          '$totalEstimatedWeightKg',
                          { $ifNull: ['$estimatedWeightKg', 0] },
                        ],
                      },
                    ],
                  },
                },
                2,
              ],
            },
            status: { $ifNull: ['$status', 'REQUESTED'] },
            paymentStatus: { $ifNull: ['$paymentStatus', 'UNPAID'] },
          },
        },
      ])
      .toArray(),
    requestsCol
      .aggregate<StatusDistributionItem>([
        { $match: customerFilter },
        {
          $group: {
            _id: { $ifNull: ['$status', 'REQUESTED'] },
            count: { $sum: 1 },
          },
        },
        {
          $project: {
            _id: 0,
            status: '$_id',
            count: 1,
          },
        },
        { $sort: { count: -1 } },
      ])
      .toArray(),
  ]);

  const summary = summaryRows[0] ?? {
    totalRequests: 0,
    pendingRequests: 0,
    scheduledPickups: 0,
    completedCollections: 0,
    totalWasteCollectedKg: 0,
  };

  return {
    cards: {
      ...summary,
      totalAmountPaid: paymentRows[0]?.totalAmountPaid ?? 0,
    },
    recentRequests,
    statusDistribution,
  };
};

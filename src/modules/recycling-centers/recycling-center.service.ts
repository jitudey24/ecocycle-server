import { Filter, ObjectId } from 'mongodb';
import { ApiError } from '../../utils/ApiError.js';
import { buildPaginationMeta } from '../../utils/pagination.js';
import { getRecyclingRecordsCollection } from '../recycling/recycling.model.js';
import {
  getRecyclingCentersCollection,
  RecyclingCenterDocument,
  RecyclingCenterDTO,
  RecyclingCenterStatus,
  toRecyclingCenterDTO,
} from './recycling-center.model.js';
import {
  AdminRecyclingCentersQueryInput,
  CreateRecyclingCenterInput,
  UpdateRecyclingCenterInput,
} from './recycling-center.validation.js';

const parseObjectId = (id: string): ObjectId => {
  if (!ObjectId.isValid(id)) {
    throw new ApiError(400, 'Invalid recycling center ID.');
  }
  return new ObjectId(id);
};

const escapeRegex = (value: string): string => {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
};

export const countRecyclingCenterUsage = async (
  centerId: ObjectId
): Promise<number> => {
  const recordsCol = getRecyclingRecordsCollection();
  const idStr = centerId.toHexString();

  return recordsCol.countDocuments({
    $or: [
      { recyclingCenterId: idStr },
      { recyclingCenterId: centerId as unknown as string },
    ],
  });
};

export const listAdminRecyclingCenters = async (
  filters: AdminRecyclingCentersQueryInput
): Promise<{
  centers: RecyclingCenterDTO[];
  pagination: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}> => {
  const col = getRecyclingCentersCollection();
  const query: Filter<RecyclingCenterDocument> = {};

  if (filters.status === 'active' || filters.status === 'inactive') {
    query.status = filters.status;
  }

  if (filters.search) {
    const pattern = escapeRegex(filters.search);
    query.$or = [
      { name: { $regex: pattern, $options: 'i' } },
      { address: { $regex: pattern, $options: 'i' } },
      { city: { $regex: pattern, $options: 'i' } },
      { contactPerson: { $regex: pattern, $options: 'i' } },
    ];
  }

  const total = await col.countDocuments(query);
  const { pagination, skip, limit } = buildPaginationMeta(
    total,
    filters.page,
    filters.limit
  );

  const sortDirection = filters.sortOrder === 'asc' ? 1 : -1;
  const docs = await col
    .find(query)
    .sort({ [filters.sortBy]: sortDirection, _id: -1 })
    .skip(skip)
    .limit(limit)
    .toArray();

  const centers = await Promise.all(
    docs.map(async (doc) => {
      const usageCount = await countRecyclingCenterUsage(doc._id);
      return toRecyclingCenterDTO(doc, usageCount);
    })
  );

  return {
    centers,
    pagination,
  };
};

export const listActiveRecyclingCenters = async (): Promise<
  RecyclingCenterDTO[]
> => {
  const col = getRecyclingCentersCollection();
  const docs = await col
    .find({
      status: {
        $in: ['active', 'ACTIVE'] as unknown as RecyclingCenterStatus[],
      },
    })
    .sort({ name: 1 })
    .toArray();

  return docs.map((doc) => toRecyclingCenterDTO(doc, 0));
};

export const getRecyclingCenterById = async (
  id: string
): Promise<RecyclingCenterDTO> => {
  const objectId = parseObjectId(id);
  const col = getRecyclingCentersCollection();
  const doc = await col.findOne({ _id: objectId });

  if (!doc) {
    throw new ApiError(404, 'Recycling center not found.');
  }

  const usageCount = await countRecyclingCenterUsage(doc._id);
  return toRecyclingCenterDTO(doc, usageCount);
};

export const createRecyclingCenter = async (
  input: CreateRecyclingCenterInput
): Promise<RecyclingCenterDTO> => {
  const col = getRecyclingCentersCollection();

  const duplicate = await col.findOne({
    name: { $regex: `^${escapeRegex(input.name)}$`, $options: 'i' },
    city: { $regex: `^${escapeRegex(input.city)}$`, $options: 'i' },
  });

  if (duplicate) {
    throw new ApiError(
      409,
      `Recycling center "${input.name}" in "${input.city}" already exists.`
    );
  }

  const now = new Date();
  const doc: RecyclingCenterDocument = {
    name: input.name,
    address: input.address,
    city: input.city,
    ...(input.contactPerson ? { contactPerson: input.contactPerson } : {}),
    ...(input.phone ? { phone: input.phone } : {}),
    ...(input.description ? { description: input.description } : {}),
    status: input.status,
    createdAt: now,
    updatedAt: now,
  };

  const result = await col.insertOne(doc);
  return toRecyclingCenterDTO({ ...doc, _id: result.insertedId }, 0);
};

export const updateRecyclingCenter = async (
  id: string,
  input: UpdateRecyclingCenterInput
): Promise<RecyclingCenterDTO> => {
  const objectId = parseObjectId(id);
  const col = getRecyclingCentersCollection();

  const existing = await col.findOne({ _id: objectId });
  if (!existing) {
    throw new ApiError(404, 'Recycling center not found.');
  }

  const nextName = input.name ?? existing.name;
  const nextCity = input.city ?? existing.city;

  if (
    nextName.toLowerCase() !== existing.name.toLowerCase() ||
    nextCity.toLowerCase() !== existing.city.toLowerCase()
  ) {
    const duplicate = await col.findOne({
      _id: { $ne: objectId },
      name: { $regex: `^${escapeRegex(nextName)}$`, $options: 'i' },
      city: { $regex: `^${escapeRegex(nextCity)}$`, $options: 'i' },
    });

    if (duplicate) {
      throw new ApiError(
        409,
        `Recycling center "${nextName}" in "${nextCity}" already exists.`
      );
    }
  }

  const setFields: Partial<RecyclingCenterDocument> = {
    updatedAt: new Date(),
  };
  const unsetFields: Record<string, ''> = {};

  if (input.name !== undefined) setFields.name = input.name;
  if (input.address !== undefined) setFields.address = input.address;
  if (input.city !== undefined) setFields.city = input.city;
  if (input.status !== undefined) setFields.status = input.status;

  if (input.contactPerson !== undefined) {
    if (input.contactPerson === '') {
      unsetFields.contactPerson = '';
    } else {
      setFields.contactPerson = input.contactPerson;
    }
  }

  if (input.phone !== undefined) {
    if (input.phone === '') {
      unsetFields.phone = '';
    } else {
      setFields.phone = input.phone;
    }
  }

  if (input.description !== undefined) {
    if (input.description === '') {
      unsetFields.description = '';
    } else {
      setFields.description = input.description;
    }
  }

  await col.updateOne(
    { _id: objectId },
    {
      $set: setFields,
      ...(Object.keys(unsetFields).length > 0 ? { $unset: unsetFields } : {}),
    }
  );

  const updated = await col.findOne({ _id: objectId });
  if (!updated) {
    throw new ApiError(404, 'Recycling center not found.');
  }

  const usageCount = await countRecyclingCenterUsage(updated._id);
  return toRecyclingCenterDTO(updated, usageCount);
};

export const updateRecyclingCenterStatus = async (
  id: string,
  status: RecyclingCenterStatus
): Promise<RecyclingCenterDTO> => {
  return updateRecyclingCenter(id, { status });
};

export const deleteRecyclingCenter = async (
  id: string
): Promise<{ deletedId: string }> => {
  const objectId = parseObjectId(id);
  const col = getRecyclingCentersCollection();

  const existing = await col.findOne({ _id: objectId });
  if (!existing) {
    throw new ApiError(404, 'Recycling center not found.');
  }

  const usageCount = await countRecyclingCenterUsage(objectId);
  if (usageCount > 0) {
    throw new ApiError(
      409,
      'This recycling center is referenced by existing recycling records and cannot be permanently deleted. Please deactivate it instead.'
    );
  }

  await col.deleteOne({ _id: objectId });
  return { deletedId: id };
};

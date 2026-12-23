import { Filter, ObjectId } from 'mongodb';
import { ApiError } from '../../utils/ApiError.js';
import {
  buildPaginationMeta,
  escapeRegex as escapeRegexUtil,
  PaginationMeta,
} from '../../utils/pagination.js';
import {
  AreaDocument,
  AreaDTO,
  AreaSnapshot,
  AreaStatus,
  getAreasCollection,
  getPickupRequestsCollection,
  toAreaDTO,
  toAreaSnapshot,
} from './area.model.js';
import {
  AdminAreasQueryInput,
  CreateAreaInput,
  UpdateAreaInput,
} from './area.validation.js';

const parseObjectId = (id: string): ObjectId => {
  if (!ObjectId.isValid(id)) {
    throw new ApiError(400, 'Invalid service area ID.');
  }
  return new ObjectId(id);
};

const escapeRegex = (value: string): string => {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
};

export const countAreaUsage = async (areaId: ObjectId): Promise<number> => {
  const requestsCollection = getPickupRequestsCollection();
  const idStr = areaId.toHexString();

  return requestsCollection.countDocuments({
    $or: [
      { areaId },
      { areaId: idStr },
      { 'areaSnapshot.areaId': idStr },
    ],
  });
};

export const listAdminAreas = async (
  filters: AdminAreasQueryInput
): Promise<{
  areas: AreaDTO[];
  pagination: PaginationMeta;
}> => {
  const collection = getAreasCollection();
  const query: Filter<AreaDocument> = {};

  if (filters.status === 'active' || filters.status === 'inactive') {
    query.status = filters.status;
  }

  if (filters.search) {
    const pattern = escapeRegexUtil(filters.search);
    const searchOr: Filter<AreaDocument>[] = [
      { name: { $regex: pattern, $options: 'i' } },
      { code: { $regex: pattern, $options: 'i' } },
      { city: { $regex: pattern, $options: 'i' } },
      { description: { $regex: pattern, $options: 'i' } },
    ];
    if (ObjectId.isValid(filters.search)) {
      searchOr.push({ _id: new ObjectId(filters.search) });
    }
    query.$or = searchOr;
  }

  const total = await collection.countDocuments(query);
  const { pagination, skip, limit } = buildPaginationMeta(
    total,
    filters.page,
    filters.limit
  );

  const sortDirection = filters.sortOrder === 'asc' ? 1 : -1;
  const docs = await collection
    .find(query)
    .sort({ [filters.sortBy]: sortDirection, _id: -1 })
    .skip(skip)
    .limit(limit)
    .toArray();

  const areas = await Promise.all(
    docs.map(async (doc) => {
      const usageCount = await countAreaUsage(doc._id);
      return toAreaDTO(doc, usageCount);
    })
  );

  return {
    areas,
    pagination,
  };
};

export const listActiveAreas = async (): Promise<AreaDTO[]> => {
  const collection = getAreasCollection();
  const docs = await collection
    .find({ status: 'active' })
    .sort({ name: 1 })
    .toArray();

  return docs.map((doc) => toAreaDTO(doc, 0));
};

export const getAreaById = async (id: string): Promise<AreaDTO> => {
  const objectId = parseObjectId(id);
  const collection = getAreasCollection();
  const doc = await collection.findOne({ _id: objectId });

  if (!doc) {
    throw new ApiError(404, 'Service area not found.');
  }

  const usageCount = await countAreaUsage(doc._id);
  return toAreaDTO(doc, usageCount);
};

/**
 * Validates that a selected area exists and is currently Active,
 * returning an immutable snapshot to store in new pickup requests.
 */
export const requireActiveAreaSnapshot = async (
  areaId: string
): Promise<AreaSnapshot> => {
  const objectId = parseObjectId(areaId);
  const collection = getAreasCollection();
  const doc = await collection.findOne({ _id: objectId });

  if (!doc) {
    throw new ApiError(404, 'Selected service area was not found.');
  }

  if (doc.status !== 'active') {
    throw new ApiError(
      400,
      `Service area "${doc.name}" is currently inactive and cannot be selected for new pickup requests.`
    );
  }

  return toAreaSnapshot(toAreaDTO(doc, 0));
};

export const createArea = async (input: CreateAreaInput): Promise<AreaDTO> => {
  const collection = getAreasCollection();

  const duplicate = await collection.findOne({
    name: { $regex: `^${escapeRegex(input.name)}$`, $options: 'i' },
    city: { $regex: `^${escapeRegex(input.city)}$`, $options: 'i' },
  });

  if (duplicate) {
    throw new ApiError(
      409,
      `Service area "${input.name}" in "${input.city}" already exists.`
    );
  }

  const now = new Date();
  const doc: AreaDocument = {
    name: input.name,
    city: input.city,
    description: input.description,
    status: input.status,
    createdAt: now,
    updatedAt: now,
  };

  const result = await collection.insertOne(doc);
  return toAreaDTO({ ...doc, _id: result.insertedId }, 0);
};

export const updateArea = async (
  id: string,
  input: UpdateAreaInput
): Promise<AreaDTO> => {
  const objectId = parseObjectId(id);
  const collection = getAreasCollection();

  const existing = await collection.findOne({ _id: objectId });
  if (!existing) {
    throw new ApiError(404, 'Service area not found.');
  }

  const nextName = input.name ?? existing.name;
  const nextCity = input.city ?? existing.city;

  if (
    nextName.toLowerCase() !== existing.name.toLowerCase() ||
    nextCity.toLowerCase() !== existing.city.toLowerCase()
  ) {
    const duplicate = await collection.findOne({
      _id: { $ne: objectId },
      name: { $regex: `^${escapeRegex(nextName)}$`, $options: 'i' },
      city: { $regex: `^${escapeRegex(nextCity)}$`, $options: 'i' },
    });
    if (duplicate) {
      throw new ApiError(
        409,
        `Service area "${nextName}" in "${nextCity}" already exists.`
      );
    }
  }

  await collection.updateOne(
    { _id: objectId },
    {
      $set: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.city !== undefined ? { city: input.city } : {}),
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        updatedAt: new Date(),
      },
    }
  );

  const updated = await collection.findOne({ _id: objectId });
  if (!updated) {
    throw new ApiError(404, 'Service area not found.');
  }

  const usageCount = await countAreaUsage(updated._id);
  return toAreaDTO(updated, usageCount);
};

export const updateAreaStatus = async (
  id: string,
  status: AreaStatus
): Promise<AreaDTO> => {
  return updateArea(id, { status });
};

export const deleteArea = async (
  id: string
): Promise<{ deletedId: string }> => {
  const objectId = parseObjectId(id);
  const collection = getAreasCollection();

  const existing = await collection.findOne({ _id: objectId });
  if (!existing) {
    throw new ApiError(404, 'Service area not found.');
  }

  const usageCount = await countAreaUsage(objectId);
  if (usageCount > 0) {
    throw new ApiError(
      409,
      'This service area is referenced by existing collection requests and cannot be permanently deleted. Please deactivate it instead.'
    );
  }

  await collection.deleteOne({ _id: objectId });
  return { deletedId: id };
};

import { Filter, ObjectId } from 'mongodb';
import { ApiError } from '../../utils/ApiError.js';
import {
  buildPaginationMeta,
  escapeRegex as escapeRegexUtil,
  PaginationMeta,
} from '../../utils/pagination.js';
import {
  CategoryDocument,
  CategoryDTO,
  getCategoriesCollection,
  getPickupRequestsCollection,
  toCategoryDTO,
} from './category.model.js';
import {
  AdminCategoriesQueryInput,
  CreateCategoryInput,
  UpdateCategoryInput,
} from './category.validation.js';

const parseObjectId = (id: string): ObjectId => {
  if (!ObjectId.isValid(id)) {
    throw new ApiError(400, 'Invalid category ID.');
  }
  return new ObjectId(id);
};

const escapeRegex = (value: string): string => {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
};

export const countCategoryUsage = async (categoryId: ObjectId): Promise<number> => {
  const requestsCollection = getPickupRequestsCollection();
  const idStr = categoryId.toHexString();

  return requestsCollection.countDocuments({
    $or: [
      { categoryId },
      { categoryId: idStr },
      { 'categorySnapshot.categoryId': idStr },
      { 'items.categoryId': idStr },
      { 'items.categoryId': categoryId },
    ],
  });
};

export const createCategory = async (
  input: CreateCategoryInput,
  uploadedImageUrl?: string
): Promise<CategoryDTO> => {
  const collection = getCategoriesCollection();

  const existing = await collection.findOne({
    name: { $regex: `^${escapeRegex(input.name)}$`, $options: 'i' },
  });

  if (existing) {
    throw new ApiError(409, `A category named "${input.name}" already exists.`);
  }

  const now = new Date();
  const doc: CategoryDocument = {
    name: input.name,
    description: input.description,
    imageUrl: uploadedImageUrl ?? input.imageUrl ?? '',
    pricePerKg: input.pricePerKg,
    status: input.status,
    createdAt: now,
    updatedAt: now,
  };

  const result = await collection.insertOne(doc);
  return toCategoryDTO({ ...doc, _id: result.insertedId }, 0);
};

export const getAdminCategories = async (
  filters: AdminCategoriesQueryInput
): Promise<{
  categories: CategoryDTO[];
  pagination: PaginationMeta;
}> => {
  const collection = getCategoriesCollection();
  const query: Filter<CategoryDocument> = {};

  if (filters.status === 'active' || filters.status === 'inactive') {
    query.status = filters.status;
  }

  if (filters.search) {
    const pattern = escapeRegexUtil(filters.search);
    query.$or = [
      { name: { $regex: pattern, $options: 'i' } },
      { description: { $regex: pattern, $options: 'i' } },
    ];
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

  const categories = await Promise.all(
    docs.map(async (doc) => {
      const usageCount = await countCategoryUsage(doc._id);
      return toCategoryDTO(doc, usageCount);
    })
  );

  return {
    categories,
    pagination,
  };
};

export const getActiveCategories = async (): Promise<CategoryDTO[]> => {
  const collection = getCategoriesCollection();
  const docs = await collection
    .find({ status: 'active' })
    .sort({ name: 1 })
    .toArray();

  return docs.map((doc) => toCategoryDTO(doc, 0));
};

export const getCategoryById = async (id: string): Promise<CategoryDTO> => {
  const objectId = parseObjectId(id);
  const collection = getCategoriesCollection();
  const doc = await collection.findOne({ _id: objectId });

  if (!doc) {
    throw new ApiError(404, 'Waste category not found.');
  }

  const usageCount = await countCategoryUsage(doc._id);
  return toCategoryDTO(doc, usageCount);
};

export const updateCategory = async (
  id: string,
  input: UpdateCategoryInput,
  uploadedImageUrl?: string
): Promise<CategoryDTO> => {
  const objectId = parseObjectId(id);
  const collection = getCategoriesCollection();

  const existing = await collection.findOne({ _id: objectId });
  if (!existing) {
    throw new ApiError(404, 'Waste category not found.');
  }

  if (input.name && input.name.toLowerCase() !== existing.name.toLowerCase()) {
    const duplicate = await collection.findOne({
      _id: { $ne: objectId },
      name: { $regex: `^${escapeRegex(input.name)}$`, $options: 'i' },
    });
    if (duplicate) {
      throw new ApiError(409, `A category named "${input.name}" already exists.`);
    }
  }

  const nextImageUrl = uploadedImageUrl ?? input.imageUrl ?? existing.imageUrl;

  const updateFields: Partial<CategoryDocument> = {
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.description !== undefined ? { description: input.description } : {}),
    ...(input.pricePerKg !== undefined ? { pricePerKg: input.pricePerKg } : {}),
    ...(input.status !== undefined ? { status: input.status } : {}),
    imageUrl: nextImageUrl,
    updatedAt: new Date(),
  };

  await collection.updateOne({ _id: objectId }, { $set: updateFields });

  const updated = await collection.findOne({ _id: objectId });
  if (!updated) {
    throw new ApiError(404, 'Waste category not found.');
  }

  const usageCount = await countCategoryUsage(updated._id);
  return toCategoryDTO(updated, usageCount);
};

export const deleteCategory = async (
  id: string
): Promise<{ deletedId: string }> => {
  const objectId = parseObjectId(id);
  const collection = getCategoriesCollection();

  const existing = await collection.findOne({ _id: objectId });
  if (!existing) {
    throw new ApiError(404, 'Waste category not found.');
  }

  const usageCount = await countCategoryUsage(objectId);
  if (usageCount > 0) {
    throw new ApiError(
      409,
      'This category is already used in existing collection requests and cannot be permanently deleted. Please deactivate it instead.'
    );
  }

  await collection.deleteOne({ _id: objectId });

  return { deletedId: id };
};

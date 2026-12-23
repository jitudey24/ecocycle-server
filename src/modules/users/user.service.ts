import { Filter, ObjectId } from 'mongodb';
import { UserRole } from '../../config/auth.js';
import { ApiError } from '../../utils/ApiError.js';
import {
  getUsersCollection,
  toUserProfileDTO,
  UserProfileDocument,
  UserProfileDTO,
} from './user.model.js';
import { UpdateProfileInput } from './user.validation.js';

const buildUserLookupFilter = (userId: string): Filter<UserProfileDocument> => {
  if (ObjectId.isValid(userId)) {
    return {
      $or: [
        { _id: new ObjectId(userId) },
        { _id: userId },
        { id: userId },
      ],
    };
  }

  return {
    $or: [{ _id: userId }, { id: userId }],
  };
};

export const getMyProfile = async (userId: string): Promise<UserProfileDTO> => {
  const usersCollection = getUsersCollection();
  const doc = await usersCollection.findOne(buildUserLookupFilter(userId));

  if (!doc) {
    throw new ApiError(404, 'User profile not found.');
  }

  return toUserProfileDTO(doc);
};

export const updateMyProfile = async (
  userId: string,
  role: UserRole,
  input: UpdateProfileInput
): Promise<UserProfileDTO> => {
  const usersCollection = getUsersCollection();
  const existing = await usersCollection.findOne(buildUserLookupFilter(userId));

  if (!existing) {
    throw new ApiError(404, 'User profile not found.');
  }

  if (existing.banned) {
    throw new ApiError(
      403,
      'Your account has been deactivated. Please contact an administrator.'
    );
  }

  const updateFields: Record<string, unknown> = {
    updatedAt: new Date(),
  };

  if (input.name !== undefined) {
    updateFields.name = input.name;
  }
  if (input.phone !== undefined) {
    updateFields.phone = input.phone;
  }
  if (input.image !== undefined) {
    updateFields.image = input.image;
  }
  if (input.bio !== undefined) {
    updateFields.bio = input.bio;
  }
  if (role === 'customer' && input.address !== undefined) {
    updateFields.address = input.address;
  }
  if (role === 'operator') {
    if (input.vehicleInfo !== undefined) {
      updateFields.vehicleInfo = input.vehicleInfo;
    }
    if (input.serviceZone !== undefined) {
      updateFields.serviceZone = input.serviceZone;
    }
  }
  if (role === 'admin' && input.department !== undefined) {
    updateFields.department = input.department;
  }

  await usersCollection.updateOne(
    { _id: existing._id },
    { $set: updateFields }
  );

  const updated = await usersCollection.findOne({ _id: existing._id });
  if (!updated) {
    throw new ApiError(404, 'User profile not found.');
  }

  return toUserProfileDTO(updated);
};

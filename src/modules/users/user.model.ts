import { Collection, ObjectId } from 'mongodb';
import { UserRole, USER_ROLES } from '../../config/auth.js';
import { getDB } from '../../config/db.js';

export interface UserProfileDocument {
  _id: ObjectId | string;
  id?: string;
  name: string;
  email: string;
  phone?: string | null;
  image?: string | null;
  role?: string;
  banned?: boolean | null;
  emailVerified?: boolean;
  address?: string | null;
  vehicleInfo?: string | null;
  serviceZone?: string | null;
  department?: string | null;
  bio?: string | null;
  createdAt?: Date | string;
  updatedAt?: Date | string;
}

export interface UserProfileDTO {
  id: string;
  name: string;
  email: string;
  phone: string;
  image: string | null;
  role: UserRole;
  status: 'active' | 'inactive';
  emailVerified: boolean;
  address: string;
  vehicleInfo: string;
  serviceZone: string;
  department: string;
  bio: string;
  createdAt: string;
  updatedAt: string;
}

export const USERS_COLLECTION = 'user';

export const getUsersCollection = (): Collection<UserProfileDocument> => {
  return getDB().collection<UserProfileDocument>(USERS_COLLECTION);
};

const toIsoString = (value: unknown): string => {
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }
  return new Date().toISOString();
};

const normalizeRole = (role: unknown): UserRole => {
  return USER_ROLES.includes(role as UserRole)
    ? (role as UserRole)
    : 'customer';
};

export const toUserProfileDTO = (doc: UserProfileDocument): UserProfileDTO => ({
  id: typeof doc._id === 'string' ? doc._id : doc._id.toHexString(),
  name: doc.name ?? '',
  email: doc.email ?? '',
  phone: doc.phone ?? '',
  image: typeof doc.image === 'string' && doc.image.trim() ? doc.image.trim() : null,
  role: normalizeRole(doc.role),
  status: doc.banned ? 'inactive' : 'active',
  emailVerified: Boolean(doc.emailVerified),
  address: doc.address ?? '',
  vehicleInfo: doc.vehicleInfo ?? '',
  serviceZone: doc.serviceZone ?? '',
  department: doc.department ?? '',
  bio: doc.bio ?? '',
  createdAt: toIsoString(doc.createdAt),
  updatedAt: toIsoString(doc.updatedAt),
});

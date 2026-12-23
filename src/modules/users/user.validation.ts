import { UserRole } from '../../config/auth.js';
import { ApiError } from '../../utils/ApiError.js';

export interface UpdateProfileInput {
  name?: string;
  phone?: string;
  image?: string | null;
  bio?: string;
  address?: string;
  vehicleInfo?: string;
  serviceZone?: string;
  department?: string;
}

const PHONE_REGEX = /^[0-9+\-\s()]{6,20}$/;

const IMMUTABLE_FIELDS = new Set([
  'email',
  'role',
  'roles',
  'permissions',
  'banned',
  'banReason',
  'banExpires',
  'emailVerified',
  'status',
  'isBlocked',
  'subscriptionPlan',
  'subscriptionExpiresAt',
  '_id',
  'id',
  'userId',
  'createdAt',
]);

const ROLE_ALLOWED_FIELDS: Record<UserRole, ReadonlySet<string>> = {
  customer: new Set(['name', 'phone', 'image', 'bio', 'address']),
  operator: new Set(['name', 'phone', 'image', 'bio', 'vehicleInfo', 'serviceZone']),
  admin: new Set(['name', 'phone', 'image', 'bio', 'department']),
};

const validateImageUrl = (value: unknown): string | null => {
  if (value === null || value === '') {
    return null;
  }

  if (typeof value !== 'string') {
    throw new ApiError(400, 'Profile image must be a valid image URL.');
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  if (trimmed.length > 500) {
    throw new ApiError(400, 'Profile image URL is too long.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ApiError(400, 'Profile image must be a valid HTTP or HTTPS URL.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ApiError(400, 'Profile image URL must use HTTP or HTTPS.');
  }

  return trimmed;
};

const validateOptionalText = (
  value: unknown,
  label: string,
  maxLength: number
): string => {
  if (typeof value !== 'string') {
    throw new ApiError(400, `${label} must be a valid text value.`);
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    throw new ApiError(400, `${label} must not exceed ${maxLength} characters.`);
  }
  return trimmed;
};

export const validateUpdateProfile = (
  rawBody: unknown,
  role: UserRole
): UpdateProfileInput => {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    throw new ApiError(400, 'Invalid profile update payload.');
  }

  const body = rawBody as Record<string, unknown>;
  const allowedFields = ROLE_ALLOWED_FIELDS[role];

  for (const key of Object.keys(body)) {
    if (IMMUTABLE_FIELDS.has(key)) {
      throw new ApiError(
        403,
        `Field "${key}" cannot be modified. Email, role, permissions, and account status are protected.`
      );
    }

    if (!allowedFields.has(key)) {
      throw new ApiError(
        400,
        `Field "${key}" is not permitted for your account profile.`
      );
    }
  }

  const updates: UpdateProfileInput = {};

  if (body.name !== undefined) {
    if (
      typeof body.name !== 'string' ||
      body.name.trim().length < 2 ||
      body.name.trim().length > 80
    ) {
      throw new ApiError(400, 'Full name must be between 2 and 80 characters.');
    }
    updates.name = body.name.trim();
  }

  if (body.phone !== undefined) {
    if (typeof body.phone !== 'string' || !PHONE_REGEX.test(body.phone.trim())) {
      throw new ApiError(400, 'Please enter a valid phone number (6–20 digits).');
    }
    updates.phone = body.phone.trim();
  }

  if (body.image !== undefined) {
    updates.image = validateImageUrl(body.image);
  }

  if (body.bio !== undefined) {
    updates.bio = validateOptionalText(body.bio, 'Bio', 300);
  }

  if (role === 'customer' && body.address !== undefined) {
    updates.address = validateOptionalText(body.address, 'Default pickup address', 200);
  }

  if (role === 'operator') {
    if (body.vehicleInfo !== undefined) {
      updates.vehicleInfo = validateOptionalText(body.vehicleInfo, 'Vehicle information', 120);
    }
    if (body.serviceZone !== undefined) {
      updates.serviceZone = validateOptionalText(body.serviceZone, 'Service zone', 120);
    }
  }

  if (role === 'admin' && body.department !== undefined) {
    updates.department = validateOptionalText(body.department, 'Department', 100);
  }

  if (Object.keys(updates).length === 0) {
    throw new ApiError(400, 'Please provide at least one profile field to update.');
  }

  return updates;
};

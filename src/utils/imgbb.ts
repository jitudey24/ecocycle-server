import { env } from '../config/env.js';
import { ApiError } from './ApiError.js';

interface ImgBBResponse {
  success?: boolean;
  status?: number;
  status_code?: number;
  status_txt?: string;
  data?: {
    url?: string;
    display_url?: string;
  };
  error?: {
    message?: string;
    code?: number;
  };
}

const sanitizeErrorMessage = (message: string): string => {
  if (!env.IMGBB_API_KEY) return message;
  return message.split(env.IMGBB_API_KEY).join('[REDACTED]');
};

export const uploadImageToImgBB = async (
  fileBuffer: Buffer,
  originalName?: string,
  mimeType = 'image/png'
): Promise<string> => {
  const formData = new FormData();
  formData.append('key', env.IMGBB_API_KEY);
  formData.append(
    'image',
    new Blob([new Uint8Array(fileBuffer)], { type: mimeType }),
    originalName || 'upload.png'
  );

  let response: Response;
  try {
    response = await fetch('https://api.imgbb.com/1/upload', {
      method: 'POST',
      body: formData,
    });
  } catch {
    throw new ApiError(
      502,
      'Unable to reach ImgBB upload endpoint. Please try again.'
    );
  }

  const payload = (await response.json().catch(() => null)) as ImgBBResponse | null;

  if (!response.ok || !payload?.success) {
    const rawMessage =
      payload?.error?.message ??
      payload?.status_txt ??
      `ImgBB upload failed with HTTP ${response.status}.`;
    const statusCode =
      response.status >= 400 && response.status < 500 ? response.status : 502;
    throw new ApiError(statusCode, sanitizeErrorMessage(rawMessage));
  }

  const imageUrl = payload.data?.url ?? payload.data?.display_url;
  if (!imageUrl) {
    throw new ApiError(502, 'ImgBB response did not include data.url.');
  }

  return imageUrl;
};

// import { NextFunction, Request, Response } from 'express';
// import multer, { MulterError } from 'multer';
// import { ApiError } from '../utils/ApiError.js';

// const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB
// const ALLOWED_MIME_TYPES = new Set([
//   'image/jpeg',
//   'image/png',
//   'image/webp',
//   'image/gif',
// ]);

// const upload = multer({
//   storage: multer.memoryStorage(),
//   limits: {
//     fileSize: MAX_IMAGE_SIZE_BYTES,
//   },
//   fileFilter: (_req, file, cb) => {
//     if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
//       cb(
//         new ApiError(
//           400,
//           'Invalid image format. Only JPEG, PNG, WebP, and GIF images are allowed.'
//         )
//       );
//       return;
//     }
//     cb(null, true);
//   },
// });

// export const uploadCategoryImage = (
//   req: Request,
//   res: Response,
//   next: NextFunction
// ): void => {
//   upload.single('image')(req, res, (err: unknown) => {
//     if (!err) {
//       next();
//       return;
//     }

//     if (err instanceof MulterError) {
//       if (err.code === 'LIMIT_FILE_SIZE') {
//         next(new ApiError(400, 'Image size must not exceed 5 MB.'));
//         return;
//       }
//       next(new ApiError(400, err.message));
//       return;
//     }

//     next(err);
//   });
// };

// import { fromNodeHeaders } from 'better-auth/node';
// import { NextFunction, Request, Response } from 'express';
// import { getAuth, UserRole } from '../config/auth.js';
// import { ApiError } from '../utils/ApiError.js';

// export interface AuthUser {
//   id: string;
//   name: string;
//   email: string;
//   phone?: string | null;
//   role: UserRole;
// }

// export interface AuthenticatedRequest extends Request {
//   user: AuthUser;
//   sessionId: string;
// }

// export const requireAuth = async (
//   req: Request,
//   _res: Response,
//   next: NextFunction
// ): Promise<void> => {
//   try {
//     const session = await getAuth().api.getSession({
//       headers: fromNodeHeaders(req.headers),
//     });

//     if (!session) {
//       next(new ApiError(401, 'Authentication required.'));
//       return;
//     }

//     const sessionUser = session.user as AuthUser & { banned?: boolean | null };
//     if (sessionUser.banned) {
//       next(
//         new ApiError(
//           403,
//           'Your account has been deactivated. Please contact an administrator.'
//         )
//       );
//       return;
//     }

//     const authenticatedReq = req as AuthenticatedRequest;
//     authenticatedReq.user = sessionUser;
//     authenticatedReq.sessionId = session.session.id;
//     next();
//   } catch (error) {
//     next(error);
//   }
// };

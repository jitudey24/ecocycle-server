// import { NextFunction, Request, Response } from 'express';
// import { AuthenticatedRequest } from '../../middlewares/auth.middleware.js';
// import { ApiResponse } from '../../utils/ApiResponse.js';
// import { generateAiAssistantReply } from './ai.service.js';
// import { validateAiChatBody } from './ai.validation.js';

// export const chatWithAiAssistantHandler = async (
//   req: Request,
//   res: Response,
//   next: NextFunction
// ): Promise<void> => {
//   try {
//     const { user } = req as AuthenticatedRequest;
//     const input = validateAiChatBody(req.body);
//     const data = await generateAiAssistantReply(input, user.role);

//     res
//       .status(200)
//       .json(
//         new ApiResponse(200, data, 'AI assistant response generated successfully.')
//       );
//   } catch (error) {
//     next(error);
//   }
// };

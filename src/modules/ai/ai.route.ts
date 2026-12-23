import { Router } from 'express';
import { chatWithAiAssistantHandler } from './ai.controller.js';

export const aiRoutes = Router();

aiRoutes.post('/chat', chatWithAiAssistantHandler);

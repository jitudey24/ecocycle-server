import { ApiError } from '../../utils/ApiError.js';

export type ChatHistoryRole = 'user' | 'assistant';

export interface ChatHistoryEntry {
  role: ChatHistoryRole;
  text: string;
}

export interface ValidatedAiChatInput {
  message: string;
  history: ChatHistoryEntry[];
}

const MAX_MESSAGE_LENGTH = 1500;
const MAX_HISTORY_ITEMS = 12;
const MAX_HISTORY_TEXT_LENGTH = 2000;

export const validateAiChatBody = (body: unknown): ValidatedAiChatInput => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError(400, 'Invalid request body.');
  }

  const raw = body as Record<string, unknown>;
  if (typeof raw.message !== 'string') {
    throw new ApiError(400, 'Message is required and must be a string.');
  }

  const message = raw.message.trim();
  if (!message) {
    throw new ApiError(400, 'Please enter a message before sending.');
  }

  if (message.length > MAX_MESSAGE_LENGTH) {
    throw new ApiError(
      400,
      `Message is too long. Maximum allowed length is ${MAX_MESSAGE_LENGTH} characters.`
    );
  }

  let history: ChatHistoryEntry[] = [];
  if (raw.history !== undefined) {
    if (!Array.isArray(raw.history)) {
      throw new ApiError(400, 'Conversation history must be an array.');
    }

    if (raw.history.length > 50) {
      throw new ApiError(
        400,
        'Conversation history exceeds the maximum allowed size. Please start a new chat.'
      );
    }

    const parsedHistory: ChatHistoryEntry[] = [];
    for (const item of raw.history) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new ApiError(400, 'Each history entry must be an object.');
      }

      const entry = item as Record<string, unknown>;
      const rawRole = entry.role;
      const rawText = entry.text;

      if (rawRole !== 'user' && rawRole !== 'assistant' && rawRole !== 'model') {
        throw new ApiError(
          400,
          'History entry role must be "user" or "assistant".'
        );
      }

      if (typeof rawText !== 'string' || !rawText.trim()) {
        throw new ApiError(
          400,
          'Each history entry must include non-empty text.'
        );
      }

      const trimmedText = rawText.trim().slice(0, MAX_HISTORY_TEXT_LENGTH);
      parsedHistory.push({
        role: rawRole === 'user' ? 'user' : 'assistant',
        text: trimmedText,
      });
    }

    // Keep only the most recent bounded turn window for Gemini context efficiency
    history = parsedHistory.slice(-MAX_HISTORY_ITEMS);
  }

  return { message, history };
};

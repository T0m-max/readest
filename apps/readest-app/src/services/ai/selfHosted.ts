import { getRuntimeConfig } from '../runtimeConfig';
import type { CustomTranslator } from '@/types/translation';

export const showAssistantSettings = () =>
  process.env.NODE_ENV !== 'production' ||
  (process.env['NEXT_PUBLIC_APP_PLATFORM'] === 'tauri' &&
    process.env['NEXT_PUBLIC_SELFHOST_BUILD'] === 'true') ||
  (process.env['NEXT_PUBLIC_APP_PLATFORM'] === 'web' && getRuntimeConfig()?.selfHosted === true);

// Only the official endpoint has the known embedding model used for book indexing.
export const canUseOpenAITranslator = (t?: CustomTranslator) =>
  !!t &&
  !t.disabled &&
  !t.deletedAt &&
  t.type === 'openai-compatible' &&
  t.baseUrl?.replace(/\/+$/, '') === 'https://api.openai.com/v1' &&
  !!t.apiKey &&
  !!t.model;

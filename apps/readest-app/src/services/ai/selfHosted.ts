import { getRuntimeConfig } from '../runtimeConfig';
import type { CustomTranslator } from '@/types/translation';

export const showAssistantSettings = () =>
  process.env.NODE_ENV !== 'production' ||
  (process.env['NEXT_PUBLIC_APP_PLATFORM'] === 'tauri' &&
    process.env['NEXT_PUBLIC_SELFHOST_BUILD'] === 'true') ||
  (process.env['NEXT_PUBLIC_APP_PLATFORM'] === 'web' && getRuntimeConfig()?.selfHosted === true);

export const isOpenAIEndpoint = (baseUrl?: string) =>
  baseUrl?.replace(/\/+$/, '') === 'https://api.openai.com/v1';

export const isModernGPT = (model: string) => /^gpt-(?:[5-9]|\d{2,})(?:[.-]|$)/.test(model);

// Only the official endpoint has the known embedding model used for book indexing.
export const canUseOpenAITranslator = (t?: CustomTranslator) =>
  !!t &&
  !t.disabled &&
  !t.deletedAt &&
  t.type === 'openai-compatible' &&
  isOpenAIEndpoint(t.baseUrl) &&
  !!t.apiKey &&
  !!t.model;

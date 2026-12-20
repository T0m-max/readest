import type { AppService } from '@/types/system';
import type { AISettings } from './types';
import { getRuntimeConfig } from '../runtimeConfig';

// A user edit during a transfer needs one follow-up pass. Opening the AI tab
// during the reader's initial pull should instead wait on the same request.
const pending = new Map<string, Promise<void>>();
const changed = new Set<string>();
const listeners = new Set<(book: string) => void>();
export const notifyAIChange = (book: string) => {
  for (const listener of listeners) listener(book);
};
export function onAIChange(listener: (book: string) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function embeddingName(settings: AISettings) {
  switch (settings.provider) {
    case 'ollama':
      return settings.ollamaEmbeddingModel || 'nomic-embed-text';
    case 'openrouter':
      return settings.openrouterTranslatorId
        ? 'text-embedding-3-small'
        : settings.openrouterEmbeddingModel || 'text-embedding-3-small';
    case 'ai-gateway':
      return settings.aiGatewayEmbeddingModel || 'openai/text-embedding-3-small';
  }
}

export function syncAssistantBook(app: AppService, book: string, edit = false): Promise<void> {
  if (edit) changed.add(book);
  const existing = pending.get(book);
  if (existing) return existing;
  const pass = async () => {
    const config = getRuntimeConfig();
    if (!config?.selfHosted) return;
    const { getUserID } = await import('@/utils/access');
    const uid = await getUserID();
    if (!uid) return;
    const { useSettingsStore } = await import('@/store/settingsStore');
    const { getBookDataDestinations } = await import('../sync/bookData/destinationsFor');
    const { runBookIndex } = await import('./bookIndexJobs');
    do {
      changed.delete(book);
      const settings = useSettingsStore.getState().settings?.aiSettings;
      if (!settings?.enabled) return;
      // Keep private chats on the user's Readest server, out of third-party file mirrors.
      const dest = (await getBookDataDestinations(app, book)).find((d) => d.id === 'readest');
      if (!dest) return;
      // readest-ai predates multi-account support. Never forward an existing
      // book's local history to another account or another server.
      const scope = JSON.stringify([config.supabaseUrl, uid]);
      const key = 'readest-ai-owner:' + book;
      const owner = localStorage.getItem(key);
      if (owner && owner !== scope) return;
      if ((await getUserID()) !== uid || getRuntimeConfig()?.supabaseUrl !== config.supabaseUrl)
        return;
      if (!owner) localStorage.setItem(key, scope);
      const { syncAIData } = await import('./bookSync');
      const updated = await runBookIndex(book, (signal) =>
        syncAIData(book, embeddingName(settings), dest, signal),
      );
      if (updated) {
        const { useAIChatStore } = await import('@/store/aiChatStore');
        await useAIChatStore.getState().refreshHistory(book);
      }
    } while (changed.has(book));
  };
  const promise = pass()
    .catch(() => {
      console.warn('AI book data sync unavailable; retry on next open');
    })
    .finally(() => pending.delete(book));
  pending.set(book, promise);
  return promise;
}

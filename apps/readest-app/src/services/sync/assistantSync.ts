import { cryptoSession } from '@/libs/crypto/session';
import { DEFAULT_AI_SETTINGS } from '@/services/ai/constants';
import { canUseOpenAITranslator } from '@/services/ai/selfHosted';
import { findCustomTranslator } from '@/store/customTranslatorStore';
import { useSettingsStore } from '@/store/settingsStore';
import type { ReplicaRow } from '@/types/replica';
import {
  AI_CREDENTIAL_PATHS,
  AI_SETTING_PATHS,
  SETTINGS_REPLICA_ID,
  readPath,
  writePath,
} from './adapters/settings';
import { ensurePassphraseUnlocked } from './passphraseGate';
import { publishReplicaUpsert } from './replicaPublish';
import { getReplicaSync } from './replicaSync';
import { isCredentialsSyncEnabled, isSyncCategoryEnabled } from './syncCategories';

const getAssistant = () => useSettingsStore.getState().settings?.aiSettings;

const unlockCredentials = async () => {
  if (!isCredentialsSyncEnabled()) return false;
  if (!cryptoSession.isUnlocked()) {
    try {
      await ensurePassphraseUnlocked({ auto: true });
    } catch {
      return false;
    }
  }
  return cryptoSession.isUnlocked() && isCredentialsSyncEnabled();
};

// Only called for full pulls. Capture field presence before decryption removes
// locked or opted-out credentials, but wait for remote edits before publishing.
export const prepareAssistantBackfill = (
  kind: 'settings' | 'custom_translator',
  rows: ReplicaRow[],
): (() => Promise<void>) | undefined => {
  const manager = getReplicaSync()?.manager;
  if (!manager || !isSyncCategoryEnabled(kind)) return;
  const current = () => getReplicaSync()?.manager === manager && isSyncCategoryEnabled(kind);
  if (kind === 'custom_translator') {
    const id = getAssistant()?.openrouterTranslatorId;
    if (!id || !canUseOpenAITranslator(findCustomTranslator(id))) return;
    const row = rows.find((r) => r.replica_id === id);
    if (row && (row.deleted_at_ts || 'apiKey' in row.fields_jsonb)) return;
    return async () => {
      if (
        !(await unlockCredentials()) ||
        !current() ||
        id !== getAssistant()?.openrouterTranslatorId
      )
        return;
      const translator = findCustomTranslator(id);
      if (translator && canUseOpenAITranslator(translator)) {
        await publishReplicaUpsert(kind, translator, id, translator.reincarnation);
      }
    };
  }
  const row = rows.find((r) => r.replica_id === SETTINGS_REPLICA_ID);
  if (row?.deleted_at_ts) return;
  const fields = new Set(Object.keys(row?.fields_jsonb ?? {}));
  const metadata = AI_SETTING_PATHS.filter((p) => !AI_CREDENTIAL_PATHS.some((k) => k === p));
  const existing = metadata.some((p) => fields.has(p));
  return async () => {
    const ai = getAssistant();
    if (!ai || !current()) return;
    const settings = { aiSettings: ai };
    const patch: Record<string, unknown> = {};
    const keys = AI_CREDENTIAL_PATHS.filter((p) => !fields.has(p) && readPath(settings, p));
    if (keys.length && (await unlockCredentials())) {
      for (const path of keys) writePath(patch, path, readPath(settings, path));
      if (keys.includes('aiSettings.openrouterApiKey')) {
        writePath(patch, 'aiSettings.openrouterBaseUrl', ai.openrouterBaseUrl);
      }
    }
    // A brand-new device has defaults too. Only seed metadata from a
    // configured installation, before any device has initialized it.
    if (
      !existing &&
      metadata.some((p) => {
        const value = readPath(settings, p);
        return (
          value !== undefined &&
          value !== '' &&
          value !== readPath({ aiSettings: DEFAULT_AI_SETTINGS }, p)
        );
      })
    ) {
      for (const path of metadata) writePath(patch, path, readPath(settings, path) ?? '');
    }
    if (current() && ai === getAssistant() && Object.keys(patch).length) {
      await publishReplicaUpsert(kind, { name: 'singleton', patch }, SETTINGS_REPLICA_ID);
    }
  };
};

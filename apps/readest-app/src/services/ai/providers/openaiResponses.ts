import { createOpenAI } from '@ai-sdk/openai';
import { type LanguageModel, defaultSettingsMiddleware, wrapLanguageModel } from 'ai';
import { getAIFetch } from '../utils/httpFetch';

/** Keep the reader's book data out of stored responses. The SDK carries encrypted
 * reasoning between tool calls when store is false. */
export function createResponsesModel(
  model: string,
  apiKey: string,
  { json = false, thinkingOff = false } = {},
): LanguageModel {
  const client = createOpenAI({
    apiKey,
    baseURL: 'https://api.openai.com/v1',
    fetch: getAIFetch(),
  });
  return wrapLanguageModel({
    model: client.responses(model),
    middleware: defaultSettingsMiddleware({
      settings: {
        // Keep raw text available for X-Ray's partial JSON recovery.
        ...(json && { responseFormat: { type: 'json' } }),
        providerOptions: {
          openai: {
            store: false,
            // GPT-6 requires reasoning. GPT-5.1+ can still disable it.
            ...(thinkingOff && { reasoningEffort: /^gpt-5\.[1-9]/.test(model) ? 'none' : 'low' }),
          },
        },
      },
    }),
  });
}

import { OllamaProvider } from './OllamaProvider';
import { AIGatewayProvider } from './AIGatewayProvider';
import { OpenRouterProvider } from './OpenRouterProvider';
import type { AIProvider, AISettings } from '../types';
import { findCustomTranslator } from '@/store/customTranslatorStore';
import { canUseOpenAITranslator } from '../selfHosted';

export { OllamaProvider, AIGatewayProvider, OpenRouterProvider };

export function getAIProvider(settings: AISettings): AIProvider {
  switch (settings.provider) {
    case 'ollama':
      return new OllamaProvider(settings);
    case 'ai-gateway':
      if (!settings.aiGatewayApiKey) {
        throw new Error('API key required for AI Gateway');
      }
      return new AIGatewayProvider(settings);
    case 'openrouter':
      if (settings.openrouterTranslatorId) {
        const translator = findCustomTranslator(settings.openrouterTranslatorId);
        if (!translator || !canUseOpenAITranslator(translator)) {
          throw new Error('Selected OpenAI translator unavailable');
        }
        return new OpenRouterProvider({
          ...settings,
          openrouterBaseUrl: 'https://api.openai.com/v1',
          openrouterApiKey: translator.apiKey,
          openrouterModel: translator.model,
          openrouterEmbeddingModel: 'text-embedding-3-small',
        });
      }
      if (!settings.openrouterApiKey) {
        throw new Error('API key required for OpenRouter');
      }
      return new OpenRouterProvider(settings);
    default:
      throw new Error(`Unknown provider: ${settings.provider}`);
  }
}

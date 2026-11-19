import type { ChatRequest, ChatStreamEvent } from '@meridian/shared';
import type { AppConfig } from '../config.js';
import type {
  ChatService,
  MarketService,
  NewsService,
  ProjectionsService,
  SmartMoneyService,
} from '../types/container.js';
import { runGeminiChat, type GeminiClientLike } from './gemini.js';

export interface CreateChatServiceDeps {
  config: AppConfig;
  market: MarketService;
  news: NewsService;
  smartMoney: SmartMoneyService;
  projections: ProjectionsService;
  createClient?: (apiKey: string) => GeminiClientLike;
}

export function createChatService(deps: CreateChatServiceDeps): ChatService {
  return {
    async streamChat(
      request: ChatRequest,
      onEvent: (event: ChatStreamEvent) => void,
      signal?: AbortSignal,
    ): Promise<void> {
      await runGeminiChat(request, deps, onEvent, signal);
    },
  };
}

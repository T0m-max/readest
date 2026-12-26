import { create } from 'zustand';
import { AIConversation, AIMessage } from '@/services/ai/types';
import { aiStore } from '@/services/ai/storage/aiStore';
import { notifyAIChange } from '@/services/ai/bookSyncRuntime';

interface AIChatState {
  activeConversationId: string | null;
  // Auto-created notebook chats survive closing the panel without changing
  // the activeConversationId used as React's runtime key while streaming.
  implicitConversationId: string | null;
  activeConversationBookHash: string | null;
  conversations: AIConversation[];
  messages: AIMessage[];
  isLoadingHistory: boolean;
  currentBookHash: string | null;

  loadConversations: (bookHash: string) => Promise<void>;
  refreshHistory: (bookHash: string) => Promise<void>;
  startNotebookChat: (bookHash: string, title: string) => Promise<string>;
  setActiveConversation: (id: string | null) => Promise<void>;
  createConversation: (bookHash: string, title: string, activate?: boolean) => Promise<string>;
  addMessage: (message: Omit<AIMessage, 'id' | 'createdAt'>, sourceId?: string) => Promise<void>;
  deleteConversation: (id: string) => Promise<void>;
  renameConversation: (id: string, title: string) => Promise<void>;
  clearActiveConversation: () => void;
  clearBook: (bookHash: string) => void;
}

function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export const useAIChatStore = create<AIChatState>((set, get) => ({
  activeConversationId: null,
  implicitConversationId: null,
  activeConversationBookHash: null,
  conversations: [],
  messages: [],
  isLoadingHistory: false,
  currentBookHash: null,

  refreshHistory: async (bookHash) => {
    if (get().currentBookHash !== bookHash) return;
    const conversations = await aiStore.getConversations(bookHash, true);
    if (get().currentBookHash !== bookHash) return;
    const visible = conversations.filter((c) => !c.deleted);
    const active = get().activeConversationId ?? get().implicitConversationId;
    if (
      active &&
      get().activeConversationBookHash === bookHash &&
      !visible.some((c) => c.id === active)
    )
      get().clearActiveConversation();
    set({ conversations: visible });
  },

  loadConversations: async (bookHash: string) => {
    if (get().currentBookHash === bookHash && get().conversations.length > 0) {
      return;
    }
    set({ isLoadingHistory: true });
    try {
      const conversations = await aiStore.getConversations(bookHash);
      set({
        conversations,
        currentBookHash: bookHash,
        isLoadingHistory: false,
      });
    } catch {
      set({ isLoadingHistory: false });
    }
  },

  setActiveConversation: async (id: string | null) => {
    if (id === null) {
      set({
        activeConversationId: null,
        implicitConversationId: null,
        activeConversationBookHash: null,
        messages: [],
      });
      return;
    }
    const { conversations, currentBookHash } = get();
    const activeConversationBookHash =
      conversations.find((c) => c.id === id)?.bookHash ?? currentBookHash;
    set({ isLoadingHistory: true });
    try {
      const messages = await aiStore.getMessages(id);
      set({
        activeConversationId: id,
        implicitConversationId: null,
        activeConversationBookHash,
        messages,
        isLoadingHistory: false,
      });
    } catch {
      set({
        activeConversationId: id,
        implicitConversationId: null,
        activeConversationBookHash,
        messages: [],
        isLoadingHistory: false,
      });
    }
  },

  startNotebookChat: (bookHash, title) => get().createConversation(bookHash, title, false),
  createConversation: async (bookHash: string, title: string, activate = true) => {
    const id = generateId();
    const now = Date.now();
    const conversation: AIConversation = {
      id,
      bookHash,
      title: title.slice(0, 50) || 'New conversation',
      createdAt: now,
      updatedAt: now,
    };
    await aiStore.saveConversation(conversation);
    const conversations = await aiStore.getConversations(bookHash);
    set({
      conversations,
      activeConversationId: activate ? id : null,
      implicitConversationId: activate ? null : id,
      activeConversationBookHash: bookHash,
      messages: [],
      currentBookHash: bookHash,
    });
    if (activate) notifyAIChange(bookHash);
    return id;
  },

  addMessage: async (message: Omit<AIMessage, 'id' | 'createdAt'>, sourceId?: string) => {
    const id = generateId();
    const fullMessage: AIMessage = {
      ...message,
      ...(sourceId && { sourceId }),
      id,
      createdAt: Date.now(),
    };
    await aiStore.saveMessage(fullMessage);

    // update conversation updatedAt
    const { currentBookHash } = get();
    if (currentBookHash) {
      const conversations = get().conversations;
      const conv = conversations.find((c) => c.id === message.conversationId);
      if (conv) {
        conv.updatedAt = Date.now();
        await aiStore.saveConversation(conv);
        notifyAIChange(conv.bookHash);
      }
    }

    const active = get().activeConversationId ?? get().implicitConversationId;
    if (active !== message.conversationId) return;
    set((state) => ({
      messages: [...state.messages, fullMessage],
    }));
  },

  deleteConversation: async (id: string) => {
    const { currentBookHash } = get();
    await aiStore.deleteConversation(id);

    if (currentBookHash) {
      notifyAIChange(currentBookHash);
      const conversations = await aiStore.getConversations(currentBookHash);
      set({
        conversations,
        ...((get().activeConversationId ?? get().implicitConversationId) === id
          ? {
              activeConversationId: null,
              implicitConversationId: null,
              activeConversationBookHash: null,
              messages: [],
            }
          : {}),
      });
    }
  },

  renameConversation: async (id: string, title: string) => {
    const { currentBookHash } = get();
    await aiStore.updateConversationTitle(id, title);

    if (currentBookHash) {
      notifyAIChange(currentBookHash);
      const conversations = await aiStore.getConversations(currentBookHash);
      set({ conversations });
    }
  },

  clearActiveConversation: () => {
    set({
      activeConversationId: null,
      implicitConversationId: null,
      activeConversationBookHash: null,
      messages: [],
    });
  },

  clearBook: (bookHash: string) => {
    const { currentBookHash, activeConversationBookHash } = get();
    const clearCurrentBook = currentBookHash === bookHash;
    const clearActive =
      activeConversationBookHash === bookHash ||
      (clearCurrentBook && activeConversationBookHash === null);

    if (!clearCurrentBook && !clearActive) return;

    set({
      ...(clearCurrentBook ? { conversations: [], currentBookHash: null } : {}),
      ...(clearActive
        ? {
            activeConversationId: null,
            implicitConversationId: null,
            activeConversationBookHash: null,
            messages: [],
          }
        : {}),
    });
  },
}));

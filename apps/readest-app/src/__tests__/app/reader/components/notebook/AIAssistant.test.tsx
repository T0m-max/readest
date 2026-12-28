// @vitest-environment happy-dom
import { QuoteEditor, useBookDraft } from '@/components/assistant/ChatAnnotations';
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { AIMessage } from '@/services/ai/types';
import AIAssistant from '@/app/reader/components/notebook/AIAssistant';

const chat = vi.hoisted(() => ({
  indexBook: vi.fn(async () => {}),
  run: vi.fn(
    async (): Promise<unknown> => ({ content: [{ type: 'text', text: 'Ready to read' }] }),
  ),
  implicitConversationId: null as string | null,
  activeConversationId: 'saved-chat' as string | null,
  activeConversationBookHash: 'book' as string | null,
  currentBookHash: 'book' as string | null,
  messages: [] as AIMessage[],
  isLoadingHistory: false,
  addMessage: vi.fn(
    async (_message: Omit<AIMessage, 'id' | 'createdAt'>, _sourceId?: string) => {},
  ),
  startNotebookChat: vi.fn(async () => 'implicit-chat'),
  clearActiveConversation: vi.fn(),
}));
const book = vi.hoisted(() => ({ data: null as { bookDoc: object } | null, indexed: true }));
// One settings object for every render, as the store hands out.
const settingsState = vi.hoisted(() => ({ settings: { aiSettings: { enabled: true } } }));

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
Element.prototype.scrollIntoView = () => {};
Element.prototype.scrollTo = () => {};

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (value: string) => value,
}));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ appService: null }) }));
vi.mock('@/services/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/environment')>()),
  isTauriAppPlatform: () => false,
}));
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: () => settingsState,
}));
vi.mock('@/store/bookDataStore', () => ({
  useBookDataStore: (select: (state: { getBookData: () => typeof book.data }) => unknown) =>
    select({ getBookData: () => book.data }),
}));
vi.mock('@/store/readerStore', () => ({
  useReaderStore: (select: (state: { getView: () => null }) => unknown) =>
    select({ getView: () => null }),
}));
vi.mock('@/store/readerProgressStore', () => ({ useBookProgress: () => null }));
vi.mock('@/store/aiChatStore', () => ({
  useAIChatStore: (select = (state: unknown) => state) =>
    select({
      implicitConversationId: chat.implicitConversationId,
      activeConversationId: chat.activeConversationId,
      activeConversationBookHash: chat.activeConversationBookHash,
      currentBookHash: chat.currentBookHash,
      messages: chat.messages,
      isLoadingHistory: chat.isLoadingHistory,
      addMessage: chat.addMessage,
      startNotebookChat: chat.startNotebookChat,
      setActiveConversation: async () => {},
      clearActiveConversation: chat.clearActiveConversation,
    }),
}));
vi.mock('@/services/ai', () => ({
  aiLogger: { rag: { indexError: () => {} } },
  createTauriAdapter: () => ({
    run: chat.run,
  }),
}));
vi.mock('@/services/ai/adapters', () => ({
  LegacyIdbBackend: class {
    async isIndexed() {
      return book.indexed;
    }
    indexBook = chat.indexBook;
  },
  ReedyBackend: class {},
  ReedySourceStore: class {
    get() {
      return [];
    }
    subscribe() {
      return () => {};
    }
    clear() {}
  },
  selectBackend: ({ legacy }: { legacy: unknown }) => legacy,
}));
vi.mock('@/services/reedy/ui/ReedyAssistant', () => ({ ReedyAssistant: () => null }));

const EMPTY_STATE = 'Get answers based on the book content';

afterEach(() => {
  cleanup();
  chat.implicitConversationId = null;
  chat.activeConversationId = 'saved-chat';
  chat.activeConversationBookHash = 'book';
  chat.currentBookHash = 'book';
  chat.messages = [];
  chat.isLoadingHistory = false;
  chat.addMessage.mockClear();
  chat.run.mockClear();
  chat.indexBook.mockClear();
  chat.startNotebookChat.mockClear();
  chat.clearActiveConversation.mockClear();
  book.data = null;
  book.indexed = true;
});

// Enter sends only once the composer has re-rendered with the typed text. The
// runtime's first history load can remount the message box after typing, and a
// key on the detached one never reaches React, so each step finds it anew.
const messageBox = () => screen.getByPlaceholderText<HTMLTextAreaElement>('Ask about this book...');
const send = async (text: string) => {
  fireEvent.change(messageBox(), { target: { value: text } });
  await waitFor(() => expect(messageBox().closest('form')?.dataset['empty']).toBe('false'));
  fireEvent.keyDown(messageBox(), { key: 'Enter', code: 'Enter' });
};

it('sends a book comment from a draft with no index or main question, and saves the snapshot', async () => {
  book.indexed = false;
  chat.activeConversationId = null;
  const annotation = {
    id: 'q',
    source: {
      kind: 'book' as const,
      bookHash: 'book',
      cfi: 'epubcfi(/6/2)',
      section: 0,
      chapter: 'Pages',
    },
    comment: 'What happened?',
    text: 'MATCH-8974',
    before: '',
    after: '',
    scope: 'smart' as const,
  };
  function AddQuote() {
    const { save } = useBookDraft('book-1', false);
    return <button onClick={() => save(annotation)}>Draft</button>;
  }
  render(
    <>
      <AddQuote />
      <AIAssistant bookKey='book-1' />
    </>,
  );
  await screen.findByText('Start Indexing');
  fireEvent.click(screen.getByText('Draft'));
  await screen.findByPlaceholderText('Ask about this book...');
  await waitFor(() => expect(document.activeElement).toBe(messageBox()));
  expect(chat.run).not.toHaveBeenCalled();
  fireEvent.keyDown(messageBox(), { key: 'Enter' });
  await screen.findByText('Ready to read');
  expect(chat.run).toHaveBeenCalledWith(
    expect.objectContaining({
      messages: expect.arrayContaining([
        expect.objectContaining({
          metadata: expect.objectContaining({
            custom: expect.objectContaining({ annotations: [annotation] }),
          }),
        }),
      ]),
    }),
  );
  await waitFor(() =>
    expect(chat.addMessage.mock.calls[0]?.[0]).toMatchObject({ annotations: [annotation] }),
  );
  expect(chat.indexBook).not.toHaveBeenCalled();
});
it('sends just the popup selection once and leaves earlier quotes in the unindexed chat', async () => {
  book.indexed = false;
  chat.activeConversationId = null;
  const note = {
    id: 'second',
    text: '行是知之成',
    comment: '',
    before: '',
    after: '',
    scope: 'smart' as const,
    source: {
      kind: 'book' as const,
      bookHash: 'book',
      section: 6,
      chapter: '徐爱录',
      cfi: 'book-location',
    },
  };
  function Reader() {
    const { save } = useBookDraft('book-pen', false);
    const [open, setOpen] = useState(false);
    return open ? (
      <AIAssistant bookKey='book-pen' />
    ) : (
      <>
        <button onClick={() => save({ ...note, id: 'first', text: '知是行之始' })}>
          First quote
        </button>
        <QuoteEditor
          pending={{ note, rect: new DOMRect(12, 48, 100, 20) }}
          onSave={save}
          onClose={() => setOpen(true)}
        />
      </>
    );
  }
  render(<Reader />);
  fireEvent.click(screen.getByText('First quote'));
  const dialog = within(screen.getByRole('dialog'));
  const sendNow = dialog.getByRole<HTMLButtonElement>('button', { name: 'Send' });
  expect(sendNow.textContent?.trim()).toBe('');
  expect(sendNow.querySelector('svg')).not.toBeNull();
  expect(sendNow.disabled).toBe(true);
  fireEvent.change(dialog.getByRole('textbox'), { target: { value: ' 比较这两句 ' } });
  fireEvent.change(dialog.getByRole('combobox'), { target: { value: 'paragraph' } });
  fireEvent.click(sendNow);
  fireEvent.click(sendNow);
  await screen.findByText('Ready to read');
  expect(chat.run).toHaveBeenCalledTimes(1);
  expect(chat.indexBook).not.toHaveBeenCalled();
  expect(chat.addMessage.mock.calls[0]?.[0]).toMatchObject({
    annotations: [{ ...note, comment: '比较这两句', scope: 'paragraph' }],
  });
  expect(screen.getAllByRole('button', { name: 'Remove quote' })).toHaveLength(1);
  expect(screen.getByText('知是行之始')).toBeTruthy();
});

it('keeps an unsent question through the first direct send and sends it separately on Enter', async () => {
  chat.activeConversationId = null;
  function Reader() {
    const draft = useBookDraft('book-fresh', false);
    return (
      <>
        <AIAssistant bookKey='book-fresh' />
        <button
          onClick={() =>
            draft.save(
              {
                id: 'fresh',
                text: '知行合一',
                comment: '解释这句话',
                scope: 'smart',
                before: '',
                after: '',
                source: {
                  kind: 'book',
                  bookHash: 'book',
                  section: 6,
                  cfi: 'loc',
                  chapter: '徐爱录',
                },
              },
              true,
            )
          }
        >
          Ask
        </button>
      </>
    );
  }
  render(<Reader />);
  await screen.findByPlaceholderText('Ask about this book...');
  fireEvent.change(messageBox(), { target: { value: '尚未写完的问题' } });
  fireEvent.click(screen.getByText('Ask'));
  await screen.findByText('Ready to read');
  expect(chat.addMessage.mock.calls[0]?.[0]).toMatchObject({
    content: '',
    annotations: [{ comment: '解释这句话' }],
  });
  expect(messageBox().value).toBe('尚未写完的问题');
  fireEvent.keyDown(messageBox(), { key: 'Enter' });
  await waitFor(() => expect(chat.run).toHaveBeenCalledTimes(2));
  await waitFor(() =>
    expect(
      chat.addMessage.mock.calls.some(
        ([m]) => m.content === '尚未写完的问题' && !m.annotations?.length,
      ),
    ).toBe(true),
  );
});

it('keeps the quote as a draft if the reader closes before its chat can mount', async () => {
  chat.activeConversationId = null;
  book.indexed = false;
  function Reader() {
    const { save } = useBookDraft('book-closed', false);
    return (
      <button
        onClick={() =>
          save(
            {
              id: 'cancelled',
              text: '知行合一',
              comment: '如何理解？',
              before: '',
              after: '',
              scope: 'smart',
              source: {
                kind: 'book',
                bookHash: 'book',
                section: 6,
                chapter: '徐爱录',
                cfi: 'location',
              },
            },
            true,
          )
        }
      >
        Send
      </button>
    );
  }
  const reader = render(<Reader />);
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  reader.unmount();
  render(<AIAssistant bookKey='book-closed' />);
  await screen.findByRole('button', { name: 'Remove quote' });
  expect(chat.run).not.toHaveBeenCalled();
});

it('resumes an implicit unindexed chat after going back to the book for another quote', async () => {
  book.indexed = false;
  chat.activeConversationId = null;
  chat.implicitConversationId = 'implicit-chat';
  chat.messages = [
    {
      id: 'm1',
      role: 'user',
      content: '',
      conversationId: 'implicit-chat',
      createdAt: 1,
      annotations: [
        {
          id: 'q',
          text: 'Blue',
          comment: 'What?',
          scope: 'smart',
          before: '',
          after: '',
          source: { kind: 'book', bookHash: 'book', chapter: 'Ch', section: 0, cfi: 'cfi' },
        },
      ],
    },
    {
      id: 'm2',
      role: 'assistant',
      content: 'Blue represents water.',
      conversationId: 'implicit-chat',
      createdAt: 2,
    },
  ];
  render(<AIAssistant bookKey='book-1' />);
  await screen.findByText('Blue represents water.');
  await send('Why?');
  await screen.findByText('Ready to read');
  expect(chat.startNotebookChat).not.toHaveBeenCalled();
  expect(chat.addMessage).toHaveBeenCalledWith(
    expect.objectContaining({ conversationId: 'implicit-chat', content: 'Why?' }),
    expect.any(String),
  );
  expect(chat.run).toHaveBeenCalledWith(
    expect.objectContaining({
      messages: expect.arrayContaining([expect.objectContaining({ id: 'm2' })]),
    }),
  );
});
it('restores an unindexed thread and follows the original runtime id after storage assigned new ids', async () => {
  book.indexed = false;
  chat.messages = [
    {
      id: 'persisted',
      sourceId: 'runtime-id',
      role: 'assistant',
      content: 'A bright flower.',
      conversationId: 'saved-chat',
      createdAt: 1,
    },
    {
      id: 'q2',
      role: 'user',
      content: '',
      conversationId: 'saved-chat',
      createdAt: 2,
      annotations: [
        {
          id: 'quote2',
          text: 'bright',
          comment: 'Meaning?',
          scope: 'smart',
          before: 'A ',
          after: ' flower.',
          source: { kind: 'message', role: 'assistant', messageId: 'runtime-id' },
        },
      ],
    },
  ];
  render(<AIAssistant bookKey='book-3' />);
  const locate = await screen.findByRole('button', { name: 'Go to source' });
  expect(screen.queryByText('Start Indexing')).toBeNull();
  fireEvent.click(locate);
  await waitFor(() => expect(document.getSelection()?.toString()).toBe('bright'));
  expect(chat.run).not.toHaveBeenCalled();
});
it.each([
  'Add to chat',
  'Send',
])('includes composer text only when sending from the composer (%s)', async (action) => {
  chat.messages = [
    {
      id: 's1',
      role: 'assistant',
      content: 'A violet flower.',
      conversationId: 'saved-chat',
      createdAt: 1,
    },
  ];
  render(<AIAssistant bookKey='book-2' />);
  const text = (await screen.findByText('A violet flower.')).firstChild!;
  if (action === 'Send') fireEvent.change(messageBox(), { target: { value: 'Explain' } });
  const r = document.createRange();
  r.setStart(text, 2);
  r.setEnd(text, 8);
  Object.defineProperty(r, 'getBoundingClientRect', { value: () => new DOMRect(2, 50, 40, 14) });
  const selection = document.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(r);
  fireEvent(document, new Event('selectionchange'));
  fireEvent.click(await screen.findByRole('button', { name: 'Add to chat' }));
  const input = screen.getByPlaceholderText('Ask about this selection…');
  fireEvent.change(input, { target: { value: 'Why purple?' } });
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: action }));
  if (action === 'Add to chat') {
    expect(chat.run).not.toHaveBeenCalled();
    await send('Explain');
  }
  await screen.findByText('Ready to read');
  expect(chat.run).toHaveBeenCalledTimes(1);
  await waitFor(() =>
    expect(chat.addMessage.mock.calls[0]?.[0]).toMatchObject({
      content: action === 'Send' ? '' : 'Explain',
      annotations: [
        { text: 'violet', comment: 'Why purple?', source: { role: 'assistant', messageId: 's1' } },
      ],
    }),
  );
  expect(messageBox().value).toBe(action === 'Send' ? 'Explain' : '');
});

it.each([
  ['iPad', 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)', 5, true],
  ['iPad requesting desktop site', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)', 5, true],
  ['Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)', 0, false],
  ['iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5, false],
] as const)('keeps the native writing field and its draft on %s', async (_device, ua, fingers, tablet) => {
  const original = navigator;
  const replacement = Object.create(original);
  Object.defineProperties(replacement, {
    userAgent: { value: ua },
    maxTouchPoints: { value: fingers },
  });
  const device = vi.spyOn(window, 'navigator', 'get').mockReturnValue(replacement);
  try {
    render(<AIAssistant bookKey='book-1' />);
    await screen.findByText(EMPTY_STATE);
    const field = () =>
      screen.getByPlaceholderText(tablet ? 'Write or type a question…' : 'Ask about this book...');
    const input = field() as HTMLTextAreaElement;
    const expand = screen.queryByRole('button', { name: 'Expand writing area' });
    if (!tablet) {
      expect(expand).toBeNull();
      return;
    }
    expect(expand).toBeTruthy();
    fireEvent.change(input, { target: { value: '知与行' } });
    await waitFor(() => expect(input.form?.dataset['empty']).toBe('false'));
    input.setSelectionRange(1, 2);
    fireEvent.click(expand!);
    expect(field()).toBe(input);
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 2]);
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true });
    });
    expect(input.value).toBe('知\n行');
    fireEvent.click(screen.getByRole('button', { name: 'Collapse writing area' }));
    expect(field()).toBe(input);
    await waitFor(() => expect(input.value).toBe('知\n行'));
    expect(chat.run).not.toHaveBeenCalled();
    fireEvent.click(expand!);
    // WebKit sends a click after touchend. Its target must remain mounted until then.
    const backdrop = input.form!.previousElementSibling!;
    fireEvent.pointerDown(backdrop, { pointerType: 'touch' });
    expect(backdrop.isConnected).toBe(true);
    fireEvent.click(backdrop);
    expect(backdrop.isConnected).toBe(false);
    expect(field()).toBe(input);
    expect(input.value).toBe('知\n行');
    fireEvent.click(expand!);
    fireEvent.keyDown(input, { key: 'Enter' });
    await screen.findByText('Ready to read');
    expect(chat.run).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Collapse writing area' })).toBeNull();
  } finally {
    device.mockRestore();
  }
});

it('shows the message box for a saved conversation with no messages yet', async () => {
  render(<AIAssistant bookKey='book-1' />);

  expect(await screen.findByText(EMPTY_STATE)).toHaveProperty('tagName', 'P');
  expect(screen.getByPlaceholderText('Ask about this book...').tagName).toBe('TEXTAREA');
});

it('restores a saved conversation without flashing the empty state', async () => {
  chat.messages = [
    {
      id: 'question',
      conversationId: 'saved-chat',
      role: 'user',
      content: 'Saved question',
      createdAt: 0,
    },
  ];
  let emptyStateRendered = false;
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.textContent?.includes(EMPTY_STATE)) emptyStateRendered = true;
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });

  render(<AIAssistant bookKey='book-1' />);

  expect(await screen.findByText('Saved question')).toHaveProperty('tagName', 'P');
  observer.disconnect();
  expect(emptyStateRendered).toBe(false);
});

it('keeps the empty state hidden while another saved chat loads', async () => {
  chat.isLoadingHistory = true;

  render(<AIAssistant bookKey='book-1' />);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100));
  });

  expect(screen.queryByText(EMPTY_STATE)).toBeNull();
});

it('offers Start Indexing again when the index was dropped while indexing', async () => {
  // Another book rebuilt the index at another width during this run.
  book.data = { bookDoc: {} };
  book.indexed = false;

  render(<AIAssistant bookKey='book-1' />);
  fireEvent.click(await screen.findByText('Start Indexing'));
  await waitFor(() => expect(screen.queryByText('Indexing book...')).toBeNull());

  expect(screen.queryByPlaceholderText('Ask about this book...')).toBeNull();
  expect(screen.getByText('Start Indexing').tagName).toBe('BUTTON');
});

it('shows the indexing error and clears it on retry', async () => {
  book.data = { bookDoc: {} };
  book.indexed = false;
  chat.indexBook.mockRejectedValueOnce(new Error('Maximum request size exceeded'));
  render(<AIAssistant bookKey='book-1' />);
  fireEvent.click(await screen.findByText('Start Indexing'));
  expect((await screen.findByRole('alert')).textContent).toContain('Maximum request size exceeded');
  fireEvent.click(screen.getByText('Start Indexing'));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
});

it('shows a rejected tool call instead of an empty answer', async () => {
  chat.run.mockResolvedValueOnce({
    status: { type: 'incomplete', reason: 'error', error: 'Model rejected tools' },
  });
  render(<AIAssistant bookKey='book-1' />);
  await screen.findByText(EMPTY_STATE);
  await send('Find this passage');
  expect((await screen.findByRole('alert')).textContent).toContain('Model rejected tools');
});

it('saves the first notebook question and reply without needing New Chat', async () => {
  chat.activeConversationId = null;
  chat.activeConversationBookHash = null;
  render(<AIAssistant bookKey='book-1' />);
  await screen.findByText(EMPTY_STATE);
  await send('First question');
  await screen.findByText('Ready to read');
  await waitFor(() => expect(chat.startNotebookChat).toHaveBeenCalledTimes(1));
  expect(chat.startNotebookChat).toHaveBeenCalledWith('book', 'First question');
  await waitFor(() => expect(chat.addMessage).toHaveBeenCalledTimes(2));
  expect(chat.addMessage.mock.calls.map((args: unknown[]) => args[0])).toEqual([
    { conversationId: 'implicit-chat', role: 'user', content: 'First question' },
    { conversationId: 'implicit-chat', role: 'assistant', content: 'Ready to read' },
  ]);
});

it('ignores and clears an active conversation belonging to another book', async () => {
  chat.activeConversationId = 'book-a-chat';
  chat.activeConversationBookHash = 'book-a';
  chat.currentBookHash = 'book-a';
  chat.messages = [
    {
      id: 'msg-a',
      conversationId: 'book-a-chat',
      role: 'user',
      content: 'Question from book A',
      createdAt: 0,
    },
  ];

  render(<AIAssistant bookKey='book-b-1' />);

  expect(await screen.findByText(EMPTY_STATE)).toHaveProperty('tagName', 'P');
  expect(screen.queryByText('Question from book A')).toBeNull();
  await waitFor(() => expect(chat.clearActiveConversation).toHaveBeenCalledTimes(1));

  await send('Question for book B');

  expect(await screen.findByText('Ready to read')).toBeTruthy();
  expect(chat.startNotebookChat).toHaveBeenCalledWith('book', 'Question for book B');
  expect(chat.addMessage).not.toHaveBeenCalledWith(
    expect.objectContaining({ conversationId: 'book-a-chat' }),
  );
});

it("drops the previous book's unsaved chat when the AI tab switches books", async () => {
  chat.activeConversationId = null;
  chat.activeConversationBookHash = null;

  const { rerender } = render(<AIAssistant bookKey='book-1' />);
  await screen.findByText(EMPTY_STATE);
  await send('Question from book one');
  await screen.findByText('Question from book one', { selector: 'p' });

  rerender(<AIAssistant bookKey='book2-1' />);

  await waitFor(() =>
    expect(screen.queryByText('Question from book one', { selector: 'p' })).toBeNull(),
  );
  expect(screen.getByText(EMPTY_STATE).tagName).toBe('P');
});

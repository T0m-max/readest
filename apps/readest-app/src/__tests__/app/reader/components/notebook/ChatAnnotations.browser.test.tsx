import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { page } from 'vitest/browser';
import { beginPencilSelection } from '@/app/reader/utils/pencilSelection';
import { Composer } from '@/services/reedy/ui/Composer';
import { AgentThread } from '@/services/reedy/ui/AgentThread';
import { MessageCard } from '@/services/reedy/ui/MessageCard';
import {
  ChatScope,
  MessageSelection,
  QuoteCards,
  QuoteEditor,
  QuoteText,
} from '@/components/assistant/ChatAnnotations';

import {
  captureAnnotation,
  annotationTurn,
  type ChatAnnotation,
} from '@/services/ai/chatAnnotations';
import { annotationReader } from '@/services/ai/annotationSource';

vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));
vi.mock('@/store/aiChatStore', () => ({ useAIChatStore: () => null }));
await import('@/styles/globals.css');
afterEach(cleanup);

it('keeps search on across Reedy turns until explicitly switched off', () => {
  const onSend = vi.fn();
  render(
    <ChatScope bookKey='web-1' agent canSearchWeb>
      <Composer isRunning={false} onSend={onSend} onAbort={vi.fn()} />
    </ChatScope>,
  );
  const toggle = screen.getByRole('button', { name: 'Search the web' });
  fireEvent.click(toggle);
  const field = screen.getByRole('textbox');
  expect(document.activeElement).toBe(field);
  fireEvent.change(field, { target: { value: '徐爱生平' } });
  fireEvent.keyDown(field, { key: 'Enter' });
  expect(onSend).toHaveBeenCalledExactlyOnceWith('徐爱生平', true);
  expect(toggle.getAttribute('aria-pressed')).toBe('true');
  fireEvent.change(field, { target: { value: '他的著作' } });
  fireEvent.keyDown(field, { key: 'Enter' });
  expect(onSend).toHaveBeenLastCalledWith('他的著作', true);
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-pressed')).toBe('false');
  fireEvent.change(field, { target: { value: '只看书内' } });
  fireEvent.keyDown(field, { key: 'Enter' });
  expect(onSend).toHaveBeenLastCalledWith('只看书内');
});

it('jumps to offscreen questions using the compact conversation marks in Reedy', async () => {
  await page.viewport(360, 600);
  const messages = Array.from({ length: 32 }, (_, i) => ({
    id: String(i),
    role: 'user' as const,
    createdAt: i,
    text: 'Question ' + i,
  }));
  const { container } = render(
    <div style={{ height: 420 }}>
      <AgentThread messages={messages} isRunning={false} />
    </div>,
  );
  const scroll = container.querySelector('.reedy-agent-thread')!;
  await waitFor(() => expect(scroll.scrollTop).toBeGreaterThan(0));
  expect(getComputedStyle(scroll).scrollbarWidth).toBe('none');
  const first = await screen.findByRole('button', { name: /Question 0$/ });
  fireEvent.click(first);
  await waitFor(() => expect(scroll.scrollTop).toBeLessThan(2));
  await waitFor(() => expect(first.getAttribute('aria-current')).toBe('true'));
  await waitFor(() =>
    expect(first.firstElementChild!.getBoundingClientRect().width).toBeGreaterThan(7),
  );
  fireEvent.click(screen.getByRole('button', { name: /Question 31$/ }));
  await waitFor(() => expect(scroll.scrollTop).toBeGreaterThan(500));
});

it('insets Reedy replies on both sides of a narrow panel', async () => {
  await page.viewport(340, 540);
  const { container } = render(
    <MessageCard
      message={{
        id: 'reply',
        role: 'assistant',
        createdAt: 1,
        parts: [{ type: 'text', text: '知行合一' }],
      }}
    />,
  );
  const panel = container.getBoundingClientRect();
  const body = (await screen.findByText('知行合一')).getBoundingClientRect();
  expect(body.left - panel.left).toBeGreaterThanOrEqual(10);
  expect(panel.right - body.right).toBeGreaterThanOrEqual(10);
});

it('moves focus from a confirmed quote to Reedy and waits for a separate Enter to send', async () => {
  const onSend = vi.fn();
  render(
    <ChatScope bookKey='reedy-1' agent>
      <QuoteText id='answer' speaker='assistant'>
        <p>知行合一</p>
      </QuoteText>
      <Composer isRunning={false} onSend={onSend} onAbort={vi.fn()} />
    </ChatScope>,
  );
  const input = screen.getByPlaceholderText('Ask Reedy about this book…');
  expect(document.activeElement).not.toBe(input);
  const range = document.createRange();
  range.selectNodeContents(screen.getByText('知行合一'));
  document.getSelection()!.removeAllRanges();
  document.getSelection()!.addRange(range);
  fireEvent.click(await screen.findByRole('button', { name: 'Add to chat' }));
  const editor = await screen.findByPlaceholderText('Ask about this selection…');
  fireEvent.change(editor, { target: { value: '如何理解？' } });
  fireEvent.keyDown(editor, { key: 'Enter', ctrlKey: true });
  expect((editor as HTMLTextAreaElement).value).toBe('如何理解？\n');
  fireEvent.keyDown(editor, { key: 'Enter' });
  await screen.findByRole('button', { name: 'Remove quote' });
  expect(document.activeElement).toBe(input);
  expect(onSend).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onSend).toHaveBeenCalledExactlyOnceWith('');
});

it('keeps the quote buttons visible on a phone and sends a Reedy follow-up once when idle', async () => {
  await page.viewport(320, 600);
  const onSend = vi.fn();
  const assistant = (running: boolean) => (
    <ChatScope bookKey='send-reedy' agent canSearchWeb>
      <QuoteText id='answer' speaker='assistant'>
        <p>知是行之始</p>
      </QuoteText>
      <Composer isRunning={running} onSend={onSend} onAbort={vi.fn()} />
    </ChatScope>
  );
  const { rerender } = render(assistant(false));
  fireEvent.click(screen.getByRole('button', { name: 'Search the web' }));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '请举例' } });
  rerender(assistant(true));
  const range = document.createRange();
  range.selectNodeContents(screen.getByText('知是行之始'));
  document.getSelection()!.removeAllRanges();
  document.getSelection()!.addRange(range);
  fireEvent.click(await screen.findByRole('button', { name: 'Add to chat' }));
  const editor = await screen.findByRole('dialog');
  const send = within(editor).getByRole<HTMLButtonElement>('button', { name: 'Send' });
  expect(send.getBoundingClientRect().right).toBeLessThanOrEqual(320);
  expect(editor.scrollWidth).toBeLessThanOrEqual(editor.clientWidth);
  fireEvent.change(within(editor).getByRole('textbox'), { target: { value: '如何理解？' } });
  expect(send.disabled).toBe(true);
  rerender(assistant(false));
  expect(onSend).not.toHaveBeenCalled();
  fireEvent.click(send);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(onSend).toHaveBeenCalledExactlyOnceWith(
    '',
    true,
    expect.objectContaining({
      comment: '如何理解？',
      text: '知是行之始',
    }),
  );
  expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe('请举例');
  rerender(assistant(false));
  expect(onSend).toHaveBeenCalledTimes(1);
});

it('inserts a newline at the selection and sends only on a fresh Enter outside IME composition', () => {
  const onSend = vi.fn();
  const onAbort = vi.fn();
  const { rerender } = render(<Composer isRunning={false} onSend={onSend} onAbort={onAbort} />);
  const input = screen.getByRole<HTMLTextAreaElement>('textbox');
  fireEvent.keyDown(input, { key: 'Enter' });
  fireEvent.change(input, { target: { value: '知与行' } });
  input.setSelectionRange(1, 2);
  fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true });
  expect(input.value).toBe('知\n行');
  expect(input.selectionStart).toBe(2);
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
  fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
  fireEvent.keyDown(input, { key: 'Enter', repeat: true });
  expect(onSend).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onSend).toHaveBeenCalledExactlyOnceWith('知\n行');
  expect(input.value).toBe('');
  rerender(<Composer isRunning onSend={onSend} onAbort={onAbort} />);
  fireEvent.change(input, { target: { value: 'next' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onSend).toHaveBeenCalledTimes(1);
  expect(onAbort).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(onAbort).toHaveBeenCalledTimes(1);
});

const selection: ChatAnnotation = {
  id: 'quote',
  text: '知是行之始',
  before: '',
  after: '',
  comment: '',
  scope: 'smart',
  source: { kind: 'book', bookHash: 'test', cfi: 'cfi', section: 0, chapter: 'One' },
};

it('recovers a dismissed question and scope only for the matching selection until cancelled or saved', () => {
  const ua = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('iPad');
  const save = vi.fn();
  const open = (address: string, id: string, cfi = 'cfi') => {
    const note = { ...selection, id, source: { ...selection.source, cfi } };
    const { unmount } = render(
      <QuoteEditor
        address={address}
        pending={{ note, rect: new DOMRect(8, 8, 55, 20) }}
        onClose={() => unmount()}
        onSave={save}
      />,
    );
    const input = screen.getByRole<HTMLTextAreaElement>('textbox');
    const scope = screen.getByRole<HTMLSelectElement>('combobox');
    const dismiss = () => {
      const backdrop = screen.getByRole('dialog').parentElement!;
      fireEvent.pointerDown(backdrop, { pointerType: 'touch' });
      fireEvent.click(backdrop);
      expect(screen.queryByRole('dialog')).toBeNull();
    };
    return { input, scope, dismiss, unmount };
  };
  try {
    const first = open('book/a', 'q1');
    fireEvent.change(first.input, { target: { value: '请解释这句话' } });
    fireEvent.change(first.scope, { target: { value: 'sentence' } });
    first.dismiss();
    const other = open('book/b', 'q1');
    expect(other.input.value).toBe('');
    other.unmount();
    const elsewhere = open('book/a', 'q2', 'other-cfi');
    expect(elsewhere.input.value).toBe('');
    elsewhere.unmount();
    const restored = open('book/a', 'q3');
    expect(restored.input.value).toBe('请解释这句话');
    expect(restored.scope.value).toBe('sentence');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    const fresh = open('book/a', 'q4');
    expect(fresh.input.value).toBe('');
    expect(save).not.toHaveBeenCalled();
    fireEvent.change(fresh.input, { target: { value: '请举例' } });
    fresh.dismiss();
    open('book/a', 'q5');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(save).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ comment: '请举例', id: 'q5' }),
      true,
    );
    expect(open('book/a', 'q6').input.value).toBe('');
  } finally {
    ua.mockRestore();
  }
});

const pencilText = (win: Window & typeof globalThis) =>
  Array.from(win.CSS.highlights.get('readest-pencil-selection') ?? []).join('');

it('shows the exact Pencil range inside the book iframe during a drag and while writing', async () => {
  await page.viewport(900, 680);
  const ua = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('iPad');
  const { container } = render(<iframe title='Pencil book' />);
  const win = container.querySelector('iframe')!.contentWindow! as Window & typeof globalThis;
  try {
    const doc = win.document;
    doc.body.innerHTML = '<p>Read <b>these</b> words</p>';
    const word = doc.querySelector('b')!;
    const box = word.getBoundingClientRect();
    const pointer = (x: number) =>
      new win.PointerEvent('pointermove', {
        pointerId: 2,
        pointerType: 'pen',
        button: 0,
        clientX: x,
        clientY: box.top + box.height / 2,
      });
    const down = pointer(box.right - 1);
    word.dispatchEvent(down);
    const drag = beginPencilSelection(doc, down)!;
    // A stylus move need not produce a native selection in Safari.
    const native = vi
      .spyOn(doc.getSelection()!, 'setBaseAndExtent')
      .mockImplementationOnce(() => {});
    drag.extend(pointer(box.left + 1));
    native.mockRestore();
    expect(pencilText(win)).toBe('these');
    expect(doc.getSelection()?.toString()).toBe('these');
    drag.extend(pointer(box.right - 1));
    expect(pencilText(win)).toBe('');
    drag.extend(pointer(box.left + 1));
    const pencilRange = doc.getSelection()!.getRangeAt(0).cloneRange();
    drag.dispose();
    doc.getSelection()!.removeAllRanges();
    expect(pencilText(win)).toBe('');
    const { unmount } = render(
      <QuoteEditor
        pending={{
          note: { ...selection, text: 'these' },
          rect: box,
          pencilPoint: { x: 60, y: 26 },
          pencilRange,
        }}
        onClose={vi.fn()}
        onSave={vi.fn()}
      />,
    );
    const field = screen.getByRole('textbox');
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: 'Why?' } });
    expect(pencilText(win)).toBe('these');
    expect(pencilText(window)).toBe('');
    unmount();
    expect(pencilText(win)).toBe('');
    expect(doc.body.innerHTML).toBe('<p>Read <b>these</b> words</p>');
  } finally {
    ua.mockRestore();
  }
});

it('lets Pencil drag across formatted answer text and ask in place without disturbing links', async () => {
  await page.viewport(820, 880);
  const ua = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('iPad');
  try {
    render(
      <ChatScope bookKey='pencil' agent={false}>
        <QuoteText id='reply' speaker='assistant'>
          <p style={{ padding: '180px 20px 0', fontSize: '22px' }}>
            <a href='#link'>Link</a> <b>Reading</b> <i>together</i>
          </p>
        </QuoteText>
        <MessageSelection />
        <QuoteCards />
      </ChatScope>,
    );
    const start = screen.getByText('Reading');
    const end = screen.getByText('together');
    const a = start.getBoundingClientRect(),
      b = end.getBoundingClientRect();
    const pt = (clientX: number, pointerId = 4) => ({
      pointerType: 'pen',
      pointerId,
      button: 0,
      clientX,
      clientY: b.top + b.height / 2,
    });
    fireEvent.pointerDown(screen.getByText('Link'), pt(a.left));
    fireEvent.pointerMove(end, pt(b.right - 1));
    fireEvent.pointerUp(end, pt(b.right - 1));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.pointerDown(start, pt(a.left + 1));
    fireEvent.pointerMove(end, pt(b.right - 1));
    expect(pencilText(window)).toBe('Reading together');
    fireEvent.pointerCancel(end, pt(b.right - 1));
    expect(pencilText(window)).toBe('');
    expect(document.getSelection()?.isCollapsed).toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.pointerDown(start, pt(a.left + 1));
    fireEvent.pointerMove(end, pt(b.right - 1));
    fireEvent.pointerDown(end, { ...pt(b.right - 1, 7), pointerType: 'touch' });
    fireEvent.pointerUp(end, pt(b.right - 1));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.querySelector('blockquote')?.textContent).toBe('Reading together');
    expect(pencilText(window)).toBe('Reading together');
    expect(document.activeElement).toBe(screen.getByRole('textbox'));
    const rect = screen.getByRole('textbox').getBoundingClientRect();
    expect(rect.top).toBeLessThan(b.top + b.height / 2);
    expect(rect.bottom).toBeGreaterThan(b.top + b.height / 2);
    fireEvent.click(screen.getByRole('button', { name: 'Add to chat' }));
    expect(pencilText(window)).toBe('');
    for (const name of ['Go to source', 'Remove quote']) {
      const box = screen.getByRole('button', { name }).getBoundingClientRect();
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    }
  } finally {
    ua.mockRestore();
  }
});

it.each([
  'ltr',
  'rtl',
])('keeps the writing surface at edge releases in %s Split View', async (dir) => {
  await page.viewport(506, 880);
  const ua = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('iPad');
  const previous = document.body.dir;
  document.body.dir = dir;
  try {
    for (const point of [
      { x: 256, y: 816 },
      { x: 486, y: 480 },
      { x: 360, y: 28 },
      { x: 482, y: 812 },
      { x: 110, y: 17 },
      { x: 238, y: 862 },
    ]) {
      const { unmount } = render(
        <QuoteEditor
          pending={{ note: selection, rect: new DOMRect(15, 8, 75, 20), pencilPoint: point }}
          onClose={vi.fn()}
          onSave={vi.fn()}
        />,
      );
      const input = screen.getByRole('textbox');
      expect(document.elementFromPoint(point.x, point.y), JSON.stringify(point)).toBe(input);
      for (const button of screen.getAllByRole('button')) {
        const box = button.getBoundingClientRect();
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
      }
      expect(screen.getByRole('combobox').getBoundingClientRect().height).toBeGreaterThanOrEqual(
        44,
      );
      const rect = screen.getByRole('dialog').getBoundingClientRect();
      expect(rect.left).toBeGreaterThanOrEqual(0);
      expect(rect.right).toBeLessThanOrEqual(506);
      expect(rect.bottom).toBeLessThanOrEqual(880);
      unmount();
    }
  } finally {
    document.body.dir = previous;
    ua.mockRestore();
  }
});

it('places the iPad writing field under the Pencil tip and clamps the dialog after resize', async () => {
  await page.viewport(1024, 768);
  const ua = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('iPad');
  try {
    const note: ChatAnnotation = {
      id: 'point',
      source: { kind: 'book', bookHash: 'book', section: 0, chapter: 'Chapter', cfi: 'location' },
      text: '知是行之始，行是知之成。'.repeat(20),
      before: '',
      after: '',
      scope: 'smart',
      comment: '',
    };
    const pencilPoint = { x: 480, y: 420 };
    const pending = { note, rect: new DOMRect(80, 360, 400, 70), pencilPoint };
    const { rerender } = render(
      <QuoteEditor pending={pending} onClose={vi.fn()} onSave={vi.fn()} />,
    );
    const input = screen.getByRole('textbox');
    const dialog = screen.getByRole('dialog');
    const field = input.getBoundingClientRect();
    expect(document.activeElement).toBe(input);
    expect(pencilPoint.x - field.left).toBeGreaterThan(0);
    expect(pencilPoint.x - field.left).toBeLessThan(60);
    expect(pencilPoint.y - field.top).toBeGreaterThan(0);
    expect(pencilPoint.y - field.top).toBeLessThan(60);
    await page.viewport(510, 460);
    await waitFor(() => {
      expect(dialog.getBoundingClientRect().right).toBeLessThanOrEqual(500);
      expect(dialog.getBoundingClientRect().bottom).toBeLessThanOrEqual(450);
    });
    expect(screen.getByRole('textbox')).toBe(input);
    rerender(
      <QuoteEditor pending={{ note, rect: pending.rect }} onClose={vi.fn()} onSave={vi.fn()} />,
    );
    expect(dialog.getBoundingClientRect().bottom).toBeLessThanOrEqual(pending.rect.top);
  } finally {
    ua.mockRestore();
  }
});

it('retains an iframe selection across focus changes and reads the verified chapter after reflow', async () => {
  const { container } = render(<iframe title='reader' />);
  const doc = container.querySelector('iframe')!.contentDocument!;
  doc.body.innerHTML =
    '<p>甲领到青色令牌。他要从北门出城。</p><p>乙领到白色令牌。<strong>他</strong>要从南门出城。</p>';
  const range = doc.createRange();
  range.selectNodeContents(doc.querySelector('strong')!);
  const note = captureAnnotation(range, {
    kind: 'book',
    bookHash: 'book',
    section: 0,
    cfi: 'old',
    chapter: '第1章',
  });
  const save = vi.fn<(value: ChatAnnotation) => void>();
  render(
    <QuoteEditor
      pending={{ note, rect: range.getBoundingClientRect() }}
      onClose={() => {}}
      onSave={save}
    />,
  );
  doc.body.innerHTML = doc.body.innerHTML.replaceAll('strong', 'i');
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '他是谁？' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add to chat' }));
  const captured = save.mock.calls[0]![0];
  expect(captured.text).toBe('他');
  const view = {
    renderer: { getContents: () => [{ index: 0, doc }] },
    resolveCFI: () => {
      throw new Error('reflow');
    },
    getCFI: () => 'corrected',
  };
  const turn = annotationTurn(
    '',
    [captured],
    false,
    annotationReader({ bookHash: 'book', view, doc: { sections: [{}] } } as never, []),
  );
  expect(JSON.parse(turn.content).annotations[0]).toMatchObject({
    number: 1,
    comment: '他是谁？',
    selected: '他',
    source: { bookChapter: '第1章' },
  });
  const context = JSON.parse(await turn.expand(1));
  expect(context.before).toMatch(/乙领到白色令牌。$/);
  expect(context.after).toBe('要从南门出城。');
});
it('keeps a popover inside a narrow viewport and anchors a quote to the right occurrence after confirmation', async () => {
  await page.viewport(340, 540);
  render(
    <ChatScope bookKey='book-1' agent={false}>
      <QuoteText id='answer' speaker='assistant'>
        <p>
          First blue, then <strong>blue</strong> again.
        </p>
      </QuoteText>
      <QuoteText id='question' speaker='user'>
        <p>Can you compare?</p>
      </QuoteText>
      <MessageSelection />
      <QuoteCards />
    </ChatScope>,
  );
  const select = async (node: Element) => {
    const r = document.createRange();
    r.selectNodeContents(node);
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(r);
    const add = await screen.findByRole('button', { name: 'Add to chat' });
    fireEvent.click(add);
    return screen.findByRole('dialog');
  };
  const second = screen.getByText('blue');
  const editor = await select(second);
  const box = editor.getBoundingClientRect();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.right).toBeLessThanOrEqual(window.innerWidth);
  expect(box.bottom).toBeLessThanOrEqual(window.innerHeight);
  const field = screen.getByRole('textbox');
  expect(document.activeElement).toBe(field);
  fireEvent.change(field, { target: { value: 'Why blue?' } });
  fireEvent.keyDown(field, { key: 'Enter', isComposing: true });
  expect(screen.getByRole('dialog')).toBe(editor);
  fireEvent.keyDown(field, { key: 'Enter' });
  const locate = await screen.findByRole('button', { name: 'Go to source' });
  await waitFor(() => expect(document.querySelector('[data-quote-number="1"]')).toBeTruthy());
  fireEvent.click(locate);
  await waitFor(() =>
    expect(document.getSelection()?.getRangeAt(0).startContainer).toBe(second.firstChild),
  );
  const question = screen.getByText('Can you compare?');
  await select(question);
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
  expect(screen.getAllByRole('button', { name: 'Remove quote' })).toHaveLength(1);
  await select(question);
  fireEvent.click(screen.getByRole('button', { name: 'Add to chat' }));
  expect(screen.getAllByRole('button', { name: 'Remove quote' })).toHaveLength(2);
  fireEvent.click(screen.getAllByRole('button', { name: 'Remove quote' })[0]!);
  expect(screen.getByText(/1\. Your message/)).toBeTruthy();
});

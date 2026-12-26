import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { page } from 'vitest/browser';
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

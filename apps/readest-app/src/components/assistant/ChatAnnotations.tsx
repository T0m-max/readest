'use client';

import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { ArrowUp, Check, MessageSquareQuote, LocateFixed, X } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { useAIChatStore } from '@/store/aiChatStore';
import { handleComposerEnter } from './composerInput';
import { isIPad } from '@/utils/ipad';
import { beginPencilSelection, previewPencilRange } from '@/app/reader/utils/pencilSelection';
import type { Point } from '@/utils/sel';
import {
  captureAnnotation,
  resolveQuote,
  type ChatAnnotation,
} from '@/services/ai/chatAnnotations';

type Anchor = Pick<DOMRect, 'top' | 'bottom' | 'left' | 'right'>;
export type PendingQuote = {
  note: ChatAnnotation;
  rect: Anchor;
  pencilPoint?: Point;
  // Only the open editor owns a live range. Drafts and messages keep plain data.
  pencilRange?: Range;
};
const empty: ChatAnnotation[] = [];
type Draft = { notes: ChatAnnotation[]; sendId?: string };
const useDrafts = create<Record<string, Draft>>(() => ({}));
const useBusy = create<Record<string, boolean>>(() => ({}));
const Scope = createContext({
  bookKey: '',
  address: '',
  allowUnindexed: false,
  canSearchWeb: false,
});

function useAddress(bookKey: string, agent: boolean) {
  const conversation = useAIChatStore((s) =>
    (s.activeConversationBookHash ?? s.currentBookHash) === bookKey.split('-')[0]
      ? s.activeConversationId
      : null,
  );
  return JSON.stringify([bookKey, agent ? 'agent' : conversation]);
}

function useNotes(address: string) {
  const draft = useDrafts((s) => s[address]);
  const notes = draft?.notes ?? empty;
  const busy = useBusy((s) => !!s[address]);
  const update = (next: ChatAnnotation[], sendId?: string) =>
    useDrafts.setState({ [address]: { notes: next, sendId } });
  const save = (note: ChatAnnotation, send = false) => {
    const current = useDrafts.getState()[address]?.notes ?? empty;
    update(
      current.some((n) => n.id === note.id)
        ? current.map((n) => (n.id === note.id ? note : n))
        : [...current, note],
      send && !useBusy.getState()[address] ? note.id : undefined,
    );
  };
  return {
    address,
    notes,
    busy,
    sending: !!draft?.sendId,
    save,
    remove: (id: string) => update(notes.filter((n) => n.id !== id)),
    clear: () => update([]),
  };
}

export function useBookDraft(bookKey: string, agent: boolean) {
  const address = useAddress(bookKey, agent);
  // Leaving before the assistant mounts must never send on a later visit.
  useEffect(
    () => () => {
      const pending = useDrafts.getState()[address];
      if (pending?.sendId) useDrafts.setState({ [address]: { notes: pending.notes } });
    },
    [address],
  );
  return useNotes(address);
}

export function useChatDraft() {
  const scope = useContext(Scope);
  return { ...scope, ...useNotes(scope.address) };
}

// A book quote can mount the composer. Consume the exact draft once, after the
// thread is ready, even if sending switches the empty thread to its message view.
export function useQuoteSubmit(
  { address, notes, sending }: ReturnType<typeof useChatDraft>,
  submit: (quote: ChatAnnotation) => void,
  running: boolean,
  loading = false,
) {
  useLayoutEffect(() => {
    if (!address || !running) return;
    useBusy.setState({ [address]: true });
    return () => useBusy.setState({ [address]: false });
  }, [address, running]);
  useEffect(() => {
    if (!sending || loading) return;
    const current = useDrafts.getState()[address];
    if (!current?.sendId || current.notes !== notes) return;
    // The popup arrow sends just this note. Only the composer submits the whole draft.
    const quote = !running && notes.find((n) => n.id === current.sendId);
    useDrafts.setState({ [address]: { notes: quote ? notes.filter((n) => n !== quote) : notes } });
    if (quote) submit(quote);
  }, [address, notes, sending, loading, running, submit]);
}

export function ChatScope({
  bookKey,
  agent,
  canSearchWeb = false,
  children,
}: {
  bookKey: string;
  agent: boolean;
  canSearchWeb?: boolean;
  children: ReactNode;
}) {
  const address = useAddress(bookKey, agent);
  const { notes } = useNotes(address);
  const [opened, setOpened] = useState('');
  useEffect(() => {
    if (notes.length) setOpened(address);
  }, [notes.length, address]);
  const saved = useAIChatStore(
    (s) =>
      !agent &&
      !!(s.activeConversationId ?? s.implicitConversationId) &&
      (s.activeConversationBookHash ?? s.currentBookHash) === bookKey.split('-')[0] &&
      s.messages.some((m) => m.annotations?.length),
  );
  return (
    <Scope.Provider
      value={{
        bookKey,
        address,
        canSearchWeb,
        allowUnindexed: !!notes.length || opened === address || !!saved,
      }}
    >
      {children}
    </Scope.Provider>
  );
}

// A new selection gets a fresh ID, even when the reader returns to the same
// passage. Keep interrupted edits in memory, outside the sendable draft.
const interrupted = new Map<string, Pick<ChatAnnotation, 'comment' | 'scope'>>();
function editKey(address: string, note: ChatAnnotation) {
  const { source, text, before, after } = note;
  const position =
    source.kind === 'book' && source.cfi
      ? [source.bookHash, source.section, source.cfi]
      : [source, before, after];
  return JSON.stringify([address, position, text]);
}

export function QuoteEditor({
  pending,
  address,
  onClose,
  onSave,
  busy = false,
}: {
  pending: PendingQuote;
  address?: string;
  onClose: () => void;
  onSave: (note: ChatAnnotation, send?: boolean) => void;
  busy?: boolean;
}) {
  const _ = useTranslation();
  const tablet = isIPad();
  const chat = useContext(Scope);
  const key = tablet ? editKey(address ?? chat.address, pending.note) : '';
  const initial = interrupted.get(key) ?? pending.note;
  const [text, setText] = useState(initial.comment);
  const [scope, setScope] = useState(initial.scope);
  const dismiss = () => {
    if (key) {
      interrupted.delete(key);
      if (text !== pending.note.comment || scope !== pending.note.scope) {
        interrupted.set(key, { comment: text, scope });
        if (interrupted.size > 32) interrupted.delete(interrupted.keys().next().value!);
      }
    }
    onClose();
  };
  const ref = useRef<HTMLFormElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => previewPencilRange(pending.pencilRange), [pending.pencilRange]);
  const finish = (send: boolean) => {
    const comment = text.trim();
    if (send && (busy || !comment)) return;
    interrupted.delete(key);
    onSave({ ...pending.note, scope, comment }, send);
    onClose();
  };
  useLayoutEffect(() => {
    const el = ref.current!;
    const place = () => {
      const { rect } = pending;
      const vp = window.visualViewport;
      const insets = getComputedStyle(el.parentElement!);
      const insetTop = parseFloat(insets.paddingTop) || 0;
      const insetLeft = parseFloat(insets.paddingLeft) || 0;
      const top = (vp?.offsetTop ?? 0) + insetTop;
      const left = (vp?.offsetLeft ?? 0) + insetLeft;
      const h =
        (vp?.height ?? window.innerHeight) - insetTop - (parseFloat(insets.paddingBottom) || 0);
      const width =
        (vp?.width ?? window.innerWidth) - insetLeft - (parseFloat(insets.paddingRight) || 0);
      el.style.maxHeight = Math.max(80, h - 24) + 'px';
      const tip = tablet && pending.pencilPoint;
      el.style.maxWidth = tablet ? Math.max(0, width - 20) + 'px' : '';
      const area = input.current!;
      delete area.dataset['edge'];
      if (tip) {
        // Keep the first stroke on the textarea, including the padding nearest
        // the screen edge. Measure after the excerpt wraps at the current width.
        const aboveField = area.offsetTop;
        const belowField = el.offsetHeight - aboveField - area.offsetHeight;
        if (tip.y - top < aboveField + 34) area.dataset['edge'] = 'top';
        else if (top + h - tip.y < belowField + 34) area.dataset['edge'] = 'bottom';
      }
      const above = rect.top - el.offsetHeight - 10;
      let x = (rect.left + rect.right - el.offsetWidth) / 2;
      let y = above >= top + 10 ? above : rect.bottom + 10;
      if (tip) {
        const field = area.getBoundingClientRect();
        const form = el.getBoundingClientRect();
        x = tip.x - (field.left - form.left) - 24;
        y = tip.y - (field.top - form.top) - 24;
      }
      el.style.left = Math.max(left + 10, Math.min(left + width - el.offsetWidth - 10, x)) + 'px';
      el.style.top = Math.max(top + 10, Math.min(top + h - el.offsetHeight - 10, y)) + 'px';
    };
    place();
    input.current?.focus({ preventScroll: true });
    window.addEventListener('resize', place);
    window.visualViewport?.addEventListener('resize', place);
    if (tablet) window.visualViewport?.addEventListener('scroll', place);
    return () => {
      window.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('resize', place);
      if (tablet) window.visualViewport?.removeEventListener('scroll', place);
    };
  }, [pending, tablet]);
  return createPortal(
    <div
      className='pointer-events-auto fixed inset-0 z-[10000] pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]'
      onPointerDown={(e) => {
        e.stopPropagation();
        if (!tablet && e.target === e.currentTarget) onClose();
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (tablet && e.target === e.currentTarget) dismiss();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) dismiss();
      }}
    >
      <form
        ref={ref}
        role='dialog'
        aria-label={_('Add to chat')}
        className={`bg-base-100 text-base-content border-base-content/15 eink-bordered fixed flex max-w-[calc(100vw-20px)] flex-col gap-2 overflow-auto rounded-2xl border p-3 shadow-lg ${tablet ? 'w-[28rem]' : 'w-80'}`}
        onSubmit={(e) => {
          e.preventDefault();
          e.stopPropagation();
          finish(false);
        }}
      >
        <blockquote
          className={`max-h-24 shrink-0 overflow-auto border-s-2 ps-2 whitespace-pre-wrap select-text ${pending.pencilRange ? 'border-primary bg-primary/15 text-base-content rounded-e-md py-1 pe-2 text-sm' : 'border-base-content/30 text-base-content/70 text-xs'}`}
        >
          {pending.note.text}
        </blockquote>
        <textarea
          ref={input}
          className={`placeholder:text-base-content/45 resize-none bg-transparent outline-none ${tablet ? '-mx-3 min-h-28 px-3 text-[16px] leading-6 select-text data-[edge=top]:order-first data-[edge=top]:-mt-3 data-[edge=top]:pt-3 data-[edge=bottom]:order-last data-[edge=bottom]:-mb-3 data-[edge=bottom]:pb-3' : 'min-h-14 text-sm'}`}
          rows={3}
          placeholder={_('Ask about this selection…')}
          aria-label={_('Ask about this selection…')}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => handleComposerEnter(e, setText, () => ref.current?.requestSubmit())}
        />
        <div
          className={`flex items-center gap-1.5 ${tablet ? '[&>button]:min-h-11 [&>button]:min-w-11' : ''}`}
        >
          <select
            aria-label={_('Quote context')}
            className={`select select-xs eink-bordered me-auto min-w-0 max-w-[65%] shrink text-xs ${tablet ? 'min-h-11' : ''}`}
            value={scope}
            onChange={(e) => setScope(e.target.value as ChatAnnotation['scope'])}
          >
            <option value='smart'>{_('Smart context')}</option>
            <option value='paragraph'>{_('Nearby paragraphs')}</option>
            <option value='sentence'>{_('Current sentence')}</option>
            <option value='selection'>{_('Selection only')}</option>
          </select>
          <button
            className='btn btn-circle btn-ghost btn-sm eink-bordered'
            type='button'
            onClick={() => {
              interrupted.delete(key);
              onClose();
            }}
            aria-label={_('Cancel')}
          >
            <X size={15} />
          </button>
          <button
            className='btn btn-circle btn-ghost btn-sm eink-bordered'
            type='submit'
            title={_('Done')}
            aria-label={_('Add to chat')}
          >
            <Check size={16} />
          </button>
          <button
            type='button'
            className='btn btn-circle btn-contrast btn-sm shrink-0'
            aria-label={_('Send')}
            disabled={busy || !text.trim()}
            onClick={() => finish(true)}
          >
            <ArrowUp size={18} aria-hidden />
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

// Draw over the source without modifying the book DOM or the selected Markdown.
export function QuoteMarker({
  number,
  measure,
  host,
}: {
  number: number;
  measure: () => Anchor | null;
  host?: HTMLElement | null;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    let frame = 0;
    const place = () => {
      frame = 0;
      const rect = measure();
      const bounds = host?.getBoundingClientRect();
      if (
        !rect ||
        rect.right <= 0 ||
        rect.top >= innerHeight ||
        rect.top < 0 ||
        rect.left >= innerWidth ||
        (bounds &&
          (rect.right < bounds.left ||
            rect.left > bounds.right ||
            rect.top < bounds.top ||
            rect.top > bounds.bottom))
      ) {
        el.hidden = true;
        return;
      }
      el.hidden = false;
      el.style.top = Math.max(0, rect.top - 14) + 'px';
      el.style.left = Math.min(innerWidth - 21, rect.right - 5) + 'px';
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(place);
    };
    schedule();
    window.addEventListener('resize', schedule);
    document.addEventListener('scroll', schedule, true);
    host?.addEventListener('relocate', schedule);
    const observer = new ResizeObserver(schedule);
    if (host) observer.observe(host);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      document.removeEventListener('scroll', schedule, true);
      host?.removeEventListener('relocate', schedule);
      observer.disconnect();
    };
  }, [measure, host]);
  return createPortal(
    <span
      hidden
      aria-hidden='true'
      data-quote-number={number}
      ref={ref}
      className='pointer-events-none bg-primary text-primary-content ring-base-100 fixed z-30 min-w-5 rounded-full px-1 text-center text-xs leading-5 font-medium ring-1 select-none'
    >
      {number}
    </span>,
    document.body,
  );
}

export function QuoteText({
  id,
  speaker,
  children,
}: {
  id: string;
  speaker: 'assistant' | 'user';
  children: ReactNode;
}) {
  const { address, notes, bookKey } = useChatDraft();
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={ref}
      className='min-w-0 select-text'
      data-book-hash={bookKey.split('-')[0]}
      data-quote-id={id}
      data-quote-role={speaker}
      data-quote-scope={address}
    >
      {children}
      {notes.map((n, i) =>
        n.source.kind === 'message' && n.source.messageId === id && n.source.role === speaker ? (
          <QuoteMarker
            key={n.id}
            number={i + 1}
            host={ref.current}
            measure={() => {
              const root = ref.current;
              const r = root && resolveQuote(root, n);
              return r?.getClientRects?.()[0] ?? null;
            }}
          />
        ) : null,
      )}
    </div>
  );
}

// Jumping back to an existing quote should not open a new selection menu.
const locatedRanges = new WeakSet<Range>();

// One listener per notebook, including mobile selection-handle changes.
export function MessageSelection() {
  const _ = useTranslation();
  const { address, save, busy } = useChatDraft();
  const [pick, setPick] = useState<PendingQuote | null>(null);
  const [edit, setEdit] = useState<PendingQuote | null>(null);
  useEffect(() => {
    if (!address || edit) return;
    let drag: ReturnType<typeof beginPencilSelection> = null;
    const capture = (pencilPoint?: Point) => {
      const sel = document.getSelection();
      const range = sel?.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0) : null;
      const start = range?.startContainer;
      const root = (
        start?.nodeType === 1 ? (start as Element) : start?.parentElement
      )?.closest<HTMLElement>('[data-quote-id]');
      if (
        !root ||
        !range ||
        locatedRanges.has(range) ||
        root.dataset['quoteScope'] !== address ||
        !root.contains(range.endContainer) ||
        !range.toString().trim()
      )
        return setPick(null);
      const note = captureAnnotation(
        range,
        {
          kind: 'message',
          role: root.dataset['quoteRole'] === 'assistant' ? 'assistant' : 'user',
          messageId: root.dataset['quoteId']!,
        },
        root,
      );
      const rect = range.getBoundingClientRect?.() ?? root.getBoundingClientRect();
      if (pencilPoint) {
        const pencilRange = range.cloneRange();
        sel?.removeAllRanges();
        setPick(null);
        setEdit({ note, rect, pencilPoint, pencilRange });
      } else setPick({ note, rect });
    };
    const onChange = () => {
      if (!drag) capture();
    };
    const down = (event: PointerEvent) => {
      if (event.pointerType !== 'pen' || drag || !(event.target instanceof Element)) return;
      const root = event.target.closest<HTMLElement>('[data-quote-id]');
      if (root?.dataset['quoteScope'] !== address) return;
      drag = beginPencilSelection(document, event, root);
      if (drag) setPick(null);
    };
    const move = (event: PointerEvent) => {
      if (drag?.pointerId === event.pointerId) drag.extend(event);
    };
    const end = (event: PointerEvent) => {
      if (!drag || drag.pointerId !== event.pointerId) return;
      const cancelled = event.type === 'pointercancel';
      if (!cancelled) drag.extend(event);
      drag.dispose();
      if (drag.moved) {
        if (cancelled) document.getSelection()?.removeAllRanges();
        else capture({ x: event.clientX, y: event.clientY });
      }
      drag = null;
    };
    const hide = () => setPick(null);
    if (isIPad()) {
      document.addEventListener('pointerdown', down);
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', end);
      document.addEventListener('pointercancel', end);
    }
    document.addEventListener('selectionchange', onChange);
    document.addEventListener('scroll', hide, true);
    return () => {
      drag?.dispose();
      document.removeEventListener('pointerdown', down);
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', end);
      document.removeEventListener('pointercancel', end);
      document.removeEventListener('selectionchange', onChange);
      document.removeEventListener('scroll', hide, true);
    };
  }, [address, edit]);
  if (edit)
    return <QuoteEditor pending={edit} onSave={save} busy={busy} onClose={() => setEdit(null)} />;
  if (!pick) return null;
  const { rect } = pick;
  return createPortal(
    <button
      type='button'
      className={`btn btn-sm bg-base-100 text-base-content eink-bordered fixed z-[9999] gap-1 rounded-full shadow-md ${isIPad() ? 'min-h-11' : ''}`}
      style={{
        left: Math.max(8, Math.min(innerWidth - 155, rect.left)),
        top: rect.top > 58 ? rect.top - (isIPad() ? 50 : 42) : rect.bottom + 6,
      }}
      onPointerDown={(e) => e.preventDefault()}
      onClick={() => {
        setEdit(pick);
        setPick(null);
      }}
    >
      <MessageSquareQuote size={15} />
      {_('Add to chat')}
    </button>,
    document.body,
  );
}

export function QuoteCards({ sent }: { sent?: ChatAnnotation[] }) {
  const _ = useTranslation();
  const { bookKey, notes, save, remove, address, busy } = useChatDraft();
  const [edit, setEdit] = useState<PendingQuote | null>(null);
  const [detail, setDetail] = useState('');
  const [missing, setMissing] = useState('');
  const items = sent ?? notes;
  if (!items.length) return null;
  const locate = async (note: ChatAnnotation) => {
    const s = note.source;
    setMissing('');
    try {
      if (s.kind === 'book') {
        const { jumpToQuote } = await import('@/services/ai/jumpToQuote');
        if (await jumpToQuote(bookKey, note)) return;
      } else {
        const find = () =>
          Array.from(document.querySelectorAll<HTMLElement>('[data-quote-id]')).find(
            (el) => el.dataset['quoteScope'] === address && el.dataset['quoteId'] === s.messageId,
          );
        if (!find()) {
          document.dispatchEvent(
            new CustomEvent('readest:locate-message', { detail: s.messageId }),
          );
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          );
        }
        const root = find();
        const range = root && resolveQuote(root, note);
        if (root && range) {
          root.scrollIntoView({ block: 'center' });
          const sel = document.getSelection();
          sel?.removeAllRanges();
          locatedRanges.add(range);
          sel?.addRange(range);
          return;
        }
      }
    } catch {
      /* The book or the original message may no longer be available. */
    }
    setMissing(note.id);
    setDetail(note.id);
  };
  return (
    <>
      <div className='flex max-w-full gap-1.5 overflow-x-auto p-1.5'>
        {items.map((n, i) => (
          <div
            key={n.id}
            className={`border-base-content/15 bg-base-100 eink-bordered flex max-w-full shrink-0 rounded-xl border p-1.5 text-xs ${isIPad() ? 'w-60 items-center [&>button]:min-h-11 [&>button]:min-w-11' : 'w-48 items-start'}`}
          >
            <button
              type='button'
              className='min-w-0 flex-1 text-start'
              onClick={(e) =>
                sent
                  ? setDetail(detail === n.id ? '' : n.id)
                  : setEdit({ note: n, rect: e.currentTarget.getBoundingClientRect() })
              }
            >
              <span className='block truncate font-medium'>
                {i + 1}.{' '}
                {n.comment ||
                  (n.source.kind === 'book'
                    ? n.source.chapter
                    : n.source.role === 'assistant'
                      ? _('AI answer')
                      : _('Your message'))}
              </span>
              <span className='text-base-content/60 block truncate'>{n.text}</span>
            </button>
            <button
              type='button'
              className='btn btn-ghost btn-xs btn-circle'
              aria-label={_('Go to source')}
              onClick={() => void locate(n)}
            >
              <LocateFixed size={13} />
            </button>
            {!sent && (
              <button
                type='button'
                className='btn btn-ghost btn-xs btn-circle'
                aria-label={_('Remove quote')}
                onClick={() => remove(n.id)}
              >
                <X size={13} />
              </button>
            )}
          </div>
        ))}
      </div>
      {items
        .filter((n) => n.id === detail)
        .map((n) => (
          <div
            key={n.id}
            className='max-h-36 overflow-auto px-2 pb-2 text-xs whitespace-pre-wrap select-text'
          >
            <b>
              {n.source.kind === 'book'
                ? n.source.chapter
                : n.source.role === 'assistant'
                  ? _('AI answer')
                  : _('Your message')}
            </b>
            <blockquote className='my-1 border-s-2 ps-2'>{n.text}</blockquote>
            {n.comment}
            {missing === n.id && (
              <p role='status'>{_('Original location unavailable. Showing saved text.')}</p>
            )}
          </div>
        ))}
      {edit && (
        <QuoteEditor pending={edit} onClose={() => setEdit(null)} onSave={save} busy={busy} />
      )}
    </>
  );
}

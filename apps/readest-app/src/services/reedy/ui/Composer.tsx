'use client';

import { useCallback, useState, type KeyboardEvent } from 'react';
import {
  QuoteCards,
  useChatDraft,
  useQuoteSubmit,
  MessageSelection,
} from '@/components/assistant/ChatAnnotations';
import { handleComposerEnter, useQuoteFocus } from '@/components/assistant/composerInput';
import { WebSearchButton } from '@/components/assistant/WebSearchButton';
import type { ChatAnnotation } from '@/services/ai/chatAnnotations';
import { isIPad } from '@/utils/ipad';
import { Send, Square, WandSparkles } from 'lucide-react';

/**
 * Minimal Skill shape the composer's chip row renders. The full Skill
 * type (Phase 5 — separate PR) is a strict superset; the composer only
 * touches these fields, so we declare locally to avoid a cross-branch
 * dependency.
 */
export interface ComposerSkill {
  id: string;
  name: string;
  description: string;
}
type Skill = ComposerSkill;

/**
 * Multi-line input + send/abort button + skill chip row (Phase 4.2.h).
 *
 * Keyboard:
 *   - Enter → send
 *   - Ctrl + Enter or Shift + Enter → newline
 *   - Esc → abort a running turn
 */
export function Composer({
  isRunning,
  onSend,
  onAbort,
  disabled,
  skills,
  activeSkillId,
  onSkillSelect,
  allowWebSearch = true,
}: {
  isRunning: boolean;
  onSend: (text: string, webSearch?: boolean, quote?: ChatAnnotation) => void;
  allowWebSearch?: boolean;
  onAbort: () => void;
  disabled?: boolean;
  skills?: Skill[];
  activeSkillId?: string | null;
  onSkillSelect?: (id: string | null) => void;
}) {
  const draft = useChatDraft();
  const input = useQuoteFocus(draft.notes.length, disabled || draft.sending);
  const [search, setSearch] = useState(false);
  const canSearch = draft.canSearchWeb && allowWebSearch;
  const hasComment = draft.notes.some((n) => n.comment);
  const [text, setText] = useState('');

  const send = useCallback(() => {
    const trimmed = text.trim();
    if (!hasComment && trimmed.length === 0) return;
    if (canSearch && search) onSend(trimmed, true);
    else onSend(trimmed);
    setText('');
  }, [text, onSend, hasComment, search, canSearch]);
  useQuoteSubmit(draft, (quote) => onSend('', canSearch && search, quote), isRunning, disabled);

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key === 'Escape' && isRunning) {
      e.preventDefault();
      onAbort();
      return;
    }
    handleComposerEnter(e, setText, () => {
      if (!disabled && !isRunning) send();
    });
  };

  return (
    <div className='reedy-agent-composer border-base-content/10 bg-base-100 flex flex-col gap-2 border-t p-2'>
      <MessageSelection />
      <QuoteCards />
      {skills && skills.length > 0 && (
        <div className='flex flex-wrap items-center gap-1'>
          <span className='text-base-content/40 me-1 text-[10px] uppercase'>Skill</span>
          <button
            type='button'
            className={chipClass(activeSkillId == null)}
            onClick={() => onSkillSelect?.(null)}
          >
            None
          </button>
          {skills.map((s) => (
            <button
              key={s.id}
              type='button'
              className={chipClass(activeSkillId === s.id)}
              onClick={() => onSkillSelect?.(s.id)}
              title={s.description}
            >
              <WandSparkles className='size-3' />
              {s.name}
            </button>
          ))}
        </div>
      )}

      <div
        className={`border-base-content/10 bg-base-200/40 eink-bordered flex items-end gap-1 rounded-md border px-2 py-1.5 ${isIPad() ? '[&>button]:size-11' : ''}`}
      >
        {canSearch && (
          <WebSearchButton
            active={search}
            onToggle={() => {
              setSearch(!search);
              input.current?.focus({ preventScroll: true });
            }}
          />
        )}
        <textarea
          ref={input}
          className='text-base-content placeholder:text-base-content/40 max-h-40 min-h-[1.75rem] min-w-0 flex-1 field-sizing-content resize-none bg-transparent text-sm outline-hidden'
          rows={1}
          placeholder='Ask Reedy about this book…'
          value={text}
          disabled={disabled}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleKeyDown}
        />
        {isRunning ? (
          <button
            type='button'
            className='btn btn-primary btn-sm size-7 min-h-0 rounded-full p-0'
            onClick={onAbort}
            title='Stop (Esc)'
            aria-label='Stop'
          >
            <Square className='size-3' />
          </button>
        ) : (
          <button
            type='button'
            className='btn btn-primary btn-sm size-7 min-h-0 rounded-full p-0 disabled:opacity-40'
            onClick={send}
            disabled={disabled || (!hasComment && text.trim().length === 0)}
            title='Send (Enter)'
            aria-label='Send'
          >
            <Send className='size-3' />
          </button>
        )}
      </div>
    </div>
  );
}

function chipClass(active: boolean): string {
  return [
    'border-base-content/10 flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] transition-colors',
    active ? 'bg-primary text-primary-content border-primary' : 'bg-base-100 hover:bg-base-200',
  ].join(' ');
}

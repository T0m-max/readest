'use client';

import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { VListHandle } from 'virtua';
import { useTranslation } from '@/hooks/useTranslation';

export interface Question {
  index: number;
  label: string;
}

// Both chat layouts have one scroll viewport. Reedy only mounts visible rows,
// so use its virtual offsets to locate questions outside the rendered window.
export function ConversationRail({
  questions,
  virtual,
}: {
  questions: Question[];
  virtual?: RefObject<VListHandle | null>;
}) {
  const _ = useTranslation();
  const rail = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLElement | null>(null);
  const [capacity, setCapacity] = useState(0);
  const [active, setActive] = useState(0);
  const drag = useRef<{ y: number; offset: number } | null>(null);

  useLayoutEffect(() => {
    const view = rail.current?.parentElement?.querySelector<HTMLElement>('.chat-viewport');
    if (!view) return;
    scroller.current = view;
    let frame = 0;
    const measure = () => {
      const max = view.scrollHeight - view.clientHeight;
      const count = max > 1 ? Math.max(2, Math.floor((view.clientHeight - 48) / 13)) : 0;
      setCapacity(count);
      if (!count) return;
      const top = view.scrollTop;
      if (top >= max - 2) {
        setActive(questions.length - 1);
        return;
      }
      const current = virtual?.current;
      const rows = current
        ? null
        : view.querySelectorAll<HTMLElement>('[data-message-role="user"]');
      const anchor = top + 12;
      const position = questions.findLastIndex(
        (q, i) => (current?.getItemOffset(q.index) ?? rows?.[i]?.offsetTop ?? Infinity) <= anchor,
      );
      setActive(Math.max(0, position));
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const resize = new ResizeObserver(schedule);
    resize.observe(view);
    for (const row of view.children) resize.observe(row);
    view.addEventListener('scroll', schedule, { passive: true });
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      view.removeEventListener('scroll', schedule);
    };
  }, [questions, virtual]);

  const jump = (index: number) => {
    const view = scroller.current;
    if (!view) return;
    if (virtual?.current) {
      virtual.current.scrollToIndex(questions[index]!.index, { align: 'start' });
    } else {
      const row = view.querySelectorAll<HTMLElement>('[data-message-role="user"]')[index];
      if (row) view.scrollTo({ top: row.offsetTop });
    }
  };
  // Keep a usable hit area even for conversations with hundreds of turns.
  const count = Math.min(capacity, questions.length);
  const last = questions.length - 1;
  const selected = last > 0 ? Math.round((active * (count - 1)) / last) : 0;
  return (
    <div
      ref={rail}
      className={
        'absolute inset-y-0 z-10 flex w-4 touch-none flex-col items-end justify-center ' +
        (virtual ? 'right-0' : '-right-3') +
        (!count ? ' pointer-events-none' : '')
      }
      onWheel={(event) => scroller.current?.scrollBy({ top: event.deltaY, behavior: 'instant' })}
      onPointerDown={(event) => {
        const view = scroller.current;
        if (!view || event.button !== 0) return;
        drag.current = { y: event.clientY, offset: view.scrollTop };
      }}
      onPointerMove={(event) => {
        const view = scroller.current;
        if (!view || !drag.current || !event.buttons) return;
        const delta = event.clientY - drag.current.y;
        if (Math.abs(delta) < 3 && !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        const distance =
          (view.scrollHeight - view.clientHeight) / Math.max(view.clientHeight - 32, 1);
        view.scrollTo({ top: drag.current.offset + delta * distance, behavior: 'instant' });
      }}
      onPointerUp={() => {
        drag.current = null;
      }}
      onPointerCancel={() => {
        drag.current = null;
      }}
    >
      {Array.from({ length: count }, (_value, slot) => {
        const index = count === 1 ? 0 : Math.round((slot * last) / (count - 1));
        const label = questions[index]!.label.trim().slice(0, 90);
        return (
          <button
            key={index}
            type='button'
            aria-label={_('Jump to question') + ' ' + (index + 1) + ' ' + label}
            aria-current={slot === selected}
            onClick={() => jump(index)}
            className='group/mark relative flex h-[13px] w-4 shrink-0 items-center justify-end pe-1'
          >
            <span className='bg-base-content/25 group-aria-current/mark:bg-base-content/80 group-hover/mark:bg-base-content h-0.5 w-1.5 rounded-full transition-all group-hover/mark:w-3 group-aria-current/mark:w-2.5' />
            {label && (
              <span
                aria-hidden='true'
                className='bg-base-300 text-base-content pointer-events-none absolute right-5 hidden max-w-[min(14rem,50vw)] truncate rounded-lg px-2.5 py-1.5 text-xs shadow-md group-hover/mark:block group-focus-visible/mark:block'
              >
                {label}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

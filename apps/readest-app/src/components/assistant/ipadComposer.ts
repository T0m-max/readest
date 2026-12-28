import { useLayoutEffect, type RefObject } from 'react';

// Safari can pan the visual viewport as well as shrink it for the keyboard.
// Follow its visible bottom without moving the reader or replacing the textarea.
export function useIPadKeyboard(input: RefObject<HTMLTextAreaElement | null>, enabled: boolean) {
  useLayoutEffect(() => {
    const form = input.current?.form;
    const viewport = window.visualViewport;
    if (!enabled || !form || !viewport) return;
    const resize = () => {
      const bottom = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      form.style.setProperty('--keyboard-gap', bottom + 'px');
      form.style.setProperty('--visible-height', viewport.height + 'px');
    };
    resize();
    viewport.addEventListener('resize', resize);
    viewport.addEventListener('scroll', resize);
    return () => {
      viewport.removeEventListener('resize', resize);
      viewport.removeEventListener('scroll', resize);
    };
  }, [enabled, input]);
}

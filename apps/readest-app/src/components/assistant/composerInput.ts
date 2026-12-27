import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';

// The first quote can also be what mounts the assistant panel.
export function useQuoteFocus(count: number, disabled = false) {
  const input = useRef<HTMLTextAreaElement>(null);
  const previous = useRef(0);
  useLayoutEffect(() => {
    if (disabled) return;
    if (count > previous.current) input.current?.focus({ preventScroll: true });
    previous.current = count;
  }, [count, disabled]);
  return input;
}

export function handleComposerEnter(
  event: KeyboardEvent<HTMLTextAreaElement>,
  setText: (text: string) => void,
  submit: () => void,
) {
  // Some WebViews end composition just before the Enter that accepts a candidate.
  if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return;
  if (event.ctrlKey) {
    event.preventDefault();
    const input = event.currentTarget;
    input.setRangeText('\n', input.selectionStart, input.selectionEnd, 'end');
    setText(input.value);
  } else if (!event.shiftKey) {
    event.preventDefault();
    if (!event.repeat) submit();
  }
}

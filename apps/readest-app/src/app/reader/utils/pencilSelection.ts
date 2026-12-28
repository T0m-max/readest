import { isIPad } from '@/utils/ipad';
import { getPdfCaretPosition } from '@/utils/pdfText';
import { getCaretPosition, isTextAtPoint } from './crossDocSelection';

// WebKit reports the Pencil as a pen, but doesn't reliably create a native
// selection when it drags. Anchor in the book document, in iframe coordinates.
export function beginPencilSelection(doc: Document, down: PointerEvent, boundary?: HTMLElement) {
  if (down.pointerType !== 'pen' || down.button !== 0 || down.defaultPrevented || !isIPad())
    return null;
  const target = down.target as HTMLElement | null;
  if (
    !target ||
    target.isContentEditable ||
    target.closest(
      'a[href], button, input, textarea, select, img, canvas, video, audio, [role="button"]',
    )
  )
    return null;
  const { clientX: x, clientY: y, pointerId } = down;
  if (!isTextAtPoint(doc, x, y)) return null;
  const pdf = getPdfCaretPosition(doc, x, y);
  const anchor = pdf ?? getCaretPosition(doc, x, y);
  if (!anchor || (boundary && !boundary.contains(anchor.node))) return null;

  // Claim only the stylus move, before the paginator and Safari can pan.
  // Keep taps, normal finger selection and multi-touch zoom native.
  const preventSwipe = (ev: TouchEvent) => {
    if (ev.touches.length > 1) return;
    const touch = ev.changedTouches[0] as (Touch & { touchType?: string }) | undefined;
    if (touch?.touchType && touch.touchType !== 'stylus') return;
    ev.preventDefault();
    ev.stopPropagation();
  };
  doc.addEventListener('touchmove', preventSwipe, { capture: true, passive: false });
  return {
    doc,
    pointerId,
    moved: false,
    extend(ev: PointerEvent) {
      const { clientX, clientY } = ev;
      if (!this.moved && Math.hypot(clientX - x, clientY - y) < 4) return;
      const caret = pdf
        ? getPdfCaretPosition(doc, clientX, clientY, pdf)
        : getCaretPosition(doc, clientX, clientY);
      const sel = doc.getSelection();
      if (!caret || !sel || !anchor.node.isConnected) return;
      if (boundary && !boundary.contains(caret.node)) return;
      this.moved = true;
      sel.setBaseAndExtent(anchor.node, anchor.offset, caret.node, caret.offset);
    },
    dispose: () => doc.removeEventListener('touchmove', preventSwipe, true),
  };
}

import { isIPad } from '@/utils/ipad';
import { getPdfCaretPosition } from '@/utils/pdfText';
import { getCaretPosition, isTextAtPoint, rangeBetweenPositions } from './crossDocSelection';

const PENCIL_PREVIEW = 'readest-pencil-selection';

// Paint from the Pencil endpoints even if Safari doesn't paint a selection
// during the drag or the writing field takes focus. Keep book markup intact.
export function previewPencilRange(range?: Range) {
  if (!range || range.collapsed) return;
  const doc = range.startContainer.ownerDocument;
  const win = doc?.defaultView as (Window & typeof globalThis) | null;
  const registry = win?.CSS?.highlights;
  if (!doc?.head || !registry || !win?.Highlight) return;
  if (!doc.getElementById(PENCIL_PREVIEW)) {
    const style = doc.createElement('style');
    style.id = PENCIL_PREVIEW;
    style.textContent = `::highlight(${PENCIL_PREVIEW}) { background-color: rgba(45, 150, 255, .42); }`;
    doc.head.append(style);
  }
  const preview = new win.Highlight(range);
  registry.set(PENCIL_PREVIEW, preview);
  return () => {
    if (registry.get(PENCIL_PREVIEW) === preview) registry.delete(PENCIL_PREVIEW);
  };
}

// WebKit reports the Pencil as a pen, but doesn't reliably create a native
// selection when it drags. Anchor in the target document's coordinates.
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
  let clearPreview: (() => void) | undefined;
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
      const range = rangeBetweenPositions(doc, anchor, caret);
      clearPreview?.();
      clearPreview = previewPencilRange(range ?? undefined);
      sel.setBaseAndExtent(anchor.node, anchor.offset, caret.node, caret.offset);
      if (range && sel.isCollapsed) {
        sel.removeAllRanges();
        sel.addRange(range.cloneRange());
      }
    },
    dispose: () => {
      clearPreview?.();
      doc.removeEventListener('touchmove', preventSwipe, true);
    },
  };
}

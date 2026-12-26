import type { BookDoc } from '@/libs/document';
import type { FoliateView } from '@/types/view';
import {
  matchesAnchor,
  resolveQuote,
  type ChatAnnotation,
  type ReadAnnotation,
} from './chatAnnotations';

type BookSource = { bookHash: string; view?: FoliateView | null; doc?: BookDoc | null };

export async function locateBookQuote(note: ChatAnnotation, { bookHash, doc, view }: BookSource) {
  const s = note.source;
  if (s.kind !== 'book' || s.bookHash !== bookHash || !doc || !view) return null;
  const section = doc.sections[s.section];
  if (!section) return null;
  const rendered = view.renderer.getContents().find((item) => item.index === s.section)?.doc;
  const page = rendered ?? (await section.createDocument());
  if (!page?.body) return null;
  try {
    const loc = view.resolveCFI(s.cfi);
    const range = loc.index === s.section && loc.anchor(page);
    if (range && matchesAnchor(range, note)) {
      return { range, cfi: s.cfi };
    }
  } catch {
    // The original CFI may have been invalidated by layout or content changes.
  }
  const range = resolveQuote(page.body, note);
  return range ? { range, cfi: view.getCFI(s.section, range) } : null;
}

export function annotationReader(
  book: BookSource,
  messages: ReadonlyArray<{ id: string; role: string; text: string }>,
): ReadAnnotation {
  return async (note) => {
    const s = note.source;
    if (s.kind === 'message') {
      const message = messages.find((m) => m.id === s.messageId && m.role === s.role);
      if (!message) return null;
      const text = message.text;
      const index = text.indexOf(note.text);
      if (index < 0 || text.indexOf(note.text, index + 1) >= 0) {
        const exact = note.before + note.text + note.after;
        const hit = text.indexOf(exact);
        if (hit < 0 || text.indexOf(exact, hit + 1) >= 0) return null;
        return {
          before: text.slice(0, hit + note.before.length),
          after: text.slice(hit + note.before.length + note.text.length),
        };
      }
      return { before: text.slice(0, index), after: text.slice(index + note.text.length) };
    }
    const result = await locateBookQuote(note, book);
    if (!result) return null;
    const { range } = result;
    const root = range.startContainer.ownerDocument!.body;
    const head = range.cloneRange(),
      tail = range.cloneRange();
    head.setStart(root, 0);
    head.setEnd(range.startContainer, range.startOffset);
    tail.setStart(range.endContainer, range.endOffset);
    tail.setEnd(root, root.childNodes.length);
    return { before: head.toString(), after: tail.toString() };
  };
}

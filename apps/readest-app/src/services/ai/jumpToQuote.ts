import { useReaderStore } from '@/store/readerStore';
import { useBookDataStore } from '@/store/bookDataStore';
import { useNotebookStore } from '@/store/notebookStore';
import { showTransientHighlight } from '@/app/reader/utils/transientHighlight';
import { locateBookQuote } from './annotationSource';
import type { ChatAnnotation } from './chatAnnotations';

export async function jumpToQuote(bookKey: string, note: ChatAnnotation) {
  const reader = useReaderStore.getState();
  const view = reader.getView(bookKey);
  if (!view) return false;
  const doc = useBookDataStore.getState().getBookData(bookKey)?.bookDoc;
  const target = await locateBookQuote(note, { view, doc, bookHash: bookKey.split('-')[0] ?? '' });
  if (!target || useReaderStore.getState().getView(bookKey) !== view) return false;
  const panel = useNotebookStore.getState();
  if (!panel.isNotebookPinned) panel.setNotebookVisible(false);
  await view.goTo(target.cfi, { focus: true });
  await showTransientHighlight(view, target.cfi, reader.getViewSettings(bookKey), true);
  return true;
}

// @vitest-environment happy-dom
import { annotationReader, locateBookQuote } from '@/services/ai/annotationSource';
import { describe, expect, it } from 'vitest';
import {
  annotationTurn,
  captureAnnotation,
  resolveQuote,
  type ChatAnnotation,
} from '@/services/ai/chatAnnotations';

function sample() {
  document.body.innerHTML =
    '<p>甲领到青色令牌。他要从北门出城。</p><p>乙领到白色令牌。<strong>他</strong>要从南门出城。</p>';
  const r = document.createRange();
  r.selectNodeContents(document.querySelector('strong')!);
  return {
    ...captureAnnotation(r, {
      kind: 'book',
      bookHash: 'a',
      section: 0,
      cfi: 'epubcfi(/6/2)',
      chapter: 'Test',
    }),
    comment: '哪扇门？',
  };
}

describe('chat annotations', () => {
  it('checks a stale CFI even when the word is identical, and never crosses books', async () => {
    const note = sample();
    const first = document.body.querySelector('p')!.firstChild!;
    const wrong = document.createRange();
    wrong.setStart(first, 8);
    wrong.setEnd(first, 9);
    expect(wrong.toString()).toBe(note.text);
    const book = {
      bookHash: 'a',
      view: {
        renderer: { getContents: () => [{ index: 0, doc: document }] },
        resolveCFI: () => ({ index: 0, anchor: () => wrong }),
        getCFI: () => 'corrected',
      },
      doc: { sections: [{}] },
    };
    expect((await locateBookQuote(note, book as never))?.cfi).toBe('corrected');
    expect(await locateBookQuote(note, { ...book, bookHash: 'x' } as never)).toBeNull();
    const turn = annotationTurn('', [note], false, annotationReader(book as never, []));
    expect(await turn.expand(1)).toContain('南门');
    document.body.replaceChildren();
    expect(await turn.expand(1)).toContain('unavailable');
  });
  it('uses only the chosen sentence or selection and does not expand a deleted message', async () => {
    const note = sample();
    const sentence = annotationTurn('why', [{ ...note, scope: 'sentence' }], false);
    expect(sentence.content).toContain('南门');
    expect(sentence.content).not.toContain('北门');
    const deleted = annotationTurn(
      '',
      [{ ...note, source: { kind: 'message', messageId: 'removed', role: 'assistant' } }],
      false,
      annotationReader({ bookHash: 'a' }, []),
    );
    expect(await deleted.expand(1)).toContain('unavailable');
  });
  it('resolves the right copy after reflow and refuses ambiguous or missing text', () => {
    const note = sample();
    document.body.innerHTML = document.body.innerHTML.replaceAll('strong', 'i');
    expect(resolveQuote(document.body, note)?.startContainer.parentElement?.closest('p')).toBe(
      document.body.lastElementChild,
    );
    document.body.innerHTML += document.body.innerHTML;
    expect(resolveQuote(document.body, note)).toBeNull();
    document.body.innerHTML = '<p>nothing</p>';
    expect(resolveQuote(document.body, note)).toBeNull();
  });
  it('finds the closest mention in the same source and limits repeated tool calls', async () => {
    const note = sample();
    const turn = annotationTurn('?', [note], false, async () => ({
      before: '令牌 at far gate' + 'x'.repeat(3500) + '令牌 at near gate',
      after: '',
    }));
    const excerpt = await turn.expand(1, '令牌');
    expect(excerpt).toContain('near gate');
    expect(excerpt).not.toContain('far gate');
    for (let i = 1; i < 8; i++) await turn.expand(1);
    expect(await turn.expand(1)).toContain('budget');
  });
  it('reads an attached phrase spanning formatted Markdown in its own message', async () => {
    document.body.innerHTML =
      '<div data-quote-id="m" data-quote-role="assistant" data-quote-scope="scope" data-book-hash="book">Earlier. <strong>First</strong> and second. Later.</div>';
    const note: ChatAnnotation = {
      id: 'q',
      scope: 'smart',
      comment: '?',
      text: 'First and second',
      source: { kind: 'message', messageId: 'm', role: 'assistant' },
      before: 'Earlier. ',
      after: '. Later.',
    };
    const msg = { id: 'm', role: 'assistant', text: 'Earlier. **First** and second. Later.' };
    expect(await annotationReader({ bookHash: 'book' }, [msg])(note)).toEqual({
      before: 'Earlier. ',
      after: '. Later.',
    });
    expect(await annotationReader({ bookHash: 'book' }, [])(note)).toBeNull();
    document.body.replaceChildren();
  });
  it('binds five comments to their own immutable snapshots with an empty main prompt', () => {
    const notes = Array.from({ length: 5 }, (_, i) => ({
      ...sample(),
      text: 'EXACT-' + i,
      comment: 'QUESTION-' + i,
    }));
    document.body.replaceChildren();
    const turn = annotationTurn('', JSON.parse(JSON.stringify(notes)), false);
    for (const [i, note] of notes.entries()) {
      expect(turn.content.indexOf(note.text)).toBeGreaterThan(0);
      expect(turn.content.indexOf(note.comment)).toBeGreaterThan(turn.content.indexOf(note.text));
      if (i)
        expect(turn.content.indexOf(note.text)).toBeGreaterThan(
          turn.content.indexOf(notes[i - 1]!.comment),
        );
    }
  });
  it('restricts expansion to attached quotes and respects spoiler limits', async () => {
    const note = sample();
    const read = async () => ({ before: 'EARLIER', after: 'SPOILER' });
    const turn = annotationTurn('?', [note], true, read);
    expect(turn.content).not.toContain('南门');
    expect(await turn.expand(1)).toContain('EARLIER');
    expect(await turn.expand(1)).not.toContain('SPOILER');
    expect(await turn.expand(2)).not.toContain('EARLIER');
    const narrow: ChatAnnotation = { ...note, scope: 'selection' };
    const only = annotationTurn('?', [narrow], false, read);
    expect(only.content).not.toContain('白色');
    expect(await only.expand(1)).not.toContain('EARLIER');
  });
});

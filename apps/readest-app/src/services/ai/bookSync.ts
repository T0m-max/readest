import { z } from 'zod';
import { annotationSchema } from './chatAnnotations';
import type { BookDataDestination } from '@/services/sync/bookData/types';
import { aiStore } from './storage/aiStore';
import type { AIConversation, BookIndexMeta, TextChunk } from './types';

const folder = 'ai';
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const timestamp = z.int().nonnegative();
const id = z.string().regex(/^[a-zA-Z0-9-]{1,100}$/);
const title = z.object({
  bookHash: z.string(),
  id,
  title: z.string(),
  createdAt: timestamp,
  titleUpdatedAt: timestamp,
});
const message = z.object({
  id,
  conversationId: id,
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  annotations: z.array(annotationSchema).optional(),
  sourceId: z.string().optional(),
  createdAt: timestamp,
});
const header = z.object({
  meta: z.object({
    bookHash: z.string(),
    bookTitle: z.string(),
    authorName: z.string(),
    totalSections: timestamp,
    totalChunks: z.int().positive(),
    embeddingModel: z.string(),
    lastUpdated: timestamp,
  }),
  width: z.int().positive().max(65536),
  chunks: z.array(
    z.object({
      id: z.string(),
      sectionIndex: timestamp,
      chapterTitle: z.string(),
      text: z.string(),
      pageNumber: z.number(),
    }),
  ),
});

async function digest(bytes: ArrayBuffer) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('');
}

// A length-prefixed JSON header followed by little-endian float32 vectors.
// No API settings or serialized search engine state are exchanged.
function encodeIndex(meta: BookIndexMeta, chunks: TextChunk[]) {
  const width = chunks[0]?.embedding?.length;
  if (
    !width ||
    chunks.length !== meta.totalChunks ||
    chunks.some((c) => c.bookHash !== meta.bookHash || c.embedding?.length !== width)
  )
    return;
  const json = encoder.encode(JSON.stringify(header.parse({ meta, width, chunks })));
  const data = new ArrayBuffer(4 + json.length + 4 * chunks.length * width);
  const view = new DataView(data);
  view.setUint32(0, json.length, true);
  new Uint8Array(data, 4).set(json);
  let offset = 4 + json.length;
  for (const c of chunks)
    for (const n of c.embedding!) {
      if (!Number.isFinite(Math.fround(n))) return;
      view.setFloat32(offset, n, true);
      offset += 4;
    }
  return data;
}

function decodeIndex(data: ArrayBuffer, bookHash: string, model: string, version: number) {
  const view = new DataView(data);
  const length = view.getUint32(0, true);
  const { meta, width, chunks } = header.parse(
    JSON.parse(decoder.decode(new Uint8Array(data, 4, length))),
  );
  let offset = 4 + length;
  if (
    meta.bookHash !== bookHash ||
    meta.embeddingModel !== model ||
    meta.lastUpdated !== version ||
    meta.totalChunks !== chunks.length ||
    offset + chunks.length * width * 4 !== data.byteLength
  )
    return;
  const ids = new Set<string>();
  const restored: TextChunk[] = [];
  for (const c of chunks) {
    if (!c.id.startsWith(bookHash + '-' + c.sectionIndex + '-') || ids.has(c.id)) return;
    ids.add(c.id);
    const embedding: number[] = [];
    for (let i = 0; i < width; i++) {
      const value = view.getFloat32(offset, true);
      if (!Number.isFinite(value)) return;
      embedding.push(value);
      offset += 4;
    }
    restored.push({ ...c, bookHash, embedding });
  }
  return { meta, chunks: restored };
}

async function syncIndex(
  book: string,
  model: string,
  dest: BookDataDestination,
  files: Set<string>,
  signal?: AbortSignal,
) {
  const prefix = 'index.1.' + (await digest(encoder.encode(model).buffer)) + '.';
  const candidates = Array.from(files)
    .filter(
      (name) =>
        name.startsWith(prefix) && /^\d{1,16}\.[a-f0-9]{64}\.bin$/.test(name.slice(prefix.length)),
    )
    .sort((a, b) => parseInt(b.slice(prefix.length)) - parseInt(a.slice(prefix.length)));
  const meta = await aiStore.getMeta(book);
  const latest = candidates.length ? parseInt(candidates[0]!.slice(prefix.length)) : -1;
  if (meta && (meta.embeddingModel !== model || latest === meta.lastUpdated)) return;
  if (meta && latest < meta.lastUpdated) {
    const data = encodeIndex(meta, await aiStore.getChunks(book));
    if (!data) return;
    const name = prefix + meta.lastUpdated + '.' + (await digest(data)) + '.bin';
    signal?.throwIfAborted();
    await dest.write(book, folder, name, data, 'application/octet-stream');
    return;
  }
  for (const name of candidates) {
    const version = parseInt(name.slice(prefix.length));
    if (meta && version <= meta.lastUpdated) return;
    const data = await dest.read(book, folder, name);
    if (!data || !name.endsWith('.' + (await digest(data)) + '.bin')) continue;
    const result = decodeIndex(data, book, model, version);
    if (!result) continue;
    if ((await aiStore.getMeta(book))?.lastUpdated !== meta?.lastUpdated) return;
    signal?.throwIfAborted();
    await aiStore.saveBM25Index(book, result.chunks, result.meta);
    return;
  }
}

// Immutable message files let two devices append to the same conversation.
// Title edits have a separate clock. A deletion marker wins over all revisions.
const titleTime = (chat: AIConversation) => chat.titleUpdatedAt ?? chat.createdAt;
async function syncChats(
  book: string,
  dest: BookDataDestination,
  files: Set<string>,
  signal?: AbortSignal,
) {
  const local = new Map((await aiStore.getConversations(book, true)).map((c) => [c.id, c]));
  const threads = new Map<string, { removed: boolean; version: number; messages: Set<string> }>();
  const thread = (key: string) => {
    let entry = threads.get(key);
    if (!entry) {
      entry = { removed: false, version: -1, messages: new Set() };
      threads.set(key, entry);
    }
    return entry;
  };
  for (const key of local.keys()) thread(key);
  for (const name of files) {
    const [, key, value] = name.split('.');
    if (!key || !id.safeParse(key).success) continue;
    if (name === 'removed.' + key + '.json') thread(key).removed = true;
    if (name === 'title.' + key + '.' + value + '.json' && value && /^\d{1,15}$/.test(value))
      thread(key).version = Math.max(thread(key).version, Number(value));
    if (name === 'msg.' + key + '.' + value + '.json' && value && id.safeParse(value).success)
      thread(key).messages.add(value);
  }
  const read = async (name: string) => {
    const bytes = await dest.read(book, folder, name);
    signal?.throwIfAborted();
    if (!bytes || bytes.byteLength > 16 * 1024 * 1024) return;
    try {
      return JSON.parse(decoder.decode(bytes)) as unknown;
    } catch {
      return;
    }
  };
  const write = async (name: string, row: unknown) => {
    signal?.throwIfAborted();
    await dest.write(
      book,
      folder,
      name,
      encoder.encode(JSON.stringify(row)).buffer,
      'application/json',
    );
  };
  let changed = false;
  for (const [key, remote] of threads) {
    signal?.throwIfAborted();
    let chat = local.get(key);
    if (remote.removed || chat?.deleted) {
      if (!remote.removed) await write('removed.' + key + '.json', { id: key, bookHash: book });
      else if (!chat?.deleted) {
        if (!chat && !remote.messages.size && remote.version < 0) continue;
        const marker = z
          .object({ id: z.literal(key), bookHash: z.literal(book) })
          .safeParse(await read('removed.' + key + '.json'));
        if (!marker.success) continue;
        if (chat) {
          await aiStore.deleteConversation(key, book);
          changed = true;
        }
      }
      if (dest.remove) {
        for (const file of files) {
          if (
            (file.startsWith('title.' + key + '.') || file.startsWith('msg.' + key + '.')) &&
            /^[a-zA-Z0-9-]+\.[a-zA-Z0-9-]+\.[a-zA-Z0-9-]+\.json$/.test(file)
          ) {
            signal?.throwIfAborted();
            await dest.remove(book, folder, file);
          }
        }
      }
      continue;
    }
    const titleName = (version: number) => 'title.' + key + '.' + version + '.json';
    if (remote.version > (chat ? titleTime(chat) : -1)) {
      const incoming = title.safeParse(await read(titleName(remote.version)));
      if (
        !incoming.success ||
        incoming.data.bookHash !== book ||
        incoming.data.id !== key ||
        incoming.data.titleUpdatedAt !== remote.version
      )
        continue;
      chat = { ...incoming.data, updatedAt: Math.max(chat?.updatedAt ?? 0, remote.version) };
      if (!(await aiStore.saveConversation(chat))) continue;
      changed = true;
    }
    if (!chat) continue;
    if (titleTime(chat) > remote.version)
      await write(
        titleName(titleTime(chat)),
        title.parse({ ...chat, titleUpdatedAt: titleTime(chat) }),
      );
    const rows = await aiStore.getMessages(key);
    const known = new Set(rows.map((m) => m.id));
    const messageName = (mid: string) => 'msg.' + key + '.' + mid + '.json';
    let updatedAt = chat.updatedAt;
    for (const mid of remote.messages) {
      if (known.has(mid)) continue;
      const incoming = message.safeParse(await read(messageName(mid)));
      if (!incoming.success || incoming.data.conversationId !== key || incoming.data.id !== mid)
        continue;
      await aiStore.saveMessage(incoming.data, book);
      updatedAt = Math.max(updatedAt, incoming.data.createdAt);
      changed = true;
    }
    if (updatedAt > chat.updatedAt) await aiStore.saveConversation({ ...chat, updatedAt });
    for (const row of rows) {
      if (!remote.messages.has(row.id)) await write(messageName(row.id), message.parse(row));
    }
  }
  return changed;
}

export async function syncAIData(
  book: string,
  model: string,
  dest: BookDataDestination,
  signal?: AbortSignal,
) {
  const files = await dest.list(book, folder);
  if (!files) return false;
  const [index, chats] = await Promise.allSettled([
    syncIndex(book, model, dest, files, signal),
    syncChats(book, dest, files, signal),
  ]);
  if (!signal?.aborted && (index.status === 'rejected' || chats.status === 'rejected'))
    console.warn('AI book data sync incomplete');
  return chats.status === 'fulfilled' && chats.value;
}

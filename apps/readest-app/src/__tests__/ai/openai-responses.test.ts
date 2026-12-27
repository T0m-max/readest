// @vitest-environment node
import { annotationTurn } from '@/services/ai/chatAnnotations';
import { generateText, stepCountIs, tool } from 'ai';
import { z } from 'zod';
import { beforeEach, expect, test, vi } from 'vitest';
import { DEFAULT_AI_SETTINGS } from '@/services/ai/constants';
import { getAIProvider } from '@/services/ai/providers';
import { createTauriAdapter } from '@/services/ai/adapters/TauriChatAdapter';
import { ReedySourceStore } from '@/services/ai/adapters/reedySourceStore';
import { WebCitations } from '@/services/ai/webSearch';
import { createReedyModels } from '@/services/reedy/models/registry';
import { generateChatText } from '@/services/translators/custom/openaiCompatible';
import { findCustomTranslator } from '@/store/customTranslatorStore';

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('@/services/ai/utils/httpFetch', () => ({ getAIFetch: () => send }));
vi.mock('@/store/customTranslatorStore', () => ({ findCustomTranslator: vi.fn() }));

const translator = {
  id: 'translator',
  name: 'OpenAI',
  type: 'openai-compatible' as const,
  apiKey: 'test',
  baseUrl: 'https://api.openai.com/v1/',
  model: 'gpt-6.2-sol',
  addedAt: 1,
  updatedAt: 1,
};
const settings = {
  ...DEFAULT_AI_SETTINGS,
  provider: 'openrouter' as const,
  openrouterTranslatorId: translator.id,
};
const request = (i = 0) => JSON.parse(send.mock.calls[i]![1].body);
const respond = (...output: unknown[]) =>
  Response.json({
    id: 'resp_1',
    created_at: 1,
    model: translator.model,
    status: 'completed',
    output,
    usage: { input_tokens: 12, output_tokens: 4, total_tokens: 16 },
  });
const message = {
  type: 'message',
  role: 'assistant',
  id: 'msg_1',
  content: [{ type: 'output_text', text: 'Answer', annotations: [] }],
};

beforeEach(() => {
  send.mockReset();
  vi.mocked(findCustomTranslator).mockReturnValue(translator);
});

test('keeps the original claim and ignores unsafe or malformed citation links', () => {
  const citations = new WebCitations();
  citations.observe({ type: 'text-start', id: 'm' });
  citations.observe({ type: 'text-delta', id: 'm', text: '明代。' });
  const annotations = [
    { type: 'url_citation', start_index: 0, end_index: 2, url: 'https://example.org/a(b)' },
    { type: 'url_citation', start_index: 90, end_index: 98, url: 'javascript:alert(1)' },
    { type: 'url_citation', start_index: 4, end_index: 24, url: 'not-a-url' },
  ];
  expect(
    citations.observe({ type: 'text-end', id: 'm', providerMetadata: { openai: { annotations } } }),
  ).toEqual({
    text: '明代 [example.org](https://example.org/a%28b%29)。',
    replace: 3,
  });
});

test('forces a native web search only on request and renders its inline citation beside the claim', async () => {
  const text = '书外资料【网页】。后文';
  const annotation = {
    type: 'url_citation',
    title: 'Source',
    url: 'https://example.org/p',
    start_index: 4,
    end_index: 8,
  };
  const item = {
    ...message,
    status: 'completed',
    content: [{ type: 'output_text', text, annotations: [annotation] }],
  };
  const search = {
    type: 'web_search_call',
    id: 'ws_1',
    status: 'completed',
    action: { type: 'search', query: '徐爱' },
  };
  const stream =
    [
      {
        type: 'response.created',
        response: {
          id: 'resp_1',
          created_at: 1,
          model: translator.model,
          status: 'in_progress',
          output: [],
        },
      },
      {
        type: 'response.output_item.added',
        output_index: 0,
        item: { ...search, status: 'in_progress' },
      },
      { type: 'response.output_item.done', output_index: 0, item: search },
      {
        type: 'response.output_item.added',
        output_index: 1,
        item: { ...item, status: 'in_progress', content: [] },
      },
      {
        type: 'response.output_text.delta',
        item_id: 'msg_1',
        content_index: 0,
        output_index: 1,
        delta: text,
      },
      {
        type: 'response.output_text.annotation.added',
        item_id: 'msg_1',
        content_index: 0,
        output_index: 1,
        annotation_index: 0,
        annotation,
      },
      { type: 'response.output_item.done', output_index: 1, item },
      {
        type: 'response.completed',
        response: {
          id: 'resp_1',
          created_at: 1,
          model: translator.model,
          status: 'completed',
          output: [search, item],
          usage: { input_tokens: 9, output_tokens: 9, total_tokens: 18 },
        },
      },
    ]
      .map((event) => 'data: ' + JSON.stringify(event) + '\n\n')
      .join('') + 'data: [DONE]\n\n';
  const adapter = createTauriAdapter(() => ({
    settings,
    bookHash: 'b',
    bookTitle: '传习录',
    authorName: '王阳明',
    currentPage: 5,
    backend: {
      kind: 'legacy-idb',
      isIndexed: async () => false,
      indexBook: vi.fn(),
      clearBook: vi.fn(),
    },
    sourceStore: new ReedySourceStore(),
  }));
  for (const webSearch of [true, false]) {
    send.mockResolvedValueOnce(
      new Response(stream, { headers: { 'content-type': 'text/event-stream' } }),
    );
    const updates: unknown[] = [];
    for await (const result of adapter.run({
      messages: [
        {
          role: 'user',
          content: [{ type: 'text', text: '上网查徐爱生平' }],
          metadata: { custom: { webSearch } },
        },
      ],
    } as never) as AsyncIterable<unknown>)
      updates.push(result);
    const body = request(webSearch ? 0 : 1);
    expect(body.tools).toContainEqual(expect.objectContaining({ type: 'web_search' }));
    expect(body.tool_choice).toEqual(webSearch ? { type: 'web_search' } : 'auto');
    expect(body.store).toBe(false);
    expect(JSON.stringify(body.input)).not.toContain('ONLY the provided passages');
    expect(updates.at(-1)).toMatchObject({
      content: [
        { type: 'text', text: expect.stringMatching(/书外资料.*example\.org\/p\).*。后文/) },
      ],
    });
  }
});

test('sends numbered comments and replays only the requested source in a Responses tool round trip', async () => {
  const turn = annotationTurn(
    'Compare',
    ['First', 'Second'].map((text, i) => ({
      id: String(i),
      text,
      comment: 'Check ' + text,
      before: '',
      after: '',
      scope: 'smart',
      source: { kind: 'message', role: 'assistant', messageId: 'm' + i },
    })),
    false,
    async (n) => ({ before: 'SECRET-' + n.id, after: '' }),
  );
  send
    .mockResolvedValueOnce(
      respond({
        type: 'function_call',
        id: 'fc_quote',
        call_id: 'call_quote',
        name: 'readAnnotation',
        arguments: JSON.stringify({ number: 2, query: '' }),
      }),
    )
    .mockResolvedValueOnce(respond(message));
  const result = await generateText({
    model: createReedyModels(settings).chat.getLanguageModel(),
    system: turn.instruction,
    prompt: turn.content,
    tools: turn.tools,
    stopWhen: stepCountIs(2),
  });
  expect(result.text).toBe('Answer');
  expect(request().tools).toEqual([
    expect.objectContaining({
      name: 'readAnnotation',
      parameters: expect.objectContaining({ required: ['number', 'query'] }),
    }),
  ]);
  expect(JSON.stringify(request().input)).toContain('Check Second');
  expect(JSON.stringify(request().input)).not.toContain('SECRET-');
  expect(request(1).input).toContainEqual(
    expect.objectContaining({
      type: 'function_call_output',
      call_id: 'call_quote',
      output: expect.stringContaining('SECRET-1'),
    }),
  );
  expect(JSON.stringify(request(1).input)).not.toContain('SECRET-0');
});

test('Reedy uses the selected GPT and replays reasoning and tool results without stored responses', async () => {
  const { chat } = createReedyModels(settings);
  expect(chat.id).toBe(translator.model);
  expect(chat.supportsTools).toBe(true);
  send
    .mockResolvedValueOnce(
      respond(
        { type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'opaque' },
        {
          type: 'function_call',
          id: 'fc_1',
          call_id: 'call_1',
          name: 'lookupPassage',
          arguments: '{"query":"book"}',
        },
      ),
    )
    .mockResolvedValueOnce(respond(message));
  const result = await generateText({
    model: chat.getLanguageModel(),
    prompt: 'Look up book',
    stopWhen: stepCountIs(2),
    tools: {
      lookupPassage: tool({
        inputSchema: z.object({ query: z.string() }),
        execute: async () => 'passage',
      }),
    },
  });
  expect(result.text).toBe('Answer');
  expect(send.mock.calls[0]![0]).toBe('https://api.openai.com/v1/responses');
  expect(request()).toMatchObject({
    model: translator.model,
    store: false,
    include: ['reasoning.encrypted_content'],
  });
  expect(request(1).input).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ type: 'reasoning', encrypted_content: 'opaque' }),
      expect.objectContaining({
        type: 'function_call_output',
        call_id: 'call_1',
        output: 'passage',
      }),
    ]),
  );
});

test.each([
  'gpt-6.3-astra',
  'gpt-6.2-sol',
])('uses native JSON and token limits for %s in X-Ray', async (model) => {
  send.mockResolvedValueOnce(respond(message));
  const text = await generateChatText(
    { ...translator, model, temperature: 0.2, thinking: 'off' },
    {
      system: 'Return JSON',
      prompt: 'Find names',
      maxRetries: 0,
      maxOutputTokens: 2048,
      json: true,
      abortSignal: new AbortController().signal,
    },
  );
  expect(text).toBe('Answer');
  expect(send.mock.calls[0]![0]).toBe('https://api.openai.com/v1/responses');
  expect(request()).toMatchObject({
    model,
    store: false,
    max_output_tokens: 2048,
    reasoning: { effort: 'low' },
    text: { format: { type: 'json_object' } },
  });
  for (const key of ['temperature', 'max_tokens', 'response_format', 'reasoning_effort'])
    expect(request()).not.toHaveProperty(key);
});

test('streams the accumulated dictionary answer', async () => {
  const events = [
    { type: 'response.output_item.added', output_index: 0, item: message },
    { type: 'response.output_text.delta', item_id: 'msg_1', delta: 'An' },
    { type: 'response.output_text.delta', item_id: 'msg_1', delta: 'swer' },
    { type: 'response.output_item.done', output_index: 0, item: message },
    { type: 'response.completed', response: {} },
  ];
  send.mockResolvedValueOnce(
    new Response(events.map((event) => 'data: ' + JSON.stringify(event) + '\n\n').join(''), {
      headers: { 'Content-Type': 'text/event-stream' },
    }),
  );
  const onText = vi.fn();
  await generateChatText(translator, {
    system: 'Define',
    prompt: 'book',
    onText,
    maxRetries: 0,
    abortSignal: new AbortController().signal,
  });
  expect(onText.mock.calls).toEqual([['An'], ['Answer']]);
  expect(request()).toMatchObject({ stream: true, store: false });
});

test('keeps compatible endpoints on chat completions even for a GPT model name', async () => {
  const baseUrl = 'https://api.openai.com.example.org/v1';
  const provider = getAIProvider({
    ...settings,
    openrouterTranslatorId: undefined,
    openrouterApiKey: 'test',
    openrouterBaseUrl: baseUrl,
    openrouterModel: translator.model,
  });
  send.mockResolvedValueOnce(
    Response.json({
      choices: [{ message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }],
    }),
  );
  await generateText({ model: provider.getModel(), prompt: 'Hello' });
  expect(send.mock.calls[0]![0]).toBe(baseUrl + '/chat/completions');
});

test('direct OpenAI configuration defaults to a native embedding id and accepts custom GPT ids', () => {
  const provider = getAIProvider({
    ...settings,
    openrouterTranslatorId: undefined,
    openrouterBaseUrl: translator.baseUrl,
    openrouterApiKey: 'test',
    openrouterModel: 'gpt-6.3-astra',
  });
  expect(provider.getEmbeddingModel()).toMatchObject({ modelId: 'text-embedding-3-small' });
  expect(provider.getModel()).toMatchObject({
    modelId: 'gpt-6.3-astra',
    provider: 'openai.responses',
  });
});

test('keeps thinking disabled on GPT-5.4 when translating', async () => {
  send.mockResolvedValueOnce(respond(message));
  await generateChatText(
    { ...translator, model: 'gpt-5.4', thinking: 'off' },
    {
      system: 'Translate',
      prompt: 'Hello',
      maxRetries: 0,
      abortSignal: new AbortController().signal,
    },
  );
  expect(request().reasoning.effort).toBe('none');
});

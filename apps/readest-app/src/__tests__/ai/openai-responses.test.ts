// @vitest-environment node
import { annotationTurn } from '@/services/ai/chatAnnotations';
import { generateText, stepCountIs, tool } from 'ai';
import { z } from 'zod';
import { beforeEach, expect, test, vi } from 'vitest';
import { DEFAULT_AI_SETTINGS } from '@/services/ai/constants';
import { getAIProvider } from '@/services/ai/providers';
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

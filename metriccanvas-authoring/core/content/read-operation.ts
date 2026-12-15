import { existsSync, readFileSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';
import { Ajv } from 'ajv';

export const PROFILE_CONTENT_ERROR_CODES = [
  'CONTENT_KEY_NOT_FOUND',
  'CONTENT_PATH_INVALID',
  'CONTENT_TOPIC_NOT_FOUND',
  'QUERY_ARGUMENTS_INVALID',
] as const;

const INPUT_SCHEMA = {
  type: 'object',
  required: ['topic'],
  additionalProperties: false,
  properties: {
    topic: { type: 'string' },
    key: { type: 'string' },
    options: { type: 'object' },
  },
} as const;

const OUTPUT_SCHEMA = {
  oneOf: [
    {
      type: 'object',
      additionalProperties: false,
      required: ['topic', 'key', 'truncated', 'topics'],
      properties: {
        topic: { const: 'index' },
        key: { type: 'string' },
        truncated: { type: 'boolean' },
        topics: {
          type: 'object',
          additionalProperties: {
            type: 'object',
            additionalProperties: { type: 'string' },
          },
        },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['topic', 'keys', 'truncated'],
      properties: {
        topic: { type: 'string' },
        keys: { type: 'array', items: { type: 'string' } },
        truncated: { type: 'boolean' },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['topic', 'key', 'path', 'truncated', 'content'],
      properties: {
        topic: { type: 'string' },
        key: { type: 'string', minLength: 1 },
        path: { type: 'string', minLength: 1 },
        truncated: { type: 'boolean' },
        content: { type: 'string' },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['topic', 'key', 'path', 'truncated', 'json'],
      properties: {
        topic: { type: 'string' },
        key: { type: 'string', minLength: 1 },
        path: { type: 'string', minLength: 1 },
        truncated: { type: 'boolean' },
        json: {},
      },
    },
  ],
} as const;

export const CONTENT_OPERATIONS = {
  'content.read': {
    inputSchema: INPUT_SCHEMA,
    outputSchema: OUTPUT_SCHEMA,
    errorCodes: [...PROFILE_CONTENT_ERROR_CODES],
    sideEffects: 'none' as const,
  },
};

export const CONTENT_SELF_TESTS = [
  {
    operation: 'content.read',
    input: { topic: 'index', key: 'knowledge' },
    expectedStatus: 'ok' as const,
  },
];

const ajv = new Ajv({ allErrors: true, strict: false });
const validateInput = ajv.compile(INPUT_SCHEMA);

export interface ContentOperationResult {
  status: 'ok' | 'partial' | 'error';
  data: Record<string, unknown>;
  diagnostics: Array<Record<string, unknown>>;
}

function errorResult(
  code: string,
  path: string,
  message: string,
  extra?: Record<string, unknown>,
): ContentOperationResult {
  return { status: 'error', data: {}, diagnostics: [{ code, path, message, ...extra }] };
}

function isInsideRoot(target: string, root: string): boolean {
  const rel = relative(root, target);
  return Boolean(rel) && !rel.startsWith('..') && !rel.includes('..\\') && !rel.includes('../');
}

function readTopicEntry(
  contentRoot: string,
  topic: string,
  key: string,
  entries: Record<string, string>,
): ContentOperationResult {
  const availableKeys = Object.keys(entries).sort();
  if (!key || (key === 'index' && !(key in entries))) {
    return {
      status: 'ok',
      data: { topic, keys: availableKeys, truncated: false },
      diagnostics: [],
    };
  }
  const relPath = entries[key];
  if (!relPath) {
    return errorResult(
      'CONTENT_KEY_NOT_FOUND',
      '/key',
      `Unknown key '${key}' in topic '${topic}'. Available keys: ${availableKeys.join(', ')}`,
      { availableKeys },
    );
  }
  const resolvedRoot = resolve(contentRoot);
  const target = resolve(resolvedRoot, relPath);
  if (!isInsideRoot(target, resolvedRoot) || !existsSync(target)) {
    return errorResult('CONTENT_PATH_INVALID', '/key', `Invalid content path: ${relPath}`);
  }
  const text = readFileSync(target, 'utf8');
  const isJson = extname(target) === '.json';
  const data: Record<string, unknown> = {
    topic,
    key,
    path: relPath,
    truncated: false,
    ...(isJson ? { json: JSON.parse(text) as unknown } : { content: text }),
  };
  return { status: 'ok', data, diagnostics: [] };
}

export function runContentReadOperation(contentRoot: string, input: unknown): ContentOperationResult {
  if (!validateInput(input)) {
    const diagnostics = (validateInput.errors ?? []).map((err): { code: string; path: string; message: string } => ({
      code: 'QUERY_ARGUMENTS_INVALID',
      path: err.instancePath || '/',
      message: err.message ?? 'Invalid content.read arguments',
    }));
    return { status: 'error', data: {}, diagnostics };
  }
  const { topic, key = '' } = input as { topic: string; key?: string };
  const index = JSON.parse(readFileSync(join(contentRoot, 'index.json'), 'utf8')) as Record<
    string,
    Record<string, string>
  >;
  if (topic === 'index') {
    const topics = key && key in index ? { [key]: index[key] } : index;
    return {
      status: 'ok',
      data: { topic: 'index', key, truncated: false, topics },
      diagnostics: [],
    };
  }
  const entries = index[topic];
  if (!entries) {
    return errorResult('CONTENT_TOPIC_NOT_FOUND', '/topic', `Unknown content topic: ${topic}`);
  }
  return readTopicEntry(contentRoot, topic, key, entries);
}

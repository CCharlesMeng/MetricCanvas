import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';

type Json = Record<string, any>;
export interface KnowledgeSchema extends Record<string, unknown> {
  $ref?: string;
  const?: unknown;
  enum?: unknown[];
  required?: string[];
  definitions?: Record<string, KnowledgeSchema>;
  properties?: Record<string, KnowledgeSchema>;
  patternProperties?: Record<string, KnowledgeSchema>;
  anyOf?: KnowledgeSchema[];
  oneOf?: KnowledgeSchema[];
  allOf?: KnowledgeSchema[];
  items?: KnowledgeSchema | KnowledgeSchema[];
}
export interface KnowledgeTopic {
  module: string;
  title: string;
  roots: string[];
  sections: number[];
  dependencies: string[];
}
export interface AuthoringKnowledge {
  schemaVersion: string;
  schema: Json;
  topics: Record<string, KnowledgeTopic>;
  modules: Record<
    string,
    { file: string; title: string; semantics: string[]; examples: string[]; rules: unknown[] }
  >;
  nodes: Array<{
    pointer: string;
    path: string;
    module: string;
    required: string;
    note?: string;
    enums?: Record<string, string>;
  }>;
}
export function digest(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export function encodeKnowledge(model: AuthoringKnowledge): string {
  const compressed = gzipSync(JSON.stringify(model));
  // RFC 1952 OS=unknown keeps artifact hashes independent of the generator's OS.
  compressed[9] = 255;
  return `${JSON.stringify({ encoding: 'gzip-base64', data: compressed.toString('base64') })}\n`;
}

// The generated knowledge model currently takes 0.58 MB encoded and 2.3 MB as JSON.
const MAX_KNOWLEDGE_ENVELOPE_BYTES = 2_000_000;

export function decodeKnowledge(content: string): AuthoringKnowledge {
  if (Buffer.byteLength(content) > MAX_KNOWLEDGE_ENVELOPE_BYTES) {
    throw new Error('Knowledge envelope too large');
  }
  const envelope: {encoding?: unknown; data?: unknown} = JSON.parse(content);
  if (envelope.encoding !== 'gzip-base64' || typeof envelope.data !== 'string') {
    throw new Error('Invalid knowledge encoding');
  }
  return JSON.parse(
    gunzipSync(Buffer.from(envelope.data, 'base64'), { maxOutputLength: 8_000_000 }).toString('utf8'),
  ) as AuthoringKnowledge;
}

function atPointer(document: KnowledgeSchema, pointer: string): KnowledgeSchema {
  if (pointer === '#') {
    return document;
  }
  let node: unknown = document;
  for (const part of pointer.slice(2).split('/')) {
    const key = part.replaceAll('~1', '/').replaceAll('~0', '~');
    if (!node || typeof node !== 'object' || !Object.hasOwn(node, key)) {
      throw new TypeError(`Unknown schema pointer: ${pointer}`);
    }
    node = (node as Record<string, unknown>)[key];
  }
  if (!node || typeof node !== 'object') {
    throw new TypeError(`Not a schema object: ${pointer}`);
  }
  return node as KnowledgeSchema;
}

export function topicClosure(model: AuthoringKnowledge, ids: string[]): string[] {
  const result = new Set<string>();
  const visiting = new Set<string>();
  function visit(id: string): void {
    if (result.has(id)) {
      return;
    }
    const topic = Object.hasOwn(model.topics, id) ? model.topics[id] : undefined;
    if (!topic) {
      throw new Error(`Unknown topic: ${id}`);
    }
    if (visiting.has(id)) {
      throw new Error(`Cyclic knowledge dependency: ${id}`);
    }
    visiting.add(id);
    topic.dependencies.forEach(visit);
    visiting.delete(id);
    result.add(id);
  }
  ids.forEach(visit);
  return [...result];
}

/** Node facts retain ancestor branch conditions, while child/ref nodes stay explicit
 * references. The output never pretends to be a standalone JSON Schema. */
export function knowledgeSelection(
  model: AuthoringKnowledge,
  ids: string[],
  pointers: string[] = [],
): unknown {
  const topics = topicClosure(model, ids);
  for (const pointer of pointers) {
    if (!model.nodes.some((node): boolean => node.pointer === pointer)) {
      throw new Error(`Unknown schema pointer: ${pointer}`);
    }
  }
  const roots = [...new Set([...topics.flatMap((id): string[] => model.topics[id].roots), ...pointers])];
  const selected = model.nodes.filter((node): boolean =>
    roots.some((root): boolean => node.pointer === root || root.startsWith(`${node.pointer}/`)),
  );
  const compact = selected.map((node): AuthoringKnowledge['nodes'][number] & { facts: Record<string, unknown> } => {
    const schema = atPointer(model.schema, node.pointer);
    const facts = Object.fromEntries(
      Object.entries(schema).filter(
        ([key]): boolean =>
          ![
            'properties',
            'items',
            'anyOf',
            'oneOf',
            'allOf',
            'definitions',
            '$defs',
            'patternProperties',
            'additionalProperties',
          ].includes(key),
      ),
    );
    for (const key of ['properties', 'patternProperties'] as const) {
      if (schema[key]) {
        facts[key] = Object.fromEntries(
          Object.keys(schema[key]).map((name): [string, string] => [
            name,
            `${node.pointer}/${key}/${name.replaceAll('~', '~0').replaceAll('/', '~1')}`,
          ]),
        );
      }
    }
    if ('additionalProperties' in schema) {
      facts.additionalProperties =
        typeof schema.additionalProperties === 'boolean'
          ? schema.additionalProperties
          : `${node.pointer}/additionalProperties`;
    }
    for (const key of ['anyOf', 'oneOf', 'allOf'] as const) {
      if (schema[key]) {
        facts[key] = schema[key].map((_: unknown, i: number): string => `${node.pointer}/${key}/${i}`);
      }
    }
    if (schema.items) {
      facts.items = `${node.pointer}/items`;
    }
    return { ...node, facts };
  });
  const modules = [
    ...new Set([
      ...topics.map((id): string => model.topics[id].module),
      ...selected.filter((node): boolean => pointers.includes(node.pointer)).map((node): string => node.module),
    ]),
  ];
  return {
    schemaVersion: model.schemaVersion,
    scope: 'partial; follow references or validate the complete document',
    topics,
    semantics: modules.map((id): { module: string; reference: string; blocks: string[]; rules: unknown[]; examples: string[] } => ({
      module: id,
      reference: model.modules[id].file,
      blocks: [
        ...new Set([
          0,
          ...topics
            .filter((t): boolean => model.topics[t].module === id)
            .flatMap((t): number[] => model.topics[t].sections),
        ]),
      ].map((i): string => model.modules[id].semantics[i]),
      rules: model.modules[id].rules,
      examples: model.modules[id].examples,
    })),
    nodes: compact,
    unresolvedRefs: [
      ...new Set(
        compact
          .map((n): unknown => n.facts.$ref)
          .filter(
            (ref): ref is string =>
              typeof ref === 'string' && !selected.some((n): boolean => n.pointer === ref),
          ),
      ),
    ].map((pointer): { pointer: string; module: string | undefined } => ({
      pointer,
      module: model.nodes.find((n): boolean => n.pointer === pointer)?.module,
    })),
  };
}

/** Value projection is deliberately separate from discovery and binding resolution. */
import { materializePageDocument } from '../../../packages/page/src/normalize/materialize';
import type { DataReadOptions } from './data-read';
import { encode, pointerValue } from './data-read-location';
type Json = Record<string, unknown>;
const bytes = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length;
const own = (value: unknown): Json =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};

type ConfigContext = 'config' | 'source' | 'query';
function sourceDescriptor(value: unknown): boolean {
  const object = own(value);
  return (
    (typeof object.type === 'string' && ['inline', 'query', 'pagedJoin', 'pagedUnion'].includes(object.type)) ||
    Array.isArray(object.rows) ||
    Object.hasOwn(own(object.query), 'body')
  );
}
function childContext(parent: ConfigContext, key: string, value: unknown): ConfigContext {
  if (key === 'source' && sourceDescriptor(value)) {
    return 'source';
  }
  return parent === 'source' && key === 'query' ? 'query' : 'config';
}
function omittedKey(key: string, context: ConfigContext): boolean {
  if (context === 'source') {
    return key === 'rows' || key === 'initial';
  }
  return context === 'query' && (key === 'body' || key === 'initial');
}
function configValue(
  value: unknown,
  excluded: string[],
  at: string,
  context: ConfigContext,
): unknown {
  if (Array.isArray(value)) {
    return value.map((item: unknown, index): unknown => configValue(item, excluded, `${at}/${index}`, 'config'));
  }
  if (!value || typeof value !== 'object') {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, child]): [string, unknown] => [
      key,
      omittedKey(key, context)
        ? excludedValue(excluded, `${at}/${encode(key)}`)
        : configValue(child, excluded, `${at}/${encode(key)}`, childContext(context, key, child)),
    ]),
  );
}
function excludedValue(excluded: string[], at: string): unknown {
  excluded.push(at);
  return { status: 'excluded-data-payload' };
}
function configPath(page: Json, at: string): ConfigContext {
  const tokens = at
    .split('/')
    .slice(1)
    .map((token): string => token.replaceAll('~1', '/').replaceAll('~0', '~'));
  let value: unknown = page;
  let context: ConfigContext = 'config';
  for (const token of tokens) {
    if (omittedKey(token, context)) {
      throw new TypeError(
        'Data payload positions require explicit samples; source query bodies are not a config facet',
      );
    }
    value = (value as Json)[token];
    context = childContext(context, token, value);
  }
  return context;
}
function shortIdentity(value: unknown): string | undefined {
  return typeof value === 'string' ? [...value].slice(0, 80).join('') : undefined;
}
function directoryIdentity(value: unknown): Json {
  const object = own(value);
  const result = Object.fromEntries(
    ['id', 'title', 'label'].flatMap((key): [] | [[string, string]] => {
      const text = shortIdentity(object[key]);
      return text === undefined ? [] : [[key, text]];
    }),
  );
  const field = shortIdentity(
    typeof object.field === 'string' ? object.field : own(object.field).field,
  );
  return { ...result, ...(field === undefined ? {} : { field }) };
}
function directory(value: unknown, at: string): Json[] {
  return Object.entries(value as Json).map(([key, child]): { at: string; type: string; bytes: number } => ({
    at: `${at}/${encode(key)}`,
    type: Array.isArray(child) ? 'array' : typeof child,
    bytes: bytes(child),
    ...directoryIdentity(child),
  }));
}
function textWindows(text: string): Json[] {
  const points = [...text];
  const result: Json[] = [];
  for (let offset = 0; offset < points.length; offset += 200) {
    result.push({ offset, text: points.slice(offset, offset + 200).join('') });
  }
  return result;
}
export function configReading(page: Json, at: string): Json {
  const raw = pointerValue(page, at);
  const context = configPath(page, at);
  const excluded: string[] = [];
  const value = configValue(raw, excluded, at, context);
  if (bytes(value) <= 1100) {
    return { value, ...(excluded.length > 0 ? { complete: false, excludedPositions: excluded } : {}) };
  }
  if (typeof value === 'string') {
    return { representation: 'text-windows', length: value.length, items: textWindows(value) };
  }
  return { status: 'needs-expand', complete: false, items: directory(value, at) };
}
function schemaNode(schema: Json, ref: string): unknown {
  return ref
    .slice(2)
    .split('/')
    .reduce<unknown>((value, key): unknown => own(value)[key], schema);
}
function keysFor(schema: Json, node: unknown, visited = new Set<string>()): string[] {
  if (!isObjectRecord(node)) {
    return [];
  }
  if (typeof node.$ref === 'string' && node.$ref.length > 0) {
    if (visited.has(node.$ref)) {
      return [];
    }
    visited.add(node.$ref);
    return keysFor(schema, schemaNode(schema, node.$ref), visited);
  }
  const keys = Object.keys(node.properties ?? {});
  for (const branches of [node.anyOf, node.oneOf, node.allOf]) {
    if (Array.isArray(branches)) {
      const variants: unknown[] = branches;
      for (const branch of variants) {
        keys.push(...keysFor(schema, branch, visited));
      }
    }
  }
  return keys;
}
export function contractReading(contract: unknown, schema: Json): Json {
  const keys = new Set([
    ...keysFor(schema, own(schema.definitions).field),
    ...keysFor(schema, own(schema.definitions).queryField),
  ]);
  const result = Object.fromEntries(
    Object.entries(own(contract)).filter(([key]): boolean => keys.has(key) && key !== 'items'),
  );
  if (own(contract).items) {
    result.items = {
      fields: Object.fromEntries(
        Object.entries(own(own(contract).items).fields ?? {}).map(([key, child]): [string, Json] => [
          key,
          contractReading(child, schema),
        ]),
      ),
    };
  }
  return result;
}
function boundedSample(value: unknown): unknown {
  if (value === undefined) {
    return { status: 'missing' };
  }
  if (value === null || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string' && bytes(value) <= 256) {
    return value;
  }
  return {
    status: 'omitted',
    reason: 'Long or structured sample value; full-value sample reading is not supported',
    type: Array.isArray(value) ? 'array' : typeof value,
    bytes: bytes(value),
  };
}
interface DeclaredRows {
  rows: Record<string, unknown>[];
  origin: string;
}

export function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function initialRows(definition: Json, limit: number | undefined): DeclaredRows | undefined {
  const source = own(definition.source);
  const rows: unknown = own(source.initial).rows;
  if (!Array.isArray(rows)) {
    return undefined;
  }
  const selected: unknown[] = rows.slice(0, limit);
  if (source.type === 'pagedJoin' || source.type === 'pagedUnion') {
    // Combined sources already store their final page fields, never the member rows.
    return selected.every(isObjectRecord) ? { rows: selected, origin: 'source-initial' } : undefined;
  }
  if (source.type !== 'query' || !isObjectRecord(definition.fields)) {
    return undefined;
  }
  // Only the requested window and field mappings enter normalization, never the query body.
  const projection = materializePageDocument({
    dataSources: {
      sample: { fields: definition.fields, source: { type: 'query', initial: { rows: selected } } },
    },
  });
  if (projection.errors.length > 0) {
    return undefined;
  }
  const sources = own(own(projection.document).dataSources);
  const sampleSource = own(own(sources.sample).source);
  const mapped = own(sampleSource.initial).rows;
  if (!Array.isArray(mapped) || !mapped.every(isObjectRecord)) {
    return undefined;
  }
  return { rows: mapped, origin: 'source-initial' };
}

function existingRows(definition: Json, limit: number | undefined): DeclaredRows | undefined {
  const source = own(definition.source);
  if (source.type === 'inline' && Array.isArray(source.rows)) {
    return { rows: source.rows, origin: 'declared-inline' };
  }
  if (Array.isArray(source.initial)) {
    return { rows: source.initial, origin: 'source-initial' };
  }
  if (isObjectRecord(source.initial)) {
    return initialRows(definition, limit);
  }
  if (Array.isArray(definition.initial)) {
    return { rows: definition.initial, origin: 'data-source-initial' };
  }
  return undefined;
}
interface SampleRow {
  index: number;
  values: Record<string, unknown>;
}

export function sampleReading(page: Json, options: DataReadOptions): Json {
  const { source, fields } = options;
  if (source === undefined || fields === undefined) {
    throw new TypeError('Reading samples requires --source and --fields');
  }
  const declared = existingRows(own(own(page.dataSources)[source]), options.limit);
  if (!declared) {
    return {
      status: 'not-available',
      complete: false,
      execution: 'not-run',
      reason: 'No declared inline/initial rows; query bodies are never sampled or executed',
    };
  }
  const items = declared.rows.slice(0, options.limit).map((row, index): SampleRow => ({
    index,
    values: Object.fromEntries(
      fields.map((field): [string, unknown] => [
        field,
        boundedSample(Object.hasOwn(row, field) ? row[field] : undefined),
      ]),
    ),
  }));
  const complete = items.every((item): boolean =>
    Object.values(item.values).every((value): boolean => own(value).status !== 'omitted'),
  );
  return {
    source: options.source,
    rowLimit: options.limit,
    origin: declared.origin,
    execution: 'not-run',
    complete,
    items,
  };
}

export function fieldContractItems(
  source: string,
  field: string,
  at: string,
  contract: Json,
): Json[] {
  if (bytes(contract) <= 900) {
    return [{ source, field, at, contract }];
  }
  const text = JSON.stringify(contract);
  return textWindows(text).map((window): { source: string; field: string; at: string; representation: string; length: number } => ({
    source,
    field,
    at,
    representation: 'json-windows',
    length: text.length,
    ...window,
  }));
}

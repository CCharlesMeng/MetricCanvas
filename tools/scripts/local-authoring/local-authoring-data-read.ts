import {
  readPageData,
  type DataReadOptions,
} from '../../../metriccanvas-authoring/core/page/data-read';
import { queryPage } from './local-authoring-query-budget';
type Json = Record<string, unknown>;
const readingFlags = ['--at', '--select', '--field', '--source', '--cursor'];

function single(options: Record<string, string[]>, key: string): string | undefined {
  const values = options[key];
  if (values === undefined) {
    return undefined;
  }
  if (values.length !== 1 || !values[0]) {
    throw new TypeError(`Exactly one nonempty ${key} is required`);
  }
  return values[0];
}
export function validateDataReadCommand(command: string, options: Record<string, string[]>): void {
  if (readingFlags.some((flag): boolean => options[flag] !== undefined) && command !== 'scan') {
    throw new TypeError(
      'Local reading options are scan-only; report operations retain full-page coverage',
    );
  }
  if (
    command === 'scan' &&
    !options['--select'] &&
    readingFlags.some((flag): false | string[] => flag !== '--select' && options[flag])
  ) {
    throw new TypeError('Local reading options require --select');
  }
}
function isValidReadLimit(limit: number): boolean {
  return Number.isInteger(limit) && limit >= 1 && limit <= 30;
}

export function dataReadOptions(options: Record<string, string[]>): DataReadOptions {
  const limitText = single(options, '--limit');
  const limit = limitText === undefined ? undefined : Number(limitText);
  if (limit !== undefined && !isValidReadLimit(limit)) {
    throw new TypeError('limit must be 1..30');
  }
  const fields = options['--field'] === undefined ? undefined : [...new Set(options['--field'])];
  if (fields?.some((field): boolean => !field)) {
    throw new TypeError('--field must be nonempty');
  }
  const at = single(options, '--at');
  const component = single(options, '--component');
  const select = single(options, '--select');
  if (!select) {
    throw new TypeError('Local reading options require --select');
  }
  return {
    at,
    component,
    select,
    source: single(options, '--source'),
    fields,
    limit,
    cursor: single(options, '--cursor'),
  };
}
export function readLocalPage(
  page: Json,
  schema: Json,
  options: Record<string, string[]>,
  pageSha256: string,
  schemaSha256: string,
): Json {
  const selection = dataReadOptions(options);
  const result = { ...readPageData(page, schema, selection), pageSha256, schemaSha256 };
  return queryPage(result, selection, 'show', pageSha256 + schemaSha256);
}

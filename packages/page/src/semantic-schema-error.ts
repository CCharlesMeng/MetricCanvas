import type { TypedError } from './errors';

/** Preserve the raw validator's JSON shape. Enrichment publishes the code before serialization. */
export function semanticSchemaError(path: string, message: string, code?: string): TypedError {
  const error: TypedError = { type: 'SCHEMA_ERROR', path, message };
  if (code) {
    Object.defineProperty(error, 'code', { value: code, configurable: true, writable: true });
  }
  return error;
}

import schema from './authoring-turn.schema.json';

/** Program channel only. Structural validity never proves authority or freshness. */
export interface AuthoringTurnBinding {
  version: '1.0';
  contextRef: string;
  actorId: string;
  workspaceId: string;
  requestId: string;
  runId: string;
  turnId: string;
  pageId: string;
  capabilityVersion: string;
  status: 'active' | 'cancelled' | 'closed';
  mode: 'new' | 'existing';
  access: 'read' | 'write';
  baseRef: { pageId: string; revisionId: string; resourceId: string } | null;
  documentSha256: string | null;
  selectedComponentId: string | null;
}

interface Schema {
  type?: string;
  const?: unknown;
  enum?: unknown[];
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  required?: string[];
  additionalProperties?: boolean;
  properties?: Record<string, Schema>;
  anyOf?: Schema[];
  allOf?: Schema[];
  if?: Schema;
  then?: Schema;
  else?: Schema;
}

// This deliberately supports only the vocabulary present in the frozen author.
// A schema extension fails closed until both consumers and vectors are updated.
const keywords = new Set([
  '$schema',
  '$id',
  'title',
  'type',
  'const',
  'enum',
  'minLength',
  'maxLength',
  'pattern',
  'properties',
  'required',
  'additionalProperties',
  'allOf',
  'anyOf',
  'if',
  'then',
  'else',
]);

function matchesString(node: Schema, value: unknown): boolean {
  return (
    typeof value === 'string' &&
    value.length >= (node.minLength ?? 0) &&
    value.length <= (node.maxLength ?? Infinity) &&
    (!node.pattern || new RegExp(node.pattern).test(value))
  );
}

function matchesObject(node: Schema, value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return node.type !== 'object';
  }
  const record = value as Record<string, unknown>;
  if (node.required?.some((key): boolean => !Object.hasOwn(record, key))) {
    return false;
  }
  const properties = node.properties ?? {};
  if (
    node.additionalProperties === false &&
    Object.keys(record).some((key): boolean => !Object.hasOwn(properties, key))
  ) {
    return false;
  }
  for (const [key, child] of Object.entries(properties)) {
    if (Object.hasOwn(record, key) && !matches(child, record[key])) {
      return false;
    }
  }
  return true;
}

function matchesBranches(node: Schema, value: unknown): boolean {
  if (node.anyOf && !node.anyOf.some((child): boolean => matches(child, value))) {
    return false;
  }
  if (node.allOf && !node.allOf.every((child): boolean => matches(child, value))) {
    return false;
  }
  if (!node.if) {
    return true;
  }
  const branch = matches(node.if, value) ? node.then : node.else;
  return !branch || matches(branch, value);
}

function matches(node: Schema, value: unknown): boolean {
  if (Object.keys(node).some((key): boolean => !keywords.has(key))) {
    return false;
  }
  if ('const' in node && value !== node.const) {
    return false;
  }
  if (node.enum && !node.enum.includes(value)) {
    return false;
  }
  if (node.type === 'null' && value !== null) {
    return false;
  }
  if (node.type === 'string' && !matchesString(node, value)) {
    return false;
  }
  return matchesObject(node, value) && matchesBranches(node, value);
}

export function validateAuthoringTurn(value: unknown): value is AuthoringTurnBinding {
  return matches(schema, value);
}

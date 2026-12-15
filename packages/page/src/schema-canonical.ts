/**
 * Pure derivation of the strict authoring JSON Schema (`pageAuthoringSchema`)
 * from the runtime-compatible `pageSchema` (Zod single source of truth).
 *
 * Guarantees for AI / documentation consumers:
 *  - `schemaVersion` accepts only `currentVersion` (strips 130+ historical versions)
 *  - All properties and union branches annotated with `deprecated: true` are removed
 *  - Orphaned `definitions` unreferenced after stripping are pruned
 *  - `$id` is scoped to `https://metriccanvas/page/authoring/v<currentVersion>`
 */

export type JsonSchemaObject = Record<string, unknown>;

const DEFINITIONS_REF_PREFIX = '#/definitions/';
const UNION_KEYWORDS = ['anyOf', 'oneOf'] as const;
const METADATA_ONLY_KEYS = new Set(['$id', '$schema', 'title', 'description']);

function isRecord(value: unknown): value is JsonSchemaObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function refDefinitionName(ref: unknown): string | undefined {
  if (typeof ref !== 'string' || !ref.startsWith(DEFINITIONS_REF_PREFIX)) {
    return undefined;
  }
  const raw = ref.slice(DEFINITIONS_REF_PREFIX.length);
  if (raw.includes('/')) {
    return undefined;
  }
  return raw.replaceAll('~1', '/').replaceAll('~0', '~');
}

function isDeprecatedNode(
  node: unknown,
  definitions: Readonly<Record<string, unknown>>,
  visited = new Set<string>(),
): boolean {
  if (!isRecord(node)) {
    return false;
  }
  if (node.deprecated === true) {
    return true;
  }
  const target = refDefinitionName(node.$ref);
  if (target !== undefined && !visited.has(target)) {
    visited.add(target);
    return isDeprecatedNode(definitions[target], definitions, visited);
  }
  if (Array.isArray(node.allOf)) {
    return node.allOf.some((branch: unknown): boolean =>
      isDeprecatedNode(branch, definitions, visited),
    );
  }
  return false;
}

function canUnwrapSingleBranch(node: JsonSchemaObject, unionKey: string): boolean {
  for (const key of Object.keys(node)) {
    if (key !== unionKey && !METADATA_ONLY_KEYS.has(key)) {
      return false;
    }
  }
  return true;
}

function mergeMetadataWithBranch(
  enclosing: JsonSchemaObject,
  branch: JsonSchemaObject,
): JsonSchemaObject {
  const merged: JsonSchemaObject = {};
  for (const key of METADATA_ONLY_KEYS) {
    if (key in enclosing && !(key in branch)) {
      merged[key] = enclosing[key];
    }
  }
  return { ...merged, ...branch };
}

function filterProperties(
  properties: JsonSchemaObject,
  definitions: Readonly<Record<string, unknown>>,
): { nextProperties: JsonSchemaObject; removed: Set<string> } {
  const nextProperties: JsonSchemaObject = {};
  const removed = new Set<string>();
  for (const [key, propSchema] of Object.entries(properties)) {
    if (isDeprecatedNode(propSchema, definitions)) {
      removed.add(key);
      continue;
    }
    nextProperties[key] = stripDeprecatedNode(propSchema, definitions);
  }
  return { nextProperties, removed };
}

function filterDefinitions(
  definitions: JsonSchemaObject,
  allDefinitions: Readonly<Record<string, unknown>>,
): JsonSchemaObject {
  const next: JsonSchemaObject = {};
  for (const [name, defSchema] of Object.entries(definitions)) {
    if (isDeprecatedNode(defSchema, allDefinitions)) {
      continue;
    }
    next[name] = stripDeprecatedNode(defSchema, allDefinitions);
  }
  return next;
}

function stripUnionKey(
  node: JsonSchemaObject,
  unionKey: 'anyOf' | 'oneOf',
  definitions: Readonly<Record<string, unknown>>,
): JsonSchemaObject | undefined {
  const branches = node[unionKey];
  if (!Array.isArray(branches)) {
    return undefined;
  }
  const kept = branches
    .filter((branch: unknown): boolean => !isDeprecatedNode(branch, definitions))
    .map((branch: unknown): unknown => stripDeprecatedNode(branch, definitions));
  if (kept.length === 1 && isRecord(kept[0]) && canUnwrapSingleBranch(node, unionKey)) {
    return mergeMetadataWithBranch(node, kept[0]);
  }
  return { ...node, [unionKey]: kept };
}

function applyRequiredFilter(result: JsonSchemaObject, removedKeys: Set<string> | undefined): void {
  if (!removedKeys || removedKeys.size === 0 || !Array.isArray(result.required)) {
    return;
  }
  const remaining = result.required.filter(
    (item: unknown): boolean => typeof item !== 'string' || !removedKeys.has(item),
  );
  if (remaining.length > 0) {
    result.required = remaining;
  } else {
    delete result.required;
  }
}

function stripAllUnions(
  node: JsonSchemaObject,
  definitions: Readonly<Record<string, unknown>>,
): JsonSchemaObject {
  let working: JsonSchemaObject = node;
  for (const unionKey of UNION_KEYWORDS) {
    if (!(unionKey in working)) {
      continue;
    }
    const narrowed = stripUnionKey(working, unionKey, definitions);
    if (narrowed !== undefined) {
      working = narrowed;
    }
  }
  return working;
}

function stripDeprecatedObject(
  node: JsonSchemaObject,
  definitions: Readonly<Record<string, unknown>>,
): JsonSchemaObject {
  const working = stripAllUnions(node, definitions);
  let removedKeys: Set<string> | undefined;
  const result: JsonSchemaObject = {};
  for (const [key, value] of Object.entries(working)) {
    if (key === 'properties' && isRecord(value)) {
      const filtered = filterProperties(value, definitions);
      result.properties = filtered.nextProperties;
      removedKeys = filtered.removed;
    } else if (key === 'definitions' && isRecord(value)) {
      result.definitions = filterDefinitions(value, definitions);
    } else if (key === 'anyOf' || key === 'oneOf') {
      result[key] = value;
    } else {
      result[key] = stripDeprecatedNode(value, definitions);
    }
  }
  applyRequiredFilter(result, removedKeys);
  return result;
}

function stripDeprecatedNode(
  node: unknown,
  definitions: Readonly<Record<string, unknown>>,
): unknown {
  if (Array.isArray(node)) {
    return node.map((item: unknown): unknown => stripDeprecatedNode(item, definitions));
  }
  if (!isRecord(node)) {
    return node;
  }
  return stripDeprecatedObject(node, definitions);
}

function collectRefs(node: unknown, refs: Set<string>, skipTopDefinitions = false): void {
  if (Array.isArray(node)) {
    for (const item of node as readonly unknown[]) {
      collectRefs(item, refs);
    }
    return;
  }
  if (!isRecord(node)) {
    return;
  }
  const target = refDefinitionName(node.$ref);
  if (target !== undefined) {
    refs.add(target);
  }
  for (const [key, value] of Object.entries(node)) {
    if (skipTopDefinitions && key === 'definitions') {
      continue;
    }
    collectRefs(value, refs);
  }
}

function pruneOrphanedDefinitions(schema: JsonSchemaObject): JsonSchemaObject {
  if (!isRecord(schema.definitions)) {
    return schema;
  }
  const definitions = schema.definitions;
  const reachable = new Set<string>();
  const queue: string[] = [];

  const initialRefs = new Set<string>();
  collectRefs(schema, initialRefs, true);
  for (const name of initialRefs) {
    if (!reachable.has(name)) {
      reachable.add(name);
      queue.push(name);
    }
  }

  for (let index = 0; index < queue.length; index++) {
    const current = queue[index];
    if (!Object.hasOwn(definitions, current)) {
      continue;
    }
    const nested = new Set<string>();
    collectRefs(definitions[current], nested);
    for (const name of nested) {
      if (!reachable.has(name)) {
        reachable.add(name);
        queue.push(name);
      }
    }
  }

  const pruned: JsonSchemaObject = {};
  for (const [name, value] of Object.entries(definitions)) {
    if (reachable.has(name)) {
      pruned[name] = value;
    }
  }
  return { ...schema, definitions: pruned };
}

export function deriveAuthoringSchema(
  compatSchema: Readonly<JsonSchemaObject>,
  currentVersion: string,
): JsonSchemaObject {
  const definitions = isRecord(compatSchema.definitions) ? compatSchema.definitions : {};
  const stripped = stripDeprecatedNode(compatSchema, definitions) as JsonSchemaObject;
  const properties = isRecord(stripped.properties) ? { ...stripped.properties } : {};
  properties.schemaVersion = {
    type: 'string',
    const: currentVersion,
    description: `页面文档契约版本；新页面须声明当前版本 ${currentVersion}`,
  };
  return pruneOrphanedDefinitions({
    ...stripped,
    $id: `https://metriccanvas/page/authoring/v${currentVersion}`,
    properties,
  });
}

/**
 * Profile-scoped authoring JSON Schema derivation (`report` vs `dashboard`)
 * built on top of `deriveAuthoringSchema` from the single Zod source of truth.
 */
import { deriveAuthoringSchema, type JsonSchemaObject } from './schema-canonical';

export type AuthoringProfile = 'report' | 'dashboard';

const DEFINITIONS_REF_PREFIX = '#/definitions/';

const REPORT_EXCLUDED_ROOT_PROPS = new Set([
  'mapOverrides',
  'sectionGroups',
  'defaultSectionGroup',
  'sectionGroupParam',
  'sectionAnchors',
  'detailViews',
]);

const COMMON_EXCLUDED_DEFS = new Set(['groupedQueryFields']);

const REPORT_EXCLUDED_DEFS = new Set([
  ...COMMON_EXCLUDED_DEFS,
  'iocHeaderComponent',
  'mapChartComponent',
  'filterGroupComponent',
  'tabContainerComponent',
  'compositeCardComponent',
  'gaugeComponent',
  'keyValuePanelComponent',
  'categoryBreakdownComponent',
  'pagedJoinDataSource',
  'pagedUnionDataSource',
]);

const DASHBOARD_EXCLUDED_DEFS = new Set([
  ...COMMON_EXCLUDED_DEFS,
  'reportHeaderComponent',
  'aiSummaryComponent',
  'rankingCardComponent',
  'rankingDetailCardComponent',
  'gaugeComponent',
  'keyValuePanelComponent',
  'categoryBreakdownComponent',
]);

const PROFILE_VARIANT_ALLOWLIST: Record<AuthoringProfile, Readonly<Record<string, readonly string[]>>> = {
  dashboard: {
    metricCardComponent: ['primaryDetail', 'compactStrip', 'compactStack'],
    compositeCardComponent: ['metricGrid'],
  },
  report: {
    metricCardComponent: ['primaryDetail', 'compactStack'],
  },
};

const DASHBOARD_NO_INITIAL_SOURCE_DEFS = new Set([
  'querySource',
  'pagedJoinSource',
  'pagedUnionSource',
]);

function stripDashboardSourceInitial(schema: JsonSchemaObject): JsonSchemaObject {
  if (!isRecord(schema.definitions)) {
    return schema;
  }
  const nextDefs: JsonSchemaObject = { ...schema.definitions };
  for (const defName of DASHBOARD_NO_INITIAL_SOURCE_DEFS) {
    const def = nextDefs[defName];
    if (!isRecord(def) || !isRecord(def.properties) || !('initial' in def.properties)) {
      continue;
    }
    const nextProps = { ...def.properties };
    delete nextProps.initial;
    nextDefs[defName] = { ...def, properties: nextProps };
  }
  return { ...schema, definitions: nextDefs };
}

function isRecord(value: unknown): value is JsonSchemaObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function refTarget(node: unknown): string | undefined {
  if (!isRecord(node) || typeof node.$ref !== 'string') {
    return undefined;
  }
  if (!node.$ref.startsWith(DEFINITIONS_REF_PREFIX)) {
    return undefined;
  }
  const raw = node.$ref.slice(DEFINITIONS_REF_PREFIX.length);
  return raw.includes('/') ? undefined : raw;
}

function stripExcludedRefs(node: unknown, excludedDefs: ReadonlySet<string>): unknown {
  if (Array.isArray(node)) {
    return node
      .filter((item: unknown): boolean => {
        const target = refTarget(item);
        return target === undefined || !excludedDefs.has(target);
      })
      .map((item: unknown): unknown => stripExcludedRefs(item, excludedDefs));
  }
  if (!isRecord(node)) {
    return node;
  }
  const result: JsonSchemaObject = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === 'definitions' && isRecord(value)) {
      const nextDefs: JsonSchemaObject = {};
      for (const [defName, defSchema] of Object.entries(value)) {
        if (!excludedDefs.has(defName)) {
          nextDefs[defName] = stripExcludedRefs(defSchema, excludedDefs);
        }
      }
      result.definitions = nextDefs;
    } else {
      result[key] = stripExcludedRefs(value, excludedDefs);
    }
  }
  return result;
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
  const target = refTarget(node);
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

function pruneUnreachableDefinitions(schema: JsonSchemaObject): JsonSchemaObject {
  if (!isRecord(schema.definitions)) {
    return schema;
  }
  const definitions = schema.definitions;
  const reachable = new Set<string>();
  collectRefs(schema, reachable, true);
  let level = [...reachable];
  while (level.length > 0) {
    const nested = new Set<string>();
    for (const current of level) {
      if (definitions[current]) {
        collectRefs(definitions[current], nested);
      }
    }
    level = [];
    for (const name of nested) {
      if (!reachable.has(name)) {
        reachable.add(name);
        level.push(name);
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

function flattenSingleQueryFieldsUnion(schema: JsonSchemaObject): JsonSchemaObject {
  if (!isRecord(schema.definitions)) {
    return schema;
  }
  const qds = schema.definitions.queryDataSource;
  if (!isRecord(qds) || !isRecord(qds.properties) || !isRecord(qds.properties.fields)) {
    return schema;
  }
  const fieldsNode = qds.properties.fields;
  if (!Array.isArray(fieldsNode.anyOf) || fieldsNode.anyOf.length !== 1) {
    return schema;
  }
  const single: unknown = fieldsNode.anyOf[0];
  if (!isRecord(single)) {
    return schema;
  }
  const nextDefs: JsonSchemaObject = {
    ...schema.definitions,
    queryDataSource: {
      ...qds,
      properties: { ...qds.properties, fields: single },
    },
  };
  return { ...schema, definitions: nextDefs };
}

function narrowProfileComponentVariants(
  schema: JsonSchemaObject,
  profile: AuthoringProfile,
): JsonSchemaObject {
  if (!isRecord(schema.definitions)) {
    return schema;
  }
  const allowlist = PROFILE_VARIANT_ALLOWLIST[profile];
  const nextDefs: JsonSchemaObject = { ...schema.definitions };
  for (const [defName, allowed] of Object.entries(allowlist)) {
    const def = nextDefs[defName];
    if (!isRecord(def) || !isRecord(def.properties)) {
      continue;
    }
    const props = def.properties.props;
    if (!isRecord(props) || !isRecord(props.properties)) {
      continue;
    }
    const variant = props.properties.variant;
    if (!isRecord(variant) || !Array.isArray(variant.enum)) {
      continue;
    }
    const enumValues: unknown[] = variant.enum;
    const narrowed = allowed.filter((item): boolean => enumValues.includes(item));
    nextDefs[defName] = {
      ...def,
      properties: {
        ...def.properties,
        props: {
          ...props,
          properties: {
            ...props.properties,
            variant: { ...variant, enum: narrowed },
          },
        },
      },
    };
  }
  return { ...schema, definitions: nextDefs };
}

export function deriveProfileAuthoringSchema(
  compatSchema: Readonly<JsonSchemaObject>,
  currentVersion: string,
  profile: AuthoringProfile,
): JsonSchemaObject {
  const base = deriveAuthoringSchema(compatSchema, currentVersion);
  const excludedDefs = profile === 'report' ? REPORT_EXCLUDED_DEFS : DASHBOARD_EXCLUDED_DEFS;
  const strippedRaw = flattenSingleQueryFieldsUnion(
    stripExcludedRefs(base, excludedDefs) as JsonSchemaObject,
  );
  const stripped = narrowProfileComponentVariants(
    profile === 'dashboard' ? stripDashboardSourceInitial(strippedRaw) : strippedRaw,
    profile,
  );
  const properties = isRecord(stripped.properties) ? { ...stripped.properties } : {};

  if (profile === 'report') {
    for (const key of REPORT_EXCLUDED_ROOT_PROPS) {
      delete properties[key];
    }
  }
  properties.layout = {
    type: 'string',
    const: profile,
    description:
      profile === 'report' ? '报告布局形态（固定 report）' : '报表布局形态（固定 dashboard）',
  };

  return pruneUnreachableDefinitions({
    ...stripped,
    $id: `https://metriccanvas/page/authoring/${profile}/v${currentVersion}`,
    properties,
  });
}

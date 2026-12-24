import {
  CHINA_MAP_REGIONS,
  WORLD_MAP_REGIONS,
} from '../../../packages/page/src/lint/map-region-names';
import { pageSchema } from '../../../packages/page/src/schema';
import editSchemaJson from '../../contracts/authored/page-edit-request.schema.json';
import planSchemaJson from '../../contracts/authored/page-structure-plan.schema.json';
import patternsJson from '../../contracts/authored/section-patterns.json';
import analysisIntentsJson from '../../contracts/exported/analysis-intents.json';
import { EVALUATION_SCHEMA } from '../page/product-contract';
import { clone, inlineLocalRefs, isPlainObject, stripSchemaMeta, type JsonRecord } from './shared';

export function objSchema<T extends JsonRecord>(
  properties: T,
  required: string[],
): JsonRecord & { properties: T } {
  return { type: 'object', additionalProperties: false, properties, required };
}

export const PATTERNS = clone(patternsJson);
export const ANALYSIS_INTENT_MAP: Readonly<Record<string, string>> =
  analysisIntentsJson.visualizationIntentByAnalysisIntent;
export const MAP_REGIONS: Readonly<Record<string, { regions: readonly string[] }>> = {
  china: { regions: CHINA_MAP_REGIONS },
  world: { regions: WORLD_MAP_REGIONS },
};

const rawPlanSchema = stripSchemaMeta(planSchemaJson);
for (const versionSchema of rawPlanSchema.oneOf) {
  versionSchema.properties.scene.enum = Object.values(PATTERNS.scenes);
  versionSchema.properties.sections.items.properties.pattern.enum = Object.keys(PATTERNS.patterns);
}

export const PLAN_SCHEMA = rawPlanSchema;
export const CURRENT_PLAN_SCHEMA = PLAN_SCHEMA.oneOf[0];
export const SECTION_SCHEMA = CURRENT_PLAN_SCHEMA.properties.sections.items;
export const BLOCK_SCHEMA = SECTION_SCHEMA.properties.blocks.items;
export const TEXT_BLOCK = BLOCK_SCHEMA.oneOf[0];
export const DATA_BLOCK = BLOCK_SCHEMA.oneOf[1];
export const ID_SCHEMA: JsonRecord = DATA_BLOCK.properties.id;
if (TEXT_BLOCK.properties.body === undefined || DATA_BLOCK.properties.fields === undefined) {
  throw new Error('Missing block schema properties');
}
export const TEXT_SCHEMA = TEXT_BLOCK.properties.body;
export const NAME_SCHEMA: JsonRecord = CURRENT_PLAN_SCHEMA.properties.dataContextVersion;

export const SOURCE_REFS: JsonRecord = {
  type: 'object',
  propertyNames: ID_SCHEMA,
  maxProperties: 6,
  additionalProperties: NAME_SCHEMA,
};

function buildResultSection(): typeof SECTION_SCHEMA {
  const resultSection = clone(SECTION_SCHEMA);
  resultSection.required = ['id', 'pattern', 'blocks'];
  for (const blockSchema of resultSection.properties.blocks.items.oneOf) {
    blockSchema.required = blockSchema.required.filter((key: string): boolean => key !== 'purpose');
  }
  return resultSection;
}

export const RESULT_SECTION = buildResultSection();
export const EDIT_SCHEMA = stripSchemaMeta(editSchemaJson);
export const DATE_FILTER_OPERATIONS = EDIT_SCHEMA.properties.operations.items.oneOf.filter(
  (op): boolean => op.properties?.type?.const === 'add_date_filter',
);

function pageDefinitions(root: JsonRecord): { definitions: JsonRecord; properties: JsonRecord } {
  if (!isPlainObject(root.definitions) || !isPlainObject(root.properties)) {
    throw new Error('Missing page schema definitions');
  }
  return { definitions: root.definitions, properties: root.properties };
}
const rawPageSchema = pageDefinitions(pageSchema);

export const COMPOSE_SCHEMA = {
  ...objSchema(
    {
      title: TEXT_SCHEMA,
      layout: { enum: ['report', 'dashboard'] },
      sources: SOURCE_REFS,
      sections: { type: 'array', minItems: 1, maxItems: 12, items: RESULT_SECTION },
      dateFilters: { type: 'array', maxItems: 8, items: { oneOf: DATE_FILTER_OPERATIONS } },
      pagedJoins: {
        type: 'object',
        propertyNames: ID_SCHEMA,
        additionalProperties: inlineLocalRefs(
          rawPageSchema.definitions.pagedJoinSource,
          pageSchema,
        ),
      },
    },
    ['title', 'sources', 'sections'],
  ),
};

const SECTION_COMMON = {
  id: ID_SCHEMA,
  sectionId: ID_SCHEMA,
  dependsOn: { type: 'array', items: ID_SCHEMA },
};
const SECTION_CONTAINER: JsonRecord = { enum: ['plain', 'panel', 'card'] };

export const SECTION_OPERATIONS = [
  objSchema(
    {
      ...SECTION_COMMON,
      type: { const: 'add_section' },
      title: TEXT_SCHEMA,
      container: SECTION_CONTAINER,
      beforeId: ID_SCHEMA,
      blocks: { type: 'array', minItems: 1, maxItems: 24, items: BLOCK_SCHEMA },
    },
    ['id', 'type', 'sectionId', 'title', 'blocks'],
  ),
  objSchema(
    {
      ...SECTION_COMMON,
      type: { const: 'set_section' },
      changes: {
        ...objSchema({ title: TEXT_SCHEMA, container: SECTION_CONTAINER }, []),
        minProperties: 1,
      },
    },
    ['id', 'type', 'sectionId', 'changes'],
  ),
  objSchema({ ...SECTION_COMMON, type: { const: 'move_section' }, beforeId: ID_SCHEMA }, [
    'id',
    'type',
    'sectionId',
  ]),
  objSchema(
    {
      ...SECTION_COMMON,
      type: { const: 'remove_section' },
      componentIds: { type: 'array', uniqueItems: true, items: ID_SCHEMA },
    },
    ['id', 'type', 'sectionId', 'componentIds'],
  ),
  objSchema({ ...SECTION_COMMON, type: { const: 'add_source_component' }, block: DATA_BLOCK }, [
    'id',
    'type',
    'sectionId',
    'block',
  ]),
];

export const SECTION_TYPES: ReadonlySet<string> = new Set(
  SECTION_OPERATIONS.map((item): string => item.properties.type.const),
);

export const RESULT_OPERATION: JsonRecord = objSchema(
  {
    id: ID_SCHEMA,
    type: { const: 'add_result_component' },
    sectionId: ID_SCHEMA,
    resultRef: NAME_SCHEMA,
    block: DATA_BLOCK,
    dependsOn: { type: 'array', items: ID_SCHEMA },
  },
  ['id', 'type', 'sectionId', 'resultRef', 'block'],
);

interface EditSchema extends JsonRecord {
  properties: { operations: { items: { oneOf: JsonRecord[] } } };
}

function buildEditResultSchema(): EditSchema {
  const schema: EditSchema = clone(EDIT_SCHEMA);
  schema.properties.operations.items.oneOf.push(
    ...clone(SECTION_OPERATIONS),
    clone(RESULT_OPERATION),
  );
  return schema;
}

export const EDIT_RESULT_SCHEMA = buildEditResultSchema();

const SLOT_SCHEMA = objSchema({ source: ID_SCHEMA, fields: clone(DATA_BLOCK.properties.fields) }, [
  'source',
  'fields',
]);
const PERIOD_SCHEMA = objSchema(
  { start: NAME_SCHEMA, end: NAME_SCHEMA, granularity: { enum: ['year', 'month', 'day'] } },
  ['start', 'end', 'granularity'],
);

function buildMultislotBlock(): typeof DATA_BLOCK {
  const block = clone(DATA_BLOCK);
  Object.assign(block.properties, {
    tableSlots: {
      type: 'object',
      minProperties: 1,
      maxProperties: 5,
      propertyNames: { pattern: '^[a-z][a-z0-9-]*$' },
      additionalProperties: SLOT_SCHEMA,
    },
    rowKey: ID_SCHEMA,
    periods: { type: 'object', additionalProperties: PERIOD_SCHEMA },
    pagination: {
      type: 'object',
      properties: { mode: { enum: ['local', 'query'] }, pageSize: { type: 'integer', minimum: 1 } },
      required: ['mode'],
      additionalProperties: false,
    },
  });
  block.required = [...block.required, 'tableSlots', 'rowKey', 'periods'];
  return block;
}

export const MULTISLOT_BLOCK = buildMultislotBlock();

function buildMultislotCompose(): typeof COMPOSE_SCHEMA {
  const compose = clone(COMPOSE_SCHEMA);
  compose.properties.sections.items.properties.blocks.items.oneOf.push(clone(MULTISLOT_BLOCK));
  return compose;
}

export const MULTISLOT_COMPOSE = buildMultislotCompose();

function buildMultislotEdit(): EditSchema {
  const edit = clone(EDIT_RESULT_SCHEMA);
  edit.properties.operations.items.oneOf.push(
    objSchema(
      {
        id: ID_SCHEMA,
        type: { const: 'add_multislot_table' },
        sectionId: ID_SCHEMA,
        block: clone(MULTISLOT_BLOCK),
        resultRefs: { type: 'object', additionalProperties: NAME_SCHEMA },
        dependsOn: { type: 'array', items: ID_SCHEMA },
      },
      ['id', 'type', 'sectionId', 'block', 'resultRefs'],
    ),
    objSchema(
      {
        id: ID_SCHEMA,
        type: { const: 'extend_multislot_table' },
        componentId: ID_SCHEMA,
        block: clone(MULTISLOT_BLOCK),
        resultRefs: { type: 'object', additionalProperties: NAME_SCHEMA },
        dependsOn: { type: 'array', items: ID_SCHEMA },
      },
      ['id', 'type', 'componentId', 'block', 'resultRefs'],
    ),
  );
  return edit;
}

export const MULTISLOT_EDIT = buildMultislotEdit();

export const PRESENTATION_INTENT_SCHEMA: JsonRecord = {
  type: 'object',
  properties: {
    rawValuePaths: { type: 'array', items: { type: 'string' }, uniqueItems: true },
  },
  additionalProperties: false,
};

function buildRecordsSchema(sourceSchema: unknown): JsonRecord {
  return {
    type: 'object',
    additionalProperties: {
      anyOf: [
        {
          type: 'object',
          properties: {
            source: sourceSchema,
            rows: { type: 'array', items: { type: 'object' } },
            totalCount: { type: ['integer', 'null'], minimum: 0 },
            relations: { type: 'array', items: { type: 'object' } },
          },
          required: ['source', 'rows', 'totalCount'],
        },
        { type: 'null' },
      ],
    },
  };
}

const COMPACT_RECORDS_SCHEMA = buildRecordsSchema({ type: 'object' });
const FULL_RECORDS_SCHEMA = buildRecordsSchema(clone(rawPageSchema.definitions.queryDataSource));
const PAGE_DEFINITIONS = stripSchemaMeta(rawPageSchema.definitions);

export const COMPOSE_ENVELOPE_SCHEMA: JsonRecord = {
  ...objSchema(
    {
      pageId: { type: 'string', minLength: 1, maxLength: 128 },
      schemaVersion: clone(rawPageSchema.properties.schemaVersion),
      request: { type: 'object' },
      resultRecords: FULL_RECORDS_SCHEMA,
      evaluation: {},
    },
    ['pageId', 'request', 'resultRecords'],
  ),
  definitions: PAGE_DEFINITIONS,
};

export const EDIT_ENVELOPE_SCHEMA: JsonRecord = {
  ...objSchema(
    {
      baseline: { type: 'object' },
      request: { type: 'object' },
      resultRecords: FULL_RECORDS_SCHEMA,
      summaryEnabled: { type: 'boolean' },
      scopeAnnotations: { type: 'object' },
      presentationIntent: clone(PRESENTATION_INTENT_SCHEMA),
      evaluation: {},
    },
    ['baseline', 'request', 'resultRecords'],
  ),
  definitions: PAGE_DEFINITIONS,
};

export const COMPOSE_V2_INPUT_SCHEMA: JsonRecord = objSchema(
  {
    pageId: { type: 'string', minLength: 1, maxLength: 128 },
    schemaVersion: clone(rawPageSchema.properties.schemaVersion),
    request: clone(MULTISLOT_COMPOSE),
    resultRecords: COMPACT_RECORDS_SCHEMA,
    evaluation: clone(EVALUATION_SCHEMA),
  },
  ['pageId', 'request', 'resultRecords'],
);

export const EDIT_V2_INPUT_SCHEMA: JsonRecord = objSchema(
  {
    baseline: { type: 'object' },
    request: clone(MULTISLOT_EDIT),
    resultRecords: COMPACT_RECORDS_SCHEMA,
    summaryEnabled: { type: 'boolean' },
    scopeAnnotations: { type: 'object' },
    presentationIntent: clone(PRESENTATION_INTENT_SCHEMA),
    evaluation: clone(EVALUATION_SCHEMA),
  },
  ['baseline', 'request', 'resultRecords'],
);

export const OUTPUT_SCHEMA: JsonRecord = {
  type: 'object',
  properties: {
    document: { type: ['object', 'null'] },
    documentChanged: { type: 'boolean' },
    execution: { const: 'not-run' },
    saveStatus: { const: 'not_requested' },
  },
  required: ['status', 'document', 'operations', 'issues', 'execution', 'saveStatus'],
};

export const ERROR_CODES: readonly string[] = [
  'BASELINE_INVALID',
  'BASE_REVISION_PAGE_ID_MISMATCH',
  'COLUMN_NOT_FOUND',
  'COMPONENT_ASSEMBLY_UNSUPPORTED',
  'COMPONENT_FALLBACK_TABLE',
  'COMPONENT_GATE_REJECTED',
  'COMPONENT_ID_CONFLICT',
  'COMPONENT_ID_EXISTS',
  'COMPONENT_NOT_FOUND',
  'COMPONENT_POLICY_REJECTED',
  'COMPONENT_POLICY_SCOPE_UNAVAILABLE',
  'COMPONENT_POLICY_UNAVAILABLE',
  'COMPONENT_REFERENCED_BY_CONNECTION',
  'COMPONENT_SHAPE_MISMATCH',
  'COMPOSE_DATE_FILTER_INVALID',
  'COMPOSE_REQUEST_INVALID',
  'COMPOSE_RESULT_INVALID',
  'COMPUTED_SOURCE_REQUIRES_MATERIALIZED_EVIDENCE',
  'CONTAINER_CHILD_SHAPE_MISMATCH',
  'CONTAINER_CHILD_TYPE_UNSUPPORTED',
  'CURRENT_TURN_BASELINE_REQUIRED',
  'DATA_SOURCE_CONFLICT',
  'DATA_SOURCE_NOT_FOUND',
  'DATE_BINDING_INVALID',
  'DATE_FILTER_REQUIRED',
  'DATE_RANGE_WINDOW_CONFLICT',
  'DATE_WINDOW_REQUIRED',
  'DEPENDENCY_NOT_SUCCEEDED',
  'DIMENSION_FILTER_REQUIRED',
  'DUPLICATE_FILTER_BINDING',
  'EDIT_REQUEST_INVALID',
  'EDIT_RESULT_INVALID',
  'EXPLICIT_RUNTIME_STREAMING_REQUIRED',
  'FIELD_TEXT_REQUIRES_SINGLE_ROW',
  'FILTER_BINDING_ERROR',
  'FILTER_DECLARATION_DUPLICATE',
  'FILTER_ID_EXISTS',
  'FILTER_NOT_FOUND',
  'FILTER_QUERY_FIELD_UNVERIFIED',
  'FILTER_QUERY_LANGUAGE_UNSUPPORTED',
  'FILTER_QUERY_SOURCE_REQUIRED',
  'GEOGRAPHIC_NAME_FIELD_REQUIRED',
  'HIERARCHICAL_DIMENSION_CHANGE_UNSUPPORTED',
  'INPUT_INVALID',
  'INVALID_MATERIALIZATION',
  'INVALID_PAGE',
  'INVALID_TIME_RULE',
  'INVALID_VALUE',
  'INVALID_VERIFIED_BASELINE',
  'LONG_TEXT_FIELD_REQUIRED',
  'LONG_TEXT_VALUE_REQUIRED',
  'MAP_MEASURE_FIELD_REQUIRED',
  'MAP_NUMERIC_VALUES_REQUIRED',
  'MAP_REGIONS_CONTRACT_UNAVAILABLE',
  'MAP_REGION_UNRESOLVED',
  'MAP_SECTION_REQUIRES_CHART_HEIGHT',
  'MISSING_INPUT',
  'MOVE_TARGET_INVALID',
  'MOVE_TARGET_NOT_FOUND',
  'NUMBER_RANGE_FILTER_REQUIRED',
  'OPERATION_IDS_INVALID',
  'OPERATION_INVALID',
  'OPERATION_NOT_SUPPORTED',
  'OPTIONAL_NULL_OMITTED',
  'PARAMETER_CAPABILITY_UNAVAILABLE',
  'PARAMETER_CONFIGURATION_INVALID',
  'PARAMETER_INVALID',
  'PARAMETER_PROGRAM_MISMATCH',
  'PARAMETER_PROGRAM_UNAVAILABLE',
  'PARAMETER_REFERENCE_INVALID',
  'PARAMETER_SELECTION_INVALID',
  'PARAMETER_SIZE_LIMIT',
  'PARAMETER_SOURCE_CHANGED',
  'PARAMETER_STORE_UNAVAILABLE',
  'PARAMETER_TEXT_CHOICE_INVALID',
  'PARAMETER_VERIFICATION_UNAVAILABLE',
  'PINNED_COMPONENT_REJECTED',
  'PRESENTATION_DEFAULTED',
  'PRESENTATION_EDIT_INVALID',
  'PRODUCT_BRIDGE_UNAVAILABLE',
  'PROGRAM_RESULT_MISMATCH',
  'PROPERTY_NOT_ALLOWED',
  'QUERY_MAPPING_ERROR',
  'REMOVE_COMPONENT_TYPE_UNSUPPORTED',
  'REPORT_HEADER_REQUIRED',
  'RESULT_EVIDENCE_MISSING',
  'ROW_NOT_FOUND',
  'RUNTIME_SUMMARY_CONFIG_REQUIRED',
  'SCHEMA_ERROR',
  'SCOPE_NOTE_REVIEW_REQUIRED',
  'SECTION_COMPONENTS_CHANGED',
  'SECTION_HEADER_PROTECTED',
  'SECTION_ID_CONFLICT',
  'SECTION_NOT_FOUND',
  'SERIES_NOT_FOUND',
  'SOURCE_FIELDS_INVALID',
  'SOURCE_ISOLATED_FOR_QUERY_PAGINATION',
  'SOURCE_ROW_EVIDENCE_REQUIRED',
  'STRUCTURE_BLOCK_BUDGET',
  'STRUCTURE_BLOCK_INVALID',
  'STRUCTURE_CHANGE_FIELD_INVALID',
  'STRUCTURE_CHANGE_RELATION_UNVERIFIED',
  'STRUCTURE_CHANGE_UNIT_INVALID',
  'STRUCTURE_COLUMN_REFERENCE_INVALID',
  'STRUCTURE_COMPONENT_INVALID',
  'STRUCTURE_DUPLICATE_FIELD',
  'STRUCTURE_FIELD_AMBIGUOUS',
  'STRUCTURE_FIELD_NOT_FOUND',
  'STRUCTURE_ID_CONFLICT',
  'STRUCTURE_INCOMPLETE_PROPORTION',
  'STRUCTURE_MATCH_UNSUPPORTED',
  'STRUCTURE_MIXED_MEASURE_UNITS',
  'STRUCTURE_PLAN_INVALID',
  'STRUCTURE_PRESENTATION_FIELDS_UNUSED',
  'STRUCTURE_PRESENTATION_UNSUPPORTED',
  'STRUCTURE_PRIMARY_FIELD_INVALID',
  'STRUCTURE_RESERVED_ID',
  'STRUCTURE_ROW_SELECTION_AMBIGUOUS',
  'STRUCTURE_ROW_SELECTION_UNVERIFIED',
  'STRUCTURE_SOURCE_NOT_FOUND',
  'STRUCTURE_UNUSED_DATA_REQUEST',
  'TABLE_LINK_SELECTION_CONFLICT',
  'TABLE_NAVIGATION_AMBIGUOUS',
  'TABLE_NAVIGATION_SHARED',
  'TABLE_REQUIRED',
  'TEMPLATE_CONTAINS_INITIAL_ROWS',
  'TEMPLATE_CONTAINS_INPUT',
  'TYPE_CHANGE_COMPUTED_SOURCE_UNSUPPORTED',
  'TYPE_CHANGE_REQUIRES_ROW_EVIDENCE',
  'TYPE_CHANGE_UNSUPPORTED',
  'UNKNOWN_INPUT',
  'WORK_BUSY',
  'WORK_STORE_UNAVAILABLE',
  'WORK_VERSION_CONFLICT',
];

const EXTRA_MULTISLOT_CODES = [
  'INPUT_INVALID',
  'TABLE_SLOT_CONFIGURATION_INVALID',
  'TABLE_SLOT_KEY_INVALID',
  'TABLE_SLOT_KEY_DUPLICATE',
  'TABLE_SLOT_EVIDENCE_REQUIRED',
  'TABLE_SLOT_PERIOD_MISMATCH',
  'TABLE_SLOT_INCOMPLETE',
  'TABLE_SLOT_PAGINATION_UNVERIFIED',
  'COMPOSE_RESULT_INVALID',
  'STRUCTURE_BLOCK_INVALID',
  'EDIT_RESULT_INVALID',
  'TABLE_SLOT_ALIGNMENT_COVERAGE',
  'PRESENTATION_DOUBLE_SCALE',
  'PRESENTATION_TOKENS_SCALE_CONFLICT',
  'PRESENTATION_SCALE_UNVERIFIED',
  'PRESENTATION_PERCENT_UNIT_CONFLICT',
  'PRESENTATION_INPUT_INVALID',
  'EVALUATION_CONTEXT_REQUIRED',
  'INVALID_EVALUATION_CONTEXT',
];

export const MULTISLOT_ERROR_CODES: string[] = [
  ...new Set([...EXTRA_MULTISLOT_CODES, ...ERROR_CODES]),
].sort();

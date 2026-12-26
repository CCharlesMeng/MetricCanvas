import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildComponentFieldManifest,
  type Component,
  type ComponentFieldManifestEntry,
  type ComponentType,
  componentFieldManifest,
  fieldSemanticRegistry,
  pageSchema,
} from '../src/internal';
import { interactionShape, visibilityShape } from '../src/schema/condition';
import { componentSchemas } from '../src/schema/component';

type JsonSchemaObject = Record<string, unknown>;

function asRecord(value: unknown): JsonSchemaObject | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonSchemaObject)
    : null;
}

function collectSchemaPropKeys(
  node: JsonSchemaObject | null,
  defs: Record<string, JsonSchemaObject>,
): Set<string> {
  const keys = new Set<string>();
  if (!node) {
    return keys;
  }
  if (typeof node.$ref === 'string' && node.$ref.startsWith('#/definitions/')) {
    return collectSchemaPropKeys(asRecord(defs[node.$ref.slice('#/definitions/'.length)]), defs);
  }
  const properties = asRecord(node.properties);
  if (properties) {
    for (const [key, raw] of Object.entries(properties)) {
      const propObj = asRecord(raw);
      const notObj = asRecord(propObj?.not);
      if (notObj && Object.keys(notObj).length === 0) {
        continue;
      }
      keys.add(key);
    }
  }
  let branches: unknown[] = [];
  if (Array.isArray(node.anyOf)) {
    branches = node.anyOf;
  } else if (Array.isArray(node.oneOf)) {
    branches = node.oneOf;
  } else {
    branches = [];
  }
  for (const branch of branches) {
    for (const key of collectSchemaPropKeys(asRecord(branch), defs)) {
      keys.add(key);
    }
  }
  return keys;
}

function extractPageSchemaComponentProps(): Record<string, string[]> {
  const root = pageSchema as unknown as JsonSchemaObject;
  const defs = (asRecord(root.definitions) ?? {}) as Record<string, JsonSchemaObject>;
  const result: Record<string, string[]> = {};
  for (const [defName, def] of Object.entries(defs)) {
    if (!defName.endsWith('Component')) {
      continue;
    }
    const props = asRecord(def.properties);
    const typeNode = asRecord(props?.type);
    const componentType = typeNode?.const;
    if (typeof componentType !== 'string') {
      continue;
    }
    result[componentType] = [...collectSchemaPropKeys(asRecord(props?.props), defs)].sort();
  }
  return result;
}

describe('field-semantics & ComponentFieldManifest: schema parity', (): void => {
  it('covers all 20 component types and matches pageSchema props 1:1', (): void => {
    // Compile-time parity check between ComponentType and Component['type'].
    const _parityA: ComponentType extends Component['type'] ? true : never = true;
    const _parityB: Component['type'] extends ComponentType ? true : never = true;
    expect(_parityA && _parityB).toBe(true);

    const schemaPropsByType = extractPageSchemaComponentProps();
    const expectedTypes = Object.keys(schemaPropsByType).sort();
    const manifestTypes = Object.keys(componentFieldManifest).sort();

    expect(expectedTypes).toHaveLength(20);
    expect(manifestTypes).toEqual(expectedTypes);
    expect(componentSchemas).toHaveLength(20);

    let totalFields = 0;
    for (const type of expectedTypes) {
      const entries = componentFieldManifest[type as ComponentType];
      const manifestKeys = Object.keys(entries).sort();
      expect(manifestKeys, `${type} props 集合必须与 pageSchema 严格一致`).toEqual(
        schemaPropsByType[type],
      );
      for (const [key, entry] of Object.entries(entries)) {
        expect(entry.key).toBe(key);
      }
      totalFields += manifestKeys.length;
    }

    expect(totalFields).toBe(204);
    expect(buildComponentFieldManifest()).toEqual(componentFieldManifest);
  });

  it('keeps z.toJSONSchema() output 100% unpolluted and identical to schema.json contract', (): void => {
    const contractPath = resolve(
      import.meta.dirname,
      '../../../contracts/metriccanvas/page/schema.json',
    );
    const committedSchema = JSON.parse(readFileSync(contractPath, 'utf8')) as unknown;
    expect(pageSchema).toEqual(committedSchema);

    const serialized = JSON.stringify(pageSchema);
    expect(serialized).not.toContain('semanticKind');
    expect(serialized).not.toContain('domainGroup');
    expect(serialized).not.toContain('fieldRole');
    expect(serialized).not.toContain('dataSlot');
    expect(serialized).not.toContain('acceptsDynamicText');
  });
});

describe('field-semantics & ComponentFieldManifest: contextual references', (): void => {
  it('resolves contextual references (pageFilter, tab, dataField roles)', (): void => {
    expect(componentFieldManifest.filterGroup.filterId).toMatchObject({
      semanticKind: 'ref.pageFilter',
      domainGroup: 'interaction',
      optional: false,
    });
    expect(componentFieldManifest.mapChart.hierarchyFilter).toMatchObject({
      semanticKind: 'ref.pageFilter',
      domainGroup: 'interaction',
      optional: true,
    });
    expect(componentFieldManifest.tabContainer.defaultTab).toMatchObject({
      semanticKind: 'ref.tab',
      domainGroup: 'interaction',
      optional: true,
    });

    const measureEntries: Array<[ComponentType, string]> = [
      ['rankingCard', 'valueField'],
      ['rankingDetailCard', 'valueField'],
      ['pieChart', 'valueField'],
      ['mapChart', 'valueField'],
      ['gauge', 'valueField'],
      ['rankingCard', 'changeField'],
      ['rankingDetailCard', 'changeField'],
    ];
    for (const [type, key] of measureEntries) {
      expect(componentFieldManifest[type][key], `${type}.${key}`).toMatchObject({
        semanticKind: 'ref.dataField',
        fieldRole: 'measure',
        dataSlot: 'main',
        domainGroup: 'data',
      });
    }

    const dimensionEntries: Array<[ComponentType, string]> = [
      ['barChart', 'categoryField'],
      ['lineChart', 'xField'],
      ['barChart', 'seriesField'],
      ['lineChart', 'seriesField'],
      ['pieChart', 'categoryField'],
      ['categoryBreakdown', 'categoryField'],
      ['mapChart', 'nameField'],
      ['rankingCard', 'nameField'],
      ['rankingDetailCard', 'nameField'],
    ];
    for (const [type, key] of dimensionEntries) {
      expect(componentFieldManifest[type][key], `${type}.${key}`).toMatchObject({
        semanticKind: 'ref.dataField',
        fieldRole: 'dimension',
        dataSlot: 'main',
        domainGroup: 'data',
      });
    }

    expect(componentFieldManifest.fieldText.field).toMatchObject({
      semanticKind: 'ref.dataField',
      fieldRole: 'any',
      dataSlot: 'main',
      optional: false,
    });
  });
});

describe('field-semantics & ComponentFieldManifest: literals, enums, text & presets', (): void => {
  it('classifies optional literals, short/long enums, multiline text, and presets', (): void => {
    expect(componentFieldManifest.barChart.variant).toMatchObject({
      semanticKind: 'toggle.optionalLiteral',
      literalValue: 'reportForecast',
      optional: true,
    });
    expect(componentFieldManifest.keyValuePanel.titleIcon).toMatchObject({
      semanticKind: 'toggle.optionalLiteral',
      literalValue: 'reward',
      optional: true,
    });
    expect(componentFieldManifest.pieChart.variant).toMatchObject({
      semanticKind: 'toggle.optionalLiteral',
      literalValue: 'compactRing',
      optional: true,
    });

    expect(componentFieldManifest.keyValuePanel.columns).toMatchObject({
      semanticKind: 'enum.long',
      enumValues: [1, 2, 3, 4, 6],
      optional: true,
    });

    const shortEnumChecks: Array<[ComponentType, string, readonly string[]]> = [
      ['filterGroup', 'align', ['left', 'right']],
      ['filterGroup', 'display', ['buttons', 'select']],
      ['table', 'fit', ['content', 'container']],
      ['pieChart', 'sort', ['asc', 'desc']],
      ['aiSummary', 'mode', ['provided', 'generated']],
      ['rankingDetailCard', 'tone', ['positive', 'negative', 'neutral']],
      ['mapChart', 'scatter', ['point', 'effect']],
      ['mapChart', 'map', ['china', 'world']],
    ];
    for (const [type, key, values] of shortEnumChecks) {
      expect(componentFieldManifest[type][key], `${type}.${key}`).toMatchObject({
        semanticKind: 'enum.short',
        enumValues: values,
      });
    }

    expect(componentFieldManifest.metricCard.variant.semanticKind).toBe('enum.long');
    expect(componentFieldManifest.fieldText.variant.semanticKind).toBe('enum.long');
    expect(componentFieldManifest.text.variant.semanticKind).toBe('enum.long');

    expect(componentFieldManifest.text.body).toMatchObject({
      semanticKind: 'textValue.multiline',
      acceptsDynamicText: true,
    });
    expect(componentFieldManifest.aiSummary.body).toMatchObject({
      semanticKind: 'textValue.multiline',
    });
    expect(componentFieldManifest.aiSummary.body.acceptsDynamicText).toBeUndefined();
    expect(componentFieldManifest.aiSummary.promptTemplate).toMatchObject({
      semanticKind: 'textValue.multiline',
      nonEmpty: true,
    });

    expect(componentFieldManifest.pieChart.ring).toMatchObject({
      semanticKind: 'number.preset',
      domainGroup: 'appearance',
      optional: true,
    });
  });
});

describe('field-semantics & ComponentFieldManifest: collections, conditions & actions', (): void => {
  it('classifies ordered collections, visibility conditions, and interaction actions', (): void => {
    const orderedWithMin1: Array<[ComponentType, string]> = [
      ['table', 'columns'],
      ['categoryBreakdown', 'columns'],
      ['barChart', 'series'],
      ['lineChart', 'series'],
      ['metricCard', 'rows'],
      ['metricCard', 'secondaryRows'],
      ['tabContainer', 'tabs'],
      ['compositeCard', 'components'],
      ['iocHeader', 'components'],
      ['keyValuePanel', 'items'],
      ['reportHeader', 'exportButtons'],
      ['reportHeader', 'filterIds'],
      ['iocHeader', 'filterIds'],
      ['filterGroup', 'options'],
    ];
    for (const [type, key] of orderedWithMin1) {
      expect(componentFieldManifest[type][key], `${type}.${key}`).toMatchObject({
        semanticKind: 'collection.ordered',
        minItems: 1,
      });
    }
    expect(componentFieldManifest.reportHeader.tags.semanticKind).toBe('collection.ordered');
    expect(componentFieldManifest.rankingDetailCard.badgeFields.semanticKind).toBe(
      'collection.ordered',
    );
    expect(componentFieldManifest.rankingDetailCard.details.semanticKind).toBe('object.structured');

    expect(componentFieldManifest.table.rowVisibleWhen).toMatchObject({
      semanticKind: 'condition.visibility',
      domainGroup: 'interaction',
      optional: true,
    });
    expect(fieldSemanticRegistry.get(visibilityShape.visibleWhen.unwrap())?.semanticKind).toBe(
      'condition.visibility',
    );
    expect(fieldSemanticRegistry.get(interactionShape.enabledWhen.unwrap())?.semanticKind).toBe(
      'condition.visibility',
    );

    expect(componentFieldManifest.button.action).toMatchObject({
      semanticKind: 'action.interaction',
      domainGroup: 'interaction',
      optional: false,
    });
    expect(componentFieldManifest.barChart.actions).toMatchObject({
      semanticKind: 'action.interaction',
      domainGroup: 'interaction',
      optional: true,
    });
  });
});

describe('field-semantics & ComponentFieldManifest: bounds, formats & deprecations', (): void => {
  it('extracts numeric bounds, value format presets, dynamic text flags, and deprecated flags', (): void => {
    expect(componentFieldManifest.table.height).toMatchObject({
      semanticKind: 'number.bounded',
      min: 1,
      optional: true,
    });
    expect(componentFieldManifest.text.maxWidth).toMatchObject({
      semanticKind: 'number.bounded',
      min: 1,
      optional: true,
    });

    expect(componentFieldManifest.pieChart.format).toMatchObject({
      semanticKind: 'format.valuePreset',
      domainGroup: 'data',
      optional: true,
    });
    expect(componentFieldManifest.pieChart.format.enumValues?.length).toBeGreaterThan(3);

    expect(componentFieldManifest.reportHeader.title).toMatchObject({
      semanticKind: 'textValue.short',
      domainGroup: 'identity',
      optional: false,
      acceptsDynamicText: true,
      nonEmpty: true,
    });

    const deprecatedAiFields: ComponentFieldManifestEntry[] = [
      componentFieldManifest.aiSummary.mode,
      componentFieldManifest.aiSummary.initial,
      componentFieldManifest.aiSummary.relatedDataSource,
      componentFieldManifest.aiSummary.relatedData,
    ];
    for (const entry of deprecatedAiFields) {
      expect(entry.deprecated, entry.key).toBe(true);
      expect(entry.domainGroup, entry.key).toBe('internal');
    }
  });
});

import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import inlineReport from '../fixtures/contract-valid/inline-report.json';
import legacyLayoutDashboard from '../fixtures/contract-valid/legacy-layout-dashboard.json';
import queryDashboard from '../fixtures/contract-valid/query-dashboard.json';
import tabContentTable from '../fixtures/contract-valid/tab-content-table.json';
import { pageAuthoringSchema, pageSchema, versionPolicy } from '../src/internal';

type SchemaNode = Record<string, unknown>;

const ajv = new Ajv({ allErrors: true, strict: false });
const validateCompat = ajv.compile(pageSchema as SchemaNode);
const validateAuthoring = ajv.compile(pageAuthoringSchema as SchemaNode);

function walkSchema(node: unknown, visit: (obj: SchemaNode) => void): void {
  if (Array.isArray(node)) {
    for (const item of node) walkSchema(item, visit);
    return;
  }
  if (typeof node !== 'object' || node === null) return;
  const record = node as SchemaNode;
  visit(record);
  for (const value of Object.values(record)) walkSchema(value, visit);
}

function collectDefinitionRefs(node: unknown, skipTopDefinitions = false): Set<string> {
  const refs = new Set<string>();
  function scan(value: unknown, isRoot: boolean): void {
    if (Array.isArray(value)) {
      for (const item of value) scan(item, false);
      return;
    }
    if (typeof value !== 'object' || value === null) return;
    const record = value as SchemaNode;
    if (typeof record.$ref === 'string' && record.$ref.startsWith('#/definitions/')) {
      refs.add(record.$ref.slice('#/definitions/'.length));
    }
    for (const [key, child] of Object.entries(record)) {
      if (isRoot && skipTopDefinitions && key === 'definitions') continue;
      scan(child, false);
    }
  }
  scan(node, true);
  return refs;
}

function canonicalPage(base: unknown): Record<string, unknown> {
  const clone = structuredClone(base) as Record<string, unknown>;
  clone.schemaVersion = versionPolicy.current;
  delete clone.layoutForm;
  delete clone.dashboardToolbar;
  delete clone.iocHeader;
  return clone;
}

describe('pageAuthoringSchema 双视图 Schema 派生', () => {
  it('可被 Ajv 编译且拥有独立的 authoring $id 与单一当前版本 const', () => {
    expect(pageAuthoringSchema.$id).toBe(
      `https://metriccanvas/page/authoring/v${versionPolicy.current}`,
    );
    const props = pageAuthoringSchema.properties as Record<string, SchemaNode>;
    expect(props.schemaVersion).toEqual({
      type: 'string',
      const: versionPolicy.current,
      description: expect.stringContaining(versionPolicy.current),
    });
    expect(props.schemaVersion.enum).toBeUndefined();
    expect(props.layoutForm).toBeUndefined();
    expect(props.dashboardToolbar).toBeUndefined();
    expect(props.iocHeader).toBeUndefined();
  });

  it('不包含任何 deprecated: true 节点，且无悬空 $ref 或孤立 definitions', () => {
    const deprecatedHits: SchemaNode[] = [];
    walkSchema(pageAuthoringSchema, (obj) => {
      if (obj.deprecated === true) deprecatedHits.push(obj);
    });
    expect(deprecatedHits).toEqual([]);

    const definitions = (pageAuthoringSchema.definitions ?? {}) as Record<string, SchemaNode>;
    expect(definitions.dashboardToolbar).toBeUndefined();
    expect(definitions.aiSummaryRelatedDataDefinition).toBeUndefined();
    expect(definitions.aiSummaryRelatedField).toBeUndefined();

    // Every $ref must resolve to an existing definition.
    const allRefs = collectDefinitionRefs(pageAuthoringSchema, false);
    for (const name of allRefs) {
      expect(Object.hasOwn(definitions, name), `dangling $ref #/definitions/${name}`).toBe(true);
    }

    // Every definition must be transitively reachable from root.
    const reachable = new Set<string>();
    const queue = [...collectDefinitionRefs(pageAuthoringSchema, true)];
    for (const name of queue) reachable.add(name);
    for (let i = 0; i < queue.length; i++) {
      const current = queue[i]!;
      for (const next of collectDefinitionRefs(definitions[current], false)) {
        if (!reachable.has(next)) {
          reachable.add(next);
          queue.push(next);
        }
      }
    }
    const orphans = Object.keys(definitions).filter((name) => !reachable.has(name));
    expect(orphans).toEqual([]);
  });

  it('规范态页面通过 pageAuthoringSchema，历史版本号与废弃字段被拒绝', () => {
    const validReport = canonicalPage(inlineReport);
    expect(validateAuthoring(validReport), JSON.stringify(validateAuthoring.errors)).toBe(true);

    const validDashboard = canonicalPage(queryDashboard);
    expect(validateAuthoring(validDashboard), JSON.stringify(validateAuthoring.errors)).toBe(true);

    // Rejects legacy schemaVersion
    const legacyVersion = { ...validReport, schemaVersion: '6.5' };
    expect(validateAuthoring(legacyVersion)).toBe(false);
    expect(validateCompat(legacyVersion)).toBe(true);

    // Rejects deprecated root fields: layoutForm, dashboardToolbar, root iocHeader
    for (const legacyField of [
      { layoutForm: 'dashboard' },
      { dashboardToolbar: 'hidden' },
      { iocHeader: { back: true } },
    ]) {
      const withLegacy = { ...validReport, ...legacyField };
      expect(validateAuthoring(withLegacy)).toBe(false);
      expect(validateCompat(withLegacy)).toBe(true);
    }

    // Rejects deprecated tabItem.component while accepting tabItem.components
    const legacyTab = canonicalPage(tabContentTable);
    expect(validateAuthoring(legacyTab)).toBe(false);
    expect(validateCompat(legacyTab)).toBe(true);

    const canonicalTab = structuredClone(legacyTab) as any;
    for (const tab of canonicalTab.sections[0].components[0].props.tabs) {
      tab.components = [tab.component];
      delete tab.component;
    }
    expect(validateAuthoring(canonicalTab), JSON.stringify(validateAuthoring.errors)).toBe(true);

    // Rejects deprecated table pagination.numbered
    const withNumbered = canonicalPage(queryDashboard) as any;
    const table = withNumbered.sections[0].components.find((c: any) => c.type === 'table');
    table.props.pagination = { mode: 'local', pageSize: 10, numbered: true };
    expect(validateAuthoring(withNumbered)).toBe(false);
    expect(validateCompat(withNumbered)).toBe(true);

    // Rejects deprecated aiSummary legacy props (mode, initial, relatedDataSource, relatedData)
    const aiSummaryBase = {
      ...validReport,
      sections: [
        {
          id: 'summary-sec',
          components: [
            {
              id: 'summary',
              type: 'aiSummary',
              layout: { span: 12 },
              props: { body: '摘要内容' },
            },
          ],
        },
      ],
    };
    expect(validateAuthoring(aiSummaryBase), JSON.stringify(validateAuthoring.errors)).toBe(true);
    for (const deprecatedProp of [
      { mode: 'provided' },
      { initial: { body: 'cached', inputKey: 'k1' } },
      { relatedDataSource: ['overview'] },
      {
        relatedData: {
          overview: {
            source: 'overview',
            description: 'legacy',
            fields: [{ field: 'gmv', term: 'GMV' }],
          },
        },
      },
    ]) {
      const mutated = structuredClone(aiSummaryBase) as any;
      Object.assign(mutated.sections[0].components[0].props, deprecatedProp);
      expect(validateAuthoring(mutated)).toBe(false);
      expect(validateCompat(mutated)).toBe(true);
    }
    // Rejects deprecated timeWindow kind: 'toDate' while keeping yearToDate
    const timeWindowDefs = (pageAuthoringSchema.definitions as Record<string, SchemaNode>)
      .timeWindow;
    const timeWindowBranches = (timeWindowDefs.oneOf as SchemaNode[]).map(
      (branch) => (branch.properties as Record<string, SchemaNode>).kind.const,
    );
    expect(timeWindowBranches).toEqual(['period', 'lastN', 'yearToDate', 'monthToDate']);
  });

  it('pageSchema 兼容视图语义保持不变，继续接受历史页面夹具', () => {
    expect(validateCompat(structuredClone(legacyLayoutDashboard))).toBe(true);
    expect(validateCompat(structuredClone(tabContentTable))).toBe(true);
    expect(validateCompat(structuredClone(inlineReport))).toBe(true);
  });
});

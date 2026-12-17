import fs from 'node:fs';
import { readFileSync } from 'node:fs';
import type { RawPageFixture, RawSourceFixture } from './fixtures/raw-page';
import { describe, expect, it } from 'vitest';
import recordJoin from '../fixtures/contract-valid/record-join-query-params.json';
import legacyJoin from '../fixtures/contract-valid/paged-join-page.json';
import oldJoin from '../fixtures/contract-valid/paged-join-page.json';
import __m_fixture_3 from '../fixtures/contract-valid/paged-join-page.json';
import { parsePage, versionPolicy, migrateParamBindings } from '../src';
import compositeUnion from '../fixtures/contract-valid/paged-union-composite-key.json';
import __m_legacy_2 from '../fixtures/contract-valid/paged-union-page.json';
import __m_fixture_2 from '../fixtures/contract-valid/paged-union-page.json';
import {
  affectedSourceIds,
  definitionSourceIds,
  queryResultDependencies,
  tableColumnNavigation,
  reconcilePagedJoinView,
  type PagedJoinDataSource,
  type TableQueryView,
} from '../src/internal';
import { parsePage as __m_parsePage_2, validate } from '../src/validate';
import { computeDependencies, computeOutputFields, type ComputeOperator } from '../src/compute';
import __m_document_2 from '../../../pages/capabilities/table/table-joins-union-and-recovery.json';
import __m_document_3 from '../../../pages/capabilities/table/table-joins-union-and-recovery.json';
import __m_fixture_4 from '../fixtures/contract-valid/paged-union-generated-key.json';
import { requiredFixture } from './fixtures/required-fixture';

describe('record-join-query-params', (): void => {
  describe('record join member query parameters', (): void => {
    it('accepts independent domain and supplemental query parameters without mutating the page', (): void => {
      const before = structuredClone(recordJoin);
      expect(parsePage(recordJoin).errors).toEqual([]);
      expect(recordJoin).toEqual(before);
    });
    it('accepts independent parameters in explicit query pagination records', (): void => {
      const page = structuredClone(recordJoin);
      const source = page.dataSources.joined.source;
      const { fallback: _fallback, records: _records, ...rest } = source;
      const updated = {
        ...page,
        schemaVersion: '6.76',
        dataSources: {
          ...page.dataSources,
          joined: {
            ...page.dataSources.joined,
            source: {
              ...rest,
              pagination: { mode: 'query', pageSize: 2, batchSize: 2 },
              records: { maxBytes: 67108864, timeoutMs: 60000 },
            },
          },
        },
      };
      expect(parsePage(updated).errors).toEqual([]);
    });
    it('keeps the all-member parameter requirement for non-record joins', (): void => {
      const meeting = legacyJoin.dataSources['office-meeting'];
      const page = {
        ...legacyJoin,
        params: {
          query: { dimensions: [{ id: 'approver-name', dim_name: '审批人姓名', required: false }] },
        },
        dataSources: {
          ...legacyJoin.dataSources,
          'office-meeting': {
            ...meeting,
            source: {
              ...meeting.source,
              query: {
                ...meeting.source.query,
                paramBindings: {
                  'approver-name': { target: 'dimension', queryField: '审批人姓名' },
                },
              },
            },
          },
        },
      };
      expect(parsePage(page).errors).toContainEqual(
        expect.objectContaining({ message: '每个成员必须显式消费全部组合查询参数' }),
      );
    });
    it('still rejects undeclared member query parameters', (): void => {
      const page = structuredClone(recordJoin);
      page.params.query.dimensions = [];
      expect(parsePage(page).ok).toBe(false);
    });
    it('still requires members to consume shared business filters', (): void => {
      const page = {
        ...recordJoin,
        filters: [{ id: 'region', type: 'dimension', dimension: 'region' }],
        dataSources: {
          ...recordJoin.dataSources,
          decisions: {
            ...recordJoin.dataSources.decisions,
            source: {
              ...recordJoin.dataSources.decisions.source,
              query: {
                ...recordJoin.dataSources.decisions.source.query,
                filterBindings: { region: { target: 'dimension', queryField: '地区部' } },
              },
            },
          },
        },
      };
      expect(parsePage(page).errors).toContainEqual(
        expect.objectContaining({ message: '每个成员必须显式消费全部组合业务筛选' }),
      );
    });
    it('accepts member-local inline object parameter references', (): void => {
      const query = recordJoin.dataSources.decisions.source.query;
      const { paramBindings: _bindings, ...rest } = query;
      const page = {
        ...recordJoin,
        params: {
          query: {
            dimensions: recordJoin.params.query.dimensions.map(
              (p): { required: boolean; id: string; dim_name: string; label: string } => ({
                ...p,
                required: p.id === 'approver-name',
              }),
            ),
          },
        },
        dataSources: {
          ...recordJoin.dataSources,
          decisions: {
            ...recordJoin.dataSources.decisions,
            source: {
              ...recordJoin.dataSources.decisions.source,
              query: {
                ...rest,
                body: {
                  dsl_list: [
                    {
                      ...query.body.dsl_list[0],
                      filter: {
                        fields: [
                          {
                            field_name: '审批人姓名',
                            value_list: { param: 'approver-name' },
                            operator: '=',
                          },
                        ],
                      },
                    },
                  ],
                },
              },
            },
          },
        },
      };
      expect(parsePage(page).errors).toEqual([]);
    });
  });
});

describe('paged-union-composite-key', (): void => {
  const legacy = __m_legacy_2;
  const document = (): typeof compositeUnion => structuredClone(compositeUnion);
  const contract = (
    d: ReturnType<typeof document>,
  ): typeof compositeUnion.dataSources.opinions.source.members.contract =>
    d.dataSources.opinions.source.members.contract;

  describe('pagedUnion composite identity contract', (): void => {
    it('accepts ordered raw dimension references, preserves the input and keeps legacy declarations readable', (): void => {
      const d = document();
      const before = JSON.stringify(d);
      expect(parsePage(d).errors).toEqual([]);
      expect(JSON.stringify(d)).toBe(before);
      expect(parsePage(legacy).errors).toEqual([]);
    });
    it.each(['6.71', '5.4'])('rejects composite identity under %s', (schemaVersion): void => {
      const parsed = parsePage({ ...document(), schemaVersion });
      expect(parsed.ok).toBe(false);
      expect(
        parsed.errors.some(
          (error): boolean => error.path.includes('schemaVersion') || error.message.includes('6.72'),
        ),
      ).toBe(true);
    });
    it.each([
      [],
      ['contract-approver'],
      ['contract-approver', 'contract-approver'],
      ['contract-approver', 'missing'],
      ['contract-approver', 'contract-decisionCount'],
    ])('rejects invalid fields %j', (...fields): void => {
      const d = document();
      contract(d).rowKeyFields = fields;
      expect(parsePage(d).ok).toBe(false);
    });
    it('rejects simultaneous scalar and composite declarations and nullable key fields', (): void => {
      const both = document();
      Object.assign(contract(both), { rowKey: 'contract-localRowId' });
      expect(parsePage(both).ok).toBe(false);
      const nullable = document();
      nullable.dataSources.contract.fields['contract-office'].nullable = true;
      expect(
        parsePage(nullable).errors.some((error): boolean => error.path.endsWith('/rowKeyFields/1')),
      ).toBe(true);
    });
    it('validates captured identities by member, tuple length, position types and nonempty values', (): void => {
      const d = document();
      const row = {
        rowKey: '',
        memberId: 'contract',
        localRowId: '001',
        approverId: 'P01',
        approver: '审批人甲',
        regionId: 'R01',
        region: '示例东区',
        officeId: 'O01',
        office: '示例一处',
        roleId: 'ROLE01',
        role: '业务审核',
        decisionCount: 120,
        validOpinionCount: 90,
        validOpinionRate: 63,
        businessType: '合同',
        missingNote: '合同专属说明',
      };
      const initial = {
        capturedAt: '2026-10-29T00:00:00Z',
        rows: [row],
        totalCount: 1,
        view: {
          pageIndex: 0,
          pageSize: 20,
          sort: [{ field: 'decisionCount', direction: 'desc' }],
          predicates: [],
        },
      };
      Object.assign(d.dataSources.opinions.source, { initial });
      for (const key of [
        ['审批人甲', '示例一处'],
        ['审批人甲'],
        ['审批人甲', 1],
        ['审批人甲', null],
        ['审批人甲', '  '],
        '审批人甲',
      ]) {
        row.rowKey = JSON.stringify(['contract', key]);
        expect(parsePage(d).ok).toBe(
          Array.isArray(key) && key.length === 2 && key[1] === '示例一处',
        );
      }
      row.rowKey = JSON.stringify(['unknown', ['审批人甲', '示例一处']]);
      expect(parsePage(d).ok).toBe(false);
      row.rowKey = JSON.stringify(['contract', ['审批人甲', '示例一处']]);
      initial.totalCount = 2;
      initial.rows.push({ ...row, rowKey: '["contract", ["审批人甲", "示例一处"]]' });
      expect(parsePage(d).errors.some((error): boolean => error.message.includes('组合行键不得重复'))).toBe(
        true,
      );
    });

    it('accepts initial.view.sort with equivalent rules in different object key insertion order while preserving array order', (): void => {
      const d = document();
      const row = {
        rowKey: '["contract", ["审批人甲", "示例一处"]]',
        memberId: 'contract',
        localRowId: '001',
        approverId: 'P01',
        approver: '审批人甲',
        regionId: 'R01',
        region: '示例东区',
        officeId: 'O01',
        office: '示例一处',
        roleId: 'ROLE01',
        role: '业务审核',
        decisionCount: 120,
        validOpinionCount: 90,
        validOpinionRate: 63,
        businessType: '合同',
        missingNote: '合同专属说明',
      };
      d.dataSources.opinions.source.ordering.default = [
        { field: 'decisionCount', direction: 'desc' },
        { field: 'approver', direction: 'asc' },
      ];
      Object.assign(d.dataSources.opinions.source, {
        initial: {
          capturedAt: '2026-10-29T00:00:00Z',
          rows: [row],
          totalCount: 1,
          view: {
            pageIndex: 0,
            pageSize: 20,
            sort: [
              { direction: 'desc', field: 'decisionCount' },
              { direction: 'asc', field: 'approver' },
            ],
            predicates: [],
          },
        },
      });
      expect(parsePage(d).errors).toEqual([]);

      const swappedOrder = structuredClone(d);
      (
        swappedOrder.dataSources.opinions.source as unknown as {
          initial: { view: { sort: Array<{ direction: string; field: string }> } };
        }
      ).initial.view.sort = [
        { direction: 'asc', field: 'approver' },
        { direction: 'desc', field: 'decisionCount' },
      ];
      expect(
        parsePage(swappedOrder).errors.some((error): boolean =>
          error.message.includes('组合初始行必须匹配默认视图'),
        ),
      ).toBe(true);
    });
  });
});

describe('paged-union', (): void => {
  const fixture = __m_fixture_2;
  describe('pagedUnion result field contract', (): void => {
    it('is version-gated and separates definition invalidation from result dependencies', (): void => {
      const parsed = parsePage(fixture);
      expect(parsed.errors).toEqual([]);
      if (!parsed.ok) {
        throw Error('fixture');
      }
      expect(parsePage({ ...fixture, schemaVersion: '6.58' }).ok).toBe(false);
      expect(parsePage({ ...fixture, schemaVersion: versionPolicy.current }).ok).toBe(true);
      expect(definitionSourceIds(parsed.page.dataSources.opinions)).toEqual([
        'contract',
        'commercial',
      ]);
      expect(queryResultDependencies(parsed.page.dataSources.opinions)).toEqual([]);
      expect(affectedSourceIds(parsed.page.dataSources, ['contract']).has('opinions')).toBe(true);
    });
    it('preserves the union capability floor during explicit parameter migration', (): void => {
      const result = migrateParamBindings(fixture);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.document.schemaVersion).toBe('6.119');
        expect(parsePage(result.document).ok).toBe(true);
      }
    });
    it('resolves navigation by row source and leaves unmatched sources as plain text', (): void => {
      const parsed = parsePage(fixture);
      if (!parsed.ok) {
        throw Error('fixture');
      }
      const table = parsed.page.sections[0].components[0];
      if (table.type !== 'table') {
        throw Error('table');
      }
      const column = table.props.columns[0];
      if (column.kind === 'group') {
        throw Error('column');
      }
      expect(tableColumnNavigation(column, { memberId: 'contract' })?.href).toBe(
        '/pages/multi-source-contract-detail',
      );
      expect(tableColumnNavigation(column, { memberId: 'commercial' })?.href).toBe(
        '/pages/multi-source-commercial-detail',
      );
      expect(tableColumnNavigation(column, { memberId: 'missing' })).toBeUndefined();
      expect(tableColumnNavigation(column, { memberId: 'constructor' })).toBeUndefined();
    });
    it.each([
      'missing-source',
      'prototype-source',
      'missing-projection',
      'unknown-projection',
      'incompatible-unit',
      'nonnullable-null',
      'invalid-key',
      'member-window',
      'shared-consumer',
      'nested-member',
      'navigation-unknown-field',
      'navigation-unsafe-href',
    ])('rejects %s', (kind): void => {
      const document = structuredClone(fixture);
      const source = document.dataSources.opinions.source;
      if (kind === 'missing-source') {
        source.members.contract.source = 'missing';
      }
      if (kind === 'prototype-source') {
        source.members.contract.source = 'constructor';
      }
      if (kind === 'missing-projection') {
        Reflect.deleteProperty(source.members.contract.projection, 'approver');
      }
      if (kind === 'unknown-projection') {
        source.members.contract.projection.approver.field = 'missing';
      }
      if (kind === 'incompatible-unit') {
        Object.assign(document.dataSources.contract.fields['contract-decisionCount'], {
          unit: '万元',
        });
      }
      if (kind === 'nonnullable-null') {
        Object.assign(document.dataSources.opinions.fields.missingNote, { nullable: false });
      }
      if (kind === 'invalid-key') {
        source.members.contract.rowKey = 'contract-decisionCount';
      }
      if (kind === 'member-window') {
        Object.assign(document.dataSources.contract.source.query.body.dsl_list[0].order, {
          limit: 10,
        });
      }
      if (kind === 'shared-consumer') {
        const second = structuredClone(document.sections[0].components[0]);
        second.id = 'second';
        document.sections[0].components.push(second);
      }
      if (kind === 'nested-member') {
        source.members.contract.source = 'opinions';
      }
      if (kind === 'navigation-unknown-field') {
        requiredFixture(
          document.sections[0].components[0].props.columns[0].navigateBySource,
          'navigateBySource',
        ).field = 'missing';
      }
      if (kind === 'navigation-unsafe-href') {
        requiredFixture(
          document.sections[0].components[0].props.columns[0].navigateBySource,
          'navigateBySource',
        ).cases.contract.href = 'javascript:alert(1)';
      }
      expect(parsePage(document).ok).toBe(false);
    });
  });
});

describe('record-join', (): void => {
  const parseFixturePage = __m_parsePage_2;
  const original: RawPageFixture<{
    'rejection-overview': {
      fields: Record<string, Record<string, unknown>>;
      source: {
        members: Record<string, { notApplicableFilters?: string[] }>;
        records: { maxRows?: unknown; timeFilters?: unknown };
      };
    };
  }> = JSON.parse(
    fs.readFileSync(
      new URL('../fixtures/compat/business-rejection-details.json', import.meta.url),
      'utf8',
    ),
  );
  const root = 'rejection-overview';
  describe('record join protocol', (): void => {
    it('accepts the business page and preserves the input', (): void => {
      const page = structuredClone(original);
      expect(parseFixturePage(page).errors).toEqual([]);
      expect(page).toEqual(original);
    });
    it('requires the records capability version', (): void => {
      const page = structuredClone(original);
      page.schemaVersion = '6.65';
      expect(parseFixturePage(page).ok).toBe(false);
    });
    it('requires explicit exclusion of the local time filter from the basic member', (): void => {
      const page = structuredClone(original);
      delete page.dataSources[root].source.members.basic.notApplicableFilters;
      expect(parseFixturePage(page).errors).toContainEqual(
        expect.objectContaining({
          path: `/dataSources/${root}/source/members/basic/source`,
          message: '每个成员必须显式消费全部组合业务筛选',
        }),
      );
    });
    it.each(['unknown', 'consumed', 'domain', 'non-time', 'basic-time', 'numeric-id'])(
      'rejects invalid %s configuration',
      (kind): void => {
        const page = structuredClone(original);
        const source = page.dataSources[root].source;
        if (kind === 'unknown') {
          requiredFixture(source.members.basic.notApplicableFilters, 'notApplicableFilters').push(
            'missing',
          );
        }
        if (kind === 'consumed') {
          requiredFixture(source.members.basic.notApplicableFilters, 'notApplicableFilters').push(
            'region',
          );
        }
        if (kind === 'domain') {
          source.members.rejection.notApplicableFilters = ['mtime'];
        }
        if (kind === 'non-time') {
          source.records.timeFilters = {
            region: { field: 'biz-approve-time', valueFormat: 'datetime' },
          };
        }
        if (kind === 'basic-time') {
          source.records.timeFilters = { mtime: { field: 'life-status', valueFormat: 'datetime' } };
        }
        if (kind === 'numeric-id') {
          page.dataSources[root].fields['record-id'].type = 'number';
        }
        expect(parseFixturePage(page).ok).toBe(false);
      },
    );
  });

  describe('optional record row budget', (): void => {
    it('requires 6.69 when maxRows is omitted and preserves explicit limits on old pages', (): void => {
      const page = structuredClone(original);
      expect(parseFixturePage(page).ok).toBe(true);
      page.schemaVersion = '6.68';
      expect(parseFixturePage(page).errors).toContainEqual(
        expect.objectContaining({
          type: 'SCHEMA_ERROR',
          path: '/dataSources/rejection-overview',
          message: expect.stringContaining('6.69'),
        }),
      );
      page.dataSources[root].source.records.maxRows = undefined;
      expect(parseFixturePage(page).ok).toBe(false);
      page.dataSources[root].source.records.maxRows = 100000;
      expect(parseFixturePage(page).ok).toBe(true);
    });
    it.each([null, 0, -1, 1.5, 100001])(
      'rejects invalid explicit row budget %s',
      (maxRows): void => {
        const page = structuredClone(original);
        page.dataSources[root].source.records.maxRows = maxRows;
        expect(parseFixturePage(page).ok).toBe(false);
      },
    );
  });
});

describe('union-keys', (): void => {
  type UnionPage = RawPageFixture<{
    combined: {
      source: { rows: unknown[] };
      compute: [
        Extract<ComputeOperator, { op: 'unionKeys' }> & { source?: string },
        ...ComputeOperator[],
      ];
    };
    a: RawSourceFixture<Record<string, unknown>> & {
      source: { query?: { language: string; body: { dsl_list: Array<Record<string, unknown>> } } };
    };
    b: RawSourceFixture<Record<string, unknown>>;
  }>;
  const fixture = (): UnionPage =>
    JSON.parse(
      readFileSync(
        new URL('../fixtures/contract-valid/union-keys-demo.json', import.meta.url),
        'utf8',
      ),
    );

  describe('6.74 组织键并集协议', (): void => {
    it('接受正式 sources/keys 声明，并把所有依赖及产出键纳入图', (): void => {
      const page = fixture();
      expect(validate(page)).toEqual([]);
      expect(page.dataSources.combined.compute[0]).toEqual({
        op: 'unionKeys',
        sources: ['a', 'b'],
        keys: ['org'],
      });
      expect(computeDependencies(page.dataSources.combined.compute)).toEqual(['a', 'b']);
      expect(computeOutputFields(page.dataSources.combined.compute)).toEqual([
        'org',
        'a',
        'b',
        'total',
      ]);
      expect(
        validate({ ...page, schemaVersion: '6.73' }).some((e): boolean => e.message.includes('6.74')),
      ).toBe(true);
    });
    it.each([
      [
        '未知源',
        (p: ReturnType<typeof fixture>): number =>
          p.dataSources.combined.compute[0].sources.push('missing'),
      ],
      [
        '自循环',
        (p: ReturnType<typeof fixture>): number =>
          p.dataSources.combined.compute[0].sources.push('combined'),
      ],
      [
        '重复源',
        (p: ReturnType<typeof fixture>): number =>
          p.dataSources.combined.compute[0].sources.push('a'),
      ],
      ['空源', (p: ReturnType<typeof fixture>): never[] => (p.dataSources.combined.compute[0].sources = [])],
      [
        '重复键',
        (p: ReturnType<typeof fixture>): number =>
          p.dataSources.combined.compute[0].keys.push('org'),
      ],
      ['无键', (p: ReturnType<typeof fixture>): never[] => (p.dataSources.combined.compute[0].keys = [])],
      [
        '错误属性名',
        (p: ReturnType<typeof fixture>): string => (p.dataSources.combined.compute[0].source = 'a'),
      ],
      [
        '键类型失配',
        (p: ReturnType<typeof fixture>): string => (p.dataSources.b.fields.org.type = 'number'),
      ],
      [
        '键角色失配',
        (p: ReturnType<typeof fixture>): string => (p.dataSources.b.fields.org.role = 'measure'),
      ],
      [
        '伪造输入行',
        (p: ReturnType<typeof fixture>): number =>
          p.dataSources.combined.source.rows.push({ org: '假行' }),
      ],
      [
        '非首位算子',
        (p: ReturnType<typeof fixture>): unknown[] => p.dataSources.combined.compute.reverse(),
      ],
    ])('拒绝%s', (_, change): void => {
      const page = fixture();
      change(page);
      expect(validate(page).length).toBeGreaterThan(0);
    });
    it('查询依赖须完整，窗口查询不可进入组织并集', (): void => {
      const page = fixture();
      page.dataSources.a.fields.org.queryField = '组织';
      page.dataSources.a.fields.value.queryField = '得分';
      page.dataSources.a.source = {
        type: 'query',
        query: {
          language: 'dqe',
          body: { dsl_list: [{ output_dims: ['组织'], output_metrics: ['得分'] }] },
        },
      };
      expect(validate(page).some((e): boolean => e.message.includes('完整行集'))).toBe(true);
      page.dataSources.a.source.resultScope = 'complete';
      expect(validate(page)).toEqual([]);
      requiredFixture(page.dataSources.a.source.query, 'query').body.dsl_list[0].order = {
        limit: 1,
      };
      expect(validate(page).some((e): boolean => e.message.includes('完整行集'))).toBe(true);
    });
  });
});

describe('paged-join-query', (): void => {
  const document = __m_document_2;
  const records = document;

  function withSource(changes: Record<string, unknown>): typeof document {
    return {
      ...document,
      dataSources: {
        ...document.dataSources,
        'pjod-projects': {
          ...document.dataSources['pjod-projects'],
          source: { ...document.dataSources['pjod-projects'].source, ...changes },
        },
      },
    };
  }
  it('gates the explicit pagination capability and preserves legacy declarations', (): void => {
    expect(parsePage(document).ok).toBe(true);
    expect(parsePage(records).ok).toBe(true);
    expect(parsePage(oldJoin).ok).toBe(true);
    expect(parsePage({ ...document, schemaVersion: '6.75' }).ok).toBe(false);
  });
  it('requires both sizes explicitly while authoring defaults to ten', (): void => {
    expect(parsePage(withSource({ pagination: { mode: 'query' } })).ok).toBe(false);
    const parsed = parsePage(document);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      throw Error('page');
    }
    expect(parsed.page.dataSources['pjod-projects'].source).toMatchObject({
      pagination: { mode: 'query', pageSize: 10, batchSize: 10 },
    });
  });

  it.each([
    { fallback: { maxRows: 1000 } },
    { pagination: { mode: 'query', pageSize: 0, batchSize: 10 } },
    { pagination: { mode: 'query', pageSize: 10, batchSize: 1001 } },
    { records: { batchSize: 10, maxBytes: 67108864, timeoutMs: 60000 } },
    { records: { maxRows: 100, maxBytes: 67108864, timeoutMs: 60000 } },
    { records: { timeFilters: {}, maxBytes: 67108864, timeoutMs: 60000 } },
    {
      ordering: {
        ...document.dataSources['pjod-projects'].source.ordering,
        default: [
          { field: 'approval-count', direction: 'desc' },
          { field: 'contract-amount', direction: 'desc' },
        ],
      },
    },
  ])('rejects incompatible new declarations %j', (changes): void => {
    expect(parsePage(withSource(changes)).ok).toBe(false);
  });
  it('requires a real projected record identity for query pages', (): void => {
    const original = records.dataSources['rjod-rejection-overview'];
    const projection = Object.fromEntries(
      Object.entries(original.source.projection).filter(([field]): boolean => field !== 'record-id'),
    );
    const value = {
      ...records,
      dataSources: {
        ...records.dataSources,
        'rjod-rejection-overview': { ...original, source: { ...original.source, projection } },
      },
    };
    expect(parsePage(value).ok).toBe(false);
  });
});

describe('paged-join', (): void => {
  const fixture = __m_fixture_3;
  describe('pagedJoin protocol', (): void => {
    it('accepts current version, rejects old version and isolates definition dependencies', (): void => {
      const parsed = parsePage(fixture);
      expect(parsed.errors).toEqual([]);
      if (!parsed.ok) {
        throw Error('fixture');
      }
      expect(parsePage({ ...fixture, schemaVersion: '6.21' }).ok).toBe(false);
      expect(queryResultDependencies(parsed.page.dataSources['office-overview'])).toEqual([]);
      expect(
        affectedSourceIds(parsed.page.dataSources, ['office-meeting']).has('office-overview'),
      ).toBe(true);
    });
    it.each(['source', 'key', 'projection', 'ordinal', 'scope', 'owner'])(
      'rejects invalid %s',
      (kind): void => {
        const page = structuredClone(fixture);
        const source = page.dataSources['office-overview'].source;
        if (kind === 'source') {
          source.members.meeting.source = 'missing';
        }
        if (kind === 'key') {
          source.members.meeting.key.field = 'analysis-meeting-rate';
        }
        if (kind === 'projection') {
          source.projection['bidding-amount'].field = 'missing';
        }
        if (kind === 'ordinal') {
          source.ordinalField = 'bidding-amount';
        }
        if (kind === 'scope') {
          delete (page.dataSources['office-meeting'].source as { resultScope?: string })
            .resultScope;
        }
        if (kind === 'owner') {
          page.sections[0].components.push(structuredClone(page.sections[0].components[0]));
        }
        expect(parsePage(page).ok).toBe(false);
      },
    );
    it('does not infer the numberRange capability from ordinary title text', (): void => {
      const page = structuredClone(fixture);
      delete (page.dataSources as Record<string, unknown>)['office-overview'];
      page.sections[0].components.splice(1, 1);
      page.schemaVersion = '6.21';
      page.sections[0].components[0].props.title = 'numberRange description';
      expect(parsePage(page).ok).toBe(true);
    });
  });
});

describe('scalar-join', (): void => {
  type ScalarJoinInput = RawPageFixture<{
    offices: { compute: Array<{ source: string; values: Array<{ aggregate: string }> }> };
    benchmark: {
      fields: { average: { unit: string } };
      source: { query: { body: { dsl_list: Array<{ order?: unknown }> } } };
    };
  }>;
  const fixture = (): ScalarJoinInput =>
    JSON.parse(
      readFileSync(
        new URL('../fixtures/contract-valid/chart-global-benchmark.json', import.meta.url),
        'utf8',
      ),
    );

  it('accepts an explicit scalar dependency and requires 6.83', (): void => {
    const page = fixture();
    expect(validate(page)).toEqual([]);
    page.schemaVersion = '6.82';
    expect(validate(page)).toContainEqual(
      expect.objectContaining({
        path: '/dataSources/offices',
        message: expect.stringContaining('6.83'),
      }),
    );
  });

  it('rejects summation, unknown dependencies, incompatible units and paged scalar inputs', (): void => {
    const page = fixture();
    page.dataSources.offices.compute[0].values[0].aggregate = 'sum';
    expect(validate(page).some((error): boolean => error.message.includes('仅允许 unique'))).toBe(true);
    page.dataSources.offices.compute[0].values[0].aggregate = 'unique';
    page.dataSources.benchmark.fields.average.unit = 'P';
    expect(validate(page).some((error): boolean => error.message.includes('单位'))).toBe(true);
    page.dataSources.benchmark.fields.average.unit = '%';
    page.dataSources.benchmark.source.query.body.dsl_list[0].order = { limit: 1 };
    expect(validate(page).some((error): boolean => error.message.includes('完整行集'))).toBe(true);
    page.dataSources.offices.compute[0].source = 'missing';
    expect(validate(page).some((error): boolean => error.message.includes('未知数据依赖'))).toBe(true);
  });
});

describe('paged-join-search', (): void => {
  const document = __m_document_3;
  const source = document.dataSources['contract-closure-joined'] as PagedJoinDataSource;
  const initial: TableQueryView = {
    pageIndex: 2,
    pageSize: 10,
    sort: [{ field: 'eflow-create-time', direction: 'desc' }],
    predicates: [],
  };
  it('keeps existing legal search declarations without adding JSON fields or requiring a new version', (): void => {
    expect(parsePage(document).ok).toBe(true);
    expect(parsePage({ ...document, schemaVersion: '6.112' }).ok).toBe(true);
  });
  it('switches to search owner, pauses other-member operations and restores defaults on clear', (): void => {
    const searching = reconcilePagedJoinView(source, {
      ...initial,
      pageIndex: 0,
      search: { fields: ['contract-code'], query: '0012' },
      predicates: [{ field: 'owner-name', op: 'in', values: ['仿真责任人'] }],
    });
    expect(searching).toMatchObject({ sort: [], predicates: [], pageIndex: 0 });
    expect((): ReturnType<typeof reconcilePagedJoinView> =>
      reconcilePagedJoinView(source, { ...searching, sort: initial.sort }, 'eflow-create-time'),
    ).toThrow('搜索期间');
    const cleared = reconcilePagedJoinView(
      source,
      { ...searching, search: { fields: ['contract-code'], query: '' } },
      undefined,
      searching,
    );
    expect(cleared).toMatchObject({ sort: initial.sort, pageIndex: 0, predicates: [] });
  });
  it('rejects search fields spanning multiple members and unavailable search owners', (): void => {
    expect((): ReturnType<typeof reconcilePagedJoinView> =>
      reconcilePagedJoinView(source, {
        ...initial,
        search: { fields: ['contract-code', 'owner-name'], query: 'x' },
      }),
    ).toThrow('同一个查询源');
    const unavailable = structuredClone(source);
    unavailable.source.members.main.canSelectPage = false;
    expect((): ReturnType<typeof reconcilePagedJoinView> =>
      reconcilePagedJoinView(unavailable, {
        ...initial,
        search: { fields: ['contract-code'], query: 'x' },
      }),
    ).toThrow('后端分页');
  });
});

describe('paged-union-generated-key', (): void => {
  const fixture = __m_fixture_4;
  describe('explicit generated pagedUnion identities', (): void => {
    it('accepts nullable business dimensions without a business row key', (): void => {
      expect(parsePage(fixture).errors).toEqual([]);
      const old = { ...fixture, schemaVersion: '6.72' };
      expect(parsePage(old).errors.some((error): boolean => error.message.includes('6.73'))).toBe(true);
    });
    it.each(['rowKey', 'rowKeyFields'])('rejects combining uuid generation with %s', (property): void => {
      const d = structuredClone(fixture);
      const member = d.dataSources.opinions.source.members.contract;
      Object.assign(member, {
        [property]:
          property === 'rowKey' ? 'contract-localRowId' : ['contract-approver', 'contract-office'],
      });
      expect(parsePage(d).ok).toBe(false);
    });
    it('rejects an unsupported generator and missing identity strategy', (): void => {
      const d = structuredClone(fixture);
      d.dataSources.opinions.source.members.contract.rowKeyGeneration = 'random';
      expect(parsePage(d).ok).toBe(false);
      Reflect.deleteProperty(d.dataSources.opinions.source.members.contract, 'rowKeyGeneration');
      expect(parsePage(d).ok).toBe(false);
    });
  });
});

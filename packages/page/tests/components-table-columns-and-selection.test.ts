import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parsePage, validate } from '../src/validate';
import { requiredMinorVersion } from '../src/version';
import { parsePage as __m_parsePage_2 } from '../src';
import document from '../fixtures/contract-valid/table-column-enums.json';
import { stableRowQuery } from '../src/table/expansion';
import { type EffectiveQuery } from '../src/query';

describe('table-selection-level', () => {
  const sample = () =>
    JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/ioc-header-controls.json', 'utf8'),
    );
  const selectionPath = '/sections/0/components/1/props/columns/1/selection/writes/region';

  describe('table selection level', () => {
    it('writes the implicit Header Region with explicit levels and retains the authored source', () => {
      const source = sample();
      const before = JSON.stringify(source);
      const parsed = parsePage(source);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) {
        return;
      }
      expect(source.filters.some((filter: { id: string }) => filter.id === 'region')).toBe(false);
      expect(parsed.page.filters?.find((filter) => filter.id === 'region')).toMatchObject({
        defaultLevel: 'geo',
      });
      expect(requiredMinorVersion(source)).toBe(95);
      expect(JSON.stringify(source)).toBe(before);
    });
    it('accepts fixed values with a level', () => {
      const source = sample();
      source.sections[0].components[1].props.columns[1].selection.writes.region = {
        value: '上海代表处',
        level: 'office',
      };
      expect(parsePage(source).ok).toBe(true);
    });
    it.each(['unknown', ''])('rejects invalid level %j at the write location', (level) => {
      const source = sample();
      source.sections[0].components[1].props.columns[1].selection.writes.region.level = level;
      const parsed = parsePage(source);
      expect(parsed.ok).toBe(false);
      if (parsed.ok) {
        return;
      }
      expect(parsed.errors.some((error) => error.path.startsWith(selectionPath))).toBe(true);
      if (level) {
        expect(parsed.errors).toContainEqual(
          expect.objectContaining({ path: selectionPath + '/level' }),
        );
      }
    });
    it('rejects a level on an ordinary dimension', () => {
      const source = sample();
      source.filters.push({
        id: 'flat',
        type: 'dimension',
        dimension: 'office',
        options: [{ value: '上海代表处', label: '上海代表处' }],
      });
      source.sections[0].components[1].props.columns[1].selection.writes = {
        flat: { value: '上海代表处', level: 'office' },
      };
      const parsed = parsePage(source);
      expect(parsed.ok).toBe(false);
      if (parsed.ok) {
        return;
      }
      expect(parsed.errors).toContainEqual(
        expect.objectContaining({ path: selectionPath.replace('/region', '/flat') + '/level' }),
      );
    });
    it('keeps omitted levels compatible with existing declarations', () => {
      const source = sample();
      source.schemaVersion = '6.91';
      for (const column of source.sections[0].components[1].props.columns) {
        delete column.selection.writes.region.level;
      }
      expect(parsePage(source).ok).toBe(true);
      expect(requiredMinorVersion(source)).toBe(91);
    });
    it('enforces the new capability floor in grouped columns', () => {
      const source = sample();
      const table = source.sections[0].components[1];
      source.schemaVersion = '6.94';
      table.props.columns = [
        { kind: 'group', id: 'organizations', title: '组织', children: table.props.columns },
      ];
      const parsed = parsePage(source);
      expect(parsed.ok).toBe(false);
      if (parsed.ok) {
        return;
      }
      expect(
        parsed.errors.some(
          (error) =>
            error.path ===
            '/sections/0/components/1/props/columns/0/children/1/selection/writes/region/level',
        ),
      ).toBe(true);
    });
  });
});

describe('table-default-sort', () => {
  const parsePage = __m_parsePage_2;
  function document() {
    return {
      schemaVersion: '6.108',
      id: 'local-default-sort',
      layout: 'dashboard',
      dataSources: {
        rows: {
          fields: {
            name: { type: 'string', role: 'dimension' },
            score: { type: 'number', role: 'measure' },
          },
          source: {
            type: 'inline',
            rows: [
              { name: 'A', score: 2 },
              { name: 'B', score: 4 },
            ],
          },
        },
      },
      sections: [
        {
          id: 'main',
          components: [
            {
              id: 'results',
              type: 'table',
              layout: { span: 12 },
              data: { main: 'rows' },
              props: {
                rowKey: 'name',
                defaultSort: [{ field: 'score', direction: 'desc' }],
                columns: [{ field: 'name' }, { field: 'score', sortable: true }],
                pagination: { mode: 'local', pageSize: 10 },
              },
            },
          ],
        },
      ],
    };
  }
  it('accepts a local default ordering by final page fields', () => {
    expect(parsePage(document()).ok).toBe(true);
  });
  it.each(['unknown', 'duplicate', 'old-version', 'remote', 'empty', 'direction'])(
    'rejects invalid local default ordering: %s',
    (kind) => {
      const input = document();
      const props = input.sections[0].components[0].props;
      if (kind === 'unknown') {
        props.defaultSort[0].field = 'unknown';
      }
      if (kind === 'duplicate') {
        props.defaultSort.push({ ...props.defaultSort[0] });
      }
      if (kind === 'old-version') {
        input.schemaVersion = '6.107';
      }
      if (kind === 'empty') {
        props.defaultSort = [];
      }
      if (kind === 'direction') {
        props.defaultSort[0].direction = 'up';
      }
      if (kind === 'remote') {
        const source = input.dataSources.rows as unknown as Record<string, unknown>;
        source.fields = {
          name: { type: 'string', role: 'dimension', queryField: '地区部' },
          score: { type: 'number', role: 'measure', queryField: '得分' },
        };
        source.source = {
          type: 'query',
          query: {
            language: 'dqe',
            body: { dsl_list: [{ output_dims: ['地区部'], output_metrics: ['得分'] }] },
          },
        };
      }
      const parsed = parsePage(input);
      expect(parsed.ok).toBe(false);
      expect(parsed.errors.some((error) => error.path.includes('defaultSort'))).toBe(true);
    },
  );
  it('accepts an explicit complete query with computed final fields', () => {
    const input = document();
    const page = {
      ...input,
      dataSources: {
        rows: {
          fields: {
            name: { type: 'string', role: 'dimension', queryField: '地区部' },
            raw: { type: 'number', role: 'measure', queryField: '得分' },
            score: { type: 'number', role: 'measure' },
          },
          source: {
            type: 'query',
            resultScope: 'complete',
            query: {
              language: 'dqe',
              body: { dsl_list: [{ output_dims: ['地区部'], output_metrics: ['得分'] }] },
            },
          },
          compute: [{ op: 'sumFields', fields: ['raw'], output: 'score', onMissing: 'zero' }],
        },
      },
    };
    expect(parsePage(page).ok).toBe(true);
  });
  it('accepts 6.150 named defaultSort order rules and enforces capability floor and id rules', () => {
    const ordered = {
      ...document(),
      schemaVersion: '6.150',
      sections: [
        {
          id: 'main',
          components: [
            {
              id: 'results',
              type: 'table',
              layout: { span: 12 },
              data: { main: 'rows' },
              props: {
                rowKey: 'name',
                defaultSort: [
                  { field: 'name', order: 'region-dept' },
                  { field: 'score', direction: 'desc' },
                ],
                columns: [{ field: 'name' }, { field: 'score', sortable: true }],
                pagination: { mode: 'local', pageSize: 10 },
              },
            },
          ],
        },
      ],
    };
    expect(parsePage(ordered).ok).toBe(true);
    const reversed = structuredClone(ordered);
    (reversed.sections[0].components[0].props.defaultSort[0] as Record<string, unknown>).direction =
      'desc';
    expect(parsePage(reversed).ok).toBe(true);

    const floorViolation = parsePage({ ...ordered, schemaVersion: '6.149' });
    expect(floorViolation.ok).toBe(false);
    expect(
      floorViolation.errors.some((error) => error.path.endsWith('/props/defaultSort/0/order')),
    ).toBe(true);

    const blankOrder = structuredClone(ordered);
    (blankOrder.sections[0].components[0].props.defaultSort[0] as Record<string, unknown>).order =
      '';
    expect(parsePage(blankOrder).ok).toBe(false);
  });
});

describe('table-toolbar', () => {
  const fixture = () =>
    JSON.parse(
      readFileSync(
        new URL('../fixtures/contract-valid/table-toolbar-page.json', import.meta.url),
        'utf8',
      ),
    );
  it('supports independent toolbar controls and rejects older schema versions', () => {
    const page = fixture();
    expect(parsePage(page).ok).toBe(true);
    delete page.sections[0].components[0].props.toolbar.export;
    expect(parsePage(page).ok).toBe(true);
    page.schemaVersion = '6.20';
    expect(parsePage(page).ok).toBe(false);
  });
  it.each([{ fields: ['value'] }, { fields: ['unknown'] }, { fields: ['name', 'name'] }])(
    'rejects invalid search fields: %j',
    ({ fields }) => {
      const page = fixture();
      page.sections[0].components[0].props.toolbar.search.fields = fields;
      expect(parsePage(page).ok).toBe(false);
    },
  );
  it('rejects a shared query source for independently searched tables', () => {
    const page = fixture();
    page.dataSources.records.fields.name.queryField = '客户';
    page.dataSources.records.fields.value.queryField = '金额';
    page.dataSources.records.source = {
      type: 'query',
      query: {
        language: 'dqe',
        body: { dsl_list: [{ output_dims: ['客户'], output_metrics: ['金额'] }] },
      },
    };
    delete page.sections[0].components[0].props.pagination;
    expect(parsePage(page).ok).toBe(true);
    const second = structuredClone(page.sections[0].components[0]);
    second.id = 'another-table';
    page.sections[0].components.push(second);
    const result = parsePage(page);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((error) => error.message.includes('独占'))).toBe(true);
    }
  });
});

describe('table-column-enums', () => {
  it('accepts front-end enum metadata and rejects use before its capability version', () => {
    expect(parsePage(document).ok).toBe(true);
    expect(parsePage({ ...document, schemaVersion: '6.77' }).ok).toBe(false);
  });
  it('rejects empty, duplicate and malformed enum declarations without changing input', () => {
    const raw = structuredClone(document);
    const before = structuredClone(raw);
    const column = raw.sections[0].components[0].props.columns[1];
    column.enumValues = [
      { value: '0', label: '甲' },
      { value: '0', label: '乙' },
    ];
    const duplicate = parsePage(raw);
    expect(duplicate).toMatchObject({
      ok: false,
      errors: expect.arrayContaining([
        expect.objectContaining({ path: '/sections/0/components/0/props/columns/1/enumValues' }),
      ]),
    });
    column.enumValues = [];
    expect(parsePage(raw).ok).toBe(false);
    column.enumValues = [{ value: '0', label: '' }];
    expect(parsePage(raw).ok).toBe(false);
    expect(document).toEqual(before);
  });
});

describe('table-select-all', () => {
  const original = JSON.parse(
    readFileSync(
      new URL('../fixtures/contract-valid/table-header-select-all.json', import.meta.url),
      'utf8',
    ),
  );
  it('accepts true, false and omission without enum or allBehavior', () => {
    expect(parsePage(original).errors).toEqual([]);
    expect(original.sections[0].components[1].props.columns[1]).toEqual({
      field: 'status',
      title: '是否有效',
      filterable: { mode: 'select', defaultValues: ['是'], showSelectAll: true },
    });
    expect(JSON.stringify(original)).not.toContain('allBehavior');
  });
  it.each([true, false])('gates explicit %s at the new version', (value) => {
    const page = structuredClone(original);
    page.schemaVersion = '6.97';
    page.sections[0].components[0].props.columns[1].filterable.showSelectAll = value;
    expect(parsePage(page)).toMatchObject({
      ok: false,
      errors: expect.arrayContaining([
        expect.objectContaining({ message: expect.stringContaining('6.98') }),
      ]),
    });
  });
  it.each(['yes', 1, {}, null])('rejects non-boolean %j', (value) => {
    const page = structuredClone(original);
    page.sections[0].components[0].props.columns[1].filterable.showSelectAll = value;
    expect(parsePage(page).ok).toBe(false);
  });
  it('rejects a range control', () => {
    const page = structuredClone(original);
    page.sections[0].components[0].props.columns[1].filterable = {
      mode: 'numberRange',
      showSelectAll: true,
    };
    expect(parsePage(page).ok).toBe(false);
  });
});

describe('table-row-number', () => {
  const fixture = () =>
    JSON.parse(
      readFileSync(
        new URL('../fixtures/contract-valid/table-row-number-page.json', import.meta.url),
        'utf8',
      ),
    );
  it('supports a presentation-only row number without a result field', () => {
    expect(parsePage(fixture()).ok).toBe(true);
  });
  it.each(['6.47', '5.4'])('rejects row numbers before introduction: %s', (version) => {
    const document = fixture();
    document.schemaVersion = version;
    expect(parsePage(document).ok).toBe(false);
  });
  it.each([
    true,
    { width: 0 },
    { width: 1.5 },
    { fixed: 'right' },
    { field: 'name' },
    { sortable: true },
  ])('rejects invalid row-number declarations %j', (value) => {
    const document = fixture();
    document.sections[0].components[0].props.rowNumber = value;
    expect(parsePage(document).ok).toBe(false);
  });
});

describe('child-row-key-optional', () => {
  function document(kind = 'query') {
    const page = JSON.parse(
      readFileSync(
        new URL(`../fixtures/contract-valid/table-row-expansion-${kind}.json`, import.meta.url),
        'utf8',
      ),
    );
    page.schemaVersion = '6.105';
    delete page.sections[0].components[0].props.rowExpansion.table.rowKey;
    if (kind === 'query') {
      Object.assign(page.dataSources['orders-default'].source.query.body.dsl_list[0].order, {
        order_by_field: 'row_order_id',
        type: 'asc',
      });
    }
    return page;
  }
  it.each(['query', 'inline'])('allows omitted child rowKey in 6.105: %s', (kind) => {
    const input = document(kind);
    const original = structuredClone(input);
    expect(parsePage(input).ok).toBe(true);
    expect(input).toEqual(original);
    input.schemaVersion = '6.104';
    expect(parsePage(input)).toMatchObject({
      ok: false,
      errors: expect.arrayContaining([
        expect.objectContaining({ message: expect.stringContaining('6.105') }),
      ]),
    });
  });
  it('keeps the parent key required and validates a declared child key', () => {
    const input = document();
    delete input.sections[0].components[0].props.rowKey;
    expect(parsePage(input).ok).toBe(false);
    const declared = document();
    declared.sections[0].components[0].props.rowExpansion.table.rowKey = 'missing';
    expect(parsePage(declared).ok).toBe(false);
  });
  it('requires explicit source ordering for a keyless query child', () => {
    const input = document();
    const order = input.dataSources['orders-default'].source.query.body.dsl_list[0].order;
    delete order.order_by_field;
    delete order.type;
    expect(parsePage(input)).toMatchObject({
      ok: false,
      errors: expect.arrayContaining([
        expect.objectContaining({ message: expect.stringContaining('必须显式声明查询默认排序') }),
      ]),
    });
  });
  it('uses query order rather than inventing identity, and restores it after clearing sort', () => {
    const query: EffectiveQuery = {
      language: 'dqe',
      filterValues: [],
      fieldMappings: {},
      body: {
        dsl_list: [
          {
            output_dims: ['office'],
            output_metrics: [],
            order: { offset: 0, limit: 10, order_by_field: 'office', type: 'asc' },
          },
        ],
      },
    };
    const before = structuredClone(query);
    expect(stableRowQuery(query).sort).toEqual([{ queryField: 'office', direction: 'asc' }]);
    expect(stableRowQuery({ ...query, sort: [] }).sort).toEqual([
      { queryField: 'office', direction: 'asc' },
    ]);
    expect(
      stableRowQuery({ ...query, sort: [{ queryField: 'office', direction: 'desc' }] }).sort,
    ).toEqual([{ queryField: 'office', direction: 'desc' }]);
    expect(query).toEqual(before);
    query.body.dsl_list[0]!.order = {};
    expect(() => stableRowQuery(query)).toThrow('必须声明查询默认排序');
  });
});

describe('row-expansion', () => {
  function fixture(kind = 'query') {
    return JSON.parse(
      readFileSync(
        new URL(`../fixtures/contract-valid/table-row-expansion-${kind}.json`, import.meta.url),
        'utf8',
      ),
    );
  }

  describe('row expansion contract', () => {
    it('accepts the service default sort and diagnoses an invented by array', () => {
      const doc = fixture();
      const item = doc.dataSources['orders-default'].source.query.body.dsl_list[0];
      item.order = { offset: 0, limit: 10, order_by_field: 'row_order_id', type: 'asc' };
      expect(parsePage(doc).ok).toBe(true);
      item.order = {
        offset: 0,
        limit: 10,
        by: [{ field: 'row_order_id', type: 'asc', priority: 1 }],
      };
      expect(parsePage(doc)).toMatchObject({
        ok: false,
        errors: expect.arrayContaining([
          expect.objectContaining({ message: expect.stringContaining('order_by_field/type') }),
        ]),
      });
    });
    it.each(['query', 'inline'])('accepts the real %s example and clean defaults', (kind) => {
      const document = fixture(kind);
      const parsed = parsePage(document);
      expect(parsed, JSON.stringify(parsed)).toMatchObject({ ok: true });
      const props = document.sections[0].components[0].props.rowExpansion.table;
      expect(props.title).toBeUndefined();
      expect(props.toolbar).toBeUndefined();
      expect(props.columns.some((column: { sortable?: boolean }) => column.sortable)).toBe(false);
    });
    it.each([
      'version',
      'parent-key',
      'source-shared',
      'missing-input',
      'unbound-parent',
      'complete',
      'window',
      'row-key-mapping',
      'actions',
      'recursive',
      'export',
    ] as const)('rejects %s', (mode) => {
      const doc = fixture();
      const parent = doc.sections[0].components[0];
      const expansion = parent.props.rowExpansion;
      if (mode === 'version') {
        doc.schemaVersion = '6.43';
      }
      if (mode === 'parent-key') {
        delete parent.props.rowKey;
      }
      if (mode === 'source-shared') {
        const table = structuredClone(parent);
        table.id = 'shared';
        table.data.main = 'orders-default';
        delete table.props.rowExpansion;
        doc.sections[0].components.push(table);
      }
      if (mode === 'missing-input') {
        expansion.data.bindings = {};
      }
      if (mode === 'unbound-parent') {
        expansion.data.bindings['customer-default'] = { source: 'filter', id: 'customer-optional' };
      }
      if (mode === 'complete') {
        doc.dataSources['orders-default'].source.resultScope = 'complete';
      }
      if (mode === 'window') {
        expansion.table.pagination = { mode: 'local', pageSize: 10 };
      }
      if (mode === 'row-key-mapping') {
        doc.dataSources['orders-default'].compute = [];
        delete doc.dataSources['orders-default'].fields['order-id'].queryField;
      }
      if (mode === 'actions') {
        expansion.table.columns[0].openDetail = {
          surface: 'drawer',
          fields: [{ label: '订单', field: 'order-id' }],
        };
      }
      if (mode === 'recursive') {
        expansion.table.rowExpansion = expansion;
      }
      if (mode === 'export') {
        parent.props.toolbar = { export: { format: 'xlsx' } };
      }
      // Recursive shape is rejected structurally before walking the tree.
      if (mode === 'recursive') {
        expansion.table.rowExpansion = structuredClone(
          fixture().sections[0].components[0].props.rowExpansion,
        );
      }
      expect(parsePage(doc).ok).toBe(false);
    });
    it('does not allow a scalar as a nested-list source or invalid child fields', () => {
      const doc = fixture('inline');
      doc.sections[0].components[0].props.rowExpansion.data.field = 'amount';
      expect(parsePage(doc).ok).toBe(false);
      const missing = fixture('inline');
      missing.sections[0].components[0].props.rowExpansion.table.columns[0].field = 'not-declared';
      expect(parsePage(missing).ok).toBe(false);
    });
  });
});

describe('missing-key-policy', () => {
  const fixture = () =>
    JSON.parse(
      readFileSync(
        new URL('../fixtures/contract-valid/missing-organization-key.json', import.meta.url),
        'utf8',
      ),
    );

  describe('空组织键兼容保持现有 Schema', () => {
    it.each(['6.74', '6.77'])('已有版本 %s 无需新增声明', (schemaVersion) => {
      expect(validate({ ...fixture(), schemaVersion })).toEqual([]);
    });
    it('不引入 onMissingKey 页面开关', () => {
      const page = fixture();
      expect(JSON.stringify(page)).not.toContain('onMissingKey');
      page.dataSources.combined.compute[0].onMissingKey = 'skip';
      expect(validate(page).some((error) => error.path.includes('/onMissingKey'))).toBe(true);
    });
  });
});

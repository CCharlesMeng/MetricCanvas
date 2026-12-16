import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { DqeEffectiveQuery } from '../src/query/query-primitives';
import { parsePage, validate } from '../src/validate';
import { requiredMinorVersion } from '../src/version';
import columnEnumPage from '../fixtures/contract-valid/table-column-enums.json';
import { tableHeaders, tablePredicates, type TablePredicate } from '../src/table/query-view';
import { stableRowQuery } from '../src/table/expansion';
import { type EffectiveQuery } from '../src/query';

interface TableFixture<Props> {
  schemaVersion: string;
  sections: Array<{ components: Array<{ id: string; props: Props }> }>;
}

interface SelectionColumn {
  selection: { writes: Record<string, { level?: string; value?: string }> };
}

type SelectionFixture = TableFixture<{ columns: SelectionColumn[] }> & {
  filters: Array<{ id: string } & Record<string, unknown>>;
};

type ToolbarFixture = TableFixture<{
  toolbar: { search: { fields: string[] }; export?: unknown };
  pagination?: unknown;
}> & {
  dataSources: {
    records: { fields: Record<string, { queryField?: string }>; source: Record<string, unknown> };
  };
};

describe('table-selection-level', (): void => {
  const sample = (): SelectionFixture =>
    JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/ioc-header-controls.json', 'utf8'),
    );
  const selectionPath = '/sections/0/components/1/props/columns/1/selection/writes/region';

  describe('table selection level', (): void => {
    it('writes the implicit Header Region with explicit levels and retains the authored source', (): void => {
      const source = sample();
      const before = JSON.stringify(source);
      const parsed = parsePage(source);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) {
        return;
      }
      expect(source.filters.some((filter: { id: string }): boolean => filter.id === 'region')).toBe(
        false,
      );
      expect(parsed.page.filters?.find((filter): boolean => filter.id === 'region')).toMatchObject({
        defaultLevel: 'geo',
      });
      expect(requiredMinorVersion(source)).toBe(95);
      expect(JSON.stringify(source)).toBe(before);
    });
    it('accepts fixed values with a level', (): void => {
      const source = sample();
      source.sections[0].components[1].props.columns[1].selection.writes.region = {
        value: '上海代表处',
        level: 'office',
      };
      expect(parsePage(source).ok).toBe(true);
    });
    it.each(['unknown', ''])('rejects invalid level %j at the write location', (level): void => {
      const source = sample();
      source.sections[0].components[1].props.columns[1].selection.writes.region.level = level;
      const parsed = parsePage(source);
      expect(parsed.ok).toBe(false);
      if (parsed.ok) {
        return;
      }
      expect(parsed.errors.some((error): boolean => error.path.startsWith(selectionPath))).toBe(
        true,
      );
      if (level) {
        expect(parsed.errors).toContainEqual(
          expect.objectContaining({ path: selectionPath + '/level' }),
        );
      }
    });
    it('rejects a level on an ordinary dimension', (): void => {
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
    it('keeps omitted levels compatible with existing declarations', (): void => {
      const source = sample();
      source.schemaVersion = '6.91';
      for (const column of source.sections[0].components[1].props.columns) {
        delete column.selection.writes.region.level;
      }
      expect(parsePage(source).ok).toBe(true);
      expect(requiredMinorVersion(source)).toBe(91);
    });
    it('enforces the new capability floor in grouped columns', (): void => {
      const source = sample();
      const table = source.sections[0].components[1];
      source.schemaVersion = '6.94';
      const children = table.props.columns;
      interface ColumnGroup {
        kind: 'group';
        id: string;
        title: string;
        children: SelectionColumn[];
      }
      const grouped: { columns: SelectionColumn[] | ColumnGroup[] } = table.props;
      grouped.columns = [{ kind: 'group', id: 'organizations', title: '组织', children }];
      const parsed = parsePage(source);
      expect(parsed.ok).toBe(false);
      if (parsed.ok) {
        return;
      }
      expect(
        parsed.errors.some(
          (error): boolean =>
            error.path ===
            '/sections/0/components/1/props/columns/0/children/1/selection/writes/region/level',
        ),
      ).toBe(true);
    });
  });
});

describe('table-default-sort', (): void => {
  const localSortPage = {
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
  function sortedPage(): typeof localSortPage {
    return structuredClone(localSortPage);
  }
  it('accepts a local default ordering by final page fields', (): void => {
    expect(parsePage(sortedPage()).ok).toBe(true);
  });
  it.each(['unknown', 'duplicate', 'old-version', 'remote', 'empty', 'direction'])(
    'rejects invalid local default ordering: %s',
    (kind): void => {
      const input = sortedPage();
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
        const source: Record<string, unknown> = input.dataSources.rows;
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
      expect(parsed.errors.some((error): boolean => error.path.includes('defaultSort'))).toBe(true);
    },
  );
  it('accepts an explicit complete query with computed final fields', (): void => {
    const input = sortedPage();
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
  it('accepts 6.150 named defaultSort order rules and enforces capability floor and id rules', (): void => {
    const ordered = {
      ...sortedPage(),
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
      floorViolation.errors.some((error): boolean =>
        error.path.endsWith('/props/defaultSort/0/order'),
      ),
    ).toBe(true);

    const blankOrder = structuredClone(ordered);
    (blankOrder.sections[0].components[0].props.defaultSort[0] as Record<string, unknown>).order =
      '';
    expect(parsePage(blankOrder).ok).toBe(false);
  });
});

describe('table-toolbar', (): void => {
  const fixture = (): ToolbarFixture =>
    JSON.parse(
      readFileSync(
        new URL('../fixtures/contract-valid/table-toolbar-page.json', import.meta.url),
        'utf8',
      ),
    );
  it('supports independent toolbar controls and rejects older schema versions', (): void => {
    const page = fixture();
    expect(parsePage(page).ok).toBe(true);
    delete page.sections[0].components[0].props.toolbar.export;
    expect(parsePage(page).ok).toBe(true);
    page.schemaVersion = '6.20';
    expect(parsePage(page).ok).toBe(false);
  });
  it.each([{ fields: ['value'] }, { fields: ['unknown'] }, { fields: ['name', 'name'] }])(
    'rejects invalid search fields: %j',
    ({ fields }): void => {
      const page = fixture();
      page.sections[0].components[0].props.toolbar.search.fields = fields;
      expect(parsePage(page).ok).toBe(false);
    },
  );
  it('rejects a shared query source for independently searched tables', (): void => {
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
      expect(result.errors.some((error): boolean => error.message.includes('独占'))).toBe(true);
    }
  });
});

describe('table header filters', (): void => {
  it.each([
    { mode: 'isNull', predicates: [{ field: '__proto__', op: 'isNull' }] },
    { mode: 'select', predicates: [{ field: '__proto__', op: 'in', values: [0, 'a'] }] },
    { mode: 'dateRange', predicates: [{ field: '__proto__', op: 'dateRange', to: '2026-01' }] },
    {
      mode: 'numberRange',
      predicates: [
        { field: '__proto__', op: 'gte', value: 0 },
        { field: '__proto__', op: 'lte', value: 5 },
      ],
    },
  ] satisfies Array<{ mode: string; predicates: TablePredicate[] }>)(
    'round-trips $mode on a field named __proto__',
    ({ predicates }): void => {
      const headers = tableHeaders(predicates);
      expect(Object.hasOwn(headers, '__proto__')).toBe(true);
      expect(Object.getPrototypeOf(headers)).toBe(Object.prototype);
      expect(tablePredicates(headers)).toEqual(predicates);
    },
  );
});

describe('table-column-enums', (): void => {
  it('accepts front-end enum metadata and rejects use before its capability version', (): void => {
    expect(parsePage(columnEnumPage).ok).toBe(true);
    expect(parsePage({ ...columnEnumPage, schemaVersion: '6.77' }).ok).toBe(false);
  });
  it('rejects empty, duplicate and malformed enum declarations without changing input', (): void => {
    const raw = structuredClone(columnEnumPage);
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
    expect(columnEnumPage).toEqual(before);
  });
});

describe('table-select-all', (): void => {
  const original: TableFixture<{
    columns: Array<{ filterable: { mode: string; showSelectAll?: unknown } }>;
  }> = JSON.parse(
    readFileSync(
      new URL('../fixtures/contract-valid/table-header-select-all.json', import.meta.url),
      'utf8',
    ),
  );
  it('accepts true, false and omission without enum or allBehavior', (): void => {
    expect(parsePage(original).errors).toEqual([]);
    expect(original.sections[0].components[1].props.columns[1]).toEqual({
      field: 'status',
      title: '是否有效',
      filterable: { mode: 'select', defaultValues: ['是'], showSelectAll: true },
    });
    expect(JSON.stringify(original)).not.toContain('allBehavior');
  });
  it.each([true, false])('gates explicit %s at the new version', (value): void => {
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
  it.each(['yes', 1, {}, null])('rejects non-boolean %j', (value): void => {
    const page = structuredClone(original);
    page.sections[0].components[0].props.columns[1].filterable.showSelectAll = value;
    expect(parsePage(page).ok).toBe(false);
  });
  it('rejects a range control', (): void => {
    const page = structuredClone(original);
    page.sections[0].components[0].props.columns[1].filterable = {
      mode: 'numberRange',
      showSelectAll: true,
    };
    expect(parsePage(page).ok).toBe(false);
  });
});

describe('table-row-number', (): void => {
  const fixture = (): TableFixture<{ rowNumber: unknown }> =>
    JSON.parse(
      readFileSync(
        new URL('../fixtures/contract-valid/table-row-number-page.json', import.meta.url),
        'utf8',
      ),
    );
  it('supports a presentation-only row number without a result field', (): void => {
    expect(parsePage(fixture()).ok).toBe(true);
  });
  it.each(['6.47', '5.4'])('rejects row numbers before introduction: %s', (version): void => {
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
  ])('rejects invalid row-number declarations %j', (value): void => {
    const document = fixture();
    document.sections[0].components[0].props.rowNumber = value;
    expect(parsePage(document).ok).toBe(false);
  });
});

interface ChildExpansion {
  data: { bindings: Record<string, unknown>; field?: string };
  table: {
    rowKey?: string;
    columns: Array<{ sortable?: boolean; field: string; openDetail?: unknown }>;
    title?: string;
    toolbar?: unknown;
    pagination?: unknown;
    rowExpansion?: ChildExpansion;
  };
}
interface ParentTable {
  id: string;
  data: { main: string };
  props: { rowKey?: string; rowExpansion: ChildExpansion; toolbar?: unknown };
}
type SecondaryTable = Omit<ParentTable, 'props'> & { props: Partial<ParentTable['props']> };
interface ExpansionFixture {
  schemaVersion: string;
  sections: Array<{ components: [ParentTable, ...SecondaryTable[]] }>;
  dataSources: Record<
    string,
    {
      fields: Record<string, { queryField?: string }>;
      compute?: unknown[];
      source: {
        resultScope?: string;
        query: { body: { dsl_list: Array<{ order: Record<string, unknown> }> } };
      };
    }
  >;
}

function expansionPage(kind = 'query'): ExpansionFixture {
  return JSON.parse(
    readFileSync(
      new URL(`../fixtures/contract-valid/table-row-expansion-${kind}.json`, import.meta.url),
      'utf8',
    ),
  );
}

describe('child-row-key-optional', (): void => {
  function keylessChildPage(kind = 'query'): ExpansionFixture {
    const page = expansionPage(kind);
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
  it.each(['query', 'inline'])('allows omitted child rowKey in 6.105: %s', (kind): void => {
    const input = keylessChildPage(kind);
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
  it('keeps the parent key required and validates a declared child key', (): void => {
    const input = keylessChildPage();
    delete input.sections[0].components[0].props.rowKey;
    expect(parsePage(input).ok).toBe(false);
    const declared = keylessChildPage();
    declared.sections[0].components[0].props.rowExpansion.table.rowKey = 'missing';
    expect(parsePage(declared).ok).toBe(false);
  });
  it('requires explicit source ordering for a keyless query child', (): void => {
    const input = keylessChildPage();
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
  it('uses query order rather than inventing identity, and restores it after clearing sort', (): void => {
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
    query.body.dsl_list[0].order = {};
    expect((): DqeEffectiveQuery => stableRowQuery(query)).toThrow('必须声明查询默认排序');
  });
});

describe('row-expansion', (): void => {
  describe('row expansion contract', (): void => {
    it('accepts the service default sort and diagnoses an invented by array', (): void => {
      const doc = expansionPage();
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
    it.each(['query', 'inline'])('accepts the real %s example and clean defaults', (kind): void => {
      const document = expansionPage(kind);
      const parsed = parsePage(document);
      expect(parsed, JSON.stringify(parsed)).toMatchObject({ ok: true });
      const props = document.sections[0].components[0].props.rowExpansion.table;
      expect(props.title).toBeUndefined();
      expect(props.toolbar).toBeUndefined();
      expect(
        props.columns.some(
          (column: { sortable?: boolean }): boolean | undefined => column.sortable,
        ),
      ).toBe(false);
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
    ] as const)('rejects %s', (mode): void => {
      const doc = expansionPage();
      const parent = doc.sections[0].components[0];
      const expansion = parent.props.rowExpansion;
      if (mode === 'version') {
        doc.schemaVersion = '6.43';
      }
      if (mode === 'parent-key') {
        delete parent.props.rowKey;
      }
      if (mode === 'source-shared') {
        const table: SecondaryTable = structuredClone(parent);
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
          expansionPage().sections[0].components[0].props.rowExpansion,
        );
      }
      expect(parsePage(doc).ok).toBe(false);
    });
    it('does not allow a scalar as a nested-list source or invalid child fields', (): void => {
      const doc = expansionPage('inline');
      doc.sections[0].components[0].props.rowExpansion.data.field = 'amount';
      expect(parsePage(doc).ok).toBe(false);
      const missing = expansionPage('inline');
      missing.sections[0].components[0].props.rowExpansion.table.columns[0].field = 'not-declared';
      expect(parsePage(missing).ok).toBe(false);
    });
  });
});

describe('missing-key-policy', (): void => {
  interface MissingKeyFixture {
    dataSources: { combined: { compute: Record<string, unknown>[] } };
  }
  const fixture = (): MissingKeyFixture =>
    JSON.parse(
      readFileSync(
        new URL('../fixtures/contract-valid/missing-organization-key.json', import.meta.url),
        'utf8',
      ),
    );

  describe('空组织键兼容保持现有 Schema', (): void => {
    it.each(['6.74', '6.77'])('已有版本 %s 无需新增声明', (schemaVersion): void => {
      expect(validate({ ...fixture(), schemaVersion })).toEqual([]);
    });
    it('不引入 onMissingKey 页面开关', (): void => {
      const page = fixture();
      expect(JSON.stringify(page)).not.toContain('onMissingKey');
      page.dataSources.combined.compute[0].onMissingKey = 'skip';
      expect(validate(page).some((error): boolean => error.path.includes('/onMissingKey'))).toBe(
        true,
      );
    });
  });
});

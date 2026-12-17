import pageWindow from '../../../packages/page/fixtures/contract-valid/query-result-page-window-page.json';

interface Vector { name: string; input: unknown; expected: { ok: boolean; path?: string } }
interface WindowOrder { limit?: number; offset?: number }
interface Binding {
  source: string;
  field: string;
  target: string;
  queryField: string;
  maxValues: number;
  where?: unknown;
}
interface CascadeSource<Bindings> {
  source: {
    resultScope?: string;
    query: {
      resultBindings: Bindings;
      body: { dsl_list: Array<{ order: WindowOrder; filter: { dims: unknown[] } }> };
    };
  };
  fields: Record<string, { unit?: string }>;
  compute: Array<{ columns: Array<{ valueField?: string }> }>;
}
interface CascadeFixture {
  schemaVersion: string;
  dataSources: {
    'project-efficiency-bottom5': CascadeSource<Binding[] | undefined>;
    'project-efficiency-bottom5-stages': CascadeSource<Binding[]>;
  };
}
interface WindowComponent {
  type: string;
  data?: { main?: string };
  id?: string;
  layout?: { span: number };
  props?: object;
}
interface WindowFixture {
  schemaVersion: string;
  dataSources: {
    projects: {
      source: {
        resultScope?: string;
        query: { body: { dsl_list: Array<{ order: WindowOrder }> } };
      };
    };
  };
  sections: Array<{ components: WindowComponent[] }>;
}

const MAIN_SOURCE = 'project-efficiency-bottom5' as const;
const DETAIL_SOURCE = 'project-efficiency-bottom5-stages' as const;

function hasCascadeSources(base: unknown): boolean {
  if (!base || typeof base !== 'object' || !('dataSources' in base)) {
    return false;
  }
  const { dataSources } = base;
  if (!dataSources || typeof dataSources !== 'object') {
    return false;
  }
  return Object.hasOwn(dataSources, MAIN_SOURCE) && Object.hasOwn(dataSources, DETAIL_SOURCE);
}

function makeCascadeVector(
  base: unknown,
  name: string,
  change: (page: CascadeFixture) => void,
  path?: string,
): Vector {
  const input = structuredClone(base) as CascadeFixture;
  change(input);
  return { name, input, expected: { ok: path === undefined, ...(path ? { path } : {}) } };
}

function buildCascadeBindingCases(base: unknown): Vector[] {
  const main = MAIN_SOURCE;
  const detail = DETAIL_SOURCE;
  const cases: Vector[] = [];
  const add = (name: string, change: (page: CascadeFixture) => void, path?: string): void => {
    cases.push(makeCascadeVector(base, name, change, path));
  };
  const bindingPath = `/dataSources/${detail}/source/query/resultBindings`;
  add('phased-query-and-compute', (): void => {});
  add(
    'old-version',
    (p): void => {
      p.schemaVersion = '6.13';
    },
    '/dataSources/',
  );
  add(
    'unknown-source',
    (p): void => {
      p.dataSources[detail].source.query.resultBindings[0].source = 'missing';
    },
    bindingPath,
  );
  add(
    'computed-input',
    (p): void => {
      p.dataSources[detail].source.query.resultBindings[0].field = 'rep-office-time';
    },
    bindingPath,
  );
  add(
    'self-cycle',
    (p): void => {
      p.dataSources[detail].source.query.resultBindings[0].source = detail;
    },
    '/dataSources/',
  );
  add(
    'query-cycle',
    (p): void => {
      p.dataSources[main].source.query.resultBindings = [
        {
          source: detail,
          field: 'commerce-id',
          target: 'dimension',
          queryField: 'x',
          maxValues: 5,
        },
      ];
    },
    '/dataSources/',
  );
  add(
    'static-conflict',
    (p): void => {
      p.dataSources[detail].source.query.body.dsl_list[0].filter.dims = [
        { dim_name: '商务编号', dim_value_list: ['A'] },
      ];
    },
    bindingPath,
  );
  add(
    'repeated-binding',
    (p): void => {
      p.dataSources[detail].source.query.resultBindings.push({
        ...p.dataSources[detail].source.query.resultBindings[0],
      });
    },
    bindingPath,
  );
  add(
    'offset-window',
    (p): void => {
      p.dataSources[main].source.query.body.dsl_list[0].order.offset = 0;
    },
    bindingPath,
  );
  add(
    'unbounded-input',
    (p): void => {
      delete p.dataSources[main].source.query.body.dsl_list[0].order.limit;
    },
    bindingPath,
  );
  add(
    'incomplete-detail',
    (p): void => {
      delete p.dataSources[detail].source.resultScope;
    },
    `/dataSources/${main}/compute`,
  );
  add(
    'wrong-pivot-unit',
    (p): void => {
      p.dataSources[detail].fields['rep-office-count'].unit = '天';
    },
    `/dataSources/${detail}/compute`,
  );
  add(
    'duplicate-pivot-measure-category',
    (p): void => {
      delete p.dataSources[detail].compute[0].columns[1].valueField;
    },
    `/dataSources/${detail}/compute`,
  );
  add(
    'max-values-zero',
    (p): void => {
      p.dataSources[detail].source.query.resultBindings[0].maxValues = 0;
    },
    bindingPath,
  );
  add(
    'max-values-over-hard-limit',
    (p): void => {
      p.dataSources[detail].source.query.resultBindings[0].maxValues = 1001;
    },
    bindingPath,
  );
  return cases;
}

function buildCascadeWhereCases(base: unknown): Vector[] {
  const detail = DETAIL_SOURCE;
  const cases: Vector[] = [];
  const bindingPath = `/dataSources/${detail}/source/query/resultBindings`;
  const wherePath = `${bindingPath}/0/where`;
  const whereCase = (
    name: string,
    where: unknown,
    path?: string,
    change?: (p: CascadeFixture) => void,
  ): void => {
    cases.push(
      makeCascadeVector(
        base,
        name,
        (p): void => {
          p.schemaVersion = '6.19';
          p.dataSources[detail].source.query.resultBindings[0].where = where;
          change?.(p);
        },
        path,
      ),
    );
  };
  whereCase('where-measure', { field: 'decision-time', op: 'gt', value: 1 });
  whereCase('where-nested', {
    all: [
      { field: 'commerce-id', op: 'in', values: ['A', 'B'] },
      {
        any: [
          { field: 'decision-time', op: 'isNull' },
          { field: 'decision-time', op: 'lte', value: 0 },
        ],
      },
    ],
  });
  whereCase(
    'where-old-version',
    { field: 'decision-time', op: 'gt', value: 1 },
    '/dataSources/',
    (p): void => {
      p.schemaVersion = '6.18';
    },
  );
  whereCase('where-unknown-field', { field: 'absent', op: 'eq', value: 1 }, wherePath);
  whereCase('where-computed-field', { field: 'rep-office-time', op: 'eq', value: 1 }, wherePath);
  whereCase('where-wrong-literal', { field: 'decision-time', op: 'eq', value: '1' }, wherePath);
  whereCase('where-mixed-set', { field: 'commerce-id', op: 'in', values: ['A', 1] }, wherePath);
  whereCase('where-string-order', { field: 'commerce-id', op: 'gt', value: 1 }, wherePath);
  whereCase('where-empty-group', { all: [] }, bindingPath);
  whereCase('where-empty-set', { field: 'commerce-id', op: 'in', values: [] }, bindingPath);
  whereCase('where-unknown-op', { field: 'commerce-id', op: 'contains', value: 'A' }, bindingPath);
  whereCase('where-null-literal', { field: 'commerce-id', op: 'eq', value: null }, bindingPath);
  whereCase(
    'where-extra-key',
    { field: 'commerce-id', op: 'eq', value: 'A', expression: 'x' },
    bindingPath,
  );
  whereCase(
    'where-mixed-node',
    { all: [{ field: 'commerce-id', op: 'isNull' }], field: 'commerce-id', op: 'isNull' },
    bindingPath,
  );
  const leaf = { field: 'commerce-id', op: 'eq', value: 'A' };
  whereCase('where-max-depth', { all: [{ all: [{ all: [{ all: [leaf] }] }] }] });
  whereCase(
    'where-depth-overflow',
    { all: [{ all: [{ all: [{ all: [{ all: [leaf] }] }] }] }] },
    wherePath,
  );
  whereCase(
    'where-leaf-overflow',
    { all: [{ any: Array.from({ length: 64 }, (): { field: string; op: string; value: string } => leaf) }, leaf] },
    wherePath,
  );
  whereCase(
    'where-set-overflow',
    { field: 'commerce-id', op: 'in', values: Array.from({ length: 1001 }, (): string => 'A') },
    bindingPath,
  );
  return cases;
}

function buildPageWindowCases(): Vector[] {
  const cases: Vector[] = [];
  const windowCase = (name: string, change: (page: WindowFixture) => void, path?: string): void => {
    const input: WindowFixture = structuredClone(pageWindow);
    change(input);
    cases.push({ name, input, expected: { ok: path === undefined, ...(path ? { path } : {}) } });
  };
  windowCase('page-window', (): void => {});
  windowCase(
    'page-window-old-version',
    (p): void => {
      p.schemaVersion = '6.19';
    },
    '/dataSources/',
  );
  windowCase(
    'page-window-complete',
    (p): void => {
      p.dataSources.projects.source.resultScope = 'complete';
    },
    '/dataSources/',
  );
  windowCase(
    'page-window-no-limit',
    (p): void => {
      delete p.dataSources.projects.source.query.body.dsl_list[0].order.limit;
    },
    '/dataSources/',
  );
  windowCase(
    'page-window-nonzero-offset',
    (p): void => {
      p.dataSources.projects.source.query.body.dsl_list[0].order.offset = 10;
    },
    '/dataSources/',
  );
  windowCase('page-window-hidden-in-tab', (p): void => {
    const isProjectsTable = (component: WindowComponent): boolean =>
      component.type === 'table' && component.data?.main === 'projects';
    const section = p.sections.find((item): boolean => item.components.some(isProjectsTable));
    const table = section?.components.find(isProjectsTable);
    if (!section || !table) {
      throw new TypeError('The page-window fixture must contain the projects table');
    }
    section.components = section.components.filter((item): boolean => item !== table);
    section.components.push({
      id: 'paged-tab',
      type: 'tabContainer',
      layout: { span: 12 },
      props: { tabs: [{ id: 'projects', label: '项目', component: table }] },
    });
  });
  return cases;
}

/** Shared protocol vectors, exported for authoring and tested by both validators. */
export function queryResultCases(base: unknown): Vector[] {
  if (!hasCascadeSources(base)) {
    throw new TypeError('Expected the query cascade fixture with both participating sources');
  }
  return [
    ...buildCascadeBindingCases(base),
    ...buildCascadeWhereCases(base),
    ...buildPageWindowCases(),
  ];
}

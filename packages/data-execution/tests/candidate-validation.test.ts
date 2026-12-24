import { readFileSync } from 'node:fs';
import type { DimensionFilterDeclaration, Page } from '@metriccanvas/page/internal';
import { expect, it } from 'vitest';
import { parsePage } from '@metriccanvas/page';
import { createCandidateValidator } from '../src/candidates/candidate-validation';
import { candidateContextKey, candidateDependencyIds } from '../src/candidates/filter-candidates';
import { initialFilterValues } from '../src/query/filter-values';
import type { FilterCandidatesResult, RuntimeDataGateway } from '../src/ports';
const gateway: RuntimeDataGateway = {
  async fetchData(): Promise<never> {
    throw Error('candidate trust must not execute a query');
  },
};
const files = {
  'ioc-project-overview': 'pages/business/dashboard/ioc/project/ioc-project-overview.json',
  'ioc-header-unconfigured':
    'packages/page/fixtures/compat/ioc-header-business/ioc-header-unconfigured.json',
};
function load(id: keyof typeof files): Page {
  const parsed = parsePage(JSON.parse(readFileSync(files[id], 'utf8')));
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  return parsed.page;
}
it('ordinary optional empty single choices preserve initial rows; selected values require a receipt', (): void => {
  const raw: {
    iocHeader?: unknown;
    sections: Array<{ components?: Array<{ type: string }> }>;
    filters: Array<{ id: string; treeSelection?: unknown }>;
  } = JSON.parse(readFileSync(files['ioc-project-overview'], 'utf8'));
  delete raw.iocHeader;
  raw.sections = raw.sections.filter(
    (section): boolean => section.components?.[0]?.type !== 'iocHeader',
  );
  // Ordinary hierarchy dimensions retain the legacy presentation and receipt rules.
  const region = raw.filters.find((filter): boolean => filter.id === 'region');
  if (!region) {
    throw new Error('示例缺少 region 筛选');
  }
  delete region.treeSelection;
  const parsed = parsePage(raw);
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) {
    return;
  }
  const page = parsed.page;
  const values = new Map(initialFilterValues(page.filters ?? []));
  const validator = createCandidateValidator(page, gateway);
  expect(validator.trusted('kpi-summary', values)).toBe(true);
  values.set('region', {
    type: 'dimension',
    dimension: 'geo-pc-code',
    level: 'geo',
    values: ['unverified'],
  });
  expect(validator.trusted('kpi-summary', values)).toBe(false);
});
it('an empty optional IOC Region does not require a candidate receipt, while a selected node does', async (): Promise<void> => {
  const page = load('ioc-project-overview');
  const validator = createCandidateValidator(page, gateway);
  const values = new Map(initialFilterValues(page.filters ?? []));
  expect(validator.trusted('kpi-summary', values)).toBe(true);
  await expect(
    validator.verify('kpi-summary', values, new AbortController().signal),
  ).resolves.toBeUndefined();
  values.set('region', {
    type: 'dimension',
    dimension: 'geo-pc-code',
    level: 'geo',
    values: ['全球'],
  });
  expect(validator.trusted('kpi-summary', values)).toBe(false);
  await expect(
    validator.verify('kpi-summary', values, new AbortController().signal),
  ).rejects.toMatchObject({ code: 'DQE_QUERY_REJECTED' });
});
it('explicit independent candidate context blocks initial reuse even before a selection', (): void => {
  const page = load('ioc-header-unconfigured');
  const validator = createCandidateValidator(page, gateway);
  expect(validator.trusted('request', initialFilterValues(page.filters ?? []))).toBe(false);
});

it('keeps candidate constraints in breadth-first order and clear dependencies in the cache key', (): void => {
  const filter: DimensionFilterDeclaration = {
    id: 'target',
    type: 'dimension',
    dimension: 'target',
    candidateContext: { filterIds: ['left', 'right', 'left'], reconcile: 'clear' },
    clearOnChangeOf: ['reset'],
  };
  const filters: DimensionFilterDeclaration[] = [
    filter,
    { id: 'left', type: 'dimension', dimension: 'left', dependsOn: 'shared' },
    { id: 'left', type: 'dimension', dimension: 'duplicate', dependsOn: 'ignored' },
    { id: 'right', type: 'dimension', dimension: 'right', dependsOn: 'shared' },
    { id: 'shared', type: 'dimension', dimension: 'shared', dependsOn: 'left' },
  ];
  expect([...candidateDependencyIds(filter, filters)]).toEqual(['left', 'right', 'shared']);
  expect(candidateContextKey(filter, filters, new Map())).toBe(
    '[null,[["left",null],["reset",null],["right",null],["shared",null]]]',
  );
});

it('collects a dependency level larger than the function argument limit', (): void => {
  const filterIds = Array.from({ length: 150_000 }, (_, index): string => `source-${index}`);
  const parent: DimensionFilterDeclaration = {
    id: 'parent',
    type: 'dimension',
    dimension: 'parent',
    candidateContext: { filterIds, reconcile: 'clear' },
  };
  const dependencies = candidateDependencyIds(
    { id: 'root', type: 'dimension', dimension: 'root', dependsOn: 'parent' },
    [parent],
  );
  expect(dependencies.size).toBe(filterIds.length + 1);
  expect(dependencies.has('parent')).toBe(true);
  expect(filterIds.every((id): boolean => dependencies.has(id))).toBe(true);
});

it('validates shared execution dependencies only once after all directly bound filters', async (): Promise<void> => {
  const page = load('ioc-header-unconfigured');
  const declared = (id: string, ...parents: string[]): DimensionFilterDeclaration => ({
    id,
    type: 'dimension',
    dimension: id,
    candidateContext: { filterIds: [], reconcile: 'clear' },
    clearOnChangeOf: parents,
  });
  page.filters = [
    declared('industry', 'left'),
    declared('band', 'right'),
    declared('left', 'shared'),
    declared('right', 'shared'),
    declared('shared', 'industry'),
  ];
  const requested: string[] = [];
  const validator = createCandidateValidator(page, {
    ...gateway,
    async fetchFilterCandidates(request): Promise<FilterCandidatesResult> {
      requested.push(request.filterId);
      return { kind: 'values', candidates: [{ value: 'v', label: 'v' }] };
    },
  });
  await validator.verify('request', new Map(), new AbortController().signal);
  expect(requested).toEqual(['industry', 'band', 'left', 'right', 'shared']);
});

it('trusts empty selection for optional fixed-option select filterGroup', (): void => {
  const page = load('ioc-header-unconfigured');
  page.filters = [{ id: 'region', type: 'dimension', dimension: 'region', label: '区域' }];
  if (page.dataSources.request.source.type === 'query') {
    page.dataSources.request.source.query.filterBindings = {
      region: { target: 'dimension', queryField: 'region' },
    };
  }
  page.sections = [
    {
      id: 'main',
      components: [
        {
          id: 'region-select',
          type: 'filterGroup',
          layout: { span: 6 },
          props: {
            filterId: 'region',
            display: 'select',
            options: [
              { label: '华东', value: 'east' },
              { label: '华南', value: 'south' },
            ],
          },
        },
      ],
    },
  ];
  const validator = createCandidateValidator(page, gateway);
  expect(validator.trusted('request', new Map())).toBe(true);
  expect(
    validator.trusted(
      'request',
      new Map([['region', { type: 'dimension', dimension: 'region', values: [] }]]),
    ),
  ).toBe(true);
  expect(
    validator.trusted(
      'request',
      new Map([['region', { type: 'dimension', dimension: 'region', values: ['east'] }]]),
    ),
  ).toBe(true);
});

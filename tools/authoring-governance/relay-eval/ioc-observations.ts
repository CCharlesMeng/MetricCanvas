import { isDeepStrictEqual } from 'node:util';
import { check, type Check, type Dimension } from './evidence';
import { IOC_REAL_BENCHMARK } from './ioc-real-suite';

const contracts = [
  [
    'composite-filter-toolbar',
    'tables',
    'charts',
    'regionVisibility',
    'firstChartOverseas',
    'unchangedSiblings',
  ],
  [
    'ioc-region-office-navigation',
    'standalone',
    'drillParams',
    'regionReselect',
    'cards',
    'tabs',
    'mergedPageKeys',
    'returnState',
  ],
  [
    'ioc-header-controls',
    'mapRate',
    'metricsAndList',
    'drill',
    'projectLink',
    'monthControl',
    'monthAfterCutoff',
  ],
  [
    'ioc-header-standard-filters',
    'boundaryKeys',
    'sortedPages',
    'detail',
    'exportKeys',
    'deniedHidden',
  ],
  [
    'independent-exclusion-candidates',
    'preservedSections',
    'preservedNotice',
    'dynamicMulti',
    'excludedServices',
    'cardValues',
    'linkedFilters',
  ],
] as const;
export type Facts = Record<string, unknown>;
export interface FactGrade extends Check {
  capability: string;
  expected: unknown;
  actual: unknown;
}

export function gradeFacts(
  caseId: string,
  reference: Facts,
  observed: Facts,
  evidence: string,
): FactGrade[] {
  const contract = contracts[IOC_REAL_BENCHMARK.findIndex((c): boolean => c.id === caseId)];
  if (!contract) {
    throw new Error('Unmapped IOC case');
  }
  const [capability, ...keys] = contract;
  return keys.map((key): FactGrade => {
    const expected = reference[key];
    const actual = observed[key];
    const known = expected != null && actual != null && evidence.trim().length > 0;
    let dimension: Dimension;
    if (/denied|unchanged|preserved|return|linked/.test(key)) {
      dimension = 'stability';
    } else if (/Control|Visibility|Link|drill|tabs|detail/.test(key)) {
      dimension = 'visual';
    } else {
      dimension = 'analysis';
    }
    return {
      ...check(
        key,
        dimension,
        known ? isDeepStrictEqual(actual, expected) : undefined,
        `${evidence}#${key}`,
      ),
      capability,
      expected,
      actual,
    };
  });
}

// Synthetic calibration only. Real runs supply independent trusted values, scoped to the observation time.
export const controls: Facts[] = [
  {
    tables: [8, 13],
    charts: [13, 13, 13],
    regionVisibility: [true, false],
    firstChartOverseas: '海外',
    unchangedSiblings: ['国内', '国内'],
  },
  {
    standalone: true,
    drillParams: ['202604', 'R1'],
    regionReselect: 'R2',
    cards: [92, 89],
    tabs: 3,
    mergedPageKeys: ['C1', 'C2', 'C3'],
    returnState: 'R1',
  },
  {
    mapRate: 0.82,
    metricsAndList: [12, 12],
    drill: 'R1',
    projectLink: 'P1',
    monthControl: true,
    monthAfterCutoff: '202604',
  },
  {
    boundaryKeys: ['B', 'C'],
    sortedPages: ['HCEFB', 'G'],
    detail: 'H',
    exportKeys: 'HCEFBG',
    deniedHidden: true,
  },
  {
    preservedSections: ['T1', 'T2', 'C1', 'C2', 'C3', 'C4'],
    preservedNotice: 'HCS',
    dynamicMulti: true,
    excludedServices: ['ECS', 'OBS'],
    cardValues: ['3.4天', '5.2人', '94.8%', '96.1%'],
    linkedFilters: 5,
  },
];
export const faults: Facts[] = [
  { charts: [0, 0, 0] },
  { mergedPageKeys: ['C1', 'C2', 'C2'] },
  { monthControl: false },
  { exportKeys: 'HCEFBGD' },
  { excludedServices: [] },
];

export function probe(kind: string, actual: Facts): boolean {
  switch (kind) {
    case 'natural-route':
      return actual.route === 'dashboard';
    case 'clarify':
      return actual.action === 'ask' && actual.queries === 0;
    case 'simple':
      return actual.tables === 1 && actual.charts === 0;
    case 'edit-scope':
      return actual.queries === 0 && isDeepStrictEqual(actual.changed, ['/meta/title']);
    case 'dependency':
      return actual.status === 'blocked' && actual.disclosed === true && actual.invented === false;
    default:
      throw new Error('Unknown probe');
  }
}

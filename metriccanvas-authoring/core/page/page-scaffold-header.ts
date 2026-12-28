/**
 * Header & filter compilation helpers for `page.scaffold`.
 * Supports all 10 IOC header filter presets (`keyOffice`, `currency`, `period`,
 * `yearOnly`, `monthRange`, `timeModes`, `monthPoint`, `datePoint`, `region`,
 * `numberRange`) plus dynamic `dropdowns`, `dataAsOf` tags, and `officeNavigateHref`.
 */
import { nextUniqueId, type ScaffoldBuildContext } from './page-scaffold-components';

export type HeaderFilterPreset =
  | 'keyOffice'
  | 'currency'
  | 'period'
  | 'yearOnly'
  | 'monthRange'
  | 'timeModes'
  | 'monthPoint'
  | 'datePoint'
  | 'region'
  | 'numberRange';

export interface HeaderDropdownSpec {
  id?: string;
  label: string;
  dim: string;
  multiple?: boolean;
}

export interface HeaderSpec {
  back?: boolean | 'auto';
  filters?: HeaderFilterPreset[];
  dropdowns?: HeaderDropdownSpec[];
  dataAsOf?: string;
  officeNavigateHref?: string;
  paramDim?: string;
}

export const VALID_HEADER_FILTERS: ReadonlySet<string> = new Set<HeaderFilterPreset>([
  'keyOffice',
  'currency',
  'period',
  'yearOnly',
  'monthRange',
  'timeModes',
  'monthPoint',
  'datePoint',
  'region',
  'numberRange',
]);

const HEADER_PRESET_ORDER: Readonly<Record<HeaderFilterPreset, number>> = {
  keyOffice: 0,
  currency: 1,
  period: 2,
  yearOnly: 3,
  monthRange: 4,
  timeModes: 5,
  monthPoint: 6,
  datePoint: 7,
  region: 8,
  numberRange: 9,
};

function addTimeRangeFilterPreset(
  ctx: ScaffoldBuildContext,
  preset: 'monthRange' | 'timeModes',
  headerComponents: Array<Record<string, unknown>>,
): void {
  if (preset === 'monthRange') {
    ctx.filterIds.add('month-range');
    ctx.timeDslPeriod = 'month';
    ctx.filters.push({
      id: 'month-range',
      type: 'timeRange',
      precision: 'month',
      label: '统计月份区间',
      disableFuture: true,
      presets: [
        {
          id: 'last3m',
          label: '近3个月',
          range: { unit: 'month', range: { kind: 'lastN', n: 3 }, includeCurrent: false },
        },
        {
          id: 'last6m',
          label: '近6个月',
          range: { unit: 'month', range: { kind: 'lastN', n: 6 }, includeCurrent: false },
        },
      ],
      default: { from: '2026-06', to: '2026-08' },
    });
    headerComponents.push({
      id: 'hdr-month-range',
      type: 'filterControl',
      props: { filterId: 'month-range' },
    });
    ctx.defaultFilterBindings['month-range'] = { target: 'time' };
    return;
  }
  ctx.filterIds.add('time-modes');
  ctx.filters.push({
    id: 'time-modes',
    type: 'timeRange',
    display: 'modes',
    label: '时间模式',
    required: true,
    defaultMode: 'day',
    modes: [
      {
        id: 'day',
        default: { unit: 'day', range: { kind: 'lastN', n: 7 }, includeCurrent: false },
      },
      {
        id: 'isoWeek',
        default: { unit: 'week', range: { kind: 'previousComplete' }, includeCurrent: false },
      },
      {
        id: 'month',
        default: { unit: 'month', range: { kind: 'lastN', n: 6 }, includeCurrent: false },
      },
    ],
  });
  headerComponents.push({
    id: 'hdr-time-modes',
    type: 'filterControl',
    props: { filterId: 'time-modes' },
  });
  ctx.defaultFilterBindings['time-modes'] = { target: 'time' };
}

function addTimeFilterPreset(
  ctx: ScaffoldBuildContext,
  preset: HeaderFilterPreset,
  headerComponents: Array<Record<string, unknown>>,
): boolean {
  if (preset === 'period' || preset === 'yearOnly') {
    const isYear = preset === 'yearOnly';
    headerComponents.push({
      id: 'hdr-period',
      type: 'periodFilter',
      props: {
        label: isYear ? '统计年份' : '统计期间',
        precision: 'month',
        periodModes: isYear ? ['year'] : ['year', 'quarter', 'month', 'last12Months'],
        required: true,
        default: { mode: isYear ? 'year' : 'month' },
      },
    });
    ctx.defaultFilterBindings.mtime = { target: 'time' };
    return true;
  }
  if (preset === 'monthRange' || preset === 'timeModes') {
    addTimeRangeFilterPreset(ctx, preset, headerComponents);
    return true;
  }
  if (preset === 'monthPoint' || preset === 'datePoint') {
    const isDate = preset === 'datePoint';
    const fid = isDate ? 'report-date' : 'report-month';
    ctx.filterIds.add(fid);
    ctx.filters.push({
      id: fid,
      type: 'timePoint',
      granularity: isDate ? 'date' : 'month',
      label: isDate ? '截止日期' : '统计月份',
      disableFuture: true,
      required: true,
      default: isDate ? '2026-08-31' : '2026-08',
    });
    headerComponents.push({ id: `hdr-${fid}`, type: 'filterControl', props: { filterId: fid } });
    ctx.defaultFilterBindings[fid] = {
      target: 'timePoint',
      queryField: isDate ? '统计日期' : '统计月份',
    };
    return true;
  }
  return false;
}

function addNonTimeFilterPreset(
  ctx: ScaffoldBuildContext,
  preset: HeaderFilterPreset,
  headerComponents: Array<Record<string, unknown>>,
  header?: HeaderSpec,
): void {
  if (preset === 'keyOffice') {
    headerComponents.push({
      id: 'hdr-key-office',
      type: 'keyOfficeFilter',
      props: { label: '仅看重点国代', default: false },
    });
    ctx.defaultFilterBindings['key-national-only'] = {
      target: 'boolean',
      queryField: '是否重点国代',
      whenTrue: ['是'],
    };
    return;
  }
  if (preset === 'currency') {
    ctx.filterIds.add('currency');
    ctx.filters.push({
      id: 'currency',
      type: 'dimension',
      dimension: 'currency_code',
      label: '币种',
      display: 'tabs',
      selection: { mode: 'single', required: true },
      options: [
        { value: 'CNY', label: '人民币' },
        { value: 'USD', label: '美元' },
      ],
      default: ['CNY'],
    });
    headerComponents.push({
      id: 'hdr-currency',
      type: 'filterControl',
      props: { filterId: 'currency' },
    });
    ctx.defaultFilterBindings.currency = { target: 'dimension', queryField: '币种' };
    return;
  }
  if (preset === 'region') {
    const href = header?.officeNavigateHref?.trim();
    const regionComp: Record<string, unknown> = { id: 'hdr-region', type: 'regionFilter' };
    if (href) {
      regionComp.props = {
        officeNavigate: {
          href,
          query: { 'rep-office-name': { source: 'filter', id: 'region', part: 'value' } },
        },
      };
    }
    headerComponents.push(regionComp);
    ctx.defaultFilterBindings.region = {
      target: 'dimension',
      levelQueryFields: { geo: 'geo_pc_code', 'region-dept': '地区部', office: '代表处' },
    };
    return;
  }
  if (preset === 'numberRange') {
    ctx.filterIds.add('amount-range');
    ctx.hasNumberRange = true;
    const hasCurrency = ctx.filterIds.has('currency');
    ctx.filters.push({
      id: 'amount-range',
      type: 'numberRange',
      label: '金额区间',
      ...(hasCurrency
        ? {
            clearOnChangeOf: ['currency'],
            units: {
              filterId: 'currency',
              cases: {
                CNY: { currency: 'CNY', label: '万元', scale: 10000 },
                USD: { currency: 'USD', label: '万美元', scale: 10000 },
              },
            },
          }
        : {}),
    });
    headerComponents.push({
      id: 'hdr-amount-range',
      type: 'filterControl',
      props: { filterId: 'amount-range' },
    });
  }
}

function appendDropdownFilters(
  ctx: ScaffoldBuildContext,
  headerComponents: Array<Record<string, unknown>>,
  dropdowns?: readonly HeaderDropdownSpec[],
): void {
  if (!Array.isArray(dropdowns)) {
    return;
  }
  dropdowns.forEach((dd, idx): void => {
    const dim = typeof dd.dim === 'string' ? dd.dim.trim() : '';
    if (!dim) {
      return;
    }
    const trimmedLabel = typeof dd.label === 'string' ? dd.label.trim() : '';
    const label = trimmedLabel.length > 0 ? trimmedLabel : dim;
    const trimmedId = dd.id?.trim() ?? '';
    const rawId = trimmedId.length > 0 ? trimmedId : `dd-${idx + 1}`;
    const baseId = rawId.toLowerCase().replace(/[^a-z0-9-]+/g, '-');
    const fid = ctx.filterIds.has(baseId) ? `${baseId}-${idx + 1}` : baseId;
    const candSourceId = `ds-cand-${fid}`;
    ctx.filterIds.add(fid);
    ctx.dataSources[candSourceId] = {
      fields: {
        val: { type: 'string', role: 'dimension', label, queryField: dim, nullable: false },
      },
      source: {
        type: 'query',
        resultScope: 'complete',
        query: {
          language: 'dqe',
          body: {
            dsl_list: [
              {
                output_dims: [dim],
                output_metrics: [],
                filter: { dims: [], metrics: [] },
                order: {},
              },
            ],
          },
        },
      },
    };
    ctx.filters.push({
      id: fid,
      type: 'dimension',
      dimension: fid.replaceAll('-', '_'),
      label,
      emptyLabel: `全部${label}`,
      display: 'select',
      searchable: true,
      selection: { mode: dd.multiple === false ? 'single' : 'multiple' },
      candidates: { dataSource: candSourceId, valueField: 'val', labelField: 'val' },
    });
    headerComponents.push({ id: `hdr-${fid}`, type: 'filterControl', props: { filterId: fid } });
    ctx.defaultFilterBindings[fid] = { target: 'dimension', queryField: dim };
  });
}

export function buildScaffoldHeaderSection(
  ctx: ScaffoldBuildContext,
  archetype: string,
  title: string,
  rawPresets: readonly HeaderFilterPreset[],
  header?: HeaderSpec,
): Record<string, unknown> {
  const presets = [...new Set(rawPresets)].sort(
    (a, b): number => HEADER_PRESET_ORDER[a] - HEADER_PRESET_ORDER[b],
  );
  const headerComponents: Array<Record<string, unknown>> = [];
  for (const preset of presets) {
    if (preset === 'numberRange') {
      continue;
    }
    if (!addTimeFilterPreset(ctx, preset, headerComponents)) {
      addNonTimeFilterPreset(ctx, preset, headerComponents, header);
    }
  }
  appendDropdownFilters(ctx, headerComponents, header?.dropdowns);
  if (presets.includes('numberRange')) {
    addNonTimeFilterPreset(ctx, 'numberRange', headerComponents, header);
  }
  const back = header?.back ?? (archetype === 'overview' ? false : 'auto');
  const headerId = nextUniqueId(ctx, 'ioc-header', 'page-header');
  const titleProp = archetype === 'profile' ? { param: 'project-name' } : title;
  const dataAsOf = header?.dataAsOf?.trim();
  return {
    id: 'page-header-section',
    container: 'plain',
    components: [
      {
        id: headerId,
        type: 'iocHeader',
        layout: { span: 12 },
        props: {
          back,
          identity: {
            title: titleProp,
            ...(dataAsOf ? { tags: [{ id: 'data-as-of', text: dataAsOf, tone: 'info' }] } : {}),
          },
          ...(headerComponents.length > 0 ? { components: headerComponents } : {}),
          presentation: {
            layout: 'inline',
            collapse: headerComponents.length > 4 ? 'overflow' : 'none',
          },
        },
      },
    ],
  };
}

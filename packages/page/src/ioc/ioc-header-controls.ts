import type {
  BooleanFilterDeclaration,
  DimensionFilterDeclaration,
  TimeRangeFilterDeclaration,
} from '../filters/filter';
import type { IocHeaderControl, IocHeaderDeclaration } from '../schema/ioc-header';

export const IOC_PERIOD_FILTER_ID = 'mtime' as const;
export const IOC_KEY_OFFICE_CANONICAL_ID = 'key-national-only' as const;
export const IOC_CURRENCY_FILTER_ID = 'currency' as const;

const DEFAULT_CURRENCY_OPTIONS = [
  { value: 'CNY', label: '人民币' },
  { value: 'USD', label: '美元' },
] as const;

/** Child identity is independent from the existing public filter identity. */
export function iocHeaderControlFilterId(control: IocHeaderControl): string {
  if (control.type === 'regionFilter') {
    return 'region';
  }
  if (control.type === 'periodFilter') {
    return IOC_PERIOD_FILTER_ID;
  }
  if (control.type === 'keyOfficeFilter') {
    return IOC_KEY_OFFICE_CANONICAL_ID;
  }
  if (control.type === 'currencyFilter') {
    return IOC_CURRENCY_FILTER_ID;
  }
  return control.props.filterId;
}

export function iocHeaderFilterIds(header: IocHeaderDeclaration): string[] {
  return header.components?.map(iocHeaderControlFilterId) ?? header.filterIds ?? [];
}

type RegionProps = NonNullable<Extract<IocHeaderControl, { type: 'regionFilter' }>['props']>;

export function iocOfficeNavigation(
  header?: IocHeaderDeclaration,
): RegionProps['officeNavigate'] {
  const region = header?.components?.find(
    (control): control is Extract<IocHeaderControl, { type: 'regionFilter' }> =>
      control.type === 'regionFilter',
  );
  return region?.props?.officeNavigate;
}

/** The Operation Map organization control has one product-owned declaration. */
export function standardIocRegionFilter(): DimensionFilterDeclaration {
  return {
    id: 'region',
    type: 'dimension',
    dimension: 'geo-pc-code',
    label: '区域',
    emptyLabel: '区域',
    display: 'tree',
    treeSelection: 'level',
    selection: { mode: 'single' },
    defaultLevel: 'geo',
    hierarchy: [
      { id: 'geo', dimension: 'geo-pc-code', label: '全球' },
      { id: 'region-dept', dimension: 'region-dept-code', label: '地区部' },
      { id: 'office', dimension: 'rep-office-code', label: '代表处' },
    ],
  };
}

/** Standard IOC period filter injected by `type: "periodFilter"` in `iocHeader.components`. */
export function standardIocPeriodFilter(
  props?: NonNullable<Extract<IocHeaderControl, { type: 'periodFilter' }>['props']>,
): TimeRangeFilterDeclaration {
  return {
    id: IOC_PERIOD_FILTER_ID,
    type: 'timeRange',
    display: 'period',
    precision: props?.precision ?? 'month',
    label: props?.label ?? '统计期间',
    required: props?.required ?? true,
    default: (props?.default ?? { mode: 'month' }) as TimeRangeFilterDeclaration['default'],
    ...(props?.periodModes ? { periodModes: props.periodModes } : {}),
    ...(props?.min !== undefined ? { min: props.min } : {}),
    ...(props?.max !== undefined ? { max: props.max } : {}),
    ...(props?.disableFuture !== undefined ? { disableFuture: props.disableFuture } : {}),
    ...(props?.availability ? { availability: props.availability } : {}),
  };
}

/** Standard IOC key-office filter injected by `type: "keyOfficeFilter"` in `iocHeader.components`. */
export function standardIocKeyOfficeFilter(
  props?: NonNullable<Extract<IocHeaderControl, { type: 'keyOfficeFilter' }>['props']>,
): BooleanFilterDeclaration {
  return {
    id: IOC_KEY_OFFICE_CANONICAL_ID,
    type: 'boolean',
    label: props?.label ?? '仅看重点国代',
    default: props?.default ?? false,
  };
}

/** Standard IOC currency switcher injected by `type: "currencyFilter"` in `iocHeader.components`. */
export function standardIocCurrencyFilter(
  props?: NonNullable<Extract<IocHeaderControl, { type: 'currencyFilter' }>['props']>,
): DimensionFilterDeclaration {
  const options = props?.options?.length
    ? props.options.map((option) => ({ ...option }))
    : DEFAULT_CURRENCY_OPTIONS.map((option) => ({ ...option }));
  const fallbackDefault = options[0]?.value ?? 'CNY';
  return {
    id: IOC_CURRENCY_FILTER_ID,
    type: 'dimension',
    dimension: IOC_CURRENCY_FILTER_ID,
    label: props?.label ?? '币种',
    display: 'tabs',
    selection: { mode: 'single', required: true },
    options,
    default: [props?.default ?? fallbackDefault],
  };
}

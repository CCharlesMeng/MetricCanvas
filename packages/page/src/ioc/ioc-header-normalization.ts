import { walkDocumentComponents } from '../components/component-walk';
import type { TypedError } from '../errors';
import {
  documentIocHeader,
  headerDeclarations,
  iocHeaderDeclaration,
  mapIocHeader,
} from './header-binding';
import {
  IOC_KEY_OFFICE_CANONICAL_ID,
  IOC_PERIOD_FILTER_ID,
  iocHeaderFilterIds,
  iocOfficeNavigation,
  standardIocKeyOfficeFilter,
  standardIocPeriodFilter,
  standardIocRegionFilter,
} from './ioc-header-controls';
import type { IocHeaderControl } from '../schema/ioc-header';
import type { Page } from '../page-types';

type RecordValue = Record<string, unknown>;
const OFFICE_NAVIGATION_PROJECTION = Symbol.for('metriccanvas.officeNavigationProjection');

function record(value: unknown): RecordValue | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as RecordValue)
    : undefined;
}

function markOfficeNavigationProjection(page: Page): Page {
  const marked = { ...page };
  Object.defineProperty(marked, OFFICE_NAVIGATION_PROJECTION, {
    value: true,
    enumerable: false,
    configurable: true,
  });
  return marked;
}

function isOfficeNavigationProjection(input: unknown): input is Page {
  return (
    input !== null &&
    typeof input === 'object' &&
    Reflect.get(input, OFFICE_NAVIGATION_PROJECTION) === true
  );
}

function findHeaderControl(header: RecordValue, type: string): RecordValue | undefined {
  if (!Array.isArray(header.components)) {
    return undefined;
  }
  for (const item of header.components as readonly unknown[]) {
    const control = record(item);
    if (control?.type === type) {
      return control;
    }
  }
  return undefined;
}

function standardControlFilterId(control: RecordValue): unknown {
  if (control.type === 'regionFilter') {
    return 'region';
  }
  if (control.type === 'periodFilter') {
    return IOC_PERIOD_FILTER_ID;
  }
  if (control.type === 'keyOfficeFilter') {
    return IOC_KEY_OFFICE_CANONICAL_ID;
  }
  return record(control.props)?.filterId;
}

/** Expand standard built-in IOC header controls (`regionFilter`, `periodFilter`, `keyOfficeFilter`) into runtime filter projections. */
export function expandIocHeaderRegion(document: unknown): unknown {
  const page = record(document);
  const header = documentIocHeader(document);
  if (!page || !header || !Array.isArray(header.components)) {
    return document;
  }
  if (page.filters !== undefined && !Array.isArray(page.filters)) {
    return document;
  }
  const existing = (page.filters ?? []) as unknown[];
  const existingIds = new Set(existing.map((filter): unknown => record(filter)?.id));
  const injected: unknown[] = [];
  if (findHeaderControl(header, 'regionFilter') && !existingIds.has('region')) {
    injected.push(standardIocRegionFilter());
  }
  const periodControl = findHeaderControl(header, 'periodFilter');
  if (periodControl && !existingIds.has(IOC_PERIOD_FILTER_ID)) {
    injected.push(
      standardIocPeriodFilter(
        record(periodControl.props) as Extract<IocHeaderControl, { type: 'periodFilter' }>['props'],
      ),
    );
  }
  const keyOfficeControl = findHeaderControl(header, 'keyOfficeFilter');
  if (keyOfficeControl && !existingIds.has(IOC_KEY_OFFICE_CANONICAL_ID)) {
    injected.push(
      standardIocKeyOfficeFilter(
        record(keyOfficeControl.props) as Extract<
          IocHeaderControl,
          { type: 'keyOfficeFilter' }
        >['props'],
      ),
    );
  }
  if (injected.length === 0) {
    return document;
  }
  return { ...page, filters: [...existing, ...injected] };
}

/** Existing execution consumers receive the same canonical filter projection as before. */
export function canonicalIocHeaderControls(page: Page): Page {
  if (iocOfficeNavigation(iocHeaderDeclaration(page))) {
    return markOfficeNavigationProjection(page);
  }
  return mapIocHeader(page, (header): typeof header => {
    if (!header.components) {
      return header;
    }
    const { components, ...rest } = header;
    return { ...rest, filterIds: iocHeaderFilterIds(header) };
  });
}

/** A parsed Page can be parsed again without treating its expanded standard header controls as authored. */
export function sourceIocRegionDocument(input: unknown): unknown {
  if (!isOfficeNavigationProjection(input)) {
    return input;
  }
  const header = iocHeaderDeclaration(input);
  const injectedIds = new Set<string>(['region']);
  if (header?.components?.some((control): boolean => control.type === 'periodFilter')) {
    injectedIds.add(IOC_PERIOD_FILTER_ID);
  }
  if (header?.components?.some((control): boolean => control.type === 'keyOfficeFilter')) {
    injectedIds.add(IOC_KEY_OFFICE_CANONICAL_ID);
  }
  return { ...input, filters: input.filters?.filter((filter): boolean => !injectedIds.has(filter.id)) };
}

function controlIdentityErrors(controls: unknown[], base: string, ids: Set<unknown>): TypedError[] {
  const errors: TypedError[] = [];
  const filters = new Set<unknown>();
  controls.forEach((value, index): void => {
    const control = record(value);
    if (!control) {
      return;
    }
    const path = `${base}/components/${index}`;
    if (ids.has(control.id)) {
      errors.push({
        type: 'SCHEMA_ERROR',
        path: `${path}/id`,
        message: '页头子组件 id 不能与其他组件重复',
      });
    }
    ids.add(control.id);
    const filterId = standardControlFilterId(control);
    if (filterId === undefined) {
      return;
    }
    if (filters.has(filterId)) {
      errors.push({ type: 'SCHEMA_ERROR', path, message: '页头筛选不能重复认领' });
    }
    filters.add(filterId);
  });
  return errors;
}

const STANDARD_CONTROL_CONFLICTS = [
  { type: 'regionFilter', filterId: 'region', label: 'RegionFilter' },
  { type: 'periodFilter', filterId: IOC_PERIOD_FILTER_ID, label: 'PeriodFilter' },
  { type: 'keyOfficeFilter', filterId: IOC_KEY_OFFICE_CANONICAL_ID, label: 'KeyOfficeFilter' },
] as const;

/** Source-only checks run before expansion, so authored duplicates remain observable. */
export function iocHeaderControlErrors(document: unknown): TypedError[] {
  const errors: TypedError[] = [];
  const ids = new Set<unknown>();
  walkDocumentComponents(document, (component): Set<unknown> => ids.add(component.id));
  const filters = record(document)?.filters;
  for (const { props, path } of headerDeclarations(document)) {
    if (props.components === undefined) {
      continue;
    }
    if (path === '/iocHeader') {
      errors.push({
        type: 'SCHEMA_ERROR',
        path: `${path}/components`,
        message: '页头子组件必须声明在首 section 的 iocHeader 组件中',
      });
    }
    if (props.filterIds !== undefined) {
      errors.push({
        type: 'SCHEMA_ERROR',
        path: `${path}/components`,
        message: 'components 与 filterIds 不能同时声明',
      });
    }
    if (!Array.isArray(props.components)) {
      continue;
    }
    errors.push(...controlIdentityErrors(props.components, path, ids));
    if (Array.isArray(filters)) {
      for (const spec of STANDARD_CONTROL_CONFLICTS) {
        if (
          findHeaderControl(props, spec.type) &&
          filters.some((filter: unknown): boolean => record(filter)?.id === spec.filterId)
        ) {
          errors.push({
            type: 'SCHEMA_ERROR',
            path: '/filters',
            message: `${spec.label} 已拥有 ${spec.filterId} 筛选，不能再声明 filters.${spec.filterId}`,
          });
        }
      }
    }
  }
  return errors;
}

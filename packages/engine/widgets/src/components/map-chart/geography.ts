import {
  ownEntry,
  fieldName,
  IOC_REGION_LEVELS,
  type IocOrganizationLevel,
  isIocOrganizationLevel,
  isIocRegionFilterId,
  isIocRegionMapHierarchyFilter,
  type MapChartProps,
  type MapGeography,
  type MapGeographyEntry,
  mapGeographyEntryZ,
  type Row,
} from '@metriccanvas/page/internal';
import { debugWarn } from '../../shared/contexts/debug-warnings';
import { rowFieldRawValue } from '../../shared/formatting/field-presentation';

export type OrganizationLevel = IocOrganizationLevel;
export type RegionMapDisplayNames = Readonly<
  Partial<Record<OrganizationLevel, Readonly<Record<string, string>>>>
>;
type Entry = MapGeographyEntry;
export interface GeographyInput {
  host?: MapGeography;
  page?: MapGeography;
  displayNames?: RegionMapDisplayNames;
}

export function organizationBinding(
  props: MapChartProps,
): { level: OrganizationLevel; field: string } | undefined {
  if (
    isIocRegionMapHierarchyFilter(props.hierarchyFilter) &&
    props.parentField &&
    props.codeField
  ) {
    return { level: IOC_REGION_LEVELS.office, field: fieldName(props.codeField) };
  }
  for (const action of props.actions ?? []) {
    if (
      'writeFilter' in action &&
      isIocRegionFilterId(action.writeFilter) &&
      isIocOrganizationLevel(action.level)
    ) {
      return {
        level: action.level,
        field:
          'field' in action && action.field ? fieldName(action.field) : fieldName(props.nameField),
      };
    }
  }
  return undefined;
}

function lookup(
  map: 'china' | 'world',
  level: OrganizationLevel,
  value: string,
  catalog?: MapGeography,
): Entry | undefined {
  const entries = catalog?.[map]?.[level];
  return entries != null && Object.hasOwn(entries, value) ? entries[value] : undefined;
}

// Host configuration is a snapshot. Publish replaced records when it changes.
const validated = new WeakMap<Entry, Entry>();
function validatedEntry(raw: Entry): Entry | undefined {
  if (typeof raw !== 'object' || !raw) {
    return undefined;
  }
  const cached = validated.get(raw);
  if (cached) {
    return cached;
  }
  const result = mapGeographyEntryZ.safeParse(raw);
  if (result.success) {
    validated.set(raw, result.data);
    return result.data;
  }
  debugWarn(
    'MC 地理资料字段无效',
    result.error.issues.map((issue): string => issue.path.join('.')),
  );
  const point = mapGeographyEntryZ.shape.point.safeParse(raw.point);
  const viewport = mapGeographyEntryZ.shape.viewport.safeParse(raw.viewport);
  const features = mapGeographyEntryZ.shape.features.safeParse(raw.features);
  const entry = { point: point.data, viewport: viewport.data, features: features.data };
  validated.set(raw, entry);
  return entry;
}

export function organizationEntries(
  input: GeographyInput,
  map: 'china' | 'world',
  level: OrganizationLevel,
  value: string,
): { host?: Entry; page?: Entry } {
  const raw = lookup(map, level, value, input.host);
  return { host: raw && validatedEntry(raw), page: lookup(map, level, value, input.page) };
}

interface PlacementInputs {
  host?: Entry;
  page?: Entry;
  alias?: string;
}

export function resolvePlacement(
  host: PlacementInputs['host'],
  page: PlacementInputs['page'],
  alias: PlacementInputs['alias'],
  value: string,
): { point: NonNullable<Entry['point']>; features: NonNullable<Entry['features']> } {
  const point = page?.point ?? (alias ? { feature: alias } : host?.point);
  const features = page?.features ?? host?.features ?? [alias ?? value];
  return { point: point ?? { feature: value }, features };
}

function organizationDisplayName(
  value: string,
  names?: Readonly<Record<string, string>>,
): string | undefined {
  if (!value) {
    return undefined;
  }
  const name = names != null && Object.hasOwn(names, value) ? names[value] : undefined;
  return typeof name === 'string' ? name.trim() || undefined : undefined;
}

export function mapRows(
  rows: Row[],
  nameField: string,
  props: MapChartProps,
  input?: GeographyInput,
): {
  points: Map<string, Row>;
  areas: Map<string, Row | undefined>;
  placements: Map<Row, ReturnType<typeof resolvePlacement>>;
  shared: boolean;
  displayNames: Map<Row, string>;
} {
  const points = new Map<string, Row>();
  const areas = new Map<string, Row | undefined>();
  const placements = new Map<Row, ReturnType<typeof resolvePlacement>>();
  const displayNames = new Map<Row, string>();
  const binding = organizationBinding(props);
  const organizationNames = binding && input?.displayNames?.[binding.level];
  const shared = Boolean(binding) && (Boolean(input?.host) || Boolean(input?.page));
  for (const row of rows) {
    const name = String(rowFieldRawValue(row, nameField) ?? '');
    const organization = String(rowFieldRawValue(row, binding?.field ?? nameField) ?? '');
    const entries =
      binding != null && input != null
        ? organizationEntries(input, props.map, binding.level, organization)
        : { host: undefined, page: undefined };
    const placement = resolvePlacement(
      entries.host,
      entries.page,
      ownEntry(props.nameMap, name),
      name,
    );
    const displayName = organizationDisplayName(organization, organizationNames);
    if (displayName) {
      displayNames.set(row, displayName);
    }
    placements.set(row, placement);
    points.set(name, row);
    for (const feature of placement.features) {
      areas.set(feature, shared && areas.has(feature) ? undefined : row);
    }
  }
  return {
    points,
    areas,
    placements,
    shared,
    displayNames,
  };
}

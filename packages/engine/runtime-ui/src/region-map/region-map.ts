import {
  type IocOrganizationLevel,
  isIocGlobalRegionValue,
  isIocOrganizationLevel,
  type MapGeography,
} from '@metriccanvas/page/internal';
import {
  type GeographyInput,
  type MapViewport,
  organizationEntries,
  type RegionMapDisplayNames,
} from '../../../widgets/src/internal';

export type { MapGeography } from '@metriccanvas/page/internal';
export type { RegionMapDisplayNames } from '../../../widgets/src/internal';

import type { DimensionValuesSnapshot, FilterCandidate, FilterValue } from '../../../runtime/src';

export interface RegionMapViewportRequest {
  level: IocOrganizationLevel;
  value: string;
  basemap: 'china' | 'world';
}

export interface RegionMapAdapter {
  geography?: MapGeography;
  displayNames?: RegionMapDisplayNames;
  resolveViewport?: (
    request: RegionMapViewportRequest,
    options: { signal: AbortSignal },
  ) => Promise<MapViewport | undefined>;
}

export function hasRegionMapRouting(adapter?: RegionMapAdapter): boolean {
  // A mount that supplies only display names keeps its existing Region selection path.
  return (
    !!adapter &&
    (adapter.displayNames === undefined || !!adapter.geography || !!adapter.resolveViewport)
  );
}

export type { MapViewport };

export const REGION_MAP_CONTEXT = Symbol('region-map');
export interface RegionMapContext {
  frozenViewport?: (key: string) => MapViewport | undefined;
  overrides: () => MapGeography | undefined;
  capture?: (key: string, read: () => MapViewport | undefined) => () => void;
  adapter: () => RegionMapAdapter | undefined;
  selection: () => Pick<RegionMapViewportRequest, 'level' | 'value'> | undefined;
}

export function regionMapSelection(
  value?: FilterValue,
): Readonly<Pick<RegionMapViewportRequest, 'level' | 'value'>> | undefined {
  if (value?.type !== 'dimension' || value.values.length !== 1) {
    return undefined;
  }
  const { level } = value;
  const [selected] = value.values;
  if (isIocOrganizationLevel(level) && selected && !isIocGlobalRegionValue(selected)) {
    return { level, value: selected } as const;
  }
  return undefined;
}

function matchesExpectedParent(node: FilterCandidate, parent?: { value: unknown }): boolean {
  if (!parent) {
    return true;
  }
  return typeof parent.value === 'string' && node.parent?.value === parent.value;
}

export function regionMapCandidate(
  snapshot: DimensionValuesSnapshot,
  level: IocOrganizationLevel,
  value: unknown,
  parent?: { value: unknown },
): FilterCandidate | undefined {
  if (snapshot.status !== 'ready' || typeof value !== 'string') {
    return undefined;
  }
  const node = snapshot.candidates.find(
    (candidate): boolean => candidate.level === level && candidate.value === value && !candidate.disabled,
  );
  if (!node || !matchesExpectedParent(node, parent)) {
    return undefined;
  }
  return node;
}

function isValidViewportBounds(longitude: number, latitude: number, zoom: number): boolean {
  const validLng = Number.isFinite(longitude) && Math.abs(longitude) <= 180;
  const validLat = Number.isFinite(latitude) && Math.abs(latitude) <= 90;
  return validLng && validLat && Number.isFinite(zoom) && zoom > 0;
}

export async function resolveRegionMapViewport(
  adapter: RegionMapAdapter,
  request: RegionMapViewportRequest,
  signal: AbortSignal,
): Promise<MapViewport | undefined> {
  const viewport = await adapter.resolveViewport?.(request, { signal });
  if (!viewport || !Array.isArray(viewport.center) || viewport.center.length !== 2) {
    return undefined;
  }
  const [longitude, latitude] = viewport.center;
  if (!isValidViewportBounds(longitude, latitude, viewport.zoom)) {
    return undefined;
  }
  return { center: [longitude, latitude], zoom: viewport.zoom };
}

export function selectedViewport(
  input: GeographyInput,
  request: RegionMapViewportRequest,
  dynamic?: MapViewport,
): MapViewport | undefined {
  const { host, page } = organizationEntries(input, request.basemap, request.level, request.value);
  const merged = { ...dynamic, ...host?.viewport, ...page?.viewport };
  if (merged.center != null && merged.zoom) {
    return { center: merged.center, zoom: merged.zoom };
  }
  return undefined;
}

export function viewportKey(basemap: string, level?: string, value?: string): string {
  return JSON.stringify([basemap, level, value]);
}

import {
  fieldName,
  hierarchyLevelOf,
  IOC_REGION_LEVELS,
  isIocGlobalRegionValue,
  isIocOrganizationLevel,
  type FilterDeclaration,
  type MapChartProps,
  type Row,
  ownEntry,
} from '@metriccanvas/page/internal';
import type {
  DimensionFilterValue,
  DimensionValuesSnapshot,
  FilterCandidate,
  FilterValue,
} from '../../../runtime/src';

export type MapClickDecision =
  | { kind: 'drill'; filterId: string; value: DimensionFilterValue }
  | { kind: 'navigate' }
  | { kind: 'ignore' };

export interface MapBackTarget {
  values: string[];
  level: string;
}

type HierarchyDeclaration = Extract<FilterDeclaration, { type: 'dimension' }> & {
  hierarchy: NonNullable<Extract<FilterDeclaration, { type: 'dimension' }>['hierarchy']>;
};

export function isHierarchyDeclaration(
  declaration?: FilterDeclaration,
): declaration is HierarchyDeclaration {
  return (
    declaration?.type === 'dimension' &&
    Array.isArray(declaration.hierarchy) &&
    declaration.hierarchy.length > 0
  );
}

export function currentHierarchyLevelId(
  declaration: HierarchyDeclaration,
  value?: FilterValue,
): string {
  const level = hierarchyLevelOf(
    declaration,
    value?.type === 'dimension' ? value.level : undefined,
  );
  return level?.id ?? declaration.defaultLevel ?? declaration.hierarchy[0].id;
}

export function resolveMapBasemap(
  props: Pick<MapChartProps, 'map' | 'levelMaps'>,
  declaration?: HierarchyDeclaration,
  value?: FilterValue,
): 'china' | 'world' {
  if (!declaration) {
    return props.map;
  }
  const levelId = currentHierarchyLevelId(declaration, value);
  return ownEntry(props.levelMaps, levelId) ?? props.map;
}

export function filterMapRows(
  rows: readonly Row[],
  props: Pick<MapChartProps, 'levelField' | 'parentField' | 'codeField'>,
  declaration: HierarchyDeclaration,
  value?: FilterValue,
): Row[] {
  const levelId = currentHierarchyLevelId(declaration, value);
  const firstLevel = declaration.hierarchy[0].id;
  const levelField = props.levelField ? fieldName(props.levelField) : undefined;
  const parentField = props.parentField ? fieldName(props.parentField) : undefined;
  const codeField = props.codeField ? fieldName(props.codeField) : undefined;
  const selected = value?.type === 'dimension' ? value.values : [];

  return rows.filter((row): boolean => {
    if (levelField && String(ownEntry(row, levelField) ?? '') !== levelId) {
      return false;
    }
    if (selected.length === 0) {
      return true;
    }
    const code = codeField ? String(ownEntry(row, codeField) ?? '') : '';
    if (levelId === firstLevel) {
      return code !== '' && selected.includes(code);
    }
    if (!parentField) {
      return code === '' || selected.includes(code);
    }
    const parent = String(ownEntry(row, parentField) ?? '');
    return selected.includes(parent) || (code !== '' && selected.includes(code));
  });
}

/**
 * 地图下钻把父级编码暂存在下一级筛选值里，用它收窄该级地图行；父级编码
 * 并不是下一级候选值，不能冒充成控件当前选项。候选就绪后只回显其中真实
 * 存在的值；候选尚未就绪时保持空回显，避免短暂展示一个无法选择的父码。
 */
export function hierarchyControlValues(
  values: readonly string[],
  candidates: DimensionValuesSnapshot,
): string[] {
  if (candidates.status !== 'ready') {
    return [];
  }
  const available = new Set(candidates.candidates.map((candidate): string => candidate.value));
  return values.filter((value): boolean => available.has(value));
}

interface OptionalFilterInput {
  value?: FilterValue;
}

export function resolveMapClick(
  props: Pick<MapChartProps, 'codeField' | 'nameField'>,
  declaration: HierarchyDeclaration,
  value: OptionalFilterInput['value'],
  row: Row,
): MapClickDecision {
  const levelId = currentHierarchyLevelId(declaration, value);
  const index = declaration.hierarchy.findIndex((level): boolean => level.id === levelId);
  const next = index >= 0 ? declaration.hierarchy[index + 1] : undefined;
  if (!next) {
    return { kind: 'navigate' };
  }
  const code = ownEntry(row, fieldName(props.codeField ?? props.nameField));
  if (code == null) {
    return { kind: 'ignore' };
  }
  return {
    kind: 'drill',
    filterId: declaration.id,
    value: {
      type: 'dimension',
      dimension: next.dimension,
      values: [String(code)],
      level: next.id,
    },
  };
}

function findEnabledCandidate(
  candidates: readonly FilterCandidate[],
  level: string,
  value: string,
): FilterCandidate | undefined {
  return candidates.find(
    (candidate): boolean => candidate.level === level && candidate.value === value && !candidate.disabled,
  );
}

function resolveParentBackTarget(
  declaration: HierarchyDeclaration,
  candidates: readonly FilterCandidate[],
  levelId: string,
  selectedValue: string,
  expectedParentLevel?: string,
): MapBackTarget | undefined {
  const current = candidates.find(
    (candidate): boolean => candidate.level === levelId && candidate.value === selectedValue,
  );
  const parent = current?.parent;
  if (!parent) {
    return undefined;
  }
  if (expectedParentLevel && parent.level !== expectedParentLevel) {
    return undefined;
  }
  const parentNode = findEnabledCandidate(candidates, parent.level, parent.value);
  if (!parentNode?.level) {
    return undefined;
  }
  if (!declaration.hierarchy.some((level): boolean => level.id === parentNode.level)) {
    return undefined;
  }
  return { values: [parentNode.value], level: parentNode.level };
}

function resolveIocGlobalBackTarget(
  declaration: HierarchyDeclaration,
  candidates: DimensionValuesSnapshot,
): MapBackTarget | undefined {
  if (candidates.status !== 'ready') {
    return undefined;
  }
  const defaultLevel = declaration.defaultLevel ?? declaration.hierarchy[0].id;
  const globalNode = candidates.candidates.find(
    (candidate): boolean => isIocGlobalRegionValue(candidate.value) && !candidate.disabled,
  );
  if (globalNode) {
    return { values: [globalNode.value], level: globalNode.level ?? defaultLevel };
  }
  const hasGlobalCandidate = candidates.candidates.some((candidate): boolean =>
    isIocGlobalRegionValue(candidate.value),
  );
  const declaresGeoLevel = declaration.hierarchy.some((level): boolean => level.id === 'geo');
  if (hasGlobalCandidate || declaration.selection?.required) {
    return undefined;
  }
  if (declaresGeoLevel && declaration.treeSelection === 'level') {
    return undefined;
  }
  return { values: [], level: defaultLevel };
}

export function resolveIocRegionBackTarget(
  declaration: HierarchyDeclaration,
  value: OptionalFilterInput['value'],
  candidates: DimensionValuesSnapshot,
): MapBackTarget | undefined {
  if (value?.type !== 'dimension' || value.values.length === 0) {
    return undefined;
  }
  if (value.values.length === 1 && isIocGlobalRegionValue(value.values[0])) {
    return undefined;
  }
  const levelId = currentHierarchyLevelId(declaration, value);
  if (!isIocOrganizationLevel(levelId) || candidates.status !== 'ready') {
    return undefined;
  }
  if (levelId === IOC_REGION_LEVELS.office && value.values.length === 1) {
    const parentTarget = resolveParentBackTarget(
      declaration,
      candidates.candidates,
      levelId,
      value.values[0],
    );
    if (parentTarget) {
      return parentTarget;
    }
  }
  return resolveIocGlobalBackTarget(declaration, candidates);
}

function isSingleDimensionValue(
  value?: FilterValue,
): value is Extract<FilterValue, { type: 'dimension' }> {
  return value?.type === 'dimension' && value.values.length === 1;
}

export function resolveHierarchyBackTarget(
  declaration: HierarchyDeclaration,
  value?: FilterValue,
  candidates?: DimensionValuesSnapshot,
): MapBackTarget | undefined {
  const levelId = currentHierarchyLevelId(declaration, value);
  const index = declaration.hierarchy.findIndex((level): boolean => level.id === levelId);
  if (index <= 0) {
    return undefined;
  }
  const previous = declaration.hierarchy[index - 1];
  const prefersParentValue = index > 1 || Boolean(declaration.selection?.required);
  if (prefersParentValue && candidates?.status === 'ready' && isSingleDimensionValue(value)) {
    const parentTarget = resolveParentBackTarget(
      declaration,
      candidates.candidates,
      levelId,
      value.values[0],
      previous.id,
    );
    if (parentTarget) {
      return parentTarget;
    }
  }
  if (declaration.selection?.required) {
    return undefined;
  }
  return { values: [], level: previous.id };
}
